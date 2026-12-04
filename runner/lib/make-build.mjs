// Make's build jobs (founder, 2026-11-30; docs/PRODUCT.md section 2, "Plan additions, 2026-11-30:
// Make builds the Sidekick itself"). The Worker queues a job once the person answered the question
// cards (backend/src/make-build.ts); the runner claims it, like a repair job, and:
//   brief.json -> Claude Code with the create-sidekick skill (same sandbox and limits as a repair
//   agent) -> outcome.json -> the runner's own check (backend/scripts/check-sidekick.mjs) -> deploy
//   to this person only (deploy-sidekick.mjs --user, the repair publish) -> built | failed.
// The Sidekick's own repair agent (the job's agent.md) travels with the copy as
// tests/REPAIR_AGENT.md; every later repair of it uses that file (prompt.mjs).
// Staging only: MIDAS_<ENV>_RUNNER_MAKE, default on for staging and off for live.
//
// Job folder (<jobsRoot>/build-<id>/), the contract with the skill:
//   brief.json      { requestId, environment, userId, sidekickId, name, problem, answers, createdAt }
//   written by the agent: sidekick/index.html, sidekick/manifest.json, sidekick/tools.js,
//   tests/*.test.ts, agent.md, outcome.json { status: "built" | "failed", name, line, reason }
// Log folder (<logsRoot>/build-<id>/): job.json, system-prompt.md, agent-stream.jsonl,
// agent-exit.json, outcome.json, check-output.json, deploy-output.txt, timings.json, timings.md,
// failure.json.
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentEnvironment, buildClaudeArgs, linkAgentTools, runAgent } from "./agent.mjs";
import { ENVIRONMENT_NAMES, isPlainPath } from "./config.mjs";
import { publishFix } from "./deploy.mjs";
import { macNotification } from "./notify.mjs";
import { MADE_AGENT_FILE } from "./prompt.mjs";
import { agentPathLimits } from "./run-job.mjs";

// ---- the switch -------------------------------------------------------------------------------

// Off for live, on for staging, until the founder says live (2026-11-30). "on" or "off".
export const MAKE_BUILD_SWITCH_DEFAULTS = { live: false, staging: true };

export function makeBuildSwitchVariableName(environmentName) {
  return `MIDAS_${environmentName.toUpperCase()}_RUNNER_MAKE`;
}

export function makeBuildSwitchFromEnv(environment, environmentName) {
  const variableName = makeBuildSwitchVariableName(environmentName);
  const value = environment[variableName];
  if (value === undefined || value === "") {
    return MAKE_BUILD_SWITCH_DEFAULTS[environmentName] === true;
  }
  if (value === "on") {
    return true;
  }
  if (value === "off") {
    return false;
  }
  throw new Error(`${variableName} must be on or off, not ${value}`);
}

// { live: false, staging: true } by default.
export function makeBuildSwitchesFromEnv(environment = process.env) {
  const switches = {};
  for (const environmentName of ENVIRONMENT_NAMES) {
    switches[environmentName] = makeBuildSwitchFromEnv(environment, environmentName);
  }
  return switches;
}

// ---- the Worker's build routes ----------------------------------------------------------------

export const BUILD_STATUSES = ["running", "built", "failed"];

// The runner's view of POST /make/builds/claim and POST /make/builds/<id>/status, with the runner
// token. environment: "live" or "staging", the Worker this client talks to; every job carries it.
export function createBuildClient({ baseUrl, token, environment, fetchImplementation = globalThis.fetch }) {
  const headers = { Authorization: `Runner ${token}`, "Content-Type": "application/json" };

  // The job's brief, or null when none waits (204). A Worker without the route (404) has none.
  async function claimBuild() {
    const response = await fetchImplementation(`${baseUrl}/make/builds/claim`, { method: "POST", headers, body: "{}" });
    if (response.status === 204 || response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`build claim failed: ${response.status}`);
    }
    const brief = await response.json();
    if (brief === null || typeof brief !== "object" || typeof brief.id !== "string" || typeof brief.userId !== "string" || typeof brief.sidekickId !== "string") {
      throw new Error("build claim reply lacks id, userId or sidekickId");
    }
    return { ...brief, environment };
  }

  async function postBuildStatus(buildId, status, extra = {}) {
    if (!BUILD_STATUSES.includes(status)) {
      throw new Error(`unknown build status "${status}"`);
    }
    const body = JSON.stringify({ status, ...extra });
    const response = await fetchImplementation(`${baseUrl}/make/builds/${encodeURIComponent(buildId)}/status`, { method: "POST", headers, body });
    if (!response.ok) {
      throw new Error(`build status ${status} failed: ${response.status}`);
    }
    return response.json();
  }

  return { environment, claimBuild, postBuildStatus };
}

// One claim across the environments: a waiting build first (a person is watching Make), else the
// repair claim. buildClients: only the environments whose switch is on. Resolves
// { kind: "build", job, buildClient } or whatever claimRepair resolves (null when nothing waits).
// A build claim that fails is reported and the repair claim still runs.
export function claimBuildsThenRepairs({ buildClients, claimRepair, onError = () => {} }) {
  return async function claimNextJob() {
    for (const buildClient of buildClients) {
      let job = null;
      try {
        job = await buildClient.claimBuild();
      } catch (error) {
        onError(new Error(`${buildClient.environment}: ${error.message}`));
        continue;
      }
      if (job !== null) {
        return { kind: "build", job, buildClient };
      }
    }
    return claimRepair();
  };
}

// ---- the job folder -----------------------------------------------------------------------------

export const BRIEF_FILE = "brief.json";
export const BUILD_OUTCOME_FILE = "outcome.json";
export const AGENT_FILE = "agent.md";
export const BUILD_STATUS_VALUES = ["built", "failed"];
// What the agent must leave for a built outcome (contract with the create-sidekick skill).
export const REQUIRED_BUILD_FILES = [join("sidekick", "index.html"), join("sidekick", "manifest.json"), join("sidekick", "tools.js"), AGENT_FILE];

export function buildFolderName(buildId) {
  return `build-${buildId}`;
}

// The brief the skill reads: exactly the contract's fields.
export function briefFor(job) {
  return {
    requestId: job.requestId,
    environment: job.environment,
    userId: job.userId,
    sidekickId: job.sidekickId,
    name: job.name,
    problem: job.problem,
    answers: Array.isArray(job.answers) ? job.answers : [],
    createdAt: job.createdAt,
  };
}

// A fresh job folder with brief.json only.
export function prepareBuildFolder({ jobsRoot, job }) {
  const jobFolder = join(jobsRoot, buildFolderName(job.id));
  rmSync(jobFolder, { recursive: true, force: true });
  mkdirSync(join(jobFolder, "sidekick"), { recursive: true });
  mkdirSync(join(jobFolder, "tests"), { recursive: true });
  writeFileSync(join(jobFolder, BRIEF_FILE), `${JSON.stringify(briefFor(job), null, 2)}\n`);
  return jobFolder;
}

function trimmedText(value, maxLength) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, maxLength);
}

// outcome.json as { outcome: { status, name, line, reason } } or { problem }.
export function readBuildOutcome(jobFolder) {
  const outcomePath = join(jobFolder, BUILD_OUTCOME_FILE);
  if (!existsSync(outcomePath)) {
    return { problem: "the agent wrote no outcome.json" };
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(outcomePath, "utf8"));
  } catch {
    return { problem: "outcome.json is not JSON" };
  }
  if (parsed === null || typeof parsed !== "object" || !BUILD_STATUS_VALUES.includes(parsed.status)) {
    return { problem: 'outcome.json status must be "built" or "failed"' };
  }
  const outcome = {
    status: parsed.status,
    name: trimmedText(parsed.name, 40),
    line: trimmedText(parsed.line, 200),
    reason: trimmedText(parsed.reason, 1000),
  };
  return { outcome };
}

function isTestFile(fileName) {
  return fileName.endsWith(".test.ts");
}

// What a built outcome lacks: the contract's files, at least one test, and a manifest naming
// this Sidekick. Empty when everything is there.
export function builtFilesProblems({ jobFolder, sidekickId }) {
  const problems = [];
  for (const relativePath of REQUIRED_BUILD_FILES) {
    if (!existsSync(join(jobFolder, relativePath))) {
      problems.push(`${relativePath} is missing`);
    }
  }
  const testsFolder = join(jobFolder, "tests");
  const folderEntries = existsSync(testsFolder) ? readdirSync(testsFolder) : [];
  const testFiles = folderEntries.filter(isTestFile);
  if (testFiles.length === 0) {
    problems.push("tests/ has no .test.ts file");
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
  return problems;
}

// The Sidekick's own repair agent goes with its copy: agent.md becomes tests/REPAIR_AGENT.md, which
// the deploy stores with every version and the next repair job finds in its tests/ (prompt.mjs).
export function stageMadeAgent(jobFolder) {
  const target = join(jobFolder, "tests", MADE_AGENT_FILE);
  copyFileSync(join(jobFolder, AGENT_FILE), target);
  return target;
}

// ---- the check ----------------------------------------------------------------------------------

export const SCAFFOLD_SCRIPT = "backend/scripts/new-sidekick.mjs";
export const CHECK_SCRIPT = join("backend", "scripts", "check-sidekick.mjs");

// Runs `node <checkout>/backend/scripts/check-sidekick.mjs <jobFolder>`. Resolves
// { exitCode, stdout, stderr }.
export function runCheckScript({ checkoutRoot, jobFolder, timeoutMs = 10 * 60_000 }) {
  return new Promise(function runScript(resolve) {
    const scriptPath = join(checkoutRoot, CHECK_SCRIPT);
    const options = { cwd: join(checkoutRoot, "backend"), encoding: "utf8", maxBuffer: 20 * 1024 * 1024, timeout: timeoutMs };
    execFile(process.execPath, [scriptPath, jobFolder], options, function finishCheck(error, stdout, stderr) {
      const exitCode = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      resolve({ exitCode, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

// The last line of stdout that is a JSON object.
function lastJsonLine(stdout) {
  const trimmedOutput = stdout.trim();
  const lines = trimmedOutput.split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim();
    if (!line.startsWith("{")) {
      continue;
    }
    try {
      return JSON.parse(line);
    } catch {
      continue;
    }
  }
  try {
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

// The check's verdict: ok only when the script exited 0 and said { ok: true }. Resolves
// { ok, gate, tests, ms, exitCode, output }.
export async function checkBuiltSidekick({ checkoutRoot, jobFolder, runCheck = runCheckScript }) {
  const result = await runCheck({ checkoutRoot, jobFolder });
  const parsed = lastJsonLine(result.stdout ?? "");
  const saidOk = parsed !== null && typeof parsed === "object" && parsed.ok === true;
  return {
    ok: result.exitCode === 0 && saidOk,
    gate: parsed?.gate ?? null,
    tests: parsed?.tests ?? null,
    ms: typeof parsed?.ms === "number" ? parsed.ms : null,
    exitCode: result.exitCode,
    output: `${result.stdout ?? ""}\n${result.stderr ?? ""}`,
  };
}

// ---- the agent ----------------------------------------------------------------------------------

export const SKILL_RELATIVE_PATH = join(".claude", "skills", "create-sidekick");
export const CHECKOUT_LINK_NAME = "midas-checkout";

// The contract's user message (2026-11-30).
export function buildUserMessage(repoPath) {
  return `Build the Sidekick described in brief.json using the create-sidekick skill at ${repoPath}/.claude/skills/create-sidekick/SKILL.md.`;
}

// The checkout at a plain path (the runner's clone sits under "Application Support"; Claude
// Code's path rules need a path without spaces, as for the tools, agent.mjs linkAgentTools). Only a
// symbolic link is ever replaced. Returns the link's path.
export function linkCheckout({ linkRoot, checkoutRoot }) {
  if (typeof linkRoot !== "string" || !isPlainPath(linkRoot)) {
    throw new Error(`the link folder "${linkRoot}" must be a path without spaces or shell characters; set MIDAS_RUNNER_TOOL_LINKS`);
  }
  mkdirSync(linkRoot, { recursive: true });
  const linkPath = join(linkRoot, CHECKOUT_LINK_NAME);
  let existing = null;
  try {
    existing = lstatSync(linkPath);
  } catch {
    existing = null;
  }
  if (existing !== null && !existing.isSymbolicLink()) {
    throw new Error(`${linkPath} is a real ${existing.isDirectory() ? "folder" : "file"}, not the runner's checkout link`);
  }
  const existingTarget = existing === null ? null : readlinkSync(linkPath);
  if (existingTarget !== checkoutRoot) {
    if (existing !== null) {
      unlinkSync(linkPath);
    }
    symlinkSync(checkoutRoot, linkPath, "dir");
  }
  return linkPath;
}

// What the build agent may do beyond a repair agent: read the checkout (the skill, the docs, the
// Sidekicks it starts from) and run the skill's own scripts and the check. Editing the checkout
// stays denied (agentPathLimits).
export function buildAllowedTools(checkoutLink) {
  return [
    `Read(/${checkoutLink}/**)`,
    `Bash(node ${checkoutLink}/${SKILL_RELATIVE_PATH}/:*)`,
    `Bash(node ${checkoutLink}/${CHECK_SCRIPT}:*)`,
    // The skill's scaffold and its --sync step (agent/make-skill, 2026-12-01)
    `Bash(node ${checkoutLink}/${SCAFFOLD_SCRIPT}:*)`,
  ];
}

export function buildSystemPromptText({ job, checkoutLink }) {
  return [
    "# Make: build one Sidekick",
    "",
    `You build the Sidekick "${job.name}" (id \`${job.sidekickId}\`) for one person, from brief.json in your working folder.`,
    `Follow the create-sidekick skill: ${checkoutLink}/${SKILL_RELATIVE_PATH}/SKILL.md.`,
    "",
    "- Write only inside your working folder: sidekick/index.html, sidekick/manifest.json, sidekick/tools.js, tests/*.test.ts, agent.md, outcome.json.",
    `- manifest.json's id is exactly \`${job.sidekickId}\`.`,
    "- agent.md is this Sidekick's own repair agent: every later repair of it reads it.",
    `- Check your work with: node ${checkoutLink}/${CHECK_SCRIPT} <your working folder>`,
    '- End by writing outcome.json: { "status": "built" | "failed", "name": "...", "line": "<one line: what it does, for the person>", "reason": "<why, when failed>" }.',
    "- The person waits in Make: small first, no research, no prototypes.",
    "",
  ].join("\n");
}

// ---- one build job ------------------------------------------------------------------------------

export class BuildFailure extends Error {
  constructor(reason, detail = null) {
    super(reason);
    this.reason = reason;
    this.detail = detail;
  }
}

export const DEFAULT_BUILD_TIMEOUT_MS = 15 * 60_000;

// Milliseconds of each stage, by name, for the Worker (make_builds.timings) and timings.md.
function createStageClock(now) {
  const timings = {};
  const startedAt = now();
  async function time(name, run) {
    const stageStart = now();
    try {
      return await run();
    } finally {
      timings[name] = Math.round(now() - stageStart);
    }
  }
  function finish() {
    timings.runnerTotalMs = Math.round(now() - startedAt);
    return { ...timings };
  }
  return { time, finish, timings };
}

// The founder's table: every stage the Worker and the runner timed, in seconds.
export function buildTimingsTable(timings) {
  const lines = ["stage | takes", "---|---"];
  for (const [name, milliseconds] of Object.entries(timings)) {
    lines.push(`${name} | ${(milliseconds / 1000).toFixed(2)} s`);
  }
  return lines.join("\n");
}

function totalSeconds(timings) {
  const parts = ["questionsMs", "queueWaitMs", "runnerTotalMs"];
  let total = 0;
  for (const part of parts) {
    total += typeof timings[part] === "number" ? timings[part] : 0;
  }
  return Math.round(total / 1000);
}

function startBuildHeartbeat({ buildClient, job, intervalMs, setIntervalImplementation }) {
  const timer = setIntervalImplementation(function sendBuildHeartbeat() {
    buildClient.postBuildStatus(job.id, "running").catch(function ignoreHeartbeatError() {});
  }, intervalMs);
  if (typeof timer?.unref === "function") {
    timer.unref();
  }
  return timer;
}

// The agent's stage: the job folder, the skill through the checkout link, the same deny rules as a
// repair agent. Resolves the agent's exit ({ exitCode, timedOut }).
async function runBuildAgent({ deps, settings, job, jobFolder, logFolder }) {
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
  writeFileSync(systemPromptPath, buildSystemPromptText({ job, checkoutLink }));
  const args = deps.agentArgs ?? buildClaudeArgs({
    systemPromptPath,
    model: settings.model,
    maxTurns: settings.maxTurns,
    jobFolder,
    ...toolPaths,
    ...agentPathLimits({ settings, jobFolder }),
    userMessage: buildUserMessage(checkoutLink),
    extraAllowedTools: buildAllowedTools(checkoutLink),
  });
  const environment = agentEnvironment({ baseEnvironment: process.env, claudeConfigDir: settings.claudeConfigDir, jobFolder, checkoutRoot: settings.checkoutRoot, sidekickId: job.sidekickId });
  const run = deps.runAgent ?? runAgent;
  const agentResult = await run({
    command: deps.agentCommand ?? settings.claudeCommand,
    args,
    jobFolder,
    logPath: join(logFolder, "agent-stream.jsonl"),
    environment,
    timeoutMs: settings.buildTimeoutMs ?? DEFAULT_BUILD_TIMEOUT_MS,
  });
  writeFileSync(join(logFolder, "agent-exit.json"), JSON.stringify(agentResult));
  if (agentResult.timedOut) {
    throw new BuildFailure("agent timed out", `${settings.buildTimeoutMs ?? DEFAULT_BUILD_TIMEOUT_MS} ms`);
  }
  if (agentResult.exitCode !== 0) {
    throw new BuildFailure("agent exited with an error", `exit code ${agentResult.exitCode}`);
  }
  return agentResult;
}

// One build, start to finish. deps: { buildClient, settings, runAgent?, agentCommand?, agentArgs?,
// runCheck?, runDeploy?, readPointer?, notify?, now?, setInterval?, fillIn? }. fillIn: true asks the
// Worker to queue the fill-in once Built (make-fill.mjs). settings are the job's
// environment's (config.mjs settingsForEnvironment). Resolves { status: "built" | "failed", ... }.
// Deploys only when the agent said built, its files are there and the check passed.
export async function runBuildJob(job, deps) {
  const { buildClient, settings } = deps;
  const now = deps.now ?? Date.now;
  const notify = deps.notify ?? macNotification;
  const environmentName = settings.deployEnvironment ?? job.environment;
  if (job.environment !== undefined && job.environment !== environmentName) {
    throw new Error(`refusing build ${job.id}: claimed from ${job.environment} but would deploy to ${environmentName}`);
  }
  const clock = createStageClock(now);
  const logFolder = join(settings.logsRoot, buildFolderName(job.id));
  mkdirSync(logFolder, { recursive: true });
  mkdirSync(settings.jobsRoot, { recursive: true });
  writeFileSync(join(logFolder, "job.json"), JSON.stringify(job, null, 2));
  const heartbeat = startBuildHeartbeat({ buildClient, job, intervalMs: settings.heartbeatIntervalMs ?? 5 * 60_000, setIntervalImplementation: deps.setInterval ?? setInterval });
  let jobFolder = null;
  try {
    jobFolder = await clock.time("setupMs", function prepareFolder() {
      return prepareBuildFolder({ jobsRoot: settings.jobsRoot, job });
    });
    const builtFolder = jobFolder;
    await clock.time("agentMs", function buildWithAgent() {
      return runBuildAgent({ deps, settings, job, jobFolder: builtFolder, logFolder });
    });
    const outcomeRead = readBuildOutcome(jobFolder);
    if (outcomeRead.problem !== undefined) {
      throw new BuildFailure("bad outcome", outcomeRead.problem);
    }
    const outcome = outcomeRead.outcome;
    writeFileSync(join(logFolder, "outcome.json"), JSON.stringify(outcome, null, 2));
    if (outcome.status !== "built") {
      throw new BuildFailure("agent could not build it", outcome.reason ?? "no reason given");
    }
    const missing = builtFilesProblems({ jobFolder, sidekickId: job.sidekickId });
    if (missing.length > 0) {
      throw new BuildFailure("files missing", missing.join("; "));
    }

    const check = await clock.time("checkMs", function checkTheSidekick() {
      return checkBuiltSidekick({ checkoutRoot: settings.checkoutRoot, jobFolder: builtFolder, runCheck: deps.runCheck });
    });
    writeFileSync(join(logFolder, "check-output.json"), JSON.stringify(check, null, 2));
    if (!check.ok) {
      throw new BuildFailure("check failed", JSON.stringify({ gate: check.gate, tests: check.tests, exitCode: check.exitCode }).slice(0, 1000));
    }

    stageMadeAgent(jobFolder);
    const published = await clock.time("deployMs", function deployToThePerson() {
      return publishFix({
        checkoutRoot: settings.checkoutRoot,
        sidekickId: job.sidekickId,
        userId: job.userId,
        jobFolder: builtFolder,
        runDeploy: deps.runDeploy,
        readPointer: deps.readPointer,
        environmentName,
      });
    });
    writeFileSync(join(logFolder, "deploy-output.txt"), published.output ?? "");
    if (!published.ok) {
      throw new BuildFailure("deploy failed", published.problem);
    }

    const plan = outcome.line ?? job.name;
    const runnerTimings = clock.finish();
    const reply = await clock.time("reportMs", function reportBuilt() {
      // fillIn: the runner's MIDAS_<ENV>_RUNNER_MAKE_FILL is on; the Worker queues the fill-in on
      // this copy (founder, 2026-12-01; make-fill.mjs), which the fill worker runs in the background
      const builtBody = { plan, name: outcome.name ?? job.name, version: published.version, timings: runnerTimings };
      if (deps.fillIn === true) {
        builtBody.fill = true;
      }
      return buildClient.postBuildStatus(job.id, "built", builtBody);
    });
    const timings = { ...(job.timings ?? {}), ...runnerTimings, ...(reply?.timings ?? {}) };
    writeTimings(logFolder, timings);
    await notify({ title: `Built: ${job.name}`, body: `${totalSeconds(timings)} s · ${environmentName} for ${job.userId} · ${logFolder}/timings.md` });
    return { status: "built", jobFolder, logFolder, version: published.version, timings };
  } catch (error) {
    const failure = error instanceof BuildFailure ? error : new BuildFailure("runner error", error.message);
    const runnerTimings = clock.finish();
    const failureRecord = { reason: failure.reason, detail: failure.detail };
    writeFileSync(join(logFolder, "failure.json"), JSON.stringify(failureRecord, null, 2));
    const timings = { ...(job.timings ?? {}), ...runnerTimings };
    writeTimings(logFolder, timings);
    try {
      await buildClient.postBuildStatus(job.id, "failed", { ...failureRecord, timings: runnerTimings });
    } catch {
      // The Worker fails the job itself when the lease runs out MAX_BUILD_ATTEMPTS times.
    }
    await notify({ title: `Build failed: ${job.name}`, body: `${failure.reason}: ${String(failure.detail ?? "").slice(0, 100)} · ${logFolder}` });
    return { status: "failed", jobFolder, logFolder, reason: failure.reason, detail: failure.detail, timings };
  } finally {
    clearInterval(heartbeat);
  }
}

function writeTimings(logFolder, timings) {
  writeFileSync(join(logFolder, "timings.json"), JSON.stringify(timings, null, 2));
  writeFileSync(join(logFolder, "timings.md"), `${buildTimingsTable(timings)}\n`);
}
