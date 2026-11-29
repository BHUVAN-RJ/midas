// Groceries reads the recipes Sidekick's hand-off through the shell's cross-Sidekick read
// (founder, 2026-11-28: reads with the person's consent; interface by agent/cross-sidekick, the
// same day): store.read("recipes.groceryAdd") resolves to [{ key, value, sidekick }] and rejects
// when not granted. Two Recipes copies can both hold "grocery-add:abc", so taken: carries the
// Sidekick it came from. The page's open-time code is run here against a stand-in store.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { validateManifest } from "../scripts/bundle-tools.mjs";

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

const NOW = "2026-11-30T18:00:00.000Z";

function keys(prefix: string) {
  let count = 0;
  return function makeKey() {
    count += 1;
    return prefix + count;
  };
}

function handoff(sidekick: string | undefined, title: string, name: string) {
  return { key: "grocery-add:abc", sidekick, value: { items: [{ name, qty: 1 }], source: { kind: "recipe", id: "recipe:" + title, title }, createdAt: NOW } };
}

function takenKeys(ops: Array<{ op: string; key: string }>) {
  const found: string[] = [];
  for (const op of ops) {
    if (op.key.startsWith("taken:")) {
      found.push(op.key);
    }
  }
  return found;
}

describe("grocery: the recipes hand-off through store.read", () => {
  it("lists the hand-off $type in reads, and the deploy gate accepts it", () => {
    expect(manifest.reads).toContain(Logic.HANDOFF_TYPE);
    expect(Logic.HANDOFF_TYPE).toBe("recipes.groceryAdd");
    expect(validateManifest(manifest, "grocery")).toEqual([]);
  });

  it("takes the same key from two Recipes copies once each", () => {
    const both = [handoff("recipes", "Lasagna", "Eggs"), handoff("recipes-2", "Pancakes", "Flour")];
    const plan = JSON.parse(JSON.stringify(Logic.planTakeHandoffs([], both, NOW, keys("item:h"))));
    expect(takenKeys(plan.ops)).toEqual(["taken:recipes:abc", "taken:recipes-2:abc"]);
    expect(plan.results.length).toBe(2);
    const after = Logic.applyOps([], plan.ops);
    const again = JSON.parse(JSON.stringify(Logic.planTakeHandoffs(after, both, NOW, keys("item:h2"))));
    expect(again.ops).toEqual([]);
  });

  it("keys taken: on the hand-off id alone when the shell names no Sidekick", () => {
    const plan = JSON.parse(JSON.stringify(Logic.planTakeHandoffs([], [handoff(undefined, "Lasagna", "Eggs")], NOW, keys("item:h"))));
    expect(takenKeys(plan.ops)).toEqual(["taken:abc"]);
  });

  it("asks the shell by $type", () => {
    const start = html.indexOf("async function takeHandoffs() {");
    expect(start).toBeGreaterThan(-1);
    const body = html.slice(start, html.indexOf("\n  }\n", start));
    expect(body).toContain("await readOtherSidekick(Logic.HANDOFF_TYPE)");
  });
});
