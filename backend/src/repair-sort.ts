import type { Context } from "hono";
import { askedText } from "./edit-failed";
import { makeFounderUserId } from "./make-sidekick";
import { pushFetchFromEnv, sendToUserDevices } from "./push";
import type { PushBindings } from "./push";
import { FALLBACK_LANE, describeStrokes, isConcreteLabel, sortRequest } from "./repair-sort-model";
import { CHANGED_TEXT, UNDONE_TEXT, prefetchSettingInputs, runSettingLane, settingReply, startSettingMapping, storedChanges, takeBackSettingWrite, undoSettingReport } from "./repair-setting";
import type { SettingLaneInput, SettingOutcome, SettingPrefetch, SettingReply, SpeculativeMapping, UndoRow } from "./repair-setting";
import { lookFromFields } from "./repair-setting-look";
import type { SettingChange, SettingLastChange } from "./repair-setting-model";
import { stageForLane } from "./repair-stage";
import { startRepairClock } from "./repair-timing";
import type { RepairClock } from "./repair-timing";
import type { BaseLane, CardChoice, CircledPart, GuessId, LastRepair, Lane, SortInput, SortResult } from "./repair-sort-model";
import { boundStatement, cutToLength, runAfterResponse, workerFetch } from "./shared-helpers";

// Repair lanes, the sort step (founder, 2026-11-13; docs/briefs/repair-lanes.md W2). A repair
// report is sorted before any runner can claim it: sort_status 'sorting', then the lane decides
// what happens (migration 0015 says why the status column itself cannot hold 'sorting').
//
//   code, look           -> status queued: the runner does it (look until W6 builds that lane:
//                           up a lane, never down)
//   setting              -> done here (repair-setting.ts, W5): Haiku maps the words to settings,
//                           settings:self is written, no job; anything it cannot map goes up to code
//   ask_back             -> the card goes back to the phone; POST /repairs/:id/answer sorts again
//   not_a_request        -> the pill says NOT_A_REQUEST_TEXT; no job
//   shell_cant           -> the phone says it can't yet; the founder gets a push; no job
//   jess_command         -> no job (what runs it is the lead's open question; see the hand-back)
//   undo                 -> the last setting repair here is taken back (founder, 2026-11-26); stored
//                           as lane setting with undo_of (migration 0018), no job
//
// Every lane placed without a runner job gets final_status 'placed' in the statement that places it
// (migration 0018); a runner job's status says how it ended.
//
// The phone's reply (contract with W3):
//   POST /repairs  ->  { id, status, lane, question?, message? }
//   POST /repairs/:id/answer { optionId } | { text }  ->  { lane, message? }

export const ASK_BACK_TEXT = "What should it be?";
export const NOT_A_REQUEST_TEXT = "Say or draw what to change.";
// A card left unanswered this long is dropped and logged (founder, 2026-11-13).
export const ANSWER_WINDOW_MS = 2 * 60 * 1000;
export const MAX_ANSWER_LENGTH = 1000;
export const SHELL_CANT_PUSH_TITLE = "Can't do yet";
const MAX_PUSH_ASKED_LENGTH = 180;

// Lanes the runner works on today. `setting` is done in the Worker; one it cannot do becomes code.
const RUNNER_LANES = new Set<Lane>(["code", "look"]);
// After an answer the card is never shown again, and an answer is never chat: both go up to code.
const LANES_NOT_AFTER_ANSWER = new Set<Lane>(["ask_back", "not_a_request"]);
const MAX_OPTIONS = 3;

// Card options are text only, same layout (founder, 2026-11-26, decision i): every option's icon is
// NO_ICON. The field stays because the phone's decoder reads it.
export const NO_ICON = "";
// The fixed options when Haiku wrote too few: concrete changes only, never categories like "Other
// layout" (founder, 2026-11-22, after job d82c7640). Their ids stay the guess ids.
export const FALLBACK_OPTIONS: Partial<Record<GuessId, string>> = {
  smaller: "Smaller",
  bigger: "Bigger",
  remove: "Remove",
  move: "Move to the Top",
};
const DEFAULT_FALLBACKS: GuessId[] = ["smaller", "bigger", "remove"];

// id: a guess id for a fixed option, "option-1".."option-3" for one Haiku wrote. Phones send the
// id back and show the label as it is (shell/Midas/RepairSort.swift), so free labels need no app build.
// icon stays in the shape for older phones and is always empty.
export type CardOption = { id: string; label: string; icon: string };
// askedBy "agent": the repair agent asked it after the sort sent the request to code (founder,
// 2026-11-23); its answer goes straight back to code. Absent on the sort's own cards.
export type Question = { text: string; options: CardOption[]; askedBy?: typeof AGENT_ASKER };
// changed: what a setting or an undo changed, by label (the phone's "Changed: List title colour").
// expiresAt: when a waiting question is dropped (the phone follows the server's clock).
export type ChangedPart = { key: string; label: string };
export type SortReply = { lane: Lane; question?: Question; message?: string; setting?: SettingReply; changed?: ChangedPart[]; expiresAt?: string };

type SortBindings = PushBindings & {
  DB: D1Database;
  BUNDLES: R2Bucket;
  OPENROUTER_API_KEY?: string;
  MAKE_FOUNDER_USER_ID?: string;
};

type SortContext = Context<{ Bindings: SortBindings }>;

// The report fields the sort reads. circled, appearance and current_colours: what the phone sent
// about the page (POST /repairs, founder 2026-11-26), as form text or the row's columns.
export type SortableReport = {
  id: string;
  user_id: string;
  sidekick_id: string;
  transcript: string;
  typed_text: string | null;
  circled?: unknown;
  appearance?: unknown;
  current_colours?: unknown;
};

// What a new report's upload passes to its sort: the clock of its steps, and the file writes the
// sort runs beside (a runner lane is placed only once they are stored, so a job never lacks its
// screenshot). lastChange: the last setting repair here, for "even bigger" (fix-sort-memory).
export type SortOptions = {
  clock?: RepairClock;
  assetsStored?: Promise<boolean>;
  lastChange?: SettingLastChange | null;
};

type SortRow = SortableReport & {
  status: string;
  strokes_key: string | null;
  lane: string | null;
  sort_status: string | null;
  sort_question: string | null;
  sort_message: string | null;
  sort_asked_at: string | null;
  cancelled_at?: string | null;
};

/* ---------- The card ---------- */

function labelTaken(options: CardOption[], label: string): boolean {
  const wanted = label.toLowerCase();
  for (const option of options) {
    if (option.label.toLowerCase() === wanted) {
      return true;
    }
  }
  return false;
}

// 2-3 options: Haiku's concrete ones first (founder, 2026-11-22); a card with fewer than 2 is
// filled from the fixed concrete ones, the sort's own guesses among them first.
export function questionFor(guesses: GuessId[], written: CardChoice[] = []): Question {
  const options: CardOption[] = [];
  for (const choice of written) {
    if (options.length < MAX_OPTIONS && !labelTaken(options, choice.label)) {
      options.push({ id: `option-${options.length + 1}`, label: choice.label, icon: NO_ICON });
    }
  }
  if (options.length >= 2) {
    return { text: ASK_BACK_TEXT, options };
  }
  for (const guessId of guesses.concat(DEFAULT_FALLBACKS)) {
    const label = FALLBACK_OPTIONS[guessId];
    if (label === undefined || options.length >= MAX_OPTIONS || labelTaken(options, label)) {
      continue;
    }
    options.push({ id: guessId, label, icon: NO_ICON });
  }
  return { text: ASK_BACK_TEXT, options };
}

// Named when the manifest gave a name; never the raw Sidekick id.
export function shellCantMessage(sidekickName: string | null): string {
  if (sidekickName === null) {
    return "Can't do that yet. Sent to Midas.";
  }
  return `${sidekickName} can't do that yet. Sent to Midas.`;
}

/* ---------- The Sidekick's name and description ---------- */

// fromManifest: false when no manifest was found and the id stands in for the name.
// settingLabels: the catalogue's labels (manifest "settings"), for the card's options.
type SidekickWords = { name: string; description: string | null; fromManifest: boolean; settingLabels: string[] };

// The labels of the manifest's settings catalogue; empty when there is none or it is malformed.
function catalogueLabels(settings: unknown): string[] {
  const entries = (settings as { entries?: unknown } | undefined)?.entries;
  if (!Array.isArray(entries)) {
    return [];
  }
  const labels: string[] = [];
  for (const entry of entries) {
    const label = (entry as { label?: unknown } | null)?.label;
    if (typeof label === "string" && label.length > 0) {
      labels.push(label);
    }
  }
  return labels;
}

// The same words from the manifest the setting lane reads (one read for both)
function wordsFromCopy(sidekickId: string, copy: SettingPrefetch["copy"]): SidekickWords | null {
  if (copy === null) {
    return null;
  }
  const manifest = copy.manifest as { name?: unknown; agent?: { description?: unknown }; settings?: unknown };
  const name = typeof manifest.name === "string" && manifest.name.length > 0 ? manifest.name : sidekickId;
  const description = typeof manifest.agent?.description === "string" ? manifest.agent.description : null;
  return { name, description, fromManifest: true, settingLabels: catalogueLabels(manifest.settings) };
}

// The words and the setting lane's inputs, read at once (both R2 and D1 in parallel)
async function sortInputsRead(env: SortBindings, report: SortableReport): Promise<{ words: SidekickWords; prefetch: Promise<SettingPrefetch> }> {
  const prefetch = prefetchSettingInputs(env, report.user_id, report.sidekick_id);
  try {
    const read = await prefetch;
    const words = wordsFromCopy(report.sidekick_id, read.copy);
    if (words !== null) {
      return { words, prefetch };
    }
  } catch {
    // The words fall back to the slower read below; the lane reads again
  }
  return { words: await sidekickWords(env.BUNDLES, report.sidekick_id, report.user_id), prefetch };
}

// The person's current copy's manifest (their own pointer, else the shared page), as the repair
// agent sees it. Missing or unreadable: the Sidekick's id stands in for its name.
async function sidekickWords(bucket: R2Bucket, sidekickId: string, userId: string): Promise<SidekickWords> {
  const fallback = { name: sidekickId, description: null, fromManifest: false, settingLabels: [] };
  const prefixes = [`sidekicks/${sidekickId}/users/${userId}`, `sidekicks/${sidekickId}`];
  try {
    for (const prefix of prefixes) {
      const pointerObject = await bucket.get(`${prefix}/current.json`);
      if (pointerObject === null) {
        continue;
      }
      const pointer = (await pointerObject.json()) as { version?: unknown };
      const manifestObject = await bucket.get(`${prefix}/${String(pointer.version)}/manifest.json`);
      if (manifestObject === null) {
        return fallback;
      }
      const manifest = (await manifestObject.json()) as { name?: unknown; agent?: { description?: unknown }; settings?: unknown };
      const name = typeof manifest.name === "string" && manifest.name.length > 0 ? manifest.name : sidekickId;
      const description = typeof manifest.agent?.description === "string" ? manifest.agent.description : null;
      return { name, description, fromManifest: true, settingLabels: catalogueLabels(manifest.settings) };
    }
  } catch {
    return fallback;
  }
  return fallback;
}

async function strokesText(bucket: R2Bucket, strokesKey: string | null): Promise<string | null> {
  if (strokesKey === null) {
    return null;
  }
  const object = await bucket.get(strokesKey);
  if (object === null) {
    return null;
  }
  return object.text();
}

/* ---------- Where a sorted report goes ---------- */

// Said when "undo that" finds nothing a setting can take back: the last repair was code (code has no
// undo), was already undone, or there is none in the last 10 minutes.
export const CANT_UNDO_TEXT = "Can't undo that edit.";
// Said when "undo" comes after the undos already took back every setting repair there was (founder,
// 2026-11-28, d: undo twice steps back, never re-applies).
export const NOTHING_MORE_TO_UNDO_TEXT = "Nothing more to undo.";
// Said when "even bigger" finds the part already at its largest size (founder, 2026-11-28, h).
export const ALREADY_BIGGEST_TEXT = "Already the biggest size.";
export const ALREADY_SMALLEST_TEXT = "Already the smallest size.";
// Said when the nearest setting is how the page already looks (T6 b, founder 2026-11-30): "normal
// font please" when it is normal is not a slow code run.
export const ALREADY_LIKE_THAT_TEXT = "Already like that.";

type Placement = {
  lane: Lane;
  status: "queued" | "received";
  sortStatus: "asking" | "sorted";
  question: Question | null;
  message: string | null;
  setting: SettingReply | null;
  // The undo lane: the report whose setting change was taken back.
  undoOf?: string | null;
};

// The lane column's value: an undo is stored as lane setting (the CHECK is fixed, migration 0018).
export function storedLane(lane: Lane): BaseLane {
  return lane === "undo" ? "setting" : lane;
}

// 'placed' for a lane done without a runner job; null for a job or a question still waiting.
export function finalStatusFor(placement: { status: string; sortStatus: string }): "placed" | null {
  return placement.status === "received" && placement.sortStatus === "sorted" ? "placed" : null;
}

// The lane decides the row's status and what the phone hears. After an answer, ask_back and
// not_a_request are read as code (up a lane, never down).
export function placementFor(result: SortResult, sidekickName: string | null, afterAnswer: boolean): Placement {
  const lane: Lane = afterAnswer && LANES_NOT_AFTER_ANSWER.has(result.lane) ? FALLBACK_LANE : result.lane;
  const status = RUNNER_LANES.has(lane) ? "queued" : "received";
  if (lane === "ask_back") {
    return { lane, status, sortStatus: "asking", question: questionFor(result.guesses, result.options), message: null, setting: null };
  }
  if (lane === "not_a_request") {
    return { lane, status, sortStatus: "sorted", question: null, message: NOT_A_REQUEST_TEXT, setting: null };
  }
  if (lane === "shell_cant") {
    return { lane, status, sortStatus: "sorted", question: null, message: shellCantMessage(sidekickName), setting: null };
  }
  return { lane, status, sortStatus: "sorted", question: null, message: null, setting: null };
}

// The setting lane's result: done (no job, the phone hears the changes) or up to code
export function placementAfterSetting(outcome: SettingOutcome): Placement {
  if (outcome.applied) {
    return { lane: "setting", status: "received", sortStatus: "sorted", question: null, message: CHANGED_TEXT, setting: settingReply(outcome.changes, false) };
  }
  // At the end of its sizes: said, not sent to code (nothing there could make it bigger)
  if (outcome.limit !== undefined) {
    const message = outcome.limit === "biggest" ? ALREADY_BIGGEST_TEXT : ALREADY_SMALLEST_TEXT;
    return { lane: "not_a_request", status: "received", sortStatus: "sorted", question: null, message, setting: null };
  }
  if (outcome.alreadySet === true) {
    return { lane: "not_a_request", status: "received", sortStatus: "sorted", question: null, message: ALREADY_LIKE_THAT_TEXT, setting: null };
  }
  return { lane: FALLBACK_LANE, status: "queued", sortStatus: "sorted", question: null, message: null, setting: null };
}

// The undo lane's result: "Undone" with what went back, or the line that it cannot be undone.
export function placementAfterUndo(undoneReportId: string | null, changes: SettingChange[] | null, nothingMore = false): Placement {
  if (undoneReportId === null || changes === null) {
    const message = nothingMore ? NOTHING_MORE_TO_UNDO_TEXT : CANT_UNDO_TEXT;
    return { lane: "not_a_request", status: "received", sortStatus: "sorted", question: null, message, setting: null };
  }
  return { lane: "undo", status: "received", sortStatus: "sorted", question: null, message: UNDONE_TEXT, setting: settingReply(changes, true), undoOf: undoneReportId };
}

function changedParts(setting: SettingReply | null | undefined): ChangedPart[] | null {
  if (setting === null || setting === undefined) {
    return null;
  }
  const parts: ChangedPart[] = [];
  for (const change of setting.changes) {
    parts.push({ key: change.key, label: change.label });
  }
  return parts;
}

export function expiresAtFor(askedAtIso: string | null): string | null {
  if (askedAtIso === null) {
    return null;
  }
  const askedMs = Date.parse(askedAtIso);
  return Number.isFinite(askedMs) ? new Date(askedMs + ANSWER_WINDOW_MS).toISOString() : null;
}

export function replyFor(placement: Placement, askedAt: string | null = null): SortReply {
  const reply: SortReply = { lane: placement.lane };
  if (placement.question !== null) {
    reply.question = placement.question;
    const expiresAt = expiresAtFor(askedAt);
    if (expiresAt !== null) {
      reply.expiresAt = expiresAt;
    }
  }
  if (placement.message !== null) {
    reply.message = placement.message;
  }
  if (placement.setting !== null) {
    reply.setting = placement.setting;
    reply.changed = changedParts(placement.setting) ?? [];
  }
  return reply;
}

// The stored reply, for a retry of a report the phone already sent and for the lane route.
type StoredReply = { lane: string | null; question?: Question; message?: string; setting?: SettingReply; changed?: ChangedPart[]; expiresAt?: string };

type StoredSortFields = {
  lane: string | null;
  sort_question: string | null;
  sort_message: string | null;
  sort_status: string | null;
  sort_asked_at?: string | null;
  setting_changes?: string | null;
  undo_of?: string | null;
};

export function replyFromStored(row: StoredSortFields): StoredReply {
  const isUndo = row.undo_of !== null && row.undo_of !== undefined;
  const reply: StoredReply = { lane: isUndo ? "undo" : row.lane };
  if (row.sort_status === "asking" && row.sort_question !== null) {
    reply.question = JSON.parse(row.sort_question) as Question;
    const expiresAt = expiresAtFor(row.sort_asked_at ?? null);
    if (expiresAt !== null) {
      reply.expiresAt = expiresAt;
    }
  }
  if (row.sort_message !== null) {
    reply.message = row.sort_message;
  }
  const changes = row.lane === "setting" ? storedChanges(row.setting_changes ?? null) : null;
  if (changes !== null) {
    reply.setting = settingReply(changes, false);
    reply.changed = changedParts(reply.setting) ?? [];
  }
  return reply;
}

// The Sidekick's name as the person's copy calls it (its id when the manifest has none): the
// runner's "unsupported" answer reuses the shell_cant line (founder, 2026-12-19)
export async function sidekickNameFor(bucket: R2Bucket, sidekickId: string, userId: string): Promise<string> {
  const words = await sidekickWords(bucket, sidekickId, userId);
  return words.name;
}

/* ---------- The founder's push for shell_cant ---------- */

function shellCantPayload(report: SortableReport, sidekickName: string): Record<string, unknown> {
  const asked = cutToLength(askedText(report).replace(/\s+/g, " "), MAX_PUSH_ASKED_LENGTH);
  return {
    aps: { alert: { title: SHELL_CANT_PUSH_TITLE, body: `${sidekickName}: ${asked}` }, sound: "default" },
    founderAlert: { kind: "repair-shell-cant", reportId: report.id, userId: report.user_id, sidekickId: report.sidekick_id },
  };
}

// Pushes the founder and stores what came of it on the report. Logged, never thrown.
// Also sent when the repair agent finds a request the shell cannot do (outcome unsupported,
// founder 2026-12-19): the person hears the same line, so the founder hears the same push.
export async function alertFounderShellCant(env: SortBindings, report: SortableReport, sidekickName: string): Promise<void> {
  const founderId = makeFounderUserId(env);
  let outcome = "no founder set";
  try {
    if (founderId !== null) {
      outcome = await sendToUserDevices(env.DB, env, founderId, shellCantPayload(report, sidekickName), pushFetchFromEnv(env), Date.now());
    }
  } catch (error) {
    outcome = error instanceof Error ? error.message : String(error);
    console.error(`repair shell_cant alert for ${report.id} failed: ${outcome}`);
  }
  try {
    const storeOutcome = boundStatement(env.DB, "UPDATE repair_reports SET sort_alert = ? WHERE id = ?", outcome, report.id);
    await storeOutcome.run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`repair shell_cant alert result for ${report.id} not stored: ${message}`);
  }
}

/* ---------- Sorting and placing ---------- */

// One request_received per report: a sort that finishes after the report was already placed (a
// late sort after the lane route put a stuck one in code) adds no second event.
function founderEventStatement(db: D1Database, reportId: string, createdAt: string): D1PreparedStatement {
  return boundStatement(
    db,
    `INSERT INTO repair_events (id, report_id, audience, kind, created_at)
     SELECT ?, ?, 'founder', 'request_received', ?
     WHERE NOT EXISTS (SELECT 1 FROM repair_events WHERE report_id = ? AND audience = 'founder' AND kind = 'request_received' AND alert IS NULL)`,
    crypto.randomUUID(),
    reportId,
    createdAt,
    reportId,
  );
}

// The setting lane writes settings:self, so it runs only while the report is still being sorted.
async function isStillSorting(db: D1Database, reportId: string): Promise<boolean> {
  const statement = boundStatement(db, "SELECT sort_status FROM repair_reports WHERE id = ?", reportId);
  const row = await statement.first<{ sort_status: string | null }>();
  return row !== null && row.sort_status === "sorting";
}

// What the setting lane did, on the report row (migration 0016)
function settingColumnsStatement(db: D1Database, reportId: string, outcome: SettingOutcome): D1PreparedStatement {
  const changesJson = outcome.applied ? JSON.stringify(outcome.changes) : null;
  const version = outcome.applied ? outcome.version : null;
  const problem = outcome.applied ? null : outcome.reason.slice(0, 300);
  return boundStatement(
    db,
    "UPDATE repair_reports SET setting_changes = ?, setting_version = ?, setting_problem = ?, setting_latency_ms = ?, setting_cost_usd = ? WHERE id = ?",
    changesJson,
    version,
    problem,
    outcome.latencyMs,
    outcome.costUsd,
    reportId,
  );
}

function settingLogFields(outcome: SettingOutcome): Record<string, unknown> {
  if (outcome.applied) {
    return { applied: true, keys: outcome.changes.map(changeKey), latencyMs: outcome.latencyMs, costUsd: outcome.costUsd };
  }
  return { applied: false, reason: outcome.reason, latencyMs: outcome.latencyMs, costUsd: outcome.costUsd };
}

function changeKey(change: { key: string }): string {
  return change.key;
}

/* ---------- What the phone sent besides the words (founder, 2026-11-26) ---------- */

// POST /repairs `circled`, `appearance` and `currentColours` (migration 0018), as stored. The sort
// reads circled; the setting lane reads all three (repair-setting.ts, fix-setting-speed).
export type RepairContext = { circled: CircledPart[]; appearance: "light" | "dark" | null; currentColours: Record<string, string> };

type RepairContextRow = { circled: string | null; appearance: string | null; current_colours: string | null };

function parsedOrNull(text: string | null): unknown {
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function repairContextFromRow(row: RepairContextRow | null): RepairContext {
  const empty: RepairContext = { circled: [], appearance: null, currentColours: {} };
  if (row === null) {
    return empty;
  }
  const circled = parsedOrNull(row.circled);
  const colours = parsedOrNull(row.current_colours);
  const appearance = row.appearance === "light" || row.appearance === "dark" ? row.appearance : null;
  const isColourTable = typeof colours === "object" && colours !== null && !Array.isArray(colours);
  return {
    circled: Array.isArray(circled) ? (circled as CircledPart[]) : [],
    appearance,
    currentColours: isColourTable ? (colours as Record<string, string>) : {},
  };
}

// The stored context of one report; empty when the phone sent none.
export async function repairContextOf(db: D1Database, reportId: string): Promise<RepairContext> {
  const statement = boundStatement(db, "SELECT circled, appearance, current_colours FROM repair_reports WHERE id = ?", reportId);
  const row = await statement.first<RepairContextRow>();
  return repairContextFromRow(row);
}

// What the phone sends in the POST /repairs form, cleaned to the stored text. Never a reason to
// refuse the report: anything malformed is left out.
export type PhoneContextFields = { circled: string | null; appearance: "light" | "dark" | null; currentColours: string | null };

const MAX_CIRCLED_PARTS = 10;
const MAX_CIRCLED_TEXT = 200;
const MAX_SETTING_KEYS = 20;
const MAX_COLOURS = 60;
const MAX_CONTEXT_FIELD_LENGTH = 20000;
const COLOUR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const KEY_PATTERN = /^[A-Za-z0-9._-]{1,80}$/;

function formJson(form: FormData, name: string): unknown {
  const value = form.get(name);
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_CONTEXT_FIELD_LENGTH) {
    return null;
  }
  return parsedOrNull(value);
}

function cleanCircledPart(raw: unknown): CircledPart | null {
  const fields = (raw ?? {}) as { text?: unknown; tag?: unknown; settingKeys?: unknown };
  const text = typeof fields.text === "string" ? fields.text.replace(/\s+/g, " ").trim().slice(0, MAX_CIRCLED_TEXT) : "";
  const tag = typeof fields.tag === "string" ? fields.tag.trim().slice(0, 40) : "";
  const rawKeys = Array.isArray(fields.settingKeys) ? fields.settingKeys : [];
  const settingKeys: string[] = [];
  for (const key of rawKeys) {
    if (typeof key === "string" && KEY_PATTERN.test(key) && settingKeys.length < MAX_SETTING_KEYS) {
      settingKeys.push(key);
    }
  }
  if (text.length === 0 && tag.length === 0 && settingKeys.length === 0) {
    return null;
  }
  return { text, tag, settingKeys };
}

export function phoneContextFields(form: FormData): PhoneContextFields {
  const rawCircled = formJson(form, "circled");
  const circled: CircledPart[] = [];
  for (const raw of Array.isArray(rawCircled) ? rawCircled : []) {
    const part = cleanCircledPart(raw);
    if (part !== null && circled.length < MAX_CIRCLED_PARTS) {
      circled.push(part);
    }
  }
  const rawColours = formJson(form, "currentColours");
  const colours: Record<string, string> = {};
  if (typeof rawColours === "object" && rawColours !== null && !Array.isArray(rawColours)) {
    for (const [key, value] of Object.entries(rawColours as Record<string, unknown>)) {
      if (KEY_PATTERN.test(key) && typeof value === "string" && COLOUR_PATTERN.test(value) && Object.keys(colours).length < MAX_COLOURS) {
        colours[key] = value.toUpperCase();
      }
    }
  }
  const rawAppearance = form.get("appearance");
  const appearance = rawAppearance === "light" || rawAppearance === "dark" ? rawAppearance : null;
  return {
    circled: circled.length === 0 ? null : JSON.stringify(circled),
    appearance,
    currentColours: Object.keys(colours).length === 0 ? null : JSON.stringify(colours),
  };
}

/* ---------- The last repair here (founder, 2026-11-26, decision e) ---------- */

export const LAST_REPAIR_WINDOW_MS = 10 * 60 * 1000;

type LastRepairRow = UndoRow & {
  transcript: string;
  typed_text: string | null;
  undo_of: string | null;
  created_at: string;
};

export type LastRepairFound = { summary: LastRepair; row: LastRepairRow };

function changeLabel(change: SettingChange): string {
  return change.label;
}

// The person's newest placed repair on this Sidekick in the last 10 minutes, before this one: not a
// chat line, not a question still waiting, not cancelled. Null when there is none.
export async function lastRepairFor(db: D1Database, report: SortableReport, nowMs: number): Promise<LastRepairFound | null> {
  const since = new Date(nowMs - LAST_REPAIR_WINDOW_MS).toISOString();
  const statement = boundStatement(
    db,
    `SELECT id, user_id, sidekick_id, lane, setting_changes, setting_undone_at, transcript, typed_text, undo_of, created_at
     FROM repair_reports
     WHERE user_id = ? AND sidekick_id = ? AND id != ? AND created_at >= ? AND sort_status = 'sorted'
       AND lane IS NOT NULL AND lane != 'not_a_request' AND cancelled_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    report.user_id,
    report.sidekick_id,
    report.id,
    since,
  );
  const row = await statement.first<LastRepairRow>();
  if (row === null) {
    return null;
  }
  const changes = storedChanges(row.setting_changes) ?? [];
  const minutesAgo = Math.max(0, Math.round((nowMs - Date.parse(row.created_at)) / 60000));
  const lane = row.undo_of === null ? String(row.lane) : "undo";
  const summary: LastRepair = { reportId: row.id, words: askedText(row), lane, changes: changes.map(changeLabel), minutesAgo, undone: row.setting_undone_at !== null };
  return { summary, row };
}

/* ---------- Which repair an undo takes back (founder, 2026-11-28, decision d) ---------- */

const RECENT_REPAIRS_LIMIT = 20;

// The person's placed repairs on this Sidekick in the last 10 minutes, newest first (as lastRepairFor)
export async function recentRepairsFor(db: D1Database, report: SortableReport, nowMs: number): Promise<LastRepairRow[]> {
  const since = new Date(nowMs - LAST_REPAIR_WINDOW_MS).toISOString();
  const statement = boundStatement(
    db,
    `SELECT id, user_id, sidekick_id, lane, setting_changes, setting_undone_at, transcript, typed_text, undo_of, created_at
     FROM repair_reports
     WHERE user_id = ? AND sidekick_id = ? AND id != ? AND created_at >= ? AND sort_status = 'sorted'
       AND lane IS NOT NULL AND lane != 'not_a_request' AND cancelled_at IS NULL
     ORDER BY created_at DESC LIMIT ?`,
    report.user_id,
    report.sidekick_id,
    report.id,
    since,
    RECENT_REPAIRS_LIMIT,
  );
  const result = await statement.all<LastRepairRow>();
  return result.results;
}

// The kind of setting a key is: the part after its last dot (title.colour -> colour)
export function settingKindOf(key: string): string {
  const suffix = (key.split(".").pop() ?? "").toLowerCase();
  if (suffix.includes("colour") || suffix.includes("color")) {
    return "colour";
  }
  if (suffix.includes("family")) {
    return "font";
  }
  return suffix;
}

const KIND_WORDS: Array<{ kind: string; pattern: RegExp }> = [
  { kind: "colour", pattern: /\b(colou?rs?|red|orange|yellow|green|blue|purple|pink|black|white|gr[ae]y|brown|teal|darker|lighter)\b/i },
  { kind: "size", pattern: /\b(size|sizes|bigger|smaller|larger|big|small)\b/i },
  { kind: "font", pattern: /\b(font|fonts|typeface)\b/i },
  { kind: "weight", pattern: /\b(bold|weight)\b/i },
  { kind: "show", pattern: /\b(hid(e|den|ing)|show(n|ing)?)\b/i },
  { kind: "format", pattern: /\b(format)\b/i },
];

// Words that never name a part
const NOT_PART_WORDS = new Set(["undo", "that", "this", "change", "changes", "changed", "last", "back", "please", "again", "just", "only", "what", "with", "from", "made", "make", "the", "thing", "edit", "take", "takes", "it's", "before", "instead"]);

function kindsNamed(words: string): Set<string> {
  const kinds = new Set<string>();
  for (const kindWords of KIND_WORDS) {
    if (kindWords.pattern.test(words)) {
      kinds.add(kindWords.kind);
    }
  }
  return kinds;
}

function partWordsOf(words: string): string[] {
  const tokens = words.toLowerCase().split(/[^a-z']+/);
  const parts: string[] = [];
  for (const token of tokens) {
    if (token.length >= 4 && !NOT_PART_WORDS.has(token) && kindsNamed(token).size === 0) {
      parts.push(token);
    }
  }
  return parts;
}

function isOpenSettingRow(row: LastRepairRow): boolean {
  return row.lane === "setting" && row.undo_of === null && row.setting_undone_at === null && (storedChanges(row.setting_changes) ?? []).length > 0;
}

function rowMatches(row: LastRepairRow, kinds: Set<string>, parts: string[]): boolean {
  const changes = storedChanges(row.setting_changes) ?? [];
  for (const change of changes) {
    const kindFits = kinds.size === 0 || kinds.has(settingKindOf(change.key));
    const label = `${change.label} ${change.key}`.toLowerCase();
    const partFits = parts.length === 0 || parts.some(function inLabel(part) { return label.includes(part); });
    if (kindFits && partFits) {
      return true;
    }
  }
  return false;
}

// Part words count only when some open setting repair's labels name them ("undo the title" -> title)
function partsInLabels(rows: LastRepairRow[], words: string): string[] {
  const named = partWordsOf(words);
  const found: string[] = [];
  for (const part of named) {
    const inSomeRow = rows.some(function namesPart(row) {
      const changes = storedChanges(row.setting_changes) ?? [];
      return changes.some(function labelHas(change) { return `${change.label} ${change.key}`.toLowerCase().includes(part); });
    });
    if (inSomeRow) {
      found.push(part);
    }
  }
  return found;
}

// row: the setting repair to take back, or null. nothingMore: no target, and an undo already went back
// over what there was (the line says "Nothing more to undo.").
export type UndoTarget = { row: LastRepairRow | null; nothingMore: boolean };

// Undo rows and repairs already undone are stepped over, so a second "undo" goes one further back and
// never re-applies (an undo row is not a setting repair to undo again). Words naming a kind or a
// part ("undo the colour change") take back the newest open setting repair that changed it; plain
// "undo" takes back the newest repair, which a code repair cannot be.
export function undoTargetFrom(rows: LastRepairRow[], words: string): UndoTarget {
  const steppedOver = rows.some(function wasUndoOrUndone(row) { return row.undo_of !== null || row.setting_undone_at !== null; });
  const open = rows.filter(function notUndoOrUndone(row) { return row.undo_of === null && row.setting_undone_at === null; });
  const openSettings = open.filter(isOpenSettingRow);
  const kinds = kindsNamed(words);
  const parts = partsInLabels(openSettings, words);
  if (kinds.size > 0 || parts.length > 0) {
    const named = openSettings.find(function fitsWords(row) { return rowMatches(row, kinds, parts); }) ?? null;
    return { row: named, nothingMore: named === null && steppedOver && openSettings.length === 0 };
  }
  const newest = open.length > 0 ? open[0] : null;
  if (newest !== null && isOpenSettingRow(newest)) {
    return { row: newest, nothingMore: false };
  }
  return { row: null, nothingMore: newest === null && steppedOver };
}

// The setting lane's words: the request, the card's answer, and the last repair it may build on
// ("even bigger", "the other one").
export function settingWordsFor(transcript: string, answer: string | null, lastRepair: LastRepair | null): string {
  const answered = answer === null ? transcript : `${transcript}\nAsked "What should it be?", they answered: "${answer}"`;
  if (lastRepair === null || lastRepair.changes.length === 0) {
    return answered;
  }
  return `${answered}\nTheir last repair here (${lastRepair.minutesAgo} min ago) said "${lastRepair.words}" and changed: ${lastRepair.changes.join(", ")}. Words like "even bigger" or "the other one" act on that.`;
}

// The undo row's own changes: the reverse of what it took back, so its Undo puts them back again.
function reversedChanges(changes: SettingChange[]): SettingChange[] {
  const reversed: SettingChange[] = [];
  for (const change of changes) {
    reversed.push({ key: change.key, label: change.label, value: change.previous as SettingChange["value"], previous: change.value });
  }
  return reversed;
}

/* ---------- Data-loss complaints (founder, 2026-11-26, decision j) ---------- */

// "my reminders are gone", "you deleted my stuff", "where did my lists go": the founder's Mac is told
// at once (repair_events alert 'data_loss'; the runner shows it, runner/lib/data-loss-alerts.mjs),
// and the request is handled as any other. Cheap words, no model: a false alarm costs one notification.
const DATA_LOSS_PATTERNS = [
  /\b(my|all|everything|every)\b[^.?!]{0,40}\b(gone|disappeared|vanished|missing|wiped|erased|deleted|lost)\b/i,
  /\b(you|it|midas|the app|that|repair|someone|something)\b[^.?!]{0,20}\b(deleted|erased|wiped|lost|removed)\b[^.?!]{0,20}\b(my|all|everything)\b/i,
  /\bwhere (did|are|is|have) (my|all)\b/i,
];

// A request to delete or hide something ("delete my groceries list") is the person's own wish, never a
// complaint about lost data (founder, 2026-11-28, decision e: delete means hide).
const DELETE_REQUEST = /^\s*(please\s+|can you\s+|could you\s+)?(delete|remove|hide|clear|erase|get rid of)\b/i;

export function isDataLossComplaint(words: string): boolean {
  if (DELETE_REQUEST.test(words)) {
    return false;
  }
  for (const pattern of DATA_LOSS_PATTERNS) {
    if (pattern.test(words)) {
      return true;
    }
  }
  return false;
}

function dataLossStatements(db: D1Database, reportId: string, at: string): D1PreparedStatement[] {
  const flag = boundStatement(db, "UPDATE repair_reports SET data_loss_at = ? WHERE id = ? AND data_loss_at IS NULL", at, reportId);
  const alert = boundStatement(
    db,
    `INSERT INTO repair_events (id, report_id, audience, kind, alert, created_at)
     SELECT ?, ?, 'founder', 'request_received', 'data_loss', ?
     WHERE NOT EXISTS (SELECT 1 FROM repair_events WHERE report_id = ? AND alert = 'data_loss')`,
    crypto.randomUUID(),
    reportId,
    at,
    reportId,
  );
  return [flag, alert];
}

/* ---------- What the setting lane is given (fix-sort-memory + fix-setting-speed, 2026-11-26) ---------- */

// The page's look from the report's own fields (POST /repairs passes them) or, for a report read
// back later (an answer), from the stored columns (migration 0018).
function hasField(value: unknown): boolean {
  return value !== null && value !== undefined;
}

export function lookFieldsOf(report: SortableReport, context: RepairContext): { circled: unknown; appearance: unknown; currentColours: unknown } {
  return {
    circled: hasField(report.circled) ? report.circled : context.circled,
    appearance: hasField(report.appearance) ? report.appearance : context.appearance,
    currentColours: hasField(report.current_colours) ? report.current_colours : context.currentColours,
  };
}

// The last setting repair here, for "even bigger": its words, how long ago and what it changed.
// Null when the last repair was not a setting change or was undone since.
export function lastSettingChange(last: LastRepairFound | null): SettingLastChange | null {
  if (last === null || last.row.lane !== "setting" || last.row.setting_undone_at !== null) {
    return null;
  }
  const changes = storedChanges(last.row.setting_changes);
  if (changes === null || changes.length === 0) {
    return null;
  }
  return { words: last.summary.words, minutesAgo: last.summary.minutesAgo, changes };
}

/* ---------- Sorting and placing ---------- */

// Sorts one report that is in sort_status 'sorting' and writes where it goes. Latency and cost add
// up over both sorts of an answered request. A runner lane also gets the founder's request event
// in the same batch, as before the sort existed.
export async function sortAndPlace(c: Context, report: SortableReport, strokesJson: string | null, answer: string | null, options: SortOptions = {}): Promise<SortReply> {
  const env = c.env as SortBindings;
  const clock = options.clock ?? startRepairClock();
  clock.mark("sortStart");
  // The words, the phone's page context and the last repair here are read at once
  const [{ words, prefetch }, context, last] = await Promise.all([sortInputsRead(env, report), repairContextOf(env.DB, report.id), lastRepairFor(env.DB, report, Date.now())]);
  clock.mark("sidekickRead");
  const lastSummary = last === null ? null : last.summary;
  const input: SortInput = {
    transcript: askedText(report),
    sidekickName: words.name,
    sidekickDescription: words.description,
    drawing: describeStrokes(strokesJson),
    answer,
    settingLabels: words.settingLabels,
    circled: context.circled,
    lastRepair: lastSummary,
  };
  // The setting call starts beside the sort's own, for a first sort (an answer changes the words)
  const settingWords = settingWordsFor(input.transcript, answer, lastSummary);
  const laneInput: SettingLaneInput = {
    reportId: report.id,
    userId: report.user_id,
    sidekickId: report.sidekick_id,
    sidekickName: words.name,
    words: settingWords,
    drawing: input.drawing,
    look: lookFromFields(lookFieldsOf(report, context)),
    lastChange: options.lastChange ?? lastSettingChange(last),
    prefetch,
  };
  const speculative = answer === null && words.settingLabels.length > 0 ? startSettingMapping(env, laneInput) : null;
  const result = await sortRequest(input, env.OPENROUTER_API_KEY, workerFetch);
  clock.mark("sortModelDone");
  const shownName = words.fromManifest ? words.name : null;
  let placement = placementFor(result, shownName, answer !== null);
  // The setting and undo lanes write settings:self, so they run only while the report is still
  // being sorted, before the row is written, so the row says what happened
  let settingOutcome: SettingOutcome | null = null;
  const writesSettings = placement.lane === "setting" || placement.lane === "undo";
  if (writesSettings && !(await isStillSorting(env.DB, report.id))) {
    // Placed while this sort ran (the lane route put a stuck sort in code): change nothing
    placement = placementAfterSetting({ applied: false, reason: "placed while sorting", latencyMs: 0, costUsd: 0 });
  }
  if (placement.lane === "undo") {
    const recent = await recentRepairsFor(env.DB, report, Date.now());
    const target = undoTargetFrom(recent, input.transcript);
    // Written only while this report is still being sorted: an X during the undo stops it
    const undone = target.row === null ? null : await undoSettingReport(env, target.row, { guard: { reportStillSorting: report.id } });
    if (undone !== null && undone.ok && target.row !== null) {
      placement = placementAfterUndo(target.row.id, undone.changes);
      settingOutcome = { applied: true, changes: reversedChanges(undone.changes), version: undone.version, latencyMs: 0, costUsd: 0 };
    } else {
      placement = placementAfterUndo(null, null, target.nothingMore);
    }
  }
  if (placement.lane === "setting") {
    clock.mark("settingStart");
    settingOutcome = await runSettingLane(env, speculative === null ? laneInput : { ...laneInput, speculative });
    clock.mark("settingDone");
    placement = placementAfterSetting(settingOutcome);
  }
  // A job for the runner waits for the report's files (they are written beside the sort)
  if (placement.status === "queued" && options.assetsStored !== undefined) {
    await options.assetsStored;
    clock.mark("assetsWaited");
  }
  const placedAt = new Date().toISOString();
  const askedAt = placement.sortStatus === "asking" ? placedAt : null;
  const questionJson = placement.question === null ? null : JSON.stringify(placement.question);

  const updateRow = boundStatement(
    env.DB,
    `UPDATE repair_reports SET status = ?, sort_status = ?, lane = ?, sort_confidence = ?, sort_model = ?,
       sort_latency_ms = COALESCE(sort_latency_ms, 0) + ?, sort_cost_usd = COALESCE(sort_cost_usd, 0) + ?, sort_error = ?,
       sort_question = ?, sort_asked_at = ?, sort_message = ?, final_status = ?, undo_of = ?, updated_at = ?
     WHERE id = ? AND sort_status = 'sorting'`,
    placement.status,
    placement.sortStatus,
    storedLane(placement.lane),
    result.confidence,
    result.model,
    result.latencyMs,
    result.costUsd,
    result.error,
    questionJson,
    askedAt,
    placement.message,
    finalStatusFor(placement),
    placement.undoOf ?? null,
    placedAt,
    report.id,
  );
  const statements = [updateRow];
  if (settingOutcome !== null) {
    statements.push(settingColumnsStatement(env.DB, report.id, settingOutcome));
  }
  if (placement.status === "queued") {
    statements.push(founderEventStatement(env.DB, report.id, placedAt));
  }
  const dataLoss = answer === null && isDataLossComplaint(input.transcript);
  if (dataLoss) {
    statements.push(...dataLossStatements(env.DB, report.id, placedAt));
  }
  const batchResults = await env.DB.batch(statements);
  clock.mark("rowUpdated");
  const rowPlaced = (batchResults[0]?.meta?.changes ?? 1) > 0;
  const wroteSettings = placement.lane === "setting" || placement.lane === "undo";
  if (!rowPlaced && wroteSettings && settingOutcome !== null && settingOutcome.applied) {
    // X landed between the write and this update: take the change (or the undo) back
    const restored = await takeBackSettingWrite(env, { reportId: report.id, userId: report.user_id, sidekickId: report.sidekick_id }, settingOutcome.changes);
    const undoneId = placement.undoOf ?? null;
    if (undoneId !== null) {
      // The repair it undid stands again, so a later "undo that" can find it
      await boundStatement(env.DB, "UPDATE repair_reports SET setting_undone_at = NULL WHERE id = ?", undoneId).run();
    }
    console.log(JSON.stringify({ event: "repair-setting-taken-back", reportId: report.id, restored, undoOf: undoneId ?? undefined }));
  }
  const timings = clock.offsets();

  console.log(
    JSON.stringify({
      event: "repair-sort",
      reportId: report.id,
      lane: placement.lane,
      modelLane: result.lane,
      confidence: result.confidence,
      model: result.model,
      latencyMs: result.latencyMs,
      costUsd: result.costUsd,
      error: result.error,
      answered: answer !== null,
      lastRepair: lastSummary === null ? undefined : lastSummary.reportId,
      dataLoss: dataLoss ? true : undefined,
      setting: settingOutcome === null ? undefined : settingLogFields(settingOutcome),
      timings,
    }),
  );
  if (placement.lane !== "setting" && speculative !== null) {
    // Logged when it ends; nothing waits for it
    logHeadStartCost(report.id, speculative);
  }
  if (placement.lane === "shell_cant") {
    await runAfterResponse(c, alertFounderShellCant(env, report, words.name));
  }
  return replyFor(placement, askedAt);
}

// What the setting call started beside the sort cost when the sort did not need it
function logHeadStartCost(reportId: string, speculative: Promise<SpeculativeMapping>): void {
  function logCost(started: SpeculativeMapping) {
    const costUsd = started.mapping === null ? 0 : started.mapping.costUsd;
    console.log(JSON.stringify({ event: "repair-setting-head-start-unused", reportId, costUsd }));
  }
  function ignoreFailure() {
    return null;
  }
  const logged = speculative.then(logCost);
  logged.catch(ignoreFailure);
}

/* ---------- Sorting after the reply (founder, 2026-11-22) ---------- */

// Send closes repair mode at once: the Worker answers the upload first and sorts after the reply
// (waitUntil). The phone follows the lane with GET /repairs/lanes/:clientReportId.

// A sort still running this long after the report was stored did not finish (the Worker was cut
// off): the lane route puts it in code, up a lane, never down.
export const STUCK_SORT_MS = 60 * 1000;
const STUCK_SORT_ERROR = "sort did not finish";

// Puts a report still in sort_status 'sorting' in the code lane, with the founder's request
// event, as a sort that failed would have. Nothing happens when another sort placed it first.
async function placeInCode(db: D1Database, reportId: string, reason: string): Promise<boolean> {
  const placedAt = new Date().toISOString();
  const placeRow = boundStatement(
    db,
    "UPDATE repair_reports SET status = 'queued', sort_status = 'sorted', lane = 'code', sort_error = ?, updated_at = ? WHERE id = ? AND sort_status = 'sorting' RETURNING id",
    reason.slice(0, 300),
    placedAt,
    reportId,
  );
  const placed = await placeRow.all();
  if (placed.results.length === 0) {
    return false;
  }
  await founderEventStatement(db, reportId, placedAt).run();
  return true;
}

// sortAndPlace for a new report, never throwing: an error goes up to code, so the report is never
// left sorting.
export async function sortSafely(c: Context, report: SortableReport, strokesJson: string | null, options: SortOptions = {}): Promise<SortReply> {
  try {
    return await sortAndPlace(c, report, strokesJson, null, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`repair sort for ${report.id} failed: ${message}`);
    const env = c.env as SortBindings;
    try {
      await placeInCode(env.DB, report.id, `sort failed: ${message}`);
    } catch (placeError) {
      const placeMessage = placeError instanceof Error ? placeError.message : String(placeError);
      console.error(`repair sort for ${report.id} not placed in code: ${placeMessage}`);
    }
    return { lane: FALLBACK_LANE };
  }
}

type LaneRow = StoredSortFields & {
  id: string;
  user_id: string;
  status: string;
  updated_at: string;
  attempts: number;
  // Migration 0020; absent on a database without it (the lane then says reading)
  stage?: string | null;
  stage_attempt?: number | null;
};

const CLIENT_REPORT_ID_PATTERN = /^[A-Za-z0-9-]{1,80}$/;

export function isStuckSort(row: { sort_status: string | null; updated_at: string }, nowMs: number): boolean {
  if (row.sort_status !== "sorting") {
    return false;
  }
  const updatedMs = Date.parse(row.updated_at);
  return Number.isFinite(updatedMs) && nowMs - updatedMs >= STUCK_SORT_MS;
}

async function readLaneRow(db: D1Database, userId: string, clientReportId: string): Promise<LaneRow | null> {
  const statement = boundStatement(db, "SELECT * FROM repair_reports WHERE user_id = ? AND client_report_id = ?", userId, clientReportId);
  return statement.first<LaneRow>();
}

// GET /repairs/lanes/:clientReportId -> where the phone's report went, found by the phone's own id:
//   { id, status, sortStatus, lane, question?, message?, setting?, stage }
// sortStatus 'sorting': not yet (lane null); 'asking': the card waits (question); 'dropped': the
// card was not answered in 2 minutes; 'sorted': the lane is final. stage: what the job is doing
// (reading, editing, checking, finishing; null when it is not running or done; repair-stage.ts). 404 when the caller has no such
// report (not uploaded yet, or someone else's).
export async function handleGetLane(c: Context) {
  const sortContext = c as unknown as SortContext;
  const db = sortContext.env.DB;
  const userId = c.get("userId") as string;
  const clientReportId = c.req.param("clientReportId") ?? "";
  if (!CLIENT_REPORT_ID_PATTERN.test(clientReportId)) {
    return c.json({ error: "bad report id" }, 400);
  }
  const nowMs = Date.now();
  await dropStaleQuestions(db, nowMs);
  let row = await readLaneRow(db, userId, clientReportId);
  if (row === null) {
    return c.json({ error: "no such report" }, 404);
  }
  if (isStuckSort(row, nowMs)) {
    await placeInCode(db, row.id, STUCK_SORT_ERROR);
    row = await readLaneRow(db, userId, clientReportId);
    if (row === null) {
      return c.json({ error: "no such report" }, 404);
    }
  }
  // stage is always present (null when there is none): that is how the phone tells this Worker
  // from one before the repair tag followed the real stage (founder, 2026-11-29)
  const stage = stageForLane(row);
  return c.json({ id: row.id, status: row.status, sortStatus: row.sort_status, ...replyFromStored(row), stage });
}

/* ---------- Dropping unanswered cards ---------- */

function answerCutoffIso(nowMs: number): string {
  return new Date(nowMs - ANSWER_WINDOW_MS).toISOString();
}

// Every card unanswered for 2 minutes becomes dropped, and each is logged. Run when the runner
// polls for a job and when an answer arrives, so no timer is needed.
export async function dropStaleQuestions(db: D1Database, nowMs: number): Promise<string[]> {
  const dropStatement = boundStatement(
    db,
    "UPDATE repair_reports SET sort_status = 'dropped', updated_at = ? WHERE sort_status = 'asking' AND sort_asked_at < ? RETURNING id, user_id, sidekick_id",
    new Date(nowMs).toISOString(),
    answerCutoffIso(nowMs),
  );
  const dropped = await dropStatement.all<{ id: string; user_id: string; sidekick_id: string }>();
  const droppedIds: string[] = [];
  for (const row of dropped.results) {
    console.log(JSON.stringify({ event: "repair-question-dropped", reportId: row.id, userId: row.user_id, sidekickId: row.sidekick_id }));
    droppedIds.push(row.id);
  }
  return droppedIds;
}

/* ---------- POST /repairs/:id/answer ---------- */

type AnswerBody = { kind: "option"; optionId: string } | { kind: "text"; text: string };

function readAnswerBody(body: unknown): AnswerBody | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const fields = body as { optionId?: unknown; text?: unknown };
  if (typeof fields.optionId === "string" && fields.optionId.length > 0) {
    return { kind: "option", optionId: fields.optionId };
  }
  if (typeof fields.text === "string") {
    const trimmed = fields.text.trim();
    if (trimmed.length > 0 && trimmed.length <= MAX_ANSWER_LENGTH) {
      return { kind: "text", text: trimmed };
    }
  }
  return null;
}

// The words the answer adds to the request: the tapped option's label, or what they said.
function answerWords(answer: AnswerBody, questionJson: string | null): string | null {
  if (answer.kind === "text") {
    return answer.text;
  }
  if (questionJson === null) {
    return null;
  }
  const question = JSON.parse(questionJson) as Question;
  for (const option of question.options) {
    if (option.id === answer.optionId) {
      return option.label;
    }
  }
  return null;
}

const REPORT_ID_PATTERN = /^[0-9a-f-]{36}$/;

async function readSortRow(db: D1Database, reportId: string): Promise<SortRow | null> {
  const statement = boundStatement(db, "SELECT * FROM repair_reports WHERE id = ?", reportId);
  return statement.first<SortRow>();
}

// The answer joins the same request, which is sorted again. Only the reporter may answer; a card
// already answered is 409, one dropped is 410.
export async function handleAnswer(c: Context) {
  const sortContext = c as unknown as SortContext;
  const db = sortContext.env.DB;
  const reportId = c.req.param("id") ?? "";
  if (!REPORT_ID_PATTERN.test(reportId)) {
    return c.json({ error: "bad report id" }, 400);
  }
  let rawBody: unknown = null;
  try {
    rawBody = await c.req.json();
  } catch {
    rawBody = null;
  }
  const answer = readAnswerBody(rawBody);
  if (answer === null) {
    return c.json({ error: "optionId or text expected" }, 400);
  }
  const nowMs = Date.now();
  await dropStaleQuestions(db, nowMs);
  const row = await readSortRow(db, reportId);
  if (row === null || row.user_id !== c.get("userId")) {
    return c.json({ error: "no such report" }, 404);
  }
  // Cancelled (X on the tag): the card is gone for good
  if (row.sort_status === "dropped" && row.cancelled_at !== null && row.cancelled_at !== undefined) {
    return c.json({ error: "question dropped" }, 410);
  }
  if (row.sort_status !== "asking" && row.sort_status !== "dropped") {
    return c.json({ error: "no question waiting" }, 409);
  }
  const words = answerWords(answer, row.sort_question);
  if (words === null) {
    return c.json({ error: "no such option" }, 400);
  }
  // An answer after the card expired is not lost (founder, 2026-11-26, decision j): it becomes a code
  // request with the answer, as an answer to the agent's question does.
  if (row.sort_status === "dropped") {
    return answerLate(c, db, reportId, words, nowMs);
  }
  if (isAgentQuestion(row.sort_question)) {
    return answerAgentQuestion(c, db, reportId, words, nowMs);
  }
  // One statement takes the card, so two answers never sort the same request twice.
  const takeCard = boundStatement(
    db,
    "UPDATE repair_reports SET sort_status = 'sorting', sort_answer = ?, updated_at = ? WHERE id = ? AND sort_status = 'asking' AND sort_asked_at >= ? RETURNING id",
    words,
    new Date(nowMs).toISOString(),
    reportId,
    answerCutoffIso(nowMs),
  );
  const taken = await takeCard.all();
  if (taken.results.length === 0) {
    return c.json({ error: "no question waiting" }, 409);
  }
  const strokesJson = await strokesText(sortContext.env.BUNDLES, row.strokes_key);
  const reply = await sortAndPlace(c, row, strokesJson, words);
  return c.json(reply);
}

// The late answer: the dropped card's report goes to the code lane with the answer, queued with the
// founder's request event. One statement takes it, so two late answers never queue it twice.
async function answerLate(c: Context, db: D1Database, reportId: string, words: string, nowMs: number) {
  const at = new Date(nowMs).toISOString();
  const requeue = boundStatement(
    db,
    `UPDATE repair_reports SET status = 'queued', sort_status = 'sorted', lane = 'code', sort_answer = ?, final_status = NULL, updated_at = ?
     WHERE id = ? AND sort_status = 'dropped' AND status = 'received' AND cancelled_at IS NULL RETURNING id`,
    words,
    at,
    reportId,
  );
  const taken = await requeue.all();
  if (taken.results.length === 0) {
    return c.json({ error: "question dropped" }, 410);
  }
  await founderEventStatement(db, reportId, at).run();
  console.log(JSON.stringify({ event: "repair-late-answer", reportId, answer: words }));
  return c.json({ lane: FALLBACK_LANE });
}

/* ---------- The repair agent's question (founder, 2026-11-23) ---------- */

// Unclear code requests become a question, never a refusal (docs/PRODUCT.md, 2026-11-23; job
// 08b4244b: Reminders "That I can move around everywhere" went to code at 0.26 and came back
// unsupported because the agent could not tell what to move). When the repair agent cannot tell
// what to build, the runner posts its question and 2-3 concrete options here; the report becomes
// the question card the sort's ask_back shows (lane ask_back, sort_status asking, status received:
// no runner claims it), so the phone's lane follow finds it. The answer goes straight back to the
// code lane with sort_answer set: the pick is a picked answer, never unclear and never sorted again.
//
//   POST /repairs/:id/ask (runner) { question, options: [{ label, kind? }], summary? }
//     -> 200 { lane: "ask_back", question }
//     -> 400 no question, or fewer than 2 concrete options (isConcreteLabel, the sort's own rule)
//     -> 409 { cancelled: true } after X; 409 when the job is not running or already carries an
//        answer (a picked choice is never asked again)

export const AGENT_ASKER = "agent";
export const MAX_AGENT_QUESTION_CHARACTERS = 80;

type AgentAskRow = { id: string; user_id: string; sidekick_id: string; status: string; sort_answer: string | null; cancelled_at: string | null };

// True when the stored card is the repair agent's.
export function isAgentQuestion(questionJson: string | null): boolean {
  if (questionJson === null) {
    return false;
  }
  try {
    const question = JSON.parse(questionJson) as { askedBy?: unknown };
    return question.askedBy === AGENT_ASKER;
  } catch {
    return false;
  }
}

// The card from the runner's body: its question in at most 80 characters and its concrete options
// (2 or 3, no repeats; an unknown kind gets other_layout's picture). Null when there is no card.
export function agentQuestionFrom(body: unknown): Question | null {
  const fields = (body ?? {}) as { question?: unknown; options?: unknown };
  if (typeof fields.question !== "string") {
    return null;
  }
  const text = fields.question.replace(/\s+/g, " ").trim();
  if (text.length === 0) {
    return null;
  }
  const rawOptions = Array.isArray(fields.options) ? fields.options : [];
  const options: CardOption[] = [];
  for (const rawOption of rawOptions) {
    const option = rawOption as { label?: unknown; kind?: unknown } | string | null;
    const label = typeof option === "string" ? option : option?.label;
    if (typeof label !== "string" || !isConcreteLabel(label) || labelTaken(options, label.trim()) || options.length >= MAX_OPTIONS) {
      continue;
    }
    options.push({ id: `option-${options.length + 1}`, label: label.trim(), icon: NO_ICON });
  }
  if (options.length < 2) {
    return null;
  }
  return { text: Array.from(text).slice(0, MAX_AGENT_QUESTION_CHARACTERS).join(""), options, askedBy: AGENT_ASKER };
}

export async function handleAgentAsk(c: Context) {
  const sortContext = c as unknown as SortContext;
  const db = sortContext.env.DB;
  const reportId = c.req.param("id") ?? "";
  if (!REPORT_ID_PATTERN.test(reportId)) {
    return c.json({ error: "bad report id" }, 400);
  }
  let rawBody: unknown = null;
  try {
    rawBody = await c.req.json();
  } catch {
    rawBody = null;
  }
  const question = agentQuestionFrom(rawBody);
  if (question === null) {
    return c.json({ error: "a question and 2 or 3 concrete options expected" }, 400);
  }
  const readRow = boundStatement(db, "SELECT id, user_id, sidekick_id, status, sort_answer, cancelled_at FROM repair_reports WHERE id = ?", reportId);
  const row = await readRow.first<AgentAskRow>();
  if (row === null) {
    return c.json({ error: "no such report" }, 404);
  }
  if (row.cancelled_at !== null && row.cancelled_at !== undefined) {
    return c.json({ error: "cancelled", cancelled: true }, 409);
  }
  if (row.sort_answer !== null) {
    return c.json({ error: "already answered: a picked choice is never asked again" }, 409);
  }
  const askedAt = new Date().toISOString();
  // One statement, only while the job runs and has no answer: the lease goes, no runner claims it
  // until it is answered, and attempts start again for the answered job.
  const askStatement = boundStatement(
    db,
    `UPDATE repair_reports SET status = 'received', lane = 'ask_back', sort_status = 'asking', sort_question = ?, sort_asked_at = ?,
       runner_id = NULL, lease_until = NULL, attempts = 0, updated_at = ?
     WHERE id = ? AND status = 'running' AND cancelled_at IS NULL AND sort_answer IS NULL RETURNING id`,
    JSON.stringify(question),
    askedAt,
    askedAt,
    reportId,
  );
  const asked = await askStatement.all();
  if (asked.results.length === 0) {
    return c.json({ error: `cannot ask from ${row.status}` }, 409);
  }
  const summary = typeof (rawBody as { summary?: unknown } | null)?.summary === "string" ? String((rawBody as { summary: string }).summary).slice(0, 300) : null;
  console.log(JSON.stringify({ event: "repair-agent-asked", reportId, userId: row.user_id, sidekickId: row.sidekick_id, question: question.text, options: question.options.map(optionLabel), summary }));
  return c.json({ lane: "ask_back", question });
}

function optionLabel(option: CardOption): string {
  return option.label;
}

// The answer to the agent's question: straight back to the code lane with the answer, queued for
// the runner. Two answers never queue it twice (one statement takes the card).
async function answerAgentQuestion(c: Context, db: D1Database, reportId: string, words: string, nowMs: number) {
  const requeue = boundStatement(
    db,
    `UPDATE repair_reports SET status = 'queued', sort_status = 'sorted', lane = 'code', sort_answer = ?, updated_at = ?
     WHERE id = ? AND sort_status = 'asking' AND sort_asked_at >= ? AND cancelled_at IS NULL RETURNING id`,
    words,
    new Date(nowMs).toISOString(),
    reportId,
    answerCutoffIso(nowMs),
  );
  const taken = await requeue.all();
  if (taken.results.length === 0) {
    return c.json({ error: "no question waiting" }, 409);
  }
  console.log(JSON.stringify({ event: "repair-agent-answered", reportId, answer: words }));
  return c.json({ lane: FALLBACK_LANE });
}

// The stored card's question words, for the claimed job (the agent reads "Asked "<question>"").
export function questionTextOf(questionJson: string | null): string | null {
  if (questionJson === null) {
    return null;
  }
  try {
    const question = JSON.parse(questionJson) as { text?: unknown };
    return typeof question.text === "string" ? question.text : null;
  } catch {
    return null;
  }
}

/* ---------- The founder's data-loss alerts (founder, 2026-11-26, decision j) ---------- */

type AlertRow = { id: string; report_id: string; alert: string; created_at: string; sidekick_id: string; user_id: string; transcript: string; typed_text: string | null };

// GET /repairs/alerts (runner) -> { alerts: [{ id, reportId, alert, sidekickId, userId, words, createdAt }] }:
// the data-loss alerts the Mac has not shown yet, oldest first. The runner shows each as a Mac
// notification and posts /repairs/events/:id/delivered, as for any founder event.
export async function handleListAlerts(c: Context) {
  const sortContext = c as unknown as SortContext;
  const statement = boundStatement(
    sortContext.env.DB,
    `SELECT e.id, e.report_id, e.alert, e.created_at, r.sidekick_id, r.user_id, r.transcript, r.typed_text
     FROM repair_events e JOIN repair_reports r ON r.id = e.report_id
     WHERE e.audience = 'founder' AND e.alert IS NOT NULL AND e.delivered_at IS NULL
     ORDER BY e.created_at`,
  );
  const result = await statement.all<AlertRow>();
  const alerts = [];
  for (const row of result.results) {
    alerts.push({ id: row.id, reportId: row.report_id, alert: row.alert, sidekickId: row.sidekick_id, userId: row.user_id, words: askedText(row), createdAt: row.created_at });
  }
  return c.json({ alerts });
}
