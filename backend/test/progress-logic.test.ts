// The Daily Progress Sidekick's pure code (ProgressLogic, the block index.html and tools.js share),
// run in Node. Founder go, 2026-11-28 ("daily progress looks good, you can start implementing it";
// picks: unfinished ask, log yesterday, streak hidden, YC orange). These pin the completeness
// checklist (docs/primitives/daily-progress/checklist.md) and the read-only links to To-Do and the
// Timer (founder 2026-11-28: Daily Progress reads them, never writes them).
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";
import { copiedBlocks } from "../scripts/bundle-tools.mjs";

const folder = new URL("../../sidekicks/progress/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

type Value = Record<string, unknown>;
type Entry = { key: string; value: Value };
type Op = { op: string; key: string; value?: Value };

function logicBlock(): string {
  for (const block of copiedBlocks(toolsText)) {
    if (block.text && block.text.indexOf("var ProgressLogic") === 0) {
      return block.text;
    }
  }
  throw new Error("no ProgressLogic block in tools.js");
}

function loadLogic() {
  const sandbox: Value = {};
  vm.createContext(sandbox);
  vm.runInContext(logicBlock() + "\n;globalThis.__logic = ProgressLogic;", sandbox);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return sandbox.__logic as any;
}

const Logic = loadLogic();
// Saturday 28 Nov 2026, 10:00 in Los Angeles
const NOW = Date.parse("2026-11-28T10:00:00-08:00");
const TODAY = "2026-11-28";
const YESTERDAY = "2026-11-27";
const NONE = { todos: [], sessions: [], tracks: [] };

function schemaProblem(key: string, value: Value) {
  const ownPrefix = Object.keys(manifest.types).some(function isOwnPrefix(prefix) {
    return key.startsWith(prefix);
  });
  const types = ownPrefix ? manifest.types : MidasShellTypes;
  const stamped = MidasRecordSchema.stampType(types, key, value);
  return MidasRecordSchema.checkRecord(types, key, stamped);
}

function expectOpsFit(ops: Op[]) {
  for (const op of ops) {
    if (op.op === "set") {
      expect(schemaProblem(op.key, op.value as Value), op.key).toBeNull();
    }
  }
}

let idCounter = 0;
function makeId() {
  idCounter += 1;
  return "t" + idCounter;
}

// Applies one result's ops, checking every record against manifest.json on the way
function run(records: Entry[], result: { ops?: Op[]; refused?: string }): Entry[] {
  expect(result.refused).toBeUndefined();
  expectOpsFit(result.ops || []);
  return Logic.applyOps(records, result.ops || []);
}

function add(records: Entry[], fields: Value, nowMs = NOW): Entry[] {
  return run(records, Logic.newGoalOps(records, fields, makeId(), nowMs, NONE));
}

function keyOf(records: Entry[], title: string, day = TODAY): string {
  for (const entry of Logic.goalsOf(records, day)) {
    if (entry.goal.title === title) {
      return entry.key;
    }
  }
  throw new Error("no goal " + title);
}

function dayValue(records: Entry[], day = TODAY): Value {
  return Logic.findValue(records, "day:" + day);
}

describe("days are local strings (checklist 2)", () => {
  it("23:30 local is still that day, never moved through UTC", () => {
    expect(Logic.dayKeyOf(new Date(2026, 10, 1, 23, 30))).toBe("2026-11-01");
    expect(Logic.todayOf(Date.parse("2026-11-28T23:59:00-08:00"))).toBe("2026-11-28");
  });

  it("adding a day across the DST change gives the next date", () => {
    expect(Logic.addDays("2026-11-01", 1)).toBe("2026-11-02");
    expect(Logic.addDays("2026-03-08", -1)).toBe("2026-03-07");
  });

  it("a goal saved for 2026-11-01 stays on that day whatever the zone", () => {
    const records = add([], { title: "Run", day: "2026-11-01" });
    expect(Logic.goalsOf(records, "2026-11-01")).toHaveLength(1);
    expect(Logic.goalsOf(records, "2026-10-31")).toHaveLength(0);
  });
});

describe("reading the words in Add Goal (PG-GOAL-02)", () => {
  it("reads time, amount and tick goals", () => {
    expect(Logic.readGoalWords("Physics 2h")).toMatchObject({ kind: "time", target: 120, title: "Physics" });
    expect(Logic.readGoalWords("physics for 1h 30m")).toMatchObject({ kind: "time", target: 90, title: "Physics" });
    expect(Logic.readGoalWords("Read 20 pages")).toMatchObject({ kind: "amount", target: 20, unit: "pages" });
    expect(Logic.readGoalWords("call mum")).toMatchObject({ kind: "tick", title: "Call mum" });
  });

  it("links a time goal to a timer track of the same title", () => {
    const tracks = [{ key: "track:phy", value: { title: "Physics", goalPer: "day", goalMin: 120 } }];
    expect(Logic.linkTrack(Logic.readGoalWords("Physics 2h"), tracks).trackId).toBe("phy");
    expect(Logic.linkTrack(Logic.readGoalWords("Chemistry 1h"), tracks).trackId).toBeUndefined();
  });

  it("a goal needs a title", () => {
    expect(Logic.newGoalOps([], { title: "   " }, "x", NOW, NONE).refused).toBeTruthy();
  });
});

describe("the day (PG-DAY-01, 02; checklist 5)", () => {
  it("partial progress shows and the count never lies: 1 of 3 done with half an amount goal", () => {
    let records = add([], { title: "Call mum" });
    records = add(records, Logic.readGoalWords("Read 20 pages"));
    records = add(records, { title: "Walk" });
    records = run(records, Logic.completeOps(records, keyOf(records, "Call mum"), NOW, NONE));
    records = run(records, Logic.logOps(records, keyOf(records, "Read 20 pages"), 10, null, NOW, NONE));
    const day = dayValue(records);
    expect(day.done).toBe(1);
    expect(day.of).toBe(3);
    expect(day.pct).toBe(50);
    expect(day.met).toBe(1);
  });

  it("counts: one, half and all", () => {
    let records = add([], { title: "A" });
    records = add(records, { title: "B" });
    records = add(records, { title: "C" });
    records = add(records, { title: "D" });
    records = run(records, Logic.completeOps(records, keyOf(records, "A"), NOW, NONE));
    const summary = Logic.summarize(records, TODAY, NONE, TODAY);
    const basic = Logic.settingsFrom(null);
    expect(Logic.dayMet(summary, false, basic)).toBe(1);
    expect(Logic.dayMet(summary, false, { ...basic, counts: "half" })).toBe(0);
    records = run(records, Logic.completeOps(records, keyOf(records, "B"), NOW, NONE));
    const twoDone = Logic.summarize(records, TODAY, NONE, TODAY);
    expect(Logic.dayMet(twoDone, false, { ...basic, counts: "half" })).toBe(1);
    expect(Logic.dayMet(twoDone, false, { ...basic, counts: "all" })).toBe(0);
  });

  it("a win counts as done, never as planned", () => {
    let records = add([], { title: "Plan" });
    records = add(records, { title: "Fixed the bike", win: true });
    const day = dayValue(records);
    expect(day.done).toBe(1);
    expect(day.of).toBe(1);
  });

  it("a second tick never counts twice and keeps the first doneAt (checklist 11)", () => {
    let records = add([], { title: "Call mum" });
    const key = keyOf(records, "Call mum");
    records = run(records, Logic.completeOps(records, key, NOW, NONE));
    const firstDoneAt = Logic.findValue(records, key).doneAt;
    const again = Logic.completeOps(records, key, NOW + 60000, NONE);
    expect(again.ops).toEqual([]);
    expect(Logic.findValue(records, key).doneAt).toBe(firstDoneAt);
    expect(dayValue(records).done).toBe(1);
  });

  it("logging to the target ticks; logging back under takes the tick off", () => {
    let records = add([], Logic.readGoalWords("Read 20 pages"));
    const key = keyOf(records, "Read 20 pages");
    records = run(records, Logic.logOps(records, key, 20, null, NOW, NONE));
    expect(Logic.findValue(records, key).done).toBe(true);
    records = run(records, Logic.logOps(records, key, 0, 5, NOW, NONE));
    expect(Logic.findValue(records, key).done).toBe(false);
    expect(Logic.findValue(records, key).doneAt).toBeUndefined();
  });

  it("delete keeps the record for Undo and restore brings it back", () => {
    let records = add([], { title: "Walk" });
    const key = keyOf(records, "Walk");
    records = run(records, Logic.deleteOps(records, key, NOW, NONE));
    expect(Logic.goalsOf(records, TODAY)).toHaveLength(0);
    expect(Logic.findValue(records, key).deletedAt).toBeTruthy();
    records = run(records, Logic.restoreOps(records, key, NOW, NONE));
    expect(Logic.goalsOf(records, TODAY)).toHaveLength(1);
  });

  it("move updates both days' summaries", () => {
    let records = add([], { title: "Walk" });
    records = run(records, Logic.moveOps(records, keyOf(records, "Walk"), "2026-11-29", NOW, NONE));
    expect(dayValue(records).of).toBe(0);
    expect(dayValue(records, "2026-11-29").of).toBe(1);
  });

  it("reorder puts a goal where it was dropped", () => {
    let records = add([], { title: "A" });
    records = add(records, { title: "B" });
    records = add(records, { title: "C" });
    records = run(records, Logic.reorderOps(records, keyOf(records, "C"), 0, NOW, NONE));
    const titles = Logic.goalsOf(records, TODAY).map(function titleOf(entry: { goal: Value }) {
      return entry.goal.title;
    });
    expect(titles).toEqual(["C", "A", "B"]);
  });

  it("titles are text, never run (checklist 16)", () => {
    expect(Logic.escapeHtml("<img src=x onerror=\"a('1')\">")).toBe("&lt;img src=x onerror=&quot;a(&#39;1&#39;)&quot;&gt;");
  });
});

describe("unfinished goals (PG-DAY-04; checklist 9)", () => {
  function yesterdayWithOpen(): Entry[] {
    const yesterdayMs = NOW - 86400000;
    let records = add([], { title: "Physics", day: YESTERDAY }, yesterdayMs);
    records = add(records, { title: "Walk", day: YESTERDAY }, yesterdayMs);
    records = run(records, Logic.completeOps(records, keyOf(records, "Walk", YESTERDAY), yesterdayMs, NONE));
    return records;
  }

  it("ask: the question lists yesterday's open goals and nothing moves until a tap", () => {
    const records = yesterdayWithOpen();
    const question = Logic.carryQuestion(records, TODAY);
    expect(question).toHaveLength(1);
    expect(question[0].goal.title).toBe("Physics");
    expect(Logic.autoCarryOps(records, TODAY, makeId, NOW, NONE)).toEqual([]);
  });

  it("carry over copies with carriedFrom, leaves yesterday as it was, answers the question", () => {
    let records = yesterdayWithOpen();
    const result = Logic.carryOps(records, YESTERDAY, TODAY, null, makeId, NOW, NONE);
    records = run(records, result);
    const today = Logic.goalsOf(records, TODAY);
    expect(today).toHaveLength(1);
    expect(today[0].goal.carriedFrom).toBe(YESTERDAY);
    expect(Logic.goalsOf(records, YESTERDAY)).toHaveLength(2);
    expect(Logic.carryQuestion(records, TODAY)).toEqual([]);
  });

  it("carry: copied once on the first open; drop: never", () => {
    let records = yesterdayWithOpen();
    records = Logic.applyOps(records, [{ op: "set", key: "settings:self", value: { unfinished: "carry" } }]);
    const ops = Logic.autoCarryOps(records, TODAY, makeId, NOW, NONE);
    records = run(records, { ops });
    expect(Logic.goalsOf(records, TODAY)).toHaveLength(1);
    expect(Logic.autoCarryOps(records, TODAY, makeId, NOW, NONE)).toEqual([]);
    let dropped = yesterdayWithOpen();
    dropped = Logic.applyOps(dropped, [{ op: "set", key: "settings:self", value: { unfinished: "drop" } }]);
    expect(Logic.autoCarryOps(dropped, TODAY, makeId, NOW, NONE)).toEqual([]);
    expect(Logic.carryQuestion(dropped, TODAY)).toEqual([]);
  });
});

describe("log yesterday and streaks (PG-DAY-05, PG-STK; checklist 6, 7, 8)", () => {
  function metDay(records: Entry[], day: string): Entry[] {
    const dayMs = Date.parse(day + "T12:00:00-08:00");
    let next = add(records, { title: "Goal " + day, day }, dayMs);
    next = run(next, Logic.completeOps(next, keyOf(next, "Goal " + day, day), dayMs, NONE));
    return next;
  }

  it("ticking yesterday at 09:00 the next day keeps the streak", () => {
    let records = metDay([], "2026-11-26");
    records = add(records, { title: "Forgot", day: YESTERDAY }, NOW - 86400000);
    expect(Logic.streakDays(records, TODAY)).toBe(0);
    records = run(records, Logic.completeOps(records, keyOf(records, "Forgot", YESTERDAY), NOW, NONE));
    expect(dayValue(records, YESTERDAY).met).toBe(1);
    expect(Logic.streakDays(records, TODAY)).toBe(2);
  });

  it("a rest day keeps the streak: met Fri and Sun, rest Sat = 3", () => {
    let records = metDay([], "2026-11-27");
    records = run(records, Logic.restOps(records, "2026-11-28", true, NOW, NONE));
    records = metDay(records, "2026-11-29");
    expect(Logic.streakDays(records, "2026-11-29")).toBe(3);
  });

  it("an unmet today does not break the streak; history never resets", () => {
    let records = metDay([], "2026-11-26");
    records = metDay(records, YESTERDAY);
    expect(Logic.streakDays(records, TODAY)).toBe(2);
    records = metDay(records, "2026-10-02");
    const grid = Logic.monthGrid(records, 2026, 9);
    const october2 = grid.cells.find(function isSecond(cell: Value | null) {
      return cell !== null && cell.day === "2026-10-02";
    });
    expect(october2.step).toBe(4);
    expect(Logic.bestStreak(records, TODAY)).toBe(2);
  });

  it("the week counts only days since the first one", () => {
    const records = metDay([], "2026-11-27");
    const week = Logic.weekDays(records, TODAY, TODAY);
    expect(week.days).toHaveLength(7);
    expect(week.met).toBe(1);
    expect(week.counted).toBe(1);
  });
});

describe("the evening reminder (PG-OUT-01; checklist 10)", () => {
  it("is daily at the review time and listens to day:{today}.reviewed", () => {
    const ops = Logic.reminderOps([], TODAY, "America/Los_Angeles");
    expect(ops).toHaveLength(1);
    const reminder = ops[0].value;
    expect(ops[0].key).toBe("reminder:review");
    expect(reminder.repeat).toEqual({ every: "day" });
    expect(reminder.listen).toEqual({ key: "day:{today}", field: "reviewed", goal: 1 });
    expect(new Date(reminder.at).getHours()).toBe(21);
    expectOpsFit(ops);
  });

  it("the review meets the listen goal", () => {
    const records = run([], Logic.reviewOps([], TODAY, "🙂", "Good", NOW, NONE));
    expect(dayValue(records).reviewed).toBe(1);
    expect(dayValue(records).mood).toBe("🙂");
  });

  it("goes when review is off, follows reviewTime, and is not rewritten when unchanged", () => {
    let records = Logic.applyOps([], Logic.reminderOps([], TODAY, "America/Los_Angeles"));
    expect(Logic.reminderOps(records, TODAY, "America/Los_Angeles")).toEqual([]);
    records = Logic.applyOps(records, [{ op: "set", key: "settings:self", value: { reviewTime: "20:00" } }]);
    const moved = Logic.reminderOps(records, TODAY, "America/Los_Angeles");
    expect(new Date(moved[0].value.at).getHours()).toBe(20);
    records = Logic.applyOps(records, [{ op: "set", key: "settings:self", value: { review: false } }]);
    expect(Logic.reminderOps(records, TODAY, "America/Los_Angeles")).toEqual([{ op: "delete", key: "reminder:review" }]);
  });
});

describe("read only: Timer minutes and To-Do (PG-SRC-01; checklist 12, 13)", () => {
  const sessions = [
    { key: "session:a", value: { trackId: "phy", dayKey: TODAY, durationSec: 3000 } },
    { key: "session:b", value: { trackId: "phy", dayKey: TODAY, durationSec: 4200 } },
    { key: "session:gone", value: { trackId: "phy", dayKey: TODAY, durationSec: 600, deletedAt: "2026-11-28T17:00:00.000Z" } },
    { key: "session:running", value: { trackId: "phy", dayKey: TODAY } },
    { key: "session:other", value: { trackId: "phy", dayKey: YESTERDAY, durationSec: 600 } }
  ];

  it("counts 50 + 70 minutes; skips deleted, running and other days", () => {
    expect(Logic.timerMinutes(sessions, "phy", TODAY)).toBe(120);
  });

  it("a linked time goal fills from the timer and counts as done at its target", () => {
    let records = add([], { title: "Physics", kind: "time", target: 120, trackId: "phy" });
    const outside = { todos: [], sessions, tracks: [] };
    const summary = Logic.summarize(records, TODAY, outside, TODAY);
    expect(summary.done).toBe(1);
    expect(summary.pct).toBe(100);
    records = run(records, { ops: Logic.backfillOps(records, TODAY, outside) });
    expect(dayValue(records).minutes).toBe(120);
  });

  it("no timer: nothing read, time goals by hand, no error", () => {
    expect(Logic.timerMinutes([], "phy", TODAY)).toBe(0);
    expect(Logic.dailyTracks([])).toEqual([]);
  });

  it("to-dos: done today and open ones due by today count; someday, deleted and done yesterday do not", () => {
    const todos = [
      { key: "reminder:1", value: { title: "Pay rent", when: TODAY, done: true, completedAt: "2026-11-28T17:00:00.000Z" } },
      { key: "reminder:2", value: { title: "Email Sam", when: YESTERDAY } },
      { key: "reminder:3", value: { title: "Later", when: "2026-11-30" } },
      { key: "reminder:4", value: { title: "Someday", when: TODAY, someday: true } },
      { key: "reminder:5", value: { title: "Gone", when: TODAY, deletedAt: "2026-11-28T17:00:00.000Z" } },
      { key: "reminder:6", value: { title: "Done yesterday", when: YESTERDAY, done: true, completedAt: "2026-11-27T20:00:00.000Z" } }
    ];
    const rows = Logic.todosOf(todos, TODAY, TODAY);
    const titles = rows.map(function titleOf(row: Value) {
      return row.title;
    });
    expect(titles).toEqual(["Email Sam", "Pay rent"]);
    const records = add([], { title: "Walk" });
    const summary = Logic.summarize(records, TODAY, { todos, sessions: [], tracks: [] }, TODAY);
    expect(summary.of).toBe(3);
    expect(summary.done).toBe(1);
    expect(Logic.todosOf(todos, YESTERDAY, TODAY).map(function titleOf(row: Value) {
      return row.title;
    })).toEqual(["Done yesterday"]);
  });
});

describe("records and widget fit their types (checklist 1, 14)", () => {
  it("backfill writes nothing when the summaries are up to date (no write on a plain open)", () => {
    const records = add([], { title: "Walk" });
    expect(Logic.backfillOps(records, TODAY, NONE)).toEqual([]);
  });

  it("the widget records pass the shell's widget type, light and dark", () => {
    for (const widget of Logic.widgetRecords()) {
      expect(schemaProblem(widget.key, widget.value)).toBeNull();
      expect(schemaProblem(widget.key, widget.fallback)).toBeNull();
      expect(widget.value.sources.day.record).toBe("day:{today}");
      expect(JSON.stringify(widget.value)).toContain("\"dark\"");
    }
  });

  it("the page and tools.js hold the same ProgressLogic", () => {
    expect(html.includes(logicBlock())).toBe(true);
  });

  it("the basic preset is the founder's picks", () => {
    const basic = Logic.settingsFrom(null);
    expect(basic).toMatchObject({ cap: 3, counts: "one", unfinished: "ask", visual: "ring", streak: "hide", logYesterday: true, review: true, reviewTime: "21:00" });
    const accent = manifest.settings.entries.find(function isAccent(entry: Value) {
      return entry.key === "accent.colour";
    });
    expect(accent.default).toBe("#F26522");
  });
});
