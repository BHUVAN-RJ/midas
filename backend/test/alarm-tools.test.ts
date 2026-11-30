// The Alarm Sidekick's tools (docs/briefs/alarm-sidekick.md; jess router, founder 2026-10-21:
// every action a person can take on the page is a tool). sidekicks/alarm/tools.js is loaded the
// way the deploy gate and the phone load it; every tool is called on real-shaped records and
// every record it would write is checked against manifest.json, as the shell's write gate does.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { checkBundleFiles } from "../scripts/bundle-tools.mjs";
import { copiedBlocks, loadToolsScript, sidekickToolsProblems } from "../scripts/sidekick-tools.mjs";
import { ENGINE_FIRST_LINE } from "../scripts/settings-engine-tools.mjs";

const folder = new URL("../../sidekicks/alarm/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifestText = readFileSync(new URL("manifest.json", folder), "utf8");
const manifest = JSON.parse(manifestText);

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

const LA = "America/Los_Angeles";
// Friday Nov 27, 2026, 23:00 in Los Angeles (PST)
const NOW = "2026-11-28T07:00:00.000Z";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Value = Record<string, any>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string; [field: string]: unknown } };

function alarm(title: string, fields: Value = {}): Value {
  return { $type: "alarm.item", title, reminderType: "alarm", role: "alarm", timeZone: LA, sound: "sunrise", snoozeMinutes: 9, createdAt: "2026-11-20T17:00:00.000Z", ...fields };
}

// A person's alarms as the page writes them, with what the shell wrote back on one, and a
// follow-up (wake puzzle) on the work alarm
function baseRecords(): Records {
  return [
    { key: "reminder:work", value: alarm("Work", { at: "2026-11-27T14:30:00.000Z", repeat: { every: "week", weekdays: [1, 2, 3, 4, 5] }, lastDoneAt: "2026-11-27T14:31:00.000Z" }) },
    { key: "reminder:work~wake1", value: alarm("Solve to Stop", { at: "2026-11-27T14:31:00.000Z", repeat: { every: "week", weekdays: [1, 2, 3, 4, 5] }, role: "followup", of: "work", after: 1, snoozeMinutes: 0 }) },
    { key: "reminder:gym", value: alarm("Gym", { at: "2026-11-27T13:45:00.000Z", repeat: { every: "day" }, done: true }) },
    { key: "reminder:flight", value: alarm("Flight", { at: "2026-11-28T12:00:00.000Z", sound: "file:abc123", soundName: "Rooster" }) },
    { key: "settings:self", value: { $type: "alarm.settings", look: "night", clock: "24" } },
  ];
}

function call(verb: string, input: Value, records: Records = baseRecords()): Outcome {
  return tools.handlers[verb](input, records, NOW);
}

// Every record an outcome would write, checked against the manifest as the shell checks it
function written(outcome: Outcome) {
  expect(outcome.refused).toBeUndefined();
  const byKey = new Map<string, Value | null>();
  for (const op of outcome.ops ?? []) {
    if (op.op === "delete") {
      byKey.set(op.key, null);
      continue;
    }
    const stamped = MidasRecordSchema.stampType(manifest.types, op.key, op.value);
    expect(MidasRecordSchema.checkRecord(manifest.types, op.key, stamped)).toBeNull();
    byKey.set(op.key, op.value as Value);
  }
  return byKey;
}

function local(year: number, month: number, day: number, hour: number, minute = 0) {
  return new Date(year, month - 1, day, hour, minute).getTime();
}

describe("alarm tools: the gate", () => {
  it("passes the deploy gate and the tools gate", () => {
    expect(checkBundleFiles(html, manifestText, "alarm", toolsText).problems).toEqual([]);
    expect(sidekickToolsProblems(manifest, toolsText, html, "alarm")).toEqual([]);
  });

  it("has one handler per tool: list, add, edit, set_on, skip_next, unskip, delete, set_setting", () => {
    const verbs = manifest.agent.tools.map(function verbOf(tool: Value) {
      return tool.name.replace("alarm.", "");
    });
    verbs.sort();
    expect(verbs).toEqual(["add", "delete", "edit", "list", "set_on", "set_setting", "skip_next", "unskip"]);
    const handlerNames = Object.keys(tools.handlers);
    handlerNames.sort();
    expect(handlerNames).toEqual(verbs);
  });

  it("carries the page's AlarmLogic and settings engine character for character", () => {
    const blocks = copiedBlocks(toolsText);
    expect(blocks.length).toBe(2);
    for (const block of blocks) {
      expect(html).toContain(block.text);
    }
    const texts = blocks.map(function blockText(block: { text: string }) {
      return block.text;
    });
    expect(texts.some(function isLogic(text: string) { return text.includes("var AlarmLogic = (function createAlarmLogic() {"); })).toBe(true);
    expect(texts.some(function isEngine(text: string) { return text.startsWith(ENGINE_FIRST_LINE); })).toBe(true);
  });

  it("fails the tools gate when the page's AlarmLogic changes and tools.js does not follow", () => {
    const changedPage = html.replace("var DEFAULT_SNOOZE = 9;", "var DEFAULT_SNOOZE = 10;");
    expect(changedPage).not.toBe(html);
    expect(sidekickToolsProblems(manifest, toolsText, changedPage, "alarm").length).toBeGreaterThan(0);
  });

  it("gives jess every real alarm, never a follow-up", () => {
    const context = tools.context(baseRecords(), NOW);
    const labels = context.alarms.map(function labelOf(item: Value) {
      return item.label;
    });
    expect(labels.sort()).toEqual(["Flight", "Gym", "Work"]);
  });
});

describe("alarm.list", () => {
  it("lists time, label, repeat, on or off and the next ring, in the person's 24 h clock", () => {
    const outcome = call("list", {});
    expect(outcome.ops).toEqual([]);
    const alarms = outcome.result.alarms as Value[];
    expect(alarms.length).toBe(3);
    const work = alarms.find(function isWork(item) { return item.label === "Work"; }) as Value;
    expect(work).toMatchObject({ id: "work", time: "06:30", on: true, snoozeMinutes: 9 });
    expect(new Date(work.nextRing).getTime()).toBe(local(2026, 11, 30, 6, 30));
    const gym = alarms.find(function isGym(item) { return item.label === "Gym"; }) as Value;
    expect(gym.on).toBe(false);
    expect(gym.nextRing).toBeNull();
  });
});

describe("alarm.add", () => {
  it("sets a weekday alarm the shell rings, at the next weekday", () => {
    const outcome = call("add", { time: "06:15", repeat: "weekdays", label: "School", sound: "birds", snoozeMinutes: 5 });
    const values = [...written(outcome).values()];
    expect(values.length).toBe(1);
    const value = values[0] as Value;
    expect(value).toMatchObject({ title: "School", reminderType: "alarm", role: "alarm", repeat: { every: "week", weekdays: [1, 2, 3, 4, 5] }, sound: "birds", snoozeMinutes: 5 });
    expect(outcome.result.text).toBe("Rings Mon 06:15");
  });

  it("sets a one-time alarm with the page's defaults: tomorrow when the time has passed", () => {
    const outcome = call("add", { time: "07:00", repeat: null, label: null, sound: null, snoozeMinutes: null });
    const value = [...written(outcome).values()][0] as Value;
    expect(value.repeat).toBeUndefined();
    expect(value).toMatchObject({ title: "Alarm", sound: "sunrise", snoozeMinutes: 9 });
    expect(new Date(value.at).getTime()).toBe(local(2026, 11, 28, 7));
    expect(outcome.result.text).toBe("Rings in 8 h");
  });

  it("takes no Snooze and chosen days", () => {
    const value = [...written(call("add", { time: "05:45", repeat: [1, 3, 5], label: "Gym", sound: null, snoozeMinutes: 0 })).values()][0] as Value;
    expect(value.snoozeMinutes).toBe(0);
    expect(value.repeat).toEqual({ every: "week", weekdays: [1, 3, 5] });
  });

  it("refuses what the page does not offer, and changes nothing", () => {
    expect(call("add", { time: "7 o'clock-ish", repeat: null, label: null, sound: null, snoozeMinutes: null }).refused).toBe("bad-time");
    expect(call("add", { time: "07:00", repeat: "fortnightly", label: null, sound: null, snoozeMinutes: null }).refused).toBe("value-not-offered");
    expect(call("add", { time: "07:00", repeat: null, label: null, sound: "radar", snoozeMinutes: null }).refused).toBe("value-not-offered");
    expect(call("add", { time: "07:00", repeat: null, label: null, sound: null, snoozeMinutes: 7 }).refused).toBe("value-not-offered");
    expect(call("add", { time: "07:00", repeat: null, label: null, sound: "radar", snoozeMinutes: null }).ops).toBeUndefined();
  });
});

describe("alarm.edit", () => {
  it("moves the work alarm, keeps what the shell wrote, and moves its follow-up with it", () => {
    const records = written(call("edit", { alarm: "Work", time: "06:45", repeat: null, label: null, sound: null, snoozeMinutes: null }));
    const work = records.get("reminder:work") as Value;
    expect(new Date(work.at).getHours()).toBe(6);
    expect(new Date(work.at).getMinutes()).toBe(45);
    expect(work.lastDoneAt).toBe("2026-11-27T14:31:00.000Z");
    expect(work.repeat).toEqual({ every: "week", weekdays: [1, 2, 3, 4, 5] });
    const followup = records.get("reminder:work~wake1") as Value;
    expect(new Date(followup.at).getTime() - new Date(work.at).getTime()).toBe(60000);
  });

  it("finds an alarm by its time and turns it on when changed", () => {
    const records = written(call("edit", { alarm: "05:45", time: null, repeat: null, label: null, sound: "piano", snoozeMinutes: null }));
    const gym = records.get("reminder:gym") as Value;
    expect(gym.sound).toBe("piano");
    expect(gym.done).toBeUndefined();
  });

  it("refuses an alarm that is not there, or two that fit", () => {
    expect(call("edit", { alarm: "Nap", time: "13:00", repeat: null, label: null, sound: null, snoozeMinutes: null }).refused).toBe("not-found");
    const twoGyms = [...baseRecords(), { key: "reminder:gym2", value: alarm("Gym", { at: "2026-11-28T02:00:00.000Z" }) }];
    expect(call("edit", { alarm: "Gym", time: "06:00", repeat: null, label: null, sound: null, snoozeMinutes: null }, twoGyms).refused).toBe("ambiguous");
  });
});

describe("alarm.set_on", () => {
  it("turns one off and its follow-ups with it; turns one on", () => {
    const off = written(call("set_on", { alarm: "Work", on: false }));
    expect((off.get("reminder:work") as Value).done).toBe(true);
    expect((off.get("reminder:work~wake1") as Value).done).toBe(true);
    const on = written(call("set_on", { alarm: "gym", on: true }));
    expect((on.get("reminder:gym") as Value).done).toBeUndefined();
    expect(call("set_on", { alarm: "Work", on: true }).refused).toBe("nothing-to-change");
  });

  it("turns every alarm off with all", () => {
    const off = written(call("set_on", { alarm: "all", on: false }));
    expect((off.get("reminder:work") as Value).done).toBe(true);
    expect((off.get("reminder:flight") as Value).done).toBe(true);
    expect(off.has("reminder:gym")).toBe(false);
  });
});

describe("alarm.skip_next and alarm.unskip", () => {
  it("skips Monday's work alarm (and its follow-up) and brings it back", () => {
    const outcome = call("skip_next", { alarm: "work" });
    const records = written(outcome);
    const work = records.get("reminder:work") as Value;
    expect(work.skip).toBe("2026-11-30");
    expect(work.baseAt).toBe("2026-11-27T14:30:00.000Z");
    expect(new Date(work.at).getTime()).toBe(local(2026, 12, 1, 6, 30));
    expect((records.get("reminder:work~wake1") as Value).skip).toBe("2026-11-30");
    expect(outcome.result.text).toBe("Skipped Mon");
    const skipped = baseRecords().map(function withSkip(entry) {
      return records.has(entry.key) ? { key: entry.key, value: records.get(entry.key) as Value } : entry;
    });
    const back = written(call("unskip", { alarm: "work" }, skipped));
    const restored = back.get("reminder:work") as Value;
    expect(restored.at).toBe("2026-11-27T14:30:00.000Z");
    expect(restored.skip).toBeUndefined();
  });

  it("refuses a one-time alarm, and an alarm not skipped", () => {
    expect(call("skip_next", { alarm: "Flight" }).refused).toBe("not-repeating");
    expect(call("unskip", { alarm: "Work" }).refused).toBe("nothing-to-change");
  });
});

describe("alarm.delete", () => {
  it("deletes the alarm and its follow-ups: each goes to hidden: first, then is removed", () => {
    const outcome = call("delete", { alarm: "Work" });
    const records = written(outcome);
    // Delete hides (founder, 2026-11-28 (e); 2026-11-29 answer (2)): the hidden: copies come before the deletes
    const opKeys = (outcome.ops ?? []).map(function opKeyOf(op) {
      return op.op + " " + op.key;
    });
    expect(opKeys).toEqual(["set hidden:reminder-work", "set hidden:reminder-work~wake1", "delete reminder:work", "delete reminder:work~wake1"]);
    expect(records.get("reminder:work")).toBeNull();
    expect(records.get("reminder:work~wake1")).toBeNull();
    expect(records.get("hidden:reminder-work")).toEqual({ $type: "alarm.hidden", hiddenAt: NOW, key: "reminder:work", value: baseRecords()[0].value });
    expect(call("delete", { alarm: "Solve to Stop" }).refused).toBe("not-found");
  });
});

describe("alarm.set_setting", () => {
  it("changes a look the Options offer and refuses one they do not", () => {
    const value = written(call("set_setting", { key: "look", value: "big" })).get("settings:self") as Value;
    expect(value.look).toBe("big");
    expect(value.clock).toBe("24");
    expect(call("set_setting", { key: "look", value: "neon" }).refused).toBeDefined();
  });

  it("hiding the Skip button turns its tool off", () => {
    const hidden = [...baseRecords().slice(0, 4), { key: "settings:self", value: { $type: "alarm.settings", "skip.show": false } }];
    const outcome = call("skip_next", { alarm: "work" }, hidden);
    expect(outcome.refused).toBeDefined();
  });
});
