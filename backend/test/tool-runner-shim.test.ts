// The harness's Date and Intl shim (Sidekicks in Claude, founder 2026-12-03; plan VERIFY FIXES
// blocker 2(b)): with the process at TZ=UTC, local getters and setters, the multi-argument
// constructor, parsing, getTimezoneOffset, toString and toLocale*, and Intl defaults must answer
// as a native engine does under the person's real TZ and LANG (a child `node`, no shim). Includes
// clocks-forward and clocks-back days, a half-hour DST zone and invalid dates.
process.env.TZ = "UTC";

import { describe, expect, it } from "vitest";
import { newTestQuickJsRunner, VmRunner } from "./helpers/vm-tool-runner";
import { evaluateWithNativeZone, type Zone } from "./helpers/tool-runner-golden";
import type { Json, ToolRunner } from "../src/tool-runner";

const ZONES: Zone[] = [
  { timeZone: "America/Los_Angeles", locale: "en-US", lang: "en_US.UTF-8" },
  { timeZone: "Asia/Kolkata", locale: "en-IN", lang: "en_IN.UTF-8" },
  { timeZone: "Europe/London", locale: "en-GB", lang: "en_GB.UTF-8" },
  { timeZone: "Australia/Lord_Howe", locale: "en-AU", lang: "en_AU.UTF-8" },
];

// 01:30 in Los Angeles on the day clocks go forward (2:00 -> 3:00)
const NOW = "2026-03-08T09:30:00.000Z";

const EXPRESSIONS = [
  // constructor and getters
  "[new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), new Date().getDay(), new Date().getHours(), new Date().getMinutes()]",
  "new Date(2026, 11, 3, 7, 0).toISOString()",
  "new Date(2026, 11, 3).toISOString()",
  "new Date(2026, 0).toISOString()",
  "new Date(99, 0, 1).getFullYear()",
  "new Date(2026, 0, 31, 12).getTimezoneOffset()",
  "new Date(2026, 6, 1).getTimezoneOffset()",
  "new Date(2026, 11, 3).getDay()",
  "new Date(2026, 0, 1).getYear()",
  "new Date(2026, 0, 1) - new Date(2025, 0, 1)",
  // clocks forward (a wall time that does not exist) and back (one that exists twice)
  "new Date(2026, 2, 8, 2, 30).toISOString()",
  "new Date(2026, 9, 4, 2, 15).toISOString()",
  "new Date(2026, 10, 1, 1, 30).toISOString()",
  "new Date(2026, 9, 25, 1, 30).toISOString()",
  "new Date(2026, 3, 5, 1, 45).toISOString()",
  // before standard time zones (local mean time, offsets with seconds)
  "new Date(1850, 0, 1, 12).getTimezoneOffset()",
  "[new Date(1850, 0, 1, 12).getHours(), new Date(1850, 0, 1, 12).getMinutes(), new Date(1850, 0, 1, 12).toISOString()]",
  // setters
  "(function () { var d = new Date(2026, 0, 31); d.setMonth(1); return d.toISOString(); })()",
  "(function () { var d = new Date(2026, 2, 7, 12); d.setDate(d.getDate() + 1); return [d.getHours(), d.toISOString()]; })()",
  "(function () { var d = new Date(2026, 2, 8, 0); var r = d.setHours(2, 30); return [r, d.getHours(), d.getMinutes()]; })()",
  "(function () { var d = new Date(2026, 10, 1, 0); d.setHours(1, 30); return d.toISOString(); })()",
  "(function () { var d = new Date(2026, 5, 15, 10); d.setMinutes(-30); d.setSeconds(3600); d.setMilliseconds(1500); return d.toISOString(); })()",
  "(function () { var d = new Date(2026, 5, 15, 10); d.setFullYear(2027, 1, 29); return d.toISOString(); })()",
  "(function () { var d = new Date(NaN); return [d.setHours(1), d.setFullYear(2026), d.toISOString()]; })()",
  "(function () { var d = new Date(2026, 11, 31, 23, 59); d.setMinutes(d.getMinutes() + 2); return [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]; })()",
  // parsing
  "Date.parse('2026-12-03')",
  "Date.parse('2026-12')",
  "Date.parse('2026-12-03T07:00')",
  "Date.parse('2026-12-03T07:00:00.250')",
  "Date.parse('2026-12-03 07:00')",
  "Date.parse('2026-12-03T07:00Z')",
  "Date.parse('2026-12-03T07:00:00+05:30')",
  "Date.parse('Dec 3, 2026 07:00')",
  "Date.parse('Thu Dec 03 2026 07:00:00 GMT-0800')",
  "Date.parse('2026/12/03')",
  "Date.parse('garbage')",
  "new Date('2026-03-08T02:30').toISOString()",
  "new Date('2026-12-03T07:00:00').getHours()",
  "new Date(new Date(2026, 0, 1)).getTime()",
  // strings
  "new Date(2026, 11, 3, 7, 5, 9).toString()",
  "new Date(2026, 6, 3, 7, 5, 9).toString()",
  "new Date(2026, 11, 3, 7).toDateString()",
  "new Date(2026, 11, 3, 7).toTimeString()",
  "'' + new Date(0)",
  "String(new Date(NaN))",
  "typeof Date()",
  "Date().length",
  "JSON.stringify(new Date(2026, 0, 1))",
  "new Date(2026, 11, 3, 19, 5).toLocaleString()",
  "new Date(2026, 11, 3, 19, 5).toLocaleDateString()",
  "new Date(2026, 11, 3, 19, 5).toLocaleTimeString()",
  "new Date(2026, 11, 3, 19, 5).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })",
  "new Date(2026, 11, 3, 19, 5).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })",
  "new Date(2026, 11, 3, 19, 5).toLocaleDateString('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Tokyo' })",
  "new Date(NaN).toLocaleString()",
  // Intl defaults
  "Intl.DateTimeFormat().resolvedOptions().timeZone",
  "Intl.DateTimeFormat().resolvedOptions().locale",
  "new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle",
  "new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2026, 11, 3, 19, 5))",
  "new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(2026, 11, 3, 19, 5))",
  "new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', timeStyle: 'short' }).format(0)",
  "new Intl.DateTimeFormat('en-US', { weekday: 'long', hour: 'numeric' }).formatToParts(new Date(2026, 11, 3, 19))",
  "(function () { var f = new Intl.DateTimeFormat('en-US', { hour: 'numeric' }).format; return [1, 2].map(function (h) { return f(new Date(2026, 0, 1, h)); }); })()",
  "(1234567.891).toLocaleString()",
  "(1234.5).toLocaleString('en-US', { style: 'currency', currency: 'USD' })",
  "new Intl.NumberFormat().format(0.5)",
  "new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).formatToParts(12.34)",
  "['b', 'a', 'B', 'é', 'e', 'A'].sort(function (x, y) { return x.localeCompare(y); })",
  "['2026-10-19T00:00:00.000Z', '2026-10-02T00:00:00.000Z', ''].sort(function (x, y) { return x.localeCompare(y); })",
  "'a'.localeCompare('B')",
  "new Intl.PluralRules('en-US').select(1)",
  "new Intl.RelativeTimeFormat('en').format(-1, 'day')",
  "new Intl.ListFormat('en').format(['a', 'b', 'c'])",
  // the clock and identity
  "Date.now()",
  "new Date().toISOString()",
  "new Date() instanceof Date",
  "Object.prototype.toString.call(new Date())",
  "Date.UTC(2026, 0, 1)",
];

// Each expression's JSON, or the name of the error it throws, as the child reports it
function toolsEvaluating(expressions: string[]): string {
  const wrapped: string[] = [];
  for (const expression of expressions) {
    wrapped.push(`(function () { try { return { value: JSON.stringify((${expression})) }; } catch (error) { return { error: String(error && error.name) }; } })()`);
  }
  return `var MidasSidekickTools = { context: function () { return { results: [${wrapped.join(",\n")}] }; }, handlers: {} };`;
}

const toolsText = toolsEvaluating(EXPRESSIONS);

const runners: Array<[string, ToolRunner]> = [
  ["QuickJsRunner", newTestQuickJsRunner()],
  ["VmRunner", new VmRunner()],
];

function withKolkataName(results: Array<{ value?: string; error?: string }>): Json[] {
  const named: Json[] = [];
  for (const result of results) {
    const copy: { [key: string]: Json } = {};
    if (result.value !== undefined) {
      copy.value = result.value.split("Asia/Calcutta").join("Asia/Kolkata");
    }
    if (result.error !== undefined) {
      copy.error = result.error;
    }
    named.push(copy);
  }
  return named;
}

for (const zone of ZONES) {
  describe(`Date and Intl in ${zone.timeZone} (${zone.locale})`, () => {
    const native = withKolkataName(evaluateWithNativeZone(zone, EXPRESSIONS, NOW));

    for (const [runnerName, runner] of runners) {
      it(`${runnerName} answers every expression as the engine in that zone does`, async () => {
        const reply = (await runner.context(toolsText, [], NOW, zone.timeZone, zone.locale)) as { results: Json[] };
        const mismatches: string[] = [];
        EXPRESSIONS.forEach(function compareExpression(expression, index) {
          const got = JSON.stringify(reply.results[index]);
          const wanted = JSON.stringify(native[index]);
          if (got !== wanted) {
            mismatches.push(`${expression}\n    shim:   ${got}\n    native: ${wanted}`);
          }
        });
        expect(mismatches.join("\n")).toBe("");
      });
    }
  });
}

describe("the shim is what makes them agree", () => {
  it("without the person's zone the same expressions answer differently", async () => {
    const losAngeles = ZONES[0];
    const native = withKolkataName(evaluateWithNativeZone(losAngeles, EXPRESSIONS, NOW));
    const atUtc = (await new VmRunner().context(toolsText, [], NOW, "UTC", "en-US")) as { results: Json[] };
    let differing = 0;
    EXPRESSIONS.forEach(function countDifference(expression, index) {
      if (JSON.stringify(atUtc.results[index]) !== JSON.stringify(native[index])) {
        differing += 1;
      }
    });
    expect(differing).toBeGreaterThan(20);
  });
});
