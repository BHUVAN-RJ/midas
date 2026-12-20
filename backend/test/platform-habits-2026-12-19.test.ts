// Habits joins the platform (founder, 2026-12-19, staging round: "start implementing these apps").
// Done checks 11 and 12 of docs/SIDEKICK-REPAIR-READY.md: its own repair agent in
// TEMPLATE_BY_SIDEKICK, the intel entries that agent points at, the sdk's settings engine and a
// catalogue a setting repair can use; staging gives it to every new full account. Also the round's
// platform rules for every app: light and dark built in with a manual switch, and the Face ID lock
// toggle that only the person can turn off (lead, 2026-12-19). A platform test (its name does not
// start with "habits-"), so it never travels into a person's copy.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { intelCatalog } from "../../runner/lib/intel.mjs";
import { TEMPLATE_BY_SIDEKICK, buildSystemPrompt } from "../../runner/lib/prompt.mjs";
import { sidekicksWithCatalogue } from "../scripts/bring-settings-engine.mjs";
import { MidasSettings, currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { rootColours, pageCss } from "../scripts/sidekick-repair-ready-check.mjs";
import { NO_LOOK, contrastRatio, readableChanges, valuesShown } from "../src/repair-setting-look";
import { STAGING_EXTRA_SIDEKICK_IDS, STARTER_SIDEKICK_IDS } from "../src/starter-sidekicks";

const SIDEKICK_ID = "habits";
const REPO_ROOT = join(__dirname, "..", "..");
const SIDEKICK_FOLDER = join(REPO_ROOT, "sidekicks", SIDEKICK_ID);
const DARK_BACKGROUND = "#111111";
// Intel names the agent file points at: `habits-records`, "read habits-records"
const INTEL_NAME_PATTERN = /(?:`|read )(habits-[a-z]+(?:-[a-z]+)*)(?=`|\s|$)/g;

type Entry = { key: string; type: string; role?: string; follows?: string; on?: string[]; values?: string[]; default?: unknown };
type Catalogue = { entries: Entry[] };
type Tool = { name: string; description: string; inputSchema: { properties: Record<string, { enum?: string[] }> } };

function sidekickFile(name: string): string {
  return readFileSync(join(SIDEKICK_FOLDER, name), "utf8");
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

function intelNamesIn(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(INTEL_NAME_PATTERN)) {
    names.add(match[1]);
  }
  return [...names];
}

// The custom properties a :root[data-theme="<theme>"] rule sets
function themeColours(theme: string): Record<string, string> {
  const pattern = new RegExp(`:root\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`);
  const match = pattern.exec(pageCss(html));
  const found: Record<string, string> = {};
  for (const declaration of (match ? match[1] : "").matchAll(/(--[A-Za-z0-9-]+)\s*:\s*([^;]+);?/g)) {
    found[declaration[1]] = declaration[2].trim();
  }
  return found;
}

describe("Habits reaches every staging account (founder, 2026-12-19)", () => {
  it("is a staging extra and never given twice", () => {
    expect(STAGING_EXTRA_SIDEKICK_IDS).toContain(SIDEKICK_ID);
    const all = [...STARTER_SIDEKICK_IDS, ...STAGING_EXTRA_SIDEKICK_IDS];
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("Habits has its own repair agent (docs/DEPLOY.md, no Sidekick ships without one)", () => {
  it("maps to runner/agents/habits.md, and its prompt fills every placeholder", () => {
    expect((TEMPLATE_BY_SIDEKICK as Record<string, string>)[SIDEKICK_ID]).toBe(SIDEKICK_ID);
    const job = { sidekickId: SIDEKICK_ID, kind: "change", id: "r-1219", createdAt: "2026-12-19T20:00:00.000Z", transcript: "make the circles bigger" };
    const prompt = buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs", agentMode: "per-sidekick" });
    expect(prompt).toContain("make the circles bigger");
    expect(prompt).toContain("\"habits.habit\"");
    expect(prompt).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
    expect(prompt).not.toContain("FILL:");
  });

  it("every habits intel name its agent names is in the catalog, and the repo's files exist", () => {
    const agentText = readFileSync(join(REPO_ROOT, "runner", "agents", `${SIDEKICK_ID}.md`), "utf8");
    const catalog = intelCatalog({ repoRoot: REPO_ROOT, intelRoot: "/nonexistent-intel" }) as Record<string, { path: string }>;
    const names = intelNamesIn(agentText);
    expect(names.length).toBeGreaterThanOrEqual(3);
    for (const name of names) {
      expect(Object.hasOwn(catalog, name), name).toBe(true);
    }
    for (const name of Object.keys(catalog)) {
      if (name.startsWith("habits-") && catalog[name].path.startsWith(REPO_ROOT)) {
        expect(existsSync(catalog[name].path), name).toBe(true);
      }
    }
  });
});

describe("Habits carries the current settings engine (docs/SIDEKICK-REPAIR-READY.md)", () => {
  it("bring-settings-engine finds it, and the page and tools.js carry the sdk engine and the catalogue", () => {
    expect(sidekicksWithCatalogue()).toContain(SIDEKICK_ID);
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

describe("Light and dark built in, with a manual switch (founder, 2026-12-19)", () => {
  it("the Light and Dark switch rules hold the same colours as the page's light and dark :root", () => {
    const colours = rootColours(pageCss(html));
    expect(colours.hasDark).toBe(true);
    expect(Object.keys(colours.dark).length).toBeGreaterThan(5);
    expect(themeColours("light")).toEqual(colours.light);
    expect(themeColours("dark")).toEqual(colours.dark);
  });

  it("offers System, Light and Dark, System first, and the page applies it", () => {
    const entry = catalogue.entries.find(function isAppearance(candidate) {
      return candidate.key === "appearance";
    }) as Entry;
    expect(entry.values).toEqual(["system", "light", "dark"]);
    expect(entry.default).toBe("system");
    expect(html).toContain("setAttribute('data-theme', chosen)");
    expect(html).toContain("removeAttribute('data-theme')");
  });
});

describe("Face ID lock (platform-shell, 2026-12-19)", () => {
  it("the ? menu has the toggle through sidekick.lock, only when the shell offers the kind", () => {
    expect(html).toContain("const LOCK_REQUEST_KIND = 'sidekick.lock';");
    expect(html).toContain("if (state.lockable)");
    expect(html).toContain("kinds.indexOf(LOCK_REQUEST_KIND) !== -1");
  });

  it("no voice tool locks or unlocks; the agent block only says it exists", () => {
    for (const tool of manifest.agent.tools as Tool[]) {
      expect(tool.name, tool.name).not.toMatch(/lock/i);
      expect(JSON.stringify(tool.inputSchema), tool.name).not.toContain("sidekick.lock");
    }
    expect(toolsText).not.toContain("sidekick.lock");
    const rules = (manifest.agent.rules as string[]).join(" ");
    expect(rules).toContain("Face ID");
  });
});
