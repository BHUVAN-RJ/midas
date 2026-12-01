// Alarm: delete means hide (founder, 2026-11-28 (e); 2026-11-29 answer 2, "Every Sidekick moves to
// the new repair line"). alarm.delete and the page's Delete write the alarm and each follow-up to a
// hidden:reminder-<id> record { $type alarm.hidden, hiddenAt, key, value } before they leave
// reminder:; the page's Undo deletes those copies again. A one-time alarm that rang still deletes
// itself (tidyOps, D2). Also: the catalogue carries the engine's look keys (roles, all text colour,
// font, bold).
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/alarm/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const catalogue = manifest.settings;
const NOW = "2026-11-29T20:00:00.000Z";
const LA = "America/Los_Angeles";

type Value = Record<string, any>;
type Op = { op: string; key: string; value?: Value };

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

function alarm(title: string, fields: Value = {}): Value {
  return { $type: "alarm.item", title, reminderType: "alarm", role: "alarm", timeZone: LA, sound: "sunrise", snoozeMinutes: 9, createdAt: "2026-11-20T17:00:00.000Z", ...fields };
}

function records() {
  return [
    { key: "reminder:work", value: alarm("Work", { at: "2026-11-30T14:30:00.000Z", repeat: { every: "week", weekdays: [1, 2, 3, 4, 5] } }) },
    { key: "reminder:work~wake1", value: alarm("Solve to Stop", { at: "2026-11-30T14:31:00.000Z", repeat: { every: "week", weekdays: [1, 2, 3, 4, 5] }, role: "followup", of: "work", after: 1, snoozeMinutes: 0 }) },
    { key: "reminder:flight", value: alarm("Flight", { at: "2026-11-28T12:00:00.000Z" }) },
  ];
}

// The AlarmLogic block of the page, run on its own
function pageLogic() {
  const start = html.indexOf("var AlarmLogic = (function");
  const end = html.indexOf("\n})();\n", start) + "\n})();\n".length;
  if (start === -1) {
    throw new Error("AlarmLogic is not in index.html");
  }
  return vm.runInNewContext(html.slice(start, end) + "\n;AlarmLogic;", { Intl, Date, Math, JSON });
}

function fits(op: Op) {
  const stamped = MidasRecordSchema.stampType(manifest.types, op.key, op.value);
  return MidasRecordSchema.checkRecord(manifest.types, op.key, stamped);
}

describe("Alarm: delete hides", () => {
  it("alarm.delete writes the alarm and its follow-up to hidden: first, then removes them", () => {
    const outcome = tools.handlers.delete({ alarm: "Work" }, records(), NOW);
    expect(outcome.refused).toBeUndefined();
    const before = records();
    expect(outcome.ops).toEqual([
      { op: "set", key: "hidden:reminder-work", value: { $type: "alarm.hidden", hiddenAt: NOW, key: "reminder:work", value: before[0].value } },
      { op: "set", key: "hidden:reminder-work~wake1", value: { $type: "alarm.hidden", hiddenAt: NOW, key: "reminder:work~wake1", value: before[1].value } },
      { op: "delete", key: "reminder:work" },
      { op: "delete", key: "reminder:work~wake1" },
    ]);
    for (const op of outcome.ops.filter(function isSet(item: Op) { return item.op === "set"; })) {
      expect(fits(op), op.key).toBeNull();
    }
  });

  it("the page's Delete passes the moment, and its Undo deletes the hidden copies", () => {
    expect(html).toContain("var before = await writeOps(Logic.alarmOps(state.records, key, null, new Date().toISOString()));");
    const Logic = pageLogic() as { alarmOps: (records: unknown, key: string, value: unknown, nowIso: string) => Op[] };
    const ops = Logic.alarmOps(records(), "reminder:flight", null, NOW);
    expect(ops.map(function describe(op) { return op.op + " " + op.key; })).toEqual(["set hidden:reminder-flight", "delete reminder:flight"]);
    // undoFor restores every key writeOps saw; a hidden key had no record before, so Undo deletes it
    const undo = html.slice(html.indexOf("function undoFor("), html.indexOf("async function tidyUp("));
    expect(undo).toContain("item.value === null ? { op: 'delete', key: item.key }");
  });

  it("a one-time alarm that rang still deletes itself, with no hidden copy (D2)", () => {
    const Logic = pageLogic() as { tidyOps: (records: unknown, now: string) => Op[] };
    const ops = Logic.tidyOps(records(), NOW);
    expect(ops).toEqual([{ op: "delete", key: "reminder:flight" }]);
  });

  it("the tools copy of AlarmLogic hides as the page does", () => {
    const hideStart = toolsText.indexOf("function hiddenKey(fromKey) {");
    expect(hideStart).toBeGreaterThan(-1);
    const block = toolsText.slice(hideStart, toolsText.indexOf("  /* ---------- On open", hideStart));
    expect(html).toContain(block);
  });
});

describe("Alarm: the look keys of the settings engine", () => {
  it("has background, all text, font and bold settings with roles", () => {
    const valid = MidasSettings.catalogueProblems(catalogue);
    expect(valid).toEqual([]);
    expect(MidasSettings.entryFor(catalogue, "page.colour").role).toBe("background");
    expect(MidasSettings.entryFor(catalogue, "allText.colour").css).toEqual(["--ink", "--ink-2"]);
    expect(MidasSettings.entryFor(catalogue, "font.family").type).toBe("font");
    expect(MidasSettings.entryFor(catalogue, "title.weight").selector).toBe(".topbar h1");
  });

  it("bold reaches every element", () => {
    const css = MidasSettings.cssFor(catalogue, { "text.weight": "bold" });
    expect(css).toContain("body, body * { font-weight: 700 !important; }");
  });

  it("alarm.set_setting takes the new keys and writes a record the schema accepts", () => {
    const outcome = tools.handlers.set_setting({ key: "font.family", value: "handwriting" }, records(), NOW);
    expect(outcome.refused).toBeUndefined();
    const settingsOp = outcome.ops.find(function isSettings(op: Op) { return op.key === "settings:self"; });
    expect(settingsOp.value["font.family"]).toBe("handwriting");
    expect(fits(settingsOp)).toBeNull();
  });
});
