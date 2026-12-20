// The runner's view of the backend (docs/briefs/repair-contract.md, "Job pull for the Mac").
// All with the runner token, never a user session:
//   POST /repairs/jobs/claim            -> one report (200) or none (204)
//   GET  /repairs/<id>/assets/<name>    -> bytes (200) or missing (404)
//   POST /repairs/<id>/status           -> { status, ...extra }
//   GET  /repairs/<id>/records          -> { records: [{ key, value }] } (the reporter's own)
//   POST /repairs/<id>/jess-rerun       -> the routed re-run of a pending jess request (200) or
//                                          none (204) (jess grows the Sidekick, 2026-10-21)
//   POST /repairs/<id>/jess-rerun/ops   -> { status: "done", ops } | { status: "failed", reason }
//   GET  /repairs/<id>                 -> the report; { cancelled: true } once the person tapped X
//                                          on the tag (founder, 2026-11-22)
//   POST /repairs/<id>/ask              -> { lane: "ask_back", question }: the agent could not tell
//                                          what to build; the phone shows the question card
//                                          (founder, 2026-11-23)
//   POST /repairs/<id>/stage            -> { id, stage }: what the job is doing now (editing,
//                                          checking, finishing), for the repair tag (founder,
//                                          2026-11-29)
//   POST /repairs/jobs/rerun            -> { requeued: [ids], gaveUp: [ids] }: every report that
//                                          failed on our side goes back to queued, at start and
//                                          when the runner's code changes (founder, 2026-12-19)
//   GET  /repairs/jess-reruns           -> { reports: [{ id, userId, sidekickId, kind }] }: live
//                                          reports a jess request still waits on (an edit the
//                                          founder made by hand; founder 2026-11-02)
// Asset names the runner asks for. "bundle.html", "bundle.manifest.json" and "bundle.tools.js"
// are the reporter's current copy of the Sidekick, served by the backend from the live bucket
// (tools.js only when the copy has the jess router's tools, else 404).
export const ASSET_NAMES = {
  screenshot: "screenshot.png",
  drawing: "drawing.png",
  strokes: "strokes.json",
  transcript: "transcript.txt",
  bundleHtml: "bundle.html",
  bundleManifest: "bundle.manifest.json",
  bundleTools: "bundle.tools.js",
};

// no_change (founder, 2026-10-23): the agent found nothing to change; the backend stores it as
// failed with result kind already_there, so the user sees "Already There", never "failed".
export const STATUSES = ["received", "queued", "running", "fix_ready", "deployed_live", "failed", "no_change"];

// The stages the runner may post (founder, 2026-11-29). "reading" is never posted: the Worker says
// reading for a running job that has posted nothing yet.
export const POSTED_STAGES = ["editing", "checking", "finishing"];

// The person tapped X on the repair tag (founder, 2026-11-22): the Worker answers 409
// { cancelled: true } to every status post and publish of the report. The job stops, publishes
// nothing and posts no failure.
export class RepairCancelled extends Error {
  constructor(reportId) {
    super(`repair ${reportId} was cancelled by the person`);
    this.reportId = reportId;
  }
}

// A 409 that says the report was cancelled. Reads the body of a copy, so the caller can still read it.
async function isCancelledReply(response) {
  if (response.status !== 409) {
    return false;
  }
  let body;
  try {
    body = await response.clone().json();
  } catch {
    return false;
  }
  return body !== null && typeof body === "object" && body.cancelled === true;
}

function pickFirstDefined(source, keys) {
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) {
      return source[key];
    }
  }
  return null;
}

// The claim reply as the runner uses it. Accepts the D1 row shape (snake_case) and a camelCase
// shape, and a reply that wraps the report under "report" or "job".
export function normalizeJob(reply) {
  if (reply === null || typeof reply !== "object") {
    return null;
  }
  const report = reply.report ?? reply.job ?? reply;
  const id = pickFirstDefined(report, ["id", "reportId", "report_id"]);
  const userId = pickFirstDefined(report, ["userId", "user_id"]);
  const sidekickId = pickFirstDefined(report, ["sidekickId", "sidekick_id"]);
  if (id === null || userId === null || sidekickId === null) {
    throw new Error(`claim reply lacks id, userId or sidekickId: ${JSON.stringify(reply).slice(0, 200)}`);
  }
  return {
    id: String(id),
    userId: String(userId),
    sidekickId: String(sidekickId),
    bundleVersion: pickFirstDefined(report, ["bundleVersion", "bundle_version"]),
    kind: pickFirstDefined(report, ["kind"]) ?? "unknown",
    transcript: pickFirstDefined(report, ["transcript"]) ?? "",
    device: pickFirstDefined(report, ["device"]),
    appVersion: pickFirstDefined(report, ["appVersion", "app_version"]),
    createdAt: pickFirstDefined(report, ["createdAt", "created_at"]),
    leaseExpiresAt: pickFirstDefined(reply, ["leaseExpiresAt", "lease_expires_at"]) ?? pickFirstDefined(report, ["leaseExpiresAt", "lease_expires_at"]),
    // The sort step's result (repair lanes W2, 2026-11-13): { status, lane, confidence, model,
    // answer }. The prompt shows sort.answer, the person's answer to the ask-back card, with the
    // transcript. Null on a report from before the sort.
    sort: isPlainObject(report.sort) ? report.sort : null,
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// environment: "live" or "staging", the Worker this client talks to (the runner serves both,
// founder 2026-10-21). Every job it claims carries it, so the job runs in that environment only.
export function createBackendClient({ baseUrl, token, environment = null, fetchImplementation = globalThis.fetch }) {
  // "Runner", not "Bearer": the Worker keeps the runner's token apart from user sessions
  // (backend/src/repairs.ts RUNNER_PREFIX)
  const authorizationHeader = { Authorization: `Runner ${token}` };

  async function claimJob() {
    const response = await fetchImplementation(`${baseUrl}/repairs/jobs/claim`, { method: "POST", headers: authorizationHeader });
    if (response.status === 204) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`claim failed: ${response.status}`);
    }
    const reply = await response.json();
    if (reply === null || (typeof reply === "object" && Object.keys(reply).length === 0)) {
      return null;
    }
    const job = normalizeJob(reply);
    if (environment !== null) {
      job.environment = environment;
    }
    return job;
  }

  // The asset's bytes, or null when the backend has none (404).
  async function downloadAsset(reportId, assetName) {
    const assetUrl = `${baseUrl}/repairs/${encodeURIComponent(reportId)}/assets/${encodeURIComponent(assetName)}`;
    const response = await fetchImplementation(assetUrl, { headers: authorizationHeader });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`asset ${assetName} failed: ${response.status}`);
    }
    const bytes = await response.arrayBuffer();
    return Buffer.from(bytes);
  }

  async function postStatus(reportId, status, extra = {}) {
    if (!STATUSES.includes(status)) {
      throw new Error(`unknown status "${status}"`);
    }
    const statusUrl = `${baseUrl}/repairs/${encodeURIComponent(reportId)}/status`;
    const body = JSON.stringify({ status, ...extra });
    const headers = { ...authorizationHeader, "Content-Type": "application/json" };
    const response = await fetchImplementation(statusUrl, { method: "POST", headers, body });
    if (await isCancelledReply(response)) {
      throw new RepairCancelled(reportId);
    }
    if (!response.ok) {
      throw new Error(`status ${status} failed: ${response.status}`);
    }
  }

  // The backend's own words for a refusal, e.g. " records too large (5000000 bytes, limit 4194304)".
  async function errorSuffix(response) {
    let body;
    try {
      body = await response.json();
    } catch {
      return "";
    }
    if (body === null || typeof body !== "object" || typeof body.error !== "string") {
      return "";
    }
    const sizeText = typeof body.bytes === "number" ? ` (${body.bytes} bytes, limit ${body.limit})` : "";
    return ` ${body.error}${sizeText}`;
  }

  // The reporter's latest records for the report's Sidekick (runner-only route, founder
  // 2026-10-19), as [{ key, value }]. Throws on anything but a well-formed 200: the runner never
  // publishes a schema it could not check against the user's records.
  async function listRecords(reportId) {
    const recordsUrl = `${baseUrl}/repairs/${encodeURIComponent(reportId)}/records`;
    const response = await fetchImplementation(recordsUrl, { headers: authorizationHeader });
    if (!response.ok) {
      throw new Error(`records failed: ${response.status}${await errorSuffix(response)}`);
    }
    const reply = await response.json();
    if (reply === null || typeof reply !== "object" || !Array.isArray(reply.records)) {
      throw new Error("records reply has no records list");
    }
    return reply.records;
  }

  async function postJson(path, body) {
    const headers = { ...authorizationHeader, "Content-Type": "application/json" };
    return fetchImplementation(`${baseUrl}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  }

  // The routed re-run of the pending jess request linked to the report, or null when none waits
  async function rerunJess(reportId, body) {
    const response = await postJson(`/repairs/${encodeURIComponent(reportId)}/jess-rerun`, body);
    if (response.status === 204) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`jess re-run failed: ${response.status}${await errorSuffix(response)}`);
    }
    return response.json();
  }

  async function sendJessOps(reportId, body) {
    const response = await postJson(`/repairs/${encodeURIComponent(reportId)}/jess-rerun/ops`, body);
    if (!response.ok) {
      throw new Error(`jess re-run ops failed: ${response.status}${await errorSuffix(response)}`);
    }
    return response.json();
  }

  // Live reports a jess request still waits on, as jobs ({ id, userId, sidekickId, kind })
  async function listJessReruns() {
    const response = await fetchImplementation(`${baseUrl}/repairs/jess-reruns`, { headers: authorizationHeader });
    if (!response.ok) {
      throw new Error(`jess re-runs failed: ${response.status}${await errorSuffix(response)}`);
    }
    const reply = await response.json();
    if (reply === null || typeof reply !== "object" || !Array.isArray(reply.reports)) {
      throw new Error("jess re-runs reply has no reports list");
    }
    const jobs = [];
    for (const report of reply.reports) {
      const job = normalizeJob(report);
      if (environment !== null) {
        job.environment = environment;
      }
      jobs.push(job);
    }
    return jobs;
  }

  // Account deletion (founder, 2026-11-02): done deletions whose job folders this Mac still has
  async function listForgets() {
    const response = await fetchImplementation(`${baseUrl}/account-deletions/runner/pending`, { headers: authorizationHeader });
    if (!response.ok) {
      throw new Error(`deletion list failed: ${response.status}${await errorSuffix(response)}`);
    }
    const reply = await response.json();
    if (reply === null || typeof reply !== "object" || !Array.isArray(reply.deletions)) {
      throw new Error("deletion list reply has no deletions list");
    }
    return reply.deletions;
  }

  async function confirmForget(userId, result) {
    const response = await postJson(`/account-deletions/runner/${encodeURIComponent(userId)}/cleaned`, { result });
    if (!response.ok) {
      throw new Error(`deletion clean-up report failed: ${response.status}${await errorSuffix(response)}`);
    }
  }

  // Publish first (W7, 2026-11-13; backend/src/repair-publish.ts): long poll until a job can be
  // claimed. Resolves true when one waits, false when the wait ran out. A Worker without the route
  // (404) throws; the loop then falls back to its plain poll.
  async function waitForJob(seconds) {
    const response = await fetchImplementation(`${baseUrl}/repairs/jobs/wait?seconds=${encodeURIComponent(seconds)}`, { headers: authorizationHeader });
    if (!response.ok) {
      throw new Error(`wait failed: ${response.status}`);
    }
    const reply = await response.json();
    return reply?.ready === true;
  }

  async function postPublish(reportId, step, body) {
    const response = await postJson(`/repairs/${encodeURIComponent(reportId)}/publish/${step}`, body);
    if (await isCancelledReply(response)) {
      throw new RepairCancelled(reportId);
    }
    if (!response.ok) {
      throw new Error(`publish ${step} failed: ${response.status}${await errorSuffix(response)}`);
    }
    return response.json();
  }

  // files: [{ name, body }] of one new version, stored beside the person's copy, not yet live
  async function publishFiles(reportId, { version, files }) {
    return postPublish(reportId, "files", { version, files });
  }

  // Points the person at the version. Resolves { version, previousVersion }.
  async function flipPointer(reportId, { version, pointer }) {
    return postPublish(reportId, "pointer", { version, pointer });
  }

  // Puts the person back on the version the flip replaced. Resolves { rolledBack, version }.
  async function rollBackPointer(reportId, { version, reason }) {
    return postPublish(reportId, "rollback", { version, reason });
  }

  // The tests stored with the version the person has now: { scope, version, files: { name: body } }
  async function copyTests(reportId) {
    const response = await fetchImplementation(`${baseUrl}/repairs/${encodeURIComponent(reportId)}/copy-tests`, { headers: authorizationHeader });
    if (!response.ok) {
      throw new Error(`copy tests failed: ${response.status}${await errorSuffix(response)}`);
    }
    const reply = await response.json();
    if (reply === null || typeof reply !== "object" || typeof reply.files !== "object" || reply.files === null) {
      throw new Error("copy tests reply has no files");
    }
    return reply;
  }

  // The agent could not tell what to build (founder, 2026-11-23): the question and its 2-3 options
  // go to the phone as the question card, and the job ends without publishing. Resolves the
  // Worker's reply; 409 cancelled throws RepairCancelled, any other refusal throws with its words.
  async function askQuestion(reportId, { question, options, summary }) {
    const response = await postJson(`/repairs/${encodeURIComponent(reportId)}/ask`, { question, options, summary });
    if (await isCancelledReply(response)) {
      throw new RepairCancelled(reportId);
    }
    if (!response.ok) {
      throw new Error(`ask failed: ${response.status}${await errorSuffix(response)}`);
    }
    return response.json();
  }

  // POST /repairs/<id>/stage -> { stage }: what the job is doing now (founder, 2026-11-29).
  // "stored" when the Worker took it, "refused" for any other answer it gave, "missing" when the
  // Worker has no such route (404, a Worker from before it). Cancelled throws RepairCancelled;
  // a network error throws as it is (the stage reporter swallows both kinds).
  async function postStage(reportId, stage) {
    if (!POSTED_STAGES.includes(stage)) {
      throw new Error(`unknown stage "${stage}"`);
    }
    const response = await postJson(`/repairs/${encodeURIComponent(reportId)}/stage`, { stage });
    if (await isCancelledReply(response)) {
      throw new RepairCancelled(reportId);
    }
    if (response.status === 404) {
      return "missing";
    }
    return response.ok ? "stored" : "refused";
  }

  // True once the person cancelled the repair (X on the tag). A Worker without the field, or one
  // that cannot be reached now, reads as not cancelled: the status posts still catch it.
  async function isCancelled(reportId) {
    try {
      const response = await fetchImplementation(`${baseUrl}/repairs/${encodeURIComponent(reportId)}`, { headers: authorizationHeader });
      if (!response?.ok) {
        return false;
      }
      const reply = await response.json();
      return reply !== null && typeof reply === "object" && reply.cancelled === true;
    } catch {
      return false;
    }
  }

  // The founder's data-loss alerts not shown yet (founder, 2026-11-26; GET /repairs/alerts). A Worker
  // without the route reads "alerts" as a report id (400 or 404): it has none.
  async function listAlerts() {
    const response = await fetchImplementation(`${baseUrl}/repairs/alerts`, { headers: authorizationHeader });
    if (response.status === 404 || response.status === 400) {
      return [];
    }
    if (!response.ok) {
      throw new Error(`alerts failed: ${response.status}${await errorSuffix(response)}`);
    }
    const reply = await response.json();
    if (reply === null || typeof reply !== "object" || !Array.isArray(reply.alerts)) {
      throw new Error("alerts reply has no alerts list");
    }
    return reply.alerts;
  }

  // Re-runs of what broke on our side (founder, 2026-12-19): { requeued, gaveUp } (report ids), or
  // null when the Worker has no such route (404, a Worker from before it).
  async function rerunOurFault({ version = null, why = null } = {}) {
    const response = await postJson("/repairs/jobs/rerun", { version, why });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`re-run failed: ${response.status}${await errorSuffix(response)}`);
    }
    const reply = await response.json();
    if (reply === null || typeof reply !== "object" || !Array.isArray(reply.requeued) || !Array.isArray(reply.gaveUp)) {
      throw new Error("re-run reply has no requeued and gaveUp lists");
    }
    return { requeued: reply.requeued, gaveUp: reply.gaveUp };
  }

  async function markEventDelivered(eventId) {
    const response = await fetchImplementation(`${baseUrl}/repairs/events/${encodeURIComponent(eventId)}/delivered`, { method: "POST", headers: authorizationHeader });
    if (!response.ok && response.status !== 404) {
      throw new Error(`event delivered failed: ${response.status}`);
    }
  }

  return { environment, isCancelled, listAlerts, markEventDelivered, rerunOurFault, claimJob, downloadAsset, postStatus, listRecords, rerunJess, sendJessOps, listJessReruns, listForgets, confirmForget, waitForJob, publishFiles, flipPointer, rollBackPointer, copyTests, askQuestion, postStage };
}
