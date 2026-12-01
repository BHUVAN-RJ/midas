// Recipes gets the settings engine and a look catalogue (founder, 2026-11-30, picks 3 and 10: the
// engine's look keys only, no own setting keys; the same move the other ten Sidekicks made on
// 2026-11-29). What a person can change by saying it, that voice writes it in a shape the write gate
// takes, and that the open page redraws when settings:self changes.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { MidasSettings, currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";
import { NO_LOOK, contrastRatio, readableChanges, valuesShown } from "../src/repair-setting-look";

const folder = new URL("../../sidekicks/recipes/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const catalogue = manifest.settings as { entries: Array<{ key: string; type: string; role?: string; darkDefault?: string; follows?: string; selector?: string }> };
const NOW = "2026-11-30T18:00:00.000Z";
const DARK_BACKGROUND = "#111111";

type Value = Record<string, unknown>;
type Outcome = { ops?: Array<{ op: string; key: string; value?: Value }>; refused?: string; result: { text: string } };

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

function catalogueKeys(): string[] {
  return catalogue.entries.map(function keyOf(entry) {
    return entry.key;
  });
}

function setSetting(key: string, value: string): Outcome {
  const records = [{ key: "recipe:las", value: { $type: "recipes.recipe", title: "Lasagna", ingredients: [], steps: [], createdAt: "2026-11-01T00:00:00.000Z" } }];
  return JSON.parse(JSON.stringify(tools.handlers.set_setting({ key, value }, records, NOW)));
}

function settingsWritten(outcome: Outcome): Value | undefined {
  const op = (outcome.ops || []).find(function isSettings(candidate) {
    return candidate.key === "settings:self";
  });
  return op ? op.value : undefined;
}

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

// "R, R *" for every root R
function reachesEveryText(selector: string): boolean {
  const parts = selector.split(",").map(function trimmed(part) {
    return part.trim();
  });
  const roots = parts.filter(function isRoot(part) {
    return !part.endsWith(" *");
  });
  const everyRootCovered = roots.every(function hasPartner(root) {
    return parts.includes(`${root} *`);
  });
  return roots.length > 0 && everyRootCovered && parts.length === roots.length * 2;
}

describe("Recipes settings: the engine and the catalogue", () => {
  it("the page and tools.js carry the sdk engine and the manifest's catalogue", () => {
    const engine = currentSettingsEngine();
    const pageBlock = findEngineBlock(html);
    const toolsBlock = findEngineBlock(toolsText);
    expect(pageBlock?.engineText).toBe(engine);
    expect(toolsBlock?.engineText).toBe(engine);
    expect(pageBlock?.catalogue).toEqual(catalogue);
    expect(toolsBlock?.catalogue).toEqual(catalogue);
    expect(MidasSettings.catalogueProblems(catalogue)).toEqual([]);
  });

  it("recipes.set_setting offers every catalogue key, and settings: holds each with the engine's schema", () => {
    const setTool = manifest.agent.tools.find(function isSet(tool: { name: string }) {
      return tool.name === "recipes.set_setting";
    });
    expect(setTool).toBeDefined();
    const offered = setTool.inputSchema.properties.key.enum;
    const properties = manifest.types["settings:"].schema.properties;
    for (const entry of catalogue.entries) {
      expect(offered, entry.key).toContain(entry.key);
      expect(properties[entry.key], entry.key).toEqual(MidasSettings.propertySchemaFor(entry));
    }
  });

  it("has a background with a dark default, the main colour, a page size, all text colour, a font and bold for every text", () => {
    const background = catalogue.entries.find(function isBackground(entry) {
      return entry.role === "background";
    });
    expect(background?.darkDefault).toMatch(/^#[0-9A-Fa-f]{6}$/);
    const keys = catalogueKeys();
    expect(keys).toContain("accent.colour");
    expect(keys).toContain("page.size");
    expect(keys).toContain("allText.colour");
    expect(MidasSettings.entryFor(catalogue, "font.family").type).toBe("font");
    const textWeight = MidasSettings.entryFor(catalogue, "text.weight");
    expect(textWeight.type).toBe("weight");
    expect(reachesEveryText(textWeight.selector), textWeight.selector).toBe(true);
    expect(keys.indexOf("title.weight")).toBeGreaterThan(keys.indexOf("text.weight"));
  });

  it("has only look keys: every entry is drawn by the engine itself (no setting the page reads on its own)", () => {
    for (const entry of catalogue.entries) {
      expect(typeof entry.selector, entry.key).toBe("string");
    }
  });

  it("a dark background keeps every text readable", () => {
    const background = catalogue.entries.find(function isBackground(entry) {
      return entry.role === "background";
    })!;
    const change = { key: background.key, label: "Background", value: DARK_BACKGROUND, previous: null };
    const extra = readableChanges(catalogue as never, null, NO_LOOK, [change]);
    expect(extra.length).toBeGreaterThan(0);
    const shown = valuesShown(catalogue as never, null, NO_LOOK) as Record<string, unknown>;
    for (const added of extra) {
      shown[added.key] = added.value;
    }
    const keys = catalogueKeys();
    for (const entry of catalogue.entries) {
      const leftToFollowed = typeof entry.follows === "string" && keys.includes(entry.follows);
      if (entry.role !== "text" || leftToFollowed) {
        continue;
      }
      expect(contrastRatio(String(shown[entry.key]), DARK_BACKGROUND), entry.key).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("Recipes settings: set by voice", () => {
  it("writes a colour, a font and bold into settings:self, valid for the write gate", () => {
    for (const [key, value] of [["page.colour", "#112233"], ["font.family", "typewriter"], ["text.weight", "bold"], ["search.show", "off"]]) {
      const record = settingsWritten(setSetting(key, value));
      expect(record, key).toBeDefined();
      expect(schemaProblem("settings:self", record as Value), key).toBeNull();
    }
    expect(settingsWritten(setSetting("search.show", "off"))?.["search.show"]).toBe(false);
  });

  it("refuses a key that is not in the catalogue and writes nothing", () => {
    const outcome = setSetting("servings.default", "4");
    expect(settingsWritten(outcome)).toBeUndefined();
  });
});

describe("Recipes settings: the open page redraws", () => {
  it("draws the person's background when settings:self changes", async () => {
    const records = new Map<string, Value>();
    const style = { id: "", textContent: "" };
    const head = {
      appendChild: function keepStyle(element: { id: string; textContent: string }) {
        style.id = element.id;
        return element;
      },
    };
    function ignore() {
      // scrolling and the countdown tick are not part of this check
    }
    async function fetchFromPage(url: string, options: { body: string }) {
      const request = JSON.parse(options.body) as { op: string; key?: string; prefix?: string; value?: Value };
      let reply: Value = { ok: true };
      if (request.op === "get") {
        reply = { ok: true, value: records.get(String(request.key)) ?? null };
      } else if (request.op === "query") {
        reply = { ok: true, records: [] };
      } else if (request.op === "set") {
        records.set(String(request.key), request.value as Value);
      } else if (request.op === "shell") {
        reply = { ok: false, error: "unknown op shell" };
      }
      return { json: async () => reply };
    }
    const main = { innerHTML: "" };
    const sandbox: Value = {
      window: { location: { origin: "sidekick://recipes" }, scrollTo: ignore },
      document: {
        hidden: false, visibilityState: "visible", activeElement: null, addEventListener: ignore, head,
        getElementById: function elementById(id: string) {
          if (id === "main") {
            return main;
          }
          return style.id !== "" && id === style.id ? style : null;
        },
        createElement: function makeElement() {
          return style;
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
    vm.runInContext(script + "\n;globalThis.__app = RecipesApp; globalThis.__watch = settingsWatch;", sandbox);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const watch = sandbox.__watch as any;
    expect(watch).not.toBeNull();
    await watch.ready;
    expect(style.textContent).not.toContain("#ABCDEF");
    records.set("settings:self", { $type: "recipes.settings", "page.colour": "#ABCDEF" });
    await watch.check();
    expect(style.textContent).toContain("--bg: #ABCDEF");
  });
});
