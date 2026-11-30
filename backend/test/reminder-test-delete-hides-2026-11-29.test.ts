// Delete means hide on Reminder Test (founder, 2026-11-28 (e); 2026-11-29 answer 2: apps with no bin
// hide like Reminders). A deleted reminder moves to a hidden:reminder-<id> record (where it was and
// what it held) before it leaves its reminder: or history: record, by the page and by the tool alike.
// Everything that shows reminders reads reminder:, list: and history: only, so it is gone for the
// person and the data is kept.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/reminder-test/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

const LA = "America/Los_Angeles";
const NOW = "2026-11-29T18:00:00.000Z";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

function baseRecords(): Records {
  return [
    { key: "list:groceries", value: { $type: "reminder-test.list", name: "Groceries", color: "#34C759", icon: "cart", createdAt: "2026-10-02T00:00:00.000Z" } },
    { key: "settings:self", value: { $type: "reminder-test.settings", order: ["today", "next7", "scheduled", "unscheduled", "all", "pastDue", "completed", "groceries"] } },
    { key: "reminder:callmom00001", value: { $type: "reminder-test.item", title: "Call Mom", notes: "About Sunday", done: false, timeZone: LA, at: "2026-11-30T01:00:00.000Z", allDay: false, createdAt: "2026-11-10T00:00:00.000Z" } },
    { key: "reminder:milk00000001", value: { $type: "reminder-test.item", title: "Buy milk", done: false, timeZone: LA, list: "groceries", createdAt: "2026-11-11T00:00:00.000Z" } },
    { key: "history:0000", value: { $type: "reminder-test.history", items: [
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

describe("reminder-test.delete hides the reminder and keeps its data", () => {
  it("still passes the deploy gate's tools check", () => {
    expect(sidekickToolsProblems(manifest, toolsText, html, "reminder-test")).toEqual([]);
  });

  it("an open reminder: the whole record goes to hidden: first, then reminder: is removed", () => {
    const records = baseRecords();
    const original = JSON.parse(JSON.stringify(recordAt(records, "reminder:callmom00001")));
    const outcome = call("delete", { item: "Call Mom" }, records);
    expect(outcome.refused).toBeUndefined();
    const ops = outcome.ops!;
    expectSchemaValid(ops);
    expect(ops.map(opAndKey)).toEqual(["set hidden:reminder-callmom00001", "delete reminder:callmom00001"]);
    expect(ops[0].value).toEqual({ $type: "reminder-test.hidden", hiddenAt: NOW, key: "reminder:callmom00001", value: original });
    const after = applyOps(records, ops);
    expect(recordAt(after, "reminder:callmom00001")).toBeUndefined();
    expect(titlesInContext(records)).toContain("Call Mom");
    expect(titlesInContext(after)).not.toContain("Call Mom");
    expect(recordAt(after, "hidden:reminder-callmom00001")!.value).toEqual(original);
  });

  it("a completed reminder in history: the packed item goes to hidden:, history keeps the rest", () => {
    const records = baseRecords();
    const ops = call("delete", { item: "Renew passport" }, records).ops!;
    expectSchemaValid(ops);
    expect(ops[0].key).toBe("hidden:reminder-aold1");
    expect(ops[0].value!.key).toBe("history:0000");
    expect((ops[0].value!.value as Value).notes).toBe("Form DS-82");
    const after = applyOps(records, ops);
    const history = recordAt(after, "history:0000") as { items: Array<{ id: string }> };
    expect(history.items.map(function idOf(item) { return item.id; })).toEqual(["aold2"]);
  });

  it("declares the hidden: type, and a hidden record without its data is refused", () => {
    expect(manifest.types["hidden:"].$type).toBe("reminder-test.hidden");
    const missingValue = MidasRecordSchema.stampType(manifest.types, "hidden:reminder-x", { hiddenAt: NOW, key: "reminder:x" });
    expect(MidasRecordSchema.checkRecord(manifest.types, "hidden:reminder-x", missingValue)).not.toBeNull();
  });

  it("the repair keep list tells a repair that delete means hide", () => {
    const keep = (manifest.repair.keep as string[]).join("\n");
    expect(keep).toContain("Delete means hide");
    expect(keep).toContain("hidden:");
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

function pageLogic() {
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const sandbox: Record<string, unknown> = { window: { location: { origin: "sidekick://reminder-test" } }, console, Intl, Date, Math, JSON };
  vm.createContext(sandbox);
  vm.runInContext(scriptMatch![1], sandbox);
  return sandbox.RemindersLogic;
}

// The page's own itemDeletionTask run on a store in memory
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

function isWrite(entry: string): boolean {
  return !entry.startsWith("get ");
}

describe("the page's Delete (swipe, or a title cleared) hides the reminder", () => {
  it("an open reminder: hidden: is written before reminder: is removed, the same record the tool writes", async () => {
    const stored = new Map<string, Value>();
    for (const record of baseRecords()) {
      stored.set(record.key, record.value);
    }
    const calls: string[] = [];
    await pageDeletionTask(stored, calls)({ id: "callmom00001", recordKey: "reminder:callmom00001", title: "Call Mom" })();
    expect(calls.filter(isWrite)).toEqual(["set hidden:reminder-callmom00001", "delete reminder:callmom00001"]);
    const hidden = stored.get("hidden:reminder-callmom00001")!;
    const toolOps = call("delete", { item: "Call Mom" }).ops!;
    expect({ ...hidden, hiddenAt: NOW }).toEqual(toolOps[0].value);
  });

  it("a completed reminder: the packed item is hidden before history is rewritten", async () => {
    const stored = new Map<string, Value>();
    for (const record of baseRecords()) {
      stored.set(record.key, record.value);
    }
    const calls: string[] = [];
    await pageDeletionTask(stored, calls)({ id: "aold1", historyKey: "history:0000", title: "Renew passport" })();
    expect(stored.get("hidden:reminder-aold1")!.key).toBe("history:0000");
    expect(calls.indexOf("set hidden:reminder-aold1")).toBeGreaterThan(-1);
    expect(calls.indexOf("set hidden:reminder-aold1")).toBeLessThan(calls.indexOf("set history:0000"));
  });
});
