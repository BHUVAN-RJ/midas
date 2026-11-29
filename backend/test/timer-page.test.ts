// The Timer Sidekick's page, run whole in Node against a fake shell that answers the store
// protocol (shell/Midas/SidekickStoreChannel.swift), as Recipes' and Water's page tests do.
// Founder go for the basic Timer, 2026-11-28 (docs/primitives/study-timer/repair.md). Every record
// the page writes is checked against manifest.json or the shell's types.
// To-Do link (founder, 2026-11-28, PRODUCT.md section 3 change): the timer reads to-dos and ticks
// one only on a person's Done tap; a shell without the read answers "unknown op" and the timer
// works without To-Do rows. The op shapes are the proposal recorded in the round brief.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";

const folder = new URL("../../sidekicks/timer/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const HOME_SCREEN_KIND = "home-screen.widget";
const START_MS = Date.parse("2026-11-28T10:00:00-08:00");

type Value = Record<string, unknown>;
type StoreRequest = { op: string; key?: string; value?: Value; prefix?: string; type?: string; sidekick?: string; patch?: Value };
type ShellOptions = { homeScreen?: boolean; todos?: Array<{ key: string; value: Value }> | null };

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

function fakeShell(options: ShellOptions) {
  const records = new Map<string, Value>();
  const problems: string[] = [];
  const todoWrites: Array<{ sidekick?: string; key?: string; patch?: Value }> = [];
  const todos = new Map<string, Value>();
  for (const todo of options.todos || []) {
    todos.set(todo.key, { ...todo.value });
  }

  function answer(request: StoreRequest): Value {
    if (request.op === "shell") {
      return options.homeScreen === false ? { ok: false, error: "unknown op shell" } : { ok: true, requests: [HOME_SCREEN_KIND] };
    }
    if (request.op === "read" || request.op === "update-shared") {
      return answerTodo(request);
    }
    const key = String(request.key ?? "");
    if (request.op === "set") {
      const value = JSON.parse(JSON.stringify(request.value)) as Value;
      const problem = schemaProblem(key, value);
      if (problem !== null) {
        problems.push(key + ": " + problem);
        return { ok: false, error: String(problem) };
      }
      records.set(key, value);
      if (key.startsWith("request:") && value.kind === HOME_SCREEN_KIND) {
        records.set(key, { ...value, status: "done" });
      }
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

  // An older shell (options.todos === null) knows neither op
  function answerTodo(request: StoreRequest): Value {
    if (options.todos === null || options.todos === undefined) {
      return { ok: false, error: "unknown op " + request.op };
    }
    if (request.op === "read") {
      expect(request.type).toBe("todo.item");
      const found: Array<{ key: string; value: Value; sidekick: string }> = [];
      for (const [key, value] of todos) {
        found.push({ key, value, sidekick: "todo" });
      }
      return { ok: true, records: found };
    }
    todoWrites.push({ sidekick: request.sidekick, key: request.key, patch: request.patch });
    const current = todos.get(String(request.key)) || {};
    todos.set(String(request.key), { ...current, ...request.patch });
    return { ok: true };
  }

  async function fetchFromPage(url: string, requestOptions: { body: string }) {
    expect(url).toBe("sidekick://timer/_midas/store");
    const reply = answer(JSON.parse(requestOptions.body) as StoreRequest);
    return { json: async () => reply };
  }

  return { records, problems, todos, todoWrites, fetchFromPage };
}

function ignore() {
  // the clock tick, sounds and the look are not part of these checks
}

async function openPage(options: ShellOptions = {}) {
  const shell = fakeShell(options);
  const clock = { now: START_MS };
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

  function screen() {
    return main.innerHTML;
  }

  async function tap(action: string, attributes: Record<string, string> = {}) {
    const element = {
      getAttribute: function attributeOf(name: string) {
        return Object.hasOwn(attributes, name) ? attributes[name] : null;
      },
    };
    await app.act(action, element);
  }

  function minutesPass(minutes: number) {
    clock.now += minutes * 60000;
  }

  return { app, shell, screen, tap, minutesPass };
}

function keysWithPrefix(records: Map<string, Value>, prefix: string) {
  const keys: string[] = [];
  for (const key of records.keys()) {
    if (key.startsWith(prefix)) {
      keys.push(key);
    }
  }
  return keys;
}

function onlySessionKey(records: Map<string, Value>) {
  const keys = keysWithPrefix(records, "session:");
  expect(keys.length).toBe(1);
  return keys[0];
}

const TODOS = [
  { key: "reminder:essay", value: { $type: "todo.item", title: "Finish essay", when: "2026-11-28", done: false, order: 2 } },
  { key: "reminder:later", value: { $type: "todo.item", title: "Read chapter 5", done: false, order: 1 } },
  { key: "reminder:done", value: { $type: "todo.item", title: "Old task", done: true, completedAt: "2026-11-27T10:00:00.000Z", order: 0 } },
];

describe("Timer page: the basic timer", () => {
  it("opens ready to start and writes its widget", async () => {
    const page = await openPage();
    expect(page.screen()).toContain('data-action="start"');
    expect(page.shell.records.has("widget:main")).toBe(true);
    expect(page.shell.problems).toEqual([]);
  });

  it("start, pause, resume and stop save the real time, with the end alert kept in step", async () => {
    const page = await openPage();
    await page.tap("set-length", { "data-minutes": "45" });
    await page.tap("start", { "data-mode": "countdown", "data-minutes": "45" });
    const key = onlySessionKey(page.shell.records);
    const alertKey = "reminder:timer-" + key.slice("session:".length);
    expect(page.shell.records.get(alertKey)?.snoozeMinutes).toBe(0);
    expect(page.shell.records.has("running:self")).toBe(true);
    page.minutesPass(20);
    await page.tap("pause", { "data-key": key });
    expect(page.shell.records.has(alertKey)).toBe(false);
    page.minutesPass(10);
    await page.tap("resume", { "data-key": key });
    expect(page.shell.records.get(alertKey)?.at).toBe(new Date(START_MS + 55 * 60000).toISOString());
    page.minutesPass(5);
    await page.tap("stop", { "data-key": key });
    const saved = page.shell.records.get(key) as Value;
    expect(saved.durationSec).toBe(25 * 60);
    expect(page.shell.records.has(alertKey)).toBe(false);
    expect(page.shell.records.has("running:self")).toBe(false);
    expect(page.shell.problems).toEqual([]);
  });

  it("Undo after Stop puts the running timer back", async () => {
    const page = await openPage();
    await page.tap("start", { "data-mode": "stopwatch", "data-minutes": "0" });
    const key = onlySessionKey(page.shell.records);
    page.minutesPass(15);
    await page.tap("stop", { "data-key": key });
    await page.tap("undo");
    expect(page.shell.records.get(key)?.endedAt).toBeUndefined();
    expect(page.shell.records.has("running:self")).toBe(true);
  });

  it("a new track with a goal is chosen, timed and counted", async () => {
    const page = await openPage();
    await page.tap("new-track");
    page.app.state().draft.title = "Calculus";
    await page.tap("goal-more");
    await page.tap("save-track");
    await page.tap("start", { "data-mode": "countdown", "data-minutes": "25" });
    page.minutesPass(25);
    const key = onlySessionKey(page.shell.records);
    await page.tap("stop", { "data-key": key });
    const session = page.shell.records.get(key) as Value;
    expect(session.title).toBe("Calculus");
    const total = page.shell.records.get("total:2026-11-28") as { byTrack: Array<Value> };
    expect(total.byTrack[0].title).toBe("Calculus");
    expect(total.byTrack[0].goalSec).toBe(15 * 60);
  });

  it("every setting button saves its value", async () => {
    const page = await openPage();
    await page.tap("set-option", { "data-field": "face", "data-value": JSON.stringify("ring") });
    await page.tap("set-option", { "data-field": "forgotHours", "data-value": JSON.stringify("off") });
    await page.tap("set-option", { "data-field": "autoNext", "data-value": JSON.stringify(true) });
    const settings = page.shell.records.get("settings:self") as Value;
    expect(settings.face).toBe("ring");
    expect(settings.forgotHours).toBe("off");
    expect(settings.autoNext).toBe(true);
    await page.tap("apply-preset", { "data-value": "pomodoro" });
    expect(page.shell.records.get("settings:self")?.startMode).toBe("pomodoro");
    expect(page.shell.problems).toEqual([]);
  });

  it("the ? menu offers Add Widget only on a shell that has the sheet", async () => {
    const page = await openPage();
    await page.tap("toggle-help");
    expect(page.screen()).toContain('data-action="add-home-screen"');
    expect(page.screen()).toContain('data-action="show-how"');
    const older = await openPage({ homeScreen: false });
    await older.tap("toggle-help");
    expect(older.screen()).not.toContain('data-action="add-home-screen"');
  });
});

describe("Timer page: To-Do (read, and a tick only on the Done tap)", () => {
  it("a shell without the read shows no To-Do rows and the timer still works", async () => {
    const page = await openPage({ todos: null });
    await page.tap("open-track-picker");
    expect(page.screen()).not.toContain('data-action="choose-todo"');
    await page.tap("close-sheet");
    await page.tap("start", { "data-mode": "stopwatch", "data-minutes": "0" });
    expect(keysWithPrefix(page.shell.records, "session:").length).toBe(1);
  });

  it("lists open to-dos, today's first, never done ones", async () => {
    const page = await openPage({ todos: TODOS });
    await page.tap("open-track-picker");
    const shown = page.screen();
    expect(shown).toContain("Finish essay");
    expect(shown).toContain("Read chapter 5");
    expect(shown).not.toContain("Old task");
    expect(shown.indexOf("Finish essay")).toBeLessThan(shown.indexOf("Read chapter 5"));
  });

  it("Stop on a to-do's timer saves the time and does not tick it", async () => {
    const page = await openPage({ todos: TODOS });
    await page.tap("choose-todo", { "data-sidekick": "todo", "data-key": "reminder:essay" });
    await page.tap("start", { "data-mode": "countdown", "data-minutes": "25" });
    const key = onlySessionKey(page.shell.records);
    expect(page.shell.records.get(key)?.ref).toEqual({ type: "todo.item", sidekick: "todo", key: "reminder:essay" });
    expect(page.shell.records.get(key)?.title).toBe("Finish essay");
    page.minutesPass(10);
    await page.tap("stop", { "data-key": key });
    expect(page.shell.todoWrites).toEqual([]);
    expect(page.shell.problems).toEqual([]);
  });

  it("Done ticks the to-do in To-Do and saves the time; Undo unticks it", async () => {
    const page = await openPage({ todos: TODOS });
    await page.tap("choose-todo", { "data-sidekick": "todo", "data-key": "reminder:essay" });
    await page.tap("start", { "data-mode": "stopwatch", "data-minutes": "0" });
    const key = onlySessionKey(page.shell.records);
    expect(page.screen()).toContain('data-action="finish-todo"');
    page.minutesPass(30);
    await page.tap("finish-todo", { "data-key": key });
    expect(page.shell.todoWrites.length).toBe(1);
    expect(page.shell.todoWrites[0].key).toBe("reminder:essay");
    expect(page.shell.todoWrites[0].patch?.done).toBe(true);
    expect(page.shell.todos.get("reminder:essay")?.done).toBe(true);
    expect(page.shell.records.get(key)?.durationSec).toBe(30 * 60);
    await page.tap("undo");
    expect(page.shell.todos.get("reminder:essay")?.done).toBe(false);
  });

  it("opening the page and running a timer never writes to To-Do", async () => {
    const page = await openPage({ todos: TODOS });
    await page.tap("choose-todo", { "data-sidekick": "todo", "data-key": "reminder:essay" });
    await page.tap("start", { "data-mode": "countdown", "data-minutes": "25" });
    page.minutesPass(40);
    await page.app.tick();
    expect(page.shell.todoWrites).toEqual([]);
  });
});
