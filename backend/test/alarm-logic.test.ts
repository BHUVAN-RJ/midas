// The Alarm Sidekick's own logic (docs/briefs/alarm-sidekick.md, founder 2026-11-28, D1-D10):
// AlarmLogic is taken out of sidekicks/alarm/index.html and run on its own, the way tools.js
// carries it. When it rings (one-time today or tomorrow, weekdays, every day, across a
// daylight-saving change), "Rings in …", Skip and its Undo, one-time alarms deleted after they
// ring (D2) but not while snoozed, switching on, follow-up alarms (the wake puzzle, D9) hidden and
// moved with their alarm, labels; and the page's own rules (one script, the store helper and the
// settings engine pasted unchanged, no browser storage).
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { findForbiddenPrimitives } from "../scripts/bundle-tools.mjs";
import { findEngineBlock } from "../scripts/settings-engine-tools.mjs";

const html = readFileSync(new URL("../../sidekicks/alarm/index.html", import.meta.url), "utf8");
const storeHelper = readFileSync(new URL("../../shell/sdk/midas-store.js", import.meta.url), "utf8");
const toolsText = readFileSync(new URL("../../sidekicks/alarm/tools.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../../sidekicks/alarm/manifest.json", import.meta.url), "utf8"));

function alarmLogicSource(pageHtml: string) {
  const start = pageHtml.indexOf("var AlarmLogic = (function createAlarmLogic() {");
  const end = pageHtml.indexOf("\n})();\n", start) + "\n})();\n".length;
  if (start === -1 || end <= start) {
    throw new Error("AlarmLogic is not in index.html");
  }
  return pageHtml.slice(start, end);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Logic: any = vm.runInNewContext(alarmLogicSource(html) + "\n;AlarmLogic;", { Intl, Date, Math, JSON });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Value = Record<string, any>;
type Entry = { key: string; value: Value };
type Op = { op: string; key: string; value?: Value };

const ZONE = "America/Los_Angeles";
// Friday Nov 27, 2026, 23:00 in Los Angeles (PST, UTC-8)
const FRIDAY_NIGHT = new Date("2026-11-28T07:00:00.000Z");

function local(year: number, month: number, day: number, hour: number, minute = 0) {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

function fields(changes: Value = {}): Value {
  return { hour: 7, minute: 0, days: [], label: "", sound: "sunrise", soundName: "", snoozeMinutes: 9, timeZone: ZONE, ...changes };
}

function newAlarm(changes: Value = {}, now: Date = FRIDAY_NIGHT): Value {
  return Logic.alarmValue(fields(changes), now, null);
}

function entry(id: string, value: Value): Entry {
  return { key: "reminder:" + id, value };
}

function followup(alarmId: string, alarm: Value, after: number): Entry {
  const value = Logic.mirroredFollowup(alarm, { $type: "alarm.item", title: "Solve to Stop", role: "followup", of: alarmId, after });
  return { key: `reminder:${alarmId}~wake${after}`, value };
}

function keysOf(ops: Op[]) {
  return ops.map(function opKey(op) {
    return op.op + " " + op.key;
  });
}

describe("alarm: when it rings", () => {
  it("a one-time alarm rings tomorrow when its time has passed today, today when it is still ahead", () => {
    const tonight = newAlarm({ hour: 7, minute: 0 });
    expect(new Date(tonight.at).getTime()).toBe(local(2026, 11, 28, 7).getTime());
    expect(tonight.repeat).toBeUndefined();
    const sixAm = local(2026, 11, 28, 6);
    const morning = newAlarm({ hour: 7, minute: 0 }, sixAm);
    expect(Logic.nextRing(morning, sixAm).getTime()).toBe(local(2026, 11, 28, 7).getTime());
  });

  it("weekdays skips the weekend; every day rings the next morning", () => {
    const weekdays = newAlarm({ days: [1, 2, 3, 4, 5] });
    expect(weekdays.repeat).toEqual({ every: "week", weekdays: [1, 2, 3, 4, 5] });
    expect(Logic.nextRing(weekdays, FRIDAY_NIGHT).getTime()).toBe(local(2026, 11, 30, 7).getTime());
    const daily = newAlarm({ days: [0, 1, 2, 3, 4, 5, 6] });
    expect(daily.repeat).toEqual({ every: "day" });
    expect(Logic.nextRing(daily, FRIDAY_NIGHT).getTime()).toBe(local(2026, 11, 28, 7).getTime());
    const weekends = newAlarm({ days: [6, 0] });
    expect(weekends.repeat).toEqual({ every: "week", weekdays: [0, 6] });
  });

  it("keeps the wall clock across a daylight-saving change, not +24 h", () => {
    const saturday = local(2026, 10, 31, 8);
    const daily = newAlarm({ days: [0, 1, 2, 3, 4, 5, 6] }, saturday);
    const sundayRing = Logic.nextRing(daily, local(2026, 11, 1, 0, 30));
    expect(sundayRing.getHours()).toBe(7);
    expect(sundayRing.getDate()).toBe(1);
    // Clocks went back at 2:00: 7:00 PST is 25 hours after 7:00 PDT the day before
    expect(sundayRing.getTime() - local(2026, 10, 31, 7).getTime()).toBe(25 * 3600 * 1000);
  });

  it("a pending snooze rings first; Done on the countdown card (doneThrough) moves a repeat on", () => {
    const daily = newAlarm({ days: [0, 1, 2, 3, 4, 5, 6] });
    const snoozed = { ...daily, snoozedUntil: "2026-11-28T07:09:00.000Z" };
    expect(Logic.nextRing(snoozed, FRIDAY_NIGHT).toISOString()).toBe("2026-11-28T07:09:00.000Z");
    const doneToday = { ...daily, doneThrough: local(2026, 11, 28, 7).toISOString() };
    expect(Logic.nextRing(doneToday, FRIDAY_NIGHT).getTime()).toBe(local(2026, 11, 29, 7).getTime());
    expect(Logic.nextRing({ ...daily, done: true }, FRIDAY_NIGHT)).toBeNull();
  });
});

describe("alarm: Rings in …", () => {
  it("says the time left, so an AM/PM mistake shows before Save", () => {
    const sevenAm = Logic.nextRing(newAlarm({ hour: 7 }), FRIDAY_NIGHT);
    expect(Logic.ringsInText(sevenAm, FRIDAY_NIGHT, false)).toBe("Rings in 8 h");
    const sevenPm = Logic.nextRing(newAlarm({ hour: 19 }), FRIDAY_NIGHT);
    expect(Logic.ringsInText(sevenPm, FRIDAY_NIGHT, false)).toBe("Rings in 20 h");
    expect(Logic.ringsInText(local(2026, 11, 27, 23, 42), FRIDAY_NIGHT, false)).toBe("Rings in 42 min");
    expect(Logic.ringsInText(local(2026, 11, 28, 9, 22), FRIDAY_NIGHT, false)).toBe("Rings in 10 h 22 min");
  });

  it("past a day says the day and time, in the person's clock", () => {
    const monday = local(2026, 11, 30, 7);
    expect(Logic.ringsInText(monday, FRIDAY_NIGHT, false)).toBe("Rings Mon 7:00 AM");
    expect(Logic.ringsInText(monday, FRIDAY_NIGHT, true)).toBe("Rings Mon 07:00");
    expect(Logic.uses24Hour("24")).toBe(true);
    expect(Logic.uses24Hour("12")).toBe(false);
  });

  it("reads typed and spoken times", () => {
    expect(Logic.parseTime("06:30")).toEqual({ hour: 6, minute: 30 });
    expect(Logic.parseTime("19:30")).toEqual({ hour: 19, minute: 30 });
    expect(Logic.parseTime("7:15 pm")).toEqual({ hour: 19, minute: 15 });
    expect(Logic.parseTime("12 am")).toEqual({ hour: 0, minute: 0 });
    expect(Logic.parseTime("25:00")).toBeNull();
    expect(Logic.parseTime("13 pm")).toBeNull();
    expect(Logic.parseTime("soon")).toBeNull();
  });
});

describe("alarm: Skip (D5)", () => {
  it("moves at past the skipped day and keeps baseAt; Undo puts it back", () => {
    const daily = newAlarm({ days: [0, 1, 2, 3, 4, 5, 6] });
    const skipped = Logic.skippedValue(daily, FRIDAY_NIGHT);
    expect(skipped.skip).toBe("2026-11-28");
    expect(skipped.baseAt).toBe(daily.at);
    expect(new Date(skipped.at).getTime()).toBe(local(2026, 11, 29, 7).getTime());
    expect(Logic.nextRing(skipped, FRIDAY_NIGHT).getTime()).toBe(local(2026, 11, 29, 7).getTime());
    expect(Logic.skippedText(skipped)).toBe("Skipped Sat");
    const undone = Logic.unskippedValue(skipped);
    expect(undone.at).toBe(daily.at);
    expect(undone.skip).toBeUndefined();
    expect(undone.baseAt).toBeUndefined();
    expect(Logic.nextRing(undone, FRIDAY_NIGHT).getTime()).toBe(local(2026, 11, 28, 7).getTime());
  });

  it("skips weekdays over the weekend, and only repeating alarms that are on and not already skipped", () => {
    const weekdays = newAlarm({ days: [1, 2, 3, 4, 5] });
    const skipped = Logic.skippedValue(weekdays, FRIDAY_NIGHT);
    expect(skipped.skip).toBe("2026-11-30");
    expect(new Date(skipped.at).getTime()).toBe(local(2026, 12, 1, 7).getTime());
    expect(Logic.skippedValue(newAlarm(), FRIDAY_NIGHT)).toBeNull();
    expect(Logic.skippedValue({ ...weekdays, done: true }, FRIDAY_NIGHT)).toBeNull();
    expect(Logic.skippedValue(skipped, FRIDAY_NIGHT)).toBeNull();
    expect(Logic.unskippedValue(weekdays)).toBeNull();
  });

  it("clears the skip on open once its day is over", () => {
    const skipped = Logic.skippedValue(newAlarm({ days: [0, 1, 2, 3, 4, 5, 6] }), FRIDAY_NIGHT);
    const records = [entry("daily", skipped)];
    expect(Logic.tidyOps(records, local(2026, 11, 28, 12))).toEqual([]);
    const ops = Logic.tidyOps(records, local(2026, 11, 29, 6));
    expect(keysOf(ops)).toEqual(["set reminder:daily"]);
    expect(ops[0].value.skip).toBeUndefined();
    expect(ops[0].value.baseAt).toBeUndefined();
    expect(ops[0].value.at).toBe(skipped.at);
  });
});

describe("alarm: one-time alarms delete themselves after they ring (D2)", () => {
  it("deletes a one-time alarm once its time has passed, on or off", () => {
    const once = newAlarm({ hour: 7 });
    const afterRing = local(2026, 11, 28, 7, 5);
    const records = [entry("once", once), entry("off", { ...once, done: true }), entry("daily", newAlarm({ days: [0, 1, 2, 3, 4, 5, 6] }))];
    expect(Logic.tidyOps(records, FRIDAY_NIGHT)).toEqual([]);
    expect(keysOf(Logic.tidyOps(records, afterRing))).toEqual(["delete reminder:once", "delete reminder:off"]);
  });

  it("keeps it while a snooze is still to ring, and deletes it after", () => {
    const snoozed = { ...newAlarm({ hour: 7 }), snoozedUntil: local(2026, 11, 28, 7, 9).toISOString() };
    const records = [entry("once", snoozed)];
    expect(Logic.tidyOps(records, local(2026, 11, 28, 7, 5))).toEqual([]);
    expect(keysOf(Logic.tidyOps(records, local(2026, 11, 28, 7, 10)))).toEqual(["delete reminder:once"]);
  });
});

describe("alarm: on, off and saving", () => {
  it("off writes done; on removes it and gives a one-time alarm its next time", () => {
    const once = newAlarm({ hour: 7 });
    const off = Logic.switchedValue(once, false, FRIDAY_NIGHT);
    expect(off.done).toBe(true);
    const later = local(2026, 11, 28, 8);
    const on = Logic.switchedValue({ ...off, snoozedUntil: "2026-11-28T15:09:00.000Z" }, true, later);
    expect(on.done).toBeUndefined();
    expect(on.snoozedUntil).toBeUndefined();
    expect(new Date(on.at).getTime()).toBe(local(2026, 11, 29, 7).getTime());
    const daily = newAlarm({ days: [0, 1, 2, 3, 4, 5, 6] });
    expect(Logic.switchedValue({ ...daily, done: true }, true, later).at).toBe(daily.at);
  });

  it("writes an alarm the shell rings: reminderType alarm, role, time zone, sound sunrise, snooze 9", () => {
    const alarm = newAlarm();
    expect(alarm).toMatchObject({ $type: "alarm.item", title: "Alarm", reminderType: "alarm", role: "alarm", timeZone: ZONE, sound: "sunrise", snoozeMinutes: 9 });
    const quiet = newAlarm({ snoozeMinutes: 0, sound: "file:abc123", soundName: "Rooster.m4a" });
    expect(quiet.snoozeMinutes).toBe(0);
    expect(quiet.sound).toBe("file:abc123");
    expect(quiet.soundName).toBe("Rooster");
    expect(newAlarm({ sound: "radar" }).sound).toBe("sunrise");
  });

  it("an edit keeps the shell's fields; a pending snooze only while the time stays", () => {
    const stored = { ...newAlarm({ days: [1, 2, 3, 4, 5] }), lastDoneAt: "2026-11-27T15:01:00.000Z", doneThrough: "2026-11-27T15:00:00.000Z", snoozedUntil: "2026-11-28T15:09:00.000Z", done: true };
    const relabelled = Logic.alarmValue(fields({ days: [1, 2, 3, 4, 5], label: "Work" }), FRIDAY_NIGHT, stored);
    expect(relabelled.title).toBe("Work");
    expect(relabelled.lastDoneAt).toBe(stored.lastDoneAt);
    expect(relabelled.doneThrough).toBe(stored.doneThrough);
    expect(relabelled.snoozedUntil).toBe(stored.snoozedUntil);
    expect(relabelled.done).toBeUndefined();
    expect(relabelled.createdAt).toBe(stored.createdAt);
    const moved = Logic.alarmValue(fields({ hour: 6, days: [1, 2, 3, 4, 5] }), FRIDAY_NIGHT, stored);
    expect(moved.snoozedUntil).toBeUndefined();
    const fieldsBack = Logic.fieldsOf(relabelled, ZONE);
    expect(fieldsBack).toMatchObject({ hour: 7, minute: 0, days: [1, 2, 3, 4, 5], label: "Work", sound: "sunrise", snoozeMinutes: 9 });
  });

  it("an alarm without snoozeMinutes snoozes 9 minutes", () => {
    const old = { ...newAlarm() };
    delete old.snoozeMinutes;
    expect(Logic.snoozeOf(old)).toBe(9);
    expect(Logic.snoozeOf({ ...old, snoozeMinutes: 0 })).toBe(0);
  });
});

describe("alarm: follow-up alarms (wake puzzle, D9) are never alarms of their own", () => {
  const work = newAlarm({ days: [1, 2, 3, 4, 5], label: "Work" });
  const records = [entry("work", work), followup("work", work, 1), followup("work", work, 2), entry("gym", newAlarm({ hour: 6, label: "Gym" }))];

  it("the list and the next alarm show only real alarms", () => {
    const rows = Logic.sortedAlarms(records, FRIDAY_NIGHT);
    const keys = rows.map(function rowKey(row: Entry) {
      return row.key;
    });
    expect(keys).toEqual(["reminder:gym", "reminder:work"]);
    expect(Logic.alarmEntries(records).length).toBe(2);
    expect(Logic.findAlarm(records, "Solve to Stop").problem).toBe("none");
  });

  it("a follow-up rings its minutes after the alarm, with no Snooze", () => {
    const second = records[2].value;
    expect(new Date(second.at).getTime() - new Date(work.at).getTime()).toBe(2 * 60000);
    expect(second.repeat).toEqual(work.repeat);
    expect(second.snoozeMinutes).toBe(0);
    expect(second.reminderType).toBe("alarm");
  });

  it("skip, off, edit and delete reach the alarm's follow-ups", () => {
    const skipped = Logic.skippedValue(work, FRIDAY_NIGHT);
    const skipOps = Logic.alarmOps(records, "reminder:work", skipped);
    expect(keysOf(skipOps)).toEqual(["set reminder:work", "set reminder:work~wake1", "set reminder:work~wake2"]);
    expect(skipOps[1].value.skip).toBe(skipped.skip);
    expect(new Date(skipOps[1].value.at).getTime() - new Date(skipped.at).getTime()).toBe(60000);
    const offOps = Logic.alarmOps(records, "reminder:work", Logic.switchedValue(work, false, FRIDAY_NIGHT));
    expect(offOps[2].value.done).toBe(true);
    const moved = Logic.alarmValue(fields({ hour: 6, minute: 30, days: [1, 2, 3, 4, 5] }), FRIDAY_NIGHT, work);
    const editOps = Logic.alarmOps(records, "reminder:work", moved);
    expect(new Date(editOps[1].value.at).getMinutes()).toBe(31);
    // Delete hides (founder, 2026-11-28 (e); 2026-11-29 answer (2)): every hidden: copy is written, then the records go
    const hiddenAt = FRIDAY_NIGHT.toISOString();
    const deleteOps = Logic.alarmOps(records, "reminder:work", null, hiddenAt);
    expect(keysOf(deleteOps)).toEqual([
      "set hidden:reminder-work", "set hidden:reminder-work~wake1", "set hidden:reminder-work~wake2",
      "delete reminder:work", "delete reminder:work~wake1", "delete reminder:work~wake2",
    ]);
    expect(deleteOps[0].value).toEqual({ $type: "alarm.hidden", hiddenAt, key: "reminder:work", value: work });
    expect(deleteOps[2].value).toEqual({ $type: "alarm.hidden", hiddenAt, key: "reminder:work~wake2", value: records[2].value });
    expect(keysOf(Logic.alarmOps(records, "reminder:gym", null, hiddenAt))).toEqual(["set hidden:reminder-gym", "delete reminder:gym"]);
  });

  it("a follow-up whose alarm is gone is deleted on open", () => {
    const orphaned = records.slice(1);
    expect(keysOf(Logic.tidyOps(orphaned, FRIDAY_NIGHT))).toEqual(["delete reminder:work~wake1", "delete reminder:work~wake2"]);
    expect(Logic.tidyOps(records, FRIDAY_NIGHT)).toEqual([]);
  });
});

describe("alarm: labels, repeats and words", () => {
  it("cleans a label: no control characters, at most 60, Alarm when empty", () => {
    expect(Logic.cleanLabel("  Gym\u0007 \n")).toBe("Gym");
    expect(Logic.cleanLabel("x".repeat(80)).length).toBe(60);
    expect(newAlarm({ label: "   " }).title).toBe("Alarm");
    expect(Logic.escapeHtml('<b>"Tom" & \'Jo\'</b>')).toBe("&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jo&#39;&lt;/b&gt;");
    expect(Logic.cleanSoundName("My Song.mp3")).toBe("My Song");
  });

  it("names repeats the way Clock does", () => {
    expect(Logic.daysText([])).toBe("Never");
    expect(Logic.daysText([0, 1, 2, 3, 4, 5, 6])).toBe("Every Day");
    expect(Logic.daysText([5, 1, 2, 3, 4])).toBe("Weekdays");
    expect(Logic.daysText([6, 0])).toBe("Weekends");
    expect(Logic.daysText([1, 3, 5])).toBe("Mon, Wed, Fri");
    expect(Logic.repeatText(newAlarm(), FRIDAY_NIGHT)).toBe("Tomorrow");
    expect(Logic.daysFromChoice("weekends")).toEqual({ days: [0, 6] });
    expect(Logic.daysFromChoice([1, 9]).problem).toBeDefined();
    expect(Logic.daysFromChoice("fortnightly").problem).toBeDefined();
  });
});

describe("alarm: the page's own rules", () => {
  it("is one inline script with the shell's store helper and settings engine pasted unchanged", () => {
    expect(html.match(/<script>/g)?.length).toBe(1);
    expect(findForbiddenPrimitives(html)).toEqual([]);
    expect(html).toContain(storeHelper.trim());
    // The page carries the same engine as tools.js; that it is the sdk's is pinned in the platform
    // test settings-engine-every-sidekick (G7, founder 2026-11-29), so this test can travel into a copy.
    expect(findEngineBlock(html)!.engineText).toBe(findEngineBlock(toolsText)!.engineText);
    expect(findEngineBlock(html)?.catalogue).toEqual(manifest.settings);
  });

  it("keeps nothing in browser storage", () => {
    expect(html).not.toMatch(/localStorage|sessionStorage|indexedDB/);
  });
});
