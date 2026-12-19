// Journal's own behaviour (staging round, founder 2026-12-18/19): the 4 AM day, entries of any
// length split across records and never cut, every answer of a guided entry kept, delete means
// hide, questions the person edits, On This Day, Look Back, and no tool or widget that gives back
// a word of what was written (no AI anywhere). Behaviour only: no wording, colours or counts a
// person can change. Days and times are built with the machine's own clock, so it passes in any
// time zone.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";
import { loadToolsScript } from "../scripts/bundle-tools.mjs";

const SIDEKICK_ID = "journal";
const folder = new URL(`../../sidekicks/${SIDEKICK_ID}/`, import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;
const logic = tools.logic;
const allTypes = { ...manifest.types, ...MidasShellTypes };
const RECORD_LIMIT_BYTES = 64 * 1024;

type Record = { key: string; value: { [field: string]: unknown } };
type Op = { op: string; key: string; value?: { [field: string]: unknown } };
type Answer = { ops?: Op[]; refused?: string; result: { text: string } };

// A wall-clock time on this machine, as the page's now
function localIso(year: number, monthIndex: number, day: number, hour: number, minute: number): string {
  const local = new Date(year, monthIndex, day, hour, minute);
  return local.toISOString();
}

const EVENING = localIso(2026, 11, 19, 21, 0);

function run(verb: string, input: object, records: Record[], now: string = EVENING): Answer {
  return tools.handlers[verb](input, records, now);
}

function apply(records: Record[], answer: Answer): Record[] {
  expect(answer.refused, answer.result.text).toBeUndefined();
  return logic.recordsAfter(records, answer.ops ?? []);
}

function writeProblem(key: string, value: unknown): string | null {
  const stamped = MidasRecordSchema.stampType(allTypes, key, value);
  return MidasRecordSchema.checkRecord(allTypes, key, stamped);
}

function answerRecords(records: Record[]): Record[] {
  return records.filter(function isAnswer(record) {
    return record.key.startsWith("answer:");
  });
}

describe("journal: which day an entry belongs to", () => {
  it("an entry before 4 AM belongs to the day before; one after it to the new day", () => {
    const lateNight = localIso(2026, 11, 20, 2, 30);
    const morning = localIso(2026, 11, 20, 4, 30);
    const night = apply([], run("write", { day: null, set: null, question: "went-well", text: "Late.", replace: true }, [], lateNight));
    const day = apply([], run("write", { day: null, set: null, question: "went-well", text: "Early.", replace: true }, [], morning));
    expect(answerRecords(night)[0].value.day).toBe("2026-12-19");
    expect(answerRecords(day)[0].value.day).toBe("2026-12-20");
  });

  it("day.start midnight moves the 2:30 AM entry to the new day", () => {
    const lateNight = localIso(2026, 11, 20, 2, 30);
    const settings = { key: "settings:self", value: { "day.start": "midnight" } };
    const records = apply([settings], run("write", { day: null, set: null, question: "went-well", text: "Late.", replace: true }, [settings], lateNight));
    expect(answerRecords(records)[0].value.day).toBe("2026-12-20");
  });

  it("writes yesterday and past days, and refuses a day still ahead", () => {
    const yesterday = apply([], run("write", { day: "yesterday", set: null, question: null, text: "Forgot to write.", replace: false }, []));
    expect(answerRecords(yesterday)[0].value.day).toBe("2026-12-18");
    const ahead = run("write", { day: "2026-12-25", set: null, question: null, text: "Not yet.", replace: false }, []);
    expect(ahead.refused).toBeTruthy();
  });
});

describe("journal: nothing written is lost", () => {
  it("keeps every answer of the evening questions, each in its own record", () => {
    let records: Record[] = [];
    for (const question of logic.questionsOf([], "evening")) {
      records = apply(records, run("write", { day: null, set: "evening", question: question.id, text: "Answer to " + question.id, replace: true }, records));
    }
    const entry = logic.entryFor(records, "2026-12-19", "2026-12-19");
    expect(entry.sets.evening.length).toBe(logic.questionsOf([], "evening").length);
    for (const answer of entry.sets.evening) {
      expect(answer.text).toBe("Answer to " + answer.questionId);
    }
  });

  it("splits a very long answer across records under 64 KB each and gives back every character", () => {
    const long = "Line with an emoji 😀 and é.\n".repeat(12000);
    const answer = run("write", { day: null, set: null, question: "went-well", text: long, replace: true }, []);
    const records = apply([], answer);
    for (const change of answer.ops ?? []) {
      if (change.op === "set") {
        const stamped = MidasRecordSchema.stampType(allTypes, change.key, change.value);
        expect(Buffer.byteLength(JSON.stringify(stamped)), change.key).toBeLessThan(RECORD_LIMIT_BYTES);
        expect(writeProblem(change.key, change.value), change.key).toBeNull();
      }
    }
    expect(records.filter(function isPiece(record) { return record.key.startsWith("more:"); }).length).toBeGreaterThan(0);
    expect(logic.fullText(records, "answer:2026-12-19-evening-went-well")).toBe(long);
  });

  it("a long answer made short again leaves no old pieces behind", () => {
    const long = "x".repeat(150000);
    let records = apply([], run("write", { day: null, set: null, question: "went-well", text: long, replace: true }, []));
    records = apply(records, run("write", { day: null, set: null, question: "went-well", text: "Short now.", replace: true }, records));
    expect(records.some(function isPiece(record) { return record.key.startsWith("more:"); })).toBe(false);
    expect(logic.fullText(records, "answer:2026-12-19-evening-went-well")).toBe("Short now.");
  });

  it("voice adds under what is there instead of replacing it", () => {
    let records = apply([], run("write", { day: null, set: null, question: "went well", text: "First.", replace: false }, []));
    records = apply(records, run("write", { day: null, set: null, question: "went well", text: "Second.", replace: false }, records));
    const text = logic.fullText(records, "answer:2026-12-19-evening-went-well");
    expect(text).toContain("First.");
    expect(text).toContain("Second.");
  });

  it("an answer under a question since removed stays editable", () => {
    let records = apply([], run("write", { day: null, set: null, question: "tomorrow", text: "Call home.", replace: true }, []));
    records = apply(records, run("remove_question", { set: "evening", question: "tomorrow" }, records));
    records = apply(records, run("write", { day: null, set: null, question: "tomorrow", text: "Call home at 9.", replace: true }, records));
    expect(logic.fullText(records, "answer:2026-12-19-evening-tomorrow")).toBe("Call home at 9.");
  });
});

describe("journal: delete means hide", () => {
  it("a deleted day goes to hidden: records first, and Undo puts it back", () => {
    const before = apply([], run("write", { day: null, set: null, question: "went-well", text: "Kept safe.", replace: true }, []));
    const answer = run("remove", { day: "2026-12-19", set: null }, before);
    const ops = answer.ops ?? [];
    const hideAt = ops.findIndex(function isHide(change) { return change.op === "set" && change.key.startsWith("hidden:"); });
    const deleteAt = ops.findIndex(function isDelete(change) { return change.op === "delete" && change.key.startsWith("answer:"); });
    expect(hideAt).toBeGreaterThanOrEqual(0);
    expect(hideAt).toBeLessThan(deleteAt);
    const after = logic.recordsAfter(before, ops);
    expect(logic.daysWritten(after)).toEqual([]);
    const restored = logic.recordsAfter(after, logic.undoOps(before, ops));
    expect(logic.fullText(restored, "answer:2026-12-19-evening-went-well")).toBe("Kept safe.");
    expect(restored.some(function isHidden(record) { return record.key.startsWith("hidden:"); })).toBe(false);
  });
});

describe("journal: the person's own questions", () => {
  it("adds, moves and removes questions, and keeps at least one", () => {
    let records = apply([], run("add_question", { set: "evening", text: "Who did I talk to?", position: 1 }, []));
    expect(logic.questionsOf(records, "evening")[0].text).toBe("Who did I talk to?");
    records = apply(records, run("move_question", { set: "evening", question: "talk", to: 3 }, records));
    expect(logic.questionsOf(records, "evening")[2].text).toBe("Who did I talk to?");
    let questions = logic.questionsOf(records, "evening");
    while (questions.length > 1) {
      records = apply(records, run("remove_question", { set: "evening", question: questions[0].id }, records));
      questions = logic.questionsOf(records, "evening");
    }
    expect(run("remove_question", { set: "evening", question: questions[0].id }, records).refused).toBeTruthy();
  });
});

describe("journal: looking back", () => {
  it("On This Day shows earlier years and leaves out a hidden day", () => {
    let records = apply([], run("write", { day: "2025-12-19", set: null, question: "went-well", text: "A year ago.", replace: true }, []));
    expect(logic.onThisDay(records, "2026-12-19").length).toBe(1);
    records = apply(records, run("hide_on_this_day", { day: "2025-12-19", hide: true }, records));
    expect(logic.onThisDay(records, "2026-12-19")).toEqual([]);
    records = apply(records, run("hide_on_this_day", { day: "2025-12-19", hide: false }, records));
    expect(logic.onThisDay(records, "2026-12-19").length).toBe(1);
  });

  it("Look Back is due on its day until a weekly answer is written that week", () => {
    // 2026-12-20 is a Sunday
    expect(logic.lookBackDue([], "2026-12-20")).toBe(true);
    expect(logic.lookBackDue([], "2026-12-23")).toBe(false);
    const sunday = localIso(2026, 11, 20, 20, 0);
    const records = apply([], run("write", { day: null, set: "weekly", question: "best", text: "The beach.", replace: true }, [], sunday));
    expect(logic.lookBackDue(records, "2026-12-20")).toBe(false);
  });

  it("the week's notes gather the last 7 days under each evening question", () => {
    let records: Record[] = [];
    // 2026-12-12 is 7 days before the 19th: outside the week; the 13th is its first day
    for (const day of ["2026-12-12", "2026-12-13", "2026-12-19"]) {
      records = apply(records, run("write", { day: day, set: null, question: "handle", text: "Handle " + day, replace: true }, records));
    }
    const groups = logic.weekNotes(records, "2026-12-19");
    const handle = groups.find(function isHandle(group: { questionId: string }) { return group.questionId === "handle"; });
    expect(handle.lines.length).toBe(2);
  });

  it("search finds a day by words inside its answers", () => {
    const records = apply([], run("write", { day: "2026-12-01", set: null, question: "went-well", text: "Saw the lighthouse.", replace: true }, []));
    expect(logic.search(records, "lighthouse", "2026-12-19").map(function dayOf(hit: { day: string }) { return hit.day; })).toEqual(["2026-12-01"]);
    expect(logic.search(records, "volcano", "2026-12-19")).toEqual([]);
  });
});

describe("journal: no AI reads it (founder, 2026-12-18)", () => {
  it("no tool answer, context or widget glance carries a word of what was written", () => {
    const secret = "zebra-secret-7731";
    let records = apply([], run("write", { day: null, set: null, question: "went-well", text: "I told " + secret, replace: true }, []));
    records = apply(records, run("write", { day: "2025-12-19", set: null, question: "feel", text: secret, replace: true }, records));
    const said: unknown[] = [tools.context(records, EVENING), logic.glance(records, EVENING), logic.widgetRecord()];
    for (const call of logic.SAMPLES.calls) {
      const answer = run(call.tool, call.input, records);
      said.push(answer.result, answer.refused ?? null);
    }
    expect(JSON.stringify(said)).not.toContain(secret);
  });

  it("offers no tool that reads, searches or unlocks the journal", () => {
    for (const tool of manifest.agent.tools) {
      expect(tool.name).not.toMatch(/read|search|get|list|unlock|lock/);
    }
  });
});
