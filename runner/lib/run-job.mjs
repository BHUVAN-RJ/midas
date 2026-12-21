// One repair job, start to finish:
//   running -> copy has a schema -> build job folder -> agent -> outcome -> schema only grew -> check -> every record
//   the reporter has fits the new schema -> fix_ready -> deploy to the reporter's live copy ->
//   read back and compare -> deployed_live | failed
// (contract, settled 2026-10-13: the runner publishes the fix itself, reporter's copy only.)
// Every step's output is kept under the job's log folder; the job folder itself holds only the
// Sidekick, the report and outcome.json.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { currentStoreHelper, refreshStoreHelper } from "../../backend/scripts/store-helper.mjs";
import { ASSET_NAMES, RepairCancelled } from "./backend.mjs";
import { agentEnvironment, buildClaudeArgs, linkAgentTools, runAgent } from "./agent.mjs";
import { checkAfterPublish, checkBeforePublish, checkRepair, checkSidekick, sandboxRootFor } from "./check.mjs";
import { PUBLISH_FIRST, environmentOfBackendUrl, laneSwitchOn, runnerEnvironment } from "./config.mjs";
import { compareTests, fetchCopyTests, fetchCopyTestsThroughWorker, readTestsFolder, snapshotTests, writeAgentSettings, writeTestsFolder } from "./copy-tests.mjs";
import { publishFix } from "./deploy.mjs";
import { rerunPendingRequest } from "./jess-rerun.mjs";
import { buildJobFolder, diffSidekickFiles, foreignFiles, moveAsideOldFolder, snapshotSidekickFiles } from "./job-folder.mjs";
import { macNotification } from "./notify.mjs";
import { appendPersonNoteFromOutcome } from "./person-notes.mjs";
import { COULDNT_FIX, OUR_FAULT, failKindFor, readOutcome } from "./outcome.mjs";
import { afterPublish, createStepTimer, flipToVersion, planVersion, publishFirst, rollBackVersion, timingsTable, uploadVersion } from "./publish-first.mjs";
import { ASK_RESULT, buildSystemPrompt, readMadeAgent, sortAnswerLine } from "./prompt.mjs";
import { effortFor, isSpeedTrial, speedTrialPromptText } from "./speed-trial.mjs";
import { STAGE_FINISHING, createAgentStreamWatcher, createStageReporter } from "./stage.mjs";

// The page map for a speed-trial Sidekick (speed-trial.mjs), from the copy in the job folder.
function speedTrialMapFor(jobFolder) {
  const html = readFileSync(join(jobFolder, "sidekick", "index.html"), "utf8");
  const toolsPath = join(jobFolder, "sidekick", "tools.js");
  const toolsText = existsSync(toolsPath) ? readFileSync(toolsPath, "utf8") : null;
  return speedTrialPromptText({ html, toolsText });
}
import { sandboxProfilePathFor } from "./sandbox.mjs";
import { TOOLS_REFUSAL_REASON, agentToolRemovalProblems, breakingChangeVerdict, schemaChangeProblems, undeclaredWritePrefixes } from "./schema-change.mjs";
import { buildSummary } from "./summary.mjs";
import { checkUserRecords, loadDataModules, recordFailureDetail, storedRecordSchemaProblems } from "./user-records.mjs";

// reason and detail go to the backend; missing (what the shell or SDK lacks, for an unsupported
// request) stays on the Mac: summary.md and the notification.
export class JobFailure extends Error {
  constructor(reason, detail = null, missing = null) {
    super(reason);
    this.reason = reason;
    this.detail = detail;
    this.missing = missing;
  }
}

// Every file of the report at once (W7, 2026-11-13: setup is on the way to the person); the
// transcript file only when the row has no words
async function downloadReport(backend, job) {
  function download(assetName) {
    return backend.downloadAsset(job.id, assetName);
  }
  const [html, manifest, screenshot, drawing, strokes, tools] = await Promise.all([
    download(ASSET_NAMES.bundleHtml),
    download(ASSET_NAMES.bundleManifest),
    download(ASSET_NAMES.screenshot),
    download(ASSET_NAMES.drawing),
    download(ASSET_NAMES.strokes),
    download(ASSET_NAMES.bundleTools),
  ]);
  if (html === null || manifest === null) {
    throw new JobFailure("bundle missing", "the backend has no bundle.html or bundle.manifest.json for this report");
  }
  const assets = {};
  assets[ASSET_NAMES.screenshot] = screenshot;
  assets[ASSET_NAMES.drawing] = drawing;
  assets[ASSET_NAMES.strokes] = strokes;
  if (job.transcript.trim().length === 0) {
    const transcriptBytes = await backend.downloadAsset(job.id, ASSET_NAMES.transcript);
    if (transcriptBytes !== null) {
      job.transcript = transcriptBytes.toString("utf8");
    }
  }
  if (job.transcript.trim().length === 0) {
    throw new JobFailure("transcript missing", "the report has no transcript");
  }
  // A copy without the jess router's tools has no tools.js (404 -> null)
  const toolsText = tools === null ? null : tools.toString("utf8");
  const bundle = { html: html.toString("utf8"), manifestText: manifest.toString("utf8"), toolsText };
  return { bundle, assets };
}

// The copy's tests, fetched from the live bucket with the checkout's fetch script (the base
// Sidekick's from the checkout when the copy has none stored). Returns { files, source }.
// With publish first the Worker has the runner routes (repair-publish.ts), so the tests come
// through it in one request instead of one wrangler process per file (W7, 2026-11-13). When the
// Worker cannot serve them (a client without copyTests, a Worker without the route, an error), the
// fetch script still does, slower; the output says why.
async function copyTestsFor({ checkoutRoot, sidekickId, userId, jobFolder, runFetch, environmentName, backend, reportId, publishMode }) {
  let workerNote = "";
  if (publishMode === PUBLISH_FIRST && typeof backend?.copyTests === "function") {
    try {
      return await fetchCopyTestsThroughWorker({ backend, reportId, checkoutRoot, sidekickId });
    } catch (error) {
      workerNote = `the Worker could not serve the copy's tests (${error.message}); used the fetch script\n`;
    }
  }
  try {
    const fetched = await fetchCopyTests({ checkoutRoot, sidekickId, userId, jobFolder, runFetch, environmentName });
    return { ...fetched, output: `${workerNote}${fetched.output ?? ""}` };
  } catch (error) {
    throw new JobFailure("tests missing", error.message);
  }
}

function parseManifestOrFail(manifestText, which) {
  try {
    return JSON.parse(manifestText);
  } catch {
    throw new JobFailure("check failed", `${which} manifest.json is not JSON`);
  }
}

// Every repair starts from a copy that declares its record types (founder, 2026-10-19): without
// them the shell checks nothing and there is no schema to keep backward compatible, so such a
// copy needs the schema pass first (backend/scripts/plan-user-copies.mjs lists them).
export const NO_SCHEMA_REASON = "copy has no schema";

export function checkCopyHasSchema(manifestText) {
  const manifest = parseManifestOrFail(manifestText, "the copy's");
  const types = manifest?.types;
  if (typeof types !== "object" || types === null || Array.isArray(types)) {
    throw new JobFailure(NO_SCHEMA_REASON, "the copy's manifest.json has no types; it needs the schema pass first");
  }
}

// The copy's schema may only grow (founder, 2026-10-15), and every record type the page writes
// must be declared, or the shell refuses the write on the phone. Throws a JobFailure otherwise.
export function checkSchemaChange({ manifestBeforeText, manifestAfterText, htmlAfter }) {
  const manifestBefore = parseManifestOrFail(manifestBeforeText, "the original");
  const manifestAfter = parseManifestOrFail(manifestAfterText, "the repaired");
  const problems = schemaChangeProblems(manifestBefore.types, manifestAfter.types);
  const refusal = breakingChangeVerdict({ problems });
  if (refusal !== null) {
    throw new JobFailure(refusal.reason, refusal.detail);
  }
  const undeclared = undeclaredWritePrefixes(htmlAfter, manifestAfter.types);
  if (undeclared.length > 0) {
    throw new JobFailure("schema missing", `the page writes ${undeclared.join(", ")} but manifest.json types declares no such prefix`);
  }
  const toolsRemoved = agentToolRemovalProblems(manifestBefore, manifestAfter, htmlAfter);
  if (toolsRemoved.length > 0) {
    throw new JobFailure(TOOLS_REFUSAL_REASON, toolsRemoved.join("; "));
  }
  return manifestAfter;
}

// The person's records from the job's backend; a failure to read them fails the job.
async function readReporterRecords(backend, job) {
  try {
    return await backend.listRecords(job.id);
  } catch (error) {
    throw new JobFailure("records unreadable", error.message);
  }
}

// Every record the reporter has must pass the repaired copy's schema before it is published
// (unified data plan, section 6), and the schema change must not clash with them (a new field a
// record already holds, a key that would change type). Throws a JobFailure when they cannot be
// read, the change clashes (through breakingChangeVerdict, like every breaking change) or one
// does not fit. modules: the checkout's validator.
// records: the person's records, read once before the agent (runJob, for the shield too).
async function checkReporterRecords({ records, job, manifestBefore, manifestAfter, logFolder, modules }) {
  const clashProblems = storedRecordSchemaProblems({ sidekickId: job.sidekickId, records, manifestBefore, manifest: manifestAfter, modules });
  const refusal = breakingChangeVerdict({ problems: clashProblems });
  if (refusal !== null) {
    throw new JobFailure(refusal.reason, refusal.detail);
  }
  const result = checkUserRecords({ sidekickId: job.sidekickId, records, manifest: manifestAfter, modules });
  writeFileSync(join(logFolder, "records-check.json"), JSON.stringify(result, null, 2));
  if (result.failures.length > 0) {
    throw new JobFailure("records do not fit schema", recordFailureDetail(result.failures));
  }
  return result;
}

// The copy's page gets the current store helper before the agent starts, so the copy's own tests
// (which pin the checkout's shell/sdk/midas-store.js) pass on today's SDK; a copy made before an
// SDK change holds an older helper (unified data plan, section 6). Only the checkout's helper is
// used: it is the one its tests compare with and the one the deploy ships.
export function refreshJobStoreHelper({ jobFolder, checkoutRoot }) {
  const checkoutHelperPath = join(checkoutRoot, "shell", "sdk", "midas-store.js");
  if (!existsSync(checkoutHelperPath)) {
    throw new JobFailure("runner error", `the checkout ${checkoutRoot} has no shell/sdk/midas-store.js`);
  }
  const helperText = currentStoreHelper(checkoutHelperPath);
  const pagePath = join(jobFolder, "sidekick", "index.html");
  const refresh = refreshStoreHelper(readFileSync(pagePath, "utf8"), helperText);
  if (refresh.status === "refreshed") {
    writeFileSync(pagePath, refresh.html);
  }
  return refresh.status;
}

// onCancelled: the heartbeat was refused because the person cancelled (X on the tag).
function startHeartbeat(backend, job, intervalMs, setIntervalImplementation = setInterval, onCancelled = () => {}) {
  const timer = setIntervalImplementation(function sendHeartbeat() {
    backend.postStatus(job.id, "running").catch(function noteHeartbeatError(error) {
      if (error instanceof RepairCancelled) {
        onCancelled();
      }
    });
  }, intervalMs);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  return timer;
}

// ---- the person cancelled (X on the tag, founder 2026-11-22) ------------------------------------

// How often a running job asks whether the person cancelled it. The heartbeat (5 minutes) would
// also learn it, too late to stop the agent early.
export const CANCEL_POLL_MS = 30_000;

// Watches for the cancel while the job runs: every pollMs it asks the Worker (backend.isCancelled),
// and the heartbeat reports a refused post through markCancelled. Either fires `signal`, which
// stops the agent. stop() ends the watch.
export function watchForCancel({ backend, job, pollMs = CANCEL_POLL_MS, setIntervalImplementation = setInterval }) {
  const controller = new AbortController();
  function markCancelled() {
    if (!controller.signal.aborted) {
      controller.abort();
    }
  }
  let timer = null;
  if (typeof backend.isCancelled === "function") {
    timer = setIntervalImplementation(function askWhetherCancelled() {
      backend.isCancelled(job.id).then(function abortWhenCancelled(cancelled) {
        if (cancelled) {
          markCancelled();
        }
      }, function ignoreCancelCheckError() {});
    }, pollMs);
    if (typeof timer?.unref === "function") {
      timer.unref();
    }
  }
  function stop() {
    if (timer !== null) {
      clearInterval(timer);
    }
  }
  return { signal: controller.signal, markCancelled, stop };
}

// Asks the Worker now; throws RepairCancelled when the person cancelled. Called between steps and
// right before anything is published.
async function stopIfCancelled(backend, job, cancelWatch) {
  if (cancelWatch.signal.aborted) {
    throw new RepairCancelled(job.id);
  }
  if (typeof backend.isCancelled !== "function") {
    return;
  }
  if (await backend.isCancelled(job.id)) {
    cancelWatch.markCancelled();
    throw new RepairCancelled(job.id);
  }
}

// Whether a job that stopped was cancelled: the error says so, the watch saw it, or the Worker says
// so now (a refused publish reads as a failure until asked).
async function wasCancelled(error, backend, job, cancelWatch) {
  if (error instanceof RepairCancelled || cancelWatch.signal.aborted) {
    return true;
  }
  if (typeof backend.isCancelled !== "function") {
    return false;
  }
  try {
    return await backend.isCancelled(job.id);
  } catch {
    return false;
  }
}

// A cancelled job publishes nothing and posts no failure: its work is kept in the log folder
// (cancelled.json) and the job folder is removed. The founder sees a quiet Mac notice.
async function finishCancelled({ job, jobFolder, logFolder, notify, stage }) {
  writeFileSync(join(logFolder, "cancelled.json"), JSON.stringify({ reportId: job.id, stage, at: new Date().toISOString() }, null, 2));
  if (jobFolder !== null) {
    rmSync(jobFolder, { recursive: true, force: true });
  }
  await notify({ title: `Repair cancelled: ${job.sidekickId}`, body: `The person cancelled it (${stage}). Nothing was published.` });
  return { status: "cancelled", jobFolder: null, logFolder, stage };
}

// The baseline the schema check compares against, for the agent's check tool: a read-only file in
// the log folder, outside the job folder. The runner itself compares against the text it holds
// in memory, so nothing the agent writes can move the baseline.
function writeBaselineForCheckTool(logFolder, manifestText) {
  const baselinePath = join(logFolder, "manifest-baseline.json");
  rmSync(baselinePath, { force: true });
  writeFileSync(baselinePath, manifestText);
  chmodSync(baselinePath, 0o444);
  return baselinePath;
}

// What the agent may not touch outside the job folder (founder, 2026-10-22: the agents must not
// touch the sandbox), as deny rules on top of the job-folder allow rules: the checkout (the
// runner's code, sandbox.mjs among it) and the tool link are read-only; the logs (prompts,
// baselines, other jobs) and this job's sandbox checkout and profile are off limits.
export function agentPathLimits({ settings, jobFolder }) {
  const sandboxRoot = sandboxRootFor(jobFolder);
  return {
    noEditPaths: [`${settings.checkoutRoot}/**`, `${settings.toolLinkRoot}/**`],
    noReadPaths: [`${settings.logsRoot}/**`, `${sandboxRoot}/**`, sandboxProfilePathFor(sandboxRoot)],
  };
}

// The agent's two tools at a path it can type bare (agent.mjs linkAgentTools). Settings from
// config.mjs always name the link folder; settings built by hand fall back to the folder that
// holds the jobs folder.
function linkToolsForJob(settings) {
  const linkRoot = settings.toolLinkRoot ?? dirname(settings.jobsRoot);
  try {
    return linkAgentTools({ linkRoot });
  } catch (error) {
    throw new JobFailure("runner error", error.message);
  }
}

async function loadCheckoutDataModules(checkoutRoot) {
  try {
    return await loadDataModules(checkoutRoot);
  } catch (error) {
    throw new JobFailure("runner error", error.message);
  }
}

// jess grows the Sidekick (founder 2026-10-21): the pending jess request linked to this report, if
// any, runs again now against the published tools.js. The repair is live whatever happens here;
// a failure is kept in the log folder and the backend fails the request (the phone shows Not Done).
async function rerunAfterPublish({ backend, job, jobFolder, logFolder, now }) {
  // jess files every such request as a feature (backend/src/jess-route.ts fileGrowRequest)
  if (job.kind !== "feature") {
    return { status: "none" };
  }
  const toolsPath = join(jobFolder, "sidekick", "tools.js");
  const toolsText = existsSync(toolsPath) ? readFileSync(toolsPath, "utf8") : null;
  let result;
  try {
    const records = toolsText === null ? [] : await backend.listRecords(job.id);
    result = await rerunPendingRequest({ backend, job, toolsText, records, now });
  } catch (error) {
    result = { status: "error", reason: error.message };
  }
  writeFileSync(join(logFolder, "jess-rerun.json"), JSON.stringify(result, null, 2));
  return result;
}

// The one environment a job runs in (the runner serves live and staging, founder 2026-10-21):
// the settings' publish environment, which must also be the environment the job was claimed from,
// the backend client's, and the backend URL's. Throws before anything is read or posted
// otherwise: records, report and status would come from one environment and the fix would go to
// the other.
export function jobEnvironment({ job, backend, settings }) {
  const environmentName = settings.deployEnvironment ?? runnerEnvironment();
  const sources = [
    { what: "the job was claimed from", value: job.environment ?? null },
    { what: "the backend client is", value: backend.environment ?? null },
    { what: "the backend URL is", value: settings.backendUrl ? environmentOfBackendUrl(settings.backendUrl) : null },
  ];
  for (const source of sources) {
    if (source.value !== null && source.value !== environmentName) {
      throw new Error(`refusing job ${job.id}: ${source.what} ${source.value} but the job would publish to ${environmentName}`);
    }
  }
  return environmentName;
}

function writeTimings(logFolder, timer) {
  const steps = timer.list();
  writeFileSync(join(logFolder, "timings.json"), JSON.stringify(steps, null, 2));
  writeFileSync(join(logFolder, "timings.md"), `${timingsTable(steps)}\n`);
}

// The publish-first end of a job (docs/briefs/repair-lanes.md W7), after the agent, the test
// comparison, the schema check and the runner's own records check:
//   1. this person's notes line (PERSON_NOTES.md travels inside the version, and a published
//      version never changes, so it is written before the upload; about 1 ms)
//   2. upload through the Worker | gate + shield fast part + copy's own checks, at the same time
//   3. flip the person's pointer (the Worker checks the stored files hash to what was checked)
//   4. fix_ready, deployed_live: the person is told
//   5. shield slow part; a failure rolls the copy back at once, marks the repair failed (the
//      founder gets the failed event and the edit-failed push) and tells the Mac
//   6. summary, notification, jess re-run
// Every step's time goes to timings.json and timings.md in the log folder.
// Throws a JobFailure for anything before the flip (the person keeps their copy); returns the
// job's result after it.
async function publishRepairFirst({ deps, backend, settings, job, jobFolder, logFolder, snapshotFolder, recordsBefore, outcome, diff, testReport, copyTests, helperStatus, recordsCheck, environmentName, notify }) {
  const timer = createStepTimer();
  try {
    if (laneSwitchOn(settings, "personNotes")) {
      const noteResult = await timer.time("person's notes line", async function appendNote() {
        return appendPersonNoteFromOutcome({ jobFolder, reportId: job.id, now: deps.now ? deps.now() : new Date() });
      });
      writeFileSync(join(logFolder, "person-note.json"), JSON.stringify(noteResult, null, 2));
    }

    let plan;
    try {
      plan = await planVersion({ checkoutRoot: settings.checkoutRoot, sidekickId: job.sidekickId, userId: job.userId, jobFolder });
    } catch (error) {
      throw new JobFailure("deploy failed", error.message);
    }
    const checkInputs = {
      checkoutRoot: settings.checkoutRoot,
      sidekickId: job.sidekickId,
      jobFolder,
      beforeFolder: snapshotFolder,
      records: recordsBefore,
      // A stand-in for WebKit only in the runner's own tests (as for checkRepair)
      openPageImplementation: deps.openPageImplementation ?? settings.openPageImplementation,
      // MIDAS_<ENV>_RUNNER_SHIELD off: the gate and the copy's tests before the flip, nothing after
      withShield: laneSwitchOn(settings, "shield"),
    };
    await stopIfCancelled(backend, job, deps.cancelWatch);
    const published = await publishFirst({
      timer,
      upload: function uploadNewVersion() {
        return uploadVersion({ backend, jobId: job.id, plan });
      },
      checkBeforePublish: function checksThatProtectThePerson() {
        return checkBeforePublish({ ...checkInputs, runTests: deps.runTests });
      },
      flip: async function flipThePointer() {
        // The last moment before the person sees it: a cancel stops the flip
        await stopIfCancelled(backend, job, deps.cancelWatch);
        return flipToVersion({ backend, jobId: job.id, plan });
      },
    });
    const check = published.check ?? null;
    if (check?.shield) {
      writeFileSync(join(logFolder, "shield.txt"), check.shield.report);
    }
    writeFileSync(join(logFolder, "check-output.txt"), check?.testOutput ?? "");
    if (published.status === "refused") {
      throw new JobFailure("check failed", check.problems.join("; "));
    }
    if (published.status === "failed") {
      throw new JobFailure(published.reason, published.detail);
    }

    try {
      await timer.time("status: live (the person is told)", async function markLive() {
        await backend.postStatus(job.id, "fix_ready", { summary: outcome.summary });
        await backend.postStatus(job.id, "deployed_live", { summary: outcome.summary, version: plan.version });
      });
    } catch (error) {
      // Cancelled between the flip and "live": the person asked for nothing, so the copy goes back
      if (error instanceof RepairCancelled) {
        await rollBackVersion({ backend, jobId: job.id, plan, reason: "cancelled by the person" });
      }
      throw error;
    }

    const after = await afterPublish({
      timer,
      checkAfterPublish: function slowChecks() {
        return checkAfterPublish(checkInputs);
      },
      rollBack: function rollBackNow(reason) {
        return rollBackVersion({ backend, jobId: job.id, plan, reason });
      },
      markRolledBack: function markRolledBack(reason, detail) {
        return backend.postStatus(job.id, "failed", { reason, detail, rolledBack: true });
      },
    });
    if (after.slow?.shield) {
      writeFileSync(join(logFolder, "shield-after-publish.txt"), after.slow.shield.report);
    }
    if (after.status !== "kept") {
      const rolledBack = after.status === "rolled back";
      const failureRecord = { reason: rolledBack ? after.reason : "roll back failed", detail: after.detail, version: plan.version, rollBackError: after.error ?? null };
      writeFileSync(join(logFolder, "failure.json"), JSON.stringify(failureRecord, null, 2));
      // A failed roll back leaves the broken copy live: only the founder can put it right
      const title = rolledBack ? `Rolled back: ${job.sidekickId}` : `ROLL BACK FAILED, broken copy live: ${job.sidekickId}`;
      await notify({ title, body: `${after.detail.slice(0, 160)} · ${job.userId} · ${logFolder}` });
      return { status: "failed", jobFolder, logFolder, reason: failureRecord.reason, detail: after.detail, missing: null, rolledBack };
    }

    const summary = await timer.time("summary", async function writeSummary() {
      const text = buildSummary({ job, jobFolder, outcome, diff, checkOutput: check.testOutput, logFolder, deployedVersion: plan.version, testReport: { ...testReport, source: copyTests.source }, helperStatus, recordsCheck, environmentName });
      writeFileSync(join(logFolder, "summary.md"), text);
      return text;
    });
    await timer.time("notification", function notifyFounder() {
      return notify({ title: `Fixed and live: ${job.sidekickId}`, body: `${outcome.summary.slice(0, 100)} · ${environmentName === "live" ? "live" : "on staging"} for ${job.userId} · ${logFolder}/summary.md` });
    });
    const jessRerun = await timer.time("jess re-run", function rerunJess() {
      return rerunAfterPublish({ backend, job, jobFolder, logFolder, now: deps.now });
    });
    return { status: "deployed_live", jobFolder, logFolder, summary, version: plan.version, jessRerun };
  } finally {
    writeTimings(logFolder, timer);
  }
}

// Unclear code requests become a question, never a refusal (founder, 2026-11-23, job 08b4244b):
// the agent's question and its 2-3 options go to the Worker, which turns the report into the
// question card (lane ask_back); the person's pick comes back as a new claim of the same report with
// sort.answer set. Nothing is published, so whatever the agent touched is dropped with the job folder.
// A job that already carries the person's answer is never asked again ("a picked choice never
// refused"): the agent was told so, and an ask anyway is a failure the founder sees.
async function finishWithQuestion({ backend, job, jobFolder, logFolder, outcome, diff, notify, cancelWatch }) {
  if (sortAnswerLine(job) !== null) {
    throw new JobFailure("asked after an answer", `the job already carries the person's answer; the agent asked "${outcome.question}" again`);
  }
  await stopIfCancelled(backend, job, cancelWatch);
  const askSummary = buildSummary({ job, jobFolder, outcome, diff, checkOutput: "", logFolder });
  const optionLabels = outcome.options.map(optionLabelOf);
  writeFileSync(join(logFolder, "summary.md"), `${askSummary}\n\nAsked: ${outcome.question} (${optionLabels.join(" / ")})\n`);
  try {
    await backend.askQuestion(job.id, { question: outcome.question, options: outcome.options, summary: outcome.summary });
  } catch (error) {
    if (error instanceof RepairCancelled) {
      throw error;
    }
    throw new JobFailure("question not sent", error.message);
  }
  await notify({ title: `Asked: ${job.sidekickId}`, body: `${outcome.question} ${optionLabels.join(" / ")} · ${logFolder}/summary.md` });
  return { status: "asked", jobFolder, logFolder, question: outcome.question, options: outcome.options };
}

function optionLabelOf(option) {
  return option.label;
}

// deps: { backend, settings, runFetch?, runTests?, runDeploy?, readPointer?, agentCommand?, agentArgs?, notify?, now?,
//         openPageImplementation? (the shield's page opener; settings.openPageImplementation, else WebKit) }
// settings are the job's environment's (config.mjs settingsForEnvironment).
export async function runJob(job, jobDeps) {
  let deps = jobDeps;
  const { backend, settings } = deps;
  const environmentName = jobEnvironment({ job, backend, settings });
  const notify = deps.notify ?? macNotification;
  const logFolder = join(settings.logsRoot, job.id);
  // A re-run of the same report (our-fault re-runs, an ask-back answer, a hand re-queue) starts
  // from fresh folders: the old ones are moved aside as <id>.attempt-<n>, never deleted, so their
  // read-only files (records.json, manifest-baseline.json) never block this run (founder,
  // 2026-12-19, job bd7de442: "job folder already exists", then EACCES on records.json)
  const movedAside = {
    log: moveAsideOldFolder(logFolder),
    job: moveAsideOldFolder(join(settings.jobsRoot, job.id)),
  };
  mkdirSync(logFolder, { recursive: true });
  mkdirSync(settings.jobsRoot, { recursive: true });
  writeFileSync(join(logFolder, "job.json"), JSON.stringify(job, null, 2));
  if (movedAside.log !== null || movedAside.job !== null) {
    writeFileSync(join(logFolder, "earlier-attempts.json"), JSON.stringify(movedAside, null, 2));
  }

  try {
    await backend.postStatus(job.id, "running");
  } catch (error) {
    // Cancelled between the claim and the start: nothing was done
    if (error instanceof RepairCancelled) {
      return finishCancelled({ job, jobFolder: null, logFolder, notify, stage: "before it started" });
    }
    throw error;
  }
  await notify({ title: `Repair request: ${job.sidekickId}`, body: `${job.kind}: ${job.transcript.slice(0, 120)}` });
  // X on the tag (founder, 2026-11-22): the job learns of a cancel from its own check every 30 s and
  // from a refused heartbeat; either stops the agent, and every step checks before it publishes.
  const cancelWatch = watchForCancel({ backend, job, pollMs: settings.cancelPollMs ?? CANCEL_POLL_MS, setIntervalImplementation: deps.setInterval });
  deps = { ...deps, cancelWatch };
  const heartbeat = startHeartbeat(backend, job, settings.heartbeatIntervalMs, deps.setInterval, cancelWatch.markCancelled);
  // The repair tag follows the real stage (founder, 2026-11-29): best effort, never fails the job
  const stageReporter = createStageReporter({ backend, job, onCancelled: cancelWatch.markCancelled });

  let jobFolder = null;
  try {
    const { bundle, assets } = await downloadReport(backend, job);
    await stopIfCancelled(backend, job, cancelWatch);
    checkCopyHasSchema(bundle.manifestText);
    const dataModules = await loadCheckoutDataModules(settings.checkoutRoot);
    jobFolder = buildJobFolder({ jobsRoot: settings.jobsRoot, job, bundle, assets });
    const copyTests = await copyTestsFor({ checkoutRoot: settings.checkoutRoot, sidekickId: job.sidekickId, userId: job.userId, jobFolder, runFetch: deps.runFetch, environmentName, backend, reportId: job.id, publishMode: settings.publishMode });
    writeFileSync(join(logFolder, "fetch-output.txt"), copyTests.output ?? "");
    writeTestsFolder(jobFolder, copyTests.files);
    writeAgentSettings({ jobFolder, checkoutRoot: settings.checkoutRoot });
    const strayFiles = foreignFiles(jobFolder);
    if (strayFiles.length > 0) {
      throw new JobFailure("job folder not clean", strayFiles.join(", "));
    }
    const helperStatus = refreshJobStoreHelper({ jobFolder, checkoutRoot: settings.checkoutRoot });
    writeFileSync(join(logFolder, "store-helper.txt"), `${helperStatus}\n`);
    const snapshotFolder = join(logFolder, "before");
    snapshotSidekickFiles(jobFolder, snapshotFolder);
    // The shield (repair lanes W1, founder D3) compares the copy before and after on the person's
    // own records: read them once before the agent and freeze them in the log folder, which the
    // agent cannot read; the agent's check tool gets the path through its environment.
    // MIDAS_<ENV>_RUNNER_SHIELD off (live by default, founder 2026-11-22): no shield, and the
    // records are read after the agent, as before repair lanes.
    const shieldOn = laneSwitchOn(settings, "shield");
    let recordsBefore = null;
    let recordsPath = null;
    let shieldBeforeFolder = null;
    if (shieldOn) {
      recordsBefore = await readReporterRecords(backend, job);
      recordsPath = join(logFolder, "records.json");
      writeFileSync(recordsPath, JSON.stringify(recordsBefore));
      chmodSync(recordsPath, 0o444);
      shieldBeforeFolder = snapshotFolder;
    }
    const testsBefore = readTestsFolder(jobFolder);
    snapshotTests(jobFolder, join(logFolder, "tests-before"));

    const reportFiles = JSON.parse(readFileSync(join(jobFolder, "report", "report.json"), "utf8")).files;
    // The copy's manifest before the agent: the schema baseline, kept here in memory.
    const manifestText = readFileSync(join(jobFolder, "sidekick", "manifest.json"), "utf8");
    const baselinePath = writeBaselineForCheckTool(logFolder, manifestText);
    const toolPaths = linkToolsForJob(settings);
    // jobFolder: the one repair agent shows this person's notes (the copy's PERSON_NOTES.md) in its
    // prompt; only when MIDAS_<ENV>_RUNNER_NOTES is on.
    const notesFolder = laneSwitchOn(settings, "personNotes") ? jobFolder : null;
    // The person's ask-back answer joins the transcript only when MIDAS_<ENV>_RUNNER_SORT_ANSWER is on.
    const promptJob = laneSwitchOn(settings, "sortAnswer") ? job : { ...job, sort: null };
    // A Sidekick Make built has its own repair agent in its copy's tests/ (founder, 2026-11-30)
    const madeAgentText = readMadeAgent(jobFolder);
    const basePrompt = buildSystemPrompt({ job: promptJob, reportFiles, manifestText, checkoutRoot: settings.checkoutRoot, jobFolder: notesFolder, madeAgentText, ...toolPaths });
    const systemPrompt = isSpeedTrial(job.sidekickId) ? basePrompt + speedTrialMapFor(jobFolder) : basePrompt;
    const systemPromptPath = join(logFolder, "system-prompt.md");
    writeFileSync(systemPromptPath, systemPrompt);

    await stopIfCancelled(backend, job, cancelWatch);
    const effort = effortFor(job.sidekickId);
    const args = deps.agentArgs ?? buildClaudeArgs({ systemPromptPath, model: settings.model, maxTurns: settings.maxTurns, jobFolder, effort, ...toolPaths, ...agentPathLimits({ settings, jobFolder }) });
    const environment = agentEnvironment({
      baseEnvironment: process.env,
      claudeConfigDir: settings.claudeConfigDir,
      jobFolder,
      checkoutRoot: settings.checkoutRoot,
      sidekickId: job.sidekickId,
      manifestBeforePath: baselinePath,
      beforeFolder: shieldBeforeFolder,
      recordsPath,
    });
    // Reads the agent's stream as it comes: edits under sidekick/ or tests/ and check runs become
    // the tag's Editing… and Checking…
    const agentStageWatcher = createAgentStreamWatcher({ jobFolder, checkToolPath: toolPaths.checkToolPath, onStage: stageReporter.report });
    const agentResult = await runAgent({
      command: deps.agentCommand ?? settings.claudeCommand,
      args,
      jobFolder,
      logPath: join(logFolder, "agent-stream.jsonl"),
      environment,
      timeoutMs: settings.jobTimeoutMs,
      abortSignal: cancelWatch.signal,
      onOutput: agentStageWatcher.write,
    });
    writeFileSync(join(logFolder, "agent-exit.json"), JSON.stringify(agentResult));
    if (agentResult.aborted) {
      throw new RepairCancelled(job.id);
    }
    if (agentResult.timedOut) {
      throw new JobFailure("agent timed out", `${settings.jobTimeoutMs} ms`);
    }
    if (agentResult.exitCode !== 0) {
      throw new JobFailure("agent exited with an error", `exit code ${agentResult.exitCode}`);
    }

    const strayAfterAgent = foreignFiles(jobFolder);
    if (strayAfterAgent.length > 0) {
      throw new JobFailure("agent wrote outside the Sidekick", strayAfterAgent.join(", "));
    }
    const outcomeRead = readOutcome(jobFolder);
    if (outcomeRead.problem !== undefined) {
      throw new JobFailure("bad outcome", outcomeRead.problem);
    }
    const outcome = outcomeRead.outcome;
    writeFileSync(join(logFolder, "outcome.json"), JSON.stringify(outcome, null, 2));

    const diff = diffSidekickFiles(snapshotFolder, join(jobFolder, "sidekick"));
    writeFileSync(join(logFolder, "diff.patch"), diff);

    // Existing tests may only change through test-guardian (logged); the agent may add tests.
    const testsAfter = readTestsFolder(jobFolder);
    const testReport = compareTests({ before: testsBefore, after: testsAfter });
    writeFileSync(join(logFolder, "tests-report.json"), JSON.stringify({ ...testReport, source: copyTests.source }, null, 2));
    if (testReport.problems.length > 0) {
      throw new JobFailure("test changed", testReport.problems.join("; "));
    }

    if (outcome.result === ASK_RESULT) {
      return await finishWithQuestion({ backend, job, jobFolder, logFolder, outcome, diff, notify, cancelWatch });
    }
    if (outcome.result === "unsupported") {
      // The founder reads what is missing (the agent's summary) in summary.md and the Mac
      // notification; the backend gets the user's own words as detail (founder, 2026-10-13).
      const unsupportedSummary = buildSummary({ job, jobFolder, outcome, diff, checkOutput: "", logFolder });
      writeFileSync(join(logFolder, "summary.md"), unsupportedSummary);
      throw new JobFailure("unsupported", outcome.unsupportedAction, outcome.summary);
    }
    if (outcome.result === "no_change") {
      // Not a failure to the user (founder, 2026-10-23): the Repair tag says Already There and a
      // tap shows this summary. The founder still hears of it on the Mac.
      const noChangeSummary = buildSummary({ job, jobFolder, outcome, diff, checkOutput: "", logFolder });
      writeFileSync(join(logFolder, "summary.md"), noChangeSummary);
      await backend.postStatus(job.id, "no_change", { summary: outcome.summary });
      await notify({ title: `Nothing to change: ${job.sidekickId}`, body: `${outcome.summary.slice(0, 100)} · ${logFolder}/summary.md` });
      return { status: "no_change", jobFolder, logFolder, summary: outcome.summary };
    }
    if (diff.length === 0) {
      throw new JobFailure("no change", "agent reported a fix but changed nothing");
    }
    // The agent is done with a fix: the checks, the upload and the flip are Finishing… on the tag.
    // Not awaited: the post never holds the job up.
    stageReporter.report(STAGE_FINISHING);

    const manifestAfter = checkSchemaChange({
      manifestBeforeText: manifestText,
      manifestAfterText: readFileSync(join(jobFolder, "sidekick", "manifest.json"), "utf8"),
      htmlAfter: readFileSync(join(jobFolder, "sidekick", "index.html"), "utf8"),
    });

    // Without the shield and without publish first (live's defaults, founder 2026-11-22) the steps
    // are the runner's before repair lanes (1a55606): the gate and the copy's tests, then the
    // person's records read and checked, then the wrangler publish below.
    let check = null;
    let recordsCheck;
    if (!shieldOn && settings.publishMode !== PUBLISH_FIRST) {
      check = await checkSidekick({ checkoutRoot: settings.checkoutRoot, sidekickId: job.sidekickId, jobFolder, runTests: deps.runTests });
      writeFileSync(join(logFolder, "check-output.txt"), check.testOutput ?? "");
      if (!check.ok) {
        throw new JobFailure("check failed", check.problems.join("; "));
      }
      const recordsAfterAgent = await readReporterRecords(backend, job);
      recordsCheck = await checkReporterRecords({ records: recordsAfterAgent, job, manifestBefore: JSON.parse(manifestText), manifestAfter, logFolder, modules: dataModules });
    } else {
      // The runner's own records checks first, so a clash or a record that does not fit keeps its
      // own reason ("schema not backward compatible", "records do not fit schema"); the shield's
      // records-fit check repeats the second on the same records.
      if (recordsBefore === null) {
        recordsBefore = await readReporterRecords(backend, job);
      }
      recordsCheck = await checkReporterRecords({ records: recordsBefore, job, manifestBefore: JSON.parse(manifestText), manifestAfter, logFolder, modules: dataModules });
    }
    await stopIfCancelled(backend, job, cancelWatch);

    // Publish first (W7, founder 2026-11-13): the person gets the fix once the checks that protect
    // them pass; the slow checks run after and roll the copy back when they fail.
    if (settings.publishMode === PUBLISH_FIRST) {
      return await publishRepairFirst({ deps, backend, settings, job, jobFolder, logFolder, snapshotFolder, recordsBefore, outcome, diff, testReport, copyTests, helperStatus, recordsCheck, environmentName, notify });
    }

    // Gate, then the shield (core checks from the runner's checkout), then the copy's tests.
    if (check === null) {
      check = await checkRepair({
        checkoutRoot: settings.checkoutRoot,
        sidekickId: job.sidekickId,
        jobFolder,
        beforeFolder: snapshotFolder,
        records: recordsBefore,
        runTests: deps.runTests,
        // A stand-in for WebKit, from deps or settings, only in the runner's own tests; the real
        // runner's settings (config.mjs) never carry one, so the shield opens pages in WebKit.
        openPageImplementation: deps.openPageImplementation ?? settings.openPageImplementation,
      });
      if (check.shield) {
        writeFileSync(join(logFolder, "shield.txt"), check.shield.report);
      }
      writeFileSync(join(logFolder, "check-output.txt"), check.testOutput ?? "");
      if (!check.ok) {
        throw new JobFailure("check failed", check.problems.join("; "));
      }
    }

    // This person's notes (founder, 2026-11-13, D5): one dated line for this fix, added after the
    // test comparison (the agent may not touch the log) and before the publish, which carries it.
    // Only when MIDAS_<ENV>_RUNNER_NOTES is on (off for live by default, founder 2026-11-22).
    if (laneSwitchOn(settings, "personNotes")) {
      const noteResult = appendPersonNoteFromOutcome({ jobFolder, reportId: job.id, now: deps.now ? deps.now() : new Date() });
      writeFileSync(join(logFolder, "person-note.json"), JSON.stringify(noteResult, null, 2));
    }

    await backend.postStatus(job.id, "fix_ready", { summary: outcome.summary });
    // The deploy below writes the bucket directly: the last check before the person sees it
    await stopIfCancelled(backend, job, cancelWatch);

    // Publish to the reporter's live copy and check it landed (founder, 2026-10-13). The deploy
    // and its read-back are the runner's own code; the agent is finished by now.
    const published = await publishFix({
      checkoutRoot: settings.checkoutRoot,
      sidekickId: job.sidekickId,
      userId: job.userId,
      jobFolder,
      runDeploy: deps.runDeploy,
      readPointer: deps.readPointer,
      environmentName,
    });
    writeFileSync(join(logFolder, "deploy-output.txt"), published.output ?? "");
    if (!published.ok) {
      throw new JobFailure("deploy failed", published.problem);
    }

    // A publish whose pointer could not be read back still went out (the script said so); the
    // founder is told the read-back did not confirm it, the user gets the done notice as usual
    // (founder, 2026-10-21: a published repair is always marked done).
    const readBackNote = published.readBack === "unconfirmed"
      ? `\n\nRead-back: the user's current.json could not be read back after the deploy; the deploy script reported version ${published.version} published for this user.\n`
      : "";
    const summary = buildSummary({ job, jobFolder, outcome, diff, checkOutput: check.testOutput, logFolder, deployedVersion: published.version, testReport: { ...testReport, source: copyTests.source }, helperStatus, recordsCheck, environmentName }) + readBackNote;
    writeFileSync(join(logFolder, "summary.md"), summary);
    await backend.postStatus(job.id, "deployed_live", { summary: outcome.summary, version: published.version });
    const unconfirmedNote = published.readBack === "unconfirmed" ? " · read-back unconfirmed" : "";
    await notify({ title: `Fixed and live: ${job.sidekickId}`, body: `${outcome.summary.slice(0, 100)} · ${environmentName === "live" ? "live" : "on staging"} for ${job.userId}${unconfirmedNote} · ${logFolder}/summary.md` });
    const jessRerun = await rerunAfterPublish({ backend, job, jobFolder, logFolder, now: deps.now });
    return { status: "deployed_live", jobFolder, logFolder, summary, version: published.version, jessRerun };
  } catch (error) {
    if (await wasCancelled(error, backend, job, cancelWatch)) {
      return finishCancelled({ job, jobFolder, logFolder, notify, stage: "while it ran" });
    }
    const failure = error instanceof JobFailure ? error : new JobFailure("runner error", error.message);
    const failureRecord = { reason: failure.reason, detail: failure.detail };
    // Our fault (founder, 2026-12-19): the backend keeps the person on "Editing" and the report
    // waits for a re-run. Only our_fault is said; the backend tells unsupported by its reason.
    // MIDAS_<ENV>_RUNNER_SELF_HEAL off (live by default): every such failure is couldnt_fix, as before.
    const classified = failKindFor(failure.reason);
    const failKind = classified === OUR_FAULT && !laneSwitchOn(settings, "selfHeal") ? COULDNT_FIX : classified;
    const postedFailure = failKind === OUR_FAULT ? { ...failureRecord, failKind } : failureRecord;
    writeFileSync(join(logFolder, "failure.json"), JSON.stringify({ ...failureRecord, failKind }, null, 2));
    try {
      await backend.postStatus(job.id, "failed", postedFailure);
    } catch {
      // The backend will re-queue the job when the lease ends.
    }
    const missingNote = failure.missing === null ? "" : ` · Missing: ${failure.missing}`;
    const title = failKind === OUR_FAULT ? `Repair broke on our side, re-runs on restart: ${job.sidekickId}` : `Repair failed: ${job.sidekickId}`;
    await notify({ title, body: `${failure.reason}: ${String(failure.detail ?? "").slice(0, 100)}${missingNote}` });
    return { status: "failed", jobFolder, logFolder, reason: failure.reason, detail: failure.detail, missing: failure.missing, failKind };
  } finally {
    clearInterval(heartbeat);
    cancelWatch.stop();
    stageReporter.stop();
  }
}
