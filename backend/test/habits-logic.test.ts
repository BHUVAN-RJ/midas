// Habits: a few habits at a time, days done that never reset, a soft run with 2 missed days a week,
// a day that runs to 4 AM, pause, log yesterday, one quiet-when-done reminder, and habits shared
// with friends read only (founder, 2026-12-18/19; docs/primitives/habits/). Runs the tools the
// way jess does and the page does (same plans). Times are built from local date parts, so the
// checks hold in any time zone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";
import { loadToolsScript } from "../scripts/bundle-tools.mjs";

const SIDEKICK_ID = "habits";
const folder = new URL(`../../sidekicks/${SIDEKICK_ID}/`, import.meta.url);
const loaded = loadToolsScript(readFileSync(new URL("tools.js", folder), "utf8"));
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const logic = tools.logic;
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const html = readFileSync(new URL("index.html", folder), "utf8");
const allTypes = { ...manifest.types, ...MidasShellTypes };

type Value = Record<string, any>;
type Records = Array<{ key: string; value: Value }>;
type Row = { title: string; note: string; stats: { total: number; run: number; week: number; doneToday: boolean } };

function local(year: number, month: number, day: number, hour: number, minute = 0): string {
  return new Date(year, month - 1, day, hour, minute).toISOString();
}

// Saturday 2026-12-19, 10:00 local
const SAT = local(2026, 12, 19, 10);

function same(actual: unknown, expected: unknown): void {
  expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
}

// The records after one tool call; the call must not be refused and every write must fit its type
function run(records: Records, verb: string, input: Value, now: string = SAT): Records {
  const answer = tools.handlers[verb](input, records, now);
  expect(answer.refused, `${verb}: ${answer.result.text}`).toBeUndefined();
  for (const change of answer.ops) {
    if (change.op === "set") {
      const stamped = MidasRecordSchema.stampType(allTypes, change.key, change.value);
      expect(MidasRecordSchema.checkRecord(allTypes, change.key, stamped), `${verb} ${change.key}`).toBeNull();
    }
  }
  return logic.recordsAfter(records, answer.ops);
}

function rowOf(records: Records, name: string, now: string = SAT): Row {
  const shown = logic.view(records, now);
  const all = [...shown.rows, ...shown.later, ...shown.paused] as Row[];
  const found = all.find(function isNamed(row) {
    return row.title === name;
  });
  if (!found) {
    throw new Error(`no row ${name}`);
  }
  return found;
}

function statsOf(records: Records, name: string, now: string = SAT) {
  return rowOf(records, name, now).stats;
}

function value(records: Records, key: string): Value | null {
  const found = records.find(function hasKey(record) {
    return record.key === key;
  });
  return found ? found.value : null;
}

function startedOn(name: string, every: string, startNow: string, extra: { weekdays?: number[]; times?: number } = {}): Records {
  return run([], "add", { name, cue: null, every, weekdays: extra.weekdays ?? null, times: extra.times ?? null }, startNow);
}

function checkInAll(records: Records, name: string, days: string[]): Records {
  let after = records;
  for (const day of days) {
    after = run(after, "check_in", { name, day });
  }
  return after;
}

function keysStarting(records: Records, prefix: string): Records {
  return records.filter(function startsWith(record) {
    return record.key.startsWith(prefix);
  });
}

describe("Habits: adding and checking in", () => {
  it("adds a habit with a cue, due today, and the first habit turns on the 8 PM reminder once", () => {
    let records = run([], "add", { name: "read 10 pages", cue: "After dinner", every: null, weekdays: null, times: null });
    expect(rowOf(records, "Read 10 pages").note).toMatch(/After dinner/);
    expect(logic.view(records, SAT).rows.length).toBe(1);
    const reminder = value(records, "reminder:daily") as Value;
    expect(reminder.time).toBe("20:00");
    same(reminder.listen, { key: "day:{today}", field: "count", goal: 1, dayGoalField: "of" });
    records = run(records, "set_reminder", { time: "off" });
    expect(value(records, "reminder:daily")).toBeNull();
    records = run(records, "add", { name: "Stretch", cue: null, every: "day", weekdays: null, times: null });
    expect(value(records, "reminder:daily"), "a later habit never turns a stopped reminder back on").toBeNull();
  });

  it("refuses a second habit with the same name and a check-in ahead of today", () => {
    const records = startedOn("Read", "day", SAT);
    expect(tools.handlers.add({ name: "read", cue: null, every: null, weekdays: null, times: null }, records, SAT).refused).toBe("already");
    expect(tools.handlers.check_in({ name: "Read", day: "2026-12-25" }, records, SAT).refused).toBe("future");
  });

  it("a double check-in counts one day; uncheck takes it back; count and of follow for the reminder", () => {
    let records = startedOn("Read", "day", SAT);
    records = run(records, "add", { name: "Gym", cue: null, every: "day", weekdays: null, times: null });
    records = run(records, "check_in", { name: "Read", day: null });
    records = run(records, "check_in", { name: "Read", day: null });
    const dayKey = "day:" + logic.todayOf(records, SAT);
    same([value(records, dayKey)?.count, value(records, dayKey)?.of], [1, 2]);
    expect(statsOf(records, "Read").total).toBe(1);
    records = run(records, "check_in", { name: "Gym", day: "today" });
    same([value(records, dayKey)?.count, value(records, dayKey)?.of], [2, 2]);
    records = run(records, "uncheck", { name: "Read", day: null });
    expect(statsOf(records, "Read").total).toBe(0);
    expect(value(records, dayKey)?.count).toBe(1);
  });

  it("a check-in at 1:30 AM belongs to the day before (day starts 4 AM); the midnight setting moves it", () => {
    const night = local(2026, 12, 20, 1, 30);
    let records = startedOn("Read", "day", local(2026, 12, 18, 10));
    records = run(records, "check_in", { name: "Read", day: null }, night);
    expect(value(records, "day:2026-12-19")).not.toBeNull();
    expect(value(records, "day:2026-12-20")).toBeNull();
    let midnight = run(startedOn("Read", "day", local(2026, 12, 18, 10)), "set_setting", { key: "day.starts", value: "midnight" }, night);
    midnight = run(midnight, "check_in", { name: "Read", day: null }, night);
    expect(value(midnight, "day:2026-12-20")).not.toBeNull();
  });

  it("logs yesterday and any earlier day; a day before the start moves the start back", () => {
    let records = startedOn("Read", "day", SAT);
    records = run(records, "check_in", { name: "Read", day: "yesterday" });
    expect(value(records, "day:2026-12-18")).not.toBeNull();
    records = run(records, "check_in", { name: "Read", day: "2026-12-10" });
    expect(keysStarting(records, "habit:")[0].value.startDay).toBe("2026-12-10");
    expect(statsOf(records, "Read").total).toBe(2);
  });
});

describe("Habits: progress", () => {
  it("days done never reset; up to 2 missed days a week keep the run, a third ends it", () => {
    // Every day from Monday 12-07; this week (Monday 12-14) misses Monday and Wednesday
    let records = startedOn("Read", "day", local(2026, 12, 7, 10));
    records = checkInAll(records, "Read", ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-15", "2026-12-17", "2026-12-18", "2026-12-19"]);
    expect(statsOf(records, "Read").run).toBe(11);
    expect(statsOf(records, "Read").total).toBe(11);
    const strict = run(records, "set_setting", { key: "streak.grace", value: "0" });
    expect(statsOf(strict, "Read").run).toBe(3);
    expect(statsOf(strict, "Read").total).toBe(11);
    // A third miss this week (Friday): the run stops at Monday, the third miss back from today
    const third = run(records, "uncheck", { name: "Read", day: "2026-12-18" });
    expect(statsOf(third, "Read").run).toBe(3);
    expect(statsOf(third, "Read").total).toBe(10);
  });

  it("today not yet done is not a miss", () => {
    let records = startedOn("Read", "day", local(2026, 12, 14, 10));
    records = checkInAll(records, "Read", ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
    const strict = run(records, "set_setting", { key: "streak.grace", value: "0" });
    expect(statsOf(strict, "Read").run).toBe(5);
    expect(statsOf(strict, "Read").doneToday).toBe(false);
  });

  it("chosen weekdays: due only on them, and other days are never misses", () => {
    let records = startedOn("Stretch", "weekdays", local(2026, 12, 14, 10), { weekdays: [1, 3, 5] });
    records = checkInAll(records, "Stretch", ["2026-12-14", "2026-12-16", "2026-12-18"]);
    const shown = logic.view(records, SAT);
    expect(shown.rows.length, "Saturday is not a Stretch day").toBe(0);
    expect(shown.later.length).toBe(1);
    const strict = run(records, "set_setting", { key: "streak.grace", value: "0" });
    expect(statsOf(strict, "Stretch").run).toBe(3);
    expect(logic.view(records, local(2026, 12, 21, 10)).rows.length).toBe(1);
  });

  it("N times a week: due until the count is met; a met week keeps the run, a short week ends it", () => {
    let records = startedOn("Gym", "week", local(2026, 11, 30, 10), { times: 2 });
    // Week of 11-30: 2 (met). Week of 12-07: 1 (short). Week of 12-14: 2 so far.
    records = checkInAll(records, "Gym", ["2026-12-01", "2026-12-03", "2026-12-09", "2026-12-15", "2026-12-17"]);
    expect(logic.view(records, SAT).rows.length, "count met: not due Saturday").toBe(0);
    expect(statsOf(records, "Gym").week).toBe(2);
    expect(statsOf(records, "Gym").run).toBe(2);
    const fixed = run(records, "check_in", { name: "Gym", day: "2026-12-11" });
    expect(statsOf(fixed, "Gym").run).toBe(6);
    const sunday = run(records, "set_setting", { key: "week.starts", value: "sunday" });
    expect(statsOf(sunday, "Gym").week).toBe(2);
    expect(logic.view(records, local(2026, 12, 21, 10)).rows.length, "a new week: due again").toBe(1);
  });

  it("pause: paused days are never misses and the run holds; resume brings it back to Today", () => {
    let records = startedOn("Read", "day", local(2026, 12, 7, 10));
    records = checkInAll(records, "Read", ["2026-12-07", "2026-12-08", "2026-12-09"]);
    records = run(records, "pause", { name: "Read", all: false, until: null }, local(2026, 12, 10, 10));
    const paused = logic.view(records, SAT);
    expect(paused.rows.length).toBe(0);
    expect(paused.paused.length).toBe(1);
    records = run(records, "resume", { name: null, all: true });
    const strict = run(records, "set_setting", { key: "streak.grace", value: "0" });
    expect(statsOf(strict, "Read").run).toBe(3);
    expect(logic.view(records, SAT).rows.length).toBe(1);
    same(keysStarting(records, "habit:")[0].value.pauses, [{ from: "2026-12-10", until: "2026-12-18" }]);
  });

  it("day arithmetic uses date parts (no day lost or doubled on a clock change)", () => {
    expect(logic.addDays("2026-03-07", 1)).toBe("2026-03-08");
    expect(logic.addDays("2026-03-08", 1)).toBe("2026-03-09");
    expect(logic.addDays("2026-11-01", 1)).toBe("2026-11-02");
    expect(logic.addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(logic.addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("Habits: changing, archiving, deleting", () => {
  it("edit changes the schedule and name without touching past days", () => {
    let records = startedOn("Gym", "day", local(2026, 12, 14, 10));
    records = run(records, "check_in", { name: "Gym", day: "2026-12-15" });
    const daysBefore = keysStarting(records, "day:");
    records = run(records, "edit", { name: "Gym", newName: "Lift", cue: "work", every: "week", weekdays: null, times: 3 });
    same(keysStarting(records, "day:"), daysBefore);
    expect(statsOf(records, "Lift").total).toBe(1);
    expect(rowOf(records, "Lift").note).toMatch(/After work/);
  });

  it("archive keeps the days; restore brings them back; delete hides and Undo restores", () => {
    let records = startedOn("Floss", "day", local(2026, 12, 14, 10));
    records = run(records, "check_in", { name: "Floss", day: "2026-12-15" });
    records = run(records, "archive", { name: "Floss" });
    expect(logic.view(records, SAT).rows.length).toBe(0);
    expect(logic.view(records, SAT).archived.length).toBe(1);
    records = run(records, "restore", { name: "Floss" });
    expect(statsOf(records, "Floss").total).toBe(1);
    const answer = tools.handlers.remove({ name: "Floss" }, records, SAT);
    const removed = logic.recordsAfter(records, answer.ops);
    const hidden = keysStarting(removed, "hidden:");
    expect(hidden.length).toBe(1);
    expect(hidden[0].value.value.name).toBe("Floss");
    expect(keysStarting(removed, "habit:").length).toBe(0);
    const undone = logic.recordsAfter(removed, logic.undoOps(records, answer.ops));
    expect(statsOf(undone, "Floss").total).toBe(1);
    expect(keysStarting(undone, "hidden:").length).toBe(0);
  });
});

describe("Habits: sharing with friends", () => {
  it("only shared habits reach the space, with their done days; unsharing removes the copy", () => {
    let records = startedOn("Read", "day", local(2026, 12, 14, 10));
    records = run(records, "add", { name: "Journal", cue: null, every: "day", weekdays: null, times: null });
    expect(tools.handlers.add_people({ names: ["Aman"], myName: null }, records, SAT).refused).toBe("no-name");
    records = run(records, "add_people", { names: ["Aman"], myName: "Bhuvan" });
    const share = value(records, "share:self") as Value;
    const space = "~" + share.spaceId + "/";
    expect(value(records, space + "space:info")?.owner).toBe(share.me);
    expect(keysStarting(records, space + "habit:").length, "nothing shared yet").toBe(0);
    records = run(records, "share", { name: "Read", shared: true });
    records = run(records, "check_in", { name: "Read", day: "2026-12-15" });
    records = run(records, "check_in", { name: "Journal", day: "2026-12-15" });
    const copies = keysStarting(records, space + "habit:");
    expect(copies.length).toBe(1);
    expect(copies[0].value.name).toBe("Read");
    same(copies[0].value.days, ["2026-12-15"]);
    expect(copies[0].value.by).toBe(share.me);
    const invite = tools.handlers.invite({ person: "Aman" }, records, SAT);
    expect(invite.ops[0].value.kind).toBe("invite");
    records = run(records, "share", { name: "Read", shared: false });
    expect(keysStarting(records, space + "habit:").length).toBe(0);
  });

  it("a friend's shared habits show read only, with their progress", () => {
    const records: Records = [
      { key: "~sp_friend000001/space:info", value: { name: "Aman's Habits", owner: "pa" } },
      { key: "~sp_friend000001/person:pa", value: { name: "Aman" } },
      { key: "~sp_friend000001/habit:run", value: { $type: "habits.habit", name: "Run", schedule: { every: "day" }, startDay: "2026-12-17", days: ["2026-12-17", "2026-12-18", "2026-12-19"], by: "pa" } }
    ];
    const friends = logic.view(records, SAT).friends;
    expect(friends.length).toBe(1);
    expect(friends[0].name).toBe("Aman");
    expect(friends[0].habits[0].doneToday).toBe(true);
    expect(friends[0].habits[0].note).toContain("3 days");
    expect(tools.handlers.check_in({ name: "Run", day: null }, records, SAT).refused).toBe("not-found");
  });
});

describe("Habits: widget and page", () => {
  it("the widget's glance counts today's due habits", () => {
    let records = startedOn("Read", "day", SAT);
    records = run(records, "add", { name: "Gym", cue: null, every: "day", weekdays: null, times: null });
    records = run(records, "check_in", { name: "Read", day: null });
    same([value(records, "glance:self")?.done, value(records, "glance:self")?.of], [1, 2]);
    records = run(records, "check_in", { name: "Gym", day: null });
    expect(value(records, "glance:self")?.line).toBe("All Done");
    expect(logic.glance([], SAT).line).toBe("No Habits");
  });

  it("habit names are written as text, never HTML", () => {
    expect(html).toContain("escapeHtml(row.title)");
    expect(html).toContain("escapeHtml(habit.name)");
  });
});
