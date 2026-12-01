// The Recipes Sidekick's record types and tools (docs/primitives/recipes/recipe.md, section 4;
// jess router, founder 2026-10-21: every action a person can take in the page is a tool).
// sidekicks/recipes/tools.js is loaded the way the deploy gate and the phone load it; every tool is
// called on real-shaped records and every record it would write is checked against manifest.json,
// as the shell's write gate checks it.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { checkBundleFiles, pageOffersAction } from "../scripts/bundle-tools.mjs";
import { copiedBlocks, loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/recipes/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifestText = readFileSync(new URL("manifest.json", folder), "utf8");
const manifest = JSON.parse(manifestText);

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

// Saturday Nov 28, 2026, 10:00 in Los Angeles
const NOW = "2026-11-28T18:00:00.000Z";
const NOW_MS = Date.parse(NOW);

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string; [field: string]: unknown } };

function lasagna(fields: Value = {}): Value {
  return {
    $type: "recipes.recipe", title: "Lasagna", servings: 4, cookedCount: 2, importedFrom: "text",
    createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
    ingredients: [
      { id: "i1", line: "1 lb ricotta", qty: 1, unit: "lb", name: "ricotta" },
      { id: "i2", line: "2 eggs", qty: 2, name: "eggs" },
      { id: "i3", line: "Salt to taste", name: "Salt", note: "to taste", scale: false },
      { id: "i4", line: "2 cups crushed tomatoes", qty: 2, unit: "cup", name: "crushed tomatoes" },
    ],
    steps: [
      { id: "s1", text: "Mix the ricotta and eggs." },
      { id: "s2", text: "Layer everything in a dish." },
      { id: "s3", text: "Bake 45-50 minutes until bubbling." },
    ],
    ...fields,
  };
}

function baseRecords(): Records {
  return [
    { key: "recipe:las", value: lasagna() },
    { key: "recipe:bb", value: { $type: "recipes.recipe", title: "Banana bread", servings: 8, ingredients: [{ id: "b1", line: "3 bananas", qty: 3, name: "bananas" }], steps: [{ id: "t1", text: "Bake 1 hour." }], createdAt: "2026-11-02T00:00:00.000Z" } },
    { key: "recipe:bp", value: { $type: "recipes.recipe", title: "Banana pancakes", ingredients: [], steps: [{ id: "p1", text: "Fry." }], createdAt: "2026-11-03T00:00:00.000Z" } },
    { key: "recipe:old", value: { $type: "recipes.recipe", title: "Old soup", ingredients: [], steps: [], createdAt: "2026-10-01T00:00:00.000Z", deletedAt: "2026-11-20T00:00:00.000Z" } },
    { key: "recent:main", value: { $type: "recipes.recent", items: [{ title: "Lasagna" }] } },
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

function call(verb: string, input: Value, records: Records = baseRecords(), now: string = NOW): Outcome {
  const outcome = tools.handlers[verb](input, deepFreeze(records), now);
  return JSON.parse(JSON.stringify(outcome));
}

function writtenValue(outcome: Outcome, key: string): Value {
  for (const op of outcome.ops || []) {
    if (op.key === key && op.op === "set") {
      return op.value as Value;
    }
  }
  throw new Error("nothing written to " + key);
}

function keyWithPrefix(outcome: Outcome, prefix: string): string {
  for (const op of outcome.ops || []) {
    if (op.key.startsWith(prefix)) {
      return op.key;
    }
  }
  throw new Error("no op on " + prefix);
}

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

function expectSchemaValid(outcome: Outcome) {
  expect(outcome.refused).toBeUndefined();
  expect(Array.isArray(outcome.ops)).toBe(true);
  for (const op of outcome.ops || []) {
    if (op.op === "set") {
      expect(schemaProblem(op.key, op.value as Value), op.key).toBeNull();
    } else {
      expect(op.op).toBe("delete");
    }
  }
}

function expectRefused(outcome: Outcome, reason: string) {
  expect(outcome.refused).toBe(reason);
  expect(outcome.ops).toBeUndefined();
  expect(outcome.result.text.length).toBeGreaterThan(0);
}

function withRecord(records: Records, key: string, value: Value): Records {
  return records.concat([{ key, value }]);
}

describe("recipes: the files agree", () => {
  it("passes the whole deploy gate (page, manifest, tools)", () => {
    expect(checkBundleFiles(html, manifestText, "recipes", toolsText).problems).toEqual([]);
    expect(sidekickToolsProblems(manifest, toolsText, html, "recipes")).toEqual([]);
  });

  it("tools.js carries the page's RecipesLogic block, character for character", () => {
    const blocks = copiedBlocks(toolsText);
    // Two copied blocks: the settings engine and RecipesLogic (Recipes joins the new repair line with look settings, founder 2026-11-30, pick 3)
    expect(blocks.length).toBe(2);
    expect(blocks[0].text.startsWith("// Midas settings engine for Sidekicks")).toBe(true);
    expect(blocks[1].text).toContain("var RecipesLogic = (function createRecipesLogic() {");
    for (const block of blocks) {
      expect(html).toContain(block.text);
    }
  });

  it("has a tool for every verb and a handler for every tool, page actions named in the page", () => {
    const verbs: string[] = [];
    for (const tool of manifest.agent.tools) {
      verbs.push(tool.name.replace("recipes.", ""));
      for (const action of tool._meta["midas/page-actions"]) {
        expect(pageOffersAction(html, action), action).toBe(true);
      }
    }
    expect(verbs.sort()).toEqual(Object.keys(tools.handlers).sort());
    expect(verbs).toContain("add_to_groceries");
    expect(verbs).toContain("start_timer");
  });

  it("declares only its own record types, with no photo, tags or Cook Soon fields (founder, 2026-11-28)", () => {
    expect(Object.keys(manifest.types).sort()).toEqual(["grocery-add:", "recent:", "recipe:", "reminder:", "settings:"]);
    const recipeFields = Object.keys(manifest.types["recipe:"].schema.properties);
    for (const field of ["photo", "tags", "cookSoon", "favorite"]) {
      expect(recipeFields).not.toContain(field);
    }
  });
});

describe("recipes.add", () => {
  it("saves a recipe as the page does, and updates the widget's list", () => {
    const outcome = call("add", { title: "pancakes", ingredients: ["1 cup flour", "2 eggs", "1 cup milk"], steps: ["Whisk.", "Fry 2 minutes a side."], servings: 4, notes: null });
    expectSchemaValid(outcome);
    const key = keyWithPrefix(outcome, "recipe:");
    const value = writtenValue(outcome, key);
    expect(value.title).toBe("Pancakes");
    expect(value.servings).toBe(4);
    expect(value.importedFrom).toBe("agent");
    expect("notes" in value).toBe(false);
    expect((value.ingredients as Value[])[0]).toMatchObject({ line: "1 cup flour", qty: 1, unit: "cup", name: "flour" });
    expect((value.steps as Value[]).length).toBe(2);
    expect(writtenValue(outcome, "recent:main")).toEqual({ items: [{ title: "Pancakes" }, { title: "Banana pancakes" }, { title: "Banana bread" }] });
    expect(outcome.result.text).toBe("Saved Pancakes");
  });

  it("refuses a recipe with no name", () => {
    expectRefused(call("add", { title: "  ", ingredients: [], steps: [], servings: null, notes: null }), "no-title");
  });
});

describe("recipes.find and recipes.show", () => {
  it("finds by title and ingredient, never the Trash", () => {
    expect(call("find", { query: "banana" }).result.titles).toEqual(["Banana pancakes", "Banana bread"]);
    expect(call("find", { query: "ricotta" }).result.titles).toEqual(["Lasagna"]);
    expect(call("find", { query: "soup" }).result.text).toBe("No Matches");
    expect(call("find", { query: "" }).ops).toEqual([]);
  });

  it("reads a recipe scaled to servings, salt left as written", () => {
    const outcome = call("show", { title: "lasagna", servings: 8 });
    expect(outcome.ops).toEqual([]);
    expect(outcome.result.servings).toBe(8);
    expect(outcome.result.ingredients).toEqual(["2 lb ricotta", "4 eggs", "Salt to taste", "4 cups crushed tomatoes"]);
    expect(outcome.result.steps).toEqual(["1. Mix the ricotta and eggs.", "2. Layer everything in a dish.", "3. Bake 45-50 minutes until bubbling."]);
    expect(call("show", { title: "lasagna", servings: null }).result.ingredients).toEqual(["1 lb ricotta", "2 eggs", "Salt to taste", "2 cups crushed tomatoes"]);
  });

  it("asks which one when a name fits several, and says when none fits", () => {
    const ambiguous = call("show", { title: "banana", servings: null });
    expectRefused(ambiguous, "ambiguous");
    expect(ambiguous.result.text).toContain("Banana bread");
    expectRefused(call("show", { title: "pizza", servings: null }), "not-found");
    expectRefused(call("show", { title: "old soup", servings: null }), "not-found");
  });
});

describe("recipes.edit", () => {
  it("renames, changes servings and replaces steps, keeping step ids by position", () => {
    const outcome = call("edit", { title: "lasagna", newTitle: "Sunday lasagna", servings: 6, notes: "Double the cheese.", ingredients: null, steps: ["Mix it.", "Layer it.", "Bake 40 minutes.", "Rest 10 minutes."] });
    expectSchemaValid(outcome);
    const value = writtenValue(outcome, "recipe:las");
    expect(value.title).toBe("Sunday lasagna");
    expect(value.servings).toBe(6);
    expect(value.notes).toBe("Double the cheese.");
    expect(value.updatedAt).toBe(NOW);
    const steps = value.steps as Value[];
    expect(steps.length).toBe(4);
    expect(steps[0].id).toBe("s1");
    expect(steps[2]).toEqual({ id: "s3", text: "Bake 40 minutes." });
    expect(steps[3].id).not.toBe("s3");
    expect((value.ingredients as Value[]).length).toBe(4);
  });
});

describe("recipes.delete, restore and mark_cooked", () => {
  it("moves to the Trash and back", () => {
    const deleted = call("delete", { title: "lasagna" });
    expectSchemaValid(deleted);
    expect(writtenValue(deleted, "recipe:las").deletedAt).toBe(NOW);
    expect(writtenValue(deleted, "recent:main")).toEqual({ items: [{ title: "Banana pancakes" }, { title: "Banana bread" }] });
    const restored = call("restore", { title: "old soup" });
    expectSchemaValid(restored);
    expect("deletedAt" in writtenValue(restored, "recipe:old")).toBe(false);
    expectRefused(call("restore", { title: "lasagna" }), "not-found");
  });

  it("counts a cook and puts the recipe first in the widget's list", () => {
    const outcome = call("mark_cooked", { title: "banana bread" });
    expectSchemaValid(outcome);
    const value = writtenValue(outcome, "recipe:bb");
    expect(value.cookedCount).toBe(1);
    expect(value.lastCookedAt).toBe(NOW);
    expect((writtenValue(outcome, "recent:main").items as Value[])[0]).toEqual({ title: "Banana bread" });
  });
});

describe("recipes.add_to_groceries", () => {
  it("writes the agreed hand-off, scaled, without salt and what the user has", () => {
    const outcome = call("add_to_groceries", { title: "lasagna", servings: 2, skip: ["egg"] });
    expectSchemaValid(outcome);
    const key = keyWithPrefix(outcome, "grocery-add:");
    const value = writtenValue(outcome, key);
    expect(value.source).toEqual({ kind: "recipe", id: "recipe:las", title: "Lasagna" });
    expect(value.items).toEqual([
      { name: "Ricotta", qty: 0.5, unit: "lb", line: "1 lb ricotta", aisle: "dairy" },
      { name: "Crushed tomatoes", qty: 1, unit: "cup", line: "2 cups crushed tomatoes", aisle: "pantry" },
    ]);
    expect(outcome.result.text).toBe("Added 2 to Groceries");
    expect(outcome.ops?.length).toBe(1);
  });

  it("refuses when nothing is left to add", () => {
    expectRefused(call("add_to_groceries", { title: "banana bread", servings: null, skip: ["bananas"] }), "nothing-to-add");
  });
});

describe("recipes.start_timer and stop_timer", () => {
  it("starts the time the step says as an alarm", () => {
    const outcome = call("start_timer", { title: "lasagna", step: 3, minutes: null });
    expectSchemaValid(outcome);
    expect(outcome.ops?.length).toBe(1);
    const value = writtenValue(outcome, "reminder:timer-las-s3");
    expect(value.at).toBe(new Date(NOW_MS + 45 * 60000).toISOString());
    expect(value.reminderType).toBe("alarm");
    expect(value.title).toBe("Bake: Lasagna");
    expect(value.timeZone).toBe("America/Los_Angeles");
    expect(outcome.result.text).toBe("Started 45 min timer");
  });

  it("takes minutes said over the step's own, and refuses a step with no time or no such step", () => {
    const said = call("start_timer", { title: "lasagna", step: 1, minutes: 5 });
    expect(writtenValue(said, "reminder:timer-las-s1").minutes).toBe(5);
    expectRefused(call("start_timer", { title: "lasagna", step: 2, minutes: null }), "no-time");
    expectRefused(call("start_timer", { title: "lasagna", step: 9, minutes: 5 }), "no-step");
  });

  it("stops one step's timer, or all of a recipe's, and says when none runs", () => {
    const running = withRecord(withRecord(baseRecords(), "reminder:timer-las-s3", { $type: "recipes.timer", title: "Bake: Lasagna", at: "2026-11-28T18:45:00.000Z", timeZone: "America/Los_Angeles" }),
      "reminder:timer-las-s1", { $type: "recipes.timer", title: "Mix: Lasagna", at: "2026-11-28T18:05:00.000Z", timeZone: "America/Los_Angeles" });
    expect(call("stop_timer", { title: "lasagna", step: 3 }, running).ops).toEqual([{ op: "delete", key: "reminder:timer-las-s3" }]);
    const all = call("stop_timer", { title: "lasagna", step: null }, running);
    expect(all.ops?.length).toBe(2);
    expect(all.result.text).toBe("Stopped 2 timers");
    expectRefused(call("stop_timer", { title: "lasagna", step: null }), "no-timer");
  });
});

describe("recipes: what jess is told", () => {
  it("lists live recipes and running timers", () => {
    const records = withRecord(baseRecords(), "reminder:timer-las-s3", { $type: "recipes.timer", title: "Bake: Lasagna", at: "2026-11-28T18:45:00.000Z", timeZone: "America/Los_Angeles" });
    const context = JSON.parse(JSON.stringify(tools.context(deepFreeze(records), NOW)));
    expect(context.recipes).toEqual(["Banana pancakes", "Banana bread", "Lasagna"]);
    expect(context.recipeCount).toBe(3);
    expect(context.runningTimers).toEqual([{ title: "Bake: Lasagna", minutesLeft: 45 }]);
  });
});
