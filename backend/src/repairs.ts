import { Hono } from "hono";
import type { Context, Next } from "hono";
import { requireSession } from "./auth";
import { editFailedStatements, insertedEditEventId } from "./edit-failed";
import type { EditFailedPlan } from "./edit-failed";
import { isNativeSidekick, makeFounderUserId } from "./make-sidekick";
import { alertFounderShellCant, dropStaleQuestions, handleAgentAsk, handleAnswer, handleGetLane, handleListAlerts, phoneContextFields, questionTextOf, replyFromStored, shellCantMessage, sidekickNameFor, sortAndPlace, sortSafely } from "./repair-sort";
import type { PhoneContextFields } from "./repair-sort";
import { handleUndoSetting } from "./repair-setting";
import { startRepairClock } from "./repair-timing";
import type { RepairClock } from "./repair-timing";
import { handleCancelRepair } from "./repair-cancel";
import { handleSetStage } from "./repair-stage";
import { guestRepairRefusal } from "./guest-accounts";
import { pushFetchFromEnv, sendMakeEventsAfterResponse, sendToUserDevices } from "./push";
import type { PushBindings } from "./push";
import { SIDEKICK_ID_PATTERN } from "./sidekicks";
import { boundStatement, readJsonBody, runAfterResponse, sameBytes, sha256Bytes } from "./shared-helpers";

// Repair (founder, 2026-10-13; docs/briefs/repair-contract.md). A user scribbles in a Sidekick,
// draws on the frozen screen and speaks; the shell posts the report here. Text and metadata go
// to D1 (repair_reports), screenshot / drawing / strokes to R2 under repairs/<id>/ in the
// BUNDLES bucket. The founder's Mac mini pulls jobs with a runner token (a Worker secret, never a
// user session), fixes the reporter's own copy and stops at fix_ready; the founder deploys live.
// Nothing here writes the ops table; the runner-only records route reads the reporter's own.

type RepairBindings = PushBindings & {
  DB: D1Database;
  BUNDLES: R2Bucket;
  // Shared secret for the Mac mini runner: `wrangler secret put REPAIR_RUNNER_TOKEN`.
  REPAIR_RUNNER_TOKEN?: string;
  RP_ID?: string;
  // The founder's user id (Make): a failed edit opens a thread in his inbox and pushes to him.
  MAKE_FOUNDER_USER_ID?: string;
  // The sort step's models (repair lanes, 2026-11-13): wrangler secret put OPENROUTER_API_KEY.
  OPENROUTER_API_KEY?: string;
};

type RepairVariables = {
  userId: string;
  caller: "user" | "runner";
};

export type RepairEnv = { Bindings: RepairBindings; Variables: RepairVariables };
type RepairContext = Context<RepairEnv>;

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_STROKES_BYTES = 1024 * 1024;
export const MAX_TRANSCRIPT_BYTES = 32 * 1024;
export const MAX_TIMINGS_BYTES = 256 * 1024;
// Everything in one report, with multipart overhead. Checked against Content-Length first.
export const MAX_REPORT_BYTES = 10 * 1024 * 1024;
export const LEASE_MS = 15 * 60 * 1000;
export const MAX_ATTEMPTS = 3;
// The words a fixed repair's notice carries (founder, 2026-10-13).
export const USER_DONE_TEXT = "The update you requested is done.";
// What a repair came to, in the user's terms (founder, 2026-10-23, migration 0010): the shell's
// Repair tag shows Fixed, Already There or Couldn't Fix. "Already there" is never "failed".
// Build 22 (founder, 2026-10-31): an edit that could not be made says "Check back in some time."
// and the founder is alerted to fix it by hand (edit-failed.ts).
export const RESULT_KINDS = ["fixed", "already_there", "couldnt_fix"] as const;
export type ResultKind = (typeof RESULT_KINDS)[number];
export const USER_RESULT_TEXT: Record<ResultKind, string> = {
  fixed: USER_DONE_TEXT,
  already_there: "Already there. Nothing needed to change.",
  couldnt_fix: "Check back in some time.",
};
// Every failed edit is one of three kinds (founder, 2026-12-19; migration 0025):
//   our_fault    the runner or the agent broke (the runner posts failKind "our_fault"): the person
//                hears nothing and keeps seeing "Editing"; the founder is alerted at once; the
//                runner re-queues it when it starts or its code changes (POST /repairs/jobs/rerun)
//   unsupported  the agent's outcome "unsupported" (reason UNSUPPORTED_REASON): the person gets the
//                shell_cant line once ("Alarm can't do that yet. Sent to Midas.") and the tag closes
//   couldnt_fix  everything else: "Taking a Deeper Look" and the founder's edit-failed alert
export const FAIL_KINDS = ["our_fault", "unsupported", "couldnt_fix"] as const;
export type FailKind = (typeof FAIL_KINDS)[number];
export const OUR_FAULT: FailKind = "our_fault";
export const UNSUPPORTED: FailKind = "unsupported";
export const COULDNT_FIX: FailKind = "couldnt_fix";
// The runner's reason for an unsupported outcome (runner/lib/run-job.mjs)
export const UNSUPPORTED_REASON = "unsupported";
// An our_fault report is re-queued at most this many times; then it becomes couldnt_fix and the
// founder finishes it by hand, so a job that always breaks the runner never loops
export const MAX_OUR_FAULT_RERUNS = 3;
// The founder's push for an our_fault failure (founder-facing words)
export const OUR_FAULT_PUSH_TITLE = "Edit Stuck";
// The runner's "nothing to change" outcome: stored as status failed (the status CHECK is fixed),
// told apart from a failure by result_kind already_there.
export const NO_CHANGE_STATUS = "no_change";
export const NO_CHANGE_REASON = "no change";
const MAX_SUMMARY_LENGTH = 400;

// bug: said out loud; change: shown by drawing; feature: a new capability asked by voice, maybe
// with no drawing at all (founder, 2026-10-13). A hint only; the agent decides from the transcript.
const REPORT_KINDS = new Set(["bug", "change", "feature", "unknown"]);
const BUNDLE_SCOPES = new Set(["user", "base"]);
const REPORT_ID_PATTERN = /^[0-9a-f-]{36}$/;
const MAX_SHORT_FIELD_LENGTH = 80;
// Why the phone's voice failed in a repair (repair voice bug, 2026-10-23). Cut, never refused:
// a long diagnosis must not cost the report.
export const MAX_VOICE_ERROR_LENGTH = 200;
export const VOICE_ERROR_FILE = "voice-error.json";
const RUNNER_PREFIX = "Runner ";
const ASSET_COLUMNS: Record<string, "screenshot_key" | "drawing_key" | "strokes_key"> = {
  screenshot: "screenshot_key",
  drawing: "drawing_key",
  strokes: "strokes_key",
};
// Served live from the Sidekick bucket, not stored with the report: the reporter's current copy.
const BUNDLE_ASSETS: Record<string, { fileName: string; contentType: string }> = {
  "bundle.html": { fileName: "index.html", contentType: "text/html; charset=utf-8" },
  "bundle.manifest.json": { fileName: "manifest.json", contentType: "application/json" },
  // jess router (2026-10-21): 404 when the copy has no tools.js; the runner then works without one
  "bundle.tools.js": { fileName: "tools.js", contentType: "text/javascript; charset=utf-8" },
};

type ReportRow = {
  id: string;
  user_id: string;
  sidekick_id: string;
  bundle_version: string | null;
  bundle_scope: string | null;
  kind: string;
  transcript: string;
  transcript_words: string | null;
  typed_text: string | null;
  client_report_id: string | null;
  device: string | null;
  ios_version: string | null;
  app_version: string | null;
  app_build: string | null;
  status: string;
  fail_reason: string | null;
  result_kind: string | null;
  result_summary: string | null;
  runner_id: string | null;
  lease_until: number | null;
  attempts: number;
  screenshot_key: string | null;
  drawing_key: string | null;
  strokes_key: string | null;
  created_at: string;
  updated_at: string;
  // The sort step (migration 0015); null on rows from before it.
  sort_status: string | null;
  lane: string | null;
  sort_confidence: number | null;
  sort_model: string | null;
  sort_question: string | null;
  sort_answer: string | null;
  sort_message: string | null;
  // The person tapped X on the tag (migration 0017); null otherwise.
  cancelled_at?: string | null;
  // What the running job is doing (migration 0020; founder, 2026-11-29); null otherwise.
  stage?: string | null;
  stage_at?: string | null;
  stage_attempt?: number | null;
  // Which kind of failure (migration 0025; founder, 2026-12-19); null otherwise.
  fail_kind?: string | null;
  reruns?: number | null;
};

type EventRow = {
  id: string;
  report_id: string;
  kind: string;
  created_at: string;
  sidekick_id: string;
  user_id: string;
  status: string;
  transcript: string;
  fail_reason: string | null;
  client_report_id: string | null;
  result_kind: string | null;
  result_summary: string | null;
  // 1 when the report went live before (a user deployed_live event): its later failure is a roll back
  was_live?: number | null;
  // unsupported (migration 0025): the notice carries the shell_cant line kept in sort_message
  fail_kind?: string | null;
  sort_message?: string | null;
};

const textEncoder = new TextEncoder();

function byteLength(text: string): number {
  return textEncoder.encode(text).length;
}

function nowIso(): string {
  return new Date().toISOString();
}

// ---- runner token --------------------------------------------------------------------------

export async function isRunnerToken(c: RepairContext): Promise<boolean> {
  const configuredToken = c.env.REPAIR_RUNNER_TOKEN;
  if (configuredToken === undefined || configuredToken.length === 0) {
    return false;
  }
  const authorization = c.req.header("Authorization") ?? "";
  if (!authorization.startsWith(RUNNER_PREFIX)) {
    return false;
  }
  const presentedToken = authorization.slice(RUNNER_PREFIX.length);
  const [presentedHash, configuredHash] = await Promise.all([sha256Bytes(presentedToken), sha256Bytes(configuredToken)]);
  return sameBytes(presentedHash, configuredHash);
}

// Runner-only routes. A user session is refused like any other wrong token. Also guards the jess
// re-run routes (jess-rerun.ts).
export async function requireRunner(c: RepairContext, next: Next) {
  if (!(await isRunnerToken(c))) {
    return c.json({ error: "runner token required" }, 401);
  }
  c.set("caller", "runner");
  await next();
}

// Routes the runner and the reporter may both use. The runner sees any report; a user only
// their own (checked per route with ownsReport).
async function requireRunnerOrSession(c: RepairContext, next: Next) {
  if (await isRunnerToken(c)) {
    c.set("caller", "runner");
    await next();
    return;
  }
  c.set("caller", "user");
  return requireSession(c as unknown as Parameters<typeof requireSession>[0], next);
}

// ---- rows ----------------------------------------------------------------------------------

function assetKey(reportId: string, fileName: string): string {
  return `repairs/${reportId}/${fileName}`;
}

function parseJsonOrNull(text: string | null): unknown {
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function assetNames(row: ReportRow): Record<string, string | null> {
  function fileNameOf(key: string | null): string | null {
    if (key === null) {
      return null;
    }
    return key.slice(key.lastIndexOf("/") + 1);
  }
  return {
    screenshot: fileNameOf(row.screenshot_key),
    drawing: fileNameOf(row.drawing_key),
    strokes: fileNameOf(row.strokes_key),
  };
}

function reportFromRow(row: ReportRow) {
  return {
    id: row.id,
    userId: row.user_id,
    sidekickId: row.sidekick_id,
    bundleVersion: row.bundle_version,
    bundleScope: row.bundle_scope,
    kind: row.kind,
    transcript: row.transcript,
    transcriptWords: parseJsonOrNull(row.transcript_words),
    typedText: row.typed_text,
    clientReportId: row.client_report_id,
    device: row.device,
    iosVersion: row.ios_version,
    appVersion: row.app_version,
    appBuild: row.app_build,
    status: row.status,
    failReason: row.fail_reason,
    result: row.result_kind === null ? null : { kind: row.result_kind, summary: row.result_summary },
    runnerId: row.runner_id,
    leaseUntil: row.lease_until,
    attempts: row.attempts,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    assets: assetNames(row),
    // The lane and the person's answer to the ask-back card: the repair agent reads the answer
    // with the transcript (repair lanes, 2026-11-13).
    // question: the card's words, so the agent reads which question the answer is to (the repair
    // agent's own question asks more than "What should it be?"; founder, 2026-11-23).
    sort: { status: row.sort_status, lane: row.lane, confidence: row.sort_confidence, model: row.sort_model, answer: row.sort_answer, question: questionTextOf(row.sort_question) },
    // Set when the person tapped X on the tag (founder, 2026-11-22): the runner stops the job and
    // publishes nothing.
    cancelledAt: row.cancelled_at ?? null,
    cancelled: row.cancelled_at !== null && row.cancelled_at !== undefined,
  };
}

async function readReport(db: D1Database, reportId: string): Promise<ReportRow | null> {
  const statement = boundStatement(db, "SELECT * FROM repair_reports WHERE id = ?", reportId);
  return statement.first<ReportRow>();
}

// A report another user cannot see answers exactly like one that does not exist.
function ownsReport(c: RepairContext, row: ReportRow): boolean {
  if (c.get("caller") === "runner") {
    return true;
  }
  return row.user_id === c.get("userId");
}

async function isAssigned(db: D1Database, userId: string, sidekickId: string): Promise<boolean> {
  const statement = boundStatement(db, "SELECT 1 AS assigned FROM assignments WHERE user_id = ? AND sidekick_id = ? AND removed_at IS NULL", userId, sidekickId);
  const assignment = await statement.first();
  return assignment !== null;
}

function insertEventStatement(db: D1Database, reportId: string, audience: "founder" | "user", kind: string, createdAt: string): D1PreparedStatement {
  return boundStatement(
    db,
    "INSERT INTO repair_events (id, report_id, audience, kind, created_at) VALUES (?, ?, ?, ?, ?)",
    crypto.randomUUID(),
    reportId,
    audience,
    kind,
    createdAt,
  );
}

// ---- POST /repairs -------------------------------------------------------------------------

type UploadedFile = { bytes: ArrayBuffer; contentType: string };

type CleanReport = {
  sidekickId: string;
  kind: string;
  transcript: string;
  transcriptWords: string | null;
  typedText: string | null;
  clientReportId: string | null;
  bundleVersion: string | null;
  bundleScope: string | null;
  device: string | null;
  iosVersion: string | null;
  appVersion: string | null;
  appBuild: string | null;
  strokes: string | null;
  screenshot: UploadedFile | null;
  drawing: UploadedFile | null;
  voiceError: string | null;
  // The phone follows the lane itself (founder, 2026-11-22): the Worker answers before it sorts.
  followsLane: boolean;
  // Under the circle, light or dark, the page's colours (founder, 2026-11-26; migration 0018).
  phoneContext: PhoneContextFields;
};

type Rejection = { error: string; status: 400 | 413 };

function isRejection(result: CleanReport | Rejection): result is Rejection {
  return "error" in result;
}

function isFilePart(value: unknown): value is Blob {
  return typeof value === "object" && value !== null && typeof (value as Blob).arrayBuffer === "function";
}

function shortField(form: FormData, name: string): string | null | Rejection {
  const value = form.get(name);
  if (value === null) {
    return null;
  }
  if (typeof value !== "string" || value.length > MAX_SHORT_FIELD_LENGTH) {
    return { error: `${name} must be text up to ${MAX_SHORT_FIELD_LENGTH} characters`, status: 400 };
  }
  return value;
}

// Optional and never a reason to refuse the report: text only, trimmed and cut to length.
function voiceErrorField(form: FormData): string | null {
  const value = form.get("voiceError");
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.slice(0, MAX_VOICE_ERROR_LENGTH);
}

// Images are optional: a feature request may be voice only. A part that is present but is not a
// file is still an error.
async function imagePart(form: FormData, name: string): Promise<UploadedFile | null | Rejection> {
  const value = form.get(name);
  if (value === null) {
    return null;
  }
  if (!isFilePart(value)) {
    return { error: `${name} must be a file`, status: 400 };
  }
  if (value.size > MAX_IMAGE_BYTES) {
    return { error: `${name} is over ${MAX_IMAGE_BYTES} bytes`, status: 413 };
  }
  const contentType = value.type === "image/jpeg" ? "image/jpeg" : "image/png";
  return { bytes: await value.arrayBuffer(), contentType };
}

// JSON text that must be an array: strokes and word timings.
async function jsonArrayPart(form: FormData, name: string, maxBytes: number, required: boolean): Promise<string | null | Rejection> {
  const value = form.get(name);
  if (value === null) {
    return required ? { error: `${name} is missing`, status: 400 } : null;
  }
  const text = isFilePart(value) ? await value.text() : String(value);
  if (byteLength(text) > maxBytes) {
    return { error: `${name} is over ${maxBytes} bytes`, status: 413 };
  }
  const parsed = parseJsonOrNull(text);
  if (!Array.isArray(parsed)) {
    return { error: `${name} must be a JSON array`, status: 400 };
  }
  return text;
}

// Everything the phone sends, checked. Transcript is required (founder, 2026-10-13): a drawing
// alone does not say what to change.
async function cleanReport(form: FormData): Promise<CleanReport | Rejection> {
  const sidekickId = form.get("sidekickId");
  if (typeof sidekickId !== "string" || !SIDEKICK_ID_PATTERN.test(sidekickId)) {
    return { error: "bad sidekickId", status: 400 };
  }
  const rawKind = form.get("kind");
  const kind = typeof rawKind === "string" && REPORT_KINDS.has(rawKind) ? rawKind : "unknown";

  const rawTranscript = form.get("transcript");
  const transcript = typeof rawTranscript === "string" ? rawTranscript.trim() : "";
  if (transcript.length === 0) {
    return { error: "transcript is required: say what to change", status: 400 };
  }
  if (byteLength(transcript) > MAX_TRANSCRIPT_BYTES) {
    return { error: `transcript is over ${MAX_TRANSCRIPT_BYTES} bytes`, status: 413 };
  }

  const rawTypedText = form.get("typedText");
  const typedText = typeof rawTypedText === "string" && rawTypedText.trim().length > 0 ? rawTypedText.trim() : null;
  if (typedText !== null && byteLength(typedText) > MAX_TRANSCRIPT_BYTES) {
    return { error: `typedText is over ${MAX_TRANSCRIPT_BYTES} bytes`, status: 413 };
  }

  const shortFields: Record<string, string | null> = {};
  for (const name of ["bundleVersion", "bundleScope", "clientReportId", "device", "iosVersion", "appVersion", "appBuild"]) {
    const value = shortField(form, name);
    if (value !== null && typeof value === "object") {
      return value;
    }
    shortFields[name] = value;
  }
  if (shortFields.bundleScope !== null && !BUNDLE_SCOPES.has(shortFields.bundleScope)) {
    return { error: "bundleScope must be user or base", status: 400 };
  }

  // The shell sends transcriptWords; transcriptTimings is the older name from the contract.
  const wordsPartName = form.has("transcriptWords") ? "transcriptWords" : "transcriptTimings";
  const transcriptWords = await jsonArrayPart(form, wordsPartName, MAX_TIMINGS_BYTES, false);
  if (transcriptWords !== null && typeof transcriptWords === "object") {
    return transcriptWords;
  }
  const strokes = await jsonArrayPart(form, "strokes", MAX_STROKES_BYTES, false);
  if (strokes !== null && typeof strokes === "object") {
    return strokes;
  }
  const screenshot = await imagePart(form, "screenshot");
  if (screenshot !== null && "error" in screenshot) {
    return screenshot;
  }
  const drawing = await imagePart(form, "drawing");
  if (drawing !== null && "error" in drawing) {
    return drawing;
  }

  return {
    sidekickId,
    kind,
    transcript,
    voiceError: voiceErrorField(form),
    transcriptWords,
    typedText,
    clientReportId: shortFields.clientReportId,
    bundleVersion: shortFields.bundleVersion,
    bundleScope: shortFields.bundleScope,
    device: shortFields.device,
    iosVersion: shortFields.iosVersion,
    appVersion: shortFields.appVersion,
    appBuild: shortFields.appBuild,
    strokes,
    screenshot,
    drawing,
    followsLane: form.get("laneFollow") === "1",
    phoneContext: phoneContextFields(form),
  };
}

// A retry of a report the phone already sent (same clientReportId, same user) gets the stored row.
async function existingReportForClientId(db: D1Database, userId: string, clientReportId: string | null): Promise<ReportRow | null> {
  if (clientReportId === null) {
    return null;
  }
  const statement = boundStatement(db, "SELECT * FROM repair_reports WHERE user_id = ? AND client_report_id = ?", userId, clientReportId);
  return statement.first<ReportRow>();
}

// Only the parts the phone sent are stored; a voice-only report has none.
function putAssets(bucket: R2Bucket, reportId: string, report: CleanReport): { screenshotKey: string | null; drawingKey: string | null; strokesKey: string | null; puts: Promise<unknown>[] } {
  const puts: Promise<unknown>[] = [];
  function putImage(baseName: string, file: UploadedFile | null): string | null {
    if (file === null) {
      return null;
    }
    const key = assetKey(reportId, imageFileName(baseName, file));
    puts.push(bucket.put(key, file.bytes, { httpMetadata: { contentType: file.contentType } }));
    return key;
  }
  const screenshotKey = putImage("screenshot", report.screenshot);
  const drawingKey = putImage("drawing", report.drawing);
  let strokesKey: string | null = null;
  if (report.strokes !== null) {
    strokesKey = assetKey(reportId, "strokes.json");
    puts.push(bucket.put(strokesKey, report.strokes, { httpMetadata: { contentType: "application/json" } }));
  }
  // No column for it (no migration): kept beside the report's files and in the Worker's log.
  if (report.voiceError !== null) {
    const voiceErrorBody = JSON.stringify({ voiceError: report.voiceError });
    puts.push(bucket.put(assetKey(reportId, VOICE_ERROR_FILE), voiceErrorBody, { httpMetadata: { contentType: "application/json" } }));
    console.log(JSON.stringify({ event: "repair-voice-error", reportId, voiceError: report.voiceError }));
  }
  return { screenshotKey, drawingKey, strokesKey, puts };
}

function imageFileName(baseName: string, file: UploadedFile): string {
  return file.contentType === "image/jpeg" ? `${baseName}.jpg` : `${baseName}.png`;
}

// The Worker's execution context, or null where there is none (a test that passes none).
function executionContextOf(c: RepairContext): { waitUntil(promise: Promise<unknown>): void } | null {
  try {
    return c.executionCtx;
  } catch {
    return null;
  }
}

// The files are written and their keys put on the row; true when both went through. Never throws.
async function storeAssets(c: RepairContext, reportId: string, report: CleanReport, clock: RepairClock): Promise<boolean> {
  const { screenshotKey, drawingKey, strokesKey, puts } = putAssets(c.env.BUNDLES, reportId, report);
  try {
    await Promise.all(puts);
    const storedAt = nowIso();
    const storeKeys = boundStatement(
      c.env.DB,
      "UPDATE repair_reports SET screenshot_key = ?, drawing_key = ?, strokes_key = ?, updated_at = ? WHERE id = ?",
      screenshotKey,
      drawingKey,
      strokesKey,
      storedAt,
      reportId,
    );
    await storeKeys.run();
    clock.mark("assetsStored");
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`repair files for ${reportId} not stored: ${message}`);
    return false;
  }
}

// The row is written as `received` first (sort_status sorting), then the sort starts at once and
// the files are written beside it (founder, 2026-11-26, decision h: the sort used to wait for the
// screenshot upload to R2). A runner lane is placed only once the files are stored; a crash
// between leaves a visible row that no runner claims.
async function handleCreateReport(c: RepairContext) {
  const clock = startRepairClock();
  const declaredLength = Number(c.req.header("Content-Length") ?? "0");
  if (declaredLength > MAX_REPORT_BYTES) {
    return c.json({ error: `report is over ${MAX_REPORT_BYTES} bytes` }, 413);
  }
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: "multipart form expected" }, 400);
  }
  const report = await cleanReport(form);
  clock.mark("formRead");
  if (isRejection(report)) {
    return c.json({ error: report.error }, report.status);
  }
  // Sidekicks built into the shell (jess, Make, Inbox) are not repairable (founder, 2026-10-24).
  if (isNativeSidekick(report.sidekickId)) {
    return c.json({ error: "repair not available" }, 400);
  }
  const userId = c.get("userId");
  if (!(await isAssigned(c.env.DB, userId, report.sidekickId))) {
    return c.json({ error: "no such sidekick" }, 404);
  }
  const alreadyStored = await existingReportForClientId(c.env.DB, userId, report.clientReportId);
  if (alreadyStored !== null) {
    const storedReply = { id: alreadyStored.id, status: alreadyStored.status, ...replyFromStored(alreadyStored) };
    // A phone that follows the lane learns whether the sort is still running
    if (report.followsLane) {
      return c.json({ ...storedReply, sortStatus: alreadyStored.sort_status }, 200);
    }
    return c.json(storedReply, 200);
  }
  // A guest repairs only Reminders, at most 5 times before saving (founder, 2026-11-28). A retry
  // of a report already stored was answered above, so it never counts twice.
  const guestRefusal = await guestRepairRefusal(c.env.DB, userId, report.sidekickId);
  if (guestRefusal !== null) {
    return c.json({ error: guestRefusal.error, reason: guestRefusal.reason }, guestRefusal.status);
  }

  const reportId = crypto.randomUUID();
  const createdAt = nowIso();
  const insertRow = boundStatement(
    c.env.DB,
    `INSERT INTO repair_reports (id, user_id, sidekick_id, bundle_version, bundle_scope, kind, transcript, transcript_words,
       typed_text, client_report_id, device, ios_version, app_version, app_build, status, sort_status, attempts, created_at, updated_at,
       circled, appearance, current_colours)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', 'sorting', 0, ?, ?, ?, ?, ?)`,
    reportId,
    userId,
    report.sidekickId,
    report.bundleVersion,
    report.bundleScope,
    report.kind,
    report.transcript,
    report.transcriptWords,
    report.typedText,
    report.clientReportId,
    report.device,
    report.iosVersion,
    report.appVersion,
    report.appBuild,
    createdAt,
    createdAt,
    report.phoneContext.circled,
    report.phoneContext.appearance,
    report.phoneContext.currentColours,
  );
  try {
    await insertRow.run();
  } catch {
    // Two retries of the same clientReportId raced; the first one's row wins.
    const raced = await existingReportForClientId(c.env.DB, userId, report.clientReportId);
    if (raced !== null) {
      return c.json({ id: raced.id, status: raced.status, ...replyFromStored(raced) }, 200);
    }
    return c.json({ error: "could not store the report, try again" }, 500);
  }

  clock.mark("inserted");

  // Sorted before any runner can claim it (repair lanes, 2026-11-13; repair-sort.ts). A lane the
  // runner works on queues it with the founder's request_received event; the others do not.
  const sortable = {
    id: reportId,
    user_id: userId,
    sidekick_id: report.sidekickId,
    transcript: report.transcript,
    typed_text: report.typedText,
    circled: report.phoneContext.circled,
    appearance: report.phoneContext.appearance,
    current_colours: report.phoneContext.currentColours,
  };
  // Send closes repair mode at once (founder, 2026-11-22): a phone that follows the lane gets the
  // answer once the files are stored and the sort (with the setting lane) runs on after it. Without
  // an execution context (tests) or for a phone that waits for the lane (builds before 43), the
  // answer waits for the sort too. Either way the sort starts now, beside the file writes.
  const executionContext = report.followsLane ? executionContextOf(c) : null;
  let assetsStoredResult: (stored: boolean) => void = function notYet() {};
  const assetsStored = new Promise<boolean>(function waitForAssets(resolve) {
    assetsStoredResult = resolve;
  });
  const sortOptions = { clock, assetsStored };
  if (executionContext !== null) {
    executionContext.waitUntil(sortSafely(c, sortable, report.strokes, sortOptions));
    const stored = await storeAssets(c, reportId, report, clock);
    assetsStoredResult(stored);
    if (!stored) {
      return c.json({ error: "could not store the report, try again" }, 500);
    }
    return c.json({ id: reportId, status: "received", sortStatus: "sorting", lane: null }, 201);
  }
  const sorting = sortAndPlace(c, sortable, report.strokes, null, sortOptions);
  // Seen as handled while the files are written; awaited (and thrown) below
  sorting.catch(function handledBelow() {
    return null;
  });
  const stored = await storeAssets(c, reportId, report, clock);
  assetsStoredResult(stored);
  if (!stored) {
    await sorting.catch(function sortLeftToTheLaneRoute() {
      return null;
    });
    return c.json({ error: "could not store the report, try again" }, 500);
  }
  const reply = await sorting;
  const sortedRow = await readReport(c.env.DB, reportId);
  const status = sortedRow === null ? "received" : sortedRow.status;
  return c.json({ id: reportId, status, ...reply }, 201);
}

// A repair asked for through jess (jess router, founder 2026-10-21: "make the Reminders list
// colours bigger" goes straight to the repair agent, no confirmation). The same row a voice-only
// report from the repair layer makes: no screenshot, drawing or strokes, the person's own words
// as the transcript, queued at once with the founder's request_received event. Returns the report
// id, or null when the Sidekick is not assigned to the user.
export type VoiceRepairRequest = {
  userId: string;
  sidekickId: string;
  kind: "bug" | "change" | "feature";
  transcript: string;
  bundleVersion: string | null;
  device: string | null;
  iosVersion: string | null;
  appVersion: string | null;
  appBuild: string | null;
};

// `linked` adds statements that refer to the new report (jess grows the Sidekick: its pending
// request), written in the same batch so neither exists without the other.
export async function queueVoiceRepair(db: D1Database, request: VoiceRepairRequest, linked?: (reportId: string) => D1PreparedStatement[]): Promise<string | null> {
  if (!(await isAssigned(db, request.userId, request.sidekickId))) {
    return null;
  }
  const reportId = crypto.randomUUID();
  const createdAt = nowIso();
  const transcript = request.transcript.slice(0, MAX_TRANSCRIPT_BYTES);
  const insertRow = boundStatement(
    db,
    `INSERT INTO repair_reports (id, user_id, sidekick_id, bundle_version, bundle_scope, kind, transcript, transcript_words,
       typed_text, client_report_id, device, ios_version, app_version, app_build, status, attempts, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, 'queued', 0, ?, ?)`,
    reportId,
    request.userId,
    request.sidekickId,
    request.bundleVersion,
    request.kind,
    transcript,
    request.device,
    request.iosVersion,
    request.appVersion,
    request.appBuild,
    createdAt,
    createdAt,
  );
  const founderEvent = insertEventStatement(db, reportId, "founder", "request_received", createdAt);
  const statements = [insertRow, founderEvent];
  if (linked !== undefined) {
    statements.push(...linked(reportId));
  }
  await db.batch(statements);
  return reportId;
}

// ---- GET /repairs/:id, /repairs/:id/assets/:name --------------------------------------------

async function handleGetReport(c: RepairContext) {
  const reportId = c.req.param("id") ?? "";
  if (!REPORT_ID_PATTERN.test(reportId)) {
    return c.json({ error: "bad report id" }, 400);
  }
  const row = await readReport(c.env.DB, reportId);
  if (row === null || !ownsReport(c, row)) {
    return c.json({ error: "no such report" }, 404);
  }
  return c.json(reportFromRow(row));
}

type BundlePointer = { version: string; scriptHashes: string[] };

// The reporter's current copy of the Sidekick (repair-copies layout): their own pointer under
// sidekicks/<id>/users/<uid>/ if they have one, else the shared page. This is what the agent edits.
async function currentBundleFile(bucket: R2Bucket, sidekickId: string, userId: string, fileName: string) {
  const userPrefix = `sidekicks/${sidekickId}/users/${userId}`;
  const basePrefix = `sidekicks/${sidekickId}`;
  const candidates: Array<{ prefix: string; scope: "user" | "base" }> = [
    { prefix: userPrefix, scope: "user" },
    { prefix: basePrefix, scope: "base" },
  ];
  for (const candidate of candidates) {
    const pointerObject = await bucket.get(`${candidate.prefix}/current.json`);
    if (pointerObject === null) {
      continue;
    }
    const pointer = (await pointerObject.json()) as BundlePointer;
    const fileObject = await bucket.get(`${candidate.prefix}/${pointer.version}/${fileName}`);
    if (fileObject === null) {
      return null;
    }
    return { object: fileObject, version: pointer.version, scope: candidate.scope };
  }
  return null;
}

async function serveBundleAsset(c: RepairContext, row: ReportRow, assetName: string) {
  const bundleAsset = BUNDLE_ASSETS[assetName];
  const found = await currentBundleFile(c.env.BUNDLES, row.sidekick_id, row.user_id, bundleAsset.fileName);
  if (found === null) {
    return c.json({ error: "no deployed sidekick for this report" }, 404);
  }
  return new Response(found.object.body, {
    headers: {
      "Content-Type": bundleAsset.contentType,
      "Cache-Control": "no-store",
      "X-Midas-Bundle-Version": found.version,
      "X-Midas-Bundle-Scope": found.scope,
    },
  });
}

// `name` is screenshot, drawing or strokes (with or without its file extension), or bundle.html /
// bundle.manifest.json / bundle.tools.js for the reporter's current Sidekick copy.
async function handleGetAsset(c: RepairContext) {
  const reportId = c.req.param("id") ?? "";
  const rawName = c.req.param("name") ?? "";
  if (!REPORT_ID_PATTERN.test(reportId)) {
    return c.json({ error: "no such asset" }, 404);
  }
  const baseName = rawName.replace(/\.[a-z]+$/, "");
  const column = ASSET_COLUMNS[baseName];
  const isBundleAsset = rawName in BUNDLE_ASSETS;
  if (column === undefined && !isBundleAsset) {
    return c.json({ error: "no such asset" }, 404);
  }
  const row = await readReport(c.env.DB, reportId);
  if (row === null || !ownsReport(c, row)) {
    return c.json({ error: "no such report" }, 404);
  }
  if (isBundleAsset || column === undefined) {
    return serveBundleAsset(c, row, rawName);
  }
  const key = row[column];
  if (key === null) {
    return c.json({ error: "no such asset" }, 404);
  }
  const object = await c.env.BUNDLES.get(key);
  if (object === null) {
    return c.json({ error: "asset missing" }, 500);
  }
  const contentType = object.httpMetadata?.contentType ?? "application/octet-stream";
  return new Response(object.body, { headers: { "Content-Type": contentType, "Cache-Control": "no-store" } });
}

// ---- runner: the reporter's records --------------------------------------------------------

// The most record text a records reply carries, in bytes of the stored JSON. A Worker holds the
// rows, the parsed values and the reply at once, so a copy with more than this is refused (413)
// rather than read or checked in part.
export const MAX_REPORT_RECORD_BYTES = 4 * 1024 * 1024;

// The latest op per key for one user and Sidekick: one GROUP BY over that user's ops (the
// ops_by_user_seq index finds them; no per-key subquery, so no index on key is needed). SQLite
// takes the bare columns key, value and deleted from the row holding MAX(seq), so a key whose
// latest op is a delete has deleted = 1 here and is left out by the outer WHERE.
const LATEST_OPS_SQL = [
  "SELECT key, value, deleted, MAX(seq) AS seq FROM ops",
  "WHERE user_id = ? AND sidekick_id = ? GROUP BY key",
].join(" ");

// How many live records and how many bytes of record text, so the size is known before any is read.
export const REPORT_RECORDS_SIZE_SQL = `SELECT COUNT(*) AS count, COALESCE(SUM(LENGTH(CAST(value AS BLOB))), 0) AS bytes FROM (${LATEST_OPS_SQL}) WHERE deleted = 0`;
export const REPORT_RECORDS_SQL = `SELECT key, value FROM (${LATEST_OPS_SQL}) WHERE deleted = 0 ORDER BY key`;

type RecordRow = { key: string; value: string };
type RecordsSizeRow = { count: number; bytes: number };

// GET /repairs/:id/records (runner only; founder, 2026-10-19): the reporter's latest non-deleted
// record per key for that report's Sidekick, so the runner can check them against a repaired
// copy's new schema before publishing (unified data plan, section 6). Only that user, only that
// Sidekick; nothing is written. {"records":[{key,value}]} sorted by key; 413 when the records are
// larger than MAX_REPORT_RECORD_BYTES (the runner then does not publish).
async function handleListReportRecords(c: RepairContext) {
  const reportId = c.req.param("id") ?? "";
  if (!REPORT_ID_PATTERN.test(reportId)) {
    return c.json({ error: "bad report id" }, 400);
  }
  const row = await readReport(c.env.DB, reportId);
  if (row === null) {
    return c.json({ error: "no such report" }, 404);
  }
  const sizeStatement = boundStatement(c.env.DB, REPORT_RECORDS_SIZE_SQL, row.user_id, row.sidekick_id);
  const size = await sizeStatement.first<RecordsSizeRow>();
  const totalBytes = Number(size?.bytes ?? 0);
  if (totalBytes > MAX_REPORT_RECORD_BYTES) {
    return c.json({ error: "records too large", count: Number(size?.count ?? 0), bytes: totalBytes, limit: MAX_REPORT_RECORD_BYTES }, 413);
  }
  const recordsStatement = boundStatement(c.env.DB, REPORT_RECORDS_SQL, row.user_id, row.sidekick_id);
  const queryResult = await recordsStatement.all<RecordRow>();
  const records = [];
  for (const recordRow of queryResult.results) {
    records.push({ key: recordRow.key, value: JSON.parse(recordRow.value) });
  }
  return c.json({ userId: row.user_id, sidekickId: row.sidekick_id, records });
}

// ---- runner: claim and status --------------------------------------------------------------

// A running job whose lease ran out MAX_ATTEMPTS times is failed, and the founder hears of it:
// his event, an edit thread in his inbox and a push (edit-failed.ts).
async function failExhaustedJobs(c: RepairContext, now: number) {
  const db = c.env.DB;
  const failedAt = nowIso();
  const failReason = `lease expired ${MAX_ATTEMPTS} times`;
  const failExhausted = boundStatement(
    db,
    `UPDATE repair_reports SET status = 'failed', fail_reason = ?, result_kind = 'couldnt_fix', updated_at = ?
     WHERE status = 'running' AND lease_until < ? AND attempts >= ?
     RETURNING *`,
    failReason,
    failedAt,
    now,
    MAX_ATTEMPTS,
  );
  const failed = await failExhausted.all<ReportRow>();
  const events: D1PreparedStatement[] = [];
  const alerts: Array<{ plan: EditFailedPlan; offset: number }> = [];
  for (const row of failed.results) {
    events.push(insertEventStatement(db, row.id, "founder", "failed", failedAt));
    // The reporter hears it too: the Repair tag shows Couldn't Fix (founder, 2026-10-23)
    events.push(insertEventStatement(db, row.id, "user", "failed", failedAt));
    const alert = await editFailedStatements(db, c.env, row, { reason: failReason, detail: null }, failedAt);
    if (alert !== null) {
      alerts.push({ plan: alert, offset: events.length });
      events.push(...alert.statements);
    }
  }
  if (events.length === 0) {
    return;
  }
  const batchResults = await db.batch(events);
  await pushInsertedAlerts(c, alerts, batchResults);
}

// What every claim, and every long poll for one (repair-publish.ts), sweeps first: expired
// leases, and ask-back cards left unanswered for 2 minutes (dropped while the runner polls).
export async function sweepBeforeClaim(c: RepairContext, now: number) {
  await failExhaustedJobs(c, now);
  await dropStaleQuestions(c.env.DB, now);
}

// Pushes the founder's edit-failed alerts that the batch stored now.
async function pushInsertedAlerts(c: RepairContext, alerts: Array<{ plan: EditFailedPlan; offset: number }>, batchResults: D1Result[]) {
  const eventIds: string[] = [];
  for (const alert of alerts) {
    const eventId = insertedEditEventId(alert.plan, batchResults, alert.offset);
    if (eventId !== null) {
      eventIds.push(eventId);
    }
  }
  await sendMakeEventsAfterResponse(c, eventIds);
}

// POST /repairs/jobs/claim {"runnerId"?: string} -> 200 report, or 204 when nothing waits.
// One statement picks and leases the oldest claimable job, so two runners never get the same one.
async function handleClaim(c: RepairContext) {
  const body = await readJsonBody(c);
  const runnerId = typeof body.runnerId === "string" && body.runnerId.length <= MAX_SHORT_FIELD_LENGTH ? body.runnerId : "runner";
  const now = Date.now();
  await sweepBeforeClaim(c, now);

  const claim = boundStatement(
    c.env.DB,
    `UPDATE repair_reports
     SET status = 'running', runner_id = ?, lease_until = ?, attempts = attempts + 1, updated_at = ?
     WHERE id = (
       SELECT id FROM repair_reports
       WHERE status = 'queued' OR (status = 'running' AND lease_until < ?)
       ORDER BY created_at LIMIT 1
     )
     RETURNING *`,
    runnerId,
    now + LEASE_MS,
    nowIso(),
    now,
  );
  const claimed = await claim.all<ReportRow>();
  if (claimed.results.length === 0) {
    return c.body(null, 204);
  }
  return c.json(reportFromRow(claimed.results[0]));
}

// Which status may follow which. `running -> running` renews the lease.
// `no_change` (the runner found nothing to change) is accepted from running and stored as status
// failed with result_kind already_there (migration 0010).
const ALLOWED_TRANSITIONS: Record<string, Set<string>> = {
  running: new Set(["running", "fix_ready", "failed", NO_CHANGE_STATUS]),
  fix_ready: new Set(["deployed_live", "failed"]),
  // Publish first (W7, 2026-11-13): a slow check that fails after the publish rolls the copy
  // back; only then may a live repair become failed (the body says rolledBack: true)
  deployed_live: new Set(["failed"]),
};

// The runner's one-line summary for the user, or null. Only the first line, bounded.
function summaryFrom(body: Record<string, unknown>): string | null {
  if (typeof body.summary !== "string") {
    return null;
  }
  const firstLine = body.summary.trim().split("\n")[0].trim();
  return firstLine.length === 0 ? null : firstLine.slice(0, MAX_SUMMARY_LENGTH);
}

// The runner's detail for a failure (what the check or deploy said), for the founder only.
function detailFrom(body: Record<string, unknown>): string | null {
  if (typeof body.detail !== "string") {
    return null;
  }
  const trimmed = body.detail.trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, 1000);
}

// What the user is told a status came to; null while the repair is still open.
function resultKindFor(requestedStatus: string): ResultKind | null {
  if (requestedStatus === "deployed_live") {
    return "fixed";
  }
  if (requestedStatus === NO_CHANGE_STATUS) {
    return "already_there";
  }
  if (requestedStatus === "failed") {
    return "couldnt_fix";
  }
  return null;
}

// Which kind of failure a failed status is (founder, 2026-12-19). The runner says our_fault
// itself (failKind); an unsupported outcome is told by its reason; a roll back, and anything an
// older runner posts, is couldnt_fix as before.
export function failKindFrom(body: Record<string, unknown>, reason: string | null): FailKind {
  if (body.rolledBack === true) {
    return COULDNT_FIX;
  }
  if (body.failKind === OUR_FAULT) {
    return OUR_FAULT;
  }
  if (reason === UNSUPPORTED_REASON) {
    return UNSUPPORTED;
  }
  return COULDNT_FIX;
}

// The founder hears of an our_fault failure at once (a push to his phones); the runner's Mac
// notification says the same on the Mac. Logged, never thrown.
async function alertFounderOurFault(env: RepairBindings, row: ReportRow, reason: string): Promise<void> {
  const founderId = makeFounderUserId(env);
  if (founderId === null) {
    return;
  }
  const payload = {
    aps: { alert: { title: OUR_FAULT_PUSH_TITLE, body: `${row.sidekick_id}: ${reason}. Runs again when the runner starts.` }, sound: "default" },
    founderAlert: { kind: "repair-our-fault", reportId: row.id, userId: row.user_id, sidekickId: row.sidekick_id },
  };
  try {
    await sendToUserDevices(env.DB, env, founderId, payload, pushFetchFromEnv(env), Date.now());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`repair our_fault alert for ${row.id} failed: ${message}`);
  }
}

// An unsupported request turns into the shell_cant lane with its line: the phone's lane poll (it
// asks the lane of every edit still on its way) shows the line once and the tag closes. Only a
// report jess sent (no phone report id, so no lane poll) gets a user notice too; on the phone's
// own reports a notice would read as a result on older builds.
async function unsupportedStatements(c: RepairContext, row: ReportRow, changedAt: string): Promise<{ statements: D1PreparedStatement[]; sidekickName: string }> {
  const sidekickName = await sidekickNameFor(c.env.BUNDLES, row.sidekick_id, row.user_id);
  const statements = [
    boundStatement(c.env.DB, "UPDATE repair_reports SET lane = 'shell_cant', sort_message = ? WHERE id = ?", shellCantMessage(sidekickName), row.id),
  ];
  if (row.client_report_id === null) {
    statements.push(insertEventStatement(c.env.DB, row.id, "user", "failed", changedAt));
  }
  return { statements, sidekickName };
}

// POST /repairs/:id/status {"status": ..., "reason"?: string, "failKind"?: "our_fault"}
async function handleSetStatus(c: RepairContext) {
  const reportId = c.req.param("id") ?? "";
  if (!REPORT_ID_PATTERN.test(reportId)) {
    return c.json({ error: "bad report id" }, 400);
  }
  const body = await readJsonBody(c);
  const requestedStatus = typeof body.status === "string" ? body.status : "";
  const isNoChange = requestedStatus === NO_CHANGE_STATUS;
  const reason = isNoChange ? NO_CHANGE_REASON : typeof body.reason === "string" ? body.reason.slice(0, 1000) : null;
  const row = await readReport(c.env.DB, reportId);
  if (row === null) {
    return c.json({ error: "no such report" }, 404);
  }
  // A cancelled repair (X on the tag, founder 2026-11-22): every status the runner posts, the
  // heartbeat included, is refused with cancelled: true, so the job stops and publishes nothing.
  if (row.cancelled_at !== null && row.cancelled_at !== undefined) {
    return c.json({ error: "cancelled", cancelled: true }, 409);
  }
  const allowed = ALLOWED_TRANSITIONS[row.status];
  if (allowed === undefined || !allowed.has(requestedStatus)) {
    return c.json({ error: `cannot go from ${row.status} to ${requestedStatus || "nothing"}` }, 409);
  }
  if (requestedStatus === "failed" && (reason === null || reason.length === 0)) {
    return c.json({ error: "failed needs a reason" }, 400);
  }
  if (row.status === "deployed_live" && body.rolledBack !== true) {
    return c.json({ error: "a live repair becomes failed only after its roll back" }, 409);
  }

  // The stored status: "no change" keeps the founder's flow (status failed, reason "no change")
  const nextStatus = isNoChange ? "failed" : requestedStatus;
  const failKind = requestedStatus === "failed" ? failKindFrom(body, reason) : null;
  // our_fault and unsupported never reach the person as Couldn't Fix ("Taking a Deeper Look")
  const quietFailure = failKind === OUR_FAULT || failKind === UNSUPPORTED;
  const resultKind = quietFailure ? null : resultKindFor(requestedStatus);
  // A failure's reason is the founder's, never shown to the user: no summary for couldnt_fix
  const resultSummary = resultKind === "fixed" || resultKind === "already_there" ? summaryFrom(body) : null;
  const storedResultKind = quietFailure ? null : resultKind ?? row.result_kind ?? null;
  const storedResultSummary = quietFailure ? null : resultKind === null ? row.result_summary ?? null : resultSummary;
  const changedAt = nowIso();
  const leaseUntil = nextStatus === "running" ? Date.now() + LEASE_MS : row.lease_until;
  const statements: D1PreparedStatement[] = [
    boundStatement(
      c.env.DB,
      "UPDATE repair_reports SET status = ?, fail_reason = ?, result_kind = ?, result_summary = ?, fail_kind = ?, lease_until = ?, updated_at = ? WHERE id = ?",
      nextStatus,
      nextStatus === "failed" ? reason : row.fail_reason,
      storedResultKind,
      storedResultSummary,
      failKind ?? row.fail_kind ?? null,
      leaseUntil,
      changedAt,
      reportId,
    ),
  ];
  if (nextStatus === "fix_ready" || nextStatus === "failed") {
    statements.push(insertEventStatement(c.env.DB, reportId, "founder", nextStatus, changedAt));
  }
  if (nextStatus === "deployed_live") {
    statements.push(insertEventStatement(c.env.DB, reportId, "user", "deployed_live", changedAt));
  }
  // Already There and Couldn't Fix reach the reporter as well (founder, 2026-10-23); our_fault
  // never does (the tag keeps saying Editing until the re-run), unsupported by its own way below
  if (nextStatus === "failed" && !quietFailure) {
    statements.push(insertEventStatement(c.env.DB, reportId, "user", "failed", changedAt));
  }
  let unsupportedSidekickName: string | null = null;
  if (failKind === UNSUPPORTED) {
    const unsupported = await unsupportedStatements(c, row, changedAt);
    statements.push(...unsupported.statements);
    unsupportedSidekickName = unsupported.sidekickName;
  }
  // An edit that could not be made: the founder's inbox thread and push (build 22, 2026-10-31)
  const alerts: Array<{ plan: EditFailedPlan; offset: number }> = [];
  if (resultKind === "couldnt_fix") {
    const cause = { reason: reason ?? "failed", detail: detailFrom(body) };
    const alert = await editFailedStatements(c.env.DB, c.env, row, cause, changedAt);
    if (alert !== null) {
      alerts.push({ plan: alert, offset: statements.length });
      statements.push(...alert.statements);
    }
  }
  const batchResults = await c.env.DB.batch(statements);
  await pushInsertedAlerts(c, alerts, batchResults);
  if (failKind === OUR_FAULT) {
    await runAfterResponse(c, alertFounderOurFault(c.env, row, reason ?? "failed"));
  }
  if (unsupportedSidekickName !== null) {
    await runAfterResponse(c, alertFounderShellCant(c.env, row, unsupportedSidekickName));
  }
  const reply: Record<string, unknown> = { id: reportId, status: nextStatus, result: resultKind };
  if (failKind !== null) {
    reply.failKind = failKind;
  }
  return c.json(reply);
}

// ---- runner: re-run what broke on our side (founder, 2026-12-19) --------------------------

// POST /repairs/jobs/rerun {"version"?: string, "why"?: "start" | "version"} (runner only)
// The runner asks when it starts and when its code changes. Every our_fault report of this
// environment that was not cancelled goes back to queued (attempts and stage start over); one that
// was re-queued MAX_OUR_FAULT_RERUNS times already becomes couldnt_fix instead: the person sees
// "Taking a Deeper Look" and the founder gets the edit-failed alert to finish it by hand.
// -> 200 { requeued: [ids], gaveUp: [ids] }
async function handleRerunOurFault(c: RepairContext) {
  const body = await readJsonBody(c);
  const version = typeof body.version === "string" ? body.version.slice(0, MAX_SHORT_FIELD_LENGTH) : null;
  const why = typeof body.why === "string" ? body.why.slice(0, MAX_SHORT_FIELD_LENGTH) : null;
  const db = c.env.DB;
  const changedAt = nowIso();

  const giveUp = boundStatement(
    db,
    `UPDATE repair_reports SET fail_kind = 'couldnt_fix', result_kind = 'couldnt_fix', result_summary = NULL, updated_at = ?
     WHERE status = 'failed' AND fail_kind = 'our_fault' AND cancelled_at IS NULL AND reruns >= ?
     RETURNING *`,
    changedAt,
    MAX_OUR_FAULT_RERUNS,
  );
  const gaveUpRows = await giveUp.all<ReportRow>();
  const statements: D1PreparedStatement[] = [];
  const alerts: Array<{ plan: EditFailedPlan; offset: number }> = [];
  for (const row of gaveUpRows.results) {
    statements.push(insertEventStatement(db, row.id, "founder", "failed", changedAt));
    statements.push(insertEventStatement(db, row.id, "user", "failed", changedAt));
    const runs = Number(row.reruns ?? 0) + 1;
    const cause = { reason: `${row.fail_reason ?? "failed"} (ran ${runs} times, each failed on our side)`, detail: null };
    const alert = await editFailedStatements(db, c.env, row, cause, changedAt);
    if (alert !== null) {
      alerts.push({ plan: alert, offset: statements.length });
      statements.push(...alert.statements);
    }
  }
  if (statements.length > 0) {
    const batchResults = await db.batch(statements);
    await pushInsertedAlerts(c, alerts, batchResults);
  }

  const requeue = boundStatement(
    db,
    `UPDATE repair_reports
     SET status = 'queued', fail_kind = NULL, reruns = reruns + 1, attempts = 0, lease_until = NULL, runner_id = NULL,
         stage = NULL, stage_at = NULL, stage_attempt = NULL, updated_at = ?
     WHERE status = 'failed' AND fail_kind = 'our_fault' AND cancelled_at IS NULL AND reruns < ?
     RETURNING id`,
    changedAt,
    MAX_OUR_FAULT_RERUNS,
  );
  const requeuedRows = await requeue.all<{ id: string }>();
  const requeued = requeuedRows.results.map(idOfRow);
  const gaveUp = gaveUpRows.results.map(idOfRow);
  console.log(JSON.stringify({ event: "repair-our-fault-rerun", version, why, requeued, gaveUp }));
  return c.json({ requeued, gaveUp });
}

function idOfRow(row: { id: string }): string {
  return row.id;
}

// ---- events (founder, via the runner) and notices (user, via the shell) --------------------

const EVENT_SELECT = `SELECT e.id, e.report_id, e.kind, e.created_at, r.sidekick_id, r.user_id, r.status, r.transcript, r.fail_reason,
  r.client_report_id, r.result_kind, r.result_summary, r.fail_kind, r.sort_message,
  EXISTS (SELECT 1 FROM repair_events live WHERE live.report_id = e.report_id AND live.audience = 'user' AND live.kind = 'deployed_live') AS was_live
  FROM repair_events e JOIN repair_reports r ON r.id = e.report_id
  WHERE e.audience = ? AND e.delivered_at IS NULL`;

// GET /repairs/events -> founder events not yet shown on the Mac, oldest first.
async function handleListEvents(c: RepairContext) {
  const statement = boundStatement(c.env.DB, `${EVENT_SELECT} ORDER BY e.created_at`, "founder");
  const result = await statement.all<EventRow>();
  const events = [];
  for (const row of result.results) {
    events.push({
      id: row.id,
      reportId: row.report_id,
      kind: row.kind,
      sidekickId: row.sidekick_id,
      userId: row.user_id,
      status: row.status,
      transcript: row.transcript,
      failReason: row.fail_reason,
      createdAt: row.created_at,
    });
  }
  return c.json({ events });
}

async function markDelivered(db: D1Database, eventId: string, audience: "founder" | "user", userId: string | null): Promise<boolean> {
  const ownerClause = userId === null ? "" : " AND report_id IN (SELECT id FROM repair_reports WHERE user_id = ?)";
  const params: unknown[] = [nowIso(), eventId, audience];
  if (userId !== null) {
    params.push(userId);
  }
  const statement = boundStatement(
    db,
    `UPDATE repair_events SET delivered_at = ? WHERE id = ? AND audience = ? AND delivered_at IS NULL${ownerClause}`,
    ...params,
  );
  const result = await statement.run();
  return result.meta.changes === 1;
}

// POST /repairs/events/:id/delivered
async function handleEventDelivered(c: RepairContext) {
  const eventId = c.req.param("id") ?? "";
  const delivered = await markDelivered(c.env.DB, eventId, "founder", null);
  if (!delivered) {
    return c.json({ error: "no such event" }, 404);
  }
  return c.body(null, 204);
}

// The words of a failure after the edit was live (rolled back, founder 2026-11-28, decision k)
export const ROLLED_BACK_TEXT = "Couldn't keep that edit.";

// The result kind of a user notice: the report's own, or (rows from before migration 0010) the
// event's: deployed_live is fixed, failed is couldnt_fix. A deployed_live event is always fixed: a
// roll back later overwrites the report's result_kind, and that must not change what the live
// event said (founder, 2026-11-28, decision k).
export function noticeKind(eventKind: string, storedKind: string | null): ResultKind {
  if (eventKind === "deployed_live") {
    return "fixed";
  }
  if (storedKind !== null && (RESULT_KINDS as readonly string[]).includes(storedKind)) {
    return storedKind as ResultKind;
  }
  return eventKind === "deployed_live" ? "fixed" : "couldnt_fix";
}

// GET /repairs/notices -> the signed-in user's unseen repair results: kind (fixed, already_there,
// couldnt_fix), the runner's one-line summary when there is one, and the phone's own report id so
// the shell finds the Repair tag it belongs to. The shell shows each once and posts /seen.
async function handleListNotices(c: RepairContext) {
  const statement = boundStatement(c.env.DB, `${EVENT_SELECT} AND r.user_id = ? ORDER BY e.created_at`, "user", c.get("userId"));
  const result = await statement.all<EventRow>();
  const notices = [];
  for (const row of result.results) {
    if (isUnsupportedNotice(row)) {
      notices.push(unsupportedNotice(row));
      continue;
    }
    const kind = noticeKind(row.kind, row.result_kind);
    // A failure after the edit went live: the edit was rolled back, and the phone says so
    const rolledBack = row.kind === "failed" && Number(row.was_live ?? 0) === 1;
    const notice: Record<string, unknown> = {
      id: row.id,
      reportId: row.report_id,
      clientReportId: row.client_report_id,
      sidekickId: row.sidekick_id,
      kind,
      summary: kind === "couldnt_fix" ? null : row.result_summary,
      text: rolledBack ? ROLLED_BACK_TEXT : USER_RESULT_TEXT[kind],
      createdAt: row.created_at,
    };
    if (rolledBack) {
      notice.rolledBack = true;
    }
    notices.push(notice);
  }
  return c.json({ notices });
}

// A request jess sent that the shell cannot do (founder, 2026-12-19): the shell_cant line, as an
// answer that settles jess's card (kind already_there, which every build reads as settled), never
// Couldn't Fix. The phone's own reports hear it through their lane instead, so they have no notice.
function isUnsupportedNotice(row: EventRow): boolean {
  return row.kind === "failed" && row.fail_kind === UNSUPPORTED && typeof row.sort_message === "string" && row.sort_message.length > 0;
}

function unsupportedNotice(row: EventRow): Record<string, unknown> {
  const line = row.sort_message ?? "";
  return {
    id: row.id,
    reportId: row.report_id,
    clientReportId: row.client_report_id,
    sidekickId: row.sidekick_id,
    kind: "already_there",
    summary: line,
    text: line,
    unsupported: true,
    createdAt: row.created_at,
  };
}

// POST /repairs/notices/:id/seen
async function handleNoticeSeen(c: RepairContext) {
  const eventId = c.req.param("id") ?? "";
  const seen = await markDelivered(c.env.DB, eventId, "user", c.get("userId"));
  if (!seen) {
    return c.json({ error: "no such notice" }, 404);
  }
  return c.body(null, 204);
}

export const repairRoutes = new Hono<RepairEnv>();
// Fixed paths before /:id so "jobs", "events", "notices" and "lanes" are never read as report ids.
repairRoutes.post("/jobs/claim", requireRunner, handleClaim);
// Re-runs of what broke on our side, asked by the runner at start and on a code change (founder, 2026-12-19)
repairRoutes.post("/jobs/rerun", requireRunner, handleRerunOurFault);
repairRoutes.get("/events", requireRunner, handleListEvents);
repairRoutes.post("/events/:id/delivered", requireRunner, handleEventDelivered);
repairRoutes.get("/alerts", requireRunner, handleListAlerts);
repairRoutes.get("/notices", requireSession, handleListNotices);
repairRoutes.post("/notices/:id/seen", requireSession, handleNoticeSeen);
repairRoutes.get("/lanes/:clientReportId", requireSession, handleGetLane);
repairRoutes.post("/", requireSession, handleCreateReport);
repairRoutes.get("/:id", requireRunnerOrSession, handleGetReport);
repairRoutes.get("/:id/assets/:name", requireRunnerOrSession, handleGetAsset);
repairRoutes.get("/:id/records", requireRunner, handleListReportRecords);
repairRoutes.post("/:id/status", requireRunner, handleSetStatus);
// The repair tag follows the real stage (founder, 2026-11-29): editing, checking, finishing
repairRoutes.post("/:id/stage", requireRunner, handleSetStage);
repairRoutes.post("/:id/answer", requireSession, handleAnswer);
repairRoutes.post("/:id/ask", requireRunner, handleAgentAsk);
repairRoutes.post("/:id/undo", requireSession, handleUndoSetting);
repairRoutes.post("/:clientReportId/cancel", requireSession, handleCancelRepair);
