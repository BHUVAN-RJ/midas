// Recipes, Groceries, Daily Progress and Timer join the new repair line (founder, 2026-11-30): each
// carries the sdk's settings engine and a catalogue that gives a setting repair what it needs, the
// same checks the other ten pass in settings-engine-every-sidekick (2026-11-29, G7). Picks of
// 2026-11-30 checked here as well: Groceries and Timer keep their own setting key names (pick 3),
// Recipes gets look keys only (pick 3), and the Recipes and Timer tiles come from the fixed eight
// (pick 5: Cherry and Tomato light, each with a deeper dark variant, docs/ICONS.md). This is a
// platform test (its name is not "<id>-..."), so it never travels into a person's copy.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sidekicksWithCatalogue } from "../scripts/bring-settings-engine.mjs";
import { ATTACH_CALL, MidasSettings, currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { NO_LOOK, contrastRatio, readableChanges, valuesShown } from "../src/repair-setting-look";

const CLASSIC_FOUR = ["grocery", "progress", "recipes", "timer"];
const MAIN_COLOUR_KEY: Record<string, string> = { grocery: "accent", progress: "accent.colour", recipes: "accent.colour", timer: "accent" };
// Groceries' own text size is its page size (as To-Do and Split, 2026-11-29 answer 3)
const OWN_SIZE_KEY: Record<string, string> = { grocery: "textSize" };
// Pick 3: the own key names that stay
const OWN_KEYS_KEPT: Record<string, string[]> = {
  grocery: ["preset", "look", "theme", "accent", "textSize", "group", "qtyStyle", "showSources", "doneGoes", "clearCart", "tickSound", "add", "suggest", "swipeRight", "swipeLeft"],
  timer: ["startMode", "defaultMin", "overtime", "autoNext", "endAlert", "endSound", "face", "showSeconds", "theme", "accent", "goals", "dayStarts", "weekStarts", "forgotHours"],
};
const LOOK_TYPES = ["colour", "size", "show", "font", "weight", "dateFormat"];
// docs/DESIGN.md 2.3, the fixed eight tile colours
const FIXED_EIGHT = ["#FF6347", "#FFBF00", "#FFE600", "#C9F24D", "#30D5C8", "#9CAF88", "#C41E3A", "#2E2E2E"];
const PICKED_TILE: Record<string, string> = { recipes: "#C41E3A", timer: "#FF6347" };
const DARK_BACKGROUND = "#111111";

type Entry = { key: string; type: string; role?: string; darkDefault?: string; follows?: string; selector?: string };
type Catalogue = { entries: Entry[] };
type Tool = { name: string; inputSchema: { properties: Record<string, { enum?: string[] }> } };

function sidekickFile(sidekickId: string, name: string): string {
  return readFileSync(new URL(`../../sidekicks/${sidekickId}/${name}`, import.meta.url), "utf8");
}

function loadSidekick(sidekickId: string) {
  const html = sidekickFile(sidekickId, "index.html");
  const toolsText = sidekickFile(sidekickId, "tools.js");
  const manifest = JSON.parse(sidekickFile(sidekickId, "manifest.json"));
  return { html, toolsText, manifest, catalogue: manifest.settings as Catalogue };
}

// The keys a Sidekick's own set_setting keeps (attachTools' ownKeys in tools.js), or none
function ownKeysOf(toolsText: string): string[] {
  const callStart = toolsText.lastIndexOf(ATTACH_CALL);
  if (callStart === -1) {
    return [];
  }
  const callLine = toolsText.slice(callStart, toolsText.indexOf("\n", callStart));
  const found = /ownKeys:\s*(\[[^\]]*\])/.exec(callLine);
  return found === null ? [] : JSON.parse(found[1]);
}

function keysOf(catalogue: Catalogue): string[] {
  return catalogue.entries.map(function keyOf(entry) {
    return entry.key;
  });
}

function setSettingEnum(manifest: { agent: { tools: Tool[] } }, sidekickId: string): string[] {
  const setTool = manifest.agent.tools.find(function isSet(tool) {
    return tool.name === `${sidekickId}.set_setting`;
  });
  if (setTool === undefined) {
    return [];
  }
  const properties = setTool.inputSchema.properties;
  const field = properties.key ?? properties.field;
  return field.enum ?? [];
}

// "R, R *" for every R: each part that is not a "... *" part has its "... *" partner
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

function luminanceOf(hex: string): number {
  const red = parseInt(hex.slice(1, 3), 16);
  const green = parseInt(hex.slice(3, 5), 16);
  const blue = parseInt(hex.slice(5, 7), 16);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

describe("the classic four carry the current settings engine (founder, 2026-11-30)", () => {
  it("bring-settings-engine finds all four", () => {
    expect(sidekicksWithCatalogue()).toEqual(expect.arrayContaining(CLASSIC_FOUR));
  });

  it("the checks below can fail", () => {
    expect(reachesEveryText(".screen, .screen *, .sheet")).toBe(false);
    expect(reachesEveryText("body, body *")).toBe(true);
    expect(luminanceOf("#891529")).toBeLessThan(luminanceOf("#C41E3A"));
  });

  const engine = currentSettingsEngine();

  for (const sidekickId of CLASSIC_FOUR) {
    describe(sidekickId, () => {
      const { html, toolsText, manifest, catalogue } = loadSidekick(sidekickId);
      const keys = catalogue === undefined ? [] : keysOf(catalogue);
      const ownKeys = ownKeysOf(toolsText);

      it("the page and tools.js carry the sdk engine and the manifest's catalogue", () => {
        const pageBlock = findEngineBlock(html);
        const toolsBlock = findEngineBlock(toolsText);
        expect(pageBlock?.engineText).toBe(engine);
        expect(toolsBlock?.engineText).toBe(engine);
        expect(pageBlock?.catalogue).toEqual(catalogue);
        expect(toolsBlock?.catalogue).toEqual(catalogue);
        expect(MidasSettings.catalogueProblems(catalogue)).toEqual([]);
      });

      it("set_setting offers every catalogue key", () => {
        const offered = setSettingEnum(manifest, sidekickId);
        expect(keys.length).toBeGreaterThan(0);
        for (const key of keys) {
          expect(offered, key).toContain(key);
        }
      });

      it("settings: holds every engine key with the schema the engine writes", () => {
        const properties = manifest.types["settings:"].schema.properties;
        for (const entry of catalogue.entries) {
          if (ownKeys.includes(entry.key)) {
            continue;
          }
          expect(properties[entry.key], entry.key).toEqual(MidasSettings.propertySchemaFor(entry));
        }
      });

      it("has a background with a dark default, a main colour, a page size, one all text colour and a font", () => {
        const background = catalogue.entries.find(function isBackground(entry) {
          return entry.role === "background";
        });
        expect(background?.darkDefault).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(keys).toContain(MAIN_COLOUR_KEY[sidekickId]);
        expect(keys).toContain(OWN_SIZE_KEY[sidekickId] ?? "page.size");
        expect(keys).toContain("allText.colour");
        expect(MidasSettings.entryFor(catalogue, "font.family").type).toBe("font");
      });

      it("bold reaches every text, and a title's weight comes after it", () => {
        const textWeight = MidasSettings.entryFor(catalogue, "text.weight");
        expect(textWeight.type).toBe("weight");
        expect(reachesEveryText(textWeight.selector), textWeight.selector).toBe(true);
        const titleIndex = keys.indexOf("title.weight");
        if (titleIndex !== -1) {
          expect(titleIndex).toBeGreaterThan(keys.indexOf("text.weight"));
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
        for (const entry of catalogue.entries) {
          const leftToFollowed = typeof entry.follows === "string" && keys.includes(entry.follows);
          if (entry.role !== "text" || leftToFollowed) {
            continue;
          }
          expect(contrastRatio(String(shown[entry.key]), DARK_BACKGROUND), entry.key).toBeGreaterThanOrEqual(4.5);
        }
      });
    });
  }
});

describe("settings keys after pick 3 (founder, 2026-11-30)", () => {
  for (const sidekickId of Object.keys(OWN_KEYS_KEPT)) {
    it(`${sidekickId} keeps its own key names, set by its own set_setting`, () => {
      const { toolsText, manifest } = loadSidekick(sidekickId);
      const ownKeys = ownKeysOf(toolsText);
      const offered = setSettingEnum(manifest, sidekickId);
      const properties = manifest.types["settings:"].schema.properties;
      for (const key of OWN_KEYS_KEPT[sidekickId]) {
        expect(ownKeys, key).toContain(key);
        expect(offered, key).toContain(key);
        expect(properties[key], key).toBeDefined();
      }
    });
  }

  it("recipes gets look keys only: no own keys, no choice settings", () => {
    const { toolsText, catalogue } = loadSidekick("recipes");
    expect(ownKeysOf(toolsText)).toEqual([]);
    for (const entry of catalogue.entries) {
      expect(LOOK_TYPES, entry.key).toContain(entry.type);
    }
  });
});

describe("tile colours from the fixed eight (founder, 2026-11-30, pick 5)", () => {
  for (const sidekickId of Object.keys(PICKED_TILE)) {
    it(`${sidekickId}'s tile is its pick, with a deeper dark tile`, () => {
      const { manifest } = loadSidekick(sidekickId);
      const light = String(manifest.icon.background).toUpperCase();
      const dark = String(manifest.icon.backgroundDark).toUpperCase();
      expect(FIXED_EIGHT).toContain(light);
      expect(light).toBe(PICKED_TILE[sidekickId]);
      expect(dark).toMatch(/^#[0-9A-F]{6}$/);
      expect(luminanceOf(dark)).toBeLessThan(luminanceOf(light));
    });
  }
});
