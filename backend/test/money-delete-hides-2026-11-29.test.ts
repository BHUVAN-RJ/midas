// Delete means hide on Money (founder, 2026-11-28 (e); 2026-11-29 answer 2: apps with no bin hide
// like Reminders). A deleted expense moves to a hidden:expense-<id> record (where it was and what it
// held) before it leaves expense:, by the tool and by the page; the page's Undo puts it back and
// drops the hidden copy. The month, totals, widget and jess read expense: only.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/money/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const NOW = "2026-11-29T20:00:00.000Z";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

function expense(fields: Value = {}): Value {
  return { $type: "money.expense", amountCents: 1200, currency: "USD", merchant: "Starbucks", date: "2026-11-06", category: "Dining", createdAt: "2026-11-06T16:00:00.000Z", ...fields };
}

function baseRecords(): Records {
  return [
    { key: "expense:a1", value: expense({ merchant: "Corner Market", category: "Groceries", amountCents: 4218, date: "2026-11-02" }) },
    { key: "expense:a3", value: expense({ merchant: "City Power", category: "Bills", amountCents: 8620, date: "2026-10-29" }) },
  ];
}

function call(verb: string, input: Value, records: Records = baseRecords()): Outcome {
  return JSON.parse(JSON.stringify(tools.handlers[verb](input, records, NOW)));
}

function opAndKey(op: Op): string {
  return op.op + " " + op.key;
}

describe("money.delete_expense hides the expense and keeps its data", () => {
  it("still passes the deploy gate's tools check", () => {
    expect(sidekickToolsProblems(manifest, toolsText, html, "money")).toEqual([]);
  });

  it("writes the whole expense to hidden:expense-<id> first, then removes expense:", () => {
    const records = baseRecords();
    const outcome = call("delete_expense", { which: "City Power", amount: 86.2 }, records);
    expect(outcome.refused).toBeUndefined();
    const ops = outcome.ops!;
    expect(ops.map(opAndKey)).toEqual(["set hidden:expense-a3", "delete expense:a3"]);
    expect(ops[0].value).toEqual({ $type: "money.hidden", hiddenAt: NOW, key: "expense:a3", value: records[1].value });
    const stamped = MidasRecordSchema.stampType(manifest.types, ops[0].key, ops[0].value);
    expect(MidasRecordSchema.checkRecord(manifest.types, ops[0].key, stamped)).toBeNull();
  });

  it("the hidden expense is out of the month total jess reads", () => {
    const records = baseRecords();
    const ops = call("delete_expense", { which: "City Power", amount: 86.2 }, records).ops!;
    const after = records.filter(function isKept(record) {
      return record.key !== "expense:a3";
    }).concat([{ key: ops[0].key, value: ops[0].value! }]);
    const contextAfter = JSON.stringify(tools.context(after, NOW));
    expect(JSON.stringify(tools.context(records, NOW))).toContain("City Power");
    expect(contextAfter).not.toContain("City Power");
  });

  it("declares the hidden: type, and the repair keep list says delete means hide", () => {
    expect(manifest.types["hidden:"].$type).toBe("money.hidden");
    const missingValue = MidasRecordSchema.stampType(manifest.types, "hidden:expense-x", { hiddenAt: NOW, key: "expense:x" });
    expect(MidasRecordSchema.checkRecord(manifest.types, "hidden:expense-x", missingValue)).not.toBeNull();
    const keep = (manifest.repair.keep as string[]).join("\n");
    expect(keep).toContain("Delete means hide");
    expect(keep).toContain("hidden:expense-");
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
  const start = html.indexOf("var MoneyLogic = (function createMoneyLogic() {");
  const end = html.indexOf("\n})();", start) + "\n})();".length;
  return html.slice(start, end);
}

describe("the page's Delete Expense hides it, and Undo brings it back", () => {
  it("hidden: is written before expense: is removed; Undo restores it and drops the hidden copy", async () => {
    const stored = new Map<string, Value>();
    for (const record of baseRecords()) {
      stored.set(record.key, record.value);
    }
    const calls: string[] = [];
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
    const state: Value = { expenseKey: "expense:a3", screen: "detail", deleted: null, toast: null };
    function findByKey(key: string) {
      return stored.has(key) ? { key, value: stored.get(key) } : null;
    }
    async function loadExpenses() {
      return null;
    }
    function showToast() {
      return null;
    }
    function render() {
      return null;
    }
    const source = [
      pageLogicSource(),
      "var Logic = MoneyLogic;",
      pageFunction("  async function deleteExpenseTask() {"),
      pageFunction("  async function undoDeleteTask() {"),
      "({ deleteExpenseTask: deleteExpenseTask, undoDeleteTask: undoDeleteTask });",
    ].join("\n");
    const sandbox = { store, state, findByKey, loadExpenses, showToast, render, Date, JSON, Math, Object, Array, Intl };
    vm.createContext(sandbox);
    const tasks = vm.runInContext(source, sandbox) as { deleteExpenseTask: () => Promise<void>; undoDeleteTask: () => Promise<void> };

    await tasks.deleteExpenseTask();
    expect(calls).toEqual(["set hidden:expense-a3", "delete expense:a3"]);
    const hidden = stored.get("hidden:expense-a3")!;
    expect(hidden.$type).toBe("money.hidden");
    expect(hidden.key).toBe("expense:a3");
    expect((hidden.value as Value).merchant).toBe("City Power");

    calls.length = 0;
    await tasks.undoDeleteTask();
    expect(calls).toEqual(["set expense:a3", "delete hidden:expense-a3"]);
    expect(stored.has("hidden:expense-a3")).toBe(false);
  });
});
