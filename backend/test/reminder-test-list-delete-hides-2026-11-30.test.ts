// List delete (founder, 2026-11-30, T6), in Reminders' demo copy: deleting a list hides the
// reminders in it too, like Apple Reminders. Delete means hide (2026-11-28 (e)): the list goes to
// hidden:list-<id> and every reminder in it, open (reminder:) or completed (packed in history:), to
// hidden:reminder-<id>, all written before anything is removed; the list leaves the sidebar order.
// jess gets the same action as reminder-test.delete_list; the page offers "Delete List" in a list's
// ••• menu.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";

const SIDEKICK_ID = "reminder-test";
const folder = new URL(`../../sidekicks/${SIDEKICK_ID}/`, import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

const LA = "America/Los_Angeles";
const NOW = "2026-11-30T18:00:00.000Z";
const ORDER = ["today", "next7", "scheduled", "unscheduled", "all", "pastDue", "completed", "groceries", "work"];

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

function packedItem(id: string, title: string, list: string | null): Value {
  return { id, title, notes: "", list, date: null, time: null, repeat: null, timeZone: LA, done: true, completedAt: "2026-11-01T00:00:00.000Z", snoozedUntil: null, lastDoneAt: null, createdAt: "2026-10-01T00:00:00.000Z", source: null };
}

function baseRecords(): Records {
  return [
    { key: "list:groceries", value: { $type: `${SIDEKICK_ID}.list`, name: "Groceries", color: "#34C759", icon: "cart", createdAt: "2026-10-02T00:00:00.000Z" } },
    { key: "list:work", value: { $type: `${SIDEKICK_ID}.list`, name: "Work", color: "#007AFF", icon: "briefcase", createdAt: "2026-10-03T00:00:00.000Z" } },
    { key: "settings:self", value: { $type: `${SIDEKICK_ID}.settings`, order: ORDER.slice(), "page.colour": "#FFFFFF" } },
    { key: "reminder:milk00000001", value: { $type: `${SIDEKICK_ID}.item`, title: "Buy milk", done: false, timeZone: LA, list: "groceries", createdAt: "2026-11-11T00:00:00.000Z" } },
    { key: "reminder:bread0000001", value: { $type: `${SIDEKICK_ID}.item`, title: "Buy bread", done: false, timeZone: LA, list: "groceries", createdAt: "2026-11-12T00:00:00.000Z" } },
    { key: "reminder:report000001", value: { $type: `${SIDEKICK_ID}.item`, title: "Send report", done: false, timeZone: LA, list: "work", createdAt: "2026-11-13T00:00:00.000Z" } },
    { key: "reminder:callmom00001", value: { $type: `${SIDEKICK_ID}.item`, title: "Call Mom", done: false, timeZone: LA, createdAt: "2026-11-14T00:00:00.000Z" } },
    { key: "history:0000", value: { $type: `${SIDEKICK_ID}.history`, items: [
      packedItem("hold1", "Eggs", "groceries"),
      packedItem("hold2", "Pay tax", null),
      packedItem("hold3", "Butter", "groceries"),
    ] } },
    { key: "history:0001", value: { $type: `${SIDEKICK_ID}.history`, items: [packedItem("hold4", "Flour", "groceries")] } },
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

function listsInContext(records: Records): string[] {
  return (tools.context(records, NOW) as { lists: string[] }).lists;
}

function deleteListTool() {
  return manifest.agent.tools.find(function isDeleteList(tool: { name: string }) {
    return tool.name === `${SIDEKICK_ID}.delete_list`;
  });
}

// The body of a page function, from its declaration to the next top-level function
function pageFunctionBody(name: string): string {
  const start = html.indexOf(`function ${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  const end = html.indexOf("\n  function ", start + 1);
  return html.slice(start, end);
}

describe(`${SIDEKICK_ID}: delete_list hides the list and every reminder in it (founder, 2026-11-30)`, () => {
  it("jess has the tool: list name in, the page's Delete confirm as its control, the deploy gate passes", () => {
    const tool = deleteListTool();
    expect(tool).toBeDefined();
    expect(tool.description).toContain("every reminder in it");
    expect(tool.inputSchema.required).toEqual(["list"]);
    expect(tool.inputSchema.properties.list.type).toBe("string");
    expect(tool._meta["midas/page-actions"]).toEqual(["delete-list-confirm"]);
    expect(manifest.agent.examples).toContain("Delete my Groceries list");
    expect(Object.keys(tools.handlers)).toContain("delete_list");
    expect(sidekickToolsProblems(manifest, toolsText, html, SIDEKICK_ID)).toEqual([]);
  });

  it("every hidden: record is written before anything is removed, each holding what was there", () => {
    const records = baseRecords();
    const outcome = call("delete_list", { list: "Groceries" }, records);
    expect(outcome.refused).toBeUndefined();
    expect(outcome.result.text).toBe("Deleted list Groceries");
    const ops = outcome.ops!;
    const lastHiddenSet = ops.map(function isHiddenSet(op) {
      return op.op === "set" && op.key.startsWith("hidden:");
    }).lastIndexOf(true);
    const firstOther = ops.findIndex(function isNotHiddenSet(op) {
      return !(op.op === "set" && op.key.startsWith("hidden:"));
    });
    expect(firstOther).toBeGreaterThan(lastHiddenSet);

    const hiddenKeys = ops.slice(0, lastHiddenSet + 1).map(function keyOf(op) {
      return op.key;
    });
    expect(hiddenKeys.sort()).toEqual([
      "hidden:list-groceries", "hidden:reminder-bread0000001", "hidden:reminder-hold1", "hidden:reminder-hold3", "hidden:reminder-hold4", "hidden:reminder-milk00000001",
    ]);
    const after = applyOps(records, ops);
    expect(recordAt(after, "hidden:list-groceries")).toMatchObject({ hiddenAt: NOW, key: "list:groceries", value: recordAt(records, "list:groceries") });
    expect(recordAt(after, "hidden:reminder-milk00000001")).toMatchObject({ key: "reminder:milk00000001", value: recordAt(records, "reminder:milk00000001") });
    expect(recordAt(after, "hidden:reminder-hold3")).toMatchObject({ key: "history:0000", value: packedItem("hold3", "Butter", "groceries") });
    expect(recordAt(after, "hidden:reminder-hold4")).toMatchObject({ key: "history:0001", value: packedItem("hold4", "Flour", "groceries") });
    for (const op of ops) {
      if (op.op === "set") {
        const stamped = MidasRecordSchema.stampType(manifest.types, op.key, op.value);
        expect(MidasRecordSchema.checkRecord(manifest.types, op.key, stamped), op.key).toBeNull();
      }
    }
  });

  it("the list, its open and completed reminders and its place in the order are gone; nothing else changes", () => {
    const records = baseRecords();
    const after = applyOps(records, call("delete_list", { list: "groceries" }, records).ops!);
    expect(recordAt(after, "list:groceries")).toBeUndefined();
    expect(recordAt(after, "reminder:milk00000001")).toBeUndefined();
    expect(recordAt(after, "reminder:bread0000001")).toBeUndefined();
    // A history record keeps its other items; one left empty is removed
    expect((recordAt(after, "history:0000")!.items as Value[]).map(function idOf(item) { return item.id; })).toEqual(["hold2"]);
    expect(recordAt(after, "history:0001")).toBeUndefined();
    const settings = recordAt(after, "settings:self")!;
    expect(settings.order).toEqual(ORDER.filter(function isNotGroceries(id) { return id !== "groceries"; }));
    expect(settings["page.colour"]).toBe("#FFFFFF");
    // Untouched: the other list, its reminder, a reminder in no list
    expect(recordAt(after, "list:work")).toEqual(recordAt(records, "list:work"));
    expect(recordAt(after, "reminder:report000001")).toEqual(recordAt(records, "reminder:report000001"));
    expect(recordAt(after, "reminder:callmom00001")).toEqual(recordAt(records, "reminder:callmom00001"));
    // jess no longer sees the list or its reminders
    expect(listsInContext(records)).toContain("Groceries");
    expect(listsInContext(after)).not.toContain("Groceries");
    expect(titlesInContext(after)).not.toContain("Buy milk");
    expect(titlesInContext(after)).not.toContain("Eggs");
    expect(titlesInContext(after)).toContain("Send report");
    expect(titlesInContext(after)).toContain("Pay tax");
  });

  it("refuses an unknown list, a built-in view and no name, writing nothing", () => {
    for (const said of ["Garden", "Today", "Completed", ""]) {
      const outcome = call("delete_list", { list: said });
      expect(outcome.refused, said).toBe("unknown-list");
      expect(outcome.ops ?? [], said).toEqual([]);
    }
  });
});

describe(`${SIDEKICK_ID} page: Delete List in a list's ••• menu`, () => {
  it("the ••• menu offers Delete List only on one of the person's own lists", () => {
    const body = pageFunctionBody("openMenu");
    expect(body).toContain("anchor.dataset.action === 'menu' ? state.lists[state.view] : null");
    expect(body).toContain('data-action="delete-list">Delete List</button>');
  });

  it("asks first: the list's name, Cancel and Delete (docs/WRITING.md rule 8)", () => {
    const body = pageFunctionBody("confirmDeleteList");
    expect(body).toContain("Delete “' + escapeHtml(list.name) + '”?");
    expect(body).toContain('data-action="delete-list-cancel">Cancel</button>');
    expect(body).toContain('data-action="delete-list-confirm"');
    expect(body).toContain(">Delete</button>");
    expect(html).toContain("} else if (action === 'delete-list-confirm') {\n        deleteListFromMenu(element.dataset.id);");
  });

  it("the page writes every hidden: record before it removes anything", () => {
    const body = pageFunctionBody("listDeletionTask");
    const lastHiddenWrite = body.lastIndexOf("await store.set(Logic.hiddenKey(");
    const firstRemoval = Math.min(body.indexOf("await store.delete("), body.indexOf("await writeHistoryItems("));
    expect(lastHiddenWrite).toBeGreaterThan(-1);
    expect(body).toContain("Logic.hiddenKey('list', listId)");
    expect(firstRemoval).toBeGreaterThan(lastHiddenWrite);
  });

  it("the list's reminders leave the screen with it, and the order forgets it", () => {
    const body = pageFunctionBody("deleteListFromMenu");
    expect(body).toContain("listItemsOf(state.items, listId)");
    expect(body).toContain("listItemsOf(state.history, listId)");
    expect(body).toContain("removeItemLocally(item)");
    expect(body).toContain("delete state.lists[listId]");
    expect(body).toContain("state.order.splice(orderIndex, 1)");
    expect(body).toContain("enqueueWrite(saveSidebarOrderTask())");
  });
});
