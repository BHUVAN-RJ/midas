// Photo Reel joins the platform (founder, 2026-12-18/19; docs/briefs/staging-round-2026-12-19.md):
// done checks 11 and 12 of docs/SIDEKICK-REPAIR-READY.md, as the Daily Planner's platform test does:
// its own repair agent in TEMPLATE_BY_SIDEKICK, the intel entries that agent points at, the sdk's
// settings engine and a catalogue a setting repair can use, and a staging extra. A platform test
// (its name is not "photo-reel-<topic>"), so it never travels into a person's copy.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { intelCatalog } from "../../runner/lib/intel.mjs";
import { TEMPLATE_BY_SIDEKICK, buildSystemPrompt } from "../../runner/lib/prompt.mjs";
import { sidekicksWithCatalogue } from "../scripts/bring-settings-engine.mjs";
import { MidasSettings, currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { NO_LOOK, contrastRatio, readableChanges, valuesShown } from "../src/repair-setting-look";
import { STAGING_EXTRA_SIDEKICK_IDS, STARTER_SIDEKICK_IDS } from "../src/starter-sidekicks";

const SIDEKICK_ID = "photo-reel";
const REPO_ROOT = join(__dirname, "..", "..");
const SIDEKICKS_FOLDER = join(REPO_ROOT, "sidekicks");
const DARK_BACKGROUND = "#111111";
// Intel names the agent file points at: `reel-records`, "read reel-records"
const INTEL_NAME_PATTERN = /(?:`|read )(reel-[a-z]+(?:-[a-z]+)*)(?=`|\s|$)/g;

type Entry = { key: string; type: string; role?: string; follows?: string; on?: string[] };
type Catalogue = { entries: Entry[] };
type Tool = { name: string; inputSchema: { properties: Record<string, { enum?: string[] }> } };

function sidekickFile(name: string): string {
  return readFileSync(join(SIDEKICKS_FOLDER, SIDEKICK_ID, name), "utf8");
}

const html = sidekickFile("index.html");
const toolsText = sidekickFile("tools.js");
const manifestText = sidekickFile("manifest.json");
const manifest = JSON.parse(manifestText);
const catalogue = manifest.settings as Catalogue;

function keysOf(entries: Entry[]): string[] {
  return entries.map(function keyOf(entry) {
    return entry.key;
  });
}

function agentText(): string {
  return readFileSync(join(REPO_ROOT, "runner", "agents", `${SIDEKICK_ID}.md`), "utf8");
}

function intelNamesIn(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(INTEL_NAME_PATTERN)) {
    names.add(match[1]);
  }
  return [...names];
}

function builtSidekickIds(): string[] {
  const ids: string[] = [];
  for (const entry of readdirSync(SIDEKICKS_FOLDER, { withFileTypes: true })) {
    const hasManifest = entry.isDirectory() && existsSync(join(SIDEKICKS_FOLDER, entry.name, "manifest.json"));
    if (hasManifest) {
      ids.push(entry.name);
    }
  }
  return ids.sort();
}

describe("Photo Reel reaches every staging account (founder, 2026-12-19)", () => {
  it("is built and is a staging extra, given once", () => {
    expect(builtSidekickIds()).toContain(SIDEKICK_ID);
    expect(STAGING_EXTRA_SIDEKICK_IDS).toContain(SIDEKICK_ID);
    const all = [...STARTER_SIDEKICK_IDS, ...STAGING_EXTRA_SIDEKICK_IDS];
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("Photo Reel has its own repair agent (docs/DEPLOY.md, no Sidekick ships without one)", () => {
  it("maps to runner/agents/photo-reel.md, and its prompt fills every placeholder", () => {
    expect((TEMPLATE_BY_SIDEKICK as Record<string, string>)[SIDEKICK_ID]).toBe(SIDEKICK_ID);
    const job = { sidekickId: SIDEKICK_ID, kind: "change", id: "r-1219", createdAt: "2026-12-19T20:00:00.000Z", transcript: "make the captions bigger" };
    const prompt = buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs", agentMode: "per-sidekick" });
    expect(prompt).toContain("make the captions bigger");
    expect(prompt).toContain("\"photo-reel.post\"");
    expect(prompt).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
    expect(prompt).not.toContain("FILL:");
  });

  it("tells the repair agent what the founder ruled out and what it must keep", () => {
    const text = agentText();
    expect(text).toContain("Likes, like counts and direct messages are out");
    expect(text).toContain("One space of two people per friendship");
    expect(text).toContain("never add a tool that locks or");
    expect(text).toContain("The page never zooms (founder, 2026-11-08)");
    expect(text).toContain("**A preference repair adds no test**");
  });

  it("every reel intel name its agent names is in the catalog, and the repo's files exist", () => {
    const catalog = intelCatalog({ repoRoot: REPO_ROOT, intelRoot: "/nonexistent-intel" }) as Record<string, { path: string }>;
    const names = intelNamesIn(agentText());
    expect(names.length).toBeGreaterThanOrEqual(3);
    for (const name of names) {
      expect(Object.hasOwn(catalog, name), name).toBe(true);
      const entryPath = catalog[name].path;
      if (entryPath.startsWith(REPO_ROOT)) {
        expect(existsSync(entryPath), name).toBe(true);
      }
    }
  });

  it("the intel pattern finds names and leaves test file names alone", () => {
    expect(intelNamesIn("read `reel-records` and read reel-block-feed\n")).toEqual(["reel-records", "reel-block-feed"]);
    expect(intelNamesIn("`photo-reel-<topic>.test.ts`")).toEqual([]);
  });
});

describe("Photo Reel carries the current settings engine (docs/SIDEKICK-REPAIR-READY.md)", () => {
  it("bring-settings-engine finds it", () => {
    expect(sidekicksWithCatalogue()).toContain(SIDEKICK_ID);
  });

  it("the page and tools.js carry the sdk engine and the manifest's catalogue", () => {
    const engine = currentSettingsEngine();
    expect(findEngineBlock(html)?.engineText).toBe(engine);
    expect(findEngineBlock(toolsText)?.engineText).toBe(engine);
    expect(findEngineBlock(html)?.catalogue).toEqual(catalogue);
    expect(findEngineBlock(toolsText)?.catalogue).toEqual(catalogue);
    expect(MidasSettings.catalogueProblems(catalogue)).toEqual([]);
  });

  it("set_setting offers every catalogue key, and settings: holds each with the engine's schema", () => {
    const setTool = manifest.agent.tools.find(function isSet(tool: Tool) {
      return tool.name === `${SIDEKICK_ID}.set_setting`;
    }) as Tool;
    const offered = setTool.inputSchema.properties.key.enum ?? [];
    const properties = manifest.types["settings:"].schema.properties;
    const keys = keysOf(catalogue.entries);
    expect(keys.length).toBeGreaterThan(0);
    for (const entry of catalogue.entries) {
      expect(offered, entry.key).toContain(entry.key);
      expect(properties[entry.key], entry.key).toEqual(MidasSettings.propertySchemaFor(entry));
    }
  });

  // Only text on the page background: an `on` list names what else it sits on
  it("a dark background keeps every text on it readable", () => {
    const keys = keysOf(catalogue.entries);
    const background = catalogue.entries.find(function isBackground(entry) {
      return entry.role === "background";
    }) as Entry;
    const change = { key: background.key, label: "Background", value: DARK_BACKGROUND, previous: null };
    const extra = readableChanges(catalogue as never, null, NO_LOOK, [change]);
    const shown = valuesShown(catalogue as never, null, NO_LOOK) as Record<string, unknown>;
    for (const added of extra) {
      shown[added.key] = added.value;
    }
    let checked = 0;
    for (const entry of catalogue.entries) {
      const leftToFollowed = typeof entry.follows === "string" && keys.includes(entry.follows);
      const onSomethingElse = Array.isArray(entry.on) && !entry.on.includes(background.key);
      if (entry.role !== "text" || leftToFollowed || onSomethingElse) {
        continue;
      }
      checked += 1;
      expect(contrastRatio(String(shown[entry.key]), DARK_BACKGROUND), entry.key).toBeGreaterThanOrEqual(4.5);
    }
    expect(checked).toBeGreaterThan(0);
  });
});
