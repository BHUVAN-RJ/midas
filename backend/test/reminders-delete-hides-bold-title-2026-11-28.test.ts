// Repair fixes from the 2026-11-28 break tests (founder, 2026-11-28, docs/PRODUCT.md), Reminders:
// (e) Delete means hide: "in the POV of a user, delete means him not seeing it ... keep the data
//     safe". A deleted reminder moves to a hidden:<kind>-<id> record (where it was and what it
//     held) before it leaves its reminder: or history: record, by the page and by the tool alike.
//     Everything that shows reminders reads reminder:, list: and history: only (the page, the
//     widget's source, jess's context, the shell's notifications), so the hidden one is gone from
//     all of them and its data is still there.
// (f) Bold reaches every text, including the title: text.weight beats the page's own weights
//     (.large-title { font-weight: 700 }), and the title has its own weight setting.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import { loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/reminders/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

const LA = "America/Los_Angeles";
const NOW = "2026-11-28T18:00:00.000Z";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

function baseRecords(): Records {
  return [
    { key: "list:groceries", value: { $type: "reminders.list", name: "Groceries", color: "#34C759", icon: "cart", createdAt: "2026-10-02T00:00:00.000Z" } },
    { key: "settings:self", value: { $type: "reminders.settings", order: ["today", "next7", "scheduled", "unscheduled", "all", "pastDue", "completed", "groceries"] } },
    { key: "reminder:callmom00001", value: { $type: "reminders.item", title: "Call Mom", notes: "About Sunday", done: false, timeZone: LA, at: "2026-11-29T01:00:00.000Z", allDay: false, reminderType: "alarm", createdAt: "2026-11-10T00:00:00.000Z", image: "file:abc" } },
    { key: "reminder:milk00000001", value: { $type: "reminders.item", title: "Buy milk", done: false, timeZone: LA, list: "groceries", createdAt: "2026-11-11T00:00:00.000Z" } },
    { key: "history:0000", value: { $type: "reminders.history", items: [
      { id: "aold1", title: "Renew passport", notes: "Form DS-82", list: null, date: null, time: null, repeat: null, timeZone: LA, done: true, completedAt: "2026-01-01T00:00:00.000Z", snoozedUntil: null, lastDoneAt: null, createdAt: "2025-12-01T00:00:00.000Z", source: null },
      { id: "aold2", title: "Pay tax", notes: "", list: null, date: null, time: null, repeat: null, timeZone: LA, done: true, completedAt: "2026-01-02T00:00:00.000Z", snoozedUntil: null, lastDoneAt: null, createdAt: "2025-12-01T00:00:00.000Z", source: null },
    ] } },
  ];
}

function call(verb: string, input: Value, records: Records = baseRecords()): Outcome {
  return JSON.parse(JSON.stringify(tools.handlers[verb](input, records, NOW)));
}

// The records after the ops are applied in order, the way the shell's RecordWriter writes them
function applyOps(records: Records, ops: Op[]): Records {
  let result = records.slice();
  for (const op of ops) {
    result = result.filter(function isOtherKey(record) {
      return record.key !== op.key;
    });
    if (op.op === "set") {
      result.push({ key: op.key, value: op.value! });
    }
  }
  return result;
}

function recordAt(records: Records, key: string): Value | undefined {
  const found = records.find(function isKey(record) {
    return record.key === key;
  });
  return found ? found.value : undefined;
}

function titlesInContext(records: Records): string[] {
  const context = tools.context(records, NOW) as { items: Array<{ title: string }> };
  return context.items.map(function titleOf(item) {
    return item.title;
  });
}

function expectSchemaValid(ops: Op[]) {
  for (const op of ops) {
    if (op.op === "set") {
      const stamped = MidasRecordSchema.stampType(manifest.types, op.key, op.value);
      expect(MidasRecordSchema.checkRecord(manifest.types, op.key, stamped), op.key).toBeNull();
    }
  }
}

/* ---------- (e) the tool ---------- */

describe("(e) reminders.delete hides the reminder and keeps its data", () => {
  it("still passes the deploy gate's tools check", () => {
    expect(sidekickToolsProblems(manifest, toolsText, html, "reminders")).toEqual([]);
  });

  it("an open reminder: the whole record goes to hidden: first, then reminder: is removed", () => {
    const records = baseRecords();
    const original = JSON.parse(JSON.stringify(recordAt(records, "reminder:callmom00001")));
    const outcome = call("delete", { item: "Call Mom" }, records);
    expect(outcome.refused).toBeUndefined();
    expect(outcome.result.text).toBe("Deleted Call Mom");
    const ops = outcome.ops!;
    expectSchemaValid(ops);
    // The hidden copy is written before anything is removed, so a stop half way loses nothing
    expect(ops.map(function opAndKey(op) { return op.op + " " + op.key; })).toEqual(["set hidden:reminder-callmom00001", "delete reminder:callmom00001"]);
    expect(ops[0].value).toEqual({ $type: "reminders.hidden", hiddenAt: NOW, key: "reminder:callmom00001", value: original });

    const after = applyOps(records, ops);
    // Gone from what the person and jess see
    expect(recordAt(after, "reminder:callmom00001")).toBeUndefined();
    expect(titlesInContext(after)).not.toContain("Call Mom");
    expect(titlesInContext(records)).toContain("Call Mom");
    // The data is all still there, under a key nothing that shows reminders reads
    const hidden = recordAt(after, "hidden:reminder-callmom00001")!;
    expect(hidden.value).toEqual(original);
    for (const shownPrefix of ["reminder:", "list:", "history:", "widget:", "settings:"]) {
      expect("hidden:reminder-callmom00001".startsWith(shownPrefix)).toBe(false);
    }
  });

  it("a completed reminder in history: the packed item goes to hidden:, history keeps the rest", () => {
    const records = baseRecords();
    const outcome = call("delete", { item: "Renew passport" }, records);
    const ops = outcome.ops!;
    expectSchemaValid(ops);
    expect(ops[0]).toEqual({
      op: "set", key: "hidden:reminder-aold1",
      value: { $type: "reminders.hidden", hiddenAt: NOW, key: "history:0000", value: (recordAt(baseRecords(), "history:0000")!.items as Value[])[0] },
    });
    const after = applyOps(records, ops);
    const history = recordAt(after, "history:0000") as { items: Array<{ id: string }> };
    expect(history.items.map(function idOf(item) { return item.id; })).toEqual(["aold2"]);
    expect(titlesInContext(after)).not.toContain("Renew passport");
    expect(titlesInContext(after)).toContain("Pay tax");
  });

  it("the record type for hidden: is declared, keeps $type, and a hidden record without its data is refused", () => {
    expect(manifest.types["hidden:"].$type).toBe("reminders.hidden");
    const missingValue = MidasRecordSchema.stampType(manifest.types, "hidden:reminder-x", { hiddenAt: NOW, key: "reminder:x" });
    expect(MidasRecordSchema.checkRecord(manifest.types, "hidden:reminder-x", missingValue)).not.toBeNull();
  });

  it("the widget reads reminder: records only, so a hidden reminder is never on it", () => {
    const start = html.indexOf("const TODAY_SOURCE = ");
    const sourceLine = html.slice(start, html.indexOf("\n", start));
    expect(sourceLine).toContain("records: 'reminder:'");
  });

  it("the repair keep list tells a repair that delete means hide", () => {
    const keep = (manifest.repair.keep as string[]).join("\n");
    expect(keep).toContain("hidden:");
    expect(keep).toContain("2026-11-28");
  });
});

/* ---------- (e) the page ---------- */

// A function of the page's inline script, by its first line, up to its closing brace
function pageFunction(firstLine: string): string {
  const start = html.indexOf(firstLine);
  if (start === -1) {
    throw new Error("index.html has no " + firstLine);
  }
  const end = html.indexOf("\n  }\n", start);
  return html.slice(start, end + "\n  }\n".length);
}

function pageLogic() {
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const sandbox: Record<string, unknown> = { window: { location: { origin: "sidekick://reminders" } }, console, Intl, Date, Math, JSON };
  vm.createContext(sandbox);
  vm.runInContext(scriptMatch![1], sandbox);
  return sandbox.RemindersLogic;
}

// The page's own itemDeletionTask (with indexOfId and writeHistoryItems) run on a store in memory
function pageDeletionTask(stored: Map<string, Value>, calls: string[]) {
  const store = {
    async get(key: string) {
      calls.push("get " + key);
      return stored.has(key) ? JSON.parse(JSON.stringify(stored.get(key))) : null;
    },
    async set(key: string, value: Value) {
      calls.push("set " + key);
      stored.set(key, JSON.parse(JSON.stringify(value)));
    },
    async delete(key: string) {
      calls.push("delete " + key);
      stored.delete(key);
    },
  };
  const source = [
    pageFunction("  function indexOfId(items, id) {"),
    pageFunction("  async function writeHistoryItems(historyKey, record, items) {"),
    pageFunction("  function itemDeletionTask(item) {"),
    "itemDeletionTask;",
  ].join("\n");
  const sandbox = { store, Logic: pageLogic(), Date, JSON, Array, Object };
  vm.createContext(sandbox);
  return vm.runInContext(source, sandbox) as (item: Value) => () => Promise<void>;
}

describe("(e) the page's Delete (swipe, or a title cleared) hides the reminder", () => {
  it("an open reminder: hidden: is written before reminder: is removed, with the whole record", async () => {
    const stored = new Map<string, Value>();
    for (const record of baseRecords()) {
      stored.set(record.key, record.value);
    }
    const calls: string[] = [];
    const itemDeletionTask = pageDeletionTask(stored, calls);
    await itemDeletionTask({ id: "callmom00001", recordKey: "reminder:callmom00001", title: "Call Mom" })();
    expect(calls.filter(function isWrite(entry) { return !entry.startsWith("get "); })).toEqual(["set hidden:reminder-callmom00001", "delete reminder:callmom00001"]);
    expect(stored.has("reminder:callmom00001")).toBe(false);
    const hidden = stored.get("hidden:reminder-callmom00001")!;
    expect(hidden.$type).toBe("reminders.hidden");
    expect(hidden.key).toBe("reminder:callmom00001");
    expect(hidden.value).toEqual(recordAt(baseRecords(), "reminder:callmom00001"));
    expect(Number.isNaN(Date.parse(String(hidden.hiddenAt)))).toBe(false);
    // The page and the tool write the same hidden record, apart from the moment
    const toolOps = call("delete", { item: "Call Mom" }).ops!;
    expect({ ...hidden, hiddenAt: NOW }).toEqual(toolOps[0].value);
  });

  it("a completed reminder: the packed item is hidden, history keeps the others", async () => {
    const stored = new Map<string, Value>();
    for (const record of baseRecords()) {
      stored.set(record.key, record.value);
    }
    const calls: string[] = [];
    const itemDeletionTask = pageDeletionTask(stored, calls);
    await itemDeletionTask({ id: "aold1", historyKey: "history:0000", title: "Renew passport" })();
    const hidden = stored.get("hidden:reminder-aold1")!;
    expect(hidden.key).toBe("history:0000");
    expect((hidden.value as Value).notes).toBe("Form DS-82");
    const history = stored.get("history:0000") as { items: Array<{ id: string }> };
    expect(history.items.map(function idOf(item) { return item.id; })).toEqual(["aold2"]);
    expect(calls.indexOf("set hidden:reminder-aold1")).toBeLessThan(calls.indexOf("set history:0000"));
  });

  it("the page never removes a reminder record without hiding it first", () => {
    const task = pageFunction("  function itemDeletionTask(item) {");
    expect(task.indexOf("Logic.hiddenRecord(item.recordKey")).toBeGreaterThan(-1);
    expect(task.indexOf("Logic.hiddenRecord(item.recordKey")).toBeLessThan(task.indexOf("store.delete(item.recordKey)"));
  });
});

/* ---------- (f) bold reaches every text, the title too ---------- */

const CATALOGUE = manifest.settings;

function pageStyle(): string {
  return html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
}

function selectorsOf(rule: string): string[] {
  return rule.slice(0, rule.indexOf("{")).split(",").map(function trimmed(part) {
    return part.trim();
  });
}

describe("(f) bold reaches every text, including the title", () => {
  it("the page gives the title its own weight, so a rule on .screen alone would not reach it", () => {
    expect(pageStyle()).toMatch(/\.large-title \{[^}]*font-weight: 700/);
  });

  it("text.weight sets the weight on every element of the page, not only on .screen", () => {
    const regular = MidasSettings.cssFor(CATALOGUE, { "text.weight": "regular" });
    expect(selectorsOf(regular)).toContain(".screen *");
    expect(regular).toContain("font-weight: 400 !important;");
    // Nothing on the page forces a weight, so the !important rule wins on the title and everywhere
    expect(pageStyle()).not.toMatch(/font-weight:[^;]*!important/);
  });

  it("the title has its own weight setting, drawn after text.weight so it wins on the title", () => {
    const entry = MidasSettings.entryFor(CATALOGUE, "title.weight");
    expect(entry.type).toBe("weight");
    expect(entry.part).toBe("title");
    expect(entry.selector).toBe(".large-title");
    const css = MidasSettings.cssFor(CATALOGUE, { "text.weight": "regular", "title.weight": "bold" });
    const textRule = css.indexOf(".screen, .screen * { font-weight: 400 !important; }");
    const titleRule = css.indexOf(".large-title { font-weight: 700 !important; }");
    expect(textRule).toBeGreaterThan(-1);
    expect(titleRule).toBeGreaterThan(textRule);
    expect(MidasSettings.cssFor(CATALOGUE, { "title.weight": "auto" })).toBe("");
  });

  it("set_setting writes title.weight, and the record type takes it", () => {
    const records: Records = [{ key: "settings:self", value: { $type: "reminders.settings", order: [] } }];
    const outcome = call("set_setting", { key: "title.weight", value: "regular" }, records);
    expect(outcome.refused).toBeUndefined();
    const written = outcome.ops![0];
    expect(written.key).toBe("settings:self");
    expect(written.value!["title.weight"]).toBe("regular");
    expectSchemaValid(outcome.ops!);
    const keyEnum = manifest.agent.tools.find(function isSetSetting(tool: { name: string }) {
      return tool.name === "reminders.set_setting";
    }).inputSchema.properties.key.enum as string[];
    expect(keyEnum).toContain("title.weight");
  });

  it("the page and tools.js carry the manifest's catalogue exactly", () => {
    const line = "var SETTINGS_CATALOGUE = " + JSON.stringify(CATALOGUE) + ";";
    expect(html).toContain(line);
    expect(toolsText).toContain(line);
  });
});
