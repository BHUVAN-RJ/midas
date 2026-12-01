#!/usr/bin/env node
// Checks a Sidekick folder the way a deploy and a repair do (create-sidekick skill, founder
// 2026-11-30): the deploy gate on <dir>/sidekick (runner/lib/check.mjs gateProblems, which loads
// bundle-tools.mjs) and the tests in <dir>/tests, run by the repair runner's copy-test runner
// (runCopyTests: a sandbox checkout with the folder's page at sidekicks/<id>/ and its tests at
// backend/test/, vitest under the macOS sandbox, no network). No rules of its own: it also lists
// the files that still hold a scaffold "FILL:" line, which the build has not written yet, and the
// settings problems (sidekick-settings-check.mjs, founder 2026-12-01): a part the page draws with no
// colour or size setting (or show, where it can be hidden), no behaviour setting, or a behaviour
// setting that changes nothing.
//
//   node scripts/check-sidekick.mjs <dir> [--id <sidekick id>]
//
// Prints one JSON line { ok, gate: [problems], settings: [problems], repairReady: [problems],
// notes?, tests: { passed, failed,
// output? }, unfilled: [files], ms } and exits 0 only when ok. The id comes from --id, else <dir>/brief.json "sidekickId", else
// the manifest's own id.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gateProblems, readCopyFolder, runCopyTests } from "../../runner/lib/check.mjs";
import { repairReadyProblems } from "./sidekick-repair-ready-check.mjs";
import { settingsProblems } from "./sidekick-settings-check.mjs";

export const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const USAGE = "usage: node scripts/check-sidekick.mjs <dir> [--id <sidekick id>]";
// How many lines of a failing test run are printed
const OUTPUT_TAIL_LINES = 60;
const FILL_MARKER = "FILL:";
// The files a build writes; a scaffold "FILL:" left in one means the build is not finished
const BUILD_FILES = [join("sidekick", "index.html"), join("sidekick", "manifest.json"), join("sidekick", "tools.js"), "agent.md"];

/* ---------- Which Sidekick ---------- */

function idFromBrief(folder) {
  const briefPath = join(folder, "brief.json");
  if (!existsSync(briefPath)) {
    return null;
  }
  const brief = JSON.parse(readFileSync(briefPath, "utf8"));
  return typeof brief.sidekickId === "string" ? brief.sidekickId : null;
}

function idFromManifest(manifestText) {
  try {
    const manifest = JSON.parse(manifestText);
    return typeof manifest.id === "string" ? manifest.id : null;
  } catch {
    return null;
  }
}

/* ---------- vitest's summary ---------- */

function countBefore(line, word) {
  const match = new RegExp(`(\\d+)\\s+${word}`).exec(line);
  return match ? Number(match[1]) : 0;
}

// { passed, failed } from vitest's "Tests  3 passed | 1 failed (4)" line, and from "Test Files"
// when a file fails before any test runs (a syntax error, a throw at load)
export function testCounts(output) {
  let passed = 0;
  let failed = 0;
  let failedFiles = 0;
  for (const rawLine of output.split("\n")) {
    const line = rawLine.trim();
    if (line.startsWith("Tests ")) {
      passed = countBefore(line, "passed");
      failed = countBefore(line, "failed");
    } else if (line.startsWith("Test Files ")) {
      failedFiles = countBefore(line, "failed");
    }
  }
  return { passed, failed: Math.max(failed, failedFiles) };
}

function outputTail(output) {
  const lines = output.trimEnd().split("\n");
  const tail = lines.slice(-OUTPUT_TAIL_LINES);
  return tail.join("\n");
}

/* ---------- Unfinished scaffold lines ---------- */

export function unfilledFiles(folder) {
  const unfilled = [];
  for (const relativePath of BUILD_FILES) {
    const path = join(folder, relativePath);
    if (existsSync(path) && readFileSync(path, "utf8").includes(FILL_MARKER)) {
      unfilled.push(relativePath);
    }
  }
  return unfilled;
}

function hasTestFiles(folder) {
  const testsFolder = join(folder, "tests");
  if (!existsSync(testsFolder) || !statSync(testsFolder).isDirectory()) {
    return false;
  }
  const entries = readdirSync(testsFolder);
  return entries.some(function isTestFile(entryName) {
    return entryName.endsWith(".test.ts");
  });
}

/* ---------- The check ---------- */

// Returns { ok, gate, settings, repairReady, tests: { passed, failed, output? }, unfilled, ms }. runTests is the copy-test
// runner's injectable test run (check.mjs runVitestInSandbox by default).
export async function checkSidekickFolder({ folder, sidekickId = null, checkoutRoot = REPO_ROOT, runTests }) {
  const startedAt = Date.now();
  const copy = readCopyFolder(join(folder, "sidekick"));
  const id = sidekickId ?? idFromBrief(folder) ?? idFromManifest(copy.manifestText);
  if (id === null) {
    throw new Error("no Sidekick id: pass --id, or give brief.json a sidekickId");
  }
  const gate = await gateProblems({ checkoutRoot, sidekickId: id, html: copy.html, manifestText: copy.manifestText, toolsText: copy.toolsText });
  const settings = settingsProblems({ html: copy.html, manifestText: copy.manifestText, toolsText: copy.toolsText });
  // Repair-ready (founder, 2026-12-01, docs/SIDEKICK-REPAIR-READY.md): every rule of the guide the
  // files alone can show; notes say what could not be checked here
  const readiness = repairReadyProblems({ html: copy.html, manifestText: copy.manifestText, toolsText: copy.toolsText });
  const tests = { passed: 0, failed: 0 };
  if (!hasTestFiles(folder)) {
    tests.output = "no test files in tests/";
  } else {
    const options = { checkoutRoot, sidekickId: id, jobFolder: folder };
    if (runTests) {
      options.runTests = runTests;
    }
    const testRun = await runCopyTests(options);
    const counts = testCounts(testRun.output);
    tests.passed = counts.passed;
    tests.failed = counts.failed;
    // A run that failed without a failed test (vitest did not start) still counts as a failure
    if (!testRun.ok && tests.failed === 0) {
      tests.failed = 1;
    }
    if (!testRun.ok) {
      tests.output = outputTail(testRun.output);
    }
  }
  const unfilled = unfilledFiles(folder);
  const repairReady = readiness.problems;
  const ok = gate.length === 0 && settings.length === 0 && repairReady.length === 0 && tests.failed === 0 && tests.passed > 0 && unfilled.length === 0;
  const result = { ok, gate, settings, repairReady, tests, unfilled, ms: Date.now() - startedAt };
  if (readiness.notes.length > 0) {
    result.notes = readiness.notes;
  }
  return result;
}

function main(argv) {
  const idIndex = argv.indexOf("--id");
  const sidekickId = idIndex === -1 ? null : argv[idIndex + 1];
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const isIdOption = idIndex !== -1 && (index === idIndex || index === idIndex + 1);
    if (isIdOption) {
      continue;
    }
    positional.push(argv[index]);
  }
  if (positional.length !== 1) {
    throw new Error(USAGE);
  }
  const folder = resolve(positional[0]);
  return checkSidekickFolder({ folder, sidekickId });
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    const result = await main(process.argv.slice(2));
    console.log(JSON.stringify(result));
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
