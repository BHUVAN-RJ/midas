import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";

// The font family and bold settings on Reminder Test, as on Reminders (founder, 2026-11-26 (d):
// "Font family and bold are settings"; 2026-11-28 (f): bold reaches every text, the title too).
// Handwritten is the Midas hand, served by the shell at the page's own origin.

const folder = new URL("../../sidekicks/reminder-test/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const catalogue = manifest.settings;
const NOW = "2026-11-29T17:00:00.000Z";

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

type Outcome = { ops?: Array<{ op: string; key: string; value?: Record<string, unknown> }>; refused?: string; result: { text: string } };

function setSetting(key: string, value: string): Outcome {
  const records = [{ key: "settings:self", value: { $type: "reminder-test.settings", order: ["today"] } }];
  return JSON.parse(JSON.stringify(tools.handlers.set_setting({ key, value }, records, NOW)));
}

function settingsWritten(outcome: Outcome) {
  const ops = outcome.ops || [];
  const op = ops.find(function isSettingsOp(candidate) {
    return candidate.key === "settings:self";
  });
  return op ? op.value : undefined;
}

describe("Reminder Test font and bold", () => {
  it("draws handwriting in the Midas hand on the whole screen", () => {
    const css = MidasSettings.cssFor(catalogue, { "font.family": "handwriting" });
    expect(css).toContain('src: url("/_midas/fonts/midas-hand.ttf")');
    expect(css).toContain('.screen, .screen * { font-family: "MidasHand"');
  });

  it("draws nothing for system: the page as built", () => {
    expect(MidasSettings.cssFor(catalogue, { "font.family": "system" })).toBe(MidasSettings.cssFor(catalogue, {}));
  });

  it("bold reaches every element, and the title's own weight wins on the title", () => {
    const css = MidasSettings.cssFor(catalogue, { "text.weight": "regular", "title.weight": "bold" });
    const textRule = css.indexOf(".screen, .screen * { font-weight: 400 !important; }");
    const titleRule = css.indexOf(".large-title { font-weight: 700 !important; }");
    expect(textRule).toBeGreaterThan(-1);
    expect(titleRule).toBeGreaterThan(textRule);
  });

  it("set_setting writes the font, valid for the write gate, and refuses one it does not know", () => {
    const written = settingsWritten(setSetting("font.family", "handwriting"));
    expect(written?.["font.family"]).toBe("handwriting");
    const stamped = MidasRecordSchema.stampType(manifest.types, "settings:self", written);
    expect(MidasRecordSchema.checkRecord(manifest.types, "settings:self", stamped)).toBeNull();
    expect(settingsWritten(setSetting("font.family", "comic sans"))).toBeUndefined();
  });
});
