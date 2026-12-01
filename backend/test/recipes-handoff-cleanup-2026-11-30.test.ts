// Recipes clears its own Add-to-Groceries hand-offs (grocery-add:, recipes.groceryAdd) older than
// 30 days when it opens, by the hand-off's own createdAt (founder, 2026-11-30, pick 6). The Trash
// keeps its own 30-day clean-up; recipes are never touched by this one.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/recipes/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const DAY_MS = 86400000;
const NOW_MS = Date.parse("2026-11-30T18:00:00.000Z");

type Value = Record<string, unknown>;

function logicSource(pageHtml: string) {
  const start = pageHtml.indexOf("var RecipesLogic = (function createRecipesLogic() {");
  const end = pageHtml.indexOf("\n})();\n", start) + "\n})();\n".length;
  return pageHtml.slice(start, end);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Logic: any = vm.runInNewContext(logicSource(html) + "\n;RecipesLogic;", { Date, Math, JSON, Intl, String, Number, Array, Object, RegExp, isNaN });

function handoff(createdMs: number | null): Value {
  const value: Value = {
    $type: "recipes.groceryAdd",
    items: [{ name: "flour", qty: 2, unit: "cup" }],
    source: { kind: "recipe", id: "recipe:bb", title: "Banana bread" },
  };
  if (createdMs !== null) {
    value.createdAt = new Date(createdMs).toISOString();
  }
  return value;
}

describe("Recipes: hand-off clean-up logic", () => {
  it("clears a 31-day-old hand-off and keeps a 29-day-old one", () => {
    const records = [
      { key: "grocery-add:old", value: handoff(NOW_MS - 31 * DAY_MS) },
      { key: "grocery-add:new", value: handoff(NOW_MS - 29 * DAY_MS) },
    ];
    expect(Array.from(Logic.expiredHandoffKeys(records, NOW_MS))).toEqual(["grocery-add:old"]);
  });

  it("keeps a hand-off with no readable createdAt, and never names a record that is not a hand-off", () => {
    const records = [
      { key: "grocery-add:nodate", value: handoff(null) },
      { key: "recipe:old", value: { title: "Old soup", createdAt: new Date(NOW_MS - 400 * DAY_MS).toISOString() } },
    ];
    expect(Array.from(Logic.expiredHandoffKeys(records, NOW_MS))).toEqual([]);
  });

  it("tools.js carries the same clean-up (the copied RecipesLogic block)", () => {
    const loaded = loadToolsScript(toolsText);
    expect("tools" in loaded).toBe(true);
    expect(toolsText).toContain(logicSource(html));
  });
});

describe("Recipes: the page clears old hand-offs when it opens", () => {
  it("deletes the hand-off older than 30 days, keeps the newer one and every recipe", async () => {
    const nowMs = Date.now();
    const records = new Map<string, Value>();
    records.set("grocery-add:old", handoff(nowMs - 31 * DAY_MS));
    records.set("grocery-add:new", handoff(nowMs - 29 * DAY_MS));
    records.set("recipe:bb", { $type: "recipes.recipe", title: "Banana bread", ingredients: [], steps: [], createdAt: new Date(nowMs - 90 * DAY_MS).toISOString() });
    const deleted: string[] = [];
    function ignore() {
      // scrolling, the countdown tick and the settings watch are not part of this check
    }
    async function fetchFromPage(url: string, options: { body: string }) {
      const request = JSON.parse(options.body) as { op: string; key?: string; prefix?: string; value?: Value };
      let reply: Value = { ok: true };
      if (request.op === "get") {
        reply = { ok: true, value: records.get(String(request.key)) ?? null };
      } else if (request.op === "query") {
        const prefix = String(request.prefix ?? "");
        const found: Array<{ key: string; value: Value }> = [];
        for (const key of Array.from(records.keys()).sort()) {
          if (key.startsWith(prefix)) {
            found.push({ key, value: records.get(key) as Value });
          }
        }
        reply = { ok: true, records: found };
      } else if (request.op === "set") {
        records.set(String(request.key), request.value as Value);
      } else if (request.op === "delete") {
        deleted.push(String(request.key));
        records.delete(String(request.key));
      } else {
        reply = { ok: false, error: "unknown op " + request.op };
      }
      return { json: async () => reply };
    }
    const main = { innerHTML: "" };
    const sandbox: Value = {
      window: { location: { origin: "sidekick://recipes" }, scrollTo: ignore },
      document: {
        hidden: false, visibilityState: "visible", activeElement: null, addEventListener: ignore,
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
      fetch: fetchFromPage,
      console: { warn: ignore, log: ignore },
      setTimeout, clearTimeout, setInterval: ignore, clearInterval: ignore,
      Intl, Date, Math, JSON, Promise, Array, Object, String, Number,
    };
    vm.createContext(sandbox);
    const start = html.indexOf("<script>") + "<script>".length;
    const script = html.slice(start, html.indexOf("</script>", start));
    vm.runInContext(script + "\n;globalThis.__app = RecipesApp;", sandbox);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (sandbox.__app as any).whenReady();
    expect(deleted).toContain("grocery-add:old");
    expect(records.has("grocery-add:old")).toBe(false);
    expect(records.has("grocery-add:new")).toBe(true);
    expect(records.has("recipe:bb")).toBe(true);
  });
});
