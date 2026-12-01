// check-sidekick.mjs, the create-sidekick skill's check (founder, 2026-11-30): the deploy gate on
// <dir>/sidekick and the folder's own tests through the repair runner's copy-test runner, one JSON
// line { ok, gate, tests: { passed, failed }, unfilled, ms }, exit 0 only when ok. Run for real
// (vitest in the macOS sandbox, as the runner runs a copy's tests): a filled-in scaffold passes; a
// page that zooms fails through its core test, not the gate; a script with a src fails the gate; a
// scaffold with its FILL: lines left is not ok.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { testCounts, unfilledFiles } from "../scripts/check-sidekick.mjs";
import { scaffoldSidekick } from "../scripts/new-sidekick.mjs";

const SIDEKICK_ID = "check-demo-0a1b2c";
const CHECK_SCRIPT = fileURLToPath(new URL("../scripts/check-sidekick.mjs", import.meta.url));
const RUN_TIMEOUT_MS = 120_000;

type CheckResult = { ok: boolean; gate: string[]; tests: { passed: number; failed: number }; unfilled: string[]; ms: number };

function scaffolded(): string {
  const outFolder = mkdtempSync(join(tmpdir(), "check-sidekick-"));
  scaffoldSidekick({ sidekickId: SIDEKICK_ID, name: "Check Demo", outFolder, madeOn: "2026-11-30" });
  return outFolder;
}

function rewrite(folder: string, relativePath: string, change: (text: string) => string) {
  const path = join(folder, relativePath);
  writeFileSync(path, change(readFileSync(path, "utf8")));
}

function withoutFillMarkers(text: string): string {
  return text.split("FILL: ").join("");
}

// A scaffold with every FILL: line written, as a finished build leaves it
function filledScaffold(): string {
  const folder = scaffolded();
  rewrite(folder, "sidekick/manifest.json", withoutFillMarkers);
  rewrite(folder, "agent.md", withoutFillMarkers);
  return folder;
}

function runCheck(folder: string): Promise<{ exitCode: number; result: CheckResult }> {
  return new Promise(function startCheck(resolve, reject) {
    const options = { encoding: "utf8" as const, timeout: RUN_TIMEOUT_MS };
    execFile(process.execPath, [CHECK_SCRIPT, folder], options, function finishCheck(error, stdout, stderr) {
      const exitCode = error ? Number((error as { code?: number }).code ?? 1) : 0;
      try {
        resolve({ exitCode, result: JSON.parse(stdout.trim()) as CheckResult });
      } catch {
        reject(new Error(`check printed no JSON (exit ${exitCode}): ${stdout}\n${stderr}`));
      }
    });
  });
}

function zoomingPage(text: string): string {
  return text.replace(", maximum-scale=1, user-scalable=no", "");
}

function scriptWithSource(text: string): string {
  return text.replace("</body>", '<script src="https://example.com/x.js"></script>\n</body>');
}

describe("check-sidekick.mjs: reading vitest's summary", () => {
  it("counts passed and failed tests", () => {
    expect(testCounts("Test Files  1 failed | 1 passed (2)\n      Tests  1 failed | 14 passed (15)")).toEqual({ passed: 14, failed: 1 });
    expect(testCounts(" Test Files  2 passed (2)\n      Tests  15 passed (15)")).toEqual({ passed: 15, failed: 0 });
  });

  it("counts a test file that failed before any test ran", () => {
    expect(testCounts(" Test Files  1 failed (1)\n      Tests  no tests")).toEqual({ passed: 0, failed: 1 });
  });

  it("lists the files a scaffold still marks FILL:", () => {
    expect(unfilledFiles(scaffolded())).toEqual(["sidekick/manifest.json", "agent.md"]);
    expect(unfilledFiles(filledScaffold())).toEqual([]);
  });
});

describe("check-sidekick.mjs: the gate and the folder's tests, run for real", () => {
  it("passes a filled-in scaffold; refuses a zooming page, a script with a src, and FILL: lines left", async () => {
    const filled = filledScaffold();
    const zooming = filledScaffold();
    rewrite(zooming, "sidekick/index.html", zoomingPage);
    const withSource = filledScaffold();
    rewrite(withSource, "sidekick/index.html", scriptWithSource);
    const unfinished = scaffolded();

    const [passing, zoom, source, notFilled] = await Promise.all([runCheck(filled), runCheck(zooming), runCheck(withSource), runCheck(unfinished)]);

    expect(passing.result.gate).toEqual([]);
    expect(passing.result.tests.failed).toBe(0);
    expect(passing.result.tests.passed).toBeGreaterThan(0);
    expect(passing.result.ok).toBe(true);
    expect(passing.exitCode).toBe(0);
    expect(typeof passing.result.ms).toBe("number");

    // The gate has no viewport rule: the page's own core test catches it
    expect(zoom.result.gate).toEqual([]);
    expect(zoom.result.tests.failed).toBeGreaterThan(0);
    expect(zoom.result.ok).toBe(false);
    expect(zoom.exitCode).toBe(1);

    expect(source.result.gate.join(" ")).toContain("script tag with attributes");
    expect(source.result.ok).toBe(false);
    expect(source.exitCode).toBe(1);

    expect(notFilled.result.gate).toEqual([]);
    expect(notFilled.result.tests.failed).toBe(0);
    expect(notFilled.result.unfilled).toEqual(["sidekick/manifest.json", "agent.md"]);
    expect(notFilled.result.ok).toBe(false);
    expect(notFilled.exitCode).toBe(1);
  }, RUN_TIMEOUT_MS);
});
