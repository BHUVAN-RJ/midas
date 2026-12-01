// Timer gets the settings engine and a look catalogue (founder, 2026-11-30, picks 3 and 10): its
// own options (startMode, lengths, alerts, face, theme, accent, ... and the preset) stay its own and
// are answered by its own set_setting; the look keys go through the engine; an own setting keeps
// the look keys already saved, and a look setting keeps the own ones. The catalogue passes the
// checks every rolled-out Sidekick's catalogue passes (settings-engine-every-sidekick).
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";
import { ATTACH_CALL, currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { NO_LOOK, contrastRatio, readableChanges, valuesShown } from "../src/repair-setting-look";

const folder = new URL("../../sidekicks/timer/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const catalogue = manifest.settings;
const NOW = "2026-11-30T18:00:00.000Z";
const OWN = ["startMode", "defaultMin", "focusMin", "breakMin", "longBreakMin", "rounds", "autoNext", "overtime", "endAlert", "endSound", "face", "showSeconds", "theme", "accent", "goals", "dayStarts", "weekStarts", "forgotHours", "preset"];

type Value = Record<string, unknown>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };
type Entry = { key: string; type: string; role?: string; darkDefault?: string; follows?: string; selector?: string };

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

function catalogueKeys(): string[] {
  return catalogue.entries.map(function keyOf(entry: Entry) {
    return entry.key;
  });
}

function ownKeysInTools(): string[] {
  const callStart = toolsText.lastIndexOf(ATTACH_CALL);
  const callLine = toolsText.slice(callStart, toolsText.indexOf("\n", callStart));
  const found = /ownKeys:\s*(\[[^\]]*\])/.exec(callLine);
  return found === null ? [] : JSON.parse(found[1]);
}

function setSetting(saved: Value, field: string, value: unknown): Outcome {
  const records = [{ key: "settings:self", value: { $type: "timer.settings", ...saved } }];
  return JSON.parse(JSON.stringify(tools.handlers.set_setting({ field, value }, records, NOW)));
}

function writtenSettings(outcome: Outcome): Value {
  const settingsOp = outcome.ops!.find(function isSettings(op) {
    return op.key === "settings:self";
  });
  return settingsOp!.value!;
}

function fitsSchema(value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, "settings:self", value);
  return MidasRecordSchema.checkRecord(manifest.types, "settings:self", stamped);
}

// "R, R *" for every R
function reachesEveryText(selector: string): boolean {
  const parts = selector.split(",").map(function trimmed(part) {
    return part.trim();
  });
  const roots = parts.filter(function isRoot(part) {
    return !part.endsWith(" *");
  });
  const covered = roots.every(function hasPartner(root) {
    return parts.includes(`${root} *`);
  });
  return roots.length > 0 && covered && parts.length === roots.length * 2;
}

describe("Timer: the settings engine", () => {
  it("page and tools carry the sdk engine with the manifest's catalogue, and the catalogue is valid", () => {
    const engine = currentSettingsEngine();
    expect(findEngineBlock(html)?.engineText).toBe(engine);
    expect(findEngineBlock(toolsText)?.engineText).toBe(engine);
    expect(findEngineBlock(html)?.catalogue).toEqual(catalogue);
    expect(findEngineBlock(toolsText)?.catalogue).toEqual(catalogue);
    expect(MidasSettings.catalogueProblems(catalogue)).toEqual([]);
  });

  it("keeps Timer's own keys as its own", () => {
    expect([...ownKeysInTools()].sort()).toEqual([...OWN].sort());
  });

  it("has a background with a dark default, the accent as main colour, a page size, all text colour, a font and bold for every text", () => {
    const keys = catalogueKeys();
    const background = catalogue.entries.find(function isBackground(entry: Entry) {
      return entry.role === "background";
    });
    expect(background?.darkDefault).toMatch(/^#[0-9A-Fa-f]{6}$/);
    for (const key of ["accent", "page.size", "allText.colour"]) {
      expect(keys, key).toContain(key);
    }
    expect(MidasSettings.entryFor(catalogue, "font.family").type).toBe("font");
    const textWeight = MidasSettings.entryFor(catalogue, "text.weight");
    expect(reachesEveryText(textWeight.selector)).toBe(true);
    expect(keys.indexOf("title.weight")).toBeGreaterThan(keys.indexOf("text.weight"));
  });

  it("set_setting offers every catalogue key, and settings: holds every look key the engine writes", () => {
    const setTool = manifest.agent.tools.find(function isSet(tool: { name: string }) {
      return tool.name === "timer.set_setting";
    });
    const offered = setTool.inputSchema.properties.field.enum;
    const properties = manifest.types["settings:"].schema.properties;
    for (const entry of catalogue.entries) {
      expect(offered, entry.key).toContain(entry.key);
      if (!OWN.includes(entry.key)) {
        expect(properties[entry.key], entry.key).toEqual(MidasSettings.propertySchemaFor(entry));
      }
    }
  });

  it("a dark background keeps every text readable", () => {
    const keys = catalogueKeys();
    const background = catalogue.entries.find(function isBackground(entry: Entry) {
      return entry.role === "background";
    });
    const change = { key: background.key, label: "Background", value: "#111111", previous: null };
    const extra = readableChanges(catalogue as never, null, NO_LOOK, [change]);
    const shown = valuesShown(catalogue as never, null, NO_LOOK) as Record<string, unknown>;
    for (const added of extra) {
      shown[added.key] = added.value;
    }
    for (const entry of catalogue.entries as Entry[]) {
      const followsAnother = typeof entry.follows === "string" && keys.includes(entry.follows);
      if (entry.role !== "text" || followsAnother) {
        continue;
      }
      expect(contrastRatio(String(shown[entry.key]), "#111111"), entry.key).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("an own setting keeps the look keys already saved", () => {
    const outcome = setSetting({ face: "digits", "font.family": "serif", "page.colour": "#FFF5E0" }, "endAlert", "off");
    expect(outcome.refused).toBeUndefined();
    const value = writtenSettings(outcome);
    expect(value.endAlert).toBe("off");
    expect(value["font.family"]).toBe("serif");
    expect(value["page.colour"]).toBe("#FFF5E0");
    expect(fitsSchema(value)).toBeNull();
  });

  it("a look setting goes through the engine and keeps the own settings", () => {
    const outcome = setSetting({ startMode: "pomodoro", endAlert: "alarm" }, "font.family", "handwriting");
    expect(outcome.refused).toBeUndefined();
    const value = writtenSettings(outcome);
    expect(value["font.family"]).toBe("handwriting");
    expect(value.startMode).toBe("pomodoro");
    expect(value.endAlert).toBe("alarm");
    expect(fitsSchema(value)).toBeNull();
  });

  it("a preset keeps the look keys", () => {
    const records = [{ key: "settings:self", value: { $type: "timer.settings", "allText.colour": "#333333" } }];
    const outcome = JSON.parse(JSON.stringify(tools.handlers.apply_preset({ preset: "study" }, records, NOW)));
    const value = writtenSettings(outcome);
    expect(value.startMode).toBe("stopwatch");
    expect(value["allText.colour"]).toBe("#333333");
  });

  it("the main colour takes any colour, and the page uses it", () => {
    const value = writtenSettings(setSetting({}, "accent", "#800080"));
    expect(value.accent).toBe("#800080");
    expect(fitsSchema(value)).toBeNull();
    const page = html.slice(html.indexOf("var TimerLogic"));
    const logicSource = page.slice(0, page.indexOf("/* copied from index.html: end */"));
    const logic = new Function(logicSource + "\nreturn TimerLogic;")();
    expect(logic.settingsFrom({ accent: "#800080" }).accent).toBe("#800080");
    expect(logic.settingsFrom({ accent: "purple" }).accent).toBe("#E8590C");
  });

  it("a field nobody has is refused", () => {
    expect(setSetting({}, "volume", "4").refused).toBeDefined();
  });

  it("the page watches settings:self and re-applies its own settings", () => {
    expect(html).toContain("MidasSettings.watch({ catalogue: SETTINGS_CATALOGUE, read: readSettingsRecord, onChange: redrawForSettings });");
    const redraw = html.slice(html.indexOf("function redrawForSettings("), html.indexOf("function readSettingsRecord("));
    expect(redraw).toContain("state.settings = Logic.settingsFrom(record);");
    expect(redraw).toContain("applyLook();");
  });
});
