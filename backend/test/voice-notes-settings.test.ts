// Voice Notes carries the settings engine (founder, 2026-11-29, "Every Sidekick moves to the new
// repair line"): its own options (home ... accent) stay its own and are answered by its own
// set_setting; the look settings (background, all text colour, font, bold, sizes) go through the
// engine; a change to settings:self from outside the page redraws the page with its own options too.
// Recently Deleted stays as it is (delete keeps the bin).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";
import { findEngineBlock } from "../scripts/settings-engine-tools.mjs";

const folder = new URL("../../sidekicks/voice-notes/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const sdkText = readFileSync(new URL("../../shell/sdk/midas-settings.js", import.meta.url), "utf8");
const catalogue = manifest.settings;
const NOW = "2026-11-29T20:00:00.000Z";
const OWN_KEYS = ["home", "noteStyle", "titleFrom", "quality", "speed", "skip", "deleted", "theme", "accent"];

type Value = Record<string, unknown>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

function setSetting(field: string, value: string): Outcome {
  const records = [{ key: "settings:self", value: { $type: "voice.settings", home: "list", accent: "#F76B15" } }];
  return JSON.parse(JSON.stringify(tools.handlers.set_setting({ field, value }, records, NOW)));
}

function writtenSettings(outcome: Outcome): Value {
  const settingsOp = outcome.ops!.find(function isSettings(op) { return op.key === "settings:self"; });
  return settingsOp!.value!;
}

function fitsSchema(value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, "settings:self", value);
  return MidasRecordSchema.checkRecord(manifest.types, "settings:self", stamped);
}

describe("Voice Notes: the settings engine", () => {
  it("page and tools carry the sdk engine, and the catalogue is valid", () => {
    expect(findEngineBlock(html)).not.toBeNull();
    expect(findEngineBlock(toolsText)).not.toBeNull();
    expect(MidasSettings.catalogueProblems(catalogue)).toEqual([]);
    expect(findEngineBlock(html)!.engineText).toBe(findEngineBlock(toolsText)!.engineText);
    expect(findEngineBlock(html)!.engineText).toContain(sdkText.trim().split("\n")[0]);
  });

  it("catalogues every own option and the look keys a setting repair needs", () => {
    const keys = catalogue.entries.map(function keyOf(entry: { key: string }) { return entry.key; });
    for (const own of OWN_KEYS) {
      expect(keys, own).toContain(own);
    }
    for (const look of ["page.colour", "allText.colour", "font.family", "text.weight", "title.weight", "page.size"]) {
      expect(keys, look).toContain(look);
    }
  });

  it("the own set_setting tool offers every catalogue key", () => {
    const setTool = manifest.agent.tools.find(function isSet(tool: Value) { return tool.name === "voice-notes.set_setting"; });
    const fieldEnum = setTool.inputSchema.properties.field.enum;
    const keys = catalogue.entries.map(function keyOf(entry: { key: string }) { return entry.key; });
    expect([...fieldEnum].sort()).toEqual([...keys].sort());
  });

  it("an own option is written by Voice Notes' own set_setting (a number stays a number)", () => {
    const outcome = setSetting("speed", "1.5");
    expect(outcome.refused).toBeUndefined();
    const value = writtenSettings(outcome);
    expect(value.speed).toBe(1.5);
    expect(value.home).toBe("list");
    expect(fitsSchema(value)).toBeNull();
  });

  it("a look setting goes through the engine, keeps the own options, and fits the schema", () => {
    const outcome = setSetting("font.family", "handwriting");
    expect(outcome.refused).toBeUndefined();
    const value = writtenSettings(outcome);
    expect(value["font.family"]).toBe("handwriting");
    expect(value.accent).toBe("#F76B15");
    expect(fitsSchema(value)).toBeNull();
    expect(setSetting("page.colour", "pink").refused).toBe("value-not-offered");
  });

  it("a field nobody has is refused as unknown", () => {
    expect(setSetting("volume", "4").refused).toBe("unknown-setting");
  });

  it("the page watches settings:self and redraws its own options on a change", () => {
    expect(html).toContain("MidasSettings.watch({ catalogue: SETTINGS_CATALOGUE, read: readSettingsRecord, onChange: redrawForSettings });");
    const redraw = html.slice(html.indexOf("function redrawForSettings("), html.indexOf("function readSettingsRecord("));
    expect(redraw).toContain("state.settings = Logic.settingsFrom(record);");
    expect(redraw).toContain("applyTheme();");
    expect(redraw).toContain("renderAll();");
  });

  it("the repair block keeps the recorder request, the transcript and the bin", () => {
    const keep = manifest.repair.keep.join("\n");
    expect(keep).toContain("audio.record");
    expect(keep).toContain("transcript is never rewritten");
    expect(keep).toContain("Recently Deleted");
  });
});
