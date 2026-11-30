// Delete means hide on Care Reminders (founder, 2026-11-28 (e); 2026-11-29 answer 2: apps with no
// bin hide like Reminders). A deleted reminder or list moves to hidden:reminder-<id> or
// hidden:list-<id> (where it was and what it held) before it leaves reminder: or list:, by the tools
// and by the page; the page's Undo puts it back and drops the hidden copies.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/care-reminders/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const LA = "America/Los_Angeles";
const NOW = "2026-11-29T20:00:00.000Z";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

function baseRecords(): Records {
  return [
    { key: "list:appointments", value: { $type: "care.list", name: "Appointments", icon: "stethoscope", color: "charcoal", alerts: [], order: 0, createdAt: "2026-10-01T00:00:00.000Z" } },
    { key: "list:water", value: { $type: "care.list", name: "Water", icon: "drop", color: "sky", alerts: [], order: 1, createdAt: "2026-10-01T00:00:00.000Z" } },
    { key: "reminder:identist1", value: { $type: "care.item", title: "Dentist", list: "appointments", at: "2026-12-03T17:00:00.000Z", timeZone: LA, done: false, createdAt: "2026-11-10T00:00:00.000Z" } },
    { key: "reminder:iwater001", value: { $type: "care.item", title: "Drink water", list: "water", at: "2026-10-01T16:00:00.000Z", timeZone: LA, done: false, repeat: { every: "day" }, createdAt: "2026-10-01T00:00:00.000Z" } },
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

describe("care-reminders.delete and delete_list hide, and keep the data", () => {
  it("still passes the deploy gate's tools check", () => {
    expect(sidekickToolsProblems(manifest, toolsText, html, "care-reminders")).toEqual([]);
  });

  it("a reminder: hidden:reminder-<id> with the whole record first, then reminder: goes", () => {
    const records = baseRecords();
    const ops = call("delete", { item: "Drink water" }, records).ops!;
    expectSchemaValid(ops);
    expect(ops.map(opAndKey)).toEqual(["set hidden:reminder-iwater001", "delete reminder:iwater001"]);
    expect(ops[0].value).toEqual({ $type: "care.hidden", hiddenAt: NOW, key: "reminder:iwater001", value: records[3].value });
  });

  it("a list: each reminder in it, then the list, each hidden before it is removed", () => {
    const records = baseRecords();
    const ops = call("delete_list", { list: "appointments" }, records).ops!;
    expectSchemaValid(ops);
    expect(ops.map(opAndKey)).toEqual([
      "set hidden:reminder-identist1", "delete reminder:identist1",
      "set hidden:list-appointments", "delete list:appointments",
    ]);
    expect(ops[2].value!.value).toEqual(records[0].value);
  });

  it("declares the hidden: type, and the repair keep list says delete means hide", () => {
    expect(manifest.types["hidden:"].$type).toBe("care.hidden");
    const missingValue = MidasRecordSchema.stampType(manifest.types, "hidden:reminder-x", { hiddenAt: NOW, key: "reminder:x" });
    expect(MidasRecordSchema.checkRecord(manifest.types, "hidden:reminder-x", missingValue)).not.toBeNull();
    const keep = (manifest.repair.keep as string[]).join("\n");
    expect(keep).toContain("Delete means hide");
    expect(keep).toContain("hidden:list-");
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
  const start = html.indexOf("var CareLogic = (function createCareLogic() {");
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
    async delete(key: string) {
      calls.push("delete " + key);
      stored.delete(key);
    },
  };
  async function loadState() {
    return null;
  }
  function itemsOfList(listId: string) {
    const items: Value[] = [];
    for (const [key, value] of stored) {
      if (key.startsWith("reminder:") && value.list === listId) {
        items.push({ id: key.slice("reminder:".length) });
      }
    }
    return items;
  }
  const source = [
    pageLogicSource(),
    "var Logic = CareLogic;",
    pageFunction("  async function snapshotOf(listKey, itemIds) {"),
    pageFunction("  async function removeItemRecords(itemIds) {"),
    pageFunction("  async function hideSnapshot(snapshot) {"),
    pageFunction("  async function deleteListTask(listId) {"),
    pageFunction("  async function deleteReminderTask(itemId) {"),
    pageFunction("  async function restoreTask(snapshot) {"),
    "({ deleteListTask: deleteListTask, deleteReminderTask: deleteReminderTask, restoreTask: restoreTask });",
  ].join("\n");
  const sandbox = { store, loadState, itemsOfList, Date, JSON, Math, Object, Array, Intl, Number };
  vm.createContext(sandbox);
  return vm.runInContext(source, sandbox) as {
    deleteListTask: (listId: string) => Promise<Value>;
    deleteReminderTask: (itemId: string) => Promise<Value>;
    restoreTask: (snapshot: Value) => Promise<void>;
  };
}

function storedFromBase(): Map<string, Value> {
  const stored = new Map<string, Value>();
  for (const record of baseRecords()) {
    stored.set(record.key, record.value);
  }
  return stored;
}

function writesOnly(calls: string[]): string[] {
  return calls.slice();
}

describe("the page's delete hides, and Undo brings it back", () => {
  it("a reminder: hidden first, removed, then Undo restores it and drops the hidden copy", async () => {
    const stored = storedFromBase();
    const calls: string[] = [];
    const tasks = pageTasks(stored, calls);
    const snapshot = await tasks.deleteReminderTask("iwater001");
    expect(writesOnly(calls)).toEqual(["set hidden:reminder-iwater001", "delete reminder:iwater001"]);
    expect(stored.get("hidden:reminder-iwater001")!.key).toBe("reminder:iwater001");
    calls.length = 0;
    await tasks.restoreTask(snapshot);
    expect(calls).toEqual(["set reminder:iwater001", "delete hidden:reminder-iwater001"]);
  });

  it("a list: every reminder and the list hidden before anything is removed", async () => {
    const stored = storedFromBase();
    const calls: string[] = [];
    const snapshot = await pageTasks(stored, calls).deleteListTask("appointments");
    expect(calls).toEqual(["set hidden:reminder-identist1", "set hidden:list-appointments", "delete reminder:identist1", "delete list:appointments"]);
    expect((stored.get("hidden:list-appointments")!.value as Value).name).toBe("Appointments");
    calls.length = 0;
    await pageTasks(stored, calls).restoreTask(snapshot);
    expect(calls).toContain("delete hidden:list-appointments");
    expect(calls).toContain("delete hidden:reminder-identist1");
  });
});
