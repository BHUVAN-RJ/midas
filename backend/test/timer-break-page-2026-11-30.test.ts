// Timer's page keeps its pomodoro in pomodoro:self (founder, 2026-11-30, pick 8: the break buttons
// are tools, and a tool sees only records), and a page opened after a break tool shows what the
// tool did. Its own settings keep the settings engine's look keys (pick 3). The page runs whole in
// Node against a fake shell, as timer-page.test.ts runs it.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/timer/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const loaded = loadToolsScript(readFileSync(new URL("tools.js", folder), "utf8"));
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const START_MS = Date.parse("2026-11-30T10:00:00-08:00");

type Value = Record<string, unknown>;
type StoreRequest = { op: string; key?: string; value?: Value; prefix?: string };
type Op = { op: string; key: string; value?: Value };

function pageScript(pageHtml: string) {
  const start = pageHtml.indexOf("<script>") + "<script>".length;
  const end = pageHtml.indexOf("</script>", start);
  return pageHtml.slice(start, end);
}

function schemaProblem(key: string, value: Value) {
  const ownPrefix = Object.keys(manifest.types).some(function isOwnPrefix(prefix) {
    return key.startsWith(prefix);
  });
  const types = ownPrefix ? manifest.types : MidasShellTypes;
  const stamped = MidasRecordSchema.stampType(types, key, value);
  return MidasRecordSchema.checkRecord(types, key, stamped);
}

function fakeShell(seed: Array<{ key: string; value: Value }>) {
  const records = new Map<string, Value>();
  const problems: string[] = [];
  for (const record of seed) {
    records.set(record.key, record.value);
  }

  function answer(request: StoreRequest): Value {
    const key = String(request.key ?? "");
    if (request.op === "set") {
      const value = JSON.parse(JSON.stringify(request.value)) as Value;
      const problem = schemaProblem(key, value);
      if (problem !== null) {
        problems.push(key + ": " + problem);
        return { ok: false, error: String(problem) };
      }
      records.set(key, value);
      return { ok: true };
    }
    if (request.op === "get") {
      return { ok: true, value: records.has(key) ? records.get(key) : null };
    }
    if (request.op === "delete") {
      records.delete(key);
      return { ok: true };
    }
    if (request.op === "query") {
      const prefix = String(request.prefix ?? "");
      const found: Array<{ key: string; value: Value }> = [];
      for (const recordKey of Array.from(records.keys()).sort()) {
        if (recordKey.startsWith(prefix)) {
          found.push({ key: recordKey, value: records.get(recordKey) as Value });
        }
      }
      return { ok: true, records: found };
    }
    return { ok: false, error: "unknown op " + request.op };
  }

  async function fetchFromPage(url: string, requestOptions: { body: string }) {
    const reply = answer(JSON.parse(requestOptions.body) as StoreRequest);
    return { json: async () => reply };
  }

  function asList() {
    const list: Array<{ key: string; value: Value }> = [];
    for (const [key, value] of records) {
      list.push({ key, value });
    }
    return list;
  }

  // What the shell does with a tool's ops
  function apply(ops: Op[]) {
    for (const op of ops) {
      if (op.op === "delete") {
        records.delete(op.key);
      } else {
        records.set(op.key, op.value as Value);
      }
    }
  }

  return { records, problems, fetchFromPage, asList, apply };
}

function ignore() {
  // the clock tick, sounds and the look are not part of these checks
}

async function openPage(shell: ReturnType<typeof fakeShell>, clock: { now: number }) {
  const RealDate = Date;
  class TestDate extends RealDate {
    constructor(...parts: unknown[]) {
      if (parts.length === 0) {
        super(clock.now);
      } else {
        // @ts-expect-error passing the parts on as given
        super(...parts);
      }
    }

    static now() {
      return clock.now;
    }
  }
  const main = { innerHTML: "" };
  const sandbox: Value = {
    window: { location: { origin: "sidekick://timer" } },
    document: {
      visibilityState: "visible", documentElement: null, addEventListener: ignore,
      getElementById: function elementById(id: string) {
        return id === "main" ? main : null;
      },
      querySelector: function noElement() {
        return null;
      },
    },
    fetch: shell.fetchFromPage,
    console: { warn: ignore, log: ignore },
    setTimeout, clearTimeout, setInterval: ignore,
    Intl, Date: TestDate, Math, JSON, Promise, Array, Object, String, Number,
  };
  vm.createContext(sandbox);
  vm.runInContext(pageScript(html) + "\n;globalThis.__app = TimerApp;", sandbox);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const app = sandbox.__app as any;
  await app.whenReady();

  async function tap(action: string, attributes: Record<string, string> = {}) {
    const element = {
      getAttribute: function attributeOf(name: string) {
        return Object.hasOwn(attributes, name) ? attributes[name] : null;
      },
    };
    await app.act(action, element);
  }

  function screen() {
    return main.innerHTML;
  }

  return { app, tap, screen };
}

function runTool(shell: ReturnType<typeof fakeShell>, verb: string, input: Value, atMs: number) {
  const outcome = tools.handlers[verb](input, shell.asList(), new Date(atMs).toISOString());
  expect(outcome.refused, verb).toBeUndefined();
  shell.apply(outcome.ops);
  return outcome;
}

describe("Timer page: the pomodoro in pomodoro:self", () => {
  it("a focus that reaches zero waits for its break in pomodoro:self; Start Break and Stop are kept there too", async () => {
    const shell = fakeShell([]);
    const clock = { now: START_MS };
    const page = await openPage(shell, clock);
    await page.tap("start", { "data-mode": "pomodoro", "data-minutes": "25" });
    expect(shell.records.get("pomodoro:self")?.round).toBe(1);
    clock.now += 25 * 60000 + 1000;
    await page.app.tick();
    expect(shell.records.get("pomodoro:self")?.awaitingBreak).toBe(true);
    await page.tap("start-break");
    expect(shell.records.get("pomodoro:self")?.breakEndsAt).toBe(new Date(clock.now + 5 * 60000).toISOString());
    await page.tap("end-pomodoro");
    expect(shell.records.has("pomodoro:self")).toBe(false);
    expect(shell.problems).toEqual([]);
  });

  it("a page opened after the break tools shows the break they started and the round they began", async () => {
    const shell = fakeShell([]);
    const clock = { now: START_MS };
    runTool(shell, "start", { track: "Reading", mode: "pomodoro", minutes: null }, clock.now);
    clock.now += 26 * 60000;
    runTool(shell, "start_break", {}, clock.now);
    const onBreak = await openPage(shell, clock);
    expect(onBreak.screen()).toContain('data-action="skip-break"');
    expect(onBreak.screen()).not.toContain('data-action="start-break"');
    clock.now += 60000;
    runTool(shell, "skip_break", {}, clock.now);
    const focusing = await openPage(shell, clock);
    expect(focusing.screen()).not.toContain('data-action="skip-break"');
    expect(focusing.app.state().pomo.round).toBe(2);
    expect(shell.problems).toEqual([]);
  });

  it("the page's own settings and presets keep the look keys saved in settings:self", async () => {
    const shell = fakeShell([{ key: "settings:self", value: { $type: "timer.settings", face: "digits", "font.family": "serif", "page.colour": "#FFF5E0" } }]);
    const page = await openPage(shell, { now: START_MS });
    await page.tap("set-option", { "data-field": "face", "data-value": JSON.stringify("ring") });
    let settings = shell.records.get("settings:self") as Value;
    expect(settings.face).toBe("ring");
    expect(settings["font.family"]).toBe("serif");
    await page.tap("apply-preset", { "data-value": "calm" });
    settings = shell.records.get("settings:self") as Value;
    expect(settings.preset).toBe("calm");
    expect(settings["page.colour"]).toBe("#FFF5E0");
    expect(shell.problems).toEqual([]);
  });
});
