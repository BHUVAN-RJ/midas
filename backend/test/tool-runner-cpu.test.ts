// CPU cost of the production runner per Sidekick (Sidekicks in Claude, founder 2026-12-03). The
// Cloudflare account is on the free plan: 10 ms CPU per request. Prints a table of main-thread
// time (performance.now around synchronous wasm work, which is what a Worker bills as CPU):
//   isolate start  the first call on a new runner: QuickJS module instantiated (V8 compiles the
//                  wasm functions lazily on first use), harness, tiny tools
//   first cold     a Sidekick's first context in this isolate: runtime + harness + eval tools.js
//                  + context(); the earlier Sidekicks still pay for the engine warming up
//   cold           the same again for a new person once the engine is warm (the usual cold call)
//   warm           context() on the cached context (same person, zone and locale), median of 15
//   warm run       the case's last handler on the cached context, median of 15
// Node's V8, not a Worker: the right order of magnitude, not the Cloudflare figure. The asserts
// are loose on purpose; they catch a runner that stopped caching or got many times slower.
process.env.TZ = "UTC";

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { newTestQuickJsRunner, loadQuickJsWasmFromDisk, VmRunner } from "./helpers/vm-tool-runner";
import { GOLDEN_ZONES, goldenCases, SIDEKICKS_DIR, traceWithRunner } from "./helpers/tool-runner-golden";
import { TICK_BUDGET, type HandlerReply, type Json, type ToolRecord } from "../src/tool-runner";

const NOW = "2026-12-04T07:15:00.000Z";
const zone = GOLDEN_ZONES[0];
const WARM_ROUNDS = 15;

// The runner's work is synchronous wasm inside an async method; wall time on the main thread
async function cpuMs(work: () => Promise<unknown>): Promise<number> {
  const started = performance.now();
  await work();
  return performance.now() - started;
}

function median(values: number[]): number {
  const sorted = [...values].sort(function ascending(first, second) {
    return first - second;
  });
  return sorted[Math.floor(sorted.length / 2)];
}

// The records a person would have after the golden case's writes, so context() has work to do
async function recordsAfterGoldenCase(sidekick: string, toolsText: string): Promise<{ records: ToolRecord[]; readStep: { verb: string; input: Json } | null }> {
  const goldenCase = goldenCases(zone).find(function isSidekick(candidate) {
    return candidate.sidekick === sidekick;
  });
  if (goldenCase === undefined) {
    return { records: [], readStep: null };
  }
  const trace = await traceWithRunner(new VmRunner(), toolsText, goldenCase.steps, zone);
  let records: ToolRecord[] = [];
  for (const outcome of trace) {
    if ("reply" in outcome) {
      records = applyChanges(records, outcome.reply);
    }
  }
  let readStep: { verb: string; input: Json } | null = null;
  for (const step of goldenCase.steps) {
    if (step.kind === "run") {
      readStep = { verb: step.verb, input: step.input };
    }
  }
  return { records, readStep };
}

function applyChanges(records: ToolRecord[], reply: HandlerReply): ToolRecord[] {
  if (reply.outcome !== "changes") {
    return records;
  }
  const byKey = new Map<string, Json>();
  for (const record of records) {
    byKey.set(record.key, record.value);
  }
  for (const op of reply.ops) {
    if (op.op === "set") {
      byKey.set(op.key, op.value);
    } else {
      byKey.delete(op.key);
    }
  }
  const next: ToolRecord[] = [];
  for (const [key, value] of byKey) {
    next.push({ key, value });
  }
  return next;
}

type Row = { sidekick: string; kb: number; records: number; firstCold: number; cold: number; warm: number; warmRun: number };

describe("CPU per call in the QuickJS runner", () => {
  it("measures isolate start, cold and warm calls for every Sidekick", async () => {
    const compileMs = await cpuMs(loadQuickJsWasmFromDisk);
    const runner = newTestQuickJsRunner();
    const tinyTools = "var MidasSidekickTools = { context: function () { return {}; }, handlers: {} };";
    const isolateStartMs = await cpuMs(function firstCall() {
      return runner.context(tinyTools, [], NOW, zone.timeZone, zone.locale);
    });
    const harnessOnlyMs = await cpuMs(function secondTinyCall() {
      return runner.context(tinyTools, [], NOW, zone.timeZone, zone.locale);
    });

    const sidekicks = ["alarm", "care-reminders", "grocery", "hydration", "money", "progress", "recipes", "reminder-test",
      "reminders", "soundboard", "split-bills", "timer", "todo", "voice-notes"];
    const rows: Row[] = [];
    for (const sidekick of sidekicks) {
      const toolsText = readFileSync(`${SIDEKICKS_DIR}${sidekick}/tools.js`, "utf8");
      const { records, readStep } = await recordsAfterGoldenCase(sidekick, toolsText);
      const scope = `cpu-${sidekick}`;
      const firstCold = await cpuMs(function firstColdCall() {
        return runner.context(toolsText, records, NOW, zone.timeZone, zone.locale, { scope: `${scope}-first` });
      });
      const cold = await cpuMs(function coldCall() {
        return runner.context(toolsText, records, NOW, zone.timeZone, zone.locale, { scope });
      });
      const warmTimes: number[] = [];
      const warmRunTimes: number[] = [];
      for (let round = 0; round < WARM_ROUNDS; round += 1) {
        warmTimes.push(await cpuMs(function warmContext() {
          return runner.context(toolsText, records, NOW, zone.timeZone, zone.locale, { scope });
        }));
        if (readStep !== null) {
          const step = readStep;
          warmRunTimes.push(await cpuMs(function warmRun() {
            return runner.run(toolsText, step.verb, step.input, records, NOW, zone.timeZone, zone.locale, { scope });
          }));
        }
      }
      rows.push({
        sidekick,
        kb: Math.round(toolsText.length / 1024),
        records: records.length,
        firstCold,
        cold,
        warm: median(warmTimes),
        warmRun: warmRunTimes.length > 0 ? median(warmRunTimes) : NaN,
      });
    }

    const lines = [
      "",
      `QuickJS wasm compile (at deploy in a Worker): ${compileMs.toFixed(1)} ms; isolate start (instantiate + harness + tiny tools): ${isolateStartMs.toFixed(1)} ms; harness alone, new context: ${harnessOnlyMs.toFixed(1)} ms`,
      "Sidekick         tools.js KB  records  first cold ms  cold ms  warm context ms  warm run ms",
    ];
    for (const row of rows) {
      lines.push(`${row.sidekick.padEnd(17)}${String(row.kb).padStart(11)}${String(row.records).padStart(9)}${row.firstCold.toFixed(1).padStart(15)}${row.cold.toFixed(1).padStart(9)}${row.warm.toFixed(2).padStart(17)}${row.warmRun.toFixed(2).padStart(13)}`);
    }
    console.log(lines.join("\n"));

    for (const row of rows) {
      // loose: the full suite runs ~300 files at once on the same cores
      expect(row.firstCold, row.sidekick).toBeLessThan(1000);
      expect(row.cold, row.sidekick).toBeLessThan(1000);
      expect(row.warm, row.sidekick).toBeLessThan(25);
      // a cached context must be much cheaper than loading tools.js again
      expect(row.warm, row.sidekick).toBeLessThan(row.cold);
    }
  }, 60000);
});

// Copies of every record the golden case wrote, with new keys and names, up to about `wanted`
function manyRecords(records: ToolRecord[], wanted: number): ToolRecord[] {
  const copyable = records.filter(function isNotSettings(record) {
    return !record.key.startsWith("settings:");
  });
  if (copyable.length === 0) {
    return records;
  }
  const many: ToolRecord[] = [...records];
  for (let copy = 1; many.length < wanted; copy += 1) {
    for (const record of copyable) {
      many.push({ key: `${record.key}-${copy}`, value: renamedValue(record.value, copy) });
    }
  }
  return many;
}

function renamedValue(value: Json, copy: number): Json {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return value;
  }
  const renamed: { [key: string]: Json } = { ...value };
  for (const field of ["title", "name", "label", "text"]) {
    if (typeof renamed[field] === "string") {
      renamed[field] = `${renamed[field]} ${copy}`;
    }
  }
  return renamed;
}

type HeavyRow = { sidekick: string; records: number; contextMs: number; contextTicks: number; runMs: number; runTicks: number };

// Measured with no tick limit, so the numbers show what the work really takes
async function heavyRows(wanted: number): Promise<HeavyRow[]> {
  const runner = newTestQuickJsRunner({ tickBudget: Number.MAX_SAFE_INTEGER, wallBudgetMs: 60000 });
  const rows: HeavyRow[] = [];
  for (const sidekick of ["alarm", "care-reminders", "grocery", "hydration", "money", "progress", "recipes", "reminders", "split-bills", "timer", "todo"]) {
    const toolsText = readFileSync(`${SIDEKICKS_DIR}${sidekick}/tools.js`, "utf8");
    const { records, readStep } = await recordsAfterGoldenCase(sidekick, toolsText);
    const heavy = manyRecords(records, wanted);
    const scope = `heavy-${sidekick}`;
    await runner.context(toolsText, [], NOW, zone.timeZone, zone.locale, { scope });
    const contextMs = await cpuMs(function heavyContext() {
      return runner.context(toolsText, heavy, NOW, zone.timeZone, zone.locale, { scope });
    });
    const contextTicks = runner.lastCallTicks;
    let runMs = NaN;
    let runTicks = 0;
    if (readStep !== null) {
      const step = readStep;
      runMs = await cpuMs(async function heavyRun() {
        try {
          return await runner.run(toolsText, step.verb, step.input, heavy, NOW, zone.timeZone, zone.locale, { scope });
        } catch (error) {
          // a refusal or a failure still did the work being measured
          return error;
        }
      });
      runTicks = runner.lastCallTicks;
    }
    rows.push({ sidekick, records: heavy.length, contextMs, contextTicks, runMs, runTicks });
  }
  return rows;
}

function heavyTable(rows: HeavyRow[]): string {
  const lines = ["", `TICK_BUDGET ${TICK_BUDGET}`, "Sidekick         records  context ms  ticks  handler ms  ticks"];
  for (const row of rows) {
    lines.push(`${row.sidekick.padEnd(17)}${String(row.records).padStart(7)}${row.contextMs.toFixed(1).padStart(12)}${String(row.contextTicks).padStart(7)}${row.runMs.toFixed(1).padStart(12)}${String(row.runTicks).padStart(7)}`);
  }
  return lines.join("\n");
}

describe("the tick budget leaves room for a person with many records", () => {
  it("context() and a handler over ~300 records use under a quarter of TICK_BUDGET", async () => {
    const rows = await heavyRows(300);
    console.log(heavyTable(rows));
    for (const row of rows) {
      expect(row.contextTicks, row.sidekick).toBeLessThan(TICK_BUDGET / 4);
      expect(row.runTicks, row.sidekick).toBeLessThan(TICK_BUDGET / 4);
    }
  }, 120000);
});
