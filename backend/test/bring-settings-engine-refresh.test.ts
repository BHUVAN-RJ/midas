import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { refreshEngineInCopy, refreshedCatalogue } from "../scripts/bring-settings-engine.mjs";
import { currentSettingsEngine, findEngineBlock, manifestWithSettings, pageWithEngine, toolsWithEngine } from "../scripts/settings-engine-tools.mjs";

// --refresh for bring-settings-engine (founder, 2026-11-26, decisions b and d: "All text colour",
// font and bold as settings). A repaired copy that already has the engine (the founder's own
// Reminders copy) was called current and never got the new engine types or catalogue entries. The
// refresh only adds: the current engine text, the base's new entries the page can honour, the
// role / darkDefault / follows fields; everything the copy has stays as it is.

const folder = new URL("../../sidekicks/reminders/", import.meta.url);
const BASE_HTML = readFileSync(new URL("index.html", folder), "utf8");
const BASE_TOOLS = readFileSync(new URL("tools.js", folder), "utf8");
const BASE_MANIFEST = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const NEW_KEYS = ["allText.colour", "font.family", "text.weight"];
const NEW_FIELDS = ["role", "darkDefault", "follows"];

type Entry = Record<string, unknown> & { key: string };

// The engine as it was before font and weight
const OLDER_ENGINE = currentSettingsEngine().replace(
  "var TYPES = ['colour', 'size', 'show', 'dateFormat', 'choice', 'font', 'weight'];",
  "var TYPES = ['colour', 'size', 'show', 'dateFormat', 'choice'];",
);

// A copy made before 2026-11-26, with one change of the person's own: a renamed title colour
function olderCopy() {
  const entries: Entry[] = [];
  for (const entry of BASE_MANIFEST.settings.entries as Entry[]) {
    if (NEW_KEYS.includes(entry.key)) {
      continue;
    }
    const older: Entry = { ...entry };
    for (const field of NEW_FIELDS) {
      delete older[field];
    }
    if (older.key === "title.colour") {
      older.label = "Heading colour";
    }
    entries.push(older);
  }
  const catalogue = { entries };
  const manifest = manifestWithSettings(BASE_MANIFEST, catalogue);
  const settingsProperties = manifest.types["settings:"].schema.properties;
  for (const key of NEW_KEYS) {
    delete settingsProperties[key];
  }
  const tool = manifest.agent.tools.find(function isSetSetting(candidate: { name: string }) {
    return candidate.name === "reminders.set_setting";
  });
  tool.inputSchema.properties.key.enum = entries.map(function keyOf(entry) {
    return entry.key;
  });
  const html = pageWithEngine(BASE_HTML, catalogue, OLDER_ENGINE).html;
  const toolsText = toolsWithEngine(BASE_TOOLS, "reminders", catalogue, {}, OLDER_ENGINE).toolsText;
  return { html, toolsText, manifestText: JSON.stringify(manifest, null, 2), catalogue };
}

describe("bring-settings-engine --refresh: a copy with an older engine", () => {
  it("is refreshed: current engine text, the three new entries, the new fields", () => {
    const copy = olderCopy();
    expect(findEngineBlock(copy.html)?.engineText).not.toBe(currentSettingsEngine());

    const refreshed = refreshEngineInCopy({ sidekickId: "reminders", copy, baseManifest: BASE_MANIFEST });

    expect(refreshed.status).toBe("refreshed");
    expect(refreshed.added).toEqual(NEW_KEYS);
    const pageBlock = findEngineBlock(refreshed.upgraded.html);
    const toolsBlock = findEngineBlock(refreshed.upgraded.toolsText);
    expect(pageBlock?.engineText).toBe(currentSettingsEngine());
    expect(toolsBlock?.engineText).toBe(currentSettingsEngine());
    const manifest = JSON.parse(refreshed.upgraded.manifestText);
    expect(pageBlock?.catalogue).toEqual(manifest.settings);
    const keys = manifest.settings.entries.map(function keyOf(entry: Entry) {
      return entry.key;
    });
    for (const key of NEW_KEYS) {
      expect(keys, key).toContain(key);
      expect(manifest.types["settings:"].schema.properties[key], key).toBeDefined();
    }
    const page = manifest.settings.entries.find(function isPage(entry: Entry) {
      return entry.key === "page.colour";
    });
    expect(page.role).toBe("background");
    expect(page.darkDefault).toBe("#000000");
  });

  it("only adds: every entry and field the copy had stays, the person's own label too", () => {
    const copy = olderCopy();
    const refreshed = refreshEngineInCopy({ sidekickId: "reminders", copy, baseManifest: BASE_MANIFEST });
    const manifest = JSON.parse(refreshed.upgraded.manifestText);
    const byKey = new Map<string, Entry>();
    for (const entry of manifest.settings.entries as Entry[]) {
      byKey.set(entry.key, entry);
    }
    for (const entry of copy.catalogue.entries) {
      const after = byKey.get(entry.key);
      expect(after, entry.key).toBeDefined();
      for (const [field, value] of Object.entries(entry)) {
        expect(after?.[field], `${entry.key}.${field}`).toEqual(value);
      }
    }
    expect(byKey.get("title.colour")?.label).toBe("Heading colour");
    const before = JSON.parse(copy.manifestText);
    const toolBefore = before.agent.tools.find(function isSetSetting(tool: { name: string }) {
      return tool.name === "reminders.set_setting";
    });
    const toolAfter = manifest.agent.tools.find(function isSetSetting(tool: { name: string }) {
      return tool.name === "reminders.set_setting";
    });
    for (const key of toolBefore.inputSchema.properties.key.enum) {
      expect(toolAfter.inputSchema.properties.key.enum).toContain(key);
    }
    expect(manifest.agent.tools).toHaveLength(before.agent.tools.length);
  });

  it("adds no entry whose part the page no longer has", () => {
    const entries = [{ key: "page.colour", label: "Background colour", type: "colour", part: "page", selector: ":root", css: "--bg", default: "#FFFFFF" }];
    const base = { entries: [...entries, { key: "gone.colour", label: "Gone", type: "colour", part: "gone", selector: ".gone-part", css: "color", default: "#000000" }] };
    const result = refreshedCatalogue({ entries }, base, "<div class=\"app\"></div>");
    expect(result.added).toEqual([]);
    expect(result.notOnPage).toEqual(["gone.colour"]);
  });

  it("is current once refreshed, and a copy without the engine is not refreshed", () => {
    const copy = olderCopy();
    const refreshed = refreshEngineInCopy({ sidekickId: "reminders", copy, baseManifest: BASE_MANIFEST });
    const again = refreshEngineInCopy({ sidekickId: "reminders", copy: refreshed.upgraded, baseManifest: BASE_MANIFEST });
    expect(again.status).toBe("current");
    const noEngine = { html: "<html></html>", toolsText: BASE_TOOLS, manifestText: JSON.stringify({ id: "reminders" }) };
    expect(refreshEngineInCopy({ sidekickId: "reminders", copy: noEngine, baseManifest: BASE_MANIFEST }).status).toBe("cannot");
  });
});
