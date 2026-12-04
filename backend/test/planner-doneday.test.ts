// Daily Planner: after the shell's Done (a notification's Done, a widget tick) only `done` and
// `completedAt` are written; the page fills in `doneDay`, the local day of `completedAt`, when it
// next opens (docs/primitives/daily-planner/records.md 3.5; founder, 2026-12-03, "build this daily
// planner sidekick"). Also: a task's timeZone must be a real time zone (format time-zone).
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";
import { loadToolsScript } from "../scripts/bundle-tools.mjs";

const folder = new URL("../../sidekicks/planner/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const html = readFileSync(new URL("index.html", folder), "utf8");
const loaded = loadToolsScript(readFileSync(new URL("tools.js", folder), "utf8"));
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const logic = loaded.tools.logic;
const allTypes = { ...manifest.types, ...MidasShellTypes };
const NOW = "2026-12-03T17:00:00.000Z";

function writeProblem(key: string, value: unknown): string | null {
  const stamped = MidasRecordSchema.stampType(allTypes, key, value);
  return MidasRecordSchema.checkRecord(allTypes, key, stamped);
}

function shellDone(completedAt: string) {
  return {
    $type: "planner.item",
    title: "Gym",
    colour: "#5DB37E",
    duration: 60,
    at: "2026-12-03T05:00:00.000Z",
    timeZone: "America/Los_Angeles",
    done: true,
    completedAt: completedAt,
    createdAt: "2026-12-01T18:00:00.000Z",
    updatedAt: "2026-12-01T18:00:00.000Z",
  };
}

describe("planner: doneDay after the shell's Done (records.md 3.5)", () => {
  it("writes doneDay as the local day of completedAt, not the UTC day", () => {
    // 03:30 UTC on Dec 4 is 19:30 on Dec 3 in Los Angeles
    const records = [{ key: "reminder:gym01", value: shellDone("2026-12-04T03:30:00.000Z") }];
    const ops = logic.settleOps(records, NOW);
    expect(ops).toHaveLength(1);
    expect(ops[0].key).toBe("reminder:gym01");
    expect(ops[0].value.doneDay).toBe("2026-12-03");
    expect(ops[0].value.completedAt).toBe("2026-12-04T03:30:00.000Z");
    expect(writeProblem(ops[0].key, ops[0].value)).toBeNull();
  });

  it("leaves tasks that already have doneDay, or are not done, alone", () => {
    const withDay = { ...shellDone("2026-12-03T16:00:00.000Z"), doneDay: "2026-12-03" };
    const open = { ...shellDone("2026-12-03T16:00:00.000Z"), done: false };
    const records = [{ key: "reminder:a1", value: withDay }, { key: "reminder:a2", value: open }];
    expect(logic.settleOps(records, NOW)).toEqual([]);
  });

  it("the page settles on open and when it comes back on screen", () => {
    expect(html).toContain("Logic.settleOps(");
    const calls = html.match(/await settleShellChanges\(\);/g) ?? [];
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("planner: a task's time zone is a real one", () => {
  it("refuses Mars/Olympus and takes America/Los_Angeles", () => {
    const good = shellDone("2026-12-03T16:00:00.000Z");
    expect(writeProblem("reminder:z1", good)).toBeNull();
    expect(writeProblem("reminder:z1", { ...good, timeZone: "Mars/Olympus" })).not.toBeNull();
  });
});
