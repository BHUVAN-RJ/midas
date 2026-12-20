#!/usr/bin/env node
// The Mac mini runner. Started by launchd (runner/install.sh) through runner/bin/start.sh, or by
// hand: `node runner/bin/runner.mjs`. Settings: ~/.midas-runner/env (see runner/README.md).
// One process serves every environment the env file names (live and staging, founder
// 2026-10-21), one job at a time; each job runs entirely in the environment it came from.
import { createBackendClient } from "../lib/backend.mjs";
import { anyEnvironmentRunsShield, loadEnvFile, longPollBackends, settingsForEnvironment, startupSettings } from "../lib/config.mjs";
import { claimAfterForgetting } from "../lib/forget.mjs";
import { rerunHandFixed } from "../lib/hand-fixed-rerun.mjs";
import { showDataLossAlerts } from "../lib/data-loss-alerts.mjs";
import { prepareShield } from "../lib/check.mjs";
import { claimFromEnvironments, runLoop, sleepMs, waitFromEnvironments } from "../lib/loop.mjs";
import { DEFAULT_BUILD_TIMEOUT_MS, claimBuildsThenRepairs, createBuildClient, makeBuildSwitchesFromEnv, runBuildJob } from "../lib/make-build.mjs";
import { DEFAULT_FILL_TIMEOUT_MS, createFillClient, makeFillSwitchesFromEnv, runFillJob, runFillWorker } from "../lib/make-fill.mjs";
import { runJob } from "../lib/run-job.mjs";
import { createSelfHeal } from "../lib/self-heal.mjs";
import { requireWorkingSandbox } from "../lib/sandbox.mjs";

loadEnvFile();
const settings = startupSettings();
// The agent's tests run under the macOS sandbox; without a working one the runner does not start.
await requireWorkingSandbox();

function backendFor(environmentEntry) {
  return createBackendClient({ baseUrl: environmentEntry.backendUrl, token: environmentEntry.runnerToken, environment: environmentEntry.name });
}

const backends = settings.environments.map(backendFor);

function backendName(backend) {
  return backend.environment;
}

let stopping = false;
function requestStop() {
  stopping = true;
  console.log("runner: stopping after the current job");
}
process.on("SIGTERM", requestStop);
process.on("SIGINT", requestStop);

function logError(error) {
  console.error(`runner: ${error.message}`);
}

// Jobs arrive by long poll (publish first, W7 2026-11-13): the Worker answers the moment a job can
// be claimed, so a repair no longer waits up to 30 s to be picked up. The poll is the fallback.
// Only environments that publish first are long-polled (staging only until the founder says
// live, 2026-11-14); a live job is still claimed after each wait, at most 25 s later. With no such
// environment the loop sleeps pollIntervalMs as before (an empty list would spin).
const LONG_POLL_SECONDS = 25;
const waitingBackends = longPollBackends(backends, settings.publishModes);
let waitForWork = null;
if (waitingBackends.length > 0) {
  waitForWork = waitFromEnvironments({ backends: waitingBackends, seconds: LONG_POLL_SECONDS, onError: logError });
}
for (const environmentEntry of settings.environments) {
  const publishMode = settings.publishModes[environmentEntry.name];
  console.log(`runner: serving ${environmentEntry.name} ${environmentEntry.backendUrl} (publish: ${publishMode})`);
}
if (waitForWork === null) {
  console.log(`runner: polling every ${settings.pollIntervalMs} ms`);
} else {
  const waitingNames = waitingBackends.map(backendName);
  console.log(`runner: long poll ${LONG_POLL_SECONDS} s on ${waitingNames.join(", ")}`);
}
// The shield's WebKit program is built now, not during the first job (W7: prepared ahead), and
// only when an environment runs the shield (MIDAS_<ENV>_RUNNER_SHIELD, off for live by default).
for (const environmentEntry of settings.environments) {
  const switches = settings.laneSwitches[environmentEntry.name];
  console.log(`runner: ${environmentEntry.name} shield ${switches.shield ? "on" : "off"}, notes ${switches.personNotes ? "on" : "off"}, sort answer ${switches.sortAnswer ? "on" : "off"}`);
}
if (anyEnvironmentRunsShield(settings)) {
  try {
    await prepareShield(settings.checkoutRoot);
  } catch (error) {
    logError(error);
  }
}
console.log(`runner: jobs in ${settings.jobsRoot}`);

// Reports that failed on our side re-run by themselves (founder, 2026-12-19): asked now, and again
// between jobs whenever the checkout's commit changes. Only the environments whose
// MIDAS_<ENV>_RUNNER_SELF_HEAL is on (staging by default, live off until the founder says live).
function selfHealsIn(backend) {
  return settings.laneSwitches[backend.environment]?.selfHeal === true;
}
const selfHealBackends = backends.filter(selfHealsIn);
const selfHealNames = selfHealBackends.map(backendName);
const selfHealWhere = selfHealNames.length > 0 ? selfHealNames.join(", ") : "no environment";
console.log(`runner: re-runs of our-fault failures on ${selfHealWhere}`);
const selfHeal = createSelfHeal({ backends: selfHealBackends, checkoutRoot: settings.checkoutRoot, log: console.log, onError: logError });
await selfHeal.atStart();

// Make builds the Sidekick itself (founder, 2026-11-30): build jobs are claimed only from the
// environments whose MIDAS_<ENV>_RUNNER_MAKE is on (staging by default, never live by default).
const makeBuildSwitches = makeBuildSwitchesFromEnv(process.env);
const buildClients = [];
for (const environmentEntry of settings.environments) {
  const buildsOn = makeBuildSwitches[environmentEntry.name] === true;
  console.log(`runner: ${environmentEntry.name} Make builds ${buildsOn ? "on" : "off"}`);
  if (buildsOn) {
    buildClients.push(createBuildClient({ baseUrl: environmentEntry.backendUrl, token: environmentEntry.runnerToken, environment: environmentEntry.name }));
  }
}
// Make fills a made Sidekick in after it ships (founder, 2026-12-01): MIDAS_<ENV>_RUNNER_MAKE_FILL,
// on for staging and off for live by default. A build reports Built with fill: true only where it
// is on; the fill worker below claims those fill-ins beside the job loop, one at a time.
const makeFillSwitches = makeFillSwitchesFromEnv(process.env);
const fillClients = [];
for (const environmentEntry of settings.environments) {
  const fillsOn = makeBuildSwitches[environmentEntry.name] === true && makeFillSwitches[environmentEntry.name] === true;
  console.log(`runner: ${environmentEntry.name} Make fill-ins ${fillsOn ? "on" : "off"}`);
  if (fillsOn) {
    fillClients.push(createFillClient({ baseUrl: environmentEntry.backendUrl, token: environmentEntry.runnerToken, environment: environmentEntry.name }));
  }
}
const fillTimeoutText = process.env.MIDAS_RUNNER_FILL_TIMEOUT_MS;
const fillTimeoutMs = fillTimeoutText ? Number.parseInt(fillTimeoutText, 10) : DEFAULT_FILL_TIMEOUT_MS;
// A fill-in is never urgent: the worker asks for one every 30 s when none waits
const FILL_POLL_INTERVAL_MS = 30_000;

function fillsOnFor(environmentName) {
  return makeFillSwitches[environmentName] === true;
}

const buildTimeoutText = process.env.MIDAS_RUNNER_BUILD_TIMEOUT_MS;
const buildTimeoutMs = buildTimeoutText ? Number.parseInt(buildTimeoutText, 10) : DEFAULT_BUILD_TIMEOUT_MS;

// Before claiming (at most every 10 minutes), the folders of deleted accounts are removed
const claimJob = claimAfterForgetting({
  claimJob: claimBuildsThenRepairs({ buildClients, claimRepair: claimFromEnvironments({ backends, onError: logError }), onError: logError }),
  backends,
  settings,
  onError: logError,
});

function runOneBuild(claimed) {
  const { job, buildClient } = claimed;
  console.log(`runner: build ${job.id} on ${job.environment} (${job.sidekickId}, user ${job.userId})`);
  const jobSettings = { ...settingsForEnvironment(settings, job.environment), buildTimeoutMs };
  return runBuildJob(job, { buildClient, settings: jobSettings, fillIn: fillsOnFor(job.environment) }).then(function logBuildResult(result) {
    console.log(`runner: build ${job.id} ${result.status}${result.reason ? `: ${result.reason}` : ""}`);
  });
}

function runOneFill(job, fillClient) {
  console.log(`runner: fill-in ${job.id} on ${job.environment} (${job.sidekickId}, user ${job.userId})`);
  const jobSettings = { ...settingsForEnvironment(settings, job.environment), fillTimeoutMs };
  return runFillJob(job, { fillClient, settings: jobSettings }).then(function logFillResult(result) {
    console.log(`runner: fill-in ${job.id} ${result.status}${result.reason ? `: ${result.reason}` : ""}`);
  });
}

const fillWorker = runFillWorker({
  fillClients,
  runFill: runOneFill,
  pollIntervalMs: FILL_POLL_INTERVAL_MS,
  sleep: sleepMs,
  shouldStop: () => stopping,
  onError: logError,
});

await runLoop({
  claimJob,
  runJob: function runOneJob(claimed) {
    if (claimed.kind === "build") {
      return runOneBuild(claimed);
    }
    const { job, backend } = claimed;
    console.log(`runner: job ${job.id} on ${job.environment} (${job.sidekickId}, user ${job.userId})`);
    const jobSettings = settingsForEnvironment(settings, job.environment);
    return runJob(job, { backend, settings: jobSettings }).then(function logResult(result) {
      console.log(`runner: job ${job.id} ${result.status}${result.reason ? `: ${result.reason}` : ""}`);
    });
  },
  // Between jobs: re-run jess requests whose edit the founder made by hand (founder 2026-11-02),
  // show the founder any data-loss complaint (founder 2026-11-26), and re-queue what failed on our
  // side when the code changed (founder 2026-12-19)
  whenIdle: async function betweenJobs() {
    await showDataLossAlerts({ backends, onError: logError });
    await selfHeal.whenIdle();
    return rerunHandFixed({ backends, log: console.log, onError: logError });
  },
  pollIntervalMs: settings.pollIntervalMs,
  waitForWork,
  sleep: sleepMs,
  shouldStop: () => stopping,
  onError: logError,
});
// A fill-in that is running finishes before the runner stops, like the current job
await fillWorker;
