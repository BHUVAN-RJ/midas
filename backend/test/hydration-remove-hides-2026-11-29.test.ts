// Removing a drink in Water hides it (founder, 2026-11-28 (e) "delete means hide"; 2026-11-29 answer
// 2: "removing a drink in Water"). The drink (or what the widget added) moves to a
// hidden:drink-<date>-<ms> record (the day it was on, and the drink) before it comes off
// water:<date>, by the tool and by the page's ×. Undo of a drink just added is not a delete: it hides
// nothing.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/hydration/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

// 12:00 in Los Angeles on 2026-11-29
const NOW = "2026-11-29T20:00:00.000Z";
const TODAY = "2026-11-29";
const FIRST_AT = "2026-11-29T17:00:00.000Z";
const SECOND_AT = "2026-11-29T18:30:00.000Z";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

// 250 + 500 logged, and 300 more from widget taps
function baseRecords(): Records {
  return [
    { key: "settings:self", value: { $type: "hydration.settings", goalMl: 2500, unit: "ml", presetsMl: [250, 500, 750], createdAt: "2026-10-01T00:00:00.000Z" } },
    { key: "water:" + TODAY, value: { $type: "hydration.day", ml: 1050, goalMl: 2500, entries: [{ at: FIRST_AT, ml: 250 }, { at: SECOND_AT, ml: 500 }] } },
  ];
}

function call(verb: string, input: Value, records: Records = baseRecords()): Outcome {
  return JSON.parse(JSON.stringify(tools.handlers[verb](input, records, NOW)));
}

function opAndKey(op: Op): string {
  return op.op + " " + op.key;
}

function expectSchemaValid(ops: Op[]) {
  for (const op of ops) {
    if (op.op === "set") {
      const stamped = MidasRecordSchema.stampType(manifest.types, op.key, op.value);
      expect(MidasRecordSchema.checkRecord(manifest.types, op.key, stamped), op.key).toBeNull();
    }
  }
}

describe("hydration.remove hides the drink and keeps it", () => {
  it("still passes the deploy gate's tools check", () => {
    expect(sidekickToolsProblems(manifest, toolsText, html, "hydration")).toEqual([]);
  });

  it("a logged drink: hidden:drink-<date>-<ms> first, with the drink, then the day without it", () => {
    const outcome = call("remove", { date: TODAY });
    expect(outcome.refused).toBeUndefined();
    const ops = outcome.ops!;
    expectSchemaValid(ops);
    const hiddenKey = "hidden:drink-" + TODAY + "-" + Date.parse(SECOND_AT);
    expect(ops.map(opAndKey)).toEqual(["set " + hiddenKey, "set water:" + TODAY]);
    expect(ops[0].value).toEqual({ $type: "hydration.hidden", hiddenAt: NOW, key: "water:" + TODAY, value: { at: SECOND_AT, ml: 500 } });
    expect(ops[1].value!.ml).toBe(550);
  });

  it("what the widget added: hidden with fromWidget, then the day back to its logged drinks", () => {
    const outcome = call("remove", { date: TODAY, fromWidget: true });
    const ops = outcome.ops!;
    expectSchemaValid(ops);
    expect(ops.map(opAndKey)).toEqual(["set hidden:drink-" + TODAY + "-widget-" + Date.parse(NOW), "set water:" + TODAY]);
    expect(ops[0].value!.value).toEqual({ ml: 300, fromWidget: true });
    expect(ops[1].value!.ml).toBe(750);
  });

  it("the page's Undo of a drink just added hides nothing (hydration.undo)", () => {
    const outcome = call("undo", {});
    expect(outcome.ops!.map(opAndKey)).toEqual(["set water:" + TODAY]);
  });

  it("declares the hidden: type, and the repair keep list says removing a drink hides it", () => {
    expect(manifest.types["hidden:"].$type).toBe("hydration.hidden");
    const missingValue = MidasRecordSchema.stampType(manifest.types, "hidden:drink-x", { hiddenAt: NOW, key: "water:x" });
    expect(MidasRecordSchema.checkRecord(manifest.types, "hidden:drink-x", missingValue)).not.toBeNull();
    const keep = (manifest.repair.keep as string[]).join("\n");
    expect(keep).toContain("Removing a drink hides it");
    expect(keep).toContain("hidden:drink-");
  });
});

// A function of the page's inline script, by its first line, up to its closing brace
function pageFunction(firstLine: string): string {
  const start = html.indexOf(firstLine);
  if (start === -1) {
    throw new Error("index.html has no " + firstLine);
  }
  const end = html.indexOf("\n  }\n", start);
  return html.slice(start, end + "\n  }\n".length);
}

function pageLogicSource(): string {
  const start = html.indexOf("var WaterLogic = (function createWaterLogic() {");
  const end = html.indexOf("\n})();", start) + "\n})();".length;
  return html.slice(start, end);
}

function pageTasks(stored: Map<string, Value>, calls: string[]) {
  const store = {
    async get(key: string) {
      return stored.has(key) ? JSON.parse(JSON.stringify(stored.get(key))) : null;
    },
    async set(key: string, value: Value) {
      calls.push("set " + key);
      stored.set(key, JSON.parse(JSON.stringify(value)));
    },
  };
  const source = [
    pageLogicSource(),
    "var Logic = WaterLogic;",
    pageFunction("  function dayKeyFor(dateKey) {"),
    pageFunction("  async function removeEntryTask(atIso, dateKey, hide) {"),
    pageFunction("  async function removeWidgetAmountTask(dateKey) {"),
    "({ removeEntryTask: removeEntryTask, removeWidgetAmountTask: removeWidgetAmountTask });",
  ].join("\n");
  const sandbox = { store, state: { days: {} }, Date, JSON, Math, Object, Array, Number, Intl };
  vm.createContext(sandbox);
  return vm.runInContext(source, sandbox) as {
    removeEntryTask: (atIso: string, dateKey: string, hide?: boolean) => Promise<Value | null>;
    removeWidgetAmountTask: (dateKey: string) => Promise<Value | null>;
  };
}

function storedFromBase(): Map<string, Value> {
  const stored = new Map<string, Value>();
  for (const record of baseRecords()) {
    stored.set(record.key, record.value);
  }
  return stored;
}

describe("the page's × hides a drink; Undo of an add does not", () => {
  it("× on a drink: the hidden copy is written before the day changes", async () => {
    const stored = storedFromBase();
    const calls: string[] = [];
    await pageTasks(stored, calls).removeEntryTask(FIRST_AT, TODAY, true);
    const hiddenKey = "hidden:drink-" + TODAY + "-" + Date.parse(FIRST_AT);
    expect(calls).toEqual(["set " + hiddenKey, "set water:" + TODAY]);
    expect(stored.get(hiddenKey)!.value).toEqual({ at: FIRST_AT, ml: 250 });
    expect(stored.get(hiddenKey)!.key).toBe("water:" + TODAY);
  });

  it("× on what the widget added: hidden first, with its amount", async () => {
    const stored = storedFromBase();
    const calls: string[] = [];
    await pageTasks(stored, calls).removeWidgetAmountTask(TODAY);
    expect(calls.length).toBe(2);
    expect(calls[0].startsWith("set hidden:drink-" + TODAY + "-widget-")).toBe(true);
    expect(calls[1]).toBe("set water:" + TODAY);
    const hiddenKey = calls[0].slice("set ".length);
    expect(stored.get(hiddenKey)!.value).toEqual({ ml: 300, fromWidget: true });
  });

  it("Undo of a drink just added takes it off without hiding it", async () => {
    const stored = storedFromBase();
    const calls: string[] = [];
    await pageTasks(stored, calls).removeEntryTask(SECOND_AT, TODAY);
    expect(calls).toEqual(["set water:" + TODAY]);
  });

  it("the page's × and Undo call the task the way the rules say", () => {
    expect(pageFunction("  function removeEntryFromScreen(atIso, dateKey) {")).toContain("removeEntryTask(atIso, dateKey, true)");
    expect(pageFunction("  function undoFromScreen() {")).toContain("removeEntryTask(undoAt)");
  });
});
