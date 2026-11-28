import type { Context } from "hono";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import type { SettingValue, SettingsCatalogue } from "../../shell/sdk/midas-settings.js";
import { NO_LOOK } from "./repair-setting-look";
import type { PageLook } from "./repair-setting-look";
import { mapSetting } from "./repair-setting-model";
import type { FetchLike, SettingChange, SettingLastChange, SettingMapping, SizeLimit } from "./repair-setting-model";
import { makeRecordChecker } from "./record-types";
import { cleanOp } from "./sync";

// The setting lane (repair lanes W5, founder 2026-11-13): a request the sort put in lane `setting`
// is done in the Worker, without a runner job and without a publish. Haiku maps the words to
// { key, value } changes from the Sidekick's own catalogue (repair-setting-model.ts); the changes
// are written to the person's settings:self record as one op, the way a phone's write is stored,
// and the phone hears the result at once. The page redraws by itself (shell/sdk/midas-settings.js
// watches settings:self). Undo puts the old values back.
//
// The catalogue and the record types come from the version the person runs now (their own copy,
// else the base): a copy without a catalogue, or one whose types refuse the record, goes up to code.
//
//   POST /repairs (lane setting)  ->  { id, status, lane: "setting", message: "Changed", setting: { changes } }
//   POST /repairs/:id/undo        ->  { lane: "setting", message: "Undone", setting: { changes } }
//     409 when there is nothing to undo (not a setting, or already undone), 404 not the reporter's

export const CHANGED_TEXT = "Changed";
export const UNDONE_TEXT = "Undone";
const SETTINGS_KEY = MidasSettings.RECORD_KEY;
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const REPORT_ID_PATTERN = /^[0-9a-f-]{36}$/;

type SettingBindings = { DB: D1Database; BUNDLES: R2Bucket; OPENROUTER_API_KEY?: string };

export type SettingReplyChange = { key: string; label: string; value: SettingValue | null };
export type SettingReply = { changes: SettingReplyChange[] };

export type SettingOutcome =
  | { applied: true; changes: SettingChange[]; version: string; latencyMs: number; costUsd: number }
  | { applied: false; reason: string; latencyMs: number; costUsd: number; limit?: SizeLimit };

type CopyManifest = { version: string; manifest: Record<string, unknown> };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundStatement(db: D1Database, sql: string, ...params: unknown[]): D1PreparedStatement {
  const prepared = db.prepare(sql);
  return prepared.bind(...params);
}

function workerFetch(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, init);
}

/* ---------- What the person runs now ---------- */

// The manifest of the version the person gets: their own pointer, else the base. Null when neither.
export async function currentCopyManifest(bucket: R2Bucket, sidekickId: string, userId: string): Promise<CopyManifest | null> {
  if (!USER_ID_PATTERN.test(userId)) {
    return null;
  }
  const prefixes = [`sidekicks/${sidekickId}/users/${userId}`, `sidekicks/${sidekickId}`];
  for (const prefix of prefixes) {
    const pointerObject = await bucket.get(`${prefix}/current.json`);
    if (pointerObject === null) {
      continue;
    }
    const pointer = (await pointerObject.json()) as { version?: unknown };
    if (typeof pointer.version !== "string") {
      return null;
    }
    const manifestObject = await bucket.get(`${prefix}/${pointer.version}/manifest.json`);
    if (manifestObject === null) {
      return null;
    }
    const manifest = (await manifestObject.json()) as unknown;
    return isPlainObject(manifest) ? { version: pointer.version, manifest } : null;
  }
  return null;
}

// The person's settings:self as stored now (the newest op) and that op's seq; seq null when there
// is no op yet. A write is made against this seq (compare and set): two setting repairs close
// together never overwrite each other (founder, 2026-11-26, decision j).
export type SettingsState = { record: Record<string, unknown> | null; seq: number | null };

export async function currentSettingsState(db: D1Database, userId: string, sidekickId: string): Promise<SettingsState> {
  const statement = boundStatement(
    db,
    "SELECT seq, value, deleted FROM ops WHERE user_id = ? AND sidekick_id = ? AND key = ? ORDER BY seq DESC LIMIT 1",
    userId,
    sidekickId,
    SETTINGS_KEY,
  );
  const row = await statement.first<{ seq: number; value: string | null; deleted: number }>();
  if (row === null) {
    return { record: null, seq: null };
  }
  if (row.deleted === 1 || row.value === null) {
    return { record: null, seq: row.seq };
  }
  const value = JSON.parse(row.value) as unknown;
  return { record: isPlainObject(value) ? value : null, seq: row.seq };
}

export async function currentSettingsRecord(db: D1Database, userId: string, sidekickId: string): Promise<Record<string, unknown> | null> {
  const state = await currentSettingsState(db, userId, sidekickId);
  return state.record;
}

/* ---------- Writing ---------- */

type PreparedWrite = { statement: D1PreparedStatement; opId: string } | { problem: string };

// The record checker reads the copy's manifest from R2; the lane already holds it, so the checker
// is given a bucket that answers that one manifest from memory (one R2 read fewer per write).
function bucketWithManifest(bucket: R2Bucket, userId: string, sidekickId: string, copy: CopyManifest): unknown {
  const userKey = `sidekicks/${sidekickId}/users/${userId}/${copy.version}/manifest.json`;
  const baseKey = `sidekicks/${sidekickId}/${copy.version}/manifest.json`;
  async function getFromMemoryFirst(key: string) {
    if (key === userKey || key === baseKey) {
      const manifest = copy.manifest;
      return {
        json: async function manifestJson() {
          return manifest;
        },
      };
    }
    return bucket.get(key);
  }
  return { get: getFromMemoryFirst };
}

// Who must still agree when the op lands: the lane writes only while its report is still being
// sorted (X during a setting repair stops it, founder 2026-11-26), an undo always.
export type WriteGuard = { reportStillSorting: string } | null;

// settings:self with the changes, stamped and checked against the version's types as /sync/push
// checks a phone's write. opId is fixed per report and step, so a retry never writes twice. The
// op lands only when settings:self is still the one read (its newest seq, compare and set) and the
// guard holds; otherwise the statement inserts nothing.
async function preparedSettingsWrite(
  env: SettingBindings,
  userId: string,
  sidekickId: string,
  copy: CopyManifest,
  state: SettingsState,
  changes: Record<string, SettingValue | null>,
  opId: string,
  at: string,
  guard: WriteGuard = null,
): Promise<PreparedWrite> {
  const catalogue = copy.manifest.settings;
  const nextValue = MidasSettings.recordWith(catalogue, state.record, changes);
  const stamped = MidasRecordSchema.stampType(copy.manifest.types, SETTINGS_KEY, nextValue);
  const recordChecker = makeRecordChecker(bucketWithManifest(env.BUNDLES, userId, sidekickId, copy), userId);
  const problem = await recordChecker.recordProblem(sidekickId, copy.version, SETTINGS_KEY, stamped);
  if (problem !== null) {
    return { problem: `record refused: ${problem}` };
  }
  const cleaned = cleanOp({ opId, sidekickId, key: SETTINGS_KEY, value: stamped, deleted: false, clientTime: at, sidekickVersion: copy.version });
  if ("error" in cleaned) {
    return { problem: `op refused: ${cleaned.error}` };
  }
  const guardSql = guard === null ? "" : " AND EXISTS (SELECT 1 FROM repair_reports WHERE id = ? AND sort_status = 'sorting')";
  const guardParams = guard === null ? [] : [guard.reportStillSorting];
  const statement = boundStatement(
    env.DB,
    `INSERT INTO ops (op_id, user_id, sidekick_id, key, value, deleted, client_time, received_at)
     SELECT ?, ?, ?, ?, ?, 0, ?, ?
     WHERE (SELECT seq FROM ops WHERE user_id = ? AND sidekick_id = ? AND key = ? ORDER BY seq DESC LIMIT 1) IS ?${guardSql}
     ON CONFLICT(op_id) DO NOTHING`,
    opId,
    userId,
    sidekickId,
    SETTINGS_KEY,
    cleaned.value,
    at,
    at,
    userId,
    sidekickId,
    SETTINGS_KEY,
    state.seq,
    ...guardParams,
  );
  return { statement, opId };
}

async function opStored(db: D1Database, opId: string): Promise<boolean> {
  const statement = boundStatement(db, "SELECT 1 AS stored FROM ops WHERE op_id = ?", opId);
  const row = await statement.first();
  return row !== null;
}

async function stillSorting(db: D1Database, reportId: string): Promise<boolean> {
  const statement = boundStatement(db, "SELECT sort_status FROM repair_reports WHERE id = ?", reportId);
  const row = await statement.first<{ sort_status: string | null }>();
  return row !== null && row.sort_status === "sorting";
}

// The changes over settings:self as it is now: previous is what is stored now (null: never set)
function changesOver(changes: SettingChange[], record: Record<string, unknown> | null): SettingChange[] {
  const rebased: SettingChange[] = [];
  for (const change of changes) {
    const stored = record !== null && Object.hasOwn(record, change.key) ? (record[change.key] as SettingValue) : null;
    rebased.push({ ...change, previous: stored });
  }
  return rebased;
}

function valuesOf(changes: SettingChange[], useOld: boolean): Record<string, SettingValue | null> {
  const values: Record<string, SettingValue | null> = {};
  for (const change of changes) {
    values[change.key] = useOld ? change.previous : change.value;
  }
  return values;
}

// A write that lost the compare and set (another write landed since the read) is tried again on
// the newer record, this many times in all
export const WRITE_ATTEMPTS = 3;

/* ---------- The lane ---------- */

export type SettingLaneInput = {
  reportId: string;
  userId: string;
  sidekickId: string;
  sidekickName: string;
  words: string;
  drawing: string;
  // The phone's mode, real colours and circled parts (repair-setting-look.ts); NO_LOOK when not sent
  look?: PageLook;
  // The last setting repair on this Sidekick, from fix-sort-memory's sort ("even bigger")
  lastChange?: SettingLastChange | null;
  // Read while the sort's model call runs (prefetchSettingInputs), so the lane starts at once
  prefetch?: Promise<SettingPrefetch>;
  // The mapping, started beside the sort's model call (startSettingMapping); used when the sort
  // says setting, else its cost is the price of the head start
  speculative?: Promise<SpeculativeMapping>;
};

// mapping null: no copy or no catalogue, nothing was asked
export type SpeculativeMapping = { inputs: SettingPrefetch; mapping: SettingMapping | null };

export type SettingPrefetch = { copy: CopyManifest | null; state: SettingsState };

// The copy's manifest and settings:self, read together; started before the sort's model call
export async function prefetchSettingInputs(env: SettingBindings, userId: string, sidekickId: string): Promise<SettingPrefetch> {
  const copyRead = currentCopyManifest(env.BUNDLES, sidekickId, userId);
  const stateRead = currentSettingsState(env.DB, userId, sidekickId);
  const [copy, state] = await Promise.all([copyRead, stateRead]);
  return { copy, state };
}

function settingRequestFor(input: SettingLaneInput, copy: CopyManifest, state: SettingsState) {
  return {
    words: input.words,
    sidekickName: input.sidekickName,
    drawing: input.drawing,
    catalogue: copy.manifest.settings as SettingsCatalogue,
    record: state.record,
    look: input.look ?? NO_LOOK,
    lastChange: input.lastChange ?? null,
  };
}

// The setting call, started at once beside the sort's own (founder, 2026-11-26, decision h: the
// setting call used to wait for the sort's 3 to 5 s). Never throws.
export async function startSettingMapping(env: SettingBindings, input: SettingLaneInput, fetchImpl: FetchLike = workerFetch): Promise<SpeculativeMapping> {
  const inputs = await settingInputsFor(env, input);
  const copy = inputs.copy;
  if (copy === null || MidasSettings.catalogueProblems(copy.manifest.settings).length > 0) {
    return { inputs, mapping: null };
  }
  const mapping = await mapSetting(settingRequestFor(input, copy, inputs.state), env.OPENROUTER_API_KEY, fetchImpl);
  return { inputs, mapping };
}

async function speculativeFor(input: SettingLaneInput): Promise<SpeculativeMapping | null> {
  if (input.speculative === undefined) {
    return null;
  }
  try {
    return await input.speculative;
  } catch {
    return null;
  }
}

async function settingInputsFor(env: SettingBindings, input: SettingLaneInput): Promise<SettingPrefetch> {
  if (input.prefetch !== undefined) {
    try {
      return await input.prefetch;
    } catch {
      // Read again below
    }
  }
  return prefetchSettingInputs(env, input.userId, input.sidekickId);
}

// Maps and writes the request; { applied: false, reason } sends it up to code. The op is written
// here, before the report row says so, so a phone that hears "Changed" always finds the change.
//
// The write: only while the report is still being sorted (an X on the tag drops the sort, and then
// nothing is written), and only over the settings:self it read; when another write landed in
// between (two setting repairs close together), the same changes go over the newer record.
export async function runSettingLane(env: SettingBindings, input: SettingLaneInput, fetchImpl: FetchLike = workerFetch): Promise<SettingOutcome> {
  const speculative = await speculativeFor(input);
  const { copy, state } = speculative === null ? await settingInputsFor(env, input) : speculative.inputs;
  if (copy === null) {
    return { applied: false, reason: "no deployed version", latencyMs: 0, costUsd: 0 };
  }
  const catalogue = copy.manifest.settings;
  if (MidasSettings.catalogueProblems(catalogue).length > 0) {
    return { applied: false, reason: "no settings catalogue in this copy", latencyMs: 0, costUsd: 0 };
  }
  const startedMapping = speculative === null ? null : speculative.mapping;
  const mapping = startedMapping ?? (await mapSetting(settingRequestFor(input, copy, state), env.OPENROUTER_API_KEY, fetchImpl));
  if (!mapping.ok) {
    const failed: SettingOutcome = { applied: false, reason: mapping.reason, latencyMs: mapping.latencyMs, costUsd: mapping.costUsd };
    if (mapping.limit !== undefined) {
      failed.limit = mapping.limit;
    }
    return failed;
  }
  const opId = `setting-${input.reportId}`;
  let readState = state;
  let changes = mapping.changes;
  for (let attempt = 1; attempt <= WRITE_ATTEMPTS; attempt += 1) {
    const at = new Date().toISOString();
    const write = await preparedSettingsWrite(env, input.userId, input.sidekickId, copy, readState, valuesOf(changes, false), opId, at, { reportStillSorting: input.reportId });
    if ("problem" in write) {
      return { applied: false, reason: write.problem, latencyMs: mapping.latencyMs, costUsd: mapping.costUsd };
    }
    await write.statement.run();
    if (await opStored(env.DB, opId)) {
      return { applied: true, changes, version: copy.version, latencyMs: mapping.latencyMs, costUsd: mapping.costUsd };
    }
    if (!(await stillSorting(env.DB, input.reportId))) {
      return { applied: false, reason: "cancelled while sorting", latencyMs: mapping.latencyMs, costUsd: mapping.costUsd };
    }
    readState = await currentSettingsState(env.DB, input.userId, input.sidekickId);
    changes = changesOver(changes, readState.record);
  }
  return { applied: false, reason: "settings kept changing", latencyMs: mapping.latencyMs, costUsd: mapping.costUsd };
}

// X landed between the lane's write and the row's update (the update found the report no longer
// sorting): the change is taken back, key by key, where nothing has changed it since.
export async function takeBackSettingWrite(env: SettingBindings, input: { reportId: string; userId: string; sidekickId: string }, changes: SettingChange[]): Promise<string[]> {
  const copy = await currentCopyManifest(env.BUNDLES, input.sidekickId, input.userId);
  if (copy === null) {
    return [];
  }
  const outcome = await writeOldValues(env, copy, input.userId, input.sidekickId, changes, `setting-cancel-${input.reportId}`);
  return outcome.restored;
}

// What the phone hears: each change by its label and new value
export function settingReply(changes: SettingChange[], useOld: boolean): SettingReply {
  const replyChanges: SettingReplyChange[] = [];
  for (const change of changes) {
    replyChanges.push({ key: change.key, label: change.label, value: useOld ? change.previous : change.value });
  }
  return { changes: replyChanges };
}

// The stored changes of a report (setting_changes), or null
export function storedChanges(changesJson: string | null): SettingChange[] | null {
  if (changesJson === null) {
    return null;
  }
  const parsed = JSON.parse(changesJson) as unknown;
  return Array.isArray(parsed) ? (parsed as SettingChange[]) : null;
}

/* ---------- POST /repairs/:id/undo ---------- */

export type UndoRow = {
  id: string;
  user_id: string;
  sidekick_id: string;
  lane: string | null;
  setting_changes: string | null;
  setting_undone_at: string | null;
  // Set on an undo row (the sort's undo lane): the report it took back. Its op is setting-undo-<that id>.
  undo_of?: string | null;
};

// The op a setting row wrote: a setting repair's own, or for an undo row the undo's
export function settingOpIdOf(row: { id: string; undo_of?: string | null }): string {
  const undoneId = row.undo_of ?? null;
  return undoneId === null ? `setting-${row.id}` : `setting-undo-${undoneId}`;
}

// Undo options: guard, only while that report is still being sorted (the sort's undo lane: an X
// during it stops the write, founder 2026-11-28 decision d).
export type UndoOptions = { guard?: WriteGuard };

export type UndoOutcome = { ok: true; changes: SettingChange[]; version: string } | { ok: false; error: string };

// Puts back the values a setting repair replaced (a key the person never set is removed), once:
// one statement takes the undo, so two taps never write twice; the record is read fresh, so
// settings changed since are kept. Also used by the sort's undo lane ("undo that", founder
// 2026-11-26, decision e; repair-sort.ts).
export async function undoSettingReport(env: SettingBindings, row: UndoRow, options: UndoOptions = {}): Promise<UndoOutcome> {
  const changes = storedChanges(row.setting_changes);
  if (row.lane !== "setting" || changes === null || row.setting_undone_at !== null) {
    return { ok: false, error: "nothing to undo" };
  }
  const copy = await currentCopyManifest(env.BUNDLES, row.sidekick_id, row.user_id);
  if (copy === null) {
    return { ok: false, error: "nothing to undo" };
  }
  const at = new Date().toISOString();
  const takeUndo = boundStatement(env.DB, "UPDATE repair_reports SET setting_undone_at = ?, updated_at = ? WHERE id = ? AND setting_undone_at IS NULL RETURNING id", at, at, row.id);
  const taken = await takeUndo.all();
  if (taken.results.length === 0) {
    return { ok: false, error: "nothing to undo" };
  }
  const outcome = await writeOldValues(env, copy, row.user_id, row.sidekick_id, changes, `setting-undo-${row.id}`, { sinceOpId: settingOpIdOf(row), guard: options.guard ?? null });
  if (outcome.problem !== null) {
    const giveBack = boundStatement(env.DB, "UPDATE repair_reports SET setting_undone_at = NULL WHERE id = ?", row.id);
    await giveBack.run();
    console.error(`setting undo for ${row.id} refused: ${outcome.problem}`);
    return { ok: false, error: "could not undo" };
  }
  // Only the values nothing has changed since go back (decision a); a newer change is kept
  const restored = changes.filter(function wasRestored(change) {
    return outcome.restored.includes(change.key);
  });
  // Every value was changed again since: nothing of this change is left to take back
  if (restored.length === 0) {
    return { ok: false, error: "nothing to undo" };
  }
  console.log(JSON.stringify({ event: "repair-setting-undone", reportId: row.id, userId: row.user_id, sidekickId: row.sidekick_id, restored: outcome.restored, kept: outcome.kept }));
  return { ok: true, changes: restored, version: copy.version };
}

// Only the reporter may undo, once.
export async function handleUndoSetting(c: Context) {
  const env = c.env as SettingBindings;
  const reportId = c.req.param("id") ?? "";
  if (!REPORT_ID_PATTERN.test(reportId)) {
    return c.json({ error: "bad report id" }, 400);
  }
  const rowStatement = boundStatement(env.DB, "SELECT id, user_id, sidekick_id, lane, setting_changes, setting_undone_at, undo_of FROM repair_reports WHERE id = ?", reportId);
  const row = await rowStatement.first<UndoRow>();
  if (row === null || row.user_id !== c.get("userId")) {
    return c.json({ error: "no such report" }, 404);
  }
  const outcome = await undoSettingReport(env, row);
  if (!outcome.ok) {
    return c.json({ error: outcome.error }, 409);
  }
  return c.json({ lane: "setting", message: UNDONE_TEXT, setting: settingReply(outcome.changes, true) });
}

/* ---------- Putting old values back ---------- */

// The changes whose value is still the one the change wrote: an Undo only puts back a value nothing
// has changed since (founder, 2026-11-26, decision a); a newer change to that key is kept.
export function restorableChanges(changes: SettingChange[], record: Record<string, unknown> | null): SettingChange[] {
  const restorable: SettingChange[] = [];
  for (const change of changes) {
    const now = record !== null && Object.hasOwn(record, change.key) ? record[change.key] : null;
    if (now === change.value) {
      restorable.push(change);
    }
  }
  return restorable;
}

/* ---------- Who changed a key last (compare and set by op, founder 2026-11-28 decision d) ---------- */

// An undo's or a take-back's op puts back a value from before a later change, so it does not count
// as someone else changing the key.
function isPutBackOp(opId: string): boolean {
  return opId.startsWith("setting-undo-") || opId.startsWith("setting-cancel-");
}

type OpValueRow = { op_id: string; value: string | null; deleted: number };

function recordOfOp(row: OpValueRow): Record<string, unknown> | null {
  if (row.deleted === 1 || row.value === null) {
    return null;
  }
  try {
    const value = JSON.parse(row.value) as unknown;
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}

function valueIn(record: Record<string, unknown> | null, key: string): unknown {
  if (record === null || !Object.hasOwn(record, key)) {
    return null;
  }
  return record[key] ?? null;
}

// The keys some other write changed after the op sinceOpId: a later repair, the phone, the page.
// The same value written again later (A, then B, then A again) still counts, so an Undo never wipes
// a newer change that happens to match (ABA). Null when that op is not stored (the value check alone
// then decides, as before).
export async function keysChangedSince(db: D1Database, userId: string, sidekickId: string, sinceOpId: string, keys: string[]): Promise<Set<string> | null> {
  const statement = boundStatement(
    db,
    `SELECT op_id, value, deleted FROM ops
     WHERE user_id = ? AND sidekick_id = ? AND key = ? AND seq >= (SELECT seq FROM ops WHERE op_id = ?)
     ORDER BY seq`,
    userId,
    sidekickId,
    SETTINGS_KEY,
    sinceOpId,
  );
  const result = await statement.all<OpValueRow>();
  const rows = result.results;
  if (rows.length === 0 || rows[0].op_id !== sinceOpId) {
    return null;
  }
  const changedByOthers = new Set<string>();
  let before = recordOfOp(rows[0]);
  for (const row of rows.slice(1)) {
    const after = recordOfOp(row);
    for (const key of keys) {
      if (valueIn(before, key) === valueIn(after, key)) {
        continue;
      }
      // The newest write to change the key decides: a put-back clears an earlier other change
      if (isPutBackOp(row.op_id)) {
        changedByOthers.delete(key);
      } else {
        changedByOthers.add(key);
      }
    }
    before = after;
  }
  return changedByOthers;
}

type OldValuesOutcome = { restored: string[]; kept: string[]; problem: string | null };

// sinceOpId: the op that wrote the changes (a key another write changed since is kept, even when its
// value matches again); guard: as for the lane's write.
type OldValuesOptions = { sinceOpId?: string; guard?: WriteGuard };

function withoutKeys(changes: SettingChange[], keys: Set<string> | null): SettingChange[] {
  if (keys === null) {
    return changes;
  }
  return changes.filter(function notChangedSince(change) {
    return !keys.has(change.key);
  });
}

// Writes each change's previous value back where the change's value still stands, over the record
// as it is (compare and set, tried again on a newer record). Nothing to put back writes nothing.
async function writeOldValues(
  env: SettingBindings,
  copy: CopyManifest,
  userId: string,
  sidekickId: string,
  changes: SettingChange[],
  opId: string,
  options: OldValuesOptions = {},
): Promise<OldValuesOutcome> {
  const guard = options.guard ?? null;
  for (let attempt = 1; attempt <= WRITE_ATTEMPTS; attempt += 1) {
    const state = await currentSettingsState(env.DB, userId, sidekickId);
    const sinceOpId = options.sinceOpId ?? null;
    const changedSince = sinceOpId === null ? null : await keysChangedSince(env.DB, userId, sidekickId, sinceOpId, changes.map(changeKeyOf));
    const restorable = withoutKeys(restorableChanges(changes, state.record), changedSince);
    const restored = restorable.map(changeKeyOf);
    const kept = changes.map(changeKeyOf).filter(function notRestored(key) {
      return !restored.includes(key);
    });
    if (restorable.length === 0) {
      return { restored, kept, problem: null };
    }
    const at = new Date().toISOString();
    const write = await preparedSettingsWrite(env, userId, sidekickId, copy, state, valuesOf(restorable, true), opId, at, guard);
    if ("problem" in write) {
      return { restored: [], kept, problem: write.problem };
    }
    await write.statement.run();
    if (await opStored(env.DB, opId)) {
      return { restored, kept, problem: null };
    }
    // X on the report the guard names: nothing is written
    if (guard !== null && !(await stillSorting(env.DB, guard.reportStillSorting))) {
      return { restored: [], kept: changes.map(changeKeyOf), problem: "cancelled while sorting" };
    }
  }
  return { restored: [], kept: changes.map(changeKeyOf), problem: "settings kept changing" };
}

function changeKeyOf(change: { key: string }): string {
  return change.key;
}
