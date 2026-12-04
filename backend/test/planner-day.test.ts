// Daily Planner: when the day changes (docs/primitives/daily-planner/checklist.md items 5, 6, 18,
// 19, 22, 23, 24; founder, 2026-12-03, "build this daily planner sidekick"). Unfinished tasks roll
// over to today, tomorrow or the Inbox without losing any; shift-the-rest moves every later open
// task by the same minutes (so their notifications move with `at`); overlapping tasks are both
// kept and both shown; a carried-over task records the day it was actually done.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";
import { loadToolsScript } from "../scripts/bundle-tools.mjs";

const SIDEKICK_ID = "planner";
const folder = new URL(`../../sidekicks/${SIDEKICK_ID}/`, import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const loaded = loadToolsScript(readFileSync(new URL("tools.js", folder), "utf8"));
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const logic = tools.logic;
const allTypes = { ...manifest.types, ...MidasShellTypes };

const LA = "America/Los_Angeles";
// Thursday Dec 3, 2026, 09:00 in Los Angeles (Pacific Standard Time, UTC-8)
const NINE_AM = "2026-12-03T17:00:00.000Z";
// The same day, 10:20
const TEN_TWENTY = "2026-12-03T18:20:00.000Z";
const MINUTE_MS = 60000;

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Answer = { ops?: Op[]; refused?: string; result: { text: string } };
type Span = { key: string; start: number; end: number };

function writeProblem(key: string, value: unknown): string | null {
  const stamped = MidasRecordSchema.stampType(allTypes, key, value);
  return MidasRecordSchema.checkRecord(allTypes, key, stamped);
}

// A task at a Los Angeles wall-clock time on a December 2026 day (UTC-8 all month)
function laInstant(day: string, clock: string): string {
  return new Date(Date.parse(`${day}T${clock}:00-08:00`)).toISOString();
}

function task(title: string, fields: Value = {}): Value {
  return { $type: "planner.item", title, colour: "#4F8EDB", icon: "⭐", duration: 30, done: false, createdAt: "2026-11-30T18:00:00.000Z", updatedAt: "2026-11-30T18:00:00.000Z", ...fields };
}

function timed(title: string, day: string, clock: string, duration: number, fields: Value = {}): Value {
  return task(title, { at: laInstant(day, clock), timeZone: LA, duration, ...fields });
}

function call(verb: string, input: Value, records: Records, now: string): Answer {
  return tools.handlers[verb](input, records, now) as Answer;
}

function checkedOps(answer: Answer): Op[] {
  expect(answer.refused, answer.result.text).toBeUndefined();
  const ops = answer.ops ?? [];
  for (const change of ops) {
    expect(change.op, change.key).toBe("set");
    expect(writeProblem(change.key, change.value), change.key).toBeNull();
  }
  return ops;
}

function after(records: Records, verb: string, input: Value, now: string): Records {
  return logic.recordsAfter(records, checkedOps(call(verb, input, records, now)));
}

function valueOf(records: Records, key: string): Value {
  const found = records.find(function hasKey(record) {
    return record.key === key;
  });
  expect(found, key).toBeDefined();
  return (found as { value: Value }).value;
}

// Minutes since midnight of a task's start, on its Los Angeles day
function laSpan(records: Records, key: string): { day: string; start: number; end: number } {
  const value = valueOf(records, key);
  const atMs = Date.parse(String(value.at));
  const wall = new Date(atMs - 8 * 60 * MINUTE_MS).toISOString();
  const start = Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16));
  return { day: wall.slice(0, 10), start, end: start + Number(value.duration) };
}

function overlapping(spans: Span[]): string[] {
  const clashes: string[] = [];
  for (const first of spans) {
    for (const second of spans) {
      if (first.key < second.key && first.start < second.end && second.start < first.end) {
        clashes.push(`${first.key} and ${second.key}`);
      }
    }
  }
  return clashes;
}

// Two days of history at 09:00 on Dec 3: two unfinished from earlier days, one done, one ended
// earlier today and not done, one still to come today, one in the Inbox, one all day yesterday
function rollOverRecords(): Records {
  return [
    { key: "reminder:bnk01", value: timed("Call Bank", "2026-12-01", "10:00", 15) },
    { key: "reminder:nts02", value: timed("Write Notes", "2026-12-02", "14:00", 30, { replanCount: 2 }) },
    { key: "reminder:red03", value: timed("Read", "2026-12-02", "20:00", 30, { done: true, completedAt: "2026-12-03T04:30:00.000Z", doneDay: "2026-12-02" }) },
    { key: "reminder:brk04", value: timed("Breakfast", "2026-12-03", "07:00", 30) },
    { key: "reminder:rev05", value: timed("Design Review", "2026-12-03", "10:00", 60) },
    { key: "reminder:stm06", value: task("Buy Stamps", { duration: 15 }) },
    { key: "reminder:rnt07", value: task("Pay Rent", { at: laInstant("2026-12-02", "08:00"), allDay: true, timeZone: LA, duration: 0 }) },
  ];
}

const UNFINISHED_TIMED = ["reminder:bnk01", "reminder:nts02", "reminder:brk04"];

describe("roll-over: unfinished tasks move on, none are lost (checklist 22, 23, 24)", () => {
  it("to today: every unfinished one whose time has passed lands after now, in free time, counted as replanned", () => {
    const before = rollOverRecords();
    const next = after(before, "replan", { to: "today" }, NINE_AM);
    const spans: Span[] = [];
    for (const key of UNFINISHED_TIMED) {
      const span = laSpan(next, key);
      expect(span.day, key).toBe("2026-12-03");
      expect(span.start, key).toBeGreaterThanOrEqual(9 * 60);
      expect(valueOf(next, key).duration, key).toBe(valueOf(before, key).duration);
      spans.push({ key, start: span.start, end: span.end });
    }
    spans.push({ key: "reminder:rev05", ...laSpan(next, "reminder:rev05") });
    expect(overlapping(spans)).toEqual([]);
    expect(valueOf(next, "reminder:bnk01").replanCount).toBe(1);
    expect(valueOf(next, "reminder:nts02").replanCount).toBe(3);
    // The all-day one stays all day, on today
    expect(valueOf(next, "reminder:rnt07").allDay).toBe(true);
    expect(laSpan(next, "reminder:rnt07").day).toBe("2026-12-03");
  });

  it("leaves done, Inbox and still-to-come tasks exactly as they were", () => {
    const before = rollOverRecords();
    const next = after(before, "replan", { to: "today" }, NINE_AM);
    for (const key of ["reminder:red03", "reminder:rev05", "reminder:stm06"]) {
      expect(valueOf(next, key), key).toEqual(valueOf(before, key));
    }
  });

  it("to tomorrow: on tomorrow, from the wake-up time", () => {
    const next = after(rollOverRecords(), "replan", { to: "tomorrow" }, NINE_AM);
    for (const key of UNFINISHED_TIMED) {
      const span = laSpan(next, key);
      expect(span.day, key).toBe("2026-12-04");
      expect(span.start, key).toBeGreaterThanOrEqual(7 * 60);
    }
  });

  it("to the Inbox: no at, so they notify nobody until planned again", () => {
    const next = after(rollOverRecords(), "replan", { to: "inbox" }, NINE_AM);
    for (const key of UNFINISHED_TIMED) {
      expect("at" in valueOf(next, key), key).toBe(false);
      expect("alerts" in valueOf(next, key), key).toBe(false);
    }
  });

  it("never deletes the backlog: 40 overdue tasks are all still there after a roll-over", () => {
    const backlog: Records = [];
    for (let index = 0; index < 40; index += 1) {
      const day = index % 2 === 0 ? "2026-11-30" : "2026-12-01";
      backlog.push({ key: `reminder:old${String(index).padStart(2, "0")}`, value: timed(`Old ${index}`, day, "09:00", 15) });
    }
    const ops = checkedOps(call("replan", { to: "today" }, backlog, NINE_AM));
    const next = logic.recordsAfter(backlog, ops);
    const tasksAfter = next.filter(function isTask(record: { key: string }) {
      return record.key.startsWith("reminder:");
    });
    expect(tasksAfter).toHaveLength(40);
    for (const record of tasksAfter) {
      expect(laSpan(next, record.key).day, record.key).toBe("2026-12-03");
    }
  });

  it("a carried-over task, once done, records the day it was done, not the day it was planned", () => {
    const records: Records = [{ key: "reminder:bnk01", value: timed("Call Bank", "2026-12-01", "10:00", 15) }];
    const done = valueOf(after(records, "complete", { title: "Call Bank" }, NINE_AM), "reminder:bnk01");
    expect(done.doneDay).toBe("2026-12-03");
  });

  it("with nothing overdue, changes nothing", () => {
    const records: Records = [{ key: "reminder:rev05", value: timed("Design Review", "2026-12-03", "10:00", 60) }];
    const answer = call("replan", { to: "today" }, records, NINE_AM);
    expect(answer.refused).toBeDefined();
    expect(answer.ops).toBeUndefined();
  });
});

// 10:00, 11:00 and 12:00 today, the first running over at 10:20; a done one at 13:00, an all-day
// one, an Inbox one and one tomorrow
function shiftRecords(): Records {
  return [
    { key: "reminder:a1", value: timed("Gym", "2026-12-03", "10:00", 60) },
    { key: "reminder:b2", value: timed("Write Report", "2026-12-03", "11:00", 60, { alerts: [{ id: "s5", kind: "before", minutes: 5 }] }) },
    { key: "reminder:c3", value: timed("Lunch", "2026-12-03", "12:00", 45, { snoozedUntil: "2026-12-03T20:10:00.000Z" }) },
    { key: "reminder:d4", value: timed("Call Mum", "2026-12-03", "13:00", 15, { done: true, completedAt: "2026-12-03T17:30:00.000Z" }) },
    { key: "reminder:e5", value: task("Pay Rent", { at: laInstant("2026-12-03", "08:00"), allDay: true, timeZone: LA, duration: 0 }) },
    { key: "reminder:f6", value: task("Buy Stamps", { duration: 15 }) },
    { key: "reminder:g7", value: timed("Tomorrow's Run", "2026-12-04", "11:00", 30) },
  ];
}

describe("shift the rest (checklist 18, 19)", () => {
  it("from now: every open timed task still to start today moves by the minutes; the running one, done, all-day, Inbox and other days stay", () => {
    const before = shiftRecords();
    const next = after(before, "shift", { title: null, minutes: 20, day: null }, TEN_TWENTY);
    expect(laSpan(next, "reminder:b2").start).toBe(11 * 60 + 20);
    expect(laSpan(next, "reminder:c3").start).toBe(12 * 60 + 20);
    for (const key of ["reminder:a1", "reminder:d4", "reminder:e5", "reminder:f6", "reminder:g7"]) {
      expect(valueOf(next, key), key).toEqual(valueOf(before, key));
    }
  });

  it("keeps each moved task's length and alerts, and drops a snooze meant for the old time", () => {
    const next = after(shiftRecords(), "shift", { title: null, minutes: 20, day: null }, TEN_TWENTY);
    expect(valueOf(next, "reminder:b2").duration).toBe(60);
    expect(valueOf(next, "reminder:b2").alerts).toEqual([{ id: "s5", kind: "before", minutes: 5 }]);
    expect("snoozedUntil" in valueOf(next, "reminder:c3")).toBe(false);
  });

  it("from a named task: that task and every later open one move, earlier ones stay", () => {
    const before = shiftRecords();
    const next = after(before, "shift", { title: "Write Report", minutes: 30, day: null }, NINE_AM);
    expect(laSpan(next, "reminder:b2").start).toBe(11 * 60 + 30);
    expect(laSpan(next, "reminder:c3").start).toBe(12 * 60 + 30);
    expect(valueOf(next, "reminder:a1")).toEqual(valueOf(before, "reminder:a1"));
  });

  it("earlier works too", () => {
    const next = after(shiftRecords(), "shift", { title: "Write Report", minutes: -15, day: null }, NINE_AM);
    expect(laSpan(next, "reminder:b2").start).toBe(10 * 60 + 45);
  });

  it("refuses zero minutes, and a task with no time", () => {
    expect(call("shift", { title: null, minutes: 0, day: null }, shiftRecords(), TEN_TWENTY).refused).toBeDefined();
    expect(call("shift", { title: "Buy Stamps", minutes: 15, day: null }, shiftRecords(), TEN_TWENTY).refused).toBeDefined();
  });
});

describe("overlaps (checklist 5, 6)", () => {
  it("two tasks at overlapping times are both kept and both on the day's timeline, each with its own times", () => {
    const records: Records = [{ key: "reminder:a1", value: timed("Gym", "2026-12-03", "09:00", 60) }];
    const answer = call("add", { title: "Standup", day: "today", start: "09:30", duration: 60, allDay: null, inbox: null }, records, "2026-12-03T15:00:00.000Z");
    const next = logic.recordsAfter(records, checkedOps(answer));
    const shown = logic.view(next, "2026-12-03T15:00:00.000Z");
    const taskEntries = shown.items.filter(function isTask(item: { kind: string }) {
      return item.kind === "task";
    });
    const spans = taskEntries.map(function spanOf(item: { row: { title: string; start: number; end: number } }) {
      return `${item.row.title} ${item.row.start}-${item.row.end}`;
    });
    expect(spans).toEqual(["Gym 540-600", "Standup 570-630"]);
  });
});
