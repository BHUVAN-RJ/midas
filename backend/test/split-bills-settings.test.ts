// Split carries the settings engine (founder, 2026-11-29, "Every Sidekick moves to the new repair
// line"): theme, textSize, payApp, cents and name stay Split's own and are answered by its own
// set_setting (name stays out of the catalogue); the look settings (background, main colour, all
// text colour, font, bold) go through the engine; an own setting keeps the look keys already saved;
// a change to settings:self from outside the page re-applies Split's own settings.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";
import { findEngineBlock } from "../scripts/settings-engine-tools.mjs";

const folder = new URL("../../sidekicks/split-bills/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const catalogue = manifest.settings;
const NOW = "2026-11-29T20:00:00.000Z";

type Value = Record<string, unknown>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

function catalogueKeys(): string[] {
  return catalogue.entries.map(function keyOf(entry: { key: string }) { return entry.key; });
}

function setSetting(saved: Value, field: string, value: unknown): Outcome {
  const records = [{ key: "settings:self", value: { $type: "split-bills.settings", ...saved } }];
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

describe("Split: the settings engine", () => {
  it("page and tools carry the same engine, and the catalogue is valid", () => {
    expect(findEngineBlock(html)).not.toBeNull();
    expect(findEngineBlock(html)!.engineText).toBe(findEngineBlock(toolsText)!.engineText);
    expect(MidasSettings.catalogueProblems(catalogue)).toEqual([]);
  });

  it("catalogues Split's own options and the look keys, but not the name", () => {
    const keys = catalogueKeys();
    for (const key of ["theme", "textSize", "payApp", "cents", "page.colour", "main.colour", "allText.colour", "font.family", "text.weight", "title.weight"]) {
      expect(keys, key).toContain(key);
    }
    expect(keys).not.toContain("name");
    expect(keys).not.toContain("page.size");
  });

  it("the own set_setting tool offers the name and every catalogue key", () => {
    const setTool = manifest.agent.tools.find(function isSet(tool: Value) { return tool.name === "split-bills.set_setting"; });
    const fieldEnum = setTool.inputSchema.properties.field.enum;
    expect([...fieldEnum].sort()).toEqual([...catalogueKeys(), "name"].sort());
  });

  it("an own setting keeps the look keys already saved", () => {
    const outcome = setSetting({ theme: "auto", "font.family": "serif", "page.colour": "#FFF5E0" }, "theme", "dark");
    expect(outcome.refused).toBeUndefined();
    const value = writtenSettings(outcome);
    expect(value.theme).toBe("dark");
    expect(value["font.family"]).toBe("serif");
    expect(value["page.colour"]).toBe("#FFF5E0");
    expect(fitsSchema(value)).toBeNull();
  });

  it("the name is Split's own", () => {
    const value = writtenSettings(setSetting({}, "name", "Bhuvan"));
    expect(value.name).toBe("Bhuvan");
  });

  it("a look setting goes through the engine, keeps the own settings, and fits the schema", () => {
    const outcome = setSetting({ payApp: "paypal" }, "font.family", "handwriting");
    expect(outcome.refused).toBeUndefined();
    const value = writtenSettings(outcome);
    expect(value["font.family"]).toBe("handwriting");
    expect(value.payApp).toBe("paypal");
    expect(fitsSchema(value)).toBeNull();
  });

  it("a field nobody has is refused by Split's own tool", () => {
    expect(setSetting({}, "volume", "4").refused).toBe("not-offered");
  });

  it("the page saves own settings over the saved record, and watches settings:self", () => {
    expect(html).toContain("Logic.settingsRecord(next, existing)");
    expect(html).toContain("MidasSettings.watch({ catalogue: SETTINGS_CATALOGUE, read: readSettingsRecord, onChange: redrawForSettings });");
    const redraw = html.slice(html.indexOf("function redrawForSettings("), html.indexOf("function readSettingsRecord("));
    expect(redraw).toContain("state.settings = Logic.settingsFrom(record);");
    expect(redraw).toContain("applyLook();");
  });

  it("the repair block keeps the bin and names the own settings", () => {
    const keep = manifest.repair.keep.join("\n");
    expect(keep).toContain("deletedAt");
    expect(keep).toContain("settingsRecord");
  });
});
