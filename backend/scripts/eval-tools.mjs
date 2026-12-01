// Shared helpers for the eval scripts (eval-jess.mjs, eval-voice.mjs) and the benches
// (setting-bench.mjs, sort-bench.mjs); build 47 clean-up, founder 2026-11-29.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Sorts numbers ascending (Array.sort compares as text without it).
export function compareNumbers(first, second) {
  return first - second;
}

// Nearest-rank percentile of a list of numbers; null for an empty list
export function percentile(values, fraction) {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values];
  sorted.sort(compareNumbers);
  const rank = Math.ceil(fraction * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index];
}

// count / total, 0 for an empty total.
export function rate(count, total) {
  return total === 0 ? 0 : count / total;
}

// A failed call worth one more try: a timeout, a network error, HTTP 429 or a 5xx.
export function isRetryable(call) {
  if (call.ok) {
    return false;
  }
  if (call.error === "timeout" || call.error.startsWith("network")) {
    return true;
  }
  const status = Number(call.error.replace("HTTP ", ""));
  return status === 429 || status >= 500;
}

// Runs `worker` over `items` with at most `limit` in flight, keeping the input order
export async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function runLane() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index], index);
    }
  }
  const lanes = [];
  const laneCount = Math.max(1, Math.min(limit, items.length));
  for (let lane = 0; lane < laneCount; lane += 1) {
    lanes.push(runLane());
  }
  await Promise.all(lanes);
  return results;
}

// Milliseconds for the report, "n/a" when there is no time.
export function formatMs(milliseconds) {
  return milliseconds === null ? "n/a" : Math.round(milliseconds) + " ms";
}

// The golden cases to run: those whose id starts with --only, then the first --limit.
export function selectCases(golden, options) {
  let cases = golden.cases;
  if (options.only) {
    const matching = [];
    for (const goldenCase of cases) {
      if (goldenCase.id.startsWith(options.only)) {
        matching.push(goldenCase);
      }
    }
    cases = matching;
  }
  if (options.limit) {
    cases = cases.slice(0, options.limit);
  }
  return cases;
}

// The OpenRouter key comes from the environment, or from ~/.openrouter-key (one line, nothing else).
export function readOpenRouterKey() {
  if (process.env.OPENROUTER_API_KEY) {
    return process.env.OPENROUTER_API_KEY;
  }
  const keyPath = join(homedir(), ".openrouter-key");
  return existsSync(keyPath) ? readFileSync(keyPath, "utf8").trim() : "";
}
