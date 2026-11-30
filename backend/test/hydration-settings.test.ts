// Water's settings, upgraded to the Reminders reference (founder, 2026-11-29, "Every Sidekick moves to
// the new repair line"; 2026-11-26 (b) one all text colour, (d) font and bold are settings;
// 2026-11-28 (f) bold reaches every text). What a person can change and what the page draws for it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/hydration/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const catalogue = manifest.settings;
const NOW = "2026-11-29T20:00:00.000Z";

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

type Outcome = { ops?: Array<{ op: string; key: string; value?: Record<string, unknown> }>; refused?: string; result: { text: string } };

function setSetting(key: string, value: string): Outcome {
  const records = [{ key: "settings:self", value: { $type: "hydration.settings", goalMl: 2500, unit: "ml", presetsMl: [250, 500, 750], createdAt: "2026-10-01T00:00:00.000Z" } }];
  return JSON.parse(JSON.stringify(tools.handlers.set_setting({ key, value }, records, NOW)));
}

function written(outcome: Outcome) {
  const op = (outcome.ops || []).find(function isSettings(candidate) {
    return candidate.key === "settings:self";
  });
  return op ? op.value : undefined;
}

describe("Water settings: font, bold and all text", () => {
  it("is a valid catalogue", () => {
    expect(MidasSettings.catalogueProblems(catalogue)).toEqual([]);
  });

  it("draws handwriting in the Midas hand over the whole page", () => {
    const css = MidasSettings.cssFor(catalogue, { "font.family": "handwriting" });
    expect(css).toContain('src: url("/_midas/fonts/midas-hand.ttf")');
    expect(css).toContain('body, body * { font-family: "MidasHand"');
  });

  it("bold reaches every element", () => {
    const css = MidasSettings.cssFor(catalogue, { "text.weight": "bold" });
    expect(css).toContain("body, body * { font-weight: 700 !important; }");
  });

  it("all text colour sets the ink the page draws its text with", () => {
    const css = MidasSettings.cssFor(catalogue, { "allText.colour": "#FFFFFF" });
    expect(css).toContain("--ink: #FFFFFF !important;");
  });

  it("knows the background and its dark colour, so a background change can keep text readable", () => {
    const background = MidasSettings.entryFor(catalogue, "page.colour");
    expect(background.role).toBe("background");
    expect(background.darkDefault).toMatch(/^#[0-9A-F]{6}$/);
    expect(MidasSettings.entryFor(catalogue, "text.colour").role).toBe("text");
  });

  it("set_setting writes a font and a weight, valid for the write gate; an unknown font changes nothing", () => {
    for (const [key, value] of [["font.family", "typewriter"], ["text.weight", "bold"], ["allText.colour", "#112233"]]) {
      const record = written(setSetting(key, value));
      expect(record?.[key], key).toBe(value);
      const stamped = MidasRecordSchema.stampType(manifest.types, "settings:self", record);
      expect(MidasRecordSchema.checkRecord(manifest.types, "settings:self", stamped), key).toBeNull();
    }
    expect(written(setSetting("font.family", "comic sans"))).toBeUndefined();
  });
});
