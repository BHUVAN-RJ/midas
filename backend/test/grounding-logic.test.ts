// Grounding's behaviour through its voice tools and shared logic (staging round, founder 2026-12-18/19:
// breathing and grounding activities with haptics on every phase, holds in with a note, optional
// 0-10 after, delete means hide). sidekicks/grounding/tools.js is loaded the way the phone loads it.
// Checks what the Sidekick does, never how it looks.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadToolsScript } from "../scripts/bundle-tools.mjs";

const folder = new URL("../../sidekicks/grounding/", import.meta.url);
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const logic = tools.logic;

const NOW = "2026-12-19T18:00:00.000Z";

type Value = Record<string, unknown>;
type Record_ = { key: string; value: Value };
type Op = { op: string; key: string; value?: Value };
type Answer = { ops?: Op[]; refused?: string; result: { text: string } };
type Step = { word: string; feel: string; pose: string; ms: number };
type Plan = { exercise: string; kind: string; steps: Step[]; items: unknown[]; rounds: number; cycleMs: number; totalMs: number; holdNote: string; haptics: boolean };
type Tap = { at: number; style: string; intensity: number };

function session(id: string, exercise: string, startedAt: string, extra: Value = {}): Record_ {
  return { key: "session:" + id, value: { $type: "grounding.session", exercise, startedAt, endedAt: startedAt, seconds: 120, ...extra } };
}

function withSettings(records: Record_[], values: Value): Record_[] {
  return [...records, { key: "settings:self", value: { $type: "grounding.settings", ...values } }];
}

function call(tool: string, input: Value, records: Record_[]): Answer {
  return tools.handlers[tool](input, records, NOW);
}

function setOf(answer: Answer, prefix: string): Op | undefined {
  return (answer.ops ?? []).find(function isSetWithPrefix(change) {
    return change.op === "set" && change.key.startsWith(prefix);
  });
}

const HISTORY = [session("a", "box", "2026-12-17T03:00:00.000Z"), session("b", "sigh", "2026-12-18T16:00:00.000Z")];

describe("start: what jess starts", () => {
  it("starts the named exercise on the next open", () => {
    const answer = call("start", { exercise: "box breathing" }, HISTORY);
    expect(answer.refused).toBeUndefined();
    expect(setOf(answer, "start:")?.value).toMatchObject({ exercise: "box", requestedAt: NOW });
  });

  it("with no exercise named, starts the last one done", () => {
    const answer = call("start", { exercise: null }, HISTORY);
    expect(setOf(answer, "start:")?.value).toMatchObject({ exercise: "sigh" });
  });

  it("with a fixed Start Begins setting, starts that one instead", () => {
    const answer = call("start", { exercise: null }, withSettings(HISTORY, { "exercise.default": "body" }));
    expect(setOf(answer, "start:")?.value).toMatchObject({ exercise: "body" });
  });

  it("refuses an exercise it does not have", () => {
    expect(call("start", { exercise: "juggling" }, HISTORY).refused).toBeTruthy();
  });

  it("the page runs a voice start only while it is fresh", () => {
    const asked = [{ key: "start:self", value: { $type: "grounding.start", exercise: "pmr", requestedAt: "2026-12-19T17:55:00.000Z" } }];
    expect(logic.pendingStart(asked, NOW)).toBe("pmr");
    expect(logic.pendingStart(asked, "2026-12-19T19:00:00.000Z")).toBeNull();
  });
});

describe("log and rate: sessions and the optional 0-10", () => {
  it("logs a session with its length and rating", () => {
    const answer = call("log", { exercise: "cyclic sigh", minutes: 2, rating: 3 }, HISTORY);
    expect(setOf(answer, "session:")?.value).toMatchObject({ exercise: "sigh", seconds: 120, rating: 3, endedAt: NOW });
  });

  it("refuses a session under 15 seconds and a rating outside 0-10", () => {
    expect(call("log", { exercise: "box", seconds: 5 }, HISTORY).refused).toBeTruthy();
    expect(call("log", { exercise: "box", minutes: 1, rating: 11 }, HISTORY).refused).toBeTruthy();
  });

  it("rates the latest session, or the one named, and keeps a note", () => {
    const latest = call("rate", { rating: 2, note: null, key: null }, HISTORY);
    expect(setOf(latest, "session:")).toMatchObject({ key: "session:b", value: { rating: 2 } });
    const named = call("rate", { rating: null, note: "on the train", key: "session:a" }, HISTORY);
    expect(setOf(named, "session:")).toMatchObject({ key: "session:a", value: { note: "on the train" } });
    expect((setOf(named, "session:")?.value as Value).rating).toBeUndefined();
  });

  it("the last one done becomes what Start begins", () => {
    const answer = call("log", { exercise: "butterfly", minutes: 1, rating: null }, HISTORY);
    const after = logic.recordsAfter(HISTORY, answer.ops ?? []);
    expect(logic.view(after, NOW).start.exercise).toBe("butterfly");
  });
});

describe("remove: delete means hide (founder, 2026-11-28)", () => {
  it("keeps the session in a hidden: record before it leaves, and Undo brings it back", () => {
    const answer = call("remove", { key: "session:a" }, HISTORY);
    const ops = answer.ops ?? [];
    const hiddenIndex = ops.findIndex(function isHidden(change) {
      return change.op === "set" && change.key.startsWith("hidden:");
    });
    const deleteIndex = ops.findIndex(function isDelete(change) {
      return change.op === "delete" && change.key === "session:a";
    });
    expect(hiddenIndex).toBeGreaterThanOrEqual(0);
    expect(deleteIndex).toBeGreaterThan(hiddenIndex);
    expect(ops[hiddenIndex].value).toMatchObject({ key: "session:a", value: HISTORY[0].value });
    const after = logic.recordsAfter(HISTORY, ops);
    const undone = logic.recordsAfter(after, logic.undoOps(HISTORY, ops));
    const keys = undone.map(function keyOf(record: Record_) {
      return record.key;
    });
    expect(keys).toContain("session:a");
    expect(keys.some(function isHiddenKey(key: string) {
      return key.startsWith("hidden:");
    })).toBe(false);
  });
});

describe("every activity runs (founder, 2026-12-19: more activities, not only breathing)", () => {
  it("each activity has steps or items, and every session id is a stored exercise", () => {
    const stored: string[] = manifest.types["session:"].schema.properties.exercise.enum;
    expect(logic.ACTIVITIES.length).toBeGreaterThanOrEqual(10);
    for (const activity of logic.ACTIVITIES) {
      const plan: Plan = logic.sessionPlan([], activity.id);
      expect(plan.exercise, activity.id).toBe(activity.id);
      expect(stored, activity.id).toContain(activity.id);
      if (plan.kind === "taps") {
        expect(plan.items.length, activity.id).toBeGreaterThan(0);
      } else {
        expect(plan.totalMs, activity.id).toBeGreaterThan(0);
        expect(logic.hapticPattern(plan, 0).length, activity.id).toBeGreaterThanOrEqual(plan.steps.length);
      }
    }
  });

  it("box and 4-7-8 hold the breath and say the hold note; paced breathing does not", () => {
    const box: Plan = logic.sessionPlan([], "box");
    const holds = box.steps.filter(function isHold(step) {
      return step.feel === "hold";
    });
    expect(holds.length).toBe(2);
    expect(box.holdNote.length).toBeGreaterThan(0);
    expect(logic.sessionPlan([], "paced").holdNote).toBe("");
    expect(logic.sessionPlan([], "478").rounds).toBe(4);
  });
});

describe("pace, length and vibration change the exercise", () => {
  it("a slower pace makes every breath longer, and the length sets how many", () => {
    const usual: Plan = logic.sessionPlan([], "paced");
    const slower: Plan = logic.sessionPlan(withSettings([], { "breath.pace": "slower" }), "paced");
    expect(slower.cycleMs).toBeGreaterThan(usual.cycleMs);
    const short: Plan = logic.sessionPlan(withSettings([], { "session.minutes": "1" }), "paced");
    expect(short.totalMs).toBeLessThan(usual.totalMs);
    expect(Math.abs(short.totalMs - 60000)).toBeLessThanOrEqual(usual.cycleMs);
  });

  it("vibration off sends no taps", () => {
    const off: Plan = logic.sessionPlan(withSettings([], { "haptics.mode": "off" }), "paced");
    expect(logic.hapticPattern(off, 0)).toEqual([]);
  });
});

describe("haptics follow the picture (contract: haptics.play pattern)", () => {
  it("every step starts with a tap at the moment it starts, in order", () => {
    const plan: Plan = logic.sessionPlan([], "sigh");
    const pattern: Tap[] = logic.hapticPattern(plan, 0);
    let startMs = 0;
    for (let round = 0; round < 2; round += 1) {
      for (const step of plan.steps) {
        const atStart = pattern.some(function startsHere(tap) {
          return tap.at === startMs;
        });
        expect(atStart, `${step.word} at ${startMs}`).toBe(true);
        startMs += step.ms;
      }
    }
    for (let index = 1; index < pattern.length; index += 1) {
      expect(pattern[index].at).toBeGreaterThanOrEqual(pattern[index - 1].at);
    }
  });

  it("a resume plays only what is left, counted from the resume", () => {
    const plan: Plan = logic.sessionPlan([], "paced");
    const all: Tap[] = logic.hapticPattern(plan, 0);
    const fromHalf: Tap[] = logic.hapticPattern(plan, plan.totalMs / 2);
    expect(fromHalf.length).toBeLessThan(all.length);
    expect(fromHalf[0].at).toBeGreaterThanOrEqual(0);
    expect(fromHalf[0].at).toBeLessThan(plan.cycleMs);
  });

  it("the step at a time is the one the taps mark", () => {
    const plan: Plan = logic.sessionPlan([], "box");
    expect(logic.phaseAt(plan, 0).phase.feel).toBe("in");
    expect(logic.phaseAt(plan, plan.steps[0].ms).phase.feel).toBe("hold");
    expect(logic.phaseAt(plan, plan.cycleMs).round).toBe(1);
    expect(logic.phaseAt(plan, plan.totalMs).done).toBe(true);
  });
});

describe("the widget shows what Start begins", () => {
  it("its glance names the exercise Start begins", () => {
    const glance = logic.glance(HISTORY, NOW);
    expect(glance.items[0].title).toBe("Cyclic Sigh");
    expect(logic.widgetRecord().small).toBeTruthy();
  });
});
