// What every made Sidekick keeps (create-sidekick skill; written by new-sidekick.mjs, never edited:
// add your own test files beside it). It reads the page from ../../sidekicks/<id>/, which the check
// points at the folder's sidekick/, the same way a repaired copy's tests run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";
import { checkBundleFiles, loadToolsScript } from "../scripts/bundle-tools.mjs";
import { currentSettingsEngine, findEngineBlock, MidasSettings } from "../scripts/settings-engine-tools.mjs";
import { behaviourEntries, loadToolsSteady, logicTextOf, partProblems } from "../scripts/sidekick-settings-check.mjs";

const SIDEKICK_ID = "grounding";
const folder = new URL(`../../sidekicks/${SIDEKICK_ID}/`, import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifestText = readFileSync(new URL("manifest.json", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(manifestText);

type Value = Record<string, unknown>;
type Op = { op: string; key: string; value?: Value };
type Answer = { ops?: Op[]; refused?: string; result: { text: string } };

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const logic = tools.logic;
// The manifest's types and the shell's own (widget:, request:), as the shell's write gate sees them
const allTypes = { ...manifest.types, ...MidasShellTypes };

function writeProblem(key: string, value: unknown): string | null {
  const stamped = MidasRecordSchema.stampType(allTypes, key, value);
  return MidasRecordSchema.checkRecord(allTypes, key, stamped);
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const field of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[field]);
    }
    Object.freeze(value);
  }
  return value;
}

function sampleRecords() {
  return deepFreeze(JSON.parse(JSON.stringify(logic.SAMPLES.records)));
}

function viewportSettings(): Record<string, string> {
  const match = /<meta\s+name="viewport"\s+content="([^"]*)"/.exec(html);
  const settings: Record<string, string> = {};
  for (const part of (match ? match[1] : "").split(",")) {
    const [name, value] = part.split("=");
    settings[name.trim()] = (value ?? "").trim();
  }
  return settings;
}

function ownToolVerbs(): string[] {
  const verbs: string[] = [];
  for (const tool of manifest.agent.tools) {
    const verb = tool.name.slice(SIDEKICK_ID.length + 1);
    if (verb !== "set_setting") {
      verbs.push(verb);
    }
  }
  return verbs;
}

describe(`${SIDEKICK_ID}: the plumbing every Sidekick keeps`, () => {
  it("passes the deploy gate", () => {
    expect(checkBundleFiles(html, manifestText, SIDEKICK_ID, toolsText).problems).toEqual([]);
  });

  it("never zooms (founder, 2026-11-08)", () => {
    const settings = viewportSettings();
    expect(settings["width"]).toBe("device-width");
    expect(settings["initial-scale"]).toBe("1");
    expect(settings["maximum-scale"]).toBe("1");
    expect(settings["user-scalable"]).toBe("no");
    expect(settings["viewport-fit"]).toBe("cover");
    expect(html).toMatch(/html\s*\{\s*touch-action:\s*manipulation;\s*\}/);
  });

  it("has a dark look and keeps clear of the notch and the home bar", () => {
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain("env(safe-area-inset-top)");
    expect(html).toContain("env(safe-area-inset-bottom)");
  });

  it("has a tile for light and for dark (docs/ICONS.md)", () => {
    expect(manifest.icon.background).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(manifest.icon.backgroundDark).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(manifest.icon.backgroundDark.toLowerCase()).not.toBe(manifest.icon.background.toLowerCase());
  });

  it("keeps the current settings engine and its catalogue in the page and in tools.js", () => {
    const engine = currentSettingsEngine();
    const inPage = findEngineBlock(html);
    const inTools = findEngineBlock(toolsText);
    expect(inPage?.engineText).toBe(engine);
    expect(inTools?.engineText).toBe(engine);
    expect(inPage?.catalogue).toEqual(manifest.settings);
    expect(inTools?.catalogue).toEqual(manifest.settings);
    const toolNames: string[] = [];
    for (const tool of manifest.agent.tools) {
      toolNames.push(tool.name);
    }
    expect(toolNames).toContain(`${SIDEKICK_ID}.set_setting`);
  });

  it("saves typed text however typing ends (docs/MAKE-BUILDER.md 6)", () => {
    expect(html).toContain("<form");
    expect(html).toContain("preventDefault()");
    expect(html).toContain("isComposing");
    expect(html).toContain("focusout");
  });

  it("every sample record fits its type", () => {
    for (const record of logic.SAMPLES.records) {
      expect(writeProblem(record.key, record.value), record.key).toBeNull();
    }
  });

  it("every tool has a sample call, and every record a call writes fits its type", () => {
    const called: string[] = [];
    for (const call of logic.SAMPLES.calls) {
      called.push(call.tool);
    }
    for (const verb of ownToolVerbs()) {
      expect(called, `SAMPLES.calls has no call for ${verb}`).toContain(verb);
    }
    for (const call of logic.SAMPLES.calls) {
      const answer: Answer = tools.handlers[call.tool](call.input, sampleRecords(), logic.SAMPLES.now);
      expect(typeof answer.result.text, call.tool).toBe("string");
      expect(answer.result.text.length, call.tool).toBeGreaterThan(0);
      for (const change of answer.ops ?? []) {
        if (change.op === "set") {
          expect(writeProblem(change.key, change.value), `${call.tool} ${change.key}`).toBeNull();
        } else {
          expect(change.op, call.tool).toBe("delete");
        }
      }
    }
  });

  it("changes a setting by voice", () => {
    const answer: Answer = tools.handlers.set_setting({ key: "page.colour", value: "#112233" }, sampleRecords(), logic.SAMPLES.now);
    expect(answer.refused).toBeUndefined();
    for (const change of answer.ops ?? []) {
      expect(writeProblem(change.key, change.value)).toBeNull();
    }
  });

  it("every part it draws has its settings (founder, 2026-12-01)", () => {
    const steady = loadToolsSteady(toolsText);
    if (!("tools" in steady)) {
      throw new Error(steady.problem);
    }
    expect(partProblems({ html, catalogue: manifest.settings, tools: steady.tools })).toEqual([]);
  });

  it("has behaviour settings, and each one changes what it shows or does (founder, 2026-12-01)", () => {
    const steady = loadToolsSteady(toolsText);
    if (!("tools" in steady)) {
      throw new Error(steady.problem);
    }
    const steadyTools = steady.tools;
    const behaviours = behaviourEntries(manifest.settings, logicTextOf(toolsText));
    expect(behaviours.length, "no behaviour setting SidekickLogic reads").toBeGreaterThan(0);
    // Everything the Sidekick shows and answers on SAMPLES with settings:self holding this value
    function resultsWith(key: string, value: unknown): string {
      const others = sampleRecords().filter(function isNotSettings(record: { key: string }) {
        return record.key !== "settings:self";
      });
      const records = [...others, { key: "settings:self", value: { [key]: value } }];
      const answers: unknown[] = [];
      for (const call of logic.SAMPLES.calls) {
        answers.push(steadyTools.handlers[call.tool](call.input, records, logic.SAMPLES.now));
      }
      return JSON.stringify({ view: steadyTools.logic.view(records, logic.SAMPLES.now), answers });
    }
    for (const entry of behaviours) {
      const asBuilt = resultsWith(entry.key, entry.default);
      const changing: unknown[] = [];
      for (const value of MidasSettings.allowedValues(entry) ?? []) {
        if (value !== entry.default && resultsWith(entry.key, value) !== asBuilt) {
          changing.push(value);
        }
      }
      expect(changing.length, `${entry.key}: no value changes the view or a tool's answer`).toBeGreaterThan(0);
      // The tool sets it, and the setting is stored where the logic reads it
      const answer: Answer = tools.handlers.set_setting({ key: entry.key, value: changing[0] }, sampleRecords(), logic.SAMPLES.now);
      expect(answer.refused, entry.key).toBeUndefined();
      for (const change of answer.ops ?? []) {
        expect(writeProblem(change.key, change.value), entry.key).toBeNull();
      }
    }
  });

  it("ships a small widget the shell accepts, and its glance fits its type", () => {
    const widget = logic.widgetRecord();
    expect(logic.WIDGET_KEY.startsWith("widget:")).toBe(true);
    expect(Number.isInteger(widget.version)).toBe(true);
    expect(widget.small).toBeTruthy();
    expect(writeProblem(logic.WIDGET_KEY, widget)).toBeNull();
    const glance = logic.glance(sampleRecords(), logic.SAMPLES.now);
    expect(writeProblem(logic.GLANCE_KEY, glance)).toBeNull();
    const emptyGlance = logic.glance([], logic.SAMPLES.now);
    expect(writeProblem(logic.GLANCE_KEY, emptyGlance)).toBeNull();
  });

  it("offers Add Widget in its ? menu (docs/WIDGETS.md)", () => {
    expect(html).toContain("home-screen.widget");
    expect(html).toContain("Add Widget");
  });
});
