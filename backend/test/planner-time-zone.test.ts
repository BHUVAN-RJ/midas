// Daily Planner: days and times on the phone's own clock, away from Los Angeles and UTC
// (docs/primitives/daily-planner/records.md 3.8 and checklist 25, 26; founder, 2026-12-03, "build
// this daily planner sidekick"). On a phone in India (UTC+5:30, no daylight saving), a task added
// at 23:30 is on that local day, not the UTC one; `at` is the exact instant and `timeZone` the
// phone's zone, so the shell's engine notifies at 23:30 local; a task that runs past midnight keeps
// its start day; and early in the morning, "today" is the local day even while UTC is still on the
// day before.
process.env.TZ = "Asia/Kolkata";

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

// Node's ICU names the zone by its old name, Asia/Calcutta; WebKit on the phone says Asia/Kolkata
const KOLKATA_NAMES = ["Asia/Kolkata", "Asia/Calcutta"];
const PHONE_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
// Thursday Dec 3, 2026, 22:30 in Kolkata (17:00 UTC)
const LATE_EVENING = "2026-12-03T17:00:00.000Z";
// Friday Dec 4, 2026, 04:30 in Kolkata, while UTC is still Thursday Dec 3 (23:00 UTC)
const EARLY_MORNING = "2026-12-03T23:00:00.000Z";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Answer = { ops?: Op[]; refused?: string; result: { text: string } };
type Row = { key: string; title: string; start: number; end: number };

function writeProblem(key: string, value: unknown): string | null {
  const stamped = MidasRecordSchema.stampType(allTypes, key, value);
  return MidasRecordSchema.checkRecord(allTypes, key, stamped);
}

function addOne(records: Records, input: Value, now: string): { records: Records; key: string; value: Value } {
  const answer = tools.handlers.add(input, records, now) as Answer;
  expect(answer.refused, answer.result.text).toBeUndefined();
  for (const change of answer.ops ?? []) {
    expect(writeProblem(change.key, change.value), change.key).toBeNull();
  }
  const next: Records = logic.recordsAfter(records, answer.ops);
  const added = next.filter(function isNewTask(record) {
    const isTask = record.key.startsWith("reminder:");
    const wasThere = records.some(function sameKey(old) {
      return old.key === record.key;
    });
    return isTask && !wasThere;
  });
  expect(added).toHaveLength(1);
  return { records: next, key: added[0].key, value: added[0].value };
}

function timelineRows(records: Records, now: string, day?: string): Row[] {
  const options = day === undefined ? undefined : { day };
  const shown = logic.view(records, now, options);
  const rows: Row[] = [];
  for (const item of shown.items) {
    if (item.kind === "task") {
      rows.push(item.row);
    }
  }
  return rows;
}

describe("planner on a phone in Asia/Kolkata", () => {
  it("the test runs in Kolkata", () => {
    expect(KOLKATA_NAMES).toContain(PHONE_ZONE);
  });

  it("a 23:30 task added at 22:30 is at 18:00 UTC that day, in the phone's zone, on today's timeline", () => {
    const added = addOne([], { title: "Call Home", day: "today", start: "23:30", duration: 30, allDay: null, inbox: null }, LATE_EVENING);
    expect(added.value.at).toBe("2026-12-03T18:00:00.000Z");
    expect(added.value.timeZone).toBe(PHONE_ZONE);
    const shown = logic.view(added.records, LATE_EVENING);
    expect(shown.today).toBe("2026-12-03");
    const rows = timelineRows(added.records, LATE_EVENING);
    expect(rows.map(function startOf(row) {
      return [row.key, row.start];
    })).toEqual([[added.key, 23 * 60 + 30]]);
  });

  it("a task that runs past midnight keeps its start day and its whole length", () => {
    const added = addOne([], { title: "Night Shift", day: "today", start: "23:30", duration: 120, allDay: null, inbox: null }, LATE_EVENING);
    expect(added.value.duration).toBe(120);
    const rows = timelineRows(added.records, LATE_EVENING, "2026-12-03");
    expect(rows).toHaveLength(1);
    expect(rows[0].end - rows[0].start).toBe(120);
  });

  it("a task with no time said lands later tonight, not on the UTC day or at midnight", () => {
    const added = addOne([], { title: "Read", day: "today", start: null, duration: 15, allDay: null, inbox: null }, LATE_EVENING);
    const atMs = Date.parse(String(added.value.at));
    expect(atMs).toBeGreaterThanOrEqual(Date.parse(LATE_EVENING));
    expect(atMs).toBeLessThan(Date.parse("2026-12-03T18:30:00.000Z"));
  });

  it("early in the morning, today is the local day while UTC is still on yesterday", () => {
    const added = addOne([], { title: "Yoga", day: "today", start: "06:00", duration: 30, allDay: null, inbox: null }, EARLY_MORNING);
    expect(added.value.at).toBe("2026-12-04T00:30:00.000Z");
    expect(logic.view(added.records, EARLY_MORNING).today).toBe("2026-12-04");
    const rows = timelineRows(added.records, EARLY_MORNING);
    expect(rows.map(function keyOf(row) {
      return row.key;
    })).toEqual([added.key]);
  });

  it("tomorrow at 09:00 is 03:30 UTC on the next local day", () => {
    const added = addOne([], { title: "Dentist", day: "tomorrow", start: "09:00", duration: 45, allDay: null, inbox: null }, LATE_EVENING);
    expect(added.value.at).toBe("2026-12-04T03:30:00.000Z");
  });

  it("moving a task to 07:15 keeps the zone and gives the local instant", () => {
    const added = addOne([], { title: "Call Home", day: "today", start: "23:30", duration: 30, allDay: null, inbox: null }, LATE_EVENING);
    const answer = tools.handlers.move({ key: added.key, day: "tomorrow", start: "07:15", allDay: null }, added.records, LATE_EVENING) as Answer;
    expect(answer.refused, answer.result.text).toBeUndefined();
    const moved = logic.recordsAfter(added.records, answer.ops).find(function isTask(record: { key: string }) {
      return record.key === added.key;
    });
    expect(moved.value.at).toBe("2026-12-04T01:45:00.000Z");
    expect(moved.value.timeZone).toBe(PHONE_ZONE);
  });
});
