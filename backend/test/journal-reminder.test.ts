// Journal's evening reminder (lead, staging round 2026-12-19): one optional reminder, off until
// turned on in settings, default 9 PM, quiet once today's questions are answered. The phone's
// notification engine books reminder: records and keeps one quiet through `listen`
// (docs/NOTIFICATIONS.md 6.6): here, day:{today}'s `answered` against the day's own `questions`.
// Each check fails if the reminder is on by default, fires at the wrong time, listens to the
// wrong record, or if the day's counts stop following what was answered.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";
import { loadToolsScript } from "../scripts/bundle-tools.mjs";

const SIDEKICK_ID = "journal";
const folder = new URL(`../../sidekicks/${SIDEKICK_ID}/`, import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const logic = tools.logic;
const allTypes = { ...manifest.types, ...MidasShellTypes };
const REMINDER_KEY = "reminder:evening";
const SECRET = "Called my sister about the house";

type Record = { key: string; value: { [field: string]: unknown } };
type Op = { op: string; key: string; value?: { [field: string]: unknown } };
type Answer = { ops?: Op[]; refused?: string; result: { text: string } };

// A wall-clock time on this machine, as the page's now
function localIso(year: number, monthIndex: number, day: number, hour: number, minute: number): string {
  return new Date(year, monthIndex, day, hour, minute).toISOString();
}

const AFTERNOON = localIso(2026, 11, 19, 15, 0);
const TODAY = "2026-12-19";

function run(verb: string, input: object, records: Record[], now: string = AFTERNOON): Answer {
  return tools.handlers[verb](input, records, now);
}

function apply(records: Record[], answer: Answer): Record[] {
  expect(answer.refused, answer.result.text).toBeUndefined();
  return logic.recordsAfter(records, answer.ops ?? []);
}

function valueOf(records: Record[], key: string): { [field: string]: unknown } | null {
  const found = records.find(function hasKey(record) {
    return record.key === key;
  });
  return found ? found.value : null;
}

function withSettings(values: { [key: string]: string }): Record[] {
  return [{ key: "settings:self", value: { $type: "settings", ...values } }];
}

function writeProblem(key: string, value: unknown): string | null {
  const stamped = MidasRecordSchema.stampType(allTypes, key, value);
  return MidasRecordSchema.checkRecord(allTypes, key, stamped);
}

function answerTonight(records: Record[], question: string, text: string): Record[] {
  return apply(records, run("write", { day: null, set: "evening", question, text, replace: true }, records));
}

// What the engine's listen decides (NOTIFICATIONS.md 6.6): quiet once field >= the day's own goal
function quietToday(records: Record[]): boolean {
  const day = valueOf(records, `day:${TODAY}`);
  if (!day) {
    return false;
  }
  const goal = typeof day.questions === "number" && day.questions > 0 ? day.questions : 1;
  return typeof day.answered === "number" && day.answered >= goal;
}

describe("journal: the evening reminder is optional", () => {
  it("is off until turned on: no reminder record, and the ? menu offers to turn it on", () => {
    expect(logic.reminderOps([], AFTERNOON)).toEqual([]);
    expect(logic.reminderView([]).on).toBe(false);
    expect(html).toContain("data-action=\"toggle-reminder\"");
  });

  it("turned on, books reminder:evening daily at 9 PM, listening to today's answered count", () => {
    const records = withSettings({ "reminder.on": "on" });
    const ops = logic.reminderOps(records, AFTERNOON) as Op[];
    expect(ops).toHaveLength(1);
    expect(ops[0].op).toBe("set");
    expect(ops[0].key).toBe(REMINDER_KEY);
    const value = ops[0].value as { [field: string]: unknown };
    const at = new Date(String(value.at));
    expect([at.getHours(), at.getMinutes()]).toEqual([21, 0]);
    expect(value.repeat).toEqual({ every: "day" });
    expect(value.listen).toEqual({ key: "day:{today}", field: "answered", goal: 1, dayGoalField: "questions" });
    expect(writeProblem(REMINDER_KEY, value)).toBeNull();
  });

  it("follows reminder.time, changes only when it must, and turning it off deletes it", () => {
    const at10 = withSettings({ "reminder.on": "on", "reminder.time": "22:00" });
    const booked = apply(at10, { ops: logic.reminderOps(at10, AFTERNOON), result: { text: "" } });
    expect(new Date(String(valueOf(booked, REMINDER_KEY)?.at)).getHours()).toBe(22);
    expect(logic.reminderOps(booked, localIso(2026, 11, 20, 9, 0))).toEqual([]);
    const moved = booked.map(function toEight(record) {
      return record.key === "settings:self" ? { key: record.key, value: { ...record.value, "reminder.time": "20:00" } } : record;
    });
    const movedOps = logic.reminderOps(moved, AFTERNOON) as Op[];
    expect(new Date(String(movedOps[0].value?.at)).getHours()).toBe(20);
    const off = booked.map(function toOff(record) {
      return record.key === "settings:self" ? { key: record.key, value: { ...record.value, "reminder.on": "off" } } : record;
    });
    expect(logic.reminderOps(off, AFTERNOON)).toEqual([{ op: "delete", key: REMINDER_KEY }]);
  });

  it("never carries a word of an entry", () => {
    let records = withSettings({ "reminder.on": "on" });
    records = answerTonight(records, "went-well", SECRET);
    const ops = logic.reminderOps(records, AFTERNOON) as Op[];
    expect(JSON.stringify(ops)).not.toContain("sister");
  });
});

describe("journal: the reminder goes quiet once tonight's questions are answered", () => {
  it("one answer of four is not enough; all four quiet it", () => {
    let records: Record[] = [];
    records = answerTonight(records, "went-well", "A walk.");
    expect(valueOf(records, `day:${TODAY}`)).toMatchObject({ answered: 1, questions: 4 });
    expect(quietToday(records)).toBe(false);
    records = answerTonight(records, "feel", "Calm.");
    records = answerTonight(records, "handle", "The lease.");
    expect(quietToday(records)).toBe(false);
    records = answerTonight(records, "tomorrow", "Call the landlord.");
    expect(valueOf(records, `day:${TODAY}`)).toMatchObject({ answered: 4, questions: 4 });
    expect(quietToday(records)).toBe(true);
    expect(writeProblem(`day:${TODAY}`, valueOf(records, `day:${TODAY}`))).toBeNull();
  });

  it("a Look Back answer or a note does not count as tonight's questions", () => {
    let records: Record[] = [];
    records = apply(records, run("write", { day: null, set: "weekly", question: "best", text: "Saturday.", replace: true }, records));
    records = apply(records, run("write", { day: null, set: "evening", question: null, text: "A note.", replace: false }, records));
    expect(quietToday(records)).toBe(false);
    expect(valueOf(records, `day:${TODAY}`)?.answered ?? 0).toBe(0);
  });

  it("emptying an answer or deleting the day gives the reminder back", () => {
    let records: Record[] = [];
    for (const question of ["went-well", "feel", "handle", "tomorrow"]) {
      records = answerTonight(records, question, "Yes.");
    }
    expect(quietToday(records)).toBe(true);
    const emptied = answerTonight(records, "feel", "");
    expect(valueOf(emptied, `day:${TODAY}`)).toMatchObject({ answered: 3 });
    expect(quietToday(emptied)).toBe(false);
    const deleted = apply(records, run("remove", { day: TODAY, set: null }, records));
    expect(quietToday(deleted)).toBe(false);
  });

  it("removing an unanswered question lowers tonight's goal, so three answers of three quiet it", () => {
    let records: Record[] = [];
    for (const question of ["went-well", "feel", "handle"]) {
      records = answerTonight(records, question, "Yes.");
    }
    expect(quietToday(records)).toBe(false);
    records = apply(records, run("remove_question", { set: "evening", question: "tomorrow" }, records));
    expect(valueOf(records, `day:${TODAY}`)).toMatchObject({ answered: 3, questions: 3 });
    expect(quietToday(records)).toBe(true);
  });

  it("hiding the day from On This Day and showing it again keep the counts", () => {
    let records: Record[] = [];
    records = answerTonight(records, "went-well", "Yes.");
    records = apply(records, run("hide_on_this_day", { day: TODAY, hide: true }, records));
    expect(valueOf(records, `day:${TODAY}`)).toMatchObject({ answered: 1, questions: 4, skipOnThisDay: true });
    records = apply(records, run("hide_on_this_day", { day: TODAY, hide: false }, records));
    const day = valueOf(records, `day:${TODAY}`);
    expect(day).toMatchObject({ answered: 1, questions: 4 });
    expect(day?.skipOnThisDay).toBeUndefined();
  });
});
