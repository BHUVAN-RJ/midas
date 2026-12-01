// The Groceries Sidekick's tools (jess router, founder 2026-10-21: every action a person can take
// in the page is a tool). sidekicks/grocery/tools.js is loaded the way the deploy gate and the
// phone load it; every tool is called on real-shaped records and every record it would write is
// checked against manifest.json, as the shell's write gate checks it.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { checkBundleFiles, typesBlockProblems, validateManifest } from "../scripts/bundle-tools.mjs";
import { copiedBlocks, loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/grocery/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifestText = readFileSync(new URL("manifest.json", folder), "utf8");
const manifest = JSON.parse(manifestText);

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

const NOW = "2026-11-30T18:00:00.000Z"; // Monday Nov 30, 2026, 10:00 in Los Angeles

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string; [field: string]: unknown } };

function item(name: string, fields: Value = {}): Value {
  return { $type: "grocery.item", name, list: "main", done: false, waiting: false, aisle: "other", createdAt: "2026-11-29T18:00:00.000Z", order: 1, mine: true, ...fields };
}

function baseRecords(): Records {
  return [
    { key: "item:a", value: item("Milk", { qty: 2, aisle: "dairy" }) },
    { key: "item:b", value: item("Eggs", { qty: 3, aisle: "dairy", mine: undefined, from: [{ kind: "recipe", id: "recipe:b21c", title: "Lasagna", qty: 3 }] }) },
    { key: "item:c", value: item("Chopped tomatoes", { qty: 2, unit: "can", aisle: "pantry", mine: undefined, from: [{ kind: "recipe", id: "recipe:b21c", title: "Lasagna", qty: 2, unit: "can" }] }) },
    { key: "item:d", value: item("Bread", { done: true, doneAt: "2026-11-30T17:00:00.000Z", aisle: "bakery" }) },
    { key: "item:e", value: item("Green beans", { aisle: "produce" }) },
    { key: "item:f", value: item("Green tea", { aisle: "drinks" }) },
    { key: "known:milk", value: { $type: "grocery.known", name: "Milk", aisle: "dairy", count: 6, lastAt: "2026-11-20T18:00:00.000Z" } },
    { key: "settings:self", value: { $type: "grocery.settings", preset: "custom", look: "paper", group: "recipe" } },
  ];
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const field of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[field]);
    }
    Object.freeze(value);
  }
  return value;
}

function call(verb: string, input: Value, records: Records = baseRecords()): Outcome {
  const outcome = tools.handlers[verb](input, deepFreeze(JSON.parse(JSON.stringify(records))), NOW);
  return JSON.parse(JSON.stringify(outcome));
}

function written(outcome: Outcome, key: string): Value | undefined {
  for (const op of outcome.ops || []) {
    if (op.key === key && op.op === "set") {
      return op.value;
    }
  }
  return undefined;
}

function writtenNamed(outcome: Outcome, name: string): Value | undefined {
  for (const op of outcome.ops || []) {
    if (op.op === "set" && op.key.startsWith("item:") && op.value && op.value.name === name) {
      return op.value;
    }
  }
  return undefined;
}

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

function expectWritesFit(outcome: Outcome) {
  expect(outcome.refused).toBeUndefined();
  expect(Array.isArray(outcome.ops)).toBe(true);
  for (const op of outcome.ops || []) {
    if (op.op === "set") {
      expect(schemaProblem(op.key, op.value as Value), op.key).toBeNull();
    }
  }
}

function expectRefused(outcome: Outcome, reason: string) {
  expect(outcome.refused).toBe(reason);
  expect(outcome.ops).toBeUndefined();
  expect(outcome.result.text.length).toBeGreaterThan(0);
}

describe("grocery: the bundle passes the deploy gate", () => {
  it("has a valid manifest, types, agent block and tools", () => {
    expect(validateManifest(manifest, "grocery")).toEqual([]);
    expect(typesBlockProblems(manifest.types, "grocery")).toEqual([]);
    expect(checkBundleFiles(html, manifestText, "grocery", toolsText).problems).toEqual([]);
    expect(sidekickToolsProblems(manifest, toolsText, html, "grocery")).toEqual([]);
  });

  it("carries the page's own logic, refused once the page changes it", () => {
    const blocks = copiedBlocks(toolsText);
    // Two copied blocks: the settings engine and GroceryLogic (the classic four join the new repair line, founder 2026-11-30)
    expect(blocks.length).toBe(2);
    expect((blocks[0].text as string).startsWith("// Midas settings engine for Sidekicks")).toBe(true);
    expect((blocks[1].text as string).startsWith("var GroceryLogic = (function createGroceryLogic() {")).toBe(true);
    for (const block of blocks) {
      expect(html.includes(block.text as string)).toBe(true);
    }
    const changedPage = html.replace("const TRIP_MS = 2 * 3600000;", "const TRIP_MS = 3 * 3600000;");
    expect(changedPage).not.toBe(html);
    expect(sidekickToolsProblems(manifest, toolsText, changedPage, "grocery").join(" ")).toContain("no longer matches index.html");
  });

  it("starts on the founder's pick and reads the recipes hand-off", () => {
    expect(manifest.reads).toEqual(["recipes.groceryAdd"]);
    expect(manifest.name).toBe("Groceries");
    expect(html).toContain("readOtherSidekick(Logic.HANDOFF_TYPE)");
  });
});

describe("grocery: tools", () => {
  it("add merges into what is listed and adds the rest", () => {
    const outcome = call("add", { items: [{ name: "Milk", qty: 1, unit: null, note: null }, { name: "Basil", qty: null, unit: null, note: "fresh" }, { name: "Flour", qty: 500, unit: "g", note: null }] });
    expectWritesFit(outcome);
    expect(written(outcome, "item:a")).toMatchObject({ name: "Milk", qty: 3 });
    expect(writtenNamed(outcome, "Basil")).toMatchObject({ note: "fresh", done: false, waiting: false, mine: true, aisle: "produce" });
    expect(writtenNamed(outcome, "Flour")).toMatchObject({ qty: 500, unit: "g", aisle: "pantry" });
    expect(outcome.result.text).toBe("Added 3 Milk, Basil, 500 g Flour");
    expect(outcome.result).toMatchObject({ added: 2, merged: 1 });
  });

  it("add refuses an empty request", () => {
    expectRefused(call("add", { items: [{ name: " ", qty: null, unit: null, note: null }] }), "no-item");
  });

  it("check puts an item in the cart, uncheck takes it out", () => {
    const checked = call("check", { name: "milk" });
    expectWritesFit(checked);
    expect(written(checked, "item:a")).toMatchObject({ done: true, doneAt: NOW });
    expect(written(checked, "known:milk")).toMatchObject({ count: 7 });
    expect(checked.result.text).toBe("Milk in Cart");
    const unchecked = call("uncheck", { name: "bread" });
    expectWritesFit(unchecked);
    expect(written(unchecked, "item:d")).toMatchObject({ done: false });
    expect((written(unchecked, "item:d") as Value).doneAt).toBeUndefined();
  });

  it("refuses words that fit two items, or none", () => {
    expectRefused(call("check", { name: "green" }), "ambiguous");
    expectRefused(call("check", { name: "caviar" }), "not-on-list");
    expectRefused(call("uncheck", { name: "milk" }), "not-in-cart");
  });

  it("edit changes the amount, aisle and repeat, and teaches the aisle", () => {
    const outcome = call("edit", { name: "Milk", newName: null, qty: 1, unit: "l", note: null, aisle: "drinks", repeat: "week" });
    expectWritesFit(outcome);
    expect(written(outcome, "item:a")).toMatchObject({ qty: 1, unit: "l", aisle: "drinks", repeat: "week" });
    expect(written(outcome, "known:milk")).toMatchObject({ aisle: "drinks" });
    expect(outcome.result.text).toBe("Changed 1 l Milk, Drinks, Weekly");
  });

  it("edit with nothing to change is refused", () => {
    expectRefused(call("edit", { name: "Milk", newName: null, qty: null, unit: null, note: null, aisle: null, repeat: null }), "nothing-to-change");
  });

  it("remove hides one item: the hidden: copy first, then the item leaves (founder, 2026-11-30, pick 1)", () => {
    const outcome = call("remove", { name: "bread" });
    expectWritesFit(outcome);
    const bread = baseRecords()[3].value;
    expect(outcome.ops).toEqual([
      { op: "set", key: "hidden:item-d", value: { $type: "grocery.hidden", hiddenAt: NOW, key: "item:d", value: bread } },
      { op: "delete", key: "item:d" },
    ]);
    expect(outcome.result.text).toBe("Deleted Bread");
  });

  it("remove_recipe takes only that recipe's share", () => {
    const records = baseRecords();
    records[1] = { key: "item:b", value: item("Eggs", { qty: 5, aisle: "dairy", from: [{ kind: "recipe", id: "recipe:b21c", title: "Lasagna", qty: 3 }] }) };
    const outcome = call("remove_recipe", { recipe: "lasagna" }, records);
    expectWritesFit(outcome);
    expect(written(outcome, "item:b")).toMatchObject({ qty: 2 });
    expect(outcome.ops).toContainEqual({ op: "delete", key: "item:c" });
    expect(outcome.result.text).toBe("Removed Lasagna");
    expectRefused(call("remove_recipe", { recipe: "pancakes" }), "no-recipe");
  });

  it("clear_cart clears bought items; a repeat item waits for its day", () => {
    const records = baseRecords();
    records.push({ key: "item:g", value: item("Coffee", { done: true, doneAt: "2026-11-30T16:00:00.000Z", repeat: "2weeks", aisle: "pantry" }) });
    const outcome = call("clear_cart", {}, records);
    expectWritesFit(outcome);
    expect(outcome.ops).toContainEqual({ op: "delete", key: "item:d" });
    expect(written(outcome, "item:g")).toMatchObject({ waiting: true, done: false, backOn: "2026-12-14" });
    expect(outcome.result.text).toBe("Cleared 2");
    const empty = baseRecords().slice(0, 3);
    expectRefused(call("clear_cart", {}, empty), "cart-empty");
  });

  it("list says what is left and what is in the cart", () => {
    const outcome = call("list", {});
    expect(outcome.ops).toEqual([]);
    expect(outcome.result.text).toBe("5 to buy: 2 Milk, 3 Eggs, 2 cans Chopped tomatoes, Green beans, Green tea. In cart: Bread");
  });

  it("set_setting changes one option and refuses what is not offered", () => {
    const outcome = call("set_setting", { field: "group", value: "aisle" });
    expectWritesFit(outcome);
    expect(written(outcome, "settings:self")).toMatchObject({ group: "aisle", look: "paper", preset: "custom" });
    expectRefused(call("set_setting", { field: "look", value: "neon" }), "not-offered");
    expectRefused(call("set_setting", { field: "look", value: "paper" }), "nothing-to-change");
  });

  it("tells jess what is on the list, the cart, repeats and recipes", () => {
    const context = JSON.parse(JSON.stringify(tools.context(baseRecords(), NOW)));
    expect(context.toBuy).toContain("2 Milk");
    expect(context.inCart).toEqual(["Bread"]);
    expect(context.recipes).toEqual(["Lasagna"]);
    expect(context.groupedBy).toBe("recipe");
  });

  it("has a handler for every tool and a tool for every handler", () => {
    const verbs: string[] = [];
    for (const tool of manifest.agent.tools) {
      verbs.push(tool.name.slice("grocery.".length));
    }
    verbs.sort();
    const handlers = Object.keys(tools.handlers);
    handlers.sort();
    expect(handlers).toEqual(verbs);
  });
});
