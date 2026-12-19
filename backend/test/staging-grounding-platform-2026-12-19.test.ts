// Grounding joins the platform (staging round, founder 2026-12-19: "start implementing these apps";
// docs/briefs/staging-round-2026-12-19.md). Done checks 11 and 12 of docs/SIDEKICK-REPAIR-READY.md:
// its own repair agent in TEMPLATE_BY_SIDEKICK, the intel entries that agent points at, the sdk's
// settings engine and a catalogue a setting repair can use; staging gives it to every new full
// account. Also the founder's colour rules of 2026-12-19 (relayed by the lead): six calm palettes,
// light and dark each, no purple or violet anywhere, and readable text in every one.
// A platform test (its name is not "grounding-..."), so it never travels into a person's copy.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { intelCatalog } from "../../runner/lib/intel.mjs";
import { TEMPLATE_BY_SIDEKICK, buildSystemPrompt } from "../../runner/lib/prompt.mjs";
import { sidekicksWithCatalogue } from "../scripts/bring-settings-engine.mjs";
import { MidasSettings, currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { NO_LOOK, contrastRatio, readableChanges, valuesShown } from "../src/repair-setting-look";
import { STAGING_EXTRA_SIDEKICK_IDS } from "../src/starter-sidekicks";

const SIDEKICK_ID = "grounding";
const REPO_ROOT = join(__dirname, "..", "..");
const FOLDER = join(REPO_ROOT, "sidekicks", SIDEKICK_ID);
const DARK_BACKGROUND = "#111111";
const PALETTES = ["stone", "sage", "fog", "forest", "charcoal", "clay"];
// Intel names the agent file points at: `grounding-records`, "read grounding-records"
const INTEL_NAME_PATTERN = /(?:`|read )(grounding-[a-z]+(?:-[a-z]+)*)(?=`|\s|$)/g;
// Purple and violet hues (degrees); a colour this saturated in this range is purple (founder rule)
const PURPLE_FROM = 245;
const PURPLE_TO = 335;
const PURPLE_SATURATION = 0.2;

type Entry = { key: string; type: string; role?: string; follows?: string; on?: string[] };
type Catalogue = { entries: Entry[] };
type Tool = { name: string; inputSchema: { properties: Record<string, { enum?: string[] }> } };

const html = readFileSync(join(FOLDER, "index.html"), "utf8");
const toolsText = readFileSync(join(FOLDER, "tools.js"), "utf8");
const manifestText = readFileSync(join(FOLDER, "manifest.json"), "utf8");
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

function pageStyle(): string {
  const match = /<style>([\s\S]*?)<\/style>/.exec(html);
  return match ? match[1] : "";
}

// The variables a palette rule sets, from the first rule whose selector is exactly this one
function variablesOf(selector: string): Record<string, string> {
  const css = pageStyle();
  const start = css.indexOf(selector + " {");
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(start + selector.length + 2, css.indexOf("}", start));
  const variables: Record<string, string> = {};
  for (const declaration of body.matchAll(/(--[a-z0-9-]+):\s*(#[0-9A-Fa-f]{6})/g)) {
    variables[declaration[1]] = declaration[2];
  }
  return variables;
}

// Hue in degrees and saturation 0..1 of a #RRGGBB colour
function hueAndSaturation(hex: string): { hue: number; saturation: number } {
  const red = parseInt(hex.slice(1, 3), 16) / 255;
  const green = parseInt(hex.slice(3, 5), 16) / 255;
  const blue = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const chroma = max - min;
  if (chroma === 0) {
    return { hue: 0, saturation: 0 };
  }
  const saturation = chroma / (1 - Math.abs(2 * lightness - 1));
  let hue = 0;
  if (max === red) {
    hue = ((green - blue) / chroma) % 6;
  } else if (max === green) {
    hue = (blue - red) / chroma + 2;
  } else {
    hue = (red - green) / chroma + 4;
  }
  hue = (hue * 60 + 360) % 360;
  return { hue, saturation };
}

function isPurple(hex: string): boolean {
  const colour = hueAndSaturation(hex);
  return colour.saturation >= PURPLE_SATURATION && colour.hue >= PURPLE_FROM && colour.hue <= PURPLE_TO;
}

describe("Grounding reaches every staging account (founder, 2026-12-19)", () => {
  it("is a staging extra", () => {
    expect(STAGING_EXTRA_SIDEKICK_IDS).toContain(SIDEKICK_ID);
  });
});

describe("Grounding has its own repair agent (docs/DEPLOY.md, no Sidekick ships without one)", () => {
  it("maps to runner/agents/grounding.md, and its prompt fills every placeholder", () => {
    expect((TEMPLATE_BY_SIDEKICK as Record<string, string>)[SIDEKICK_ID]).toBe(SIDEKICK_ID);
    const job = { sidekickId: SIDEKICK_ID, kind: "change", id: "r-1219", createdAt: "2026-12-19T20:00:00.000Z", transcript: "make the circle bigger" };
    const prompt = buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs", agentMode: "per-sidekick" });
    expect(prompt).toContain("make the circle bigger");
    expect(prompt).toContain("\"grounding.session\"");
    expect(prompt).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
    expect(prompt).not.toContain("FILL:");
  });

  it("every grounding intel name its agent names is in the catalog, and the repo's files exist", () => {
    const catalog = intelCatalog({ repoRoot: REPO_ROOT, intelRoot: "/nonexistent-intel" }) as Record<string, { path: string }>;
    const agentText = readFileSync(join(REPO_ROOT, "runner", "agents", `${SIDEKICK_ID}.md`), "utf8");
    const names = intelNamesIn(agentText);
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

describe("Grounding carries the current settings engine (docs/SIDEKICK-REPAIR-READY.md)", () => {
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

describe("Grounding's colours (founder, 2026-12-19: calm palettes, no purple, light and dark)", () => {
  it("offers six palettes and automatic, light or dark", () => {
    const palette = catalogue.entries.find(function isPalette(entry) {
      return entry.key === "theme.palette";
    }) as Entry & { values: string[] };
    const mode = catalogue.entries.find(function isMode(entry) {
      return entry.key === "theme.mode";
    }) as Entry & { values: string[] };
    expect(palette.values).toEqual(PALETTES);
    expect(mode.values).toEqual(["system", "light", "dark"]);
  });

  it("every palette has a light and a dark rule, forced modes included, and its text reads on it", () => {
    for (const name of PALETTES) {
      const isRootPalette = name === "stone";
      const light = variablesOf(isRootPalette ? 'html[data-mode="light"]' : `html[data-mode="light"][data-palette="${name}"]`);
      const dark = variablesOf(isRootPalette ? 'html[data-mode="dark"]' : `html[data-mode="dark"][data-palette="${name}"]`);
      for (const [mode, colours] of [["light", light], ["dark", dark]] as const) {
        for (const surface of ["--bg", "--card", "--bg2"]) {
          expect(contrastRatio(colours["--ink2"], colours[surface]), `${name} ${mode} --ink2 on ${surface}`).toBeGreaterThanOrEqual(4.5);
          expect(contrastRatio(colours["--ink"], colours[surface]), `${name} ${mode} --ink on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrastRatio(colours["--accent-ink"], colours["--accent"]), `${name} ${mode} button text`).toBeGreaterThanOrEqual(4.5);
      }
      expect(light["--bg"], name).not.toBe(dark["--bg"]);
    }
  });

  it("no colour on the page, in the widget or on the tile is purple or violet", () => {
    const engine = findEngineBlock(html)?.engineText ?? "";
    const pageOwn = html.replace(engine, "");
    const colours = new Set<string>();
    for (const match of pageOwn.matchAll(/#[0-9A-Fa-f]{6}\b/g)) {
      colours.add(match[0].toUpperCase());
    }
    colours.add(manifest.icon.background.toUpperCase());
    colours.add(manifest.icon.backgroundDark.toUpperCase());
    expect(colours.size).toBeGreaterThan(20);
    const purple = [...colours].filter(isPurple);
    expect(purple).toEqual([]);
    expect(isPurple("#8E7FD6")).toBe(true);
  });
});
