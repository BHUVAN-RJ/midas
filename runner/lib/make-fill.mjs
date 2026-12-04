// Make fills a made Sidekick in after it ships (founder, 2026-12-01; docs/PRODUCT.md section 2,
// "Plan additions, 2026-12-01: Make fills a made Sidekick in after it ships; settings are checked;
// behaviour settings"): "once you build and give the app, then do the research and then populate
// all these features ... spawn another agent to do this ... in the background".
//
// After a build is Built (make-build.mjs asks for it with fill: true when this switch is on), the
// Worker queues a fill-in on the same copy (backend/src/make-fill.ts). A fill worker runs beside
// the runner's job loop, one fill-in at a time, so builds and repairs never wait for it:
//   claim -> the person's copy as it is now (files, tests, version V) -> Claude Code with the
//   fill-in skill (.claude/skills/create-sidekick/FILL-IN.md: short web research, tests/PRIMITIVES.md,
//   every part's settings, behaviour settings, the repair agent reads the primitives, tests) ->
//   the runner's checks (files, old tests untouched, check-sidekick.mjs) -> the version again:
//   still V: publish (deploy-sidekick.mjs --user, as a repair) -> published.
//   moved (a repair landed while it worked, the accepted risk): redo once on the new copy; moved
//   again: stopped, logged.
// The person is not told. Staging only: MIDAS_<ENV>_RUNNER_MAKE_FILL, on for staging, off for live.
//
// Job folder (<jobsRoot>/fill-<id>/), the contract with the skill:
//   brief.json   the build's brief plus fromVersion (the copy's version the fill-in works on)
//   sidekick/index.html, manifest.json, tools.js   the copy as it is now
//   tests/       the copy's tests (never changed; new files only) and PRIMITIVES.md (written)
//   agent.md     the copy's repair agent (tests/REPAIR_AGENT.md), updated by the agent
//   outcome.json { status: "filled" | "failed", summary, reason } written by the agent
// Log folder (<logsRoot>/fill-<id>/): job.json, system-prompt.md, agent-stream-<n>.jsonl,
// outcome-<n>.json, check-output-<n>.json, deploy-output.txt, timings.json, timings.md, result.json.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentEnvironment, buildClaudeArgs, linkAgentTools, runAgent } from "./agent.mjs";
import { ENVIRONMENT_NAMES } from "./config.mjs";
import { publishFix } from "./deploy.mjs";
import { AGENT_FILE, BuildFailure, SKILL_RELATIVE_PATH, briefFor, buildAllowedTools, buildTimingsTable, checkBuiltSidekick, linkCheckout, stageMadeAgent } from "./make-build.mjs";
import { macNotification } from "./notify.mjs";
import { MADE_AGENT_FILE } from "./prompt.mjs";
import { agentPathLimits } from "./run-job.mjs";

// ---- the switch -------------------------------------------------------------------------------

// On for staging, off for live, like Make's builds (founder, 2026-12-01 under the 2026-11-30
// staging-only decision). "on" or "off".
export const MAKE_FILL_SWITCH_DEFAULTS = { live: false, staging: true };

export function makeFillSwitchVariableName(environmentName) {
  return `MIDAS_${environmentName.toUpperCase()}_RUNNER_MAKE_FILL`;
}

export function makeFillSwitchFromEnv(environment, environmentName) {
  const variableName = makeFillSwitchVariableName(environmentName);
  const value = environment[variableName];
  if (value === undefined || value === "") {
    return MAKE_FILL_SWITCH_DEFAULTS[environmentName] === true;
  }
  if (value === "on") {
    return true;
  }
  if (value === "off") {
    return false;
  }
  throw new Error(`${variableName} must be on or off, not ${value}`);
}

export function makeFillSwitchesFromEnv(environment = process.env) {
  const switches = {};
  for (const environmentName of ENVIRONMENT_NAMES) {
    switches[environmentName] = makeFillSwitchFromEnv(environment, environmentName);
  }
  return switches;
}

// ---- the Worker's fill routes -------------------------------------------------------------------

export const FILL_RESULT_STATUSES = ["running", "published", "stopped", "failed"];

// The runner's view of /make/fills/*, with the runner token.
export function createFillClient({ baseUrl, token, environment, fetchImplementation = globalThis.fetch }) {
  const headers = { Authorization: `Runner ${token}`, "Content-Type": "application/json" };

  // The fill-in's brief, or null when none waits (204) or the Worker has no route (404).
  async function claimFill() {
    const response = await fetchImplementation(`${baseUrl}/make/fills/claim`, { method: "POST", headers, body: "{}" });
    if (response.status === 204 || response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`fill claim failed: ${response.status}`);
    }
    const brief = await response.json();
    if (brief === null || typeof brief !== "object" || typeof brief.id !== "string" || typeof brief.userId !== "string" || typeof brief.sidekickId !== "string") {
      throw new Error("fill claim reply lacks id, userId or sidekickId");
    }
    return { ...brief, environment };
  }

  async function postFillStatus(buildId, status, extra = {}) {
    if (!FILL_RESULT_STATUSES.includes(status)) {
      throw new Error(`unknown fill status "${status}"`);
    }
    const body = JSON.stringify({ status, ...extra });
    const response = await fetchImplementation(`${baseUrl}/make/fills/${encodeURIComponent(buildId)}/status`, { method: "POST", headers, body });
    if (!response.ok) {
      throw new Error(`fill status ${status} failed: ${response.status}`);
    }
    return response.json();
  }

  // { version, files: { "index.html", "manifest.json", "tools.js"? }, tests: { name: text } }
  async function readCopy(buildId) {
    const response = await fetchImplementation(`${baseUrl}/make/fills/${encodeURIComponent(buildId)}/copy`, { headers });
    if (!response.ok) {
      throw new Error(`reading the copy failed: ${response.status}`);
    }
    return response.json();
  }

  // The version the person runs now
  async function readCopyVersion(buildId) {
    const response = await fetchImplementation(`${baseUrl}/make/fills/${encodeURIComponent(buildId)}/copy?versionOnly=1`, { headers });
    if (!response.ok) {
      throw new Error(`reading the copy's version failed: ${response.status}`);
    }
    const reply = await response.json();
    return typeof reply?.version === "string" ? reply.version : null;
  }

  return { environment, claimFill, postFillStatus, readCopy, readCopyVersion };
}

// ---- the job folder -----------------------------------------------------------------------------

export const FILL_BRIEF_FILE = "brief.json";
export const FILL_OUTCOME_FILE = "outcome.json";
export const PRIMITIVES_FILE = "PRIMITIVES.md";
export const FILL_STATUS_VALUES = ["filled", "failed"];
const COPY_FILE_NAMES = ["index.html", "manifest.json", "tools.js"];
// A test file name as deploy-sidekick.mjs stores it (one flat name)
const TEST_FILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$/;

export function fillFolderName(buildId) {
  return `fill-${buildId}`;
}

// A fresh job folder holding the copy as it is now. Returns { jobFolder, testsBefore } where
// testsBefore maps each test file's name to its text, for the "old tests untouched" check.
export function prepareFillFolder({ jobsRoot, job, copy }) {
  const jobFolder = join(jobsRoot, fillFolderName(job.id));
  rmSync(jobFolder, { recursive: true, force: true });
  mkdirSync(join(jobFolder, "sidekick"), { recursive: true });
  mkdirSync(join(jobFolder, "tests"), { recursive: true });
  const files = copy?.files ?? {};
  for (const fileName of COPY_FILE_NAMES) {
    if (typeof files[fileName] === "string") {
      writeFileSync(join(jobFolder, "sidekick", fileName), files[fileName]);
    } else if (fileName !== "tools.js") {
      throw new BuildFailure("copy unreadable", `the copy has no ${fileName}`);
    }
  }
  const testsBefore = {};
  for (const [name, text] of Object.entries(copy?.tests ?? {})) {
    if (!TEST_FILE_NAME_PATTERN.test(name) || typeof text !== "string") {
      throw new BuildFailure("copy unreadable", `bad test file ${name}`);
    }
    writeFileSync(join(jobFolder, "tests", name), text);
    testsBefore[name] = text;
  }
  const madeAgent = testsBefore[MADE_AGENT_FILE];
  if (typeof madeAgent !== "string" || madeAgent.trim().length === 0) {
    throw new BuildFailure("copy unreadable", `the copy has no tests/${MADE_AGENT_FILE}`);
  }
  writeFileSync(join(jobFolder, AGENT_FILE), madeAgent);
  const brief = { ...briefFor(job), fromVersion: copy.version };
  writeFileSync(join(jobFolder, FILL_BRIEF_FILE), `${JSON.stringify(brief, null, 2)}\n`);
  return { jobFolder, testsBefore };
}

// outcome.json as { outcome: { status, summary, reason } } or { problem }.
export function readFillOutcome(jobFolder) {
  const outcomePath = join(jobFolder, FILL_OUTCOME_FILE);
  if (!existsSync(outcomePath)) {
    return { problem: "the agent wrote no outcome.json" };
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(outcomePath, "utf8"));
  } catch {
    return { problem: "outcome.json is not JSON" };
  }
  if (parsed === null || typeof parsed !== "object" || !FILL_STATUS_VALUES.includes(parsed.status)) {
    return { problem: 'outcome.json status must be "filled" or "failed"' };
  }
  const summary = typeof parsed.summary === "string" ? parsed.summary.trim().slice(0, 1000) : null;
  const reason = typeof parsed.reason === "string" ? parsed.reason.trim().slice(0, 1000) : null;
  return { outcome: { status: parsed.status, summary, reason } };
}

// What a filled-in folder lacks or broke. Empty when it is whole:
//   the copy's files, the primitives (written), a repair agent that reads them, the manifest's id,
//   and every test file the copy had, byte for byte (the agent adds tests, never changes one;
//   REPAIR_AGENT.md is the runner's to write from agent.md, PRIMITIVES.md the agent's).
export function filledFilesProblems({ jobFolder, sidekickId, testsBefore }) {
  const problems = [];
  for (const fileName of ["index.html", "manifest.json", "tools.js"]) {
    if (!existsSync(join(jobFolder, "sidekick", fileName))) {
      problems.push(`sidekick/${fileName} is missing`);
    }
  }
  const primitivesPath = join(jobFolder, "tests", PRIMITIVES_FILE);
  if (!existsSync(primitivesPath) || readFileSync(primitivesPath, "utf8").trim().length === 0) {
    problems.push(`tests/${PRIMITIVES_FILE} is missing or empty`);
  }
  const agentPath = join(jobFolder, AGENT_FILE);
  if (!existsSync(agentPath)) {
    problems.push(`${AGENT_FILE} is missing`);
  } else if (!readFileSync(agentPath, "utf8").includes(PRIMITIVES_FILE)) {
    problems.push(`${AGENT_FILE} does not send repair to ${PRIMITIVES_FILE}`);
  }
  const manifestPath = join(jobFolder, "sidekick", "manifest.json");
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (manifest?.id !== sidekickId) {
        problems.push(`manifest.json id is ${JSON.stringify(manifest?.id)}, not ${sidekickId}`);
      }
    } catch {
      problems.push("manifest.json is not JSON");
    }
  }
  const runnerOwned = new Set([MADE_AGENT_FILE, PRIMITIVES_FILE]);
  for (const [name, textBefore] of Object.entries(testsBefore)) {
    if (runnerOwned.has(name)) {
      continue;
    }
    const path = join(jobFolder, "tests", name);
    if (!existsSync(path)) {
      problems.push(`tests/${name} was deleted`);
    } else if (readFileSync(path, "utf8") !== textBefore) {
      problems.push(`tests/${name} was changed`);
    }
  }
  return problems;
}

// The test files the agent added (for the log)
function addedTestFiles(jobFolder, testsBefore) {
  const added = [];
  for (const name of readdirSync(join(jobFolder, "tests"))) {
    if (!Object.hasOwn(testsBefore, name)) {
      added.push(name);
    }
  }
  added.sort();
  return added;
}

// ---- the agent ----------------------------------------------------------------------------------

export const FILL_SKILL_FILE = "FILL-IN.md";
export const DEFAULT_FILL_TIMEOUT_MS = 25 * 60_000;

export function fillUserMessage(repoPath) {
  return `Fill in the Sidekick in this folder (brief.json) using the fill-in skill at ${repoPath}/${SKILL_RELATIVE_PATH}/${FILL_SKILL_FILE}.`;
}

export function fillSystemPromptText({ job, checkoutLink }) {
  return [
    "# Make: fill in one Sidekick after it shipped",
    "",
    `The Sidekick "${job.name}" (id \`${job.sidekickId}\`) was built for one person a moment ago and is already theirs. You fill it in, in the background: research, its primitives, every part's settings, behaviour settings, tests.`,
    `Follow the fill-in skill: ${checkoutLink}/${SKILL_RELATIVE_PATH}/${FILL_SKILL_FILE} (and the create-sidekick skill it points to).`,
    "",
    "- Write only inside your working folder: sidekick/index.html, sidekick/manifest.json, sidekick/tools.js, new tests/*.test.ts files, tests/PRIMITIVES.md, agent.md, outcome.json.",
    "- Never change or delete a test file that was already in tests/; the runner compares them byte for byte.",
    "- Never remove what the page does now or change the shape of its records: add only.",
    "- Research with WebSearch only, at most 4 searches, at most about 2 minutes; then build.",
    `- Check your work with: node ${checkoutLink}/backend/scripts/check-sidekick.mjs <your working folder>`,
    '- End by writing outcome.json: { "status": "filled" | "failed", "summary": "<for the founder: what you added>", "reason": "<why, when failed>" }.',
    "- Nobody is waiting, but the person may ask for a repair meanwhile: keep it to what the skill asks.",
    "",
  ].join("\n");
}

function startFillHeartbeat({ fillClient, job, intervalMs, setIntervalImplementation }) {
  const timer = setIntervalImplementation(function sendFillHeartbeat() {
    fillClient.postFillStatus(job.id, "running").catch(function ignoreHeartbeatError() {});
  }, intervalMs);
  if (typeof timer?.unref === "function") {
    timer.unref();
  }
  return timer;
}

// One agent run on the job folder. Resolves the agent's exit; throws BuildFailure on a timeout or
// an error exit.
async function runFillAgent({ deps, settings, job, jobFolder, logFolder, round }) {
  const linkRoot = settings.toolLinkRoot ?? join(settings.jobsRoot, "..");
  let toolPaths;
  let checkoutLink;
  try {
    toolPaths = linkAgentTools({ linkRoot });
    checkoutLink = linkCheckout({ linkRoot, checkoutRoot: settings.checkoutRoot });
  } catch (error) {
    throw new BuildFailure("runner error", error.message);
  }
  const systemPromptPath = join(logFolder, "system-prompt.md");
  writeFileSync(systemPromptPath, fillSystemPromptText({ job, checkoutLink }));
  const args = deps.agentArgs ?? buildClaudeArgs({
    systemPromptPath,
    model: settings.model,
    maxTurns: settings.maxTurns,
    jobFolder,
    ...toolPaths,
    ...agentPathLimits({ settings, jobFolder }),
    userMessage: fillUserMessage(checkoutLink),
    extraAllowedTools: buildAllowedTools(checkoutLink),
    webSearch: true,
  });
  const environment = agentEnvironment({ baseEnvironment: process.env, claudeConfigDir: settings.claudeConfigDir, jobFolder, checkoutRoot: settings.checkoutRoot, sidekickId: job.sidekickId });
  const run = deps.runAgent ?? runAgent;
  const timeoutMs = settings.fillTimeoutMs ?? DEFAULT_FILL_TIMEOUT_MS;
  const agentResult = await run({
    command: deps.agentCommand ?? settings.claudeCommand,
    args,
    jobFolder,
    logPath: join(logFolder, `agent-stream-${round}.jsonl`),
    environment,
    timeoutMs,
  });
  writeFileSync(join(logFolder, `agent-exit-${round}.json`), JSON.stringify(agentResult));
  if (agentResult.timedOut) {
    throw new BuildFailure("agent timed out", `${timeoutMs} ms`);
  }
  if (agentResult.exitCode !== 0) {
    throw new BuildFailure("agent exited with an error", `exit code ${agentResult.exitCode}`);
  }
  return agentResult;
}

// ---- one fill-in --------------------------------------------------------------------------------

// Milliseconds of each stage, summed over the rounds, for make_builds.fill_timings.
function createFillClock(now) {
  const timings = {};
  const startedAt = now();
  async function time(name, run) {
    const stageStart = now();
    try {
      return await run();
    } finally {
      timings[name] = (timings[name] ?? 0) + Math.round(now() - stageStart);
    }
  }
  function finish() {
    timings.fillTotalMs = Math.round(now() - startedAt);
    return { ...timings };
  }
  return { time, finish };
}

// One round: the copy as it is now, the agent, the runner's checks. Resolves { jobFolder,
// startVersion, outcome, added }; throws BuildFailure.
async function fillOneRound({ deps, settings, job, logFolder, clock, round }) {
  const { fillClient } = deps;
  const copy = await clock.time("readCopyMs", function readTheCopy() {
    return fillClient.readCopy(job.id);
  });
  if (typeof copy?.version !== "string") {
    throw new BuildFailure("copy unreadable", "the Worker named no version");
  }
  const prepared = prepareFillFolder({ jobsRoot: settings.jobsRoot, job, copy });
  const jobFolder = prepared.jobFolder;
  await clock.time("agentMs", function fillWithAgent() {
    return runFillAgent({ deps, settings, job, jobFolder, logFolder, round });
  });
  const outcomeRead = readFillOutcome(jobFolder);
  if (outcomeRead.problem !== undefined) {
    throw new BuildFailure("bad outcome", outcomeRead.problem);
  }
  const outcome = outcomeRead.outcome;
  writeFileSync(join(logFolder, `outcome-${round}.json`), JSON.stringify(outcome, null, 2));
  if (outcome.status !== "filled") {
    throw new BuildFailure("agent could not fill it in", outcome.reason ?? "no reason given");
  }
  const problems = filledFilesProblems({ jobFolder, sidekickId: job.sidekickId, testsBefore: prepared.testsBefore });
  if (problems.length > 0) {
    throw new BuildFailure("files wrong", problems.join("; "));
  }
  const check = await clock.time("checkMs", function checkTheFillIn() {
    return checkBuiltSidekick({ checkoutRoot: settings.checkoutRoot, jobFolder, runCheck: deps.runCheck });
  });
  writeFileSync(join(logFolder, `check-output-${round}.json`), JSON.stringify(check, null, 2));
  if (!check.ok) {
    throw new BuildFailure("check failed", JSON.stringify({ gate: check.gate, tests: check.tests, exitCode: check.exitCode }).slice(0, 1000));
  }
  return { jobFolder, startVersion: copy.version, outcome, added: addedTestFiles(jobFolder, prepared.testsBefore) };
}

// How many times the fill-in works on a fresh copy: the first, and one redo when a repair moved it
export const FILL_ROUNDS = 2;

// One fill-in, start to finish. deps: { fillClient, settings, runAgent?, agentCommand?,
// agentArgs?, runCheck?, runDeploy?, readPointer?, notify?, now?, setInterval? }. Resolves
// { status: "published" | "stopped" | "failed", ... }. Publishes only on top of the version the
// round started from.
export async function runFillJob(job, deps) {
  const { fillClient, settings } = deps;
  const now = deps.now ?? Date.now;
  const notify = deps.notify ?? macNotification;
  const environmentName = settings.deployEnvironment ?? job.environment;
  if (job.environment !== undefined && job.environment !== environmentName) {
    throw new Error(`refusing fill-in ${job.id}: claimed from ${job.environment} but would deploy to ${environmentName}`);
  }
  const clock = createFillClock(now);
  const logFolder = join(settings.logsRoot, fillFolderName(job.id));
  mkdirSync(logFolder, { recursive: true });
  mkdirSync(settings.jobsRoot, { recursive: true });
  writeFileSync(join(logFolder, "job.json"), JSON.stringify(job, null, 2));
  const heartbeat = startFillHeartbeat({ fillClient, job, intervalMs: settings.heartbeatIntervalMs ?? 5 * 60_000, setIntervalImplementation: deps.setInterval ?? setInterval });
  const moves = [];
  try {
    for (let round = 1; round <= FILL_ROUNDS; round += 1) {
      const filled = await fillOneRound({ deps, settings, job, logFolder, clock, round });
      const versionNow = await clock.time("raceCheckMs", function readTheVersionAgain() {
        return fillClient.readCopyVersion(job.id);
      });
      if (versionNow !== filled.startVersion) {
        // A repair (or anything else) published while the fill-in worked: never publish over it
        moves.push({ round, from: filled.startVersion, to: versionNow });
        continue;
      }
      stageMadeAgent(filled.jobFolder);
      const published = await clock.time("deployMs", function publishTheFillIn() {
        return publishFix({
          checkoutRoot: settings.checkoutRoot,
          sidekickId: job.sidekickId,
          userId: job.userId,
          jobFolder: filled.jobFolder,
          runDeploy: deps.runDeploy,
          readPointer: deps.readPointer,
          environmentName,
        });
      });
      writeFileSync(join(logFolder, "deploy-output.txt"), published.output ?? "");
      if (!published.ok) {
        throw new BuildFailure("deploy failed", published.problem);
      }
      const timings = clock.finish();
      const detail = filled.outcome.summary;
      await fillClient.postFillStatus(job.id, "published", { version: published.version, detail, timings });
      const result = { status: "published", version: published.version, fromVersion: filled.startVersion, rounds: round, moves, addedTests: filled.added, summary: detail, timings };
      writeFillLogs(logFolder, result);
      return { ...result, jobFolder: filled.jobFolder, logFolder };
    }
    const timings = clock.finish();
    const detail = `the copy moved while filling in, ${moves.length} times: ${JSON.stringify(moves)}`.slice(0, 1000);
    await fillClient.postFillStatus(job.id, "stopped", { detail, timings }).catch(function keepStopped() {});
    const result = { status: "stopped", detail, moves, timings };
    writeFillLogs(logFolder, result);
    await notify({ title: `Fill-in stopped: ${job.name}`, body: `${environmentName} · ${logFolder}` });
    return { ...result, logFolder };
  } catch (error) {
    const failure = error instanceof BuildFailure ? error : new BuildFailure("runner error", error.message);
    const timings = clock.finish();
    const detail = `${failure.reason}: ${String(failure.detail ?? "")}`.slice(0, 1000);
    try {
      await fillClient.postFillStatus(job.id, "failed", { detail, timings });
    } catch {
      // The Worker fails the fill-in itself when its lease runs out MAX_FILL_ATTEMPTS times.
    }
    const result = { status: "failed", reason: failure.reason, detail: failure.detail, moves, timings };
    writeFillLogs(logFolder, result);
    await notify({ title: `Fill-in failed: ${job.name}`, body: `${failure.reason} · ${environmentName} · ${logFolder}` });
    return { ...result, logFolder };
  } finally {
    clearInterval(heartbeat);
  }
}

function writeFillLogs(logFolder, result) {
  writeFileSync(join(logFolder, "result.json"), JSON.stringify(result, null, 2));
  writeFileSync(join(logFolder, "timings.json"), JSON.stringify(result.timings, null, 2));
  writeFileSync(join(logFolder, "timings.md"), `${buildTimingsTable(result.timings)}\n`);
}

// ---- the fill worker beside the job loop --------------------------------------------------------

// Claims and runs fill-ins one at a time until shouldStop(); sleeps pollIntervalMs when none waits.
// Runs beside the runner's job loop (runner.mjs), so a fill-in never holds up a build or a repair.
// fillClients: only the environments whose fill switch is on. runFill(job, fillClient) runs one.
export async function runFillWorker({ fillClients, runFill, pollIntervalMs, sleep, shouldStop = () => false, onError = () => {} }) {
  if (fillClients.length === 0) {
    return;
  }
  while (!shouldStop()) {
    let claimed = null;
    for (const fillClient of fillClients) {
      try {
        const job = await fillClient.claimFill();
        if (job !== null) {
          claimed = { job, fillClient };
          break;
        }
      } catch (error) {
        onError(new Error(`${fillClient.environment}: ${error.message}`));
      }
    }
    if (claimed === null) {
      await sleep(pollIntervalMs);
      continue;
    }
    try {
      await runFill(claimed.job, claimed.fillClient);
    } catch (error) {
      onError(error);
    }
  }
}
