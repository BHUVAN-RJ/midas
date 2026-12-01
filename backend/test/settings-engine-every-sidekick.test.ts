// Every Sidekick moves to the new repair line (founder, 2026-11-29; G7 approved): the settings
// engine copied into each base Sidekick is the sdk's, and each catalogue gives a setting repair what
// it needs. This is a platform test (its name is not "<id>-...", so it never travels into a person's
// copy): pins on the engine copy live here, not in the tests a copy carries (a copy's own tests must
// not block a repair, 2026-11-23).
//
// What each catalogue must have: a background (role background, with a dark default), a main colour,
// a size for the whole page, one all text colour (2026-11-26 (b)), a font (2026-11-26 (d)) and bold
// that reaches every text (2026-11-28 (f)). To-Do's own font choice carries the extra fonts, and To-Do
// and Split's own text size counts as the page size (founder, 2026-11-29 answer 3).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sidekicksWithCatalogue } from "../scripts/bring-settings-engine.mjs";
import { ATTACH_CALL, MidasSettings, currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { NO_LOOK, contrastRatio, readableChanges, valuesShown } from "../src/repair-setting-look";

const ROLLED_OUT = ["alarm", "care-reminders", "hydration", "money", "reminder-test", "reminders", "soundboard", "split-bills", "todo", "voice-notes"];

// The setting a person means by "the main colour", and by "make everything bigger"
const MAIN_COLOUR_KEY: Record<string, string> = {
  "alarm": "accent",
  "care-reminders": "addReminder.colour",
  "hydration": "accent.colour",
  "money": "accent.colour",
  "reminder-test": "accent.colour",
  "reminders": "accent.colour",
  "soundboard": "accent.colour",
  "split-bills": "main.colour",
  "todo": "accent",
  "voice-notes": "accent",
};
const OWN_SIZE_KEY: Record<string, string> = { "todo": "textSize", "split-bills": "textSize" };
const DARK_BACKGROUND = "#111111";

type Entry = { key: string; type: string; role?: string; darkDefault?: string; follows?: string; selector?: string };
type Catalogue = { entries: Entry[] };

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

function setSettingEnum(manifest: { agent: { tools: Array<{ name: string; inputSchema: { properties: Record<string, { enum?: string[] }> } }> } }, sidekickId: string): string[] {
  const setTool = manifest.agent.tools.find(function isSet(tool) {
    return tool.name === `${sidekickId}.set_setting`;
  });
  const properties = setTool!.inputSchema.properties;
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

describe("every Sidekick carries the current settings engine", () => {
  it("bring-settings-engine finds all ten", () => {
    expect(sidekicksWithCatalogue()).toEqual(expect.arrayContaining(ROLLED_OUT));
  });

  it("the checks below can fail", () => {
    expect(reachesEveryText(".screen")).toBe(false);
    expect(reachesEveryText(".screen, .screen *, .sheet")).toBe(false);
    expect(reachesEveryText(".screen, .screen *")).toBe(true);
    expect(ownKeysOf('MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "x", catalogue: SETTINGS_CATALOGUE, ownKeys: ["a","b"] });\n')).toEqual(["a", "b"]);
  });

  const engine = currentSettingsEngine();

  for (const sidekickId of ROLLED_OUT) {
    describe(sidekickId, () => {
      const { html, toolsText, manifest, catalogue } = loadSidekick(sidekickId);
      const keys = keysOf(catalogue);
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

      it("has a background with a dark default, a main colour, a page size and one all text colour", () => {
        const background = catalogue.entries.find(function isBackground(entry) {
          return entry.role === "background";
        });
        expect(background?.darkDefault).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(keys).toContain(MAIN_COLOUR_KEY[sidekickId]);
        expect(keys).toContain(OWN_SIZE_KEY[sidekickId] ?? "page.size");
        expect(keys).toContain("allText.colour");
      });

      it("has a font: the engine's font.family, or To-Do's own font with the extra fonts", () => {
        if (sidekickId === "todo") {
          expect(keys).not.toContain("font.family");
          expect(MidasSettings.entryFor(catalogue, "font").values).toEqual(expect.arrayContaining(["handwriting", "typewriter", "marker", "chalkboard"]));
          return;
        }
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
