import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import { findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";

// The font family setting on Reminders (first run, edit first; founder, 2026-11-28,
// docs/briefs/first-run-edit-first.md): the first edit a new person makes is "Make the font
// handwritten", with chips for Handwritten, Rounded and Typewriter. Handwritten is the Midas hand
// (Caveat Bold), served by the shell at the page's own origin.

const folder = new URL("../../sidekicks/reminders/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const catalogue = manifest.settings;
const NOW = "2026-11-28T17:00:00.000Z";

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

type Entry = { key: string; type: string; selector?: string; default: unknown };
type Outcome = { ops?: Array<{ op: string; key: string; value?: Record<string, unknown> }>; refused?: string; result: { text: string } };

function fontEntry(): Entry {
  const found = catalogue.entries.find(function isFont(entry: Entry) {
    return entry.key === "font.family";
  });
  if (!found) {
    throw new Error("Reminders has no font.family setting");
  }
  return found;
}

function setSetting(key: string, value: string): Outcome {
  const records = [{ key: "settings:self", value: { $type: "reminders.settings", order: ["today"] } }];
  const outcome = tools.handlers.set_setting({ key, value }, records, NOW);
  return JSON.parse(JSON.stringify(outcome));
}

function settingsWritten(outcome: Outcome) {
  const ops = outcome.ops || [];
  const op = ops.find(function isSettingsOp(candidate) {
    return candidate.key === "settings:self";
  });
  return op ? op.value : undefined;
}

describe("Reminders font setting: the catalogue", () => {
  it("has font.family, a font drawn on the whole screen, system by default", () => {
    const entry = fontEntry();
    expect(entry.type).toBe("font");
    expect(entry.selector).toBe(".screen");
    expect(entry.default).toBe("system");
    expect(MidasSettings.catalogueProblems(catalogue)).toEqual([]);
  });

  it("knows the three first-run fonts", () => {
    const schema = MidasSettings.propertySchemaFor(fontEntry());
    for (const value of ["handwriting", "rounded", "typewriter"]) {
      expect(schema.enum, value).toContain(value);
    }
    expect(manifest.types["settings:"].schema.properties["font.family"]).toEqual(schema);
  });

  it("is in the page and tools.js as in manifest.json", () => {
    expect(findEngineBlock(html)!.catalogue).toEqual(catalogue);
    expect(findEngineBlock(toolsText)!.catalogue).toEqual(catalogue);
    expect(html).toContain("MIDAS_HAND_URL");
    expect(toolsText).toContain("FONT_NAMES");
  });
});

describe("Reminders font setting: what the page draws", () => {
  it("draws handwriting in the Midas hand, from the page's own origin", () => {
    const css = MidasSettings.cssFor(catalogue, { "font.family": "handwriting" });
    expect(css).toContain('@font-face { font-family: "MidasHand"; src: url("/_midas/fonts/midas-hand.ttf")');
    expect(css).toContain('.screen, .screen * { font-family: "MidasHand"');
    expect(MidasSettings.MIDAS_HAND_URL).toBe("/_midas/fonts/midas-hand.ttf");
  });

  it("draws rounded and typewriter in their iOS fonts, without the Midas hand", () => {
    const rounded = MidasSettings.cssFor(catalogue, { "font.family": "rounded" });
    expect(rounded).toContain(".screen, .screen * { font-family: ui-rounded");
    expect(rounded).not.toContain("@font-face");
    const typewriter = MidasSettings.cssFor(catalogue, { "font.family": "typewriter" });
    expect(typewriter).toContain('"American Typewriter"');
  });

  it("draws nothing for system: the page as built", () => {
    const plain = MidasSettings.cssFor(catalogue, {});
    const system = MidasSettings.cssFor(catalogue, { "font.family": "system" });
    expect(system).toBe(plain);
    expect(system).not.toContain("font-family");
  });

  it("reads a person's words for a font", () => {
    expect(MidasSettings.checkValue(fontEntry(), "Handwriting")).toEqual({ value: "handwriting" });
    expect("value" in MidasSettings.checkValue(fontEntry(), "comic sans")).toBe(false);
  });
});

describe("Reminders font setting: the tool", () => {
  it("lists font.family in set_setting", () => {
    const setTool = manifest.agent.tools.find(function isSetSetting(tool: { name: string }) {
      return tool.name === "reminders.set_setting";
    });
    expect(setTool.inputSchema.properties.key.enum).toContain("font.family");
    expect(setTool.inputSchema.properties.value.description).toContain("handwriting");
  });

  it("writes the font to settings:self, valid for the write gate", () => {
    const outcome = setSetting("font.family", "handwriting");
    expect(outcome.refused).toBeUndefined();
    const written = settingsWritten(outcome);
    expect(written?.["font.family"]).toBe("handwriting");
    const stamped = MidasRecordSchema.stampType(manifest.types, "settings:self", written);
    expect(MidasRecordSchema.checkRecord(manifest.types, "settings:self", stamped)).toBeNull();
  });

  it("refuses a font it does not know", () => {
    const outcome = setSetting("font.family", "comic sans");
    expect(settingsWritten(outcome)).toBeUndefined();
  });
});
