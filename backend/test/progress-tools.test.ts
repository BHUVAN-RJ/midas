// The Daily Progress Sidekick's voice tools and bundle (jess router, founder 2026-10-21: every action
// a person can take in the page is a tool; founder go for Daily Progress, 2026-11-28).
// sidekicks/progress/tools.js is loaded the way the deploy gate and the phone load it; every tool
// is called on real-shaped records, and every record it would write is checked against
// manifest.json, as the shell's write gate checks it.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { checkBundleFiles } from "../scripts/bundle-tools.mjs";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/progress/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifestText = readFileSync(new URL("manifest.json", folder), "utf8");
const manifest = JSON.parse(manifestText);

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

// Saturday Nov 28, 2026, 10:00 in Los Angeles
const NOW = "2026-11-28T18:00:00.000Z";
const TODAY = "2026-11-28";
const YESTERDAY = "2026-11-27";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string; [field: string]: unknown } };

function goal(id: string, fields: Value): { key: string; value: Value } {
  return { key: "goal:" + id, value: { $type: "progress.goal", kind: "tick", day: TODAY, order: 1, createdAt: "2026-11-28T16:00:00.000Z", ...fields } };
}

function baseRecords(): Records {
  return [
    goal("a", { title: "Call mum", order: 1 }),
    goal("b", { title: "Read 20 pages", kind: "amount", target: 20, unit: "pages", value: 5, order: 2 }),
    goal("c", { title: "Physics", kind: "time", target: 120, order: 3 }),
    goal("y1", { title: "Essay draft", day: YESTERDAY }),
    goal("y2", { title: "Gym", day: YESTERDAY, done: true, doneAt: "2026-11-27T18:00:00.000Z" })
  ];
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

function call(verb: string, input: Value, records: Records = baseRecords()): Outcome {
  const outcome = tools.handlers[verb](input, deepFreeze(records), NOW);
  const copy = JSON.parse(JSON.stringify(outcome)) as Outcome;
  for (const op of copy.ops || []) {
    if (op.op === "set") {
      const stamped = MidasRecordSchema.stampType(manifest.types, op.key, op.value);
      expect(MidasRecordSchema.checkRecord(manifest.types, op.key, stamped), op.key).toBeNull();
    }
  }
  return copy;
}

function written(outcome: Outcome, key: string): Value | undefined {
  let found: Value | undefined;
  for (const op of outcome.ops || []) {
    if (op.key === key && op.op === "set") {
      found = op.value;
    }
  }
  return found;
}

function writtenGoals(outcome: Outcome): Value[] {
  const goals: Value[] = [];
  for (const op of outcome.ops || []) {
    if (op.op === "set" && op.key.startsWith("goal:")) {
      goals.push(op.value as Value);
    }
  }
  return goals;
}

describe("the bundle passes the deploy gate", () => {
  it("has no problems", () => {
    const checked = checkBundleFiles(html, manifestText, "progress", toolsText);
    expect(checked.problems).toEqual([]);
  });

  it("declares every tool the founder's picks need, each with a handler", () => {
    const names = manifest.agent.tools.map(function nameOf(tool: Value) {
      return tool.name;
    });
    const wanted = ["add_goal", "log", "complete", "uncomplete", "edit", "delete", "restore", "move", "carry_over", "add_win", "review", "rest_day", "today", "week", "set_setting"];
    for (const verb of wanted) {
      expect(names).toContain("progress." + verb);
      expect(typeof tools.handlers[verb]).toBe("function");
    }
  });

  it("reads To-Do and the Timer through the manifest and writes only its own types", () => {
    expect(manifest.reads).toEqual(["todo.item", "timer.session", "timer.track"]);
    for (const prefix of Object.keys(manifest.types)) {
      expect(manifest.types[prefix].$type.startsWith("progress.")).toBe(true);
    }
  });
});

describe("goals by voice", () => {
  it("add_goal reads the words: time, amount, tick", () => {
    const time = call("add_goal", { text: "Chemistry 1h 30m", day: null });
    expect(writtenGoals(time)[0]).toMatchObject({ title: "Chemistry", kind: "time", target: 90, day: TODAY });
    const amount = call("add_goal", { text: "Walk 5000 steps", day: "2026-11-29" });
    expect(writtenGoals(amount)[0]).toMatchObject({ kind: "amount", target: 5000, unit: "steps", day: "2026-11-29" });
    expect(call("add_goal", { text: "  ", day: null }).refused).toBeTruthy();
  });

  it("complete ticks by part of the title and updates the day; twice changes nothing", () => {
    const done = call("complete", { goal: "mum", day: null });
    expect(written(done, "goal:a")).toMatchObject({ done: true });
    expect(written(done, "day:" + TODAY)).toMatchObject({ done: 1, of: 3, met: 1 });
    const records = baseRecords();
    records[0] = goal("a", { title: "Call mum", done: true, doneAt: "2026-11-28T17:00:00.000Z" });
    const again = call("complete", { goal: "Call mum", day: null }, records);
    expect(again.ops).toEqual([]);
    expect(again.result.text).toContain("already");
  });

  it("an unclear goal asks which, an unknown one says so", () => {
    const records = baseRecords();
    records.push(goal("d", { title: "Call dad", order: 4 }));
    expect(call("complete", { goal: "call", day: null }, records).refused).toContain("Which one");
    expect(call("complete", { goal: "swim", day: null }).refused).toBeTruthy();
  });

  it("log adds pages, sets a total, and refuses with no amount", () => {
    const added = call("log", { goal: "read", day: null, amount: 10, setTo: null });
    expect(written(added, "goal:b")).toMatchObject({ value: 15 });
    const set = call("log", { goal: "read", day: null, amount: null, setTo: 20 });
    expect(written(set, "goal:b")).toMatchObject({ value: 20, done: true });
    expect(call("log", { goal: "read", day: null, amount: null, setTo: null }).refused).toBeTruthy();
  });

  it("uncomplete, edit, delete, restore, move", () => {
    const records = baseRecords();
    records[0] = goal("a", { title: "Call mum", done: true, doneAt: "2026-11-28T17:00:00.000Z" });
    expect(written(call("uncomplete", { goal: "mum", day: null }, records), "goal:a")).toMatchObject({ done: false });
    expect(written(call("edit", { goal: "physics", day: null, title: null, target: 90 }), "goal:c")).toMatchObject({ target: 90, title: "Physics" });
    const deleted = call("delete", { goal: "physics", day: null });
    expect(written(deleted, "goal:c")?.deletedAt).toBeTruthy();
    const afterDelete = baseRecords();
    afterDelete[2] = { key: "goal:c", value: written(deleted, "goal:c") as Value };
    const restored = call("restore", { goal: null, day: null }, afterDelete);
    expect(written(restored, "goal:c")?.deletedAt).toBeUndefined();
    const moved = call("move", { goal: "physics", day: null, to: null });
    expect(written(moved, "goal:c")).toMatchObject({ day: "2026-11-29" });
  });

  it("carry_over copies yesterday's open goals only", () => {
    const carried = call("carry_over", { goals: null });
    const copies = writtenGoals(carried);
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ title: "Essay draft", day: TODAY, carriedFrom: YESTERDAY });
    expect(written(carried, "day:" + TODAY)).toMatchObject({ carryAsked: 1 });
    expect(call("carry_over", { goals: ["swim"] }).refused).toBeTruthy();
  });

  it("add_win, rest_day, review", () => {
    const win = call("add_win", { text: "fixed the bike", day: null });
    expect(writtenGoals(win)[0]).toMatchObject({ title: "Fixed the bike", win: true, done: true });
    expect(written(call("rest_day", { on: true, day: null }), "day:" + TODAY)).toMatchObject({ rest: 1 });
    const review = call("review", { mood: "🙂", note: "Good day" });
    expect(written(review, "day:" + TODAY)).toMatchObject({ reviewed: 1, mood: "🙂", note: "Good day" });
    expect(call("review", { mood: "🤖", note: null }).refused).toBeTruthy();
  });

  it("today and week answer in words without writing", () => {
    const today = call("today", {});
    expect(today.ops).toEqual([]);
    expect(today.result.text).toContain("0 of 3 done");
    expect(today.result.text).toContain("Read 20 pages (5 of 20 pages)");
    const week = call("week", {});
    expect(week.ops).toEqual([]);
    expect(week.result.text).toContain("days this week");
  });
});

describe("settings by voice", () => {
  it("review off deletes the evening reminder; a time moves it", () => {
    const records = baseRecords();
    records.push({ key: "reminder:review", value: { $type: "progress.reminder", title: "Review Today", at: "2026-11-29T05:00:00.000Z", repeat: { every: "day" }, listen: { key: "day:{today}", field: "reviewed", goal: 1 } } });
    const off = call("set_setting", { key: "review", value: "off" }, records);
    expect(written(off, "settings:self")).toMatchObject({ review: false });
    expect(off.ops?.some(function isDelete(op) { return op.op === "delete" && op.key === "reminder:review"; })).toBe(true);
    const later = call("set_setting", { key: "reviewTime", value: "22:00" }, records);
    const reminder = written(later, "reminder:review");
    expect(new Date(String(reminder?.at)).getHours()).toBe(22);
  });

  it("other settings go through the settings engine", () => {
    expect(written(call("set_setting", { key: "streak", value: "show" }), "settings:self")).toMatchObject({ streak: "show" });
    expect(written(call("set_setting", { key: "accent.colour", value: "#2f6feb" }), "settings:self")).toMatchObject({ "accent.colour": "#2F6FEB" });
    expect(call("set_setting", { key: "cap", value: "7" }).refused).toBeTruthy();
  });
});
