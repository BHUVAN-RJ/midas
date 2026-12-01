// The Recipes Sidekick's page logic (docs/primitives/recipes/; founder 2026-11-28: build the basic
// version, steps as cards one after the other with the timer right on the card, no photos, no
// tags, no Cook Soon). RecipesLogic is cut out of sidekicks/recipes/index.html and run on its own:
// ingredient lines, scaling, step times, pasted text, the grocery hand-off agreed with the grocery
// agent, and the widget record.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";

const folder = new URL("../../sidekicks/recipes/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

function logicSource(pageHtml: string) {
  const start = pageHtml.indexOf("var RecipesLogic = (function createRecipesLogic() {");
  const end = pageHtml.indexOf("\n})();\n", start) + "\n})();\n".length;
  return pageHtml.slice(start, end);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Logic: any = vm.runInNewContext(logicSource(html) + "\n;RecipesLogic;", { Date, Math, JSON, Intl, String, Number, Array, Object, RegExp, isNaN });

type Value = Record<string, unknown>;
const NOW_MS = Date.parse("2026-11-28T18:00:00.000Z");
const NOW = new Date(NOW_MS).toISOString();

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function bananaBread() {
  return Logic.newRecipe({
    title: "banana bread",
    servings: 8,
    ingredients: ["3 ripe bananas, mashed", "1/3 cup melted butter", "¾ cup sugar", "1 egg, beaten", "1 ½ cups flour", "Pinch of salt", "2-3 cloves garlic", "1 (14 oz) can tomatoes"],
    steps: ["1. Preheat the oven to 350°F.", "Mix everything together.", "Bake 55-60 minutes, until a toothpick comes out clean."],
    notes: "Freezes well.",
  }, NOW_MS);
}

function ingredientNamed(recipe: Value, name: string) {
  for (const ingredient of recipe.ingredients as Value[]) {
    if (ingredient.name === name) {
      return ingredient;
    }
  }
  throw new Error("no " + name);
}

describe("recipes logic: ingredient lines", () => {
  it("reads amounts, units, names and notes the way people write them", () => {
    expect(plain(Logic.parseIngredient("2 cups flour"))).toEqual({ line: "2 cups flour", qty: 2, unit: "cup", name: "flour" });
    expect(plain(Logic.parseIngredient("1 ½ cups milk"))).toMatchObject({ qty: 1.5, unit: "cup", name: "milk" });
    expect(plain(Logic.parseIngredient("1 1/2 tsp baking soda"))).toMatchObject({ qty: 1.5, unit: "tsp", name: "baking soda" });
    expect(plain(Logic.parseIngredient("2-3 cloves garlic, minced"))).toMatchObject({ qty: 2, qtyMax: 3, unit: "clove", name: "garlic", note: "minced" });
    expect(plain(Logic.parseIngredient("1 (14 oz) can tomatoes"))).toMatchObject({ qty: 1, unit: "can", name: "tomatoes", note: "14 oz" });
    expect(plain(Logic.parseIngredient("Pinch of salt"))).toMatchObject({ unit: "pinch", name: "salt", scale: false });
    expect(plain(Logic.parseIngredient("Salt to taste"))).toMatchObject({ name: "Salt", note: "to taste", scale: false });
    expect(Logic.parseIngredient("Fresh basil").qty).toBeUndefined();
  });

  it("scales by servings, counted things to the nearest half, never-scale lines left alone", () => {
    const recipe = bananaBread();
    const half = Logic.scaleFactor(recipe, 4);
    expect(half).toBe(0.5);
    expect(Logic.shownIngredient(ingredientNamed(recipe, "flour"), half).amount).toBe("¾ cup");
    expect(Logic.shownIngredient(ingredientNamed(recipe, "egg"), half).amount).toBe("½");
    expect(Logic.shownIngredient(ingredientNamed(recipe, "ripe bananas"), half).amount).toBe("1½");
    expect(Logic.shownIngredient(ingredientNamed(recipe, "garlic"), 2).amount).toBe("4–6 cloves");
    expect(Logic.shownIngredient(ingredientNamed(recipe, "salt"), 3).amount).toBe("pinch");
    expect(Logic.shownIngredient(ingredientNamed(recipe, "flour"), 1).amount).toBe("1½ cups");
  });

  it("does not scale a recipe that has no servings", () => {
    const recipe = Logic.newRecipe({ title: "Toast", ingredients: ["2 slices bread"], steps: ["Toast it."] }, NOW_MS);
    expect(recipe.servings).toBeUndefined();
    expect(Logic.scaleFactor(recipe, 6)).toBe(1);
  });
});

describe("recipes logic: steps and their timers", () => {
  it("finds the time a step says, the lower end of a range, hours as minutes", () => {
    expect(plain(Logic.stepTimes("Bake 55-60 minutes, until golden"))).toEqual([{ minutes: 55, said: "55-60 minutes" }]);
    expect(Logic.stepTimes("Simmer for 1 hour")[0].minutes).toBe(60);
    expect(Logic.stepTimes("Rest 10 mins, then bake 25 min").length).toBe(2);
    expect(Logic.stepTimes("Preheat the oven to 350°F.")).toEqual([]);
    expect(Logic.timerLabel(25)).toBe("25 min");
    expect(Logic.timerLabel(90)).toBe("1 h 30 min");
  });

  it("strips the numbers people type before steps", () => {
    const recipe = bananaBread();
    expect(recipe.steps[0].text).toBe("Preheat the oven to 350°F.");
    expect(recipe.steps.length).toBe(3);
  });

  it("writes a step timer as an alarm reminder the engine and the manifest accept", () => {
    const recipe = bananaBread();
    const value = plain(Logic.timerRecord("recipe:abc", recipe, 2, 55, NOW_MS, "America/Los_Angeles"));
    expect(value.at).toBe(new Date(NOW_MS + 55 * 60000).toISOString());
    expect(value.title).toBe("Bake: Banana bread");
    expect(value.reminderType).toBe("alarm");
    expect(value.step).toBe(recipe.steps[2].id);
    const key = Logic.timerKeyFor("recipe:abc", recipe.steps[2].id);
    expect(key).toBe("reminder:timer-abc-" + recipe.steps[2].id);
    expect(schemaProblem(key, value)).toBeNull();
  });

  it("clears stopped timers and ones that rang over an hour ago, keeps running ones", () => {
    const timers = [
      { key: "reminder:timer-a", value: { at: new Date(NOW_MS + 60000).toISOString() } },
      { key: "reminder:timer-b", value: { at: new Date(NOW_MS - 2 * 3600000).toISOString() } },
      { key: "reminder:timer-c", value: { at: new Date(NOW_MS - 60000).toISOString(), done: true } },
      { key: "reminder:timer-d", value: { at: new Date(NOW_MS - 30 * 60000).toISOString() } },
    ];
    expect(plain(Logic.staleTimerKeys(timers, NOW_MS))).toEqual(["reminder:timer-b", "reminder:timer-c"]);
  });
});

describe("recipes logic: a new recipe", () => {
  it("is valid against the manifest, with no photo, tags or Cook Soon fields", () => {
    const recipe = plain(bananaBread());
    expect(schemaProblem("recipe:x", recipe)).toBeNull();
    expect(recipe.title).toBe("Banana bread");
    expect(recipe.servings).toBe(8);
    expect(recipe.cookedCount).toBe(0);
    for (const field of ["photo", "tags", "cookSoon", "favorite"]) {
      expect(field in recipe).toBe(false);
    }
  });

  it("keeps a section heading line as the section of the lines under it", () => {
    const ingredients = plain(Logic.ingredientsFrom(["For the sauce:", "2 tbsp soy sauce", "1 tsp sugar"], NOW_MS));
    expect(ingredients.length).toBe(2);
    expect(ingredients[0].section).toBe("For the sauce");
    expect(ingredients[1].section).toBe("For the sauce");
  });

  it("splits pasted text into title, servings, ingredients and steps", () => {
    const parts = plain(Logic.splitPastedText("Pancakes\nServes 4\nIngredients\n1 cup flour\n2 eggs\nMethod\nWhisk it all.\nFry 2 minutes a side."));
    expect(parts).toEqual({ title: "Pancakes", servings: 4, ingredients: ["1 cup flour", "2 eggs"], steps: ["Whisk it all.", "Fry 2 minutes a side."] });
    const noHeaders = plain(Logic.splitPastedText("Toast\n2 slices bread\n1 tbsp butter\nToast the bread and butter it."));
    expect(noHeaders.ingredients).toEqual(["2 slices bread", "1 tbsp butter"]);
    expect(noHeaders.steps).toEqual(["Toast the bread and butter it."]);
  });
});

describe("recipes logic: the library", () => {
  const records = [
    { key: "recipe:a", value: { title: "Lasagna", ingredients: [{ id: "i1", line: "1 lb ricotta" }], steps: [], createdAt: "2026-11-01T00:00:00.000Z" } },
    { key: "recipe:b", value: { title: "Banana bread", ingredients: [], steps: [], createdAt: "2026-11-02T00:00:00.000Z", lastCookedAt: "2026-11-20T00:00:00.000Z" } },
    { key: "recipe:c", value: { title: "Banana pancakes", ingredients: [], steps: [], createdAt: "2026-11-03T00:00:00.000Z" } },
    { key: "recipe:d", value: { title: "Old soup", ingredients: [], steps: [], createdAt: "2026-10-01T00:00:00.000Z", deletedAt: "2026-10-20T00:00:00.000Z" } },
  ];

  function keysOf(found: Array<{ key: string }>) {
    const keys: string[] = [];
    for (const record of found) {
      keys.push(record.key);
    }
    return keys;
  }

  it("lists cooked lately first, then newest, never the Trash", () => {
    expect(keysOf(Logic.liveRecipes(records))).toEqual(["recipe:b", "recipe:c", "recipe:a"]);
    expect(keysOf(Logic.trashedRecipes(records))).toEqual(["recipe:d"]);
  });

  it("searches titles and ingredient lines", () => {
    expect(keysOf(Logic.searchRecipes(records, "ricotta"))).toEqual(["recipe:a"]);
    expect(keysOf(Logic.searchRecipes(records, "BANANA"))).toEqual(["recipe:b", "recipe:c"]);
    expect(keysOf(Logic.searchRecipes(records, "soup"))).toEqual([]);
  });

  it("names one recipe by title, or says why not", () => {
    expect(Logic.recipeNamed(records, "lasagna").record.key).toBe("recipe:a");
    expect(Logic.recipeNamed(records, "banana").problem).toBe("ambiguous");
    expect(Logic.recipeNamed(records, "pizza").problem).toBe("not-found");
    expect(Logic.recipeNamed(records, "banana bread").record.key).toBe("recipe:b");
  });

  it("removes Trash older than 30 days", () => {
    expect(Logic.expiredTrashKeys(records, Date.parse("2026-11-28T00:00:00.000Z"))).toEqual(["recipe:d"]);
    expect(Logic.expiredTrashKeys(records, Date.parse("2026-11-10T00:00:00.000Z"))).toEqual([]);
  });

  it("finds a duplicate by title or link", () => {
    expect(Logic.duplicateOf(records, { title: "lasagna" }).key).toBe("recipe:a");
    expect(Logic.duplicateOf(records, { title: "Old soup" })).toBeNull();
  });

  it("counts cooking, deletes to the Trash and restores", () => {
    const cooked = plain(Logic.afterCooked(records[0].value, NOW));
    expect(cooked.cookedCount).toBe(1);
    expect(cooked.lastCookedAt).toBe(NOW);
    const deleted = plain(Logic.afterDelete(records[0].value, NOW));
    expect(deleted.deletedAt).toBe(NOW);
    expect("deletedAt" in plain(Logic.afterRestore(deleted, NOW))).toBe(false);
  });
});

describe("recipes logic: Add to Groceries hand-off (agreed with the grocery agent, 2026-11-28)", () => {
  it("starts with staples unticked", () => {
    const recipe = bananaBread();
    const ticks = Logic.startingTicks(recipe);
    expect(ticks[ingredientNamed(recipe, "salt").id as string]).toBe(false);
    expect(ticks[ingredientNamed(recipe, "flour").id as string]).toBe(true);
    expect(Logic.isStaple({ name: "salt and pepper" })).toBe(true);
    expect(Logic.isStaple({ name: "salted butter" })).toBe(false);
  });

  it("writes grocery-add with scaled, rounded amounts, the range's upper end, the line and an aisle", () => {
    const recipe = bananaBread();
    const ticks = Logic.startingTicks(recipe);
    const value = plain(Logic.groceryAddRecord("recipe:bb", recipe, ticks, 0.5, NOW));
    expect(schemaProblem("grocery-add:x", value)).toBeNull();
    expect(value.source).toEqual({ kind: "recipe", id: "recipe:bb", title: "Banana bread" });
    expect(value.createdAt).toBe(NOW);
    const names: string[] = [];
    for (const item of value.items) {
      names.push(item.name);
    }
    expect(names).not.toContain("Salt");
    const butter = value.items[names.indexOf("Melted butter")];
    expect(butter).toEqual({ name: "Melted butter", qty: 0.17, unit: "cup", line: "1/3 cup melted butter", aisle: "dairy" });
    const garlic = value.items[names.indexOf("Garlic")];
    expect(garlic.qty).toBe(1.5);
    expect(garlic.unit).toBe("clove");
    expect(garlic.aisle).toBe("produce");
    for (const item of value.items) {
      for (const field of Object.keys(item)) {
        expect(item[field], field).not.toBeNull();
      }
    }
  });

  it("writes nothing when nothing is ticked, and leaves out what the user has", () => {
    const recipe = bananaBread();
    expect(Logic.groceryAddRecord("recipe:bb", recipe, {}, 1, NOW)).toBeNull();
    const ticks = Logic.ticksSkipping(recipe, ["eggs", "Bananas"]);
    expect(ticks[ingredientNamed(recipe, "egg").id as string]).toBe(false);
    expect(ticks[ingredientNamed(recipe, "ripe bananas").id as string]).toBe(false);
    expect(ticks[ingredientNamed(recipe, "flour").id as string]).toBe(true);
  });
});

describe("recipes logic: the widget", () => {
  const PIECES = ["vstack", "hstack", "grid", "list", "spacer", "divider", "text", "symbol", "bar", "ring", "dots", "chart", "timer", "tick", "button"];

  function piecesIn(piece: Value, found: string[]) {
    for (const name of PIECES) {
      if (name in piece) {
        found.push(name);
      }
    }
    for (const name of ["vstack", "hstack", "grid"]) {
      if (Array.isArray(piece[name])) {
        for (const child of piece[name] as Value[]) {
          piecesIn(child, found);
        }
      }
    }
    if (piece.row && typeof piece.row === "object") {
      piecesIn(piece.row as Value, found);
    }
    return found;
  }

  it("is one widget, small and medium, a running timer else the recipes cooked lately", () => {
    const widget = plain(Logic.widgetRecord());
    expect(widget.name).toBe("Recipes");
    expect(widget.version).toBe(1);
    expect(Object.keys(widget.sources)).toEqual(["timers", "recent"]);
    expect(widget.sources.timers).toEqual({ records: "reminder:", when: "today", where: { $type: "recipes.timer" } });
    expect(widget.sources.recent).toEqual({ record: "recent:main" });
    for (const size of ["small", "medium"]) {
      const found = piecesIn(widget[size], []);
      expect(found).toContain("timer");
      expect(found).toContain("list");
      for (const name of found) {
        expect(PIECES).toContain(name);
      }
    }
    expect(widget.large).toBeUndefined();
    const shellCheck = MidasRecordSchema.checkRecord(MidasShellTypes.types ?? MidasShellTypes, "widget:main", { ...widget, $type: "midas.widget" });
    expect(shellCheck).toBeNull();
  });

  it("keeps the recent list to three live recipes, valid against the manifest", () => {
    const records = [
      { key: "recipe:a", value: { title: "A", createdAt: "2026-11-01T00:00:00.000Z" } },
      { key: "recipe:b", value: { title: "B", createdAt: "2026-11-02T00:00:00.000Z" } },
      { key: "recipe:c", value: { title: "C", createdAt: "2026-11-03T00:00:00.000Z" } },
      { key: "recipe:d", value: { title: "D", createdAt: "2026-11-04T00:00:00.000Z" } },
      { key: "recipe:e", value: { title: "E", createdAt: "2026-11-05T00:00:00.000Z", deletedAt: NOW } },
    ];
    const recent = plain(Logic.recentRecord(records));
    expect(recent).toEqual({ items: [{ title: "D" }, { title: "C" }, { title: "B" }] });
    expect(schemaProblem("recent:main", recent)).toBeNull();
  });
});
