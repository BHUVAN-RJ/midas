// The Recipes Sidekick's page, run whole in Node against a fake shell that answers the store
// protocol (shell/Midas/SidekickStoreChannel.swift), as Water's page tests do. The basic version
// the founder asked for on 2026-11-28: a plain list, a recipe with its ingredients and its steps
// as cards one after the other, a timer button right on a card that has a time, Add to Groceries,
// Trash, and the quiet "?" menu with Add Widget and How Recipes Works. No photos, no tags, no
// Cook Soon. Every record the page writes is checked against manifest.json or the shell's types.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";

const folder = new URL("../../sidekicks/recipes/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const HOME_SCREEN_KIND = "home-screen.widget";
const PASTED = "Banana bread\nServes 8\nIngredients\n3 bananas\n1 ½ cups flour\nPinch of salt\nMethod\nMash the bananas.\nBake 55-60 minutes.";

type Value = Record<string, unknown>;
type StoreRequest = { op: string; key?: string; value?: Value; prefix?: string };
type Op = { op: string; key: string; value?: Value };

function pageScript(pageHtml: string) {
  const start = pageHtml.indexOf("<script>") + "<script>".length;
  const end = pageHtml.indexOf("</script>", start);
  return pageHtml.slice(start, end);
}

function schemaProblem(key: string, value: Value) {
  const ownPrefix = Object.keys(manifest.types).some(function isOwnPrefix(prefix) {
    return key.startsWith(prefix);
  });
  const types = ownPrefix ? manifest.types : MidasShellTypes;
  const stamped = MidasRecordSchema.stampType(types, key, value);
  return MidasRecordSchema.checkRecord(types, key, stamped);
}

function fakeShell(hasHomeScreen: boolean) {
  const records = new Map<string, Value>();
  const ops: Op[] = [];

  function answer(request: StoreRequest): Value {
    if (request.op === "shell") {
      return hasHomeScreen ? { ok: true, requests: [HOME_SCREEN_KIND] } : { ok: false, error: "unknown op shell" };
    }
    const key = String(request.key ?? "");
    if (request.op === "set") {
      const value = JSON.parse(JSON.stringify(request.value)) as Value;
      const problem = schemaProblem(key, value);
      if (problem !== null) {
        return { ok: false, error: String(problem) };
      }
      ops.push({ op: "set", key, value });
      records.set(key, value);
      if (key.startsWith("request:") && value.kind === HOME_SCREEN_KIND) {
        records.set(key, { ...value, status: "done" });
      }
      return { ok: true };
    }
    if (request.op === "get") {
      return { ok: true, value: records.has(key) ? records.get(key) : null };
    }
    if (request.op === "delete") {
      ops.push({ op: "delete", key });
      records.delete(key);
      return { ok: true };
    }
    if (request.op === "query") {
      const prefix = String(request.prefix ?? "");
      const found: Array<{ key: string; value: Value }> = [];
      const keys = Array.from(records.keys()).sort();
      for (const recordKey of keys) {
        if (recordKey.startsWith(prefix)) {
          found.push({ key: recordKey, value: records.get(recordKey) as Value });
        }
      }
      return { ok: true, records: found };
    }
    return { ok: false, error: "unknown op " + request.op };
  }

  async function fetchFromPage(url: string, options: { body: string }) {
    expect(url).toBe("sidekick://recipes/_midas/store");
    const reply = answer(JSON.parse(options.body) as StoreRequest);
    return { json: async () => reply };
  }

  return { records, ops, fetchFromPage };
}

function ignore() {
  // scrolling and the countdown tick are not part of these checks
}

async function openPage(hasHomeScreen = true) {
  const shell = fakeShell(hasHomeScreen);
  const main = { innerHTML: "" };
  const sandbox: Value = {
    window: { location: { origin: "sidekick://recipes" }, scrollTo: ignore },
    document: {
      visibilityState: "visible", activeElement: null, addEventListener: ignore,
      getElementById: function elementById(id: string) {
        return id === "main" ? main : null;
      },
      querySelector: function noElement() {
        return null;
      },
      querySelectorAll: function noElements() {
        return [];
      },
    },
    fetch: shell.fetchFromPage,
    console: { warn: ignore, log: ignore },
    setTimeout, clearTimeout, setInterval: ignore,
    Intl, Date, Math, JSON, Promise, Array, Object, String, Number,
  };
  vm.createContext(sandbox);
  vm.runInContext(pageScript(html) + "\n;globalThis.__app = RecipesApp;", sandbox);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const app = sandbox.__app as any;
  await app.whenReady();

  function screen() {
    return main.innerHTML;
  }

  // A tap on an element carrying these data- attributes
  async function tap(action: string, attributes: Record<string, string> = {}) {
    const element = {
      getAttribute: function attributeOf(name: string) {
        return Object.hasOwn(attributes, name) ? attributes[name] : null;
      },
    };
    await app.act(action, element);
  }

  return { app, shell, screen, tap };
}

function keysWithPrefix(records: Map<string, Value>, prefix: string) {
  const keys: string[] = [];
  for (const key of records.keys()) {
    if (key.startsWith(prefix)) {
      keys.push(key);
    }
  }
  return keys;
}

async function pageWithSavedRecipe() {
  const page = await openPage();
  await page.tap("open-add");
  await page.tap("open-paste");
  page.app.state().pasteText = PASTED;
  await page.tap("read-paste");
  await page.tap("save-draft");
  const recipeKey = keysWithPrefix(page.shell.records, "recipe:")[0];
  return { ...page, recipeKey };
}

function countOf(text: string, pattern: RegExp) {
  const found = text.match(pattern);
  return found === null ? 0 : found.length;
}

describe("Recipes page: opening", () => {
  it("shows No Recipes with one Add button, and writes the widget", async () => {
    const page = await openPage();
    expect(page.screen()).toContain("No Recipes");
    expect(page.screen()).toContain('data-action="open-add"');
    const widget = page.shell.records.get("widget:main") as Value;
    expect(widget.name).toBe("Recipes");
    expect(schemaProblem("widget:main", widget)).toBeNull();
  });

  it("offers Paste Text and Type It to add", async () => {
    const page = await openPage();
    await page.tap("open-add");
    expect(page.screen()).toContain("Paste Text");
    expect(page.screen()).toContain("Type It");
  });
});

describe("Recipes page: a saved recipe", () => {
  it("saves pasted text and opens it, its steps as cards one after the other", async () => {
    const page = await pageWithSavedRecipe();
    const value = page.shell.records.get(page.recipeKey) as Value;
    expect(value.title).toBe("Banana bread");
    expect(value.servings).toBe(8);
    expect(value.importedFrom).toBe("text");
    expect((value.ingredients as Value[]).length).toBe(3);
    expect(page.app.state().stack[1]).toEqual({ view: "recipe", key: page.recipeKey });
    expect(countOf(page.screen(), /class="card[ "]/g)).toBe(2);
    expect(page.screen()).toContain("Step 1");
    expect(page.screen()).toContain("Step 2");
    expect(page.shell.records.get("recent:main")).toEqual({ items: [{ title: "Banana bread" }] });
  });

  it("puts the timer button only on the card that says a time", async () => {
    const page = await pageWithSavedRecipe();
    expect(countOf(page.screen(), /data-action="start-timer"/g)).toBe(1);
    expect(page.screen()).toContain("⏱ 55 min");
  });

  it("has no photo, no tags and no Cook Soon (founder, 2026-11-28)", async () => {
    const page = await pageWithSavedRecipe();
    for (const screenHtml of [page.screen()]) {
      expect(screenHtml).not.toContain("<img");
      expect(screenHtml.toLowerCase()).not.toContain("cook soon");
      expect(screenHtml.toLowerCase()).not.toContain("tags");
    }
    await page.tap("back");
    expect(page.screen()).not.toContain("<img");
    expect(page.screen().toLowerCase()).not.toContain("cook soon");
  });

  it("scales the ingredients with the servings stepper", async () => {
    const page = await pageWithSavedRecipe();
    for (let step = 0; step < 4; step += 1) {
      await page.tap("servings-down");
    }
    expect(page.screen()).toContain("4 servings");
    expect(page.screen()).toContain("¾ cup");
    expect(page.screen()).toContain("1½");
    expect(page.screen()).toContain("pinch");
  });
});

describe("Recipes page: step timers", () => {
  it("starts an alarm reminder from the card and stops it after asking", async () => {
    const page = await pageWithSavedRecipe();
    const before = Date.now();
    await page.tap("start-timer", { "data-key": page.recipeKey, "data-step": "1", "data-minutes": "55" });
    const timerKeys = keysWithPrefix(page.shell.records, "reminder:timer-");
    expect(timerKeys.length).toBe(1);
    const timer = page.shell.records.get(timerKeys[0]) as Value;
    expect(timer.reminderType).toBe("alarm");
    expect(timer.title).toBe("Bake: Banana bread");
    expect(Date.parse(timer.at as string) - before).toBeGreaterThanOrEqual(55 * 60000 - 1000);
    expect(Date.parse(timer.at as string) - before).toBeLessThanOrEqual(55 * 60000 + 1000);
    expect(page.screen()).toContain("timer run");
    await page.tap("stop-timer", { "data-key": page.recipeKey, "data-step": "1" });
    expect(page.screen()).toContain("Stop Timer?");
    expect(page.shell.records.has(timerKeys[0])).toBe(true);
    await page.tap("confirm-stop-timer", { "data-key": page.recipeKey + "|1" });
    expect(page.shell.records.has(timerKeys[0])).toBe(false);
  });
});

describe("Recipes page: Add to Groceries", () => {
  it("starts with salt unticked, writes the hand-off scaled, and Undo takes it back", async () => {
    const page = await pageWithSavedRecipe();
    for (let step = 0; step < 4; step += 1) {
      await page.tap("servings-down");
    }
    await page.tap("open-groceries");
    expect(page.screen()).toContain("Add 2");
    await page.tap("send-groceries");
    const groceryKeys = keysWithPrefix(page.shell.records, "grocery-add:");
    expect(groceryKeys.length).toBe(1);
    const value = page.shell.records.get(groceryKeys[0]) as Value;
    expect(value.source).toEqual({ kind: "recipe", id: page.recipeKey, title: "Banana bread" });
    expect(value.items).toEqual([
      { name: "Bananas", qty: 1.5, line: "3 bananas", aisle: "produce" },
      { name: "Flour", qty: 0.75, unit: "cup", line: "1 ½ cups flour", aisle: "pantry" },
    ]);
    expect(page.screen()).toContain("Added 2 to Groceries");
    await page.tap("undo");
    expect(page.shell.records.has(groceryKeys[0])).toBe(false);
  });

  it("can tick salt back on", async () => {
    const page = await pageWithSavedRecipe();
    await page.tap("open-groceries");
    const recipe = page.shell.records.get(page.recipeKey) as { ingredients: Array<{ id: string; name?: string }> };
    const salt = recipe.ingredients[2];
    expect(salt.name).toBe("salt");
    await page.tap("tick-grocery", { "data-id": salt.id });
    expect(page.screen()).toContain("Add 3");
  });
});

describe("Recipes page: cooked, Trash and the ? menu", () => {
  it("counts a cook", async () => {
    const page = await pageWithSavedRecipe();
    await page.tap("mark-cooked");
    expect((page.shell.records.get(page.recipeKey) as Value).cookedCount).toBe(1);
    expect(page.screen()).toContain("Cooked once");
  });

  it("deletes to the Trash and restores from it", async () => {
    const page = await pageWithSavedRecipe();
    await page.tap("toggle-recipe-menu");
    await page.tap("delete-recipe");
    expect(typeof (page.shell.records.get(page.recipeKey) as Value).deletedAt).toBe("string");
    expect(page.screen()).toContain("No Recipes");
    expect(page.shell.records.get("recent:main")).toEqual({ items: [] });
    await page.tap("toggle-help");
    await page.tap("show-trash");
    expect(page.screen()).toContain("Banana bread");
    await page.tap("restore-recipe", { "data-key": page.recipeKey });
    expect("deletedAt" in (page.shell.records.get(page.recipeKey) as Value)).toBe(false);
  });

  it("keeps Add Widget and How Recipes Works in the ? menu; Add Widget writes the shell request", async () => {
    const page = await openPage(true);
    await page.tap("toggle-help");
    expect(page.screen()).toContain("Add Widget");
    expect(page.screen()).toContain("How Recipes Works");
    await page.tap("add-home-screen");
    const requests: Op[] = [];
    for (const op of page.shell.ops) {
      if (op.key.startsWith("request:")) {
        requests.push(op);
      }
    }
    expect(requests.length).toBe(2);
    expect(requests[0].value?.kind).toBe(HOME_SCREEN_KIND);
    expect(requests[0].value?.widget).toBe("sidekick");
    expect(requests[1].op).toBe("delete");
  });

  it("hides Add Widget on a shell without the Add to Home Screen sheet", async () => {
    const page = await openPage(false);
    await page.tap("toggle-help");
    expect(page.screen()).not.toContain("Add Widget");
    expect(page.screen()).toContain("How Recipes Works");
  });
});
