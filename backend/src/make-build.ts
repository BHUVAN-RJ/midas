import { Hono } from "hono";
import type { Context, Next } from "hono";
import { cleanCardInput, latestStoredValue, makeEventStatement, copyOpStatement, pushBodyText, storeMakeCard, userName } from "./make";
import type { MakeBindings, MakeEvent } from "./make";
import { MAKE_INBOX_PUSH_TITLE, MAKE_INBOX_SIDEKICK_ID, MAKE_SENDER_NAME, MAKE_SIDEKICK_ID, isNativeSidekick, makeFounderUserId } from "./make-sidekick";
import { askMakeQuestions, fallbackName, sidekickSlug } from "./make-questions";
import type { MakeQuestion } from "./make-questions";
import { queueFillIn } from "./make-fill";
import { pushFetchFromEnv, sendMakeEvents } from "./push";
import { nativeTypesFor, recordSchema } from "./record-types";
import { isRunnerToken } from "./repairs";
import { SIDEKICK_ID_PATTERN } from "./sidekicks";
import type { CleanOp } from "./sync";
import { boundStatement, cutToLength, isPlainObject, readJsonObjectBody, runAfterResponse, workerFetch } from "./shared-helpers";

// Make builds the Sidekick itself (founder, 2026-11-30; docs/PRODUCT.md section 2, "Plan
// additions, 2026-11-30: Make builds the Sidekick itself"). Staging only: MAKE_AUTO_BUILD=on in the
// Worker's vars. Off (live), Make stays the founder-by-hand flow of make.ts and nothing here runs.
//
//   1. The person sends their problem in Make (req:<r> + message:<r>:<m>, /sync/push). After the
//      push: a fast model writes a name and 2-3 questions (make-questions.ts); the first goes out
//      as a T2 question card, the request turns Figuring Out.
//   2. Each answer (answer:<r>:<c>) sends the next card; the last one queues the build job and the
//      request turns Building. No usable questions: the job is queued at once.
//   3. The Mac mini runner claims the job (POST /make/builds/claim, runner token), runs Claude Code
//      with the create-sidekick skill, its own check, and deploys the Sidekick to this person only.
//   4. It posts built (POST /make/builds/:id/status): the request turns Built with the Sidekick and
//      its one line (R2 / R3 on the phone), the Sidekick is assigned, the person gets the Built push.
//      Or failed: the person reads a plain line in the thread, the founder gets an Inbox push, and
//      the request is his again (Looking).
// Every stage's time is kept in make_builds.timings (migration 0022) so the founder sees where the
// time goes (target: 2 minutes from the last answer to Built).

export type MakeBuildBindings = MakeBindings & {
  // "on" turns the automatic build on (staging); anything else, or unset, keeps it off (live).
  MAKE_AUTO_BUILD?: string;
  OPENROUTER_API_KEY?: string;
  // Tests only: the question model's fetch. Never in wrangler.jsonc.
  MAKE_QUESTION_FETCH?: unknown;
};

type BuildVariables = { userId: string; caller: "user" | "runner" };
type BuildEnv = { Bindings: MakeBuildBindings; Variables: BuildVariables };
type BuildContext = Context<BuildEnv>;
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const MAKE_AUTO_BUILD_ON = "on";
// The plain line a person reads when the build failed (docs/WRITING.md: what failed, then what to
// do; the same words as a repair that could not be made).
export const MAKE_BUILD_FAILED_TEXT = "Couldn't build this yet. Check back in some time.";
// Leased like a repair job; the runner's heartbeat renews it.
export const BUILD_LEASE_MS = 15 * 60 * 1000;
export const MAX_BUILD_ATTEMPTS = 3;
const MAX_PLAN_LENGTH = 200;
const MAX_REASON_LENGTH = 1000;
const MAX_TIMING_KEYS = 30;
const BUILD_ID_PATTERN = /^[a-f0-9]{32}$/;

// The status a request shows at each step (contract section 2's words).
const REQUEST_ASKING = "figuring_out";
const REQUEST_BUILDING = "building";
const REQUEST_BUILT = "built";
// A failed build is the founder's again: he is looking at it.
const REQUEST_AFTER_FAILURE = "looking";

export type BuildRow = {
  id: string;
  user_id: string;
  request_id: string;
  status: string;
  name: string;
  sidekick_id: string;
  questions: string | null;
  card_ids: string;
  question_model: string | null;
  question_error: string | null;
  runner_id: string | null;
  lease_until: number | null;
  attempts: number;
  fail_reason: string | null;
  fail_detail: string | null;
  plan: string | null;
  version: string | null;
  timings: string;
  created_at: string;
  queued_at: string | null;
  claimed_at: string | null;
  finished_at: string | null;
  updated_at: string;
};

function nowIso(): string {
  return new Date().toISOString();
}

// True only where the founder turned the automatic build on (staging) and Make has an inbox.
export function makeAutoBuildOn(env: { MAKE_AUTO_BUILD?: string; MAKE_FOUNDER_USER_ID?: string }): boolean {
  return env.MAKE_AUTO_BUILD === MAKE_AUTO_BUILD_ON && makeFounderUserId(env) !== null;
}

function questionFetchFromEnv(env: MakeBuildBindings): FetchLike {
  if (typeof env.MAKE_QUESTION_FETCH === "function") {
    return env.MAKE_QUESTION_FETCH as FetchLike;
  }
  return workerFetch;
}

function parseJsonValue(text: string | null): unknown {
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function stringList(text: string): string[] {
  const parsed = parseJsonValue(text);
  if (!Array.isArray(parsed)) {
    return [];
  }
  const strings: string[] = [];
  for (const entry of parsed) {
    if (typeof entry === "string") {
      strings.push(entry);
    }
  }
  return strings;
}

function questionList(text: string | null): MakeQuestion[] {
  const parsed = parseJsonValue(text);
  return Array.isArray(parsed) ? (parsed as MakeQuestion[]) : [];
}

export function timingsOf(row: { timings: string }): Record<string, number> {
  const parsed = parseJsonValue(row.timings);
  return isPlainObject(parsed) ? (parsed as Record<string, number>) : {};
}

// The stored timings plus the new ones: numbers only, short names, at most MAX_TIMING_KEYS.
export function mergedTimings(stored: Record<string, number>, added: unknown): Record<string, number> {
  const merged: Record<string, number> = { ...stored };
  if (!isPlainObject(added)) {
    return merged;
  }
  for (const [name, value] of Object.entries(added)) {
    const isTiming = typeof value === "number" && Number.isFinite(value) && value >= 0 && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(name);
    if (!isTiming) {
      continue;
    }
    if (!(name in merged) && Object.keys(merged).length >= MAX_TIMING_KEYS) {
      continue;
    }
    merged[name] = Math.round(value);
  }
  return merged;
}

function msBetween(fromIso: string | null, toIso: string): number | null {
  if (fromIso === null) {
    return null;
  }
  const difference = Date.parse(toIso) - Date.parse(fromIso);
  return Number.isFinite(difference) && difference >= 0 ? difference : null;
}

async function readBuild(db: D1Database, buildId: string): Promise<BuildRow | null> {
  const statement = boundStatement(db, "SELECT * FROM make_builds WHERE id = ?", buildId);
  return statement.first<BuildRow>();
}

async function buildForRequest(db: D1Database, userId: string, requestId: string): Promise<BuildRow | null> {
  const statement = boundStatement(db, "SELECT * FROM make_builds WHERE user_id = ? AND request_id = ?", userId, requestId);
  return statement.first<BuildRow>();
}

/* ---------- The person's own records ---------- */

type KeyedValue = { key: string; value: Record<string, unknown> };

// The latest value of every key of the person's Make store that starts with prefix, oldest first.
async function latestValuesWithPrefix(db: D1Database, userId: string, prefix: string): Promise<KeyedValue[]> {
  const statement = boundStatement(
    db,
    "SELECT key, value, deleted, MAX(seq) AS seq FROM ops WHERE user_id = ? AND sidekick_id = ? AND substr(key, 1, ?) = ? GROUP BY key ORDER BY seq",
    userId,
    MAKE_SIDEKICK_ID,
    prefix.length,
    prefix,
  );
  const rows = await statement.all<{ key: string; value: string | null; deleted: number }>();
  const values: KeyedValue[] = [];
  for (const row of rows.results) {
    const value = parseJsonValue(row.value);
    if (row.deleted === 0 && isPlainObject(value)) {
      values.push({ key: row.key, value });
    }
  }
  return values;
}

// The person's own words: every message they sent on the request, in order, else its title.
export async function problemWords(db: D1Database, userId: string, requestId: string, title: string): Promise<string> {
  const messages = await latestValuesWithPrefix(db, userId, `message:${requestId}:`);
  const texts: string[] = [];
  for (const message of messages) {
    if (message.value.from === "person" && typeof message.value.text === "string") {
      texts.push(message.value.text);
    }
  }
  return texts.length === 0 ? title : texts.join("\n");
}

type AnsweredQuestion = { question: string; answer: string };

// What the option a person picked says, or their own words.
function answerWords(card: Record<string, unknown>, answer: Record<string, unknown>): string | null {
  if (typeof answer.text === "string") {
    return answer.text;
  }
  const options = Array.isArray(card.options) ? (card.options as Array<{ id?: unknown; label?: unknown }>) : [];
  for (const option of options) {
    if (option.id === answer.optionId && typeof option.label === "string") {
      return option.label;
    }
  }
  return null;
}

// Each card of the build with the person's answer, in the order the cards were sent.
async function answeredQuestions(db: D1Database, row: BuildRow): Promise<AnsweredQuestion[]> {
  const answered: AnsweredQuestion[] = [];
  for (const cardId of stringList(row.card_ids)) {
    const card = await latestStoredValue(db, row.user_id, MAKE_SIDEKICK_ID, `card:${row.request_id}:${cardId}`);
    const answer = await latestStoredValue(db, row.user_id, MAKE_SIDEKICK_ID, `answer:${row.request_id}:${cardId}`);
    if (card === null || answer === null || typeof card.question !== "string") {
      continue;
    }
    const words = answerWords(card, answer);
    if (words !== null) {
      answered.push({ question: card.question, answer: words });
    }
  }
  return answered;
}

/* ---------- The request's status, written by the server ---------- */

// The request written again with a new status, to the person (op mkb-<build>-<step>-p) and to the
// founder's inbox (op mkb-<build>-<step>-f), fields the person's record has kept. Fixed op ids, so
// the same step twice is stored once. Empty when the request is gone or the record would not fit
// its schema.
async function requestStatusStatements(db: D1Database, founderId: string, row: BuildRow, step: string, fields: Record<string, unknown>, at: string): Promise<D1PreparedStatement[]> {
  const requestKey = `req:${row.request_id}`;
  const stored = await latestStoredValue(db, row.user_id, MAKE_SIDEKICK_ID, requestKey);
  if (stored === null) {
    return [];
  }
  const personValue: Record<string, unknown> = { ...stored, ...fields, updatedAt: at };
  delete personValue.userId;
  const problem = recordSchema.checkRecord(nativeTypesFor(MAKE_SIDEKICK_ID), requestKey, personValue);
  if (problem !== null) {
    console.error(`make build ${row.id}: request record refused: ${problem}`);
    return [];
  }
  const inboxValue = { ...personValue, userId: row.user_id };
  const personStatement = copyOpStatement(db, `mkb-${row.id}-${step}-p`, row.user_id, MAKE_SIDEKICK_ID, requestKey, personValue, null, at);
  const inboxStatement = copyOpStatement(db, `mkb-${row.id}-${step}-f`, founderId, MAKE_INBOX_SIDEKICK_ID, `req:${row.user_id}:${row.request_id}`, inboxValue, null, at);
  return [personStatement, inboxStatement];
}

async function writeRequestStatus(db: D1Database, founderId: string, row: BuildRow, step: string, status: string, at: string): Promise<void> {
  const statements = await requestStatusStatements(db, founderId, row, step, { status }, at);
  if (statements.length > 0) {
    await db.batch(statements);
  }
}

/* ---------- Step 1: the questions ---------- */

function newBuildId(): string {
  const uuid = crypto.randomUUID();
  return uuid.replaceAll("-", "");
}

// Card ids come from the build's id, so a card is never sent twice under two ids.
export function cardIdFor(buildId: string, index: number): string {
  return `${buildId.slice(0, 20)}q${index + 1}`;
}

function optionIdFor(cardId: string, index: number): string {
  return `${cardId}o${index + 1}`;
}

// Sends question number `index` of the build as a card and pushes it to the person. True when the
// card is stored (now or before).
async function sendQuestionCard(env: MakeBuildBindings, founderId: string, row: BuildRow, question: MakeQuestion, index: number): Promise<boolean> {
  const cardId = cardIdFor(row.id, index);
  const options = [];
  for (let optionIndex = 0; optionIndex < question.options.length; optionIndex += 1) {
    options.push({ id: optionIdFor(cardId, optionIndex), label: question.options[optionIndex] });
  }
  const sentAt = nowIso();
  const body = { userId: row.user_id, requestId: row.request_id, cardId, question: question.question, kind: "choice", options, allowsOwnWords: true };
  const input = cleanCardInput(body, sentAt);
  if ("error" in input) {
    console.error(`make build ${row.id}: card ${index + 1} refused: ${input.error}`);
    return false;
  }
  const eventId = await storeMakeCard(env.DB, founderId, input, sentAt);
  if (eventId !== null) {
    await sendMakeEvents(env.DB, env, [eventId], pushFetchFromEnv(env));
  }
  return true;
}

// The first push of a request: one build row (the unique index keeps it to one), the questions,
// the first card. Nothing happens for a request that already has a build.
export async function startMakeBuild(env: MakeBuildBindings, userId: string, requestId: string): Promise<void> {
  const founderId = makeFounderUserId(env);
  if (founderId === null) {
    return;
  }
  const request = await latestStoredValue(env.DB, userId, MAKE_SIDEKICK_ID, `req:${requestId}`);
  if (request === null || typeof request.title !== "string") {
    return;
  }
  const buildId = newBuildId();
  const startedAt = nowIso();
  const placeholderName = fallbackName(request.title);
  const suffix = buildId.slice(-6);
  const insert = boundStatement(
    env.DB,
    `INSERT INTO make_builds (id, user_id, request_id, status, name, sidekick_id, created_at, updated_at)
     VALUES (?, ?, ?, 'asking', ?, ?, ?, ?) ON CONFLICT(user_id, request_id) DO NOTHING`,
    buildId,
    userId,
    requestId,
    placeholderName,
    sidekickSlug(placeholderName, suffix),
    startedAt,
    startedAt,
  );
  const inserted = await insert.run();
  if ((inserted.meta?.changes ?? 0) === 0) {
    return;
  }

  const problem = await problemWords(env.DB, userId, requestId, request.title);
  const asked = await askMakeQuestions(problem, env.OPENROUTER_API_KEY, questionFetchFromEnv(env));
  const name = asked.name ?? placeholderName;
  const sidekickId = sidekickSlug(name, suffix);
  const timings = { questionsMs: asked.latencyMs };
  const questionsText = asked.questions.length > 0 ? JSON.stringify(asked.questions) : null;
  const store = boundStatement(
    env.DB,
    "UPDATE make_builds SET name = ?, sidekick_id = ?, questions = ?, question_model = ?, question_error = ?, timings = ?, updated_at = ? WHERE id = ?",
    name,
    sidekickId,
    questionsText,
    asked.model,
    asked.error,
    JSON.stringify(timings),
    nowIso(),
    buildId,
  );
  await store.run();
  const row = await readBuild(env.DB, buildId);
  if (row === null) {
    return;
  }
  if (asked.questions.length === 0) {
    await queueBuild(env, founderId, row);
    return;
  }
  const sent = await sendQuestionCard(env, founderId, row, asked.questions[0], 0);
  if (!sent) {
    await queueBuild(env, founderId, row);
    return;
  }
  const firstCardIds = JSON.stringify([cardIdFor(buildId, 0)]);
  const markSent = boundStatement(env.DB, "UPDATE make_builds SET card_ids = ?, updated_at = ? WHERE id = ?", firstCardIds, nowIso(), buildId);
  await markSent.run();
  await writeRequestStatus(env.DB, founderId, row, "asking", REQUEST_ASKING, nowIso());
}

/* ---------- Step 2: the answers ---------- */

// Every card answered: the job waits for the runner; the request turns Building. Only once: the
// update holds only while the build is still asking.
async function queueBuild(env: MakeBuildBindings, founderId: string, row: BuildRow): Promise<void> {
  const queuedAt = nowIso();
  const queue = boundStatement(env.DB, "UPDATE make_builds SET status = 'queued', questions = NULL, queued_at = ?, updated_at = ? WHERE id = ? AND status = 'asking'", queuedAt, queuedAt, row.id);
  const queued = await queue.run();
  if ((queued.meta?.changes ?? 0) === 0) {
    return;
  }
  await writeRequestStatus(env.DB, founderId, row, "building", REQUEST_BUILDING, queuedAt);
}

// An answer to the build's newest card: the next card, or the job queued after the last one. An
// answer to an older card, or to a card of a build that is no longer asking, changes nothing.
export async function answerMakeBuild(env: MakeBuildBindings, userId: string, requestId: string, cardId: string): Promise<void> {
  const founderId = makeFounderUserId(env);
  if (founderId === null) {
    return;
  }
  const row = await buildForRequest(env.DB, userId, requestId);
  if (row === null || row.status !== "asking") {
    return;
  }
  const cardIds = stringList(row.card_ids);
  if (cardIds.length === 0 || cardIds[cardIds.length - 1] !== cardId) {
    return;
  }
  const questions = questionList(row.questions);
  const nextIndex = cardIds.length;
  if (nextIndex >= questions.length) {
    await queueBuild(env, founderId, row);
    return;
  }
  // Claimed before it is sent, so two pushes of the same answer send the next card once
  const nextCardIds = JSON.stringify([...cardIds, cardIdFor(row.id, nextIndex)]);
  const claimNext = boundStatement(env.DB, "UPDATE make_builds SET card_ids = ?, updated_at = ? WHERE id = ? AND card_ids = ?", nextCardIds, nowIso(), row.id, row.card_ids);
  const claimed = await claimNext.run();
  if ((claimed.meta?.changes ?? 0) === 0) {
    return;
  }
  const sent = await sendQuestionCard(env, founderId, row, questions[nextIndex], nextIndex);
  if (!sent) {
    await queueBuild(env, founderId, row);
  }
}

type MakeKeyParts = { kind: "req" | "answer"; requestId: string; cardId: string | null };

function makeKeyParts(key: string): MakeKeyParts | null {
  const parts = key.split(":");
  if (parts[0] === "req" && parts.length === 2) {
    return { kind: "req", requestId: parts[1], cardId: null };
  }
  if (parts[0] === "answer" && parts.length === 3) {
    return { kind: "answer", requestId: parts[1], cardId: parts[2] };
  }
  return null;
}

// The build steps a person's accepted Make writes start: a new request asks its questions, an
// answer sends the next card or queues the job. Runs after the push is stored. Never throws.
export async function runMakeBuildSteps(env: MakeBuildBindings, userId: string, ops: CleanOp[]): Promise<void> {
  if (!makeAutoBuildOn(env)) {
    return;
  }
  for (const op of ops) {
    if (op.sidekickId !== MAKE_SIDEKICK_ID || op.deleted === 1) {
      continue;
    }
    const parts = makeKeyParts(op.key);
    if (parts === null) {
      continue;
    }
    try {
      if (parts.kind === "req") {
        await startMakeBuild(env, userId, parts.requestId);
      } else if (parts.cardId !== null) {
        await answerMakeBuild(env, userId, parts.requestId, parts.cardId);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`make build step for ${userId} ${parts.requestId} failed: ${message}`);
    }
  }
}

// /sync/push calls this once the ops are stored: the steps run after the response (the question
// model takes seconds), or before it where there is no execution context (tests).
export async function runMakeBuildStepsAfterResponse(c: Context, userId: string, ops: CleanOp[]): Promise<void> {
  const env = c.env as MakeBuildBindings;
  if (!makeAutoBuildOn(env)) {
    return;
  }
  await runAfterResponse(c, runMakeBuildSteps(env, userId, ops));
}

/* ---------- Step 3: the runner's job queue ---------- */

// True when a build job can be claimed now; the long poll (repair-publish.ts) answers ready for it.
export async function claimableBuildExists(env: MakeBuildBindings, nowMs: number): Promise<boolean> {
  if (!makeAutoBuildOn(env)) {
    return false;
  }
  const statement = boundStatement(env.DB, "SELECT 1 AS waiting FROM make_builds WHERE status = 'queued' OR (status = 'running' AND lease_until < ?) LIMIT 1", nowMs);
  // A database without migration 0022 never stops the repair long poll
  try {
    const row = await statement.first();
    return row !== null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`make build wait check failed: ${message}`);
    return false;
  }
}

export type BuildBrief = {
  id: string;
  requestId: string;
  userId: string;
  sidekickId: string;
  name: string;
  problem: string;
  answers: AnsweredQuestion[];
  createdAt: string;
  queuedAt: string | null;
  attempts: number;
  timings: Record<string, number>;
};

export async function briefFor(db: D1Database, row: BuildRow): Promise<BuildBrief> {
  const request = await latestStoredValue(db, row.user_id, MAKE_SIDEKICK_ID, `req:${row.request_id}`);
  const title = typeof request?.title === "string" ? request.title : row.name;
  const problem = await problemWords(db, row.user_id, row.request_id, title);
  const answers = await answeredQuestions(db, row);
  return {
    id: row.id,
    requestId: row.request_id,
    userId: row.user_id,
    sidekickId: row.sidekick_id,
    name: row.name,
    problem,
    answers,
    createdAt: row.created_at,
    queuedAt: row.queued_at,
    attempts: row.attempts,
    timings: timingsOf(row),
  };
}

// The statements a failed build writes: the row, the request back to the founder (Looking), the
// plain line in the person's thread and its inbox copy, the founder's push event. Returns the
// statements and the event id.
async function failureStatements(db: D1Database, founderId: string, row: BuildRow, reason: string, detail: string | null, timings: Record<string, number>, at: string): Promise<{ statements: D1PreparedStatement[]; eventId: string }> {
  const update = boundStatement(
    db,
    "UPDATE make_builds SET status = 'failed', fail_reason = ?, fail_detail = ?, timings = ?, lease_until = NULL, finished_at = ?, updated_at = ? WHERE id = ?",
    reason,
    detail,
    JSON.stringify(timings),
    at,
    at,
    row.id,
  );
  const statements: D1PreparedStatement[] = [update];
  statements.push(...(await requestStatusStatements(db, founderId, row, "failed", { status: REQUEST_AFTER_FAILURE }, at)));
  const messageId = `${row.id.slice(0, 20)}fail`;
  const message = { $type: "make.message", from: "maker", text: MAKE_BUILD_FAILED_TEXT, sentAt: at };
  statements.push(copyOpStatement(db, `mkb-${row.id}-failmsg-p`, row.user_id, MAKE_SIDEKICK_ID, `message:${row.request_id}:${messageId}`, message, null, at));
  const inboxMessage = { ...message, userId: row.user_id };
  statements.push(copyOpStatement(db, `mkb-${row.id}-failmsg-f`, founderId, MAKE_INBOX_SIDEKICK_ID, `message:${row.user_id}:${row.request_id}:${messageId}`, inboxMessage, null, at));
  const personName = await userName(db, row.user_id);
  const event: MakeEvent = {
    id: `buildfail:${row.id}`,
    audience: "founder",
    userId: founderId,
    aboutUserId: row.user_id,
    requestId: row.request_id,
    kind: "message",
    title: MAKE_INBOX_PUSH_TITLE,
    body: pushBodyText(`${personName}: ${row.name} build failed: ${reason}`),
  };
  statements.push(makeEventStatement(db, event, at));
  return { statements, eventId: event.id };
}

async function runFailure(env: MakeBuildBindings, founderId: string, row: BuildRow, reason: string, detail: string | null, timings: Record<string, number>): Promise<string> {
  const failedAt = nowIso();
  const failure = await failureStatements(env.DB, founderId, row, reason, detail, timings, failedAt);
  const results = await env.DB.batch(failure.statements);
  const eventChanges = results[results.length - 1]?.meta?.changes ?? 0;
  return eventChanges > 0 ? failure.eventId : "";
}

// Jobs whose lease ran out MAX_BUILD_ATTEMPTS times fail like any other build (the person and the
// founder hear of it). Returns the founder events to push.
async function failExhaustedBuilds(env: MakeBuildBindings, founderId: string, nowMs: number): Promise<string[]> {
  const statement = boundStatement(env.DB, "SELECT * FROM make_builds WHERE status = 'running' AND lease_until < ? AND attempts >= ?", nowMs, MAX_BUILD_ATTEMPTS);
  const exhausted = await statement.all<BuildRow>();
  const eventIds: string[] = [];
  for (const row of exhausted.results) {
    const eventId = await runFailure(env, founderId, row, `lease expired ${MAX_BUILD_ATTEMPTS} times`, null, timingsOf(row));
    if (eventId.length > 0) {
      eventIds.push(eventId);
    }
  }
  return eventIds;
}

// POST /make/builds/claim {"runnerId"?} -> 200 the job's brief, or 204 when none waits (and always
// where the automatic build is off). One statement picks and leases the oldest job.
async function handleClaimBuild(c: BuildContext) {
  const founderId = makeFounderUserId(c.env);
  if (!makeAutoBuildOn(c.env) || founderId === null) {
    return c.body(null, 204);
  }
  const body = await readJsonObjectBody(c);
  const runnerId = typeof body.runnerId === "string" && body.runnerId.length <= 80 ? body.runnerId : "runner";
  const nowMs = Date.now();
  const exhaustedEvents = await failExhaustedBuilds(c.env, founderId, nowMs);
  await sendMakeEvents(c.env.DB, c.env, exhaustedEvents, pushFetchFromEnv(c.env));

  const claimedAt = nowIso();
  const claim = boundStatement(
    c.env.DB,
    `UPDATE make_builds
     SET status = 'running', runner_id = ?, lease_until = ?, attempts = attempts + 1, claimed_at = COALESCE(claimed_at, ?), updated_at = ?
     WHERE id = (
       SELECT id FROM make_builds
       WHERE status = 'queued' OR (status = 'running' AND lease_until < ? AND attempts < ?)
       ORDER BY queued_at LIMIT 1
     )
     RETURNING *`,
    runnerId,
    nowMs + BUILD_LEASE_MS,
    claimedAt,
    claimedAt,
    nowMs,
    MAX_BUILD_ATTEMPTS,
  );
  const claimed = await claim.all<BuildRow>();
  if (claimed.results.length === 0) {
    return c.body(null, 204);
  }
  const row = claimed.results[0];
  // The time the job waited for the runner: from queued to its first claim
  const queueWaitMs = msBetween(row.queued_at, row.claimed_at ?? claimedAt);
  if (queueWaitMs !== null && row.attempts === 1) {
    const timings = mergedTimings(timingsOf(row), { queueWaitMs });
    const storeTimings = boundStatement(c.env.DB, "UPDATE make_builds SET timings = ? WHERE id = ?", JSON.stringify(timings), row.id);
    await storeTimings.run();
    row.timings = JSON.stringify(timings);
  }
  return c.json(await briefFor(c.env.DB, row));
}

// The person's private copy is in the bucket: sidekicks/<id>/users/<user>/current.json.
async function personalCopyExists(bucket: R2Bucket, sidekickId: string, userId: string): Promise<boolean> {
  const pointer = await bucket.head(`sidekicks/${sidekickId}/users/${userId}/current.json`);
  return pointer !== null;
}

function cleanReason(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return fallback;
  }
  return trimmed.slice(0, MAX_REASON_LENGTH);
}

// Built: the row, the request Built with the Sidekick and its line (the phone's R2 and R3), the
// Sidekick assigned to the person (again after a removal, like the founder's Built), the Built push.
async function markBuilt(c: BuildContext, founderId: string, row: BuildRow, body: Record<string, unknown>) {
  if (!SIDEKICK_ID_PATTERN.test(row.sidekick_id) || isNativeSidekick(row.sidekick_id)) {
    return c.json({ error: "bad Sidekick id" }, 409);
  }
  if (!(await personalCopyExists(c.env.BUNDLES, row.sidekick_id, row.user_id))) {
    return c.json({ error: "the Sidekick is not deployed for this person" }, 409);
  }
  const builtAt = nowIso();
  const plan = cutToLength(cleanReason(body.plan, row.name), MAX_PLAN_LENGTH);
  const version = typeof body.version === "string" ? body.version.slice(0, 80) : null;
  const timings = mergedTimings(timingsOf(row), body.timings);
  const update = boundStatement(
    c.env.DB,
    "UPDATE make_builds SET status = 'built', plan = ?, version = ?, timings = ?, lease_until = NULL, finished_at = ?, updated_at = ? WHERE id = ?",
    plan,
    version,
    JSON.stringify(timings),
    builtAt,
    builtAt,
    row.id,
  );
  const statements: D1PreparedStatement[] = [update];
  const builtFields = { status: REQUEST_BUILT, sidekickId: row.sidekick_id, plan, builtAt };
  const requestStatements = await requestStatusStatements(c.env.DB, founderId, row, "built", builtFields, builtAt);
  if (requestStatements.length === 0) {
    return c.json({ error: "no such request" }, 409);
  }
  statements.push(...requestStatements);
  statements.push(
    boundStatement(
      c.env.DB,
      "INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, ?, ?) ON CONFLICT(user_id, sidekick_id) DO UPDATE SET removed_at = NULL, assigned_at = excluded.assigned_at WHERE assignments.removed_at IS NOT NULL",
      row.user_id,
      row.sidekick_id,
      builtAt,
    ),
  );
  const request = await latestStoredValue(c.env.DB, row.user_id, MAKE_SIDEKICK_ID, `req:${row.request_id}`);
  const title = typeof request?.title === "string" ? request.title : row.name;
  // The same id as the founder's Built (make.ts), so a request is never pushed Built twice
  const event: MakeEvent = {
    id: `built:${row.user_id}:${row.request_id}`,
    audience: "person",
    userId: row.user_id,
    aboutUserId: row.user_id,
    requestId: row.request_id,
    kind: "built",
    title: MAKE_SENDER_NAME,
    body: pushBodyText(`${title}: Built`),
  };
  statements.push(makeEventStatement(c.env.DB, event, builtAt));
  const results = await c.env.DB.batch(statements);
  const eventChanges = results[results.length - 1]?.meta?.changes ?? 0;
  if (eventChanges > 0) {
    await sendMakeEvents(c.env.DB, c.env, [event.id], pushFetchFromEnv(c.env));
  }
  // The fill-in the runner asks for (founder, 2026-12-01; make-fill.ts): queued after Built, apart
  // from it, so a server without migration 0023 still builds
  const fill = body.fill === true ? await queueFillIn(c.env.DB, row.id, version, builtAt) : null;
  return c.json({ id: row.id, status: "built", sidekickId: row.sidekick_id, timings, ...(fill === null ? {} : { fill }) });
}

// POST /make/builds/:id/status {status, reason?, detail?, plan?, version?, timings?, fill?}
//   running  the heartbeat: renews the lease
//   built    deployed for the person; the request turns Built (409 when their copy is not there);
//            with fill: true the fill-in job is queued on the copy (make-fill.ts)
//   failed   reason required; the person and the founder are told
// Only a running build takes a status.
async function handleBuildStatus(c: BuildContext) {
  const founderId = makeFounderUserId(c.env);
  if (!makeAutoBuildOn(c.env) || founderId === null) {
    return c.json({ error: "Make builds are off on this server" }, 404);
  }
  const buildId = c.req.param("id") ?? "";
  if (!BUILD_ID_PATTERN.test(buildId)) {
    return c.json({ error: "bad build id" }, 400);
  }
  const row = await readBuild(c.env.DB, buildId);
  if (row === null) {
    return c.json({ error: "no such build" }, 404);
  }
  const body = await readJsonObjectBody(c);
  const requested = typeof body.status === "string" ? body.status : "";
  if (row.status !== "running") {
    return c.json({ error: `cannot go from ${row.status} to ${requested || "nothing"}` }, 409);
  }
  if (requested === "running") {
    const renew = boundStatement(c.env.DB, "UPDATE make_builds SET lease_until = ?, updated_at = ? WHERE id = ?", Date.now() + BUILD_LEASE_MS, nowIso(), buildId);
    await renew.run();
    return c.json({ id: buildId, status: "running" });
  }
  if (requested === "built") {
    return markBuilt(c, founderId, row, body);
  }
  if (requested === "failed") {
    const reason = cleanReason(body.reason, "");
    if (reason.length === 0) {
      return c.json({ error: "failed needs a reason" }, 400);
    }
    const detail = typeof body.detail === "string" ? body.detail.slice(0, MAX_REASON_LENGTH) : null;
    const timings = mergedTimings(timingsOf(row), body.timings);
    const eventId = await runFailure(c.env, founderId, row, reason, detail, timings);
    if (eventId.length > 0) {
      await sendMakeEvents(c.env.DB, c.env, [eventId], pushFetchFromEnv(c.env));
    }
    return c.json({ id: buildId, status: "failed", timings });
  }
  return c.json({ error: `unknown status ${requested || "nothing"}` }, 400);
}

// The Mac mini runner's token only (repairs.ts), never a person's session.
async function requireBuildRunner(c: BuildContext, next: Next) {
  if (!(await isRunnerToken(c as unknown as Parameters<typeof isRunnerToken>[0]))) {
    return c.json({ error: "runner token required" }, 401);
  }
  await next();
}

export const makeBuildRoutes = new Hono<BuildEnv>();
makeBuildRoutes.post("/builds/claim", requireBuildRunner, handleClaimBuild);
makeBuildRoutes.post("/builds/:id/status", requireBuildRunner, handleBuildStatus);
