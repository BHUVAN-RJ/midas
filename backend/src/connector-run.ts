import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { currentRecords } from "./connector-records";
import { ToolRunnerError } from "./tool-runner";
import type { HandlerReply, Json, ToolOp, ToolRecord, ToolRunner, ToolRunnerProblem } from "./tool-runner";
import { PHOTO_META_KEY, WHEN_META_KEY, WHEN_RULES, resolveWhen } from "./jess";
import type { JessContext } from "./jess";
import { isNativeSidekick } from "./make-sidekick";
import { sendBackgroundSync } from "./push";
import { SIDEKICK_LOCKED, isSidekickLocked } from "./sidekick-locks";
import { SIDEKICK_ID_PATTERN, assignedSidekickIds, currentAgentListing, currentToolsBundle, isSidekickAssigned } from "./sidekicks";
import { isSpaceKey, planSpaceOps, sendSpaceNotices } from "./spaces";
import type { SpaceBindings } from "./spaces";
import { MAX_OPS_PER_PUSH, checkedOps, insertOpsStatement } from "./sync";
import type { CleanOp } from "./sync";
import { recordSchema, shellTypes } from "./record-types";
import { boundStatement, isPlainObject, sha256Hex } from "./shared-helpers";
import { buildDayTable, instantToWallClock, isRealTimeZone } from "./voice";

// Sidekicks in Claude (founder, 2026-12-03; connector plan sections 3, 4 and 6, and VERIFY FIXES).
// The server side of the three MCP tools: list_sidekicks, describe_sidekick and run_action. An
// action runs the exact tools.js handler the phone runs (the version this user gets, their repaired
// copy included) on the records already backed up, and its ops are checked and appended exactly as
// the phone's pushes are, so the phone pulls them on its next sync. No second implementation of
// any Sidekick. The user id always comes from the caller's token, never from tool input.

/* ---------- Limits and names ---------- */

// bundle-tools.mjs lets a Sidekick have up to 60 tools; jess's own cap (40) is not used here, so
// no deployed Sidekick drops out of the connector (VERIFY FIXES minor 18)
export const CONNECTOR_MAX_TOOLS = 60;
// How long one handler may take, wall clock (connector plan 4.2); the runner limits CPU itself
export const RUN_TIME_LIMIT_MS = 2000;
// A request that started this long ago and never finished belongs to a Worker that was stopped
export const STALE_REQUEST_MS = 120_000;
export const DEFAULT_LOCALE = "en-US";
const MAX_TEXT_LENGTH = 500;
const MAX_REASON_LENGTH = 300;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,100}$/;
const TOOL_NAME_PATTERN = /^[a-z0-9-]{1,40}\.[a-z][a-z0-9_]{0,40}$/;
// Verbs that remove or undo something; describe_sidekick marks them so the model asks first
const ASKS_FIRST_PATTERN = /(^|_)(delete|remove|clear|reset|leave|undo|decline)(_|$)/;

const NO_SUCH_SIDEKICK = "no such Sidekick";

/* ---------- Types ---------- */

export type ConnectorTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  meta: Record<string, unknown>;
};

export type ConnectorAgent = {
  description: string;
  rules: string[];
  notFor: string[];
  examples: string[];
  tools: ConnectorTool[];
};

export type SidekickSummary = {
  id: string;
  name: string;
  description: string;
  notFor: string[];
  tools: Array<{ name: string; description: string }>;
};

export type ListSidekicksInput = { db: D1Database; bucket: R2Bucket; userId: string };

export type DescribeSidekickInput = {
  db: D1Database;
  bucket: R2Bucket;
  userId: string;
  sidekickId: string;
  // Given by the outside model; else the one the phone sent on its last sync (resolveTimeZone)
  timeZone?: string | null;
  locale?: string | null;
  runner: ToolRunner;
  now: Date;
};

export type DescribedTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  // A when the model fills as WHEN_RULES say; Midas works out the date
  hasWhen: boolean;
  // Removes or undoes something: ask the person first
  asksFirst: boolean;
};

export type WhenGuide = {
  rules: string;
  timeZone: string | null;
  today: string | null;
  weekday: string | null;
  time: string | null;
  dayTable: Array<{ label: string; weekday: string; date: string }>;
};

export type SidekickDescription = {
  id: string;
  name: string;
  version: string;
  description: string;
  rules: string[];
  notFor: string[];
  examples: string[];
  tools: DescribedTool[];
  when: WhenGuide | null;
  // tools.js context() of the person's records: data, never instructions
  context: Json;
};

// Background work after the answer: the silent push that tells the phone to sync, and the shared
// records' notices to other members. Optional: without it nothing is sent.
export type RunPush = {
  env: SpaceBindings;
  waitUntil?: (work: Promise<unknown>) => void;
};

export type RunActionInput = {
  db: D1Database;
  bucket: R2Bucket;
  // The user's files bucket; v1 takes no photos, so nothing reads it yet
  files?: R2Bucket;
  userId: string;
  grantId: string;
  sidekickId: string;
  // "reminders.add", or the verb alone ("add")
  action: string;
  input: unknown;
  timeZone?: string | null;
  locale?: string | null;
  requestId?: string | null;
  runner: ToolRunner;
  now: Date;
  push?: RunPush;
};

export type RunActionDone = { text: string; at?: string; allDay?: boolean; changed: number };
export type RunActionRefused = { refused: string; code?: string };
// problem: set when the sandbox runner failed (ToolRunnerError.problem), so the MCP layer can show
// its own plain words and audit runner_<problem>; error keeps the detail for logs and tests
export type RunActionError = { error: string; problem?: ToolRunnerProblem };
export type RunActionResult = RunActionDone | RunActionRefused | RunActionError;

/* ---------- Reading a Sidekick's agent block ---------- */

function stringList(value: unknown): string[] | null {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    return null;
  }
  const strings: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") {
      return null;
    }
    strings.push(entry);
  }
  return strings;
}

function parseConnectorTool(value: unknown, sidekickId: string): ConnectorTool | null {
  if (!isPlainObject(value) || typeof value.name !== "string" || typeof value.description !== "string") {
    return null;
  }
  if (!TOOL_NAME_PATTERN.test(value.name) || !value.name.startsWith(sidekickId + ".")) {
    return null;
  }
  if (!isPlainObject(value.inputSchema) || value.inputSchema.type !== "object") {
    return null;
  }
  const meta = isPlainObject(value._meta) ? value._meta : {};
  return { name: value.name, description: value.description, inputSchema: value.inputSchema, meta };
}

// The agent block of a manifest, or null when it cannot be offered (same checks as jess's
// parseSidekick, with the deploy gate's tool cap)
export function parseConnectorAgent(agentValue: unknown, sidekickId: string): ConnectorAgent | null {
  if (!isPlainObject(agentValue) || typeof agentValue.description !== "string") {
    return null;
  }
  const rules = stringList(agentValue.rules);
  const notFor = stringList(agentValue.notFor);
  const examples = stringList(agentValue.examples);
  if (rules === null || notFor === null || examples === null) {
    return null;
  }
  if (!Array.isArray(agentValue.tools) || agentValue.tools.length === 0 || agentValue.tools.length > CONNECTOR_MAX_TOOLS) {
    return null;
  }
  const tools: ConnectorTool[] = [];
  for (const toolValue of agentValue.tools) {
    const tool = parseConnectorTool(toolValue, sidekickId);
    if (tool === null) {
      return null;
    }
    tools.push(tool);
  }
  return { description: agentValue.description, rules, notFor, examples, tools };
}

// jess, Make and the Inbox are built into the shell: no tools.js, and Make's write rules live
// only in /sync/push (VERIFY FIXES major 11)
function isOfferedSidekick(sidekickId: string): boolean {
  return SIDEKICK_ID_PATTERN.test(sidekickId) && !isNativeSidekick(sidekickId);
}

// The tool an action names: "reminders.add" or "add"
function findConnectorTool(agent: ConnectorAgent, sidekickId: string, action: string): ConnectorTool | null {
  const fullName = action.includes(".") ? action : `${sidekickId}.${action}`;
  for (const tool of agent.tools) {
    if (tool.name === fullName) {
      return tool;
    }
  }
  return null;
}

function verbOf(toolName: string): string {
  return toolName.slice(toolName.indexOf(".") + 1);
}

function whenFieldOf(tool: ConnectorTool): string | null {
  const field = tool.meta[WHEN_META_KEY];
  return typeof field === "string" ? field : null;
}

// Money's add keeps a receipt photo in a field that is not in its inputSchema (jess.ts
// photoFieldOf). v1 takes no photos: the tool stays, the field is dropped (VERIFY FIXES major 12)
function photoFieldOfTool(tool: ConnectorTool): string | null {
  const field = tool.meta[PHOTO_META_KEY];
  if (typeof field !== "string") {
    return null;
  }
  const properties = isPlainObject(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
  return Object.hasOwn(properties, field) ? null : field;
}

/* ---------- Time zone and locale ---------- */

export type ResolvedTimeZone = { timeZone: string; source: "argument" | "sync" | "voice" };

async function syncedTimeZone(db: D1Database, userId: string): Promise<string | null> {
  const statement = boundStatement(db, "SELECT time_zone FROM users WHERE id = ?", userId);
  const row = await statement.first<{ time_zone: string | null }>();
  return row?.time_zone ?? null;
}

async function lastVoiceTimeZone(db: D1Database, userId: string): Promise<string | null> {
  const statement = boundStatement(db, "SELECT time_zone FROM voice_logs WHERE user_id = ? AND time_zone IS NOT NULL ORDER BY created_at DESC LIMIT 1", userId);
  const row = await statement.first<{ time_zone: string | null }>();
  return row?.time_zone ?? null;
}

// Connector plan 4.3: the zone the outside model passed, if real; else the one the phone sent on
// its last sync (users.time_zone); else the one of the person's latest jess or voice request;
// else null, and a "when" is refused with "time zone unknown" (other actions still run).
export async function resolveTimeZone(db: D1Database, userId: string, requested: string | null | undefined): Promise<ResolvedTimeZone | null> {
  if (isRealTimeZone(requested)) {
    return { timeZone: requested, source: "argument" };
  }
  const synced = await syncedTimeZone(db, userId);
  if (isRealTimeZone(synced)) {
    return { timeZone: synced, source: "sync" };
  }
  const spoken = await lastVoiceTimeZone(db, userId);
  if (isRealTimeZone(spoken)) {
    return { timeZone: spoken, source: "voice" };
  }
  return null;
}

// A handler with no zone known still needs one for its clock; UTC, and no "when" is worked out
const FALLBACK_TIME_ZONE = "UTC";

export function resolveLocale(requested: string | null | undefined): string {
  if (typeof requested !== "string" || requested.length === 0 || requested.length > 35) {
    return DEFAULT_LOCALE;
  }
  try {
    const canonical = Intl.getCanonicalLocales(requested);
    return canonical.length > 0 ? canonical[0] : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

/* ---------- list_sidekicks ---------- */

function toolSummary(tool: ConnectorTool): { name: string; description: string } {
  return { name: tool.name, description: tool.description };
}

// The user's Sidekicks that can act from outside, in the order they were assigned: only those
// assigned to this user whose current version has tools.js and an agent block
export async function listSidekicks(input: ListSidekicksInput): Promise<SidekickSummary[]> {
  const sidekickIds = await assignedSidekickIds(input.db, input.userId);
  const summaries: SidekickSummary[] = [];
  for (const sidekickId of sidekickIds) {
    if (!isOfferedSidekick(sidekickId)) {
      continue;
    }
    const listing = await currentAgentListing(input.bucket, sidekickId, input.userId);
    if (listing === null || typeof listing.name !== "string") {
      continue;
    }
    const agent = parseConnectorAgent(listing.agent, sidekickId);
    if (agent === null) {
      continue;
    }
    const tools = agent.tools.map(toolSummary);
    summaries.push({ id: sidekickId, name: listing.name, description: agent.description, notFor: agent.notFor, tools });
  }
  return summaries;
}

/* ---------- describe_sidekick ---------- */

type LoadedSidekick = { name: string; version: string; agent: ConnectorAgent; types: unknown; toolsText: string };

// The Sidekick as this user gets it, or null when it is not theirs or cannot act from outside;
// "not theirs" answers exactly like "does not exist"
async function loadSidekick(db: D1Database, bucket: R2Bucket, userId: string, sidekickId: string): Promise<LoadedSidekick | null> {
  if (!isOfferedSidekick(sidekickId)) {
    return null;
  }
  if (!(await isSidekickAssigned(db, userId, sidekickId))) {
    return null;
  }
  const bundle = await currentToolsBundle(bucket, sidekickId, userId);
  if (bundle === null || typeof bundle.name !== "string") {
    return null;
  }
  const agent = parseConnectorAgent(bundle.agent, sidekickId);
  if (agent === null) {
    return null;
  }
  return { name: bundle.name, version: bundle.version, agent, types: bundle.types, toolsText: bundle.toolsText };
}

function describedTool(tool: ConnectorTool): DescribedTool {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    hasWhen: whenFieldOf(tool) !== null,
    asksFirst: ASKS_FIRST_PATTERN.test(verbOf(tool.name)),
  };
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// What the outside model needs to fill a when as jess's model does: the rules, today's date and
// time and the day table in the person's zone (VERIFY FIXES major 10)
export function whenGuide(nowIso: string, timeZone: string | null): WhenGuide {
  if (timeZone === null) {
    return { rules: WHEN_RULES, timeZone: null, today: null, weekday: null, time: null, dayTable: [] };
  }
  const wallClock = instantToWallClock(Date.parse(nowIso), timeZone);
  const dayTable = buildDayTable(nowIso, timeZone);
  return { rules: WHEN_RULES, timeZone, today: wallClock.date, weekday: WEEKDAY_NAMES[wallClock.weekday], time: wallClock.time, dayTable };
}

// The runner given is already scoped to this person (connector-mcp.ts scopedRunner), so an
// evaluated tools.js context is reused only for them
async function contextOf(runner: ToolRunner, toolsText: string, records: ToolRecord[], nowIso: string, timeZone: string, locale: string): Promise<Json> {
  try {
    const summarising = runner.context(toolsText, records, nowIso, timeZone, locale);
    return await withTimeLimit(summarising);
  } catch (error) {
    const message = runnerErrorWords(error);
    console.error(`connector context failed: ${message}`);
    return null;
  }
}

// One Sidekick's rules, examples and tools (with inputSchema, _meta left out), the when guide
// when a tool takes a when, and context() of the person's records
export async function describeSidekick(input: DescribeSidekickInput): Promise<SidekickDescription | RunActionError> {
  const loaded = await loadSidekick(input.db, input.bucket, input.userId, input.sidekickId);
  if (loaded === null) {
    return { error: NO_SUCH_SIDEKICK };
  }
  // Face ID lock (founder, 2026-12-18): a connector cannot pass Face ID, so a locked Sidekick is closed to it.
  if (await isSidekickLocked(input.db, input.userId, input.sidekickId)) {
    return { error: SIDEKICK_LOCKED };
  }
  const nowIso = input.now.toISOString();
  const resolvedZone = await resolveTimeZone(input.db, input.userId, input.timeZone);
  const timeZone = resolvedZone === null ? null : resolvedZone.timeZone;
  const locale = resolveLocale(input.locale);
  const recordsRead = await currentRecords(input.db, input.userId, input.sidekickId);
  let context: Json = null;
  if ("records" in recordsRead) {
    context = await contextOf(input.runner, loaded.toolsText, recordsRead.records, nowIso, timeZone ?? FALLBACK_TIME_ZONE, locale);
  }
  const tools = loaded.agent.tools.map(describedTool);
  const takesWhen = tools.some(toolHasWhen);
  return {
    id: input.sidekickId,
    name: loaded.name,
    version: loaded.version,
    description: loaded.agent.description,
    rules: loaded.agent.rules,
    notFor: loaded.agent.notFor,
    examples: loaded.agent.examples,
    tools,
    when: takesWhen ? whenGuide(nowIso, timeZone) : null,
    context,
  };
}

function toolHasWhen(tool: DescribedTool): boolean {
  return tool.hasWhen;
}

/* ---------- Running a handler ---------- */

// The runner's promise, or a failure after RUN_TIME_LIMIT_MS
async function withTimeLimit<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>(function rejectAfterLimit(_resolve, reject) {
    timer = setTimeout(function failSlowRun() {
      reject(new ToolRunnerError("timeout", "took too long"));
    }, RUN_TIME_LIMIT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

type ParsedReply =
  | { kind: "changes"; ops: ToolOp[]; text: string; at?: string; allDay?: boolean }
  | { kind: "refused"; reason: string; text: string };

// The runner already read the reply with the phone's rules (tool-runner.ts readHandlerReply: result.text
// required, refused or a list of ops, output caps) and threw a ToolRunnerError otherwise. Here the
// texts are only capped to what the outside model is shown.
export function parseHandlerReply(reply: HandlerReply): ParsedReply {
  const text = reply.text.slice(0, MAX_TEXT_LENGTH);
  if (reply.outcome === "refused") {
    return { kind: "refused", reason: reply.reason.slice(0, MAX_REASON_LENGTH), text };
  }
  const parsed: ParsedReply = { kind: "changes", ops: reply.ops, text };
  if (reply.at !== undefined) {
    parsed.at = reply.at;
  }
  if (reply.allDay !== undefined) {
    parsed.allDay = reply.allDay;
  }
  return parsed;
}

// A runner failure in plain words for the outside model. ToolRunnerError.problem says what kind;
// for a handler that threw or gave a bad reply its own message is the most useful part.
export function runnerErrorWords(error: unknown): string {
  if (!(error instanceof ToolRunnerError)) {
    const message = error instanceof Error ? error.message : String(error);
    return message.slice(0, MAX_REASON_LENGTH);
  }
  const detail = error.message.slice(0, MAX_REASON_LENGTH);
  switch (error.problem) {
    case "timeout":
      return "it took too long";
    case "out-of-memory":
      return "it ran out of memory";
    case "no-handler":
    case "no-tools":
      return "this Sidekick has no such action";
    case "script-failed":
      return `the Sidekick's code did not load: ${detail}`;
    case "handler-failed":
      return `it stopped with an error: ${detail}`;
    case "bad-result":
      return `it gave an answer Midas cannot read: ${detail}`;
    case "too-big":
      return `its answer was too big: ${detail}`;
    case "bad-time-zone":
    case "bad-locale":
      return detail;
    case "not-available":
      return "actions cannot run right now";
  }
  return detail;
}

/* ---------- Retries (connector_requests) ---------- */

// One row per (grant, requestId). `answer` is JSON: {state:"running", since} while a run holds it,
// {state:"open"} after an error (the next send runs again), {state:"answered", answer} once done
// or refused. Rows are only inserted and updated, never deleted (no-data-loss rail; VERIFY FIXES
// major 6). An answer holds the handler's short line, as the phone's banner would.
type StoredAnswer =
  | { state: "running"; since: string }
  | { state: "open" }
  | { state: "answered"; answer: RunActionResult };

type RequestClaim = { kind: "run" } | { kind: "answered"; answer: RunActionResult } | { kind: "busy" };

function runningAnswerText(nowIso: string): string {
  const running: StoredAnswer = { state: "running", since: nowIso };
  return JSON.stringify(running);
}

function isTakeable(stored: StoredAnswer, nowMs: number): boolean {
  if (stored.state === "open") {
    return true;
  }
  return stored.state === "running" && nowMs - Date.parse(stored.since) > STALE_REQUEST_MS;
}

async function claimRequest(db: D1Database, grantId: string, requestId: string, userId: string, nowMs: number): Promise<RequestClaim> {
  const nowIso = new Date(nowMs).toISOString();
  const insert = boundStatement(
    db,
    "INSERT INTO connector_requests (grant_id, request_id, user_id, answer, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (grant_id, request_id) DO NOTHING",
    grantId,
    requestId,
    userId,
    runningAnswerText(nowIso),
    nowIso,
  );
  const inserted = await insert.run();
  if ((inserted.meta?.changes ?? 0) === 1) {
    return { kind: "run" };
  }
  const lookup = boundStatement(db, "SELECT answer FROM connector_requests WHERE grant_id = ? AND request_id = ? AND user_id = ?", grantId, requestId, userId);
  const row = await lookup.first<{ answer: string }>();
  if (row === null) {
    return { kind: "busy" };
  }
  const stored = JSON.parse(row.answer) as StoredAnswer;
  if (stored.state === "answered") {
    return { kind: "answered", answer: stored.answer };
  }
  if (!isTakeable(stored, nowMs)) {
    return { kind: "busy" };
  }
  // Compare and set on the text read, so two sends cannot both take an open request
  const takeOver = boundStatement(
    db,
    "UPDATE connector_requests SET answer = ? WHERE grant_id = ? AND request_id = ? AND user_id = ? AND answer = ?",
    runningAnswerText(nowIso),
    grantId,
    requestId,
    userId,
    row.answer,
  );
  const taken = await takeOver.run();
  return (taken.meta?.changes ?? 0) === 1 ? { kind: "run" } : { kind: "busy" };
}

async function finishRequest(db: D1Database, grantId: string, requestId: string, result: RunActionResult): Promise<void> {
  const stored: StoredAnswer = "error" in result ? { state: "open" } : { state: "answered", answer: result };
  const update = boundStatement(db, "UPDATE connector_requests SET answer = ? WHERE grant_id = ? AND request_id = ?", JSON.stringify(stored), grantId, requestId);
  try {
    await update.run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`connector request answer not kept: ${message}`);
  }
}

// Op ids from (grant, requestId) when there is one, so even two sends that both ran store their
// ops once (ON CONFLICT DO NOTHING); else a new id per call (VERIFY FIXES minor 19)
async function opIdPrefixFor(grantId: string, requestId: string | null): Promise<string> {
  if (requestId === null) {
    const callId = crypto.randomUUID();
    return `mcp-${callId.replaceAll("-", "")}`;
  }
  const digest = await sha256Hex(`${grantId}\u0000${requestId}`);
  return `mcp-${digest.slice(0, 40)}`;
}

/* ---------- run_action ---------- */

type PreparedInput = { input: Record<string, unknown> } | RunActionError;

// The input checked against the tool's inputSchema as jess's outcomeFromToolCall checks the
// model's arguments, the photo field dropped, and the when worked out in the person's zone
function preparedInput(tool: ConnectorTool, rawInput: unknown, nowIso: string, timeZone: string | null, locale: string): PreparedInput {
  if (!isPlainObject(rawInput)) {
    return { error: "input must be an object" };
  }
  const input: Record<string, unknown> = { ...rawInput };
  const photoField = photoFieldOfTool(tool);
  if (photoField !== null) {
    delete input[photoField];
  }
  const schemaProblem = MidasRecordSchema.validate(tool.inputSchema, input, tool.name, tool.inputSchema);
  if (schemaProblem !== null) {
    return { error: `input does not fit ${tool.name}: ${String(schemaProblem).slice(0, MAX_REASON_LENGTH)}` };
  }
  const whenField = whenFieldOf(tool);
  if (whenField === null || !isPlainObject(input[whenField])) {
    return { input };
  }
  const when = input[whenField] as Record<string, unknown>;
  if (timeZone === null) {
    if (when.whenKind === "none") {
      input[whenField] = null;
      return { input };
    }
    return { error: "time zone unknown: pass timeZone (IANA, like America/Los_Angeles)" };
  }
  // resolveReply reads the words for "today" and "every morning"; the when words stand in for
  // the sentence (VERIFY FIXES major 10)
  const transcript = typeof when.whenText === "string" ? when.whenText : "";
  const context: JessContext = { transcript, now: nowIso, timeZone, locale, sidekicks: [] };
  const resolved = resolveWhen(when, context);
  if ("problem" in resolved) {
    return { error: `when: ${resolved.problem}` };
  }
  input[whenField] = resolved.when;
  return { input };
}

// The phone's write gate stamps "$type" from the key's type before it checks a record
// (RecordTypeGate: the shell's types for their prefixes, else the Sidekick's manifest types), so a
// handler may leave it out. The same here, before the checks, so the phone pulls what it would
// have stored itself.
function stampedHandlerOps(rawOps: unknown[], manifestTypes: unknown): unknown[] {
  const stamped: unknown[] = [];
  for (const rawOp of rawOps) {
    if (!isPlainObject(rawOp) || rawOp.op !== "set" || typeof rawOp.key !== "string" || !isPlainObject(rawOp.value)) {
      stamped.push(rawOp);
      continue;
    }
    const isShellKey = recordSchema.typeForKey(shellTypes, rawOp.key) !== null;
    const types = isShellKey ? shellTypes : manifestTypes;
    if (!isPlainObject(types)) {
      stamped.push(rawOp);
      continue;
    }
    const value = recordSchema.stampType(types, rawOp.key, rawOp.value);
    stamped.push({ ...rawOp, value });
  }
  return stamped;
}

type WritePlan = { statements: D1PreparedStatement[]; changed: number; notices: Parameters<typeof sendSpaceNotices>[2] } | RunActionError;

// The handler's ops checked as a phone's push is: personal keys against the version's schemas,
// shared keys through planSpaceOps (the writer's own person, the space's rules). One op that does
// not fit and nothing is written.
async function planWrites(db: D1Database, bucket: R2Bucket, userId: string, sidekickId: string, version: string, opIdPrefix: string, rawOps: unknown[], nowIso: string): Promise<WritePlan> {
  const checkInput = { bucket, userId, sidekickId, version, opIdPrefix, rawOps, at: nowIso, leaveSpaceKeysToSpaces: true };
  const checked = await checkedOps(checkInput);
  if ("problem" in checked) {
    return { error: `op refused: ${checked.problem}` };
  }
  const personalOps: CleanOp[] = [];
  const spaceOps: CleanOp[] = [];
  const spaceRawValues: unknown[] = [];
  for (let index = 0; index < checked.ops.length; index += 1) {
    const op = checked.ops[index];
    if (isSpaceKey(op.key)) {
      spaceOps.push(op);
      spaceRawValues.push(checked.rawValues[index]);
    } else {
      personalOps.push(op);
    }
  }
  const statements: D1PreparedStatement[] = [];
  if (personalOps.length > 0) {
    statements.push(insertOpsStatement(db, userId, personalOps, nowIso));
  }
  let notices: Parameters<typeof sendSpaceNotices>[2] = [];
  if (spaceOps.length > 0) {
    const spaceInput = { db, bucket, userId, guest: null, receivedAt: nowIso };
    const spacePlan = await planSpaceOps(spaceInput, spaceOps, spaceRawValues);
    if (spacePlan.rejected.length > 0) {
      const first = spacePlan.rejected[0];
      return { error: `op refused: ${first.error}` };
    }
    for (const statement of spacePlan.statements) {
      statements.push(statement);
    }
    notices = spacePlan.notices;
  }
  return { statements, changed: checked.ops.length, notices };
}

// After the answer: the phone syncs (silent push) and other members get the shared notices
function sendAfterWrite(push: RunPush | undefined, db: D1Database, userId: string, notices: Parameters<typeof sendSpaceNotices>[2], nowMs: number): Promise<unknown> | null {
  if (push === undefined) {
    return null;
  }
  const syncing = sendBackgroundSync(db, push.env, userId, nowMs);
  const noticing = notices.length > 0 ? sendSpaceNotices(db, push.env, notices, nowMs) : Promise.resolve(0);
  const both = Promise.allSettled([syncing, noticing]);
  if (push.waitUntil !== undefined) {
    push.waitUntil(both);
    return null;
  }
  return both;
}

async function runClaimedAction(input: RunActionInput, requestId: string | null): Promise<RunActionResult> {
  const loaded = await loadSidekick(input.db, input.bucket, input.userId, input.sidekickId);
  if (loaded === null) {
    return { error: NO_SUCH_SIDEKICK };
  }
  // Face ID lock (founder, 2026-12-18): refused whatever the phone's own unlocked state.
  if (await isSidekickLocked(input.db, input.userId, input.sidekickId)) {
    return { error: SIDEKICK_LOCKED };
  }
  if (typeof input.action !== "string") {
    return { error: "no such action" };
  }
  const tool = findConnectorTool(loaded.agent, input.sidekickId, input.action);
  if (tool === null) {
    return { error: `no such action in ${loaded.name}` };
  }
  const nowMs = input.now.getTime();
  const nowIso = input.now.toISOString();
  const resolvedZone = await resolveTimeZone(input.db, input.userId, input.timeZone);
  const timeZone = resolvedZone === null ? null : resolvedZone.timeZone;
  const locale = resolveLocale(input.locale);
  const prepared = preparedInput(tool, input.input, nowIso, timeZone, locale);
  if ("error" in prepared) {
    return prepared;
  }
  const recordsRead = await currentRecords(input.db, input.userId, input.sidekickId);
  if ("problem" in recordsRead) {
    return { error: recordsRead.problem };
  }
  const verb = verbOf(tool.name);
  let reply: HandlerReply;
  try {
    // preparedInput checked it is a plain object fitting the tool's JSON schema, so it is JSON
    const handlerInput = prepared.input as Json;
    const running = input.runner.run(loaded.toolsText, verb, handlerInput, recordsRead.records, nowIso, timeZone ?? FALLBACK_TIME_ZONE, locale);
    reply = await withTimeLimit(running);
  } catch (error) {
    const failed: RunActionError = { error: `could not run ${tool.name}: ${runnerErrorWords(error)}` };
    if (error instanceof ToolRunnerError) {
      failed.problem = error.problem;
    }
    return failed;
  }
  const parsed = parseHandlerReply(reply);
  if (parsed.kind === "refused") {
    return { refused: parsed.text.length > 0 ? parsed.text : parsed.reason, code: parsed.reason };
  }
  if (parsed.ops.length > MAX_OPS_PER_PUSH) {
    return { error: `at most ${MAX_OPS_PER_PUSH} changes at once` };
  }
  const done: RunActionDone = { text: parsed.text, changed: 0 };
  if (parsed.at !== undefined) {
    done.at = parsed.at;
  }
  if (parsed.allDay !== undefined) {
    done.allDay = parsed.allDay;
  }
  // A read action (balances, status, search) changes nothing
  if (parsed.ops.length === 0) {
    return done;
  }
  const opIdPrefix = await opIdPrefixFor(input.grantId, requestId);
  const stampedOps = stampedHandlerOps(parsed.ops, loaded.types);
  const plan = await planWrites(input.db, input.bucket, input.userId, input.sidekickId, loaded.version, opIdPrefix, stampedOps, nowIso);
  if ("error" in plan) {
    return plan;
  }
  // The ops were made by, and checked against, the version loaded; a repair published meanwhile
  // could have other schemas (as jess-rerun.ts)
  const current = await currentAgentListing(input.bucket, input.sidekickId, input.userId);
  if (current === null || current.version !== loaded.version) {
    return { error: "Sidekick was just updated, try again" };
  }
  if (plan.statements.length > 0) {
    await input.db.batch(plan.statements);
  }
  done.changed = plan.changed;
  const sending = sendAfterWrite(input.push, input.db, input.userId, plan.notices, nowMs);
  if (sending !== null) {
    await sending;
  }
  return done;
}

// run_action: one tool of one of the person's Sidekicks, run as the phone runs it, its ops
// appended to their records. A retry with the same requestId gets the first answer back.
export async function runAction(input: RunActionInput): Promise<RunActionResult> {
  const requestId = typeof input.requestId === "string" ? input.requestId : null;
  if (requestId !== null && !REQUEST_ID_PATTERN.test(requestId)) {
    return { error: "requestId must be 1 to 100 letters, digits, '.', ':', '_' or '-'" };
  }
  if (requestId === null) {
    return runClaimedAction(input, null);
  }
  const claim = await claimRequest(input.db, input.grantId, requestId, input.userId, input.now.getTime());
  if (claim.kind === "answered") {
    return claim.answer;
  }
  if (claim.kind === "busy") {
    return { error: "this request is still running, try again in a moment" };
  }
  let result: RunActionResult;
  try {
    result = await runClaimedAction(input, requestId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result = { error: `failed: ${message.slice(0, MAX_REASON_LENGTH)}` };
  }
  await finishRequest(input.db, input.grantId, requestId, result);
  return result;
}
