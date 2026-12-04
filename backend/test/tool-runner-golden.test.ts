// Sidekicks in Claude (founder 2026-12-03; plan VERIFY FIXES blocker 2(c)): tools.js on the server
// must give what it gives on a phone in the person's zone. The process runs at TZ=UTC like a
// Worker; VmRunner and QuickJsRunner set the person's zone and locale through the harness shim;
// the reference is a child `node` under that real TZ and LANG with no shim. Covers every Sidekick,
// with alarm "weekdays 7:00" and a reminders add at 23:30 local among the cases.
process.env.TZ = "UTC";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { newTestQuickJsRunner, VmRunner } from "./helpers/vm-tool-runner";
import {
  GOLDEN_ZONES,
  goldenCases,
  SIDEKICKS_DIR,
  traceWithNativeZone,
  traceWithRunner,
  type StepOutcome,
} from "./helpers/tool-runner-golden";

const quickJs = newTestQuickJsRunner();
const vmRunner = new VmRunner();

function toolsOf(sidekick: string): string {
  return readFileSync(`${SIDEKICKS_DIR}${sidekick}/tools.js`, "utf8");
}

function errorsIn(trace: StepOutcome[]): string[] {
  const errors: string[] = [];
  for (const outcome of trace) {
    if ("error" in outcome) {
      errors.push(outcome.error);
    }
  }
  return errors;
}

function refusalsIn(trace: StepOutcome[]): string[] {
  const refusals: string[] = [];
  for (const outcome of trace) {
    if ("reply" in outcome && outcome.reply.outcome === "refused") {
      refusals.push(outcome.reply.reason);
    }
  }
  return refusals;
}

describe("the process really is at UTC", () => {
  it("has no local offset of its own", () => {
    expect(new Date(2026, 11, 3, 7, 0).getTimezoneOffset()).toBe(0);
    expect(new Date(2026, 6, 3, 7, 0).getTimezoneOffset()).toBe(0);
  });
});

for (const zone of GOLDEN_ZONES) {
  describe(`golden cases in ${zone.timeZone} (${zone.locale})`, () => {
    const cases = goldenCases(zone);
    const nativeTraces = traceWithNativeZone(zone, cases);

    cases.forEach(function defineGoldenCase(goldenCase, caseIndex) {
      it(`${goldenCase.sidekick}: ${goldenCase.id}`, async () => {
        const toolsText = toolsOf(goldenCase.sidekick);
        const expected = nativeTraces[caseIndex];
        // The cases are real calls: they must run and change things on the phone too
        expect(errorsIn(expected)).toEqual([]);
        expect(refusalsIn(expected)).toEqual([]);
        const vmTrace = await traceWithRunner(vmRunner, toolsText, goldenCase.steps, zone);
        expect(vmTrace).toEqual(expected);
        const quickJsTrace = await traceWithRunner(quickJs, toolsText, goldenCase.steps, zone);
        expect(quickJsTrace).toEqual(expected);
      });
    });
  });
}

// The cases above can only catch a missing shim if the zone changes the answer: run the zone
// sensitive cases at UTC and they must differ from the Los Angeles phone.
describe("the golden cases depend on the zone", () => {
  const losAngeles = GOLDEN_ZONES[0];
  const cases = goldenCases(losAngeles);
  const nativeTraces = traceWithNativeZone(losAngeles, cases);

  for (const caseId of ["alarm weekdays 7:00", "reminders add at 23:30 local", "todo add tomorrow 17:00", "hydration log and today"]) {
    it(`${caseId} gives another answer at UTC`, async () => {
      const caseIndex = cases.findIndex(function hasId(goldenCase) {
        return goldenCase.id === caseId;
      });
      const goldenCase = cases[caseIndex];
      const utcTrace = await traceWithRunner(quickJs, toolsOf(goldenCase.sidekick), goldenCase.steps, { timeZone: "UTC", locale: "en-US" });
      expect(utcTrace).not.toEqual(nativeTraces[caseIndex]);
    });
  }
});
