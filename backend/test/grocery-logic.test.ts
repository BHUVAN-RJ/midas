// The Groceries Sidekick's own logic (docs/primitives/grocery/, founder picks 2026-11-28):
// GroceryLogic is taken out of sidekicks/grocery/index.html and run on its own, the way tools.js
// carries it. Words to amounts, the merge rule (records.md section 1), learned aisles, the cart,
// repeat items, the recipes hand-off and its removal, and every record checked against the
// manifest's schemas as the shell's write gate checks them.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";

const html = readFileSync(new URL("../../sidekicks/grocery/index.html", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../../sidekicks/grocery/manifest.json", import.meta.url), "utf8"));

function groceryLogicSource(pageHtml: string) {
  const start = pageHtml.indexOf("var GroceryLogic = (function createGroceryLogic() {");
  const end = pageHtml.indexOf("\n})();\n", start) + "\n})();\n".length;
  if (start === -1 || end <= start) {
    throw new Error("GroceryLogic is not in index.html");
  }
  return pageHtml.slice(start, end);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Logic: any = vm.runInNewContext(groceryLogicSource(html) + "\n;GroceryLogic;", {});

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };

const NOW = "2026-11-30T18:00:00.000Z"; // Monday Nov 30, 2026, 10:00 in Los Angeles
const RECIPE = { kind: "recipe", id: "recipe:b21c", title: "Lasagna" };

function keys(prefix: string) {
  let count = 0;
  return function makeKey() {
    count += 1;
    return prefix + count;
  };
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function add(records: Records, text: string, source: Value | null = null) {
  const plan = Logic.planAddMany(records, Logic.splitEntries(text), source, "main", NOW, keys("item:t" + records.length + "-"));
  return plain(plan) as { ops: Op[]; keys: string[]; added: number; merged: number; records: Records };
}

function addInputs(records: Records, inputs: Value[], source: Value | null = null) {
  const plan = Logic.planAddMany(records, inputs, source, "main", NOW, keys("item:s" + records.length + "-"));
  return plain(plan) as { ops: Op[]; keys: string[]; added: number; merged: number; records: Records };
}

function items(records: Records) {
  const found: Value[] = [];
  for (const record of records) {
    if (record.key.startsWith("item:")) {
      found.push(record.value);
    }
  }
  return found;
}

function itemNamed(records: Records, name: string) {
  for (const value of items(records)) {
    if (value.name === name) {
      return value;
    }
  }
  return undefined;
}

function keyNamed(records: Records, name: string) {
  for (const record of records) {
    if (record.key.startsWith("item:") && record.value.name === name) {
      return record.key;
    }
  }
  throw new Error("no " + name);
}

function hasKey(records: Records, key: string) {
  for (const record of records) {
    if (record.key === key) {
      return true;
    }
  }
  return false;
}

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

function expectOpsFitSchemas(ops: Op[]) {
  for (const op of ops) {
    if (op.op === "set") {
      expect(schemaProblem(op.key, op.value as Value), op.key).toBeNull();
    }
  }
}

describe("grocery: words to a name and an amount", () => {
  it("reads leading, glued and trailing amounts", () => {
    expect(plain(Logic.parseEntry("2 milk"))).toEqual({ name: "Milk", qty: 2 });
    expect(plain(Logic.parseEntry("200g flour"))).toEqual({ name: "Flour", qty: 200, unit: "g" });
    expect(plain(Logic.parseEntry("1.5 kg rice"))).toEqual({ name: "Rice", qty: 1.5, unit: "kg" });
    expect(plain(Logic.parseEntry("2 cans chopped tomatoes"))).toEqual({ name: "Chopped tomatoes", qty: 2, unit: "can" });
    expect(plain(Logic.parseEntry("milk x2"))).toEqual({ name: "Milk", qty: 2 });
    expect(plain(Logic.parseEntry("eggs 12"))).toEqual({ name: "Eggs", qty: 12 });
    expect(plain(Logic.parseEntry("½ lemon"))).toEqual({ name: "Lemon", qty: 0.5 });
    expect(plain(Logic.parseEntry("1/2 cup of sugar"))).toEqual({ name: "Sugar", qty: 0.5, unit: "cup" });
  });

  it("keeps a number that is part of the name", () => {
    expect(plain(Logic.parseEntry("2% milk"))).toEqual({ name: "2% milk" });
    expect(plain(Logic.parseEntry("7up"))).toEqual({ name: "7up" });
    expect(plain(Logic.parseEntry("0 cola"))).toEqual({ name: "0 cola" });
  });

  it("splits commas and lines into one entry each", () => {
    const entries = plain(Logic.splitEntries("eggs, bread,\n2 butter,,"));
    expect(entries).toEqual([{ name: "Eggs" }, { name: "Bread" }, { name: "Butter", qty: 2 }]);
  });
});

describe("grocery: adding merges instead of duplicating", () => {
  it("adds counts of the same thing, singular or plural", () => {
    const first = add([], "2 eggs");
    const second = add(first.records, "3 egg");
    expect(items(second.records).length).toBe(1);
    expect(itemNamed(second.records, "Eggs")!.qty).toBe(5);
    expect(second.merged).toBe(1);
  });

  it("converts inside one unit family and shows the larger unit", () => {
    const first = add([], "500g flour");
    const second = add(first.records, "1 kg flour");
    expect(itemNamed(second.records, "Flour")).toMatchObject({ qty: 1.5, unit: "kg" });
    const third = add(add([], "300 ml milk").records, "200ml milk");
    expect(itemNamed(third.records, "Milk")).toMatchObject({ qty: 500, unit: "ml" });
  });

  it("never adds a count to a weight: the other amount is kept beside it", () => {
    const records = add(add([], "2 onions").records, "200 g onion").records;
    const onion = itemNamed(records, "Onions")!;
    expect(onion.qty).toBe(2);
    expect(onion.also).toEqual([{ qty: 200, unit: "g" }]);
    expect(Logic.formatAmount(onion)).toBe("2 + 200 g");
  });

  it("brings an item in the cart back with the new amount only", () => {
    const records = add([], "2 milk").records;
    const tick = plain(Logic.planTick(records, keyNamed(records, "Milk"), NOW, true));
    const ticked = Logic.applyOps(records, tick.ops);
    const again = add(plain(ticked), "1 milk");
    expect(itemNamed(again.records, "Milk")).toMatchObject({ done: false, qty: 1 });
    expect(items(again.records).length).toBe(1);
  });

  it("writes done and waiting on every new item, so the widget's where matches", () => {
    const value = itemNamed(add([], "bread").records, "Bread")!;
    expect(value.done).toBe(false);
    expect(value.waiting).toBe(false);
    expect(value.list).toBe("main");
    expect(value.mine).toBe(true);
  });

  it("writes only records that fit the manifest", () => {
    const plan = add([], "2 milk, 200g flour, eggs x12, 2% milk");
    expectOpsFitSchemas(plan.ops);
  });
});

describe("grocery: aisles are guessed, and a move is remembered", () => {
  it("guesses common things and puts cans in the pantry", () => {
    expect(Logic.guessAisle("Bananas", undefined, null)).toBe("produce");
    expect(Logic.guessAisle("Chopped tomatoes", "can", null)).toBe("pantry");
    expect(Logic.guessAisle("Wood glue", undefined, null)).toBe("other");
  });

  it("uses the aisle the person moved it to next time", () => {
    const records = add([], "wood glue").records;
    const key = keyNamed(records, "Wood glue");
    const moved = Logic.applyOps(records, Logic.planEdit(records, key, { aisle: "household" }, NOW));
    const withoutItem = Logic.applyOps(moved, [{ op: "delete", key: key }]);
    const again = add(plain(withoutItem), "wood glue");
    expect(itemNamed(again.records, "Wood glue")!.aisle).toBe("household");
  });
});

describe("grocery: the cart", () => {
  it("clears bought items and keeps known: for Buy Again", () => {
    const records = add([], "milk, bread").records;
    const tick = plain(Logic.planTick(records, keyNamed(records, "Milk"), NOW, true));
    const ticked = plain(Logic.applyOps(records, tick.ops));
    const clear = plain(Logic.planClearCart(ticked, "main", Date.parse(NOW)));
    expect(clear.count).toBe(1);
    const after = plain(Logic.applyOps(ticked, clear.ops));
    expect(itemNamed(after, "Milk")).toBeUndefined();
    expect(Logic.suggestions(after, "", 8)).toContain("Milk");
    expect(Logic.suggestions(after, "", 8)).not.toContain("Bread");
  });

  it("clears 2 hours after the last tick with clearCart trip, not before", () => {
    const records = add([], "milk").records;
    const tick = plain(Logic.planTick(records, keyNamed(records, "Milk"), NOW, true));
    const ticked = plain(Logic.applyOps(records, tick.ops));
    const settings = Logic.settingsFrom({ clearCart: "trip" });
    expect(Logic.planAutoClear(ticked, settings, Date.parse(NOW) + 119 * 60000).count).toBe(0);
    expect(Logic.planAutoClear(ticked, settings, Date.parse(NOW) + 121 * 60000).count).toBe(1);
    expect(Logic.planAutoClear(ticked, Logic.settingsFrom({ clearCart: "manual" }), Date.parse(NOW) + 99 * 3600000).count).toBe(0);
  });

  it("clears at 04:00 the next day with clearCart day", () => {
    const records = add([], "milk").records;
    const ticked = plain(Logic.applyOps(records, Logic.planTick(records, keyNamed(records, "Milk"), NOW, true).ops));
    const settings = Logic.settingsFrom({ clearCart: "day" });
    const beforeFour = Date.parse("2026-12-01T11:59:00.000Z"); // Dec 1, 03:59 in Los Angeles
    const afterFour = Date.parse("2026-12-01T12:01:00.000Z");
    expect(Logic.planAutoClear(ticked, settings, beforeFour).count).toBe(0);
    expect(Logic.planAutoClear(ticked, settings, afterFour).count).toBe(1);
  });

  it("gives a widget tick its time when the page opens", () => {
    const records = add([], "milk").records;
    const key = keyNamed(records, "Milk");
    const widgetTicked = plain(Logic.applyOps(records, [{ op: "set", key: key, value: { ...itemNamed(records, "Milk"), done: true } }]));
    const ops = plain(Logic.planFillDoneAt(widgetTicked, NOW));
    expect(ops.length).toBe(1);
    expect(ops[0].value.doneAt).toBe(NOW);
  });
});

describe("grocery: repeat items (founder, 2026-11-28)", () => {
  function boughtWeeklyMilk() {
    const records = add([], "2 milk").records;
    const key = keyNamed(records, "Milk");
    const repeating = plain(Logic.applyOps(records, Logic.planEdit(records, key, { repeat: "week" }, NOW)));
    const ticked = plain(Logic.applyOps(repeating, Logic.planTick(repeating, key, NOW, true).ops));
    const cleared = plain(Logic.applyOps(ticked, Logic.planClearCart(ticked, "main", Date.parse(NOW)).ops));
    return { records: cleared, key: key };
  }

  it("waits after the cart is cleared, 7 days from the day it was bought", () => {
    const { records } = boughtWeeklyMilk();
    expect(itemNamed(records, "Milk")).toMatchObject({ waiting: true, done: false, backOn: "2026-12-07", repeat: "week", qty: 2 });
    const view = plain(Logic.listView(records, Logic.settingsFrom(null), "main"));
    expect(view.open).toBe(0);
    expect(view.waiting.length).toBe(1);
  });

  it("comes back on its day, not the day before", () => {
    const { records } = boughtWeeklyMilk();
    expect(Logic.planReturnRepeats(records, Date.parse("2026-12-06T20:00:00.000Z")).length).toBe(0);
    const ops = plain(Logic.planReturnRepeats(records, Date.parse("2026-12-07T17:00:00.000Z")));
    expect(ops.length).toBe(1);
    expect(ops[0].value).toMatchObject({ waiting: false, done: false, qty: 2 });
    expect(ops[0].value.backOn).toBeUndefined();
    expectOpsFitSchemas(ops);
  });

  it("counts 2 weeks and a month, the 31st landing on the month's last day", () => {
    expect(Logic.backOnAfter("2026-11-30", "2weeks")).toBe("2026-12-14");
    expect(Logic.backOnAfter("2026-01-31", "month")).toBe("2026-02-28");
    expect(Logic.backOnAfter("2026-12-15", "month")).toBe("2027-01-15");
  });

  it("is removed, not kept waiting, when repeating is stopped while it waits", () => {
    const { records, key } = boughtWeeklyMilk();
    expect(plain(Logic.planEdit(records, key, { repeat: "" }, NOW))).toEqual([{ op: "delete", key: key }]);
  });

  it("comes back early when added again", () => {
    const { records } = boughtWeeklyMilk();
    const again = add(records, "milk");
    expect(itemNamed(again.records, "Milk")).toMatchObject({ waiting: false, done: false, repeat: "week" });
    expect(items(again.records).length).toBe(1);
  });
});

describe("grocery: the recipes hand-off (records.md section 5)", () => {
  const handoff = {
    key: "grocery-add:7f3a",
    value: {
      items: [{ name: "Eggs", qty: 3, line: "3 large eggs" }, { name: "Flour", qty: 200, unit: "g" }, { name: "Chopped tomatoes", qty: 2, unit: "can" }, { name: "Lemon", note: "zest only" }],
      source: RECIPE,
      createdAt: NOW,
    },
  };

  it("adds each ingredient once, with the recipe on it, and marks the hand-off taken", () => {
    const records = add([], "2 eggs").records;
    const plan = plain(Logic.planTakeHandoffs(records, [handoff], NOW, keys("item:h")));
    const after = plain(Logic.applyOps(records, plan.ops));
    expect(itemNamed(after, "Eggs")).toMatchObject({ qty: 5, mine: true });
    expect(itemNamed(after, "Eggs")!.from).toEqual([{ kind: "recipe", id: "recipe:b21c", title: "Lasagna", qty: 3 }]);
    expect(itemNamed(after, "Chopped tomatoes")!.from).toEqual([{ kind: "recipe", id: "recipe:b21c", title: "Lasagna", qty: 2, unit: "can" }]);
    expect(itemNamed(after, "Lemon")).toMatchObject({ note: "zest only" });
    expect(plan.results).toEqual([{ title: "Lasagna", id: "recipe:b21c", added: 3, merged: 1 }]);
    expect(hasKey(after, "taken:7f3a")).toBe(true);
    expectOpsFitSchemas(plan.ops);
    const twice = plain(Logic.planTakeHandoffs(after, [handoff], NOW, keys("item:h2")));
    expect(twice.ops).toEqual([]);
  });

  it("takes the recipe's share back off, leaving what the person added", () => {
    const records = add([], "2 eggs").records;
    const taken = plain(Logic.applyOps(records, Logic.planTakeHandoffs(records, [handoff], NOW, keys("item:h")).ops));
    const removal = plain(Logic.planRemoveRecipe(taken, "recipe:b21c"));
    const after = plain(Logic.applyOps(taken, removal.ops));
    expect(removal.title).toBe("Lasagna");
    expect(itemNamed(after, "Eggs")).toMatchObject({ qty: 2 });
    expect(itemNamed(after, "Eggs")!.from).toBeUndefined();
    expect(itemNamed(after, "Flour")).toBeUndefined();
    expect(itemNamed(after, "Chopped tomatoes")).toBeUndefined();
    expect(itemNamed(after, "Lemon")).toBeUndefined();
  });

  it("keeps another recipe's share when one recipe is removed", () => {
    const pancakes = { kind: "recipe", id: "recipe:p1", title: "Pancakes" };
    const both = addInputs(addInputs([], [{ name: "Flour", qty: 200, unit: "g" }], pancakes).records, [{ name: "Flour", qty: 1, unit: "kg" }], RECIPE).records;
    expect(itemNamed(both, "Flour")).toMatchObject({ qty: 1.2, unit: "kg" });
    const after = plain(Logic.applyOps(both, Logic.planRemoveRecipe(both, "recipe:b21c").ops));
    expect(itemNamed(after, "Flour")).toMatchObject({ qty: 200, unit: "g" });
  });

  it("refuses nothing it cannot read: a hand-off with bad items adds the good ones", () => {
    const messy = { key: "grocery-add:bad", value: { items: [{ name: "" }, { qty: 2 }, "milk", { name: "Basil", qty: -1 }], source: {} } };
    const plan = plain(Logic.planTakeHandoffs([], [messy], NOW, keys("item:m")));
    const after = plain(Logic.applyOps([], plan.ops));
    expect(items(after).length).toBe(1);
    expect(itemNamed(after, "Basil")!.qty).toBeUndefined();
    expect(itemNamed(after, "Basil")!.from).toEqual([{ kind: "recipe", id: "recipe:unknown", title: "Recipe" }]);
  });
});

describe("grocery: settings start on the founder's pick", () => {
  it("is Cook with the Paper look when nothing is saved", () => {
    const settings = Logic.settingsFrom(null);
    expect(settings).toMatchObject({ look: "paper", group: "recipe", showSources: true, qtyStyle: "before", doneGoes: "cart", add: "bar" });
    expect(schemaProblem("settings:self", plain(Logic.settingsRecord(settings)))).toBeNull();
  });

  it("applies a preset on top of Basic and keeps the aisle order", () => {
    const moved = Logic.settingsAfterChange(Logic.settingsFrom(null), "aisleOrder", ["dairy", "produce"]);
    const store = Logic.settingsAfterChange(moved, "preset", "store");
    expect(store).toMatchObject({ preset: "store", textSize: "xl", doneGoes: "strike", look: "clean", group: "aisle" });
    expect(store.aisleOrder.slice(0, 2)).toEqual(["dairy", "produce"]);
    expect(Logic.settingsFrom(Logic.settingsRecord(store)).aisleOrder.length).toBe(11);
  });

  it("ignores values it does not offer", () => {
    expect(Logic.settingsFrom({ look: "neon", accent: "red", group: "aisle" })).toMatchObject({ look: "clean", accent: "#30A46C", group: "aisle" });
    expect(Logic.isChoice("look", "neon")).toBe(false);
    expect(Logic.isChoice("accent", "#123456")).toBe(true);
  });
});

describe("grocery: the list on screen", () => {
  it("groups by recipe, with no header when no recipe is on the list", () => {
    const own = add([], "milk, bread").records;
    const plainView = plain(Logic.listView(own, Logic.settingsFrom(null), "main"));
    expect(plainView.groups.length).toBe(1);
    expect(plainView.groups[0].title).toBe("");
    const withRecipe = addInputs(own, [{ name: "Onion", qty: 1 }], RECIPE).records;
    const view = plain(Logic.listView(withRecipe, Logic.settingsFrom(null), "main"));
    expect(view.groups[0].title).toBe("Lasagna");
    expect(view.groups[1].title).toBe("Other");
  });

  it("groups by aisle in the person's walk order", () => {
    const records = add([], "milk, apples").records;
    const settings = Logic.settingsFrom({ group: "aisle" });
    expect(plain(Logic.listView(records, settings, "main")).groups[0].id).toBe("produce");
    const dairyFirst = Logic.settingsFrom({ group: "aisle", aisleOrder: ["dairy", "produce"] });
    expect(plain(Logic.listView(records, dairyFirst, "main")).groups[0].id).toBe("dairy");
  });

  it("never suggests what is already on the list", () => {
    const records = plain(Logic.applyOps(add([], "milk").records, [{ op: "set", key: "known:eggs", value: { name: "Eggs", count: 4 } }, { op: "set", key: "known:milk", value: { name: "Milk", count: 9 } }]));
    expect(Logic.suggestions(records, "", 8)).toEqual(["Eggs"]);
    expect(Logic.suggestions(records, "eg", 4)).toEqual(["Eggs"]);
  });
});
