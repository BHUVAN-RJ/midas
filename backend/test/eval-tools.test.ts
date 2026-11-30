// The shared eval and bench helpers (scripts/eval-tools.mjs, build 47 clean-up, founder
// 2026-11-29), once copied into eval-jess.mjs and eval-voice.mjs.
import { describe, expect, it } from "vitest";
import { formatMs, isRetryable, mapWithConcurrency, percentile, rate, selectCases } from "../scripts/eval-tools.mjs";

describe("percentile", () => {
  it("is the nearest-rank value, null for no values", () => {
    expect(percentile([30, 10, 20, 40], 0.5)).toBe(20);
    expect(percentile([30, 10, 20, 40], 0.95)).toBe(40);
    expect(percentile([5], 0)).toBe(5);
    expect(percentile([], 0.5)).toBeNull();
  });
});

describe("rate", () => {
  it("is count over total, 0 for an empty total", () => {
    expect(rate(1, 4)).toBe(0.25);
    expect(rate(0, 0)).toBe(0);
  });
});

describe("mapWithConcurrency", () => {
  it("keeps the input order with at most `limit` in flight", async () => {
    let inFlight = 0;
    let mostInFlight = 0;
    async function slowDouble(value: number, index: number) {
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await new Promise<void>(function resolveLater(resolve) {
        setTimeout(resolve, (4 - index) * 3);
      });
      inFlight -= 1;
      return value * 2;
    }
    const results = await mapWithConcurrency([1, 2, 3, 4], 2, slowDouble);
    expect(results).toEqual([2, 4, 6, 8]);
    expect(mostInFlight).toBe(2);
  });
});

describe("isRetryable", () => {
  it("retries a timeout, a network error, HTTP 429 and 5xx, never 4xx or a success", () => {
    expect(isRetryable({ ok: false, error: "timeout" })).toBe(true);
    expect(isRetryable({ ok: false, error: "network: reset" })).toBe(true);
    expect(isRetryable({ ok: false, error: "HTTP 429" })).toBe(true);
    expect(isRetryable({ ok: false, error: "HTTP 500" })).toBe(true);
    expect(isRetryable({ ok: false, error: "HTTP 400" })).toBe(false);
    expect(isRetryable({ ok: true, error: null })).toBe(false);
  });
});

describe("selectCases", () => {
  const golden = { cases: [{ id: "a-1" }, { id: "a-2" }, { id: "b-1" }] };

  it("keeps the ids starting with --only, then the first --limit", () => {
    expect(selectCases(golden, { only: "a-" })).toEqual([{ id: "a-1" }, { id: "a-2" }]);
    expect(selectCases(golden, { only: "a-", limit: 1 })).toEqual([{ id: "a-1" }]);
    expect(selectCases(golden, { limit: 2 })).toEqual([{ id: "a-1" }, { id: "a-2" }]);
    expect(selectCases(golden, {})).toHaveLength(3);
  });
});

describe("formatMs", () => {
  it("rounds to ms and says n/a for no time", () => {
    expect(formatMs(1234.6)).toBe("1235 ms");
    expect(formatMs(null)).toBe("n/a");
  });
});
