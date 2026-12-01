// The Timer Sidekick's record types and voice tools (docs/primitives/study-timer/recipe.md section 3;
// jess router, founder 2026-10-21: every action a person can take in the page is a tool; founder
// go for the basic Timer, 2026-11-28). sidekicks/timer/tools.js is loaded the way the deploy gate
// and the phone load it; every tool is called on real-shaped records, and every record it would
// write is checked against manifest.json, as the shell's write gate checks it.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { checkBundleFiles } from "../scripts/bundle-tools.mjs";
import { copiedBlocks, loadToolsScript } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/timer/", import.meta.url);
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

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string; [field: string]: unknown } };

function minutesBefore(minutes: number) {
  return new Date(Date.parse(NOW) - minutes * 60000).toISOString();
}

function baseRecords(): Records {
  return [
    { key: "track:phy", value: { $type: "timer.track", title: "Physics", emoji: "🧪", color: "#2F6FEB", order: 0, goalMin: 60, goalPer: "day", createdAt: "2026-11-01T00:00:00.000Z" } },
    { key: "track:cal", value: { $type: "timer.track", title: "Calculus", emoji: "📐", color: "#E8590C", order: 1, createdAt: "2026-11-01T00:00:00.000Z" } },
    { key: "track:chm", value: { $type: "timer.track", title: "Chemistry", emoji: "🧪", color: "#2F9E6A", order: 2, createdAt: "2026-11-01T00:00:00.000Z" } },
    { key: "track:old", value: { $type: "timer.track", title: "Old Class", color: "#64748B", order: 3, createdAt: "2026-10-01T00:00:00.000Z", archivedAt: "2026-11-01T00:00:00.000Z" } },
    { key: "session:done", value: { $type: "timer.session", trackId: "phy", title: "Physics", mode: "countdown", plannedSec: 1800, startedAt: minutesBefore(90), endedAt: minutesBefore(60), durationSec: 1800, pausedSec: 0, dayKey: "2026-11-28", timeZone: "America/Los_Angeles", source: "timer" } },
  ];
}

function withRunning(fields: Value = {}): Records {
  const records = baseRecords();
  records.push({ key: "session:run", value: { $type: "timer.session", trackId: "cal", title: "Calculus", mode: "countdown", plannedSec: 2700, startedAt: minutesBefore(20), endsAt: new Date(Date.parse(NOW) + 25 * 60000).toISOString(), pausedSec: 0, dayKey: "2026-11-28", timeZone: "America/Los_Angeles", source: "timer", ...fields } });
  return records;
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

function call(verb: string, input: Value, records: Records = baseRecords(), now: string = NOW): Outcome {
  const outcome = tools.handlers[verb](input, deepFreeze(records), now);
  return JSON.parse(JSON.stringify(outcome));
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

function deleted(outcome: Outcome, key: string) {
  for (const op of outcome.ops || []) {
    if (op.key === key && op.op === "delete") {
      return true;
    }
  }
  return false;
}

function writtenWithPrefix(outcome: Outcome, prefix: string): Op[] {
  const found: Op[] = [];
  for (const op of outcome.ops || []) {
    if (op.op === "set" && op.key.startsWith(prefix)) {
      found.push(op);
    }
  }
  return found;
}

// Every record a tool writes must pass its type, as the shell's RecordWriter checks it
function expectValidOps(outcome: Outcome) {
  for (const op of outcome.ops || []) {
    if (op.op !== "set") {
      continue;
    }
    const stamped = MidasRecordSchema.stampType(manifest.types, op.key, op.value);
    expect(MidasRecordSchema.checkRecord(manifest.types, op.key, stamped), op.key).toBeNull();
  }
}

describe("Timer bundle", () => {
  it("passes the deploy gate: manifest, agent block, tools.js and the page together", () => {
    expect(checkBundleFiles(html, manifestText, "timer", toolsText).problems).toEqual([]);
  });

  it("has a handler for every tool and a tool for every handler", () => {
    const toolVerbs: string[] = [];
    for (const tool of manifest.agent.tools) {
      toolVerbs.push(tool.name.slice("timer.".length));
    }
    expect(Object.keys(tools.handlers).sort()).toEqual(toolVerbs.sort());
  });

  it("carries the page's TimerLogic block", () => {
    const blocks = copiedBlocks(toolsText);
    // TimerLogic is one of the copied blocks, beside the settings engine (Timer joins the new repair line, founder 2026-11-30)
    const logicBlocks = blocks.filter(function isTimerLogicBlock(block: { text: string }) {
      return block.text.includes("var TimerLogic");
    });
    expect(logicBlocks.length).toBe(1);
    expect(html).toContain(logicBlocks[0].text);
  });
});

describe("timer.start", () => {
  it("starts a countdown for a named track with its end alert, mirror and total", () => {
    const outcome = call("start", { track: "phys", minutes: 45, mode: null });
    expect(outcome.refused).toBeUndefined();
    expectValidOps(outcome);
    const sessions = writtenWithPrefix(outcome, "session:");
    expect(sessions.length).toBe(1);
    const session = sessions[0].value as Value;
    expect(session.trackId).toBe("phy");
    expect(session.mode).toBe("countdown");
    expect(session.plannedSec).toBe(2700);
    expect(session.endedAt).toBeUndefined();
    const alert = written(outcome, "reminder:timer-" + sessions[0].key.slice("session:".length));
    expect(alert?.at).toBe(new Date(Date.parse(NOW) + 45 * 60000).toISOString());
    expect(alert?.snoozeMinutes).toBe(0);
    expect(written(outcome, "running:self")?.title).toBe("Physics");
  });

  it("stops and saves the running one first: one timer at a time", () => {
    const records = withRunning();
    records.push({ key: "reminder:timer-run", value: { $type: "timer.end", title: "Calculus", at: new Date(Date.parse(NOW) + 25 * 60000).toISOString(), timeZone: "America/Los_Angeles", reminderType: "timeSensitive", snoozeMinutes: 0 } });
    const outcome = call("start", { track: null, minutes: null, mode: "stopwatch" }, records);
    expectValidOps(outcome);
    const stopped = written(outcome, "session:run");
    expect(stopped?.durationSec).toBe(1200);
    expect(deleted(outcome, "reminder:timer-run")).toBe(true);
  });

  it("an unknown track name becomes a new track; a name two tracks share is asked", () => {
    const created = call("start", { track: "Spanish", minutes: null, mode: null });
    expectValidOps(created);
    expect(writtenWithPrefix(created, "track:").length).toBe(1);
    const ambiguous = call("start", { track: "c", minutes: null, mode: null });
    expect(ambiguous.refused).toBe("ambiguous");
  });

  it("refuses a length the page does not offer", () => {
    expect(call("start", { track: null, minutes: 0, mode: null }).refused).toBe("bad-length");
    expect(call("start", { track: null, minutes: 601, mode: null }).refused).toBe("bad-length");
  });
});

describe("timer.pause, resume, extend, stop", () => {
  it("pause writes pausedAt and removes the end alert; resume moves the end", () => {
    const paused = call("pause", {}, withRunning());
    expectValidOps(paused);
    expect(written(paused, "session:run")?.pausedAt).toBe(NOW);
    const running = withRunning({ pausedAt: minutesBefore(10) });
    const resumed = call("resume", {}, running);
    expectValidOps(resumed);
    expect(written(resumed, "session:run")?.pausedSec).toBe(600);
    expect(written(resumed, "session:run")?.endsAt).toBe(new Date(Date.parse(NOW) + 35 * 60000).toISOString());
  });

  it("extend adds 5 at a time and refuses other steps", () => {
    const outcome = call("extend", { minutes: null }, withRunning());
    expect(written(outcome, "session:run")?.plannedSec).toBe(3000);
    expect(call("extend", { minutes: 7 }, withRunning()).refused).toBe("bad-length");
  });

  it("stop saves the time; 'I stopped at' saves the time up to then", () => {
    const now = call("stop", { at: null }, withRunning());
    expectValidOps(now);
    expect(written(now, "session:run")?.durationSec).toBe(1200);
    expect(written(now, "session:run")?.endedAt).toBe(NOW);
    const earlier = call("stop", { at: minutesBefore(5) }, withRunning());
    expect(written(earlier, "session:run")?.durationSec).toBe(900);
    expect(call("stop", { at: minutesBefore(30) }, withRunning()).refused).toBe("bad-time");
    expect(call("stop", { at: null }).refused).toBe("nothing-running");
  });

  it("a Pomodoro focus that ended unseen is saved at its zero, not now", () => {
    const records = withRunning({ mode: "pomodoro", plannedSec: 600, endsAt: minutesBefore(10) });
    const outcome = call("stop", { at: null }, records);
    expect(outcome.refused).toBeUndefined();
    expect(written(outcome, "session:run")?.durationSec).toBe(600);
  });
});

describe("timer.status and timer.report", () => {
  it("status says what runs, what is left, and today's total", () => {
    const outcome = call("status", {}, withRunning());
    expect(outcome.result.text).toContain("Calculus");
    expect(outcome.result.text).toContain("25 min left");
    expect(outcome.result.todaySec).toBe(1800 + 1200);
  });

  it("report sums a day by track, and a week for one track", () => {
    const day = call("report", { period: "day", date: null, track: null }, withRunning());
    expect(day.result.totalSec).toBe(3000);
    const week = call("report", { period: "week", date: null, track: "Physics" }, withRunning());
    expect(week.result.totalSec).toBe(1800);
    expect(call("report", { period: "day", date: "tomorrow", track: null }).refused).toBe("bad-date");
  });
});

describe("timer.add_time, edit_session, delete_session, restore_session", () => {
  it("add_time logs a manual session ending now", () => {
    const outcome = call("add_time", { track: "Calculus", minutes: 30, start: null, note: "chapter 4" });
    expectValidOps(outcome);
    const session = writtenWithPrefix(outcome, "session:")[0].value as Value;
    expect(session.source).toBe("manual");
    expect(session.durationSec).toBe(1800);
    expect(session.endedAt).toBe(NOW);
    expect(session.note).toBe("chapter 4");
    expect(written(outcome, "total:2026-11-28")?.sec).toBe(3600);
  });

  it("add_time refuses time in the future", () => {
    expect(call("add_time", { track: null, minutes: 30, start: NOW, note: null }).refused).toBe("future");
  });

  it("edit_session changes the last session's length and track", () => {
    const outcome = call("edit_session", { session: null, track: "Calculus", minutes: 20, note: null });
    expectValidOps(outcome);
    const session = written(outcome, "session:done");
    expect(session?.durationSec).toBe(1200);
    expect(session?.trackId).toBe("cal");
    expect(session?.title).toBe("Calculus");
  });

  it("delete marks deletedAt (kept 30 days) and restore brings it back", () => {
    const removed = call("delete_session", { session: "done" });
    expect(written(removed, "session:done")?.deletedAt).toBe(NOW);
    expect(written(removed, "total:2026-11-28")?.sec).toBe(0);
    const records = baseRecords();
    records[4] = { key: "session:done", value: { ...records[4].value, deletedAt: NOW } };
    const restored = call("restore_session", { session: null }, records);
    expect(written(restored, "session:done")?.deletedAt).toBeUndefined();
  });
});

describe("tracks and settings", () => {
  it("track_add adds a track with a goal in 15-minute steps", () => {
    const outcome = call("track_add", { title: "Spanish", emoji: null, goal_minutes: 45, goal_per: "week" });
    expectValidOps(outcome);
    const track = writtenWithPrefix(outcome, "track:")[0].value as Value;
    expect(track.goalMin).toBe(45);
    expect(track.goalPer).toBe("week");
    expect(call("track_add", { title: "Spanish", emoji: null, goal_minutes: 40, goal_per: null }).refused).toBe("bad-goal");
    expect(call("track_add", { title: "physics", emoji: null, goal_minutes: null, goal_per: null }).refused).toBe("exists");
  });

  it("a rename rewrites the title copied on that track's sessions", () => {
    const outcome = call("track_edit", { track: "Physics", title: "Physics II", goal_minutes: null, goal_per: null });
    expectValidOps(outcome);
    expect(written(outcome, "track:phy")?.title).toBe("Physics II");
    expect(written(outcome, "session:done")?.title).toBe("Physics II");
  });

  it("archive keeps the track's time", () => {
    const outcome = call("track_archive", { track: "Physics" });
    expect(written(outcome, "track:phy")?.archivedAt).toBe(NOW);
    expect(written(outcome, "session:done")).toBeUndefined();
  });

  it("set_setting takes only the values the page offers", () => {
    const outcome = call("set_setting", { field: "endAlert", value: "alarm" });
    expectValidOps(outcome);
    expect(written(outcome, "settings:self")?.endAlert).toBe("alarm");
    const length = call("set_setting", { field: "defaultMin", value: "45" });
    expect(written(length, "settings:self")?.defaultMin).toBe(45);
    expect(call("set_setting", { field: "defaultMin", value: "33" }).refused).toBe("bad-value");
  });

  it("an end alert set to alarm makes the running timer's end an alarm", () => {
    const outcome = call("set_setting", { field: "endAlert", value: "alarm" }, withRunning());
    expect(written(outcome, "reminder:timer-run")?.reminderType).toBe("alarm");
  });

  it("apply_preset switches every option to the preset", () => {
    const outcome = call("apply_preset", { preset: "pomodoro" });
    expectValidOps(outcome);
    expect(written(outcome, "settings:self")?.startMode).toBe("pomodoro");
    expect(written(outcome, "settings:self")?.preset).toBe("pomodoro");
  });
});

describe("timer.keep_going", () => {
  it("Keep answers Still Going? only for a timer left running past the setting", () => {
    expect(call("keep_going", {}, withRunning()).refused).toBe("not-asked");
    const forgotten = withRunning({ mode: "stopwatch", plannedSec: undefined, endsAt: undefined, startedAt: minutesBefore(5 * 60) });
    const outcome = call("keep_going", {}, forgotten);
    expectValidOps(outcome);
    expect(written(outcome, "session:run")?.forgotKept).toBe(true);
  });
});

describe("context for jess", () => {
  it("names live tracks and what is running, nothing else", () => {
    const context = tools.context(deepFreeze(withRunning()), NOW);
    expect(context.tracks).toEqual(["Physics", "Calculus", "Chemistry"]);
    expect(context.running.title).toBe("Calculus");
    expect(context.running.minutesLeft).toBe(25);
    expect(context.todayMinutes).toBe(50);
  });
});
