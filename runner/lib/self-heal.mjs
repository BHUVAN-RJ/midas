// A failed edit never sits on "Taking a Deeper Look" forever (founder, 2026-12-19; docs/PRODUCT.md
// "Plan additions, 2026-12-19"). A job that failed on our side (runner error, agent blocked or
// crashed, timed out, no outcome.json) waits in the backend as our_fault while the person still sees
// "Editing". The runner asks every environment to re-queue those reports:
//   - when it starts (a restart usually follows a fix), and
//   - when its code version changes while it runs (the checkout's git commit; jobs read the agents,
//     checks and tests from the checkout, so a pull changes them without a restart).
// The backend caps the re-runs per report; a report past the cap becomes couldnt_fix and the founder
// gets the edit-failed alert. The founder's Mac hears of both here.
// Kept self-contained (no import from backend/): the runner folder is also run on its own.
import { execFileSync } from "node:child_process";
import { macNotification } from "./notify.mjs";

// The code version is read at most this often between jobs
export const VERSION_CHECK_INTERVAL_MS = 60_000;
export const WHY_START = "start";
export const WHY_VERSION = "version";

// The checkout's git commit, or null when it cannot be read (not a git folder, git missing).
export function readCodeVersion({ checkoutRoot, runCommand = execFileSync }) {
  try {
    const output = runCommand("git", ["-C", checkoutRoot, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const version = String(output).trim();
    return version.length === 0 ? null : version;
  } catch {
    return null;
  }
}

// One ask of every environment. One that fails, or a Worker without the route, never stops the
// others. Returns [{ environment, requeued, gaveUp }] for the environments that answered.
export async function rerunOurFaultReports({ backends, version, why, notify = macNotification, log = () => {}, onError = () => {} }) {
  const outcomes = [];
  for (const backend of backends) {
    if (typeof backend.rerunOurFault !== "function") {
      continue;
    }
    let reply;
    try {
      reply = await backend.rerunOurFault({ version, why });
    } catch (error) {
      onError(new Error(`${backend.environment}: ${error.message}`));
      continue;
    }
    if (reply === null) {
      continue;
    }
    outcomes.push({ environment: backend.environment, requeued: reply.requeued, gaveUp: reply.gaveUp });
    if (reply.requeued.length > 0) {
      log(`runner: re-queued ${reply.requeued.length} report(s) that failed on our side on ${backend.environment} (${why}): ${reply.requeued.join(", ")}`);
    }
    // Past the cap: the founder finishes these by hand (the backend's edit-failed alert says so too)
    if (reply.gaveUp.length > 0) {
      await notify({ title: `Stopped re-running (${backend.environment})`, body: `Failed on our side too often, now Taking a Deeper Look: ${reply.gaveUp.join(", ")}` });
    }
  }
  return outcomes;
}

// deps: { backends, checkoutRoot, readVersion?, now?, notify?, log?, onError?, checkIntervalMs? }
// atStart(): asks every environment once. whenIdle(): reads the code version at most every
// checkIntervalMs and asks again when it differs from the one last asked with.
export function createSelfHeal({ backends, checkoutRoot, readVersion = readCodeVersion, now = Date.now, notify = macNotification, log = () => {}, onError = () => {}, checkIntervalMs = VERSION_CHECK_INTERVAL_MS }) {
  let lastVersion = null;
  let lastCheckAt = null;

  function currentVersion() {
    return readVersion({ checkoutRoot });
  }

  async function askWith(version, why) {
    lastVersion = version;
    lastCheckAt = now();
    return rerunOurFaultReports({ backends, version, why, notify, log, onError });
  }

  async function atStart() {
    return askWith(currentVersion(), WHY_START);
  }

  async function whenIdle() {
    const checkedAt = now();
    if (lastCheckAt !== null && checkedAt - lastCheckAt < checkIntervalMs) {
      return null;
    }
    lastCheckAt = checkedAt;
    const version = currentVersion();
    // An unreadable version is no change: only a version read and different counts
    if (version === null || version === lastVersion) {
      return null;
    }
    return askWith(version, WHY_VERSION);
  }

  return { atStart, whenIdle };
}
