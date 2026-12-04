import { Hono } from "hono";
import type { Context, Next } from "hono";
import { requireSession } from "./auth";
import { copyMakeFiles, insertedEventIds, makeCopyStatements, makeOpProblem } from "./make";
import { runMakeBuildStepsAfterResponse } from "./make-build";
import { isMakeSidekick } from "./make-sidekick";
import { sendMakeEventsAfterResponse } from "./push";
import { isValidSidekickVersion, makeRecordChecker } from "./record-types";
import { SIDEKICK_ID_PATTERN } from "./sidekicks";
import { isSpaceKey, planSpaceOps, sendSpaceNoticesAfterResponse } from "./spaces";
import { isRealTimeZone } from "./voice";

// Records backed up to the server (D4, 2026-10-10). The shell pushes every local write and
// delete as an op and pulls the ops it has not seen. The server only appends: an op is never
// changed or removed, and the same op_id sent twice is stored once.

type SyncBindings = {
  DB: D1Database;
  BUNDLES: R2Bucket;
  FILES?: R2Bucket;
  RP_ID?: string;
  // Make (2026-10-24): who owns the inbox, and the APNs key for its pushes.
  MAKE_FOUNDER_USER_ID?: string;
  APNS_KEY_P8?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  // Make builds the Sidekick itself (staging only, founder 2026-11-30; make-build.ts).
  MAKE_AUTO_BUILD?: string;
  OPENROUTER_API_KEY?: string;
};

type SyncVariables = {
  userId: string;
};

type SyncEnv = { Bindings: SyncBindings; Variables: SyncVariables };
type SyncContext = Context<SyncEnv>;

// Sized so one push is one SQL statement well inside D1's limits.
export const MAX_OPS_PER_PUSH = 100;
export const MAX_VALUE_BYTES = 64 * 1024;
export const MAX_PUSH_VALUE_BYTES = 1024 * 1024;
export const MAX_KEY_LENGTH = 200;
export const PULL_PAGE_SIZE = 1000;

const OP_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_CLIENT_TIME_LENGTH = 40;

// One op as stored: value already JSON text, deleted as 0 or 1. sidekickVersion is the bundle
// version of the Sidekick that wrote it (null from a shell that does not say); it picks the
// schema the value is checked against and is not stored.
export type CleanOp = {
  opId: string;
  sidekickId: string;
  key: string;
  value: string | null;
  deleted: 0 | 1;
  clientTime: string | null;
  sidekickVersion: string | null;
};

export type RejectedOp = { opId: unknown; error: string };

type OpRow = {
  seq: number;
  op_id: string;
  sidekick_id: string;
  key: string;
  value: string | null;
  deleted: number;
  client_time: string | null;
};

const textEncoder = new TextEncoder();

function byteLength(text: string): number {
  return textEncoder.encode(text).length;
}

// Returns the op ready to store, or the reason it cannot be stored.
export function cleanOp(rawOp: unknown): CleanOp | RejectedOp {
  if (typeof rawOp !== "object" || rawOp === null) {
    return { opId: null, error: "op must be an object" };
  }
  const op = rawOp as Record<string, unknown>;
  if (typeof op.opId !== "string" || !OP_ID_PATTERN.test(op.opId)) {
    return { opId: op.opId ?? null, error: "opId must be 8 to 64 letters, digits, - or _" };
  }
  if (typeof op.sidekickId !== "string" || !SIDEKICK_ID_PATTERN.test(op.sidekickId)) {
    return { opId: op.opId, error: "bad sidekickId" };
  }
  if (typeof op.key !== "string" || op.key.length === 0 || op.key.length > MAX_KEY_LENGTH) {
    return { opId: op.opId, error: `key must be 1 to ${MAX_KEY_LENGTH} characters` };
  }
  if (op.deleted !== true && op.deleted !== false) {
    return { opId: op.opId, error: "deleted must be true or false" };
  }
  let clientTime: string | null = null;
  if (op.clientTime !== undefined && op.clientTime !== null) {
    if (typeof op.clientTime !== "string" || op.clientTime.length > MAX_CLIENT_TIME_LENGTH) {
      return { opId: op.opId, error: "bad clientTime" };
    }
    clientTime = op.clientTime;
  }
  let sidekickVersion: string | null = null;
  if (op.sidekickVersion !== undefined && op.sidekickVersion !== null) {
    if (!isValidSidekickVersion(op.sidekickVersion)) {
      return { opId: op.opId, error: "bad sidekickVersion" };
    }
    sidekickVersion = op.sidekickVersion;
  }

  if (op.deleted) {
    return { opId: op.opId, sidekickId: op.sidekickId, key: op.key, value: null, deleted: 1, clientTime, sidekickVersion };
  }
  if (!("value" in op) || op.value === undefined) {
    return { opId: op.opId, error: "a write needs a value" };
  }
  const valueText = JSON.stringify(op.value);
  if (byteLength(valueText) > MAX_VALUE_BYTES) {
    return { opId: op.opId, error: `value is over ${MAX_VALUE_BYTES} bytes` };
  }
  return { opId: op.opId, sidekickId: op.sidekickId, key: op.key, value: valueText, deleted: 0, clientTime, sidekickVersion };
}

function isRejected(result: CleanOp | RejectedOp): result is RejectedOp {
  return "error" in result;
}

async function readJsonBody(c: SyncContext): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return null;
  }
}

// All ops of one push go in as one statement, in the order sent, so their seq follows that
// order. An op_id already stored is skipped (ON CONFLICT DO NOTHING), never overwritten.
export function insertOpsStatement(db: D1Database, userId: string, ops: CleanOp[], receivedAt: string): D1PreparedStatement {
  const opsJson = JSON.stringify(ops);
  const prepared = db.prepare(
    `INSERT INTO ops (op_id, user_id, sidekick_id, key, value, deleted, client_time, received_at)
     SELECT json_extract(item.value, '$.opId'), ?, json_extract(item.value, '$.sidekickId'),
            json_extract(item.value, '$.key'), json_extract(item.value, '$.value'),
            json_extract(item.value, '$.deleted'), json_extract(item.value, '$.clientTime'), ?
     FROM json_each(?) AS item
     WHERE true
     ON CONFLICT(op_id) DO NOTHING`,
  );
  return prepared.bind(userId, receivedAt, opsJson);
}

export type CheckedOps = { ops: CleanOp[]; rawValues: unknown[] } | { problem: string };

export type CheckedOpsInput = {
  bucket: unknown;
  userId: string;
  sidekickId: string;
  // The version the handler came from: it stamps every op and picks the schema
  version: string;
  // Op ids are `<opIdPrefix>-<index>`, so the same call sent twice stores its ops once
  opIdPrefix: string;
  rawOps: unknown[];
  at: string;
  // Shared keys ("~<spaceId>/…") are left to planSpaceOps, which checks them against the space
  // owner's version as /sync/push does; without this they are checked like personal keys
  leaveSpaceKeysToSpaces?: boolean;
};

// A handler's ops ({ op: "set"|"delete", key, value? }) checked as /sync/push checks a phone's:
// the key and size rules, and the schema of `version`. The first that does not fit is the
// problem and nothing is returned. Used by the jess re-run and by Sidekicks in Claude.
export async function checkedOps(input: CheckedOpsInput): Promise<CheckedOps> {
  const recordChecker = makeRecordChecker(input.bucket, input.userId);
  const ops: CleanOp[] = [];
  const rawValues: unknown[] = [];
  for (let index = 0; index < input.rawOps.length; index += 1) {
    const rawOp = input.rawOps[index];
    if (typeof rawOp !== "object" || rawOp === null || Array.isArray(rawOp)) {
      return { problem: `op ${index} is neither set nor delete` };
    }
    const handlerOp = rawOp as Record<string, unknown>;
    if (handlerOp.op !== "set" && handlerOp.op !== "delete") {
      return { problem: `op ${index} is neither set nor delete` };
    }
    const syncOp = {
      opId: `${input.opIdPrefix}-${index}`,
      sidekickId: input.sidekickId,
      key: handlerOp.key,
      value: handlerOp.value,
      deleted: handlerOp.op === "delete",
      clientTime: input.at,
      sidekickVersion: input.version,
    };
    const cleaned = cleanOp(syncOp);
    if ("error" in cleaned) {
      return { problem: `${String(handlerOp.key)}: ${cleaned.error}` };
    }
    const skipRecordCheck = input.leaveSpaceKeysToSpaces === true && isSpaceKey(cleaned.key);
    if (cleaned.value !== null && !skipRecordCheck) {
      const recordProblem = await recordChecker.recordProblem(cleaned.sidekickId, input.version, cleaned.key, handlerOp.value);
      if (recordProblem !== null) {
        return { problem: `${cleaned.key}: ${recordProblem}` };
      }
    }
    ops.push(cleaned);
    rawValues.push(handlerOp.value);
  }
  return { ops, rawValues };
}

// POST /sync/push {"ops":[{opId, sidekickId, key, value, deleted, clientTime, sidekickVersion?}]}
// Replies {"accepted":[opId...], "rejected":[{opId, error}]}. Accepted means stored, now or
// by an earlier push of the same op; the shell can drop it from its outbox. A rejected op is
// kept on the phone and shown as not backed up (plan section 5); it is never dropped.
async function handlePush(c: SyncContext) {
  const body = await readJsonBody(c);
  const rawOps = (body as { ops?: unknown } | null)?.ops;
  if (!Array.isArray(rawOps)) {
    return c.json({ error: "ops must be a list" }, 400);
  }
  if (rawOps.length > MAX_OPS_PER_PUSH) {
    return c.json({ error: `at most ${MAX_OPS_PER_PUSH} ops per push` }, 413);
  }

  const cleanOps: CleanOp[] = [];
  const rejected: RejectedOp[] = [];
  const recordChecker = makeRecordChecker(c.env.BUNDLES, c.get("userId"));
  let totalValueBytes = 0;
  const spaceOps: CleanOp[] = [];
  const spaceRawValues: unknown[] = [];
  for (const rawOp of rawOps) {
    const result = cleanOp(rawOp);
    if (isRejected(result)) {
      rejected.push(result);
      continue;
    }
    // Shared records (docs/SHARING.md) go to their space's log, planned after this loop.
    if (isSpaceKey(result.key)) {
      spaceOps.push(result);
      spaceRawValues.push((rawOp as { value?: unknown }).value);
      totalValueBytes += result.value === null ? 0 : byteLength(result.value);
      continue;
    }
    // A write must fit the schema of the version that wrote it (a delete has no content).
    if (result.value !== null) {
      const problem = await recordChecker.recordProblem(result.sidekickId, result.sidekickVersion, result.key, (rawOp as { value: unknown }).value);
      if (problem !== null) {
        rejected.push({ opId: result.opId, error: problem });
        continue;
      }
    }
    // Make's write rules (deletes included), checked against what is stored and the ops of this
    // push accepted so far (a new request and its first message arrive together).
    if (isMakeSidekick(result.sidekickId)) {
      const makeProblem = await makeOpProblem(c.env.DB, c.env, c.get("userId"), result, cleanOps);
      if (makeProblem !== null) {
        rejected.push({ opId: result.opId, error: makeProblem });
        continue;
      }
    }
    totalValueBytes += result.value === null ? 0 : byteLength(result.value);
    cleanOps.push(result);
  }
  if (totalValueBytes > MAX_PUSH_VALUE_BYTES) {
    return c.json({ error: `at most ${MAX_PUSH_VALUE_BYTES} bytes of values per push` }, 413);
  }

  const spaceReceivedAt = new Date().toISOString();
  const spaceInput = { db: c.env.DB, bucket: c.env.BUNDLES, userId: c.get("userId"), guest: null, receivedAt: spaceReceivedAt };
  const spacePlan = spaceOps.length > 0 ? await planSpaceOps(spaceInput, spaceOps, spaceRawValues) : null;
  if (spacePlan !== null) {
    for (const refused of spacePlan.rejected) {
      rejected.push(refused);
    }
    if (spacePlan.statements.length > 0) {
      await c.env.DB.batch(spacePlan.statements);
      await sendSpaceNoticesAfterResponse(c, spacePlan.notices);
    }
  }

  if (cleanOps.length > 0) {
    const receivedAt = new Date().toISOString();
    const insert = insertOpsStatement(c.env.DB, c.get("userId"), cleanOps, receivedAt);
    // Make ops are copied to the other side in the same batch, so both are stored or neither.
    const makePlan = await makeCopyStatements(c.env.DB, c.env, c.get("userId"), cleanOps, receivedAt);
    if (makePlan.statements.length === 0) {
      await insert.run();
    } else {
      await copyMakeFiles(c.env.FILES, makePlan.fileCopies);
      const batchStatements = [insert, ...makePlan.statements];
      const batchResults = await c.env.DB.batch(batchStatements);
      const eventIds = insertedEventIds(makePlan, batchResults, 1);
      await sendMakeEventsAfterResponse(c, eventIds);
    }
    // Make builds the Sidekick itself where it is on (staging): a new request gets its question
    // cards, an answer the next card or the build job. After the ops are stored, never before.
    await runMakeBuildStepsAfterResponse(c, c.get("userId"), cleanOps);
  }
  const accepted: string[] = [];
  for (const op of cleanOps) {
    accepted.push(op.opId);
  }
  if (spacePlan !== null) {
    for (const opId of spacePlan.accepted) {
      accepted.push(opId);
    }
  }
  return c.json({ accepted, rejected });
}

function parseAfter(rawAfter: string | undefined): number | null {
  if (rawAfter === undefined || rawAfter === "") {
    return 0;
  }
  if (!/^\d{1,15}$/.test(rawAfter)) {
    return null;
  }
  return Number(rawAfter);
}

function opFromRow(row: OpRow) {
  const value = row.value === null ? null : JSON.parse(row.value);
  return {
    seq: row.seq,
    opId: row.op_id,
    sidekickId: row.sidekick_id,
    key: row.key,
    value,
    deleted: row.deleted === 1,
    clientTime: row.client_time,
  };
}

// GET /sync/pull?after=<seq> -> {"ops":[...], "lastSeq": n, "more": bool}, the user's own ops
// after that seq in seq order. The shell applies them in order and asks again while more.
async function handlePull(c: SyncContext) {
  const after = parseAfter(c.req.query("after"));
  if (after === null) {
    return c.json({ error: "after must be a whole number" }, 400);
  }
  const prepared = c.env.DB.prepare(
    "SELECT seq, op_id, sidekick_id, key, value, deleted, client_time FROM ops WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?",
  );
  const pullStatement = prepared.bind(c.get("userId"), after, PULL_PAGE_SIZE + 1);
  const queryResult = await pullStatement.all<OpRow>();
  const rows = queryResult.results;
  const more = rows.length > PULL_PAGE_SIZE;
  const pageRows = more ? rows.slice(0, PULL_PAGE_SIZE) : rows;

  const ops = [];
  for (const row of pageRows) {
    ops.push(opFromRow(row));
  }
  const lastSeq = ops.length > 0 ? ops[ops.length - 1].seq : after;
  return c.json({ ops, lastSeq, more });
}

// Sidekicks in Claude (founder, 2026-12-03; connector plan 4.3): the shell sends the phone's IANA
// time zone as X-Midas-Time-Zone on every sync, and the server keeps it in users.time_zone so a
// "tomorrow at 9" from Claude is worked out in the person's zone. One UPDATE that changes the row
// only when the zone differs; a missing or unknown zone is ignored. Never fails the sync.
export const TIME_ZONE_HEADER = "X-Midas-Time-Zone";
const MAX_TIME_ZONE_LENGTH = 64;

export async function storeTimeZone(db: D1Database, userId: string, timeZone: string | undefined): Promise<boolean> {
  if (timeZone === undefined || timeZone.length > MAX_TIME_ZONE_LENGTH || !isRealTimeZone(timeZone)) {
    return false;
  }
  const prepared = db.prepare("UPDATE users SET time_zone = ? WHERE id = ? AND (time_zone IS NULL OR time_zone != ?)");
  const statement = prepared.bind(timeZone, userId, timeZone);
  try {
    const result = await statement.run();
    return (result.meta?.changes ?? 0) > 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`time zone not stored: ${message}`);
    return false;
  }
}

async function rememberTimeZone(c: SyncContext, next: Next) {
  const timeZone = c.req.header(TIME_ZONE_HEADER);
  await storeTimeZone(c.env.DB, c.get("userId"), timeZone);
  await next();
}

export const syncRoutes = new Hono<SyncEnv>();
syncRoutes.use("*", requireSession);
syncRoutes.use("*", rememberTimeZone);
syncRoutes.post("/push", handlePush);
syncRoutes.get("/pull", handlePull);
