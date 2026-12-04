// Daily Planner: its records (docs/primitives/daily-planner/records.md sections 2, 3 and 9; founder,
// 2026-12-03, "build this daily planner sidekick"). A task is a reminder: record of type
// planner.item, so the shell's notification engine books it from `at` and `alerts`. Every record a
// tool writes must pass manifest.json the way the shell's write gate checks it; adding with a time
// and length carries the right `at` and alerts, moving changes `at` only, Done is the same change
// every writer makes, and remove hides the task (with Undo) instead of losing it.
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
// Thursday Dec 3, 2026, 09:00 in Los Angeles
const NOW = "2026-12-03T17:00:00.000Z";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Answer = { ops?: Op[]; refused?: string; result: { text: string } };

function writeProblem(key: string, value: unknown): string | null {
  const stamped = MidasRecordSchema.stampType(allTypes, key, value);
  return MidasRecordSchema.checkRecord(allTypes, key, stamped);
}

function task(title: string, fields: Value = {}): Value {
  return { $type: "planner.item", title, colour: "#4F8EDB", icon: "⭐", duration: 30, done: false, createdAt: "2026-12-02T18:00:00.000Z", updatedAt: "2026-12-02T18:00:00.000Z", ...fields };
}

// Design Review today 10:00-11:00 with a 5-minute alert and a snooze the shell wrote; an Inbox task
function baseRecords(): Records {
  return [
    { key: "reminder:rev01", value: task("Design Review", { at: "2026-12-03T18:00:00.000Z", timeZone: LA, duration: 60, alerts: [{ id: "s5", kind: "before", minutes: 5 }], snoozedUntil: "2026-12-03T18:10:00.000Z", notes: "Bring the mockups" }) },
    { key: "reminder:stm02", value: task("Buy Stamps", { duration: 15 }) },
  ];
}

function call(verb: string, input: Value, records: Records = baseRecords(), now: string = NOW): Answer {
  return tools.handlers[verb](input, records, now) as Answer;
}

// The ops of an answer that was not refused, every set checked against its type
function checkedOps(answer: Answer): Op[] {
  expect(answer.refused, answer.result.text).toBeUndefined();
  const ops = answer.ops ?? [];
  for (const change of ops) {
    if (change.op === "set") {
      expect(writeProblem(change.key, change.value), change.key).toBeNull();
    } else {
      expect(change.op).toBe("delete");
    }
  }
  return ops;
}

function after(records: Records, verb: string, input: Value, now: string = NOW): Records {
  const ops = checkedOps(call(verb, input, records, now));
  return logic.recordsAfter(records, ops);
}

function valueOf(records: Records, key: string): Value | undefined {
  const found = records.find(function hasKey(record) {
    return record.key === key;
  });
  return found?.value;
}

// The task records only (not the glance, settings or hidden copies)
function taskRecords(records: Records): Records {
  return records.filter(function isTask(record) {
    return record.key.startsWith("reminder:");
  });
}

function onlyNewTask(before: Records, afterRecords: Records): { key: string; value: Value } {
  const beforeKeys = new Set(taskRecords(before).map(function keyOf(record) {
    return record.key;
  }));
  const added = taskRecords(afterRecords).filter(function isNew(record) {
    return !beforeKeys.has(record.key);
  });
  expect(added).toHaveLength(1);
  return added[0];
}

function withSetting(records: Records, key: string, value: string): Records {
  return [...records, { key: "settings:self", value: { $type: "planner.settings", [key]: value } }];
}

describe("planner: the manifest's task type is the engine's reminder: record", () => {
  it("declares reminder: as planner.item and requires a title", () => {
    expect(manifest.types["reminder:"].$type).toBe("planner.item");
    expect(writeProblem("reminder:x1", { colour: "#112233", duration: 15, createdAt: NOW, updatedAt: NOW })).not.toBeNull();
    expect(writeProblem("reminder:x1", task(""))).not.toBeNull();
  });

  it("keeps what the shell writes back from a notification's Done and Snooze", () => {
    const fromShell = task("Run", {
      at: "2026-12-03T18:00:00.000Z", timeZone: LA, done: true, completedAt: "2026-12-03T18:02:00.000Z",
      snoozedUntil: "2026-12-03T18:10:00.000Z", snoozes: { "~s5": "2026-12-03T18:12:00.000Z" },
      lastDoneAt: "2026-12-03T18:02:00.000Z", doneThrough: "2026-12-03T18:00:00.000Z",
    });
    expect(writeProblem("reminder:x1", fromShell)).toBeNull();
  });

  it("refuses shapes the engine cannot read", () => {
    expect(writeProblem("reminder:x1", task("Run", { at: "tomorrow 9am" }))).not.toBeNull();
    expect(writeProblem("reminder:x1", task("Run", { at: null }))).not.toBeNull();
    expect(writeProblem("reminder:x1", task("Run", { duration: 1441 }))).not.toBeNull();
    expect(writeProblem("reminder:x1", task("Run", { alerts: [{ id: "s0", kind: "before", minutes: 0 }] }))).not.toBeNull();
    expect(writeProblem("reminder:x1", task("Run", { colour: "blue" }))).not.toBeNull();
  });
});

describe("planner.add", () => {
  it("a timed task with a length gets the engine's at in the phone's zone, and its duration", () => {
    const records = baseRecords();
    const added = onlyNewTask(records, after(records, "add", { title: "Lunch", day: "today", start: "12:30", duration: 45, allDay: null, inbox: null }));
    expect(added.value.at).toBe("2026-12-03T20:30:00.000Z");
    expect(added.value.timeZone).toBe(LA);
    expect(added.value.duration).toBe(45);
    expect(added.value.done).toBe(false);
    expect("allDay" in added.value).toBe(false);
  });

  it("gets the early alert the alerts.before setting names, as an engine rule", () => {
    const records = withSetting(baseRecords(), "alerts.before", "10");
    const added = onlyNewTask(records, after(records, "add", { title: "Lunch", day: "today", start: "12:30", duration: 45, allDay: null, inbox: null }));
    expect(added.value.alerts).toEqual([{ id: "s10", kind: "before", minutes: 10 }]);
    const silent = withSetting(baseRecords(), "alerts.before", "none");
    const plain = onlyNewTask(silent, after(silent, "add", { title: "Lunch", day: "today", start: "12:30", duration: 45, allDay: null, inbox: null }));
    expect("alerts" in plain.value).toBe(false);
  });

  it("with no day and no time goes to the Inbox: no at, no zone, no alerts, so it notifies nobody", () => {
    const records = withSetting(baseRecords(), "alerts.before", "10");
    const next = after(records, "add", { title: "Renew Passport", day: null, start: null, duration: null, allDay: null, inbox: null });
    const added = onlyNewTask(records, next);
    expect("at" in added.value).toBe(false);
    expect("timeZone" in added.value).toBe(false);
    expect("alerts" in added.value).toBe(false);
    const view = logic.view(next, NOW);
    const inboxKeys = view.inbox.map(function keyOf(row: { key: string }) {
      return row.key;
    });
    expect(inboxKeys).toContain(added.key);
  });

  it("asked for the Inbox, stays there even with a day said", () => {
    const records = baseRecords();
    const added = onlyNewTask(records, after(records, "add", { title: "Call Plumber", day: "tomorrow", start: null, duration: null, allDay: null, inbox: true }));
    expect("at" in added.value).toBe(false);
  });

  it("an all-day task is on its day with allDay, without early alerts", () => {
    const records = withSetting(baseRecords(), "alerts.before", "10");
    const added = onlyNewTask(records, after(records, "add", { title: "Pay Rent", day: "2026-12-05", start: null, duration: null, allDay: true, inbox: null }));
    expect(added.value.allDay).toBe(true);
    expect(String(added.value.at).length).toBeGreaterThan(0);
    expect("alerts" in added.value).toBe(false);
    const view = logic.view(after(records, "add", { title: "Pay Rent", day: "2026-12-05", start: null, duration: null, allDay: true, inbox: null }), NOW, { day: "2026-12-05" });
    expect(view.allDay.map(function titleOf(row: { title: string }) {
      return row.title;
    })).toContain("Pay Rent");
  });

  it("never saves over a task: a task on top of another is saved, and both stay", () => {
    const records = baseRecords();
    const next = after(records, "add", { title: "Standup", day: "today", start: "10:30", duration: 30, allDay: null, inbox: null });
    const added = onlyNewTask(records, next);
    expect(added.value.at).toBe("2026-12-03T18:30:00.000Z");
    expect(valueOf(next, "reminder:rev01")?.at).toBe("2026-12-03T18:00:00.000Z");
  });

  it("refuses an empty title and a length that is not one", () => {
    expect(call("add", { title: "  ", day: null, start: null, duration: null, allDay: null, inbox: null }).refused).toBeDefined();
    expect(call("add", { title: "Nap", day: "today", start: "14:00", duration: 2000, allDay: null, inbox: null }).refused).toBeDefined();
    expect(call("add", { title: "Nap", day: "today", start: "25:00", duration: 20, allDay: null, inbox: null }).refused).toBeDefined();
  });
});

describe("planner.move", () => {
  it("a new time changes at, keeps the length, notes and alerts, and drops the shell's snooze", () => {
    const next = after(baseRecords(), "move", { title: "Design Review", day: null, start: "15:00", allDay: null });
    const moved = valueOf(next, "reminder:rev01") as Value;
    expect(moved.at).toBe("2026-12-03T23:00:00.000Z");
    expect(moved.duration).toBe(60);
    expect(moved.notes).toBe("Bring the mockups");
    expect(moved.alerts).toEqual([{ id: "s5", kind: "before", minutes: 5 }]);
    expect("snoozedUntil" in moved).toBe(false);
  });

  it("a new day keeps the time of day", () => {
    const moved = valueOf(after(baseRecords(), "move", { title: "Design Review", day: "2026-12-04", start: null, allDay: null }), "reminder:rev01") as Value;
    expect(moved.at).toBe("2026-12-04T18:00:00.000Z");
  });

  it("an Inbox task placed at a time gets at and its zone", () => {
    const moved = valueOf(after(baseRecords(), "move", { title: "Buy Stamps", day: "today", start: "16:00", allDay: null }), "reminder:stm02") as Value;
    expect(moved.at).toBe("2026-12-04T00:00:00.000Z");
    expect(moved.timeZone).toBe(LA);
  });

  it("to the Inbox removes every notification field", () => {
    const moved = valueOf(after(baseRecords(), "to_inbox", { title: "Design Review" }), "reminder:rev01") as Value;
    for (const field of ["at", "allDay", "timeZone", "alerts", "snoozedUntil"]) {
      expect(field in moved, field).toBe(false);
    }
    expect(moved.title).toBe("Design Review");
  });

  it("refuses a move with no when, and a task that is not there", () => {
    expect(call("move", { title: "Design Review", day: null, start: null, allDay: null }).refused).toBeDefined();
    expect(call("move", { title: "Dentist", day: "today", start: "10:00", allDay: null }).refused).toBeDefined();
  });
});

describe("planner.complete and planner.uncomplete", () => {
  it("Done is the same change every writer makes: done, completedAt, the day it was done; the snooze goes", () => {
    const done = valueOf(after(baseRecords(), "complete", { title: "Design Review" }), "reminder:rev01") as Value;
    expect(done.done).toBe(true);
    expect(done.completedAt).toBe(NOW);
    expect(done.doneDay).toBe("2026-12-03");
    expect("snoozedUntil" in done).toBe(false);
    expect(done.at).toBe("2026-12-03T18:00:00.000Z");
  });

  it("Not Done opens it again and clears when it was done", () => {
    const doneRecords = after(baseRecords(), "complete", { title: "Design Review" });
    const reopened = valueOf(after(doneRecords, "uncomplete", { title: "Design Review" }), "reminder:rev01") as Value;
    expect(reopened.done).toBe(false);
    expect("completedAt" in reopened).toBe(false);
    expect("doneDay" in reopened).toBe(false);
  });

  it("refuses to tick a done one twice or untick an open one", () => {
    const doneRecords = after(baseRecords(), "complete", { title: "Design Review" });
    expect(call("complete", { title: "Design Review" }, doneRecords).refused).toBeDefined();
    expect(call("uncomplete", { title: "Buy Stamps" }).refused).toBeDefined();
  });
});

describe("planner.remove: delete means hide, with Undo", () => {
  it("keeps the whole task in a hidden: record before the task leaves, so its notifications stop", () => {
    const records = baseRecords();
    const ops = checkedOps(call("remove", { title: "Design Review" }, records));
    const next = logic.recordsAfter(records, ops);
    expect(valueOf(next, "reminder:rev01")).toBeUndefined();
    const hidden = next.find(function isHidden(record: { key: string }) {
      return record.key.startsWith("hidden:");
    });
    expect(hidden?.value.key).toBe("reminder:rev01");
    expect(hidden?.value.value).toEqual(records[0].value);
    // The hidden copy is written before the delete, so a stop halfway loses nothing
    const hiddenIndex = ops.findIndex(function isHiddenSet(change) {
      return change.op === "set" && change.key.startsWith("hidden:");
    });
    const deleteIndex = ops.findIndex(function isTaskDelete(change) {
      return change.op === "delete" && change.key === "reminder:rev01";
    });
    expect(hiddenIndex).toBeGreaterThanOrEqual(0);
    expect(hiddenIndex).toBeLessThan(deleteIndex);
  });

  it("Undo puts the task back as it was and removes the hidden copy", () => {
    const records = baseRecords();
    const ops = checkedOps(call("remove", { title: "Design Review" }, records));
    const removed = logic.recordsAfter(records, ops);
    const restored = logic.recordsAfter(removed, logic.undoOps(records, ops));
    expect(valueOf(restored, "reminder:rev01")).toEqual(records[0].value);
    const leftHidden = restored.filter(function isHidden(record: { key: string }) {
      return record.key.startsWith("hidden:");
    });
    expect(leftHidden).toEqual([]);
  });

  it("Undo of a move puts the old at back", () => {
    const records = baseRecords();
    const ops = checkedOps(call("move", { title: "Design Review", day: null, start: "15:00", allDay: null }, records));
    const moved = logic.recordsAfter(records, ops);
    const restored = logic.recordsAfter(moved, logic.undoOps(records, ops));
    expect(valueOf(restored, "reminder:rev01")).toEqual(records[0].value);
  });
});
