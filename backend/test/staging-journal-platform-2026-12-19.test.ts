// Journal joins the platform (staging round, founder 2026-12-18/19; docs/briefs/staging-round-2026-12-19.md).
// Done checks 11 and 12 of docs/SIDEKICK-REPAIR-READY.md: its own repair agent in
// TEMPLATE_BY_SIDEKICK, the intel entries that agent points at, the sdk's settings engine and a
// catalogue a setting repair can use; staging gives it to every new full account ("assign all means
// all", 2026-12-03); light and dark are built in with a manual switch (founder, 2026-12-19); the
// Face ID lock toggle shows only on a shell that offers it, and no tool unlocks. A platform test
// (its name is not "journal-..."), so it never travels into a person's copy.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { intelCatalog } from "../../runner/lib/intel.mjs";
import { TEMPLATE_BY_SIDEKICK, buildSystemPrompt } from "../../runner/lib/prompt.mjs";
import { sidekicksWithCatalogue } from "../scripts/bring-settings-engine.mjs";
import { MidasSettings, currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { NO_LOOK, contrastRatio, readableChanges, valuesShown } from "../src/repair-setting-look";
import { STAGING_EXTRA_SIDEKICK_IDS } from "../src/starter-sidekicks";

const SIDEKICK_ID = "journal";
const REPO_ROOT = join(__dirname, "..", "..");
const DARK_BACKGROUND = "#111111";
// Intel names the agent file points at: `journal-records`, "read journal-records"
const INTEL_NAME_PATTERN = /(?:`|read )(journal-[a-z]+(?:-[a-z]+)*)(?=`|\s|,|$)/g;

type Entry = { key: string; type: string; role?: string; follows?: string; on?: string[]; values?: string[]; default?: unknown };
type Catalogue = { entries: Entry[] };
type Tool = { name: string; inputSchema: { properties: Record<string, { enum?: string[] }> } };

function sidekickFile(name: string): string {
  return readFileSync(join(REPO_ROOT, "sidekicks", SIDEKICK_ID, name), "utf8");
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

// The custom properties set in a CSS block that starts at the given text
function variablesIn(blockStart: string): Record<string, string> {
  const start = html.indexOf(blockStart);
  expect(start, blockStart).toBeGreaterThan(-1);
  const end = html.indexOf("}", start);
  const variables: Record<string, string> = {};
  for (const match of html.slice(start, end).matchAll(/(--[a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})/g)) {
    variables[match[1]] = match[2].toUpperCase();
  }
  return variables;
}

describe("Journal reaches every staging account", () => {
  it("is a staging extra", () => {
    expect(STAGING_EXTRA_SIDEKICK_IDS).toContain(SIDEKICK_ID);
  });
});

describe("Journal has its own repair agent (docs/DEPLOY.md, no Sidekick ships without one)", () => {
  it("maps to runner/agents/journal.md, and its prompt fills every placeholder", () => {
    expect((TEMPLATE_BY_SIDEKICK as Record<string, string>)[SIDEKICK_ID]).toBe(SIDEKICK_ID);
    const job = { sidekickId: SIDEKICK_ID, kind: "change", id: "r-1219", createdAt: "2026-12-19T20:00:00.000Z", transcript: "make the questions bigger" };
    const prompt = buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs", agentMode: "per-sidekick" });
    expect(prompt).toContain("make the questions bigger");
    expect(prompt).toContain("\"journal.answer\"");
    expect(prompt).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
    expect(prompt).not.toContain("FILL:");
  });

  it("every journal intel name its agent names is in the catalog, and the repo's files exist", () => {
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
});

describe("Journal carries the current settings engine (docs/SIDEKICK-REPAIR-READY.md)", () => {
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
    for (const entry of catalogue.entries) {
      expect(offered, entry.key).toContain(entry.key);
      expect(properties[entry.key], entry.key).toEqual(MidasSettings.propertySchemaFor(entry));
    }
  });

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

describe("Journal has light and dark built in, with a manual switch (founder, 2026-12-19)", () => {
  it("offers System, Light and Dark, following the system by default", () => {
    const look = catalogue.entries.find(function isLook(entry) {
      return entry.key === "look.mode";
    }) as Entry;
    expect(look.values).toEqual(["system", "light", "dark"]);
    expect(look.default).toBe("system");
    expect(html).toContain("data-look");
  });

  it("the switch's light and dark colours are the same as the page's own light and dark", () => {
    const light = variablesIn(":root {");
    const dark = variablesIn("@media (prefers-color-scheme: dark) {\n  :root {");
    const pinnedLight = variablesIn(':root[data-look="light"] {');
    const pinnedDark = variablesIn(':root[data-look="dark"] {');
    expect(Object.keys(light).length).toBeGreaterThan(5);
    expect(pinnedLight).toEqual(light);
    expect(pinnedDark).toEqual(dark);
  });
});

describe("Journal's lock and privacy (platform-shell sidekick.lock; no AI, founder 2026-12-18)", () => {
  it("shows the lock toggle only when the shell lists sidekick.lock", () => {
    expect(html).toContain("'sidekick.lock'");
    expect(html).toMatch(/if \(state\.lockable\)/);
  });

  it("no tool locks, unlocks or reads the journal", () => {
    for (const tool of manifest.agent.tools) {
      expect(tool.name).not.toMatch(/lock|read|search|get_|list/);
    }
  });
});
