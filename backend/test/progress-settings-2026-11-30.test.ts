// Daily Progress gets what the other ten Sidekicks got on 2026-11-29 (founder, 2026-11-30, picks 4
// and 10): the current settings engine in the page and tools.js, a catalogue that passes the
// platform checks (a background with a dark default, a main colour, a page size, one all text
// colour, a font, bold that reaches every text, text readable on a dark background), its own
// review settings kept on its own set_setting, and delete means hide: no tool removes a goal or a
// day outright.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { ATTACH_CALL, MidasSettings, currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";
import { NO_LOOK, contrastRatio, readableChanges, valuesShown } from "../src/repair-setting-look";

const folder = new URL("../../sidekicks/progress/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

// Saturday Nov 28, 2026, 10:00 in Los Angeles
const NOW = "2026-11-28T18:00:00.000Z";
const TODAY = "2026-11-28";
const YESTERDAY = "2026-11-27";
const DARK_BACKGROUND = "#111111";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };
type Entry = { key: string; type: string; role?: string; darkDefault?: string; follows?: string; selector?: string };

const catalogue = manifest.settings as { entries: Entry[] };

function keysOf(entries: Entry[]): string[] {
  return entries.map(function keyOf(entry) {
    return entry.key;
  });
}

const keys = keysOf(catalogue.entries);

function goal(id: string, fields: Value): { key: string; value: Value } {
  return { key: "goal:" + id, value: { $type: "progress.goal", kind: "tick", day: TODAY, order: 1, createdAt: "2026-11-28T16:00:00.000Z", ...fields } };
}

function baseRecords(): Records {
  return [
    { key: "settings:self", value: { $type: "progress.settings", restDays: [0], review: true, reviewTime: "21:00" } },
    goal("a", { title: "Call mum", order: 1 }),
    goal("b", { title: "Read 20 pages", kind: "amount", target: 20, unit: "pages", value: 5, order: 2 }),
    goal("y1", { title: "Essay draft", day: YESTERDAY }),
    { key: "day:" + YESTERDAY, value: { $type: "progress.day", done: 0, of: 1, pct: 0, met: false, top: [] } },
  ];
}

function call(verb: string, input: Value, records: Records = baseRecords()): Outcome {
  const outcome = JSON.parse(JSON.stringify(tools.handlers[verb](input, records, NOW))) as Outcome;
  for (const op of outcome.ops || []) {
    if (op.op === "set") {
      const stamped = MidasRecordSchema.stampType(manifest.types, op.key, op.value);
      expect(MidasRecordSchema.checkRecord(manifest.types, op.key, stamped), op.key).toBeNull();
    }
  }
  return outcome;
}

function written(outcome: Outcome, key: string): Value | undefined {
  let found: Value | undefined;
  for (const op of outcome.ops || []) {
    if (op.op === "set" && op.key === key) {
      found = op.value;
    }
  }
  return found;
}

function ownKeysOf(text: string): string[] {
  const callStart = text.lastIndexOf(ATTACH_CALL);
  const callLine = text.slice(callStart, text.indexOf("\n", callStart));
  const found = /ownKeys:\s*(\[[^\]]*\])/.exec(callLine);
  return found === null ? [] : JSON.parse(found[1]);
}

// "R, R *" for every root R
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

describe("Daily Progress carries the current settings engine and a full catalogue", () => {
  it("the page and tools.js hold the sdk engine and the manifest's catalogue, with no problems", () => {
    const engine = currentSettingsEngine();
    expect(findEngineBlock(html)?.engineText).toBe(engine);
    expect(findEngineBlock(toolsText)?.engineText).toBe(engine);
    expect(findEngineBlock(html)?.catalogue).toEqual(catalogue);
    expect(findEngineBlock(toolsText)?.catalogue).toEqual(catalogue);
    expect(MidasSettings.catalogueProblems(catalogue)).toEqual([]);
    expect(sidekickToolsProblems(manifest, toolsText, html, "progress")).toEqual([]);
  });

  it("set_setting offers every key, and settings: holds every engine key as the engine writes it", () => {
    const setTool = manifest.agent.tools.find(function isSet(tool: { name: string }) {
      return tool.name === "progress.set_setting";
    });
    const offered = setTool.inputSchema.properties.key.enum as string[];
    const ownKeys = ownKeysOf(toolsText);
    const properties = manifest.types["settings:"].schema.properties;
    for (const entry of catalogue.entries) {
      expect(offered, entry.key).toContain(entry.key);
      if (!ownKeys.includes(entry.key)) {
        expect(properties[entry.key], entry.key).toEqual(MidasSettings.propertySchemaFor(entry));
      }
    }
  });

  it("has a background with a dark default, the accent as main colour, page size, all text colour, a font and bold for every text", () => {
    const background = catalogue.entries.find(function isBackground(entry) {
      return entry.role === "background";
    });
    expect(background?.darkDefault).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(MidasSettings.entryFor(catalogue, "accent.colour").type).toBe("colour");
    expect(keys).toContain("page.size");
    expect(MidasSettings.entryFor(catalogue, "allText.colour").type).toBe("colour");
    expect(MidasSettings.entryFor(catalogue, "font.family").type).toBe("font");
    const textWeight = MidasSettings.entryFor(catalogue, "text.weight");
    expect(textWeight.type).toBe("weight");
    expect(reachesEveryText(textWeight.selector)).toBe(true);
    if (keys.includes("title.weight")) {
      expect(keys.indexOf("title.weight")).toBeGreaterThan(keys.indexOf("text.weight"));
    }
  });

  it("a dark background keeps every text readable", () => {
    const background = catalogue.entries.find(function isBackground(entry) {
      return entry.role === "background";
    })!;
    const change = { key: background.key, label: "Background", value: DARK_BACKGROUND, previous: null };
    const extra = readableChanges(catalogue as never, null, NO_LOOK, [change]);
    expect(extra.length).toBeGreaterThan(0);
    const shown = valuesShown(catalogue as never, null, NO_LOOK) as Record<string, unknown>;
    for (const added of extra) {
      shown[added.key] = added.value;
    }
    for (const entry of catalogue.entries) {
      const followsAnother = typeof entry.follows === "string" && keys.includes(entry.follows);
      if (entry.role !== "text" || followsAnother) {
        continue;
      }
      expect(contrastRatio(String(shown[entry.key]), DARK_BACKGROUND), entry.key).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("review and reviewTime stay on Daily Progress's own set_setting (the reminder follows)", () => {
    expect(ownKeysOf(toolsText)).toEqual(["review", "reviewTime"]);
    const later = call("set_setting", { key: "reviewTime", value: "22:00" });
    const earlier = call("set_setting", { key: "reviewTime", value: "19:00" });
    const laterReminder = written(later, "reminder:review");
    const earlierReminder = written(earlier, "reminder:review");
    expect(laterReminder).toBeDefined();
    expect(earlierReminder).toBeDefined();
    expect(laterReminder).not.toEqual(earlierReminder);
  });

  it("a look setting goes through the engine and keeps the page's own fields (rest days)", () => {
    const font = call("set_setting", { key: "font.family", value: "rounded" });
    expect(written(font, "settings:self")).toMatchObject({ "font.family": "rounded", restDays: [0], reviewTime: "21:00" });
    const bold = call("set_setting", { key: "text.weight", value: "bold" });
    expect(written(bold, "settings:self")).toMatchObject({ "text.weight": "bold", restDays: [0] });
    expect(call("set_setting", { key: "font.family", value: "comic" }).refused).toBeTruthy();
  });
});

describe("delete means hide in Daily Progress", () => {
  // Every tool that changes something, on the same records
  const changes: Array<[string, Value]> = [
    ["delete", { goal: "mum", day: null }],
    ["edit", { goal: "read", day: null, title: "Read 30 pages", target: 30 }],
    ["uncomplete", { goal: "mum", day: null }],
    ["move", { goal: "mum", day: null, to: null }],
    ["carry_over", { goals: null }],
    ["rest_day", { on: true, day: null }],
    ["rest_day", { on: false, day: null }],
    ["review", { mood: "🙂", note: "Good day" }],
    ["set_setting", { key: "review", value: "off" }],
    ["set_setting", { key: "unfinished", value: "drop" }],
  ];

  for (const [verb, input] of changes) {
    it(`${verb} ${JSON.stringify(input)} removes no goal and no day`, () => {
      const outcome = call(verb, input);
      for (const op of outcome.ops || []) {
        const ownData = op.key.startsWith("goal:") || op.key.startsWith("day:") || op.key === "settings:self";
        if (ownData) {
          expect(op.op, op.key).toBe("set");
        }
      }
    });
  }

  it("a deleted goal keeps its record with deletedAt, leaves today, and restore brings it back whole", () => {
    const records = baseRecords();
    const deleted = call("delete", { goal: "mum", day: null }, records);
    const kept = written(deleted, "goal:a");
    expect(kept).toMatchObject({ title: "Call mum", day: TODAY });
    expect(typeof kept!.deletedAt).toBe("string");
    const afterDelete = records.map(function replaced(entry) {
      return entry.key === "goal:a" ? { key: "goal:a", value: kept! } : entry;
    });
    const today = call("today", {}, afterDelete);
    expect(JSON.stringify(today.result)).not.toContain("Call mum");
    const restored = call("restore", { goal: null, day: null }, afterDelete);
    const back = written(restored, "goal:a");
    expect(back).toMatchObject({ title: "Call mum", day: TODAY });
    expect(back!.deletedAt).toBeUndefined();
  });
});
