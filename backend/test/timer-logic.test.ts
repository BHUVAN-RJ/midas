// The Timer Sidekick's pure code (TimerLogic, the block index.html and tools.js share), run in Node.
// Founder go, 2026-11-28: the basic study timer of docs/primitives/study-timer/. These pin what the
// records mean, because Daily Progress reads session: and track: (shape agreed 2026-11-28) and the
// shell's notification engine reads reminder:timer-<sessionId>.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";

const folder = new URL("../../sidekicks/timer/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const BEGIN = "/* copied from index.html: begin */";
const END = "/* copied from index.html: end */";

type Value = Record<string, unknown>;
type Entry = { key: string; value: Value };

function loadLogic() {
  const block = html.slice(html.indexOf(BEGIN), html.indexOf(END) + END.length);
  const sandbox: Value = {};
  vm.createContext(sandbox);
  vm.runInContext(block + "\n;globalThis.__logic = TimerLogic;", sandbox);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return sandbox.__logic as any;
}

const Logic = loadLogic();
const BASIC = Logic.settingsFrom(null);

function at(localTime: string) {
  return Date.parse(localTime + "-08:00");
}

function schemaProblem(key: string, value: Value) {
  const ownPrefix = Object.keys(manifest.types).some(function isOwnPrefix(prefix) {
    return key.startsWith(prefix);
  });
  const types = ownPrefix ? manifest.types : MidasShellTypes;
  const stamped = MidasRecordSchema.stampType(types, key, value);
  return MidasRecordSchema.checkRecord(types, key, stamped);
}

function runningCountdown(startLocal: string, minutes: number): Value {
  return Logic.newSession(null, "countdown", minutes, at(startLocal), BASIC, "America/Los_Angeles");
}

function sumDurations(parts: Entry[]) {
  let sum = 0;
  for (const part of parts) {
    sum += part.value.durationSec as number;
  }
  return sum;
}

describe("Timer logic: time comes from the clock", () => {
  it("elapsed time is now minus start minus pauses, also while paused", () => {
    const session = runningCountdown("2026-11-28T10:00:00", 45);
    const paused = Logic.paused(session, at("2026-11-28T10:20:00"));
    expect(Logic.elapsedSec(paused, at("2026-11-28T10:30:00"))).toBe(20 * 60);
    const resumed = Logic.resumed(paused, at("2026-11-28T10:30:00"));
    expect(resumed.pausedSec).toBe(600);
    expect(Logic.elapsedSec(resumed, at("2026-11-28T10:40:00"))).toBe(30 * 60);
    // Resuming moves the end by the pause, so the end alert moves with it
    expect(resumed.endsAt).toBe(new Date(at("2026-11-28T10:55:00")).toISOString());
  });

  it("+5 in overtime adds 5 minutes from now, not from the old zero", () => {
    const session = runningCountdown("2026-11-28T10:00:00", 25);
    const later = at("2026-11-28T10:35:00");
    expect(Logic.leftSec(session, later)).toBe(-600);
    const extended = Logic.extended(session, 5, later);
    expect(Logic.leftSec(extended, later)).toBe(300);
  });
});

describe("Timer logic: stopping", () => {
  it("a stop under 10 seconds is not saved", () => {
    const session = runningCountdown("2026-11-28T10:00:00", 25);
    const result = Logic.stopped("session:a", session, at("2026-11-28T10:00:08"), BASIC);
    expect(result.tooShort).toBe(true);
    expect(result.records).toEqual([]);
  });

  it("a stopped session has endedAt and durationSec, and passes its type", () => {
    const session = runningCountdown("2026-11-28T10:00:00", 25);
    const result = Logic.stopped("session:a", session, at("2026-11-28T10:30:00"), BASIC);
    expect(result.records.length).toBe(1);
    const saved = result.records[0];
    expect(saved.key).toBe("session:a");
    expect(saved.value.durationSec).toBe(1800);
    expect(saved.value.dayKey).toBe("2026-11-28");
    expect(saved.value.endsAt).toBeUndefined();
    expect(schemaProblem(saved.key, saved.value)).toBeNull();
  });

  it("a session over midnight is saved once per day, the time adding up", () => {
    const session = runningCountdown("2026-11-28T23:30:00", 120);
    const result = Logic.stopped("session:a", session, at("2026-11-29T00:45:00"), BASIC);
    expect(result.records.map(function keyOf(entry: Entry) { return entry.key; })).toEqual(["session:a", "session:a-1"]);
    expect(result.records[0].value.dayKey).toBe("2026-11-28");
    expect(result.records[0].value.durationSec).toBe(1800);
    expect(result.records[1].value.dayKey).toBe("2026-11-29");
    expect(sumDurations(result.records)).toBe(75 * 60);
  });

  it("with the day starting at 4 AM, 1 AM still counts for the day before", () => {
    const nightOwl = Logic.settingsFrom({ dayStarts: "04:00" });
    const session = Logic.newSession(null, "stopwatch", 0, at("2026-11-28T23:30:00"), nightOwl, "America/Los_Angeles");
    const result = Logic.stopped("session:a", session, at("2026-11-29T01:00:00"), nightOwl);
    expect(result.records.length).toBe(1);
    expect(result.records[0].value.dayKey).toBe("2026-11-28");
  });
});

describe("Timer logic: totals and goals", () => {
  it("today's total counts stopped sessions and the running one, not deleted ones", () => {
    const now = at("2026-11-28T12:00:00");
    const done = Logic.stopped("session:a", runningCountdown("2026-11-28T09:00:00", 60), at("2026-11-28T10:00:00"), BASIC).records[0];
    const deleted = { key: "session:b", value: { ...done.value, deletedAt: new Date(now).toISOString() } };
    const running = { key: "session:c", value: runningCountdown("2026-11-28T11:30:00", 60) };
    const totals = Logic.dayTotals([done, deleted, running], "2026-11-28", now, BASIC);
    expect(totals.sec).toBe(3600 + 1800);
  });

  it("a weekly goal counts the whole week, a daily goal today only", () => {
    const track = { key: "track:t", value: Logic.newTrack({ title: "Physics", goalMin: 120, goalPer: "week" }, at("2026-11-23T08:00:00"), 0) };
    const monday = Logic.newSession(track, "stopwatch", 0, at("2026-11-23T09:00:00"), BASIC, "America/Los_Angeles");
    const saturday = Logic.newSession(track, "stopwatch", 0, at("2026-11-28T09:00:00"), BASIC, "America/Los_Angeles");
    const records = [
      track,
      Logic.stopped("session:m", monday, at("2026-11-23T10:00:00"), BASIC).records[0],
      Logic.stopped("session:s", saturday, at("2026-11-28T09:30:00"), BASIC).records[0],
    ];
    const now = at("2026-11-28T12:00:00");
    expect(Logic.goalPeriodSec(records, track, now, BASIC)).toBe(5400);
    const daily = { key: "track:t", value: { ...track.value, goalPer: "day" } };
    expect(Logic.goalPeriodSec(records, daily, now, BASIC)).toBe(1800);
  });
});

describe("Timer logic: outside records follow the sessions", () => {
  it("a running countdown has an end alert without Snooze, a mirror and today's total", () => {
    const now = at("2026-11-28T10:05:00");
    const records = [{ key: "session:a", value: runningCountdown("2026-11-28T10:00:00", 25) }];
    const ops = Logic.outsideOps(records, now, BASIC);
    const byKey: Record<string, Value> = {};
    for (const op of ops) {
      expect(op.op).toBe("set");
      expect(schemaProblem(op.key, op.value)).toBeNull();
      byKey[op.key] = op.value;
    }
    const alert = byKey["reminder:timer-a"];
    expect(alert.at).toBe(new Date(at("2026-11-28T10:25:00")).toISOString());
    expect(alert.reminderType).toBe("timeSensitive");
    expect(alert.snoozeMinutes).toBe(0);
    expect(byKey["running:self"].endsAt).toBe(alert.at);
    expect(byKey["total:2026-11-28"].sec).toBe(300);
  });

  it("pausing or stopping removes the end alert; alerts off writes none", () => {
    const now = at("2026-11-28T10:05:00");
    const session = runningCountdown("2026-11-28T10:00:00", 25);
    const alertRecord = { key: "reminder:timer-a", value: Logic.alertFor(session, BASIC) };
    const paused = [{ key: "session:a", value: Logic.paused(session, now) }, alertRecord];
    const pausedOps = Logic.outsideOps(paused, now, BASIC);
    expect(pausedOps).toContainEqual({ op: "delete", key: "reminder:timer-a" });
    const stopped = [Logic.stopped("session:a", session, now, BASIC).records[0], alertRecord, { key: "running:self", value: {} }];
    const stoppedOps = Logic.outsideOps(stopped, now, BASIC);
    expect(stoppedOps).toContainEqual({ op: "delete", key: "reminder:timer-a" });
    expect(stoppedOps).toContainEqual({ op: "delete", key: "running:self" });
    const quiet = Logic.settingsFrom({ endAlert: "off" });
    const quietOps = Logic.outsideOps([{ key: "session:a", value: session }], now, quiet);
    for (const op of quietOps) {
      expect(op.key.startsWith("reminder:")).toBe(false);
    }
  });

  it("a Pomodoro focus ends at zero even with Timer closed; a countdown keeps counting", () => {
    const later = at("2026-11-28T11:00:00");
    const focus = Logic.newSession(null, "pomodoro", 25, at("2026-11-28T10:00:00"), BASIC, "America/Los_Angeles");
    const ended = Logic.settled([{ key: "session:p", value: focus }], later, BASIC);
    expect(ended.length).toBe(1);
    expect(ended[0].value.durationSec).toBe(1500);
    const countdown = runningCountdown("2026-11-28T10:00:00", 25);
    expect(Logic.settled([{ key: "session:c", value: countdown }], later, BASIC)).toEqual([]);
    const stopAtZero = Logic.settingsFrom({ overtime: "stop" });
    expect(Logic.settled([{ key: "session:c", value: countdown }], later, stopAtZero)[0].value.durationSec).toBe(1500);
  });

  it("a timer left running past 4 hours asks Still Going?, once kept it does not", () => {
    const session = Logic.newSession(null, "stopwatch", 0, at("2026-11-28T08:00:00"), BASIC, "America/Los_Angeles");
    expect(Logic.forgotten([{ key: "session:a", value: session }], at("2026-11-28T11:00:00"), BASIC)).toBeNull();
    expect(Logic.forgotten([{ key: "session:a", value: session }], at("2026-11-28T12:30:00"), BASIC).key).toBe("session:a");
    const kept = { ...session, forgotKept: true };
    expect(Logic.forgotten([{ key: "session:a", value: kept }], at("2026-11-28T12:30:00"), BASIC)).toBeNull();
    const seen = { ...session, lastSeenAt: new Date(at("2026-11-28T09:15:00")).toISOString() };
    expect(Logic.forgottenStopMs(seen)).toBe(at("2026-11-28T09:15:00"));
  });

  it("the widget passes the shell's widget type", () => {
    expect(schemaProblem("widget:main", Logic.widgetRecord())).toBeNull();
  });
});

describe("Timer logic: settings", () => {
  it("an unknown or stale saved value falls back to the basic one", () => {
    const settings = Logic.settingsFrom({ face: "spiral", defaultMin: 45 });
    expect(settings.face).toBe("digits");
    expect(settings.defaultMin).toBe(45);
  });

  it("every preset is a valid settings record", () => {
    for (const name of Object.keys(Logic.PRESETS)) {
      expect(schemaProblem("settings:self", Logic.presetSettings(name)), name).toBeNull();
    }
  });
});
