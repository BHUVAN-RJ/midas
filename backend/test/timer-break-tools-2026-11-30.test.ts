// Timer's pomodoro break buttons are tools (founder, 2026-11-30, pick 8; CLAUDE.md "Every Sidekick
// is agent-connected"): Start Break, Skip (Focus once the break is over) and Stop between focus
// rounds. The page keeps the pomodoro in pomodoro:self; the tools work on that record, and refuse
// where the page would not show the button (no pomodoro, or a timer running).
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/timer/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

const NOW = "2026-11-30T18:00:00.000Z";
const NOW_MS = Date.parse(NOW);

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string; [field: string]: unknown } };

function minutesFromNow(minutes: number) {
  return new Date(NOW_MS + minutes * 60000).toISOString();
}

function track(): Records {
  return [{ key: "track:cal", value: { $type: "timer.track", title: "Calculus", emoji: "📐", color: "#E8590C", order: 0, createdAt: "2026-11-01T00:00:00.000Z" } }];
}

// A 25 minute focus on Calculus that ended at its zero 2 minutes ago
function focusEnded(round: number): Records {
  const records = track();
  records.push({ key: "session:f1", value: { $type: "timer.session", trackId: "cal", title: "Calculus", mode: "pomodoro", plannedSec: 1500, startedAt: minutesFromNow(-27), endedAt: minutesFromNow(-2), durationSec: 1500, pausedSec: 0, dayKey: "2026-11-30", timeZone: "America/Los_Angeles", source: "timer" } });
  records.push({ key: "pomodoro:self", value: { $type: "timer.pomodoro", round: round, trackId: "cal" } });
  return records;
}

// The same focus still running with 10 minutes left
function focusRunning(): Records {
  const records = track();
  records.push({ key: "session:f1", value: { $type: "timer.session", trackId: "cal", title: "Calculus", mode: "pomodoro", plannedSec: 1500, startedAt: minutesFromNow(-15), endsAt: minutesFromNow(10), pausedSec: 0, dayKey: "2026-11-30", timeZone: "America/Los_Angeles", source: "timer" } });
  records.push({ key: "pomodoro:self", value: { $type: "timer.pomodoro", round: 1, trackId: "cal" } });
  return records;
}

function call(verb: string, records: Records, input: Value = {}): Outcome {
  return JSON.parse(JSON.stringify(tools.handlers[verb](input, records, NOW)));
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

function deletes(outcome: Outcome, key: string): boolean {
  return (outcome.ops || []).some(function isDelete(op) {
    return op.key === key && op.op === "delete";
  });
}

function newSessions(outcome: Outcome): Value[] {
  const found: Value[] = [];
  for (const op of outcome.ops || []) {
    if (op.op === "set" && op.key.startsWith("session:") && op.key !== "session:f1") {
      found.push(op.value as Value);
    }
  }
  return found;
}

function expectValidOps(outcome: Outcome) {
  for (const op of outcome.ops || []) {
    if (op.op !== "set") {
      continue;
    }
    const stamped = MidasRecordSchema.stampType(manifest.types, op.key, op.value);
    expect(MidasRecordSchema.checkRecord(manifest.types, op.key, stamped), op.key).toBeNull();
  }
}

function toolNamed(name: string) {
  return manifest.agent.tools.find(function isNamed(tool: { name: string }) {
    return tool.name === name;
  });
}

describe("Timer break buttons as tools", () => {
  it("each break button has a tool naming it and a handler", () => {
    const buttons: Record<string, string> = { "timer.start_break": "start-break", "timer.skip_break": "skip-break", "timer.end_pomodoro": "end-pomodoro" };
    for (const name of Object.keys(buttons)) {
      const tool = toolNamed(name);
      expect(tool, name).toBeDefined();
      expect(tool._meta["midas/page-actions"]).toContain(buttons[name]);
      expect(html).toContain(`data-action="${buttons[name]}"`);
      expect(typeof tools.handlers[name.slice("timer.".length)]).toBe("function");
    }
  });

  it("start_break starts the short break after a focus ends", () => {
    const outcome = call("start_break", focusEnded(1));
    expect(outcome.refused).toBeUndefined();
    expectValidOps(outcome);
    const pomo = written(outcome, "pomodoro:self")!;
    expect(pomo.breakEndsAt).toBe(minutesFromNow(5));
    expect(pomo.awaitingBreak).toBeUndefined();
    expect(pomo.round).toBe(1);
  });

  it("the last round of a set gets the long break", () => {
    const pomo = written(call("start_break", focusEnded(4)), "pomodoro:self")!;
    expect(pomo.breakEndsAt).toBe(minutesFromNow(15));
  });

  it("a focus that ended while nobody looked is saved at its zero and its break can start", () => {
    const records = focusRunning();
    const running = records[1].value;
    running.startedAt = minutesFromNow(-30);
    running.endsAt = minutesFromNow(-5);
    const outcome = call("start_break", records);
    expect(outcome.refused).toBeUndefined();
    expect(written(outcome, "session:f1")?.endedAt).toBe(minutesFromNow(-5));
    expect(written(outcome, "pomodoro:self")?.breakEndsAt).toBe(minutesFromNow(5));
  });

  it("start_break refuses while a focus runs, with no pomodoro, and once the break runs", () => {
    expect(call("start_break", focusRunning()).refused).toBe("no-break-waiting");
    expect(call("start_break", track()).refused).toBe("no-break-waiting");
    const onBreak = focusEnded(1);
    onBreak[2].value.breakEndsAt = minutesFromNow(3);
    onBreak[2].value.breakSec = 300;
    expect(call("start_break", onBreak).refused).toBe("no-break-waiting");
  });

  it("skip_break starts the next focus round on the same track", () => {
    const outcome = call("skip_break", focusEnded(1));
    expect(outcome.refused).toBeUndefined();
    expectValidOps(outcome);
    const started = newSessions(outcome);
    expect(started.length).toBe(1);
    expect(started[0].mode).toBe("pomodoro");
    expect(started[0].trackId).toBe("cal");
    expect(started[0].plannedSec).toBe(25 * 60);
    expect(started[0].endedAt).toBeUndefined();
    const pomo = written(outcome, "pomodoro:self")!;
    expect(pomo.round).toBe(2);
    expect(pomo.awaitingBreak).toBeUndefined();
    expect(pomo.breakEndsAt).toBeUndefined();
    expect(written(outcome, "running:self")?.title).toBe("Calculus");
  });

  it("skip_break also starts the next focus once the break is over", () => {
    const over = focusEnded(2);
    over[2].value.breakOver = true;
    const outcome = call("skip_break", over);
    expect(newSessions(outcome).length).toBe(1);
    expect(written(outcome, "pomodoro:self")?.round).toBe(3);
  });

  it("end_pomodoro ends the pomodoro between rounds and saves no time", () => {
    const outcome = call("end_pomodoro", focusEnded(1));
    expect(outcome.refused).toBeUndefined();
    expect(deletes(outcome, "pomodoro:self")).toBe(true);
    expect(newSessions(outcome).length).toBe(0);
  });

  it("skip_break and end_pomodoro refuse while a focus runs or with no pomodoro", () => {
    expect(call("skip_break", focusRunning()).refused).toBe("no-break");
    expect(call("end_pomodoro", focusRunning()).refused).toBe("no-break");
    expect(call("skip_break", track()).refused).toBe("no-break");
    expect(call("end_pomodoro", track()).refused).toBe("no-break");
  });

  it("starting a pomodoro by voice keeps its round; Stop on a focus ends the pomodoro", () => {
    const started = call("start", track(), { track: "Calculus", mode: "pomodoro", minutes: null });
    expectValidOps(started);
    expect(written(started, "pomodoro:self")?.round).toBe(1);
    const stopped = call("stop", focusRunning(), { at: null });
    expect(deletes(stopped, "pomodoro:self")).toBe(true);
  });
});
