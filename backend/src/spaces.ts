import { Hono } from "hono";
import type { Context } from "hono";
import { requireSession } from "./auth";
import { apnsConfigFromEnv, sendApnsPush } from "./apns";
import type { ApnsDevice, ApnsEnvironment } from "./apns";
import { pushFetchFromEnv } from "./push";
import { makeRecordChecker, recordSchema } from "./record-types";
import { ownerKeyOf, spaceFileStatements } from "./file-access";
import { GUEST_SIGN_IN_PAGE, GUEST_WEB_CSP, withGuestWebBits } from "./guest-web-pages";
import type { CleanOp, RejectedOp } from "./sync";
import { boundStatement, bytesToHex, isPlainObject, readJsonObjectBody, runAfterResponse, sha256Hex } from "./shared-helpers";

// Sharing (founder, 2026-11-28; docs/SHARING.md). A shared record is a key "~<spaceId>/<key>".
// The shell pushes it through /sync/push like any record; this module routes it into the space's
// append-only log (space_ops), checks the writer is a joined member, stamps nothing into the
// value except the server-owned fields of person records, and runs each Sidekick's own rules.

export type SpaceBindings = {
  DB: D1Database;
  BUNDLES: R2Bucket;
  APNS_KEY_P8?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  PUSH_FETCH?: unknown;
};

type SpaceVariables = { userId: string };
type SpaceEnv = { Bindings: SpaceBindings; Variables: SpaceVariables };
type SpaceContext = Context<SpaceEnv>;

const SPACE_KEY_PATTERN = /^~(sp_[A-Za-z0-9]{12,32})\/(.{1,180})$/;
const SPACE_ID_PATTERN = /^sp_[A-Za-z0-9]{12,32}$/;
const PERSON_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;
const PERSON_KEY_PREFIX = "person:";
const SPACE_RECORD_KEY = "space:info";
// Fields of a person record only the server writes (docs/SHARING.md section 2).
const SERVER_PERSON_FIELDS = ["joinedAt", "via", "leftAt", "removedAt"];
export const INVITE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const GUEST_LIFETIME_MS = 180 * 24 * 60 * 60 * 1000;
export const SPACE_PULL_PAGE_SIZE = 500;
export const PUSH_WINDOW_MS = 2 * 60 * 1000;
const MAX_NOTIFY_LENGTH = 140;
const MAX_REASON_LENGTH = 500;
export const GUEST_COOKIE = "midas_guest";

// 32 random bytes, base64url: the invite and guest tokens.
export function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  const base64 = btoa(binary);
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomOpId(prefix: string): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `${prefix}-${bytesToHex(bytes.buffer)}`;
}

export type SpaceKey = { spaceId: string; innerKey: string };

// "~sp_x/expense:1" -> { spaceId: "sp_x", innerKey: "expense:1" }; null for a personal key.
export function splitSpaceKey(key: string): SpaceKey | null {
  const match = SPACE_KEY_PATTERN.exec(key);
  if (match === null) {
    return null;
  }
  return { spaceId: match[1], innerKey: match[2] };
}

export function isSpaceKey(key: string): boolean {
  return key.startsWith("~");
}

type SpaceRow = { id: string; sidekick_id: string; owner_user_id: string; created_at: string };
type PersonRow = { space_id: string; person_id: string; user_id: string | null; role: string; joined_at: string | null; left_at: string | null; removed_at: string | null };

export async function spaceById(db: D1Database, spaceId: string): Promise<SpaceRow | null> {
  const statement = boundStatement(db, "SELECT id, sidekick_id, owner_user_id, created_at FROM spaces WHERE id = ?", spaceId);
  return statement.first<SpaceRow>();
}

// The caller's person in a space, only while they are in it.
async function memberOf(db: D1Database, spaceId: string, userId: string): Promise<PersonRow | null> {
  const statement = boundStatement(
    db,
    "SELECT space_id, person_id, user_id, role, joined_at, left_at, removed_at FROM space_people WHERE space_id = ? AND user_id = ? AND left_at IS NULL AND removed_at IS NULL",
    spaceId,
    userId,
  );
  return statement.first<PersonRow>();
}

export async function personRow(db: D1Database, spaceId: string, personId: string): Promise<PersonRow | null> {
  const statement = boundStatement(db, "SELECT space_id, person_id, user_id, role, joined_at, left_at, removed_at FROM space_people WHERE space_id = ? AND person_id = ?", spaceId, personId);
  return statement.first<PersonRow>();
}

// The current value of one shared key (latest op), or null when absent or deleted.
export async function currentSpaceValue(db: D1Database, spaceId: string, innerKey: string): Promise<Record<string, unknown> | null> {
  const statement = boundStatement(db, "SELECT value, deleted FROM space_ops WHERE space_id = ? AND key = ? ORDER BY seq DESC LIMIT 1", spaceId, innerKey);
  const row = await statement.first<{ value: string | null; deleted: number }>();
  if (row === null || row.deleted === 1 || row.value === null) {
    return null;
  }
  return JSON.parse(row.value) as Record<string, unknown>;
}

// ---------------------------------------------------------------------------------------------
// Sidekick rules (docs/SHARING.md section 6). Each returns why the op cannot be stored, or null.
// `pending` holds values accepted earlier in the same push, so a payment and its confirm can
// arrive together.

type RuleInput = {
  db: D1Database;
  spaceId: string;
  innerKey: string;
  value: Record<string, unknown> | null;
  personId: string;
  // The writer is the space's owner (space_people.role).
  isOwner: boolean;
  pending: Map<string, Record<string, unknown> | null>;
};

async function valueSeen(input: RuleInput, innerKey: string): Promise<Record<string, unknown> | null> {
  const pendingKey = `${input.spaceId}/${innerKey}`;
  if (input.pending.has(pendingKey)) {
    return input.pending.get(pendingKey) ?? null;
  }
  return currentSpaceValue(input.db, input.spaceId, innerKey);
}

// Split Bills: a payment is written only by its payer or payee; its confirmation only by the
// person who received it (founder, 2026-11-28: the receiver accepts the settle).
async function splitBillsProblem(input: RuleInput): Promise<string | null> {
  if (input.innerKey.startsWith("payment:")) {
    const stored = await valueSeen(input, input.innerKey);
    const subject = input.value ?? stored;
    if (subject === null) {
      return null;
    }
    const isParty = subject.from === input.personId || subject.to === input.personId;
    if (!isParty) {
      return "only the payer or the person paid can change a payment";
    }
    return null;
  }
  if (input.innerKey.startsWith("confirm:")) {
    const paymentKey = `payment:${input.innerKey.slice("confirm:".length)}`;
    const payment = await valueSeen(input, paymentKey);
    if (payment === null) {
      return "no such payment";
    }
    if (payment.to !== input.personId) {
      return "only the person paid can confirm a payment";
    }
    return null;
  }
  return null;
}

// Photo Reel (staging round, founder 2026-12-19; lead's rule request): a post or story is written,
// changed or deleted only by its author (the person in its `by`). A comment is written and changed
// only by its own author; it may be deleted by its author or by the author of the post it is on.
// The post is the comment's `post` field ("<postId>" or "post:<postId>"), else the part of the key
// between "comment:" and the last ":" ("comment:<postId>:<commentId>").
const PHOTO_REEL_AUTHORED_PREFIXES = ["post:", "story:"];
const PHOTO_REEL_COMMENT_PREFIX = "comment:";

function commentPostKey(innerKey: string, comment: Record<string, unknown>): string | null {
  if (typeof comment.post === "string" && comment.post.length > 0) {
    return comment.post.startsWith("post:") ? comment.post : `post:${comment.post}`;
  }
  const rest = innerKey.slice(PHOTO_REEL_COMMENT_PREFIX.length);
  const lastColon = rest.lastIndexOf(":");
  if (lastColon <= 0) {
    return null;
  }
  return `post:${rest.slice(0, lastColon)}`;
}

// A mirrored comment (lead, 2026-12-19): when a friend comments on my post, my page copies the
// comment into my other friendship spaces. The copy keeps the friend's `by` and carries
// copyOf: {space: "<spaceId>", key: "comment:..."}; only the author of the post it is on (in this
// space) may write, change or delete such a copy.
function isMirroredComment(value: Record<string, unknown>): boolean {
  const copyOf = value.copyOf;
  if (!isPlainObject(copyOf)) {
    return false;
  }
  const isSpace = typeof copyOf.space === "string" && SPACE_ID_PATTERN.test(copyOf.space);
  const isCommentKey = typeof copyOf.key === "string" && copyOf.key.startsWith(PHOTO_REEL_COMMENT_PREFIX);
  return isSpace && isCommentKey;
}

async function isPostAuthor(input: RuleInput, comment: Record<string, unknown>): Promise<boolean> {
  const postKey = commentPostKey(input.innerKey, comment);
  const post = postKey === null ? null : await valueSeen(input, postKey);
  return post !== null && post.by === input.personId;
}

// Photo Reel lets the post's author write a mirrored comment whose `by` is the friend who wrote it.
async function photoReelForeignBy(input: RuleInput): Promise<boolean> {
  if (input.value === null || !input.innerKey.startsWith(PHOTO_REEL_COMMENT_PREFIX) || !isMirroredComment(input.value)) {
    return false;
  }
  return isPostAuthor(input, input.value);
}

async function photoReelProblem(input: RuleInput): Promise<string | null> {
  let isAuthored = false;
  for (const prefix of PHOTO_REEL_AUTHORED_PREFIXES) {
    if (input.innerKey.startsWith(prefix)) {
      isAuthored = true;
    }
  }
  const isComment = input.innerKey.startsWith(PHOTO_REEL_COMMENT_PREFIX);
  if (!isAuthored && !isComment) {
    return null;
  }
  const stored = await valueSeen(input, input.innerKey);
  if (input.value !== null) {
    const mirroredByPostAuthor = isComment && (await photoReelForeignBy(input));
    if (input.value.by !== input.personId && !mirroredByPostAuthor) {
      return "by must be the writer";
    }
    if (stored !== null && stored.by !== input.personId && !mirroredByPostAuthor) {
      return "only its author can change it";
    }
    return null;
  }
  // A delete
  if (stored === null || stored.by === input.personId) {
    return null;
  }
  if (isComment && (await isPostAuthor(input, stored))) {
    return null;
  }
  return "only its author can delete it";
}

// Habits: a space holds one person's shared habits, read only for their friends (founder,
// 2026-12-19, staging round brief section 5). Only the space owner writes or deletes a habit.
async function habitsProblem(input: RuleInput): Promise<string | null> {
  if (input.innerKey.startsWith("habit:") && !input.isOwner) {
    return "only the owner changes their habits";
  }
  return null;
}

type SidekickRule = (input: RuleInput) => Promise<string | null>;

const SIDEKICK_RULES: Record<string, SidekickRule> = {
  "split-bills": splitBillsProblem,
  "photo-reel": photoReelProblem,
  habits: habitsProblem,
};

// A Sidekick may allow a shared write whose `by` is not the writer (checked before its rule runs).
const FOREIGN_BY_RULES: Record<string, (input: RuleInput) => Promise<boolean>> = {
  "photo-reel": photoReelForeignBy,
};

// ---------------------------------------------------------------------------------------------
// Push routing

export type SpacePlan = {
  statements: D1PreparedStatement[];
  accepted: string[];
  rejected: RejectedOp[];
  notices: SpaceNotice[];
};

export type SpaceNotice = { spaceId: string; personId: string; userId: string; text: string };

type MembershipCache = Map<string, { space: SpaceRow; person: PersonRow } | null>;

type PushContextInput = {
  db: D1Database;
  bucket: unknown;
  userId: string | null;
  // A web guest writes as their person; a Midas user's person is looked up per space.
  guest: { spaceId: string; personId: string } | null;
  receivedAt: string;
};

// Merges the server-owned fields of a person record over what the page sent.
function withServerPersonFields(value: Record<string, unknown>, stored: Record<string, unknown> | null): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const fieldName of Object.keys(value)) {
    if (!SERVER_PERSON_FIELDS.includes(fieldName)) {
      merged[fieldName] = value[fieldName];
    }
  }
  if (stored !== null) {
    for (const fieldName of SERVER_PERSON_FIELDS) {
      if (stored[fieldName] !== undefined) {
        merged[fieldName] = stored[fieldName];
      }
    }
  }
  return merged;
}

// Who is writing in this space, creating the space on its first "space" record.
async function resolveWriter(input: PushContextInput, cache: MembershipCache, op: CleanOp, spaceKey: SpaceKey, value: Record<string, unknown> | null, statements: D1PreparedStatement[]): Promise<{ space: SpaceRow; person: PersonRow } | string> {
  const cached = cache.get(spaceKey.spaceId);
  if (cached !== undefined) {
    return cached ?? "not in this space";
  }
  const space = await spaceById(input.db, spaceKey.spaceId);
  if (space === null) {
    if (input.guest !== null || input.userId === null) {
      return "no such space";
    }
    // A new space: its first op must be the "space" record naming the creator's person.
    if (spaceKey.innerKey !== SPACE_RECORD_KEY || value === null || typeof value.owner !== "string" || !PERSON_ID_PATTERN.test(value.owner)) {
      return "a new space starts with its space record (with owner)";
    }
    const created: SpaceRow = { id: spaceKey.spaceId, sidekick_id: op.sidekickId, owner_user_id: input.userId, created_at: input.receivedAt };
    const person: PersonRow = { space_id: spaceKey.spaceId, person_id: value.owner, user_id: input.userId, role: "owner", joined_at: input.receivedAt, left_at: null, removed_at: null };
    statements.push(boundStatement(input.db, "INSERT INTO spaces (id, sidekick_id, owner_user_id, created_at) VALUES (?, ?, ?, ?)", created.id, created.sidekick_id, created.owner_user_id, created.created_at));
    statements.push(boundStatement(input.db, "INSERT INTO space_people (space_id, person_id, user_id, role, created_at, joined_at) VALUES (?, ?, ?, 'owner', ?, ?)", created.id, person.person_id, input.userId, input.receivedAt, input.receivedAt));
    const entry = { space: created, person };
    cache.set(spaceKey.spaceId, entry);
    return entry;
  }
  let person: PersonRow | null = null;
  if (input.guest !== null) {
    person = input.guest.spaceId === space.id ? await personRow(input.db, space.id, input.guest.personId) : null;
    if (person !== null && (person.left_at !== null || person.removed_at !== null)) {
      person = null;
    }
  } else if (input.userId !== null) {
    person = await memberOf(input.db, space.id, input.userId);
  }
  const entry = person === null ? null : { space, person };
  cache.set(spaceKey.spaceId, entry);
  return entry ?? "not in this space";
}

function insertSpaceOpStatement(db: D1Database, op: CleanOp, spaceKey: SpaceKey, valueText: string | null, personId: string, userId: string | null, receivedAt: string): D1PreparedStatement {
  return boundStatement(
    db,
    "INSERT INTO space_ops (op_id, space_id, key, value, deleted, person_id, user_id, client_time, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(op_id) DO NOTHING",
    op.opId,
    spaceKey.spaceId,
    spaceKey.innerKey,
    valueText,
    op.deleted,
    personId,
    userId,
    op.clientTime,
    receivedAt,
  );
}

// Plans the shared ops of one push: statements to run (in one batch with the personal ops),
// which were accepted, which refused and why, and the pushes to send to other members.
export async function planSpaceOps(input: PushContextInput, ops: CleanOp[], rawValues: unknown[]): Promise<SpacePlan> {
  const plan: SpacePlan = { statements: [], accepted: [], rejected: [], notices: [] };
  const cache: MembershipCache = new Map();
  const pending = new Map<string, Record<string, unknown> | null>();
  const checkers = new Map<string, ReturnType<typeof makeRecordChecker>>();

  for (let index = 0; index < ops.length; index += 1) {
    const op = ops[index];
    const spaceKey = splitSpaceKey(op.key);
    if (spaceKey === null) {
      plan.rejected.push({ opId: op.opId, error: "bad shared key" });
      continue;
    }
    const rawValue = rawValues[index];
    const value = op.deleted === 1 ? null : (isPlainObject(rawValue) ? rawValue : null);
    if (op.deleted === 0 && value === null) {
      plan.rejected.push({ opId: op.opId, error: "a shared record must be an object" });
      continue;
    }
    const writer = await resolveWriter(input, cache, op, spaceKey, value, plan.statements);
    if (typeof writer === "string") {
      plan.rejected.push({ opId: op.opId, error: writer });
      continue;
    }
    if (writer.space.sidekick_id !== op.sidekickId) {
      plan.rejected.push({ opId: op.opId, error: "this space belongs to another Sidekick" });
      continue;
    }
    const personId = writer.person.person_id;
    // Sidekick rules may limit writes to the space's owner (Habits).
    const isOwner = writer.person.role === "owner";

    if (value !== null && value.by !== undefined && value.by !== personId) {
      const foreignByRule = FOREIGN_BY_RULES[op.sidekickId];
      const allowed = foreignByRule !== undefined && (await foreignByRule({ db: input.db, spaceId: spaceKey.spaceId, innerKey: spaceKey.innerKey, value, personId, isOwner, pending }));
      if (!allowed) {
        plan.rejected.push({ opId: op.opId, error: "by must be the writer" });
        continue;
      }
    }

    // Schema: the space owner's version of the Sidekick, key without the space part.
    let checker = checkers.get(writer.space.owner_user_id);
    if (checker === undefined) {
      checker = makeRecordChecker(input.bucket, writer.space.owner_user_id);
      checkers.set(writer.space.owner_user_id, checker);
    }
    // The full "~sp/…" key: record-schema.js gives a space's own records (space:, person:) their
    // shared type and every other key the Sidekick's type for the part after the slash.
    if (value !== null) {
      const problem = await checker.recordProblem(op.sidekickId, null, op.key, value);
      if (problem !== null) {
        plan.rejected.push({ opId: op.opId, error: problem });
        continue;
      }
    }

    const rule = SIDEKICK_RULES[op.sidekickId];
    if (rule !== undefined) {
      const ruleProblem = await rule({ db: input.db, spaceId: spaceKey.spaceId, innerKey: spaceKey.innerKey, value, personId, isOwner, pending });
      if (ruleProblem !== null) {
        plan.rejected.push({ opId: op.opId, error: ruleProblem });
        continue;
      }
    }

    let storedValue = value;
    if (spaceKey.innerKey.startsWith(PERSON_KEY_PREFIX)) {
      const targetPersonId = spaceKey.innerKey.slice(PERSON_KEY_PREFIX.length);
      if (!PERSON_ID_PATTERN.test(targetPersonId)) {
        plan.rejected.push({ opId: op.opId, error: "bad person id" });
        continue;
      }
      if (op.deleted === 1) {
        plan.rejected.push({ opId: op.opId, error: "remove a person, never delete them" });
        continue;
      }
      const stored = await currentSpaceValue(input.db, spaceKey.spaceId, spaceKey.innerKey);
      storedValue = withServerPersonFields(value as Record<string, unknown>, stored);
      // A new name is a placeholder person (no user yet).
      plan.statements.push(boundStatement(
        input.db,
        "INSERT INTO space_people (space_id, person_id, role, created_at) VALUES (?, ?, 'member', ?) ON CONFLICT(space_id, person_id) DO NOTHING",
        spaceKey.spaceId,
        targetPersonId,
        input.receivedAt,
      ));
    }

    const notify = storedValue !== null && typeof storedValue.notify === "string" ? storedValue.notify.slice(0, MAX_NOTIFY_LENGTH) : null;
    const valueText = storedValue === null ? null : JSON.stringify(storedValue);
    plan.statements.push(insertSpaceOpStatement(input.db, op, spaceKey, valueText, personId, input.userId, input.receivedAt));
    // Files the record references become readable by the space (file-access.ts), as the writer's.
    if (storedValue !== null) {
      const writerOwnerKey = input.guest !== null ? ownerKeyOf({ kind: "guest", spaceId: input.guest.spaceId, personId: input.guest.personId }) : input.userId;
      if (writerOwnerKey !== null) {
        const fileStatements = spaceFileStatements(input.db, spaceKey.spaceId, personId, writerOwnerKey, storedValue, input.receivedAt);
        plan.statements.push(...fileStatements);
      }
    }
    pending.set(`${spaceKey.spaceId}/${spaceKey.innerKey}`, storedValue);
    plan.accepted.push(op.opId);
    if (notify !== null && notify.length > 0) {
      plan.notices.push({ spaceId: spaceKey.spaceId, personId, userId: input.userId ?? "", text: notify });
    }
  }
  return plan;
}

// ---------------------------------------------------------------------------------------------
// Pushes to the other members with Midas, at most one per sender per space per window.

type DeviceRow = { token: string; env: ApnsEnvironment; bundle_id: string; user_id: string; locked: number | null };

// What a member whose copy of the Sidekick is Face ID locked sees instead of the notice (founder,
// 2026-12-18: a locked Sidekick's notifications hide body text).
export const LOCKED_NOTICE_TEXT = "New activity";

export async function sendSpaceNotices(db: D1Database, env: SpaceBindings, notices: SpaceNotice[], nowMs: number): Promise<number> {
  const config = apnsConfigFromEnv(env);
  if (config === null) {
    return 0;
  }
  const fetchImpl = pushFetchFromEnv(env);
  let sent = 0;
  for (const notice of notices) {
    const lastStatement = boundStatement(db, "SELECT sent_at FROM space_push_log WHERE space_id = ? AND person_id = ?", notice.spaceId, notice.personId);
    const last = await lastStatement.first<{ sent_at: number }>();
    if (last !== null && nowMs - last.sent_at < PUSH_WINDOW_MS) {
      continue;
    }
    const logStatement = boundStatement(
      db,
      "INSERT INTO space_push_log (space_id, person_id, sent_at) VALUES (?, ?, ?) ON CONFLICT(space_id, person_id) DO UPDATE SET sent_at = excluded.sent_at",
      notice.spaceId,
      notice.personId,
      nowMs,
    );
    await logStatement.run();
    const devicesStatement = boundStatement(
      db,
      `SELECT d.token, d.env, d.bundle_id, d.user_id, l.locked FROM push_devices d
       JOIN space_people p ON p.user_id = d.user_id
       JOIN spaces s ON s.id = p.space_id
       LEFT JOIN sidekick_locks l ON l.user_id = d.user_id AND l.sidekick_id = s.sidekick_id
       WHERE p.space_id = ? AND p.person_id != ? AND p.left_at IS NULL AND p.removed_at IS NULL AND d.disabled_at IS NULL
       ORDER BY d.token`,
      notice.spaceId,
      notice.personId,
    );
    const devices = await devicesStatement.all<DeviceRow>();
    for (const device of devices.results) {
      const apnsDevice: ApnsDevice = { token: device.token, env: device.env, bundleId: device.bundle_id };
      const noticeText = device.locked === 1 ? LOCKED_NOTICE_TEXT : notice.text;
      const payload = { aps: { alert: { body: noticeText }, sound: "default", "thread-id": notice.spaceId }, space: { id: notice.spaceId } };
      const outcome = await sendApnsPush(fetchImpl, config, apnsDevice, payload, nowMs);
      if (outcome.kind === "sent" || outcome.kind === "moved") {
        sent += 1;
      }
    }
  }
  return sent;
}

// Sends after the response when the Worker gives a waitUntil (tests have none: send now).
export async function sendSpaceNoticesAfterResponse(c: Context, notices: SpaceNotice[]): Promise<void> {
  if (notices.length === 0) {
    return;
  }
  const env = c.env as SpaceBindings;
  const sending = sendSpaceNotices(env.DB, env, notices, Date.now());
  await runAfterResponse(c, sending);
}

// ---------------------------------------------------------------------------------------------
// Server-written person fields (join, leave, remove): a new op on the person record.

function serverPersonOpStatement(db: D1Database, spaceId: string, personId: string, stored: Record<string, unknown> | null, fields: Record<string, unknown>, receivedAt: string): D1PreparedStatement {
  const merged: Record<string, unknown> = { ...(stored ?? { name: personId }) };
  for (const fieldName of Object.keys(fields)) {
    merged[fieldName] = fields[fieldName];
  }
  if (merged.$type === undefined && stored !== null && stored.$type !== undefined) {
    merged.$type = stored.$type;
  }
  return boundStatement(
    db,
    "INSERT INTO space_ops (op_id, space_id, key, value, deleted, person_id, user_id, client_time, received_at) VALUES (?, ?, ?, ?, 0, '', NULL, NULL, ?)",
    randomOpId("srv"),
    spaceId,
    `${PERSON_KEY_PREFIX}${personId}`,
    JSON.stringify(merged),
    receivedAt,
  );
}

// ---------------------------------------------------------------------------------------------
// Routes for signed-in users: /spaces/*

type SpaceOpRow = { seq: number; op_id: string; key: string; value: string | null; deleted: number; person_id: string; client_time: string | null };

type MySpaceRow = { id: string; sidekick_id: string; person_id: string; role: string };

// POST /spaces/pull {cursors: {spaceId: seq}} -> {spaces, ops, cursors, more}. Each op's key has
// its "~<spaceId>/" part back, so the shell stores it as the page wrote it.
async function handleSpacesPull(c: SpaceContext) {
  const body = await readJsonObjectBody(c);
  const cursors = isPlainObject(body.cursors) ? body.cursors : {};
  const userId = c.get("userId");
  const spacesStatement = boundStatement(
    c.env.DB,
    `SELECT s.id, s.sidekick_id, p.person_id, p.role FROM spaces s JOIN space_people p ON p.space_id = s.id
     WHERE p.user_id = ? AND p.left_at IS NULL AND p.removed_at IS NULL ORDER BY s.created_at, s.id`,
    userId,
  );
  const mySpaces = (await spacesStatement.all<MySpaceRow>()).results;
  const spaces = [];
  const ops = [];
  const nextCursors: Record<string, number> = {};
  let more = false;
  let budget = SPACE_PULL_PAGE_SIZE;
  for (const space of mySpaces) {
    const rawCursor = cursors[space.id];
    const after = typeof rawCursor === "number" && Number.isInteger(rawCursor) && rawCursor >= 0 ? rawCursor : 0;
    const spaceRecord = await currentSpaceValue(c.env.DB, space.id, SPACE_RECORD_KEY);
    spaces.push({ id: space.id, sidekickId: space.sidekick_id, me: space.person_id, role: space.role, name: spaceRecord?.name ?? null });
    nextCursors[space.id] = after;
    if (budget <= 0) {
      more = true;
      continue;
    }
    const opsStatement = boundStatement(
      c.env.DB,
      "SELECT seq, op_id, key, value, deleted, person_id, client_time FROM space_ops WHERE space_id = ? AND seq > ? ORDER BY seq LIMIT ?",
      space.id,
      after,
      budget + 1,
    );
    const rows = (await opsStatement.all<SpaceOpRow>()).results;
    const pageRows = rows.length > budget ? rows.slice(0, budget) : rows;
    if (rows.length > budget) {
      more = true;
    }
    for (const row of pageRows) {
      ops.push({
        seq: row.seq,
        opId: row.op_id,
        sidekickId: space.sidekick_id,
        key: `~${space.id}/${row.key}`,
        value: row.value === null ? null : JSON.parse(row.value),
        deleted: row.deleted === 1,
        clientTime: row.client_time,
        by: row.person_id,
      });
      nextCursors[space.id] = row.seq;
    }
    budget -= pageRows.length;
  }
  return c.json({ spaces, ops, cursors: nextCursors, more });
}

function inviteText(spaceName: string | null, sidekickName: string): string {
  const what = spaceName ?? sidekickName;
  return `Join me in ${what} on Midas`;
}

// POST /spaces/:id/invites {personId} -> {url, text}. One live invite per person: a new one
// revokes the last. The shell hands url and text to the share sheet; the page never sees url.
async function handleCreateInvite(c: SpaceContext) {
  const spaceId = c.req.param("id") ?? "";
  if (!SPACE_ID_PATTERN.test(spaceId)) {
    return c.json({ error: "bad space id" }, 400);
  }
  const me = await memberOf(c.env.DB, spaceId, c.get("userId"));
  if (me === null) {
    return c.json({ error: "not in this space" }, 404);
  }
  const body = await readJsonObjectBody(c);
  const personId = typeof body.personId === "string" ? body.personId : "";
  const target = await personRow(c.env.DB, spaceId, personId);
  if (target === null || target.removed_at !== null) {
    return c.json({ error: "no such person" }, 404);
  }
  if (target.user_id !== null || target.joined_at !== null) {
    return c.json({ error: "already joined" }, 409);
  }
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const revokeOld = boundStatement(c.env.DB, "UPDATE space_invites SET revoked_at = ? WHERE space_id = ? AND person_id = ? AND used_at IS NULL AND revoked_at IS NULL", nowIso, spaceId, personId);
  const insert = boundStatement(
    c.env.DB,
    "INSERT INTO space_invites (token_hash, space_id, person_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
    tokenHash,
    spaceId,
    personId,
    c.get("userId"),
    nowIso,
    nowMs + INVITE_LIFETIME_MS,
  );
  await c.env.DB.batch([revokeOld, insert]);
  const space = await spaceById(c.env.DB, spaceId);
  const spaceRecord = await currentSpaceValue(c.env.DB, spaceId, SPACE_RECORD_KEY);
  const origin = new URL(c.req.url).origin;
  const name = typeof spaceRecord?.name === "string" ? spaceRecord.name : null;
  return c.json({ url: `${origin}/i/${token}`, text: inviteText(name, space?.sidekick_id ?? "Midas") });
}

type InviteRow = { token_hash: string; space_id: string; person_id: string; expires_at: number; used_at: string | null; revoked_at: string | null };

async function liveInvite(db: D1Database, token: string): Promise<InviteRow | null> {
  const tokenHash = await sha256Hex(token);
  const statement = boundStatement(db, "SELECT token_hash, space_id, person_id, expires_at, used_at, revoked_at FROM space_invites WHERE token_hash = ?", tokenHash);
  const invite = await statement.first<InviteRow>();
  if (invite === null || invite.used_at !== null || invite.revoked_at !== null || invite.expires_at <= Date.now()) {
    return null;
  }
  return invite;
}

// POST /invites/claim {token}: a Midas user becomes the invited person. Assigns the Sidekick.
async function handleClaimInvite(c: SpaceContext) {
  const body = await readJsonObjectBody(c);
  const token = typeof body.token === "string" ? body.token : "";
  const invite = await liveInvite(c.env.DB, token);
  if (invite === null) {
    return c.json({ error: "invite expired" }, 410);
  }
  const userId = c.get("userId");
  const space = await spaceById(c.env.DB, invite.space_id);
  if (space === null) {
    return c.json({ error: "invite expired" }, 410);
  }
  const already = await memberOf(c.env.DB, space.id, userId);
  if (already !== null) {
    return c.json({ spaceId: space.id, sidekickId: space.sidekick_id, personId: already.person_id });
  }
  const target = await personRow(c.env.DB, space.id, invite.person_id);
  if (target === null || target.user_id !== null || target.removed_at !== null) {
    return c.json({ error: "invite expired" }, 410);
  }
  const nowIso = new Date().toISOString();
  const stored = await currentSpaceValue(c.env.DB, space.id, `${PERSON_KEY_PREFIX}${invite.person_id}`);
  const statements = [
    boundStatement(c.env.DB, "UPDATE space_invites SET used_at = ? WHERE token_hash = ?", nowIso, invite.token_hash),
    boundStatement(c.env.DB, "UPDATE space_people SET user_id = ?, joined_at = ?, left_at = NULL WHERE space_id = ? AND person_id = ?", userId, nowIso, space.id, invite.person_id),
    boundStatement(c.env.DB, "INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", userId, space.sidekick_id, nowIso),
    serverPersonOpStatement(c.env.DB, space.id, invite.person_id, stored, { joinedAt: nowIso, via: "midas" }, nowIso),
  ];
  await c.env.DB.batch(statements);
  return c.json({ spaceId: space.id, sidekickId: space.sidekick_id, personId: invite.person_id });
}

// POST /spaces/:id/leave. The owner can leave too; the space stays for the others.
async function handleLeave(c: SpaceContext) {
  const spaceId = c.req.param("id") ?? "";
  const me = await memberOf(c.env.DB, spaceId, c.get("userId"));
  if (me === null) {
    return c.json({ error: "not in this space" }, 404);
  }
  await leaveSpace(c.env.DB, spaceId, me.person_id, "leftAt");
  return c.json({ ok: true });
}

async function leaveSpace(db: D1Database, spaceId: string, personId: string, field: "leftAt" | "removedAt"): Promise<void> {
  const nowIso = new Date().toISOString();
  const column = field === "leftAt" ? "left_at" : "removed_at";
  const stored = await currentSpaceValue(db, spaceId, `${PERSON_KEY_PREFIX}${personId}`);
  const fields: Record<string, unknown> = {};
  fields[field] = nowIso;
  await db.batch([
    boundStatement(db, `UPDATE space_people SET ${column} = ? WHERE space_id = ? AND person_id = ?`, nowIso, spaceId, personId),
    boundStatement(db, "UPDATE space_invites SET revoked_at = ? WHERE space_id = ? AND person_id = ? AND used_at IS NULL AND revoked_at IS NULL", nowIso, spaceId, personId),
    boundStatement(db, "UPDATE space_guests SET revoked_at = ? WHERE space_id = ? AND person_id = ? AND revoked_at IS NULL", nowIso, spaceId, personId),
    serverPersonOpStatement(db, spaceId, personId, stored, fields, nowIso),
  ]);
}

// POST /spaces/:id/people/:pid/remove: the owner removes someone (the page checks Sidekick rules
// like "only at zero balance" before asking).
async function handleRemovePerson(c: SpaceContext) {
  const spaceId = c.req.param("id") ?? "";
  const personId = c.req.param("pid") ?? "";
  const me = await memberOf(c.env.DB, spaceId, c.get("userId"));
  if (me === null) {
    return c.json({ error: "not in this space" }, 404);
  }
  if (me.role !== "owner" && me.person_id !== personId) {
    return c.json({ error: "only the owner removes people" }, 403);
  }
  const target = await personRow(c.env.DB, spaceId, personId);
  if (target === null || target.removed_at !== null) {
    return c.json({ error: "no such person" }, 404);
  }
  await leaveSpace(c.env.DB, spaceId, personId, "removedAt");
  return c.json({ ok: true });
}

// POST /spaces/:id/report {reason}: kept for review (guidelines 1.2, 4.7.1), and the reporter leaves.
async function handleReport(c: SpaceContext) {
  const spaceId = c.req.param("id") ?? "";
  const me = await memberOf(c.env.DB, spaceId, c.get("userId"));
  if (me === null) {
    return c.json({ error: "not in this space" }, 404);
  }
  const body = await readJsonObjectBody(c);
  const reason = typeof body.reason === "string" ? body.reason.slice(0, MAX_REASON_LENGTH) : "";
  const insert = boundStatement(c.env.DB, "INSERT INTO space_reports (id, space_id, reporter_user_id, reason, created_at) VALUES (?, ?, ?, ?, ?)", randomOpId("rep"), spaceId, c.get("userId"), reason, new Date().toISOString());
  await insert.run();
  await leaveSpace(c.env.DB, spaceId, me.person_id, "leftAt");
  return c.json({ ok: true });
}

export const spaceRoutes = new Hono<SpaceEnv>();
spaceRoutes.use("*", requireSession);
spaceRoutes.post("/pull", handleSpacesPull);
spaceRoutes.post("/:id/invites", handleCreateInvite);
spaceRoutes.post("/:id/leave", handleLeave);
spaceRoutes.post("/:id/report", handleReport);
spaceRoutes.post("/:id/people/:pid/remove", handleRemovePerson);

export const inviteRoutes = new Hono<SpaceEnv>();
inviteRoutes.use("*", requireSession);
inviteRoutes.post("/claim", handleClaimInvite);

// ---------------------------------------------------------------------------------------------
// Web guests (docs/SHARING.md section 3, "Join (web)"). /i/<token> makes a guest session and
// serves the Sidekick's own page; the page's store calls /_midas/store on this origin.

export type GuestRow = { token_hash: string; space_id: string; person_id: string };

function readCookie(c: Context, name: string): string | null {
  const header = c.req.header("Cookie") ?? "";
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) {
      return trimmed.slice(name.length + 1);
    }
  }
  return null;
}

export async function guestFromCookie(c: Context<{ Bindings: SpaceBindings }>): Promise<GuestRow | null> {
  const token = readCookie(c, GUEST_COOKIE);
  if (token === null || token.length < 20) {
    return null;
  }
  const tokenHash = await sha256Hex(token);
  const statement = boundStatement(c.env.DB, "SELECT token_hash, space_id, person_id FROM space_guests WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?", tokenHash, Date.now());
  const guest = await statement.first<GuestRow>();
  if (guest === null) {
    return null;
  }
  const person = await personRow(c.env.DB, guest.space_id, guest.person_id);
  if (person === null || person.left_at !== null || person.removed_at !== null) {
    return null;
  }
  return guest;
}

const EXPIRED_PAGE = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Invite Expired</title><body style="font-family:-apple-system,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:90vh;margin:0"><div style="text-align:center"><h1 style="font-size:24px">Invite Expired</h1><p style="color:#6B6B6B">Ask for a new one.</p></div></body>`;

// The Sidekick page a guest sees: the space owner's current version.
async function guestPage(env: SpaceBindings, space: SpaceRow): Promise<Response> {
  const ownPointer = await env.BUNDLES.get(`sidekicks/${space.sidekick_id}/users/${space.owner_user_id}/current.json`);
  let prefix = `sidekicks/${space.sidekick_id}/users/${space.owner_user_id}`;
  let pointer = ownPointer === null ? null : ((await ownPointer.json()) as { version?: string });
  if (pointer === null) {
    prefix = `sidekicks/${space.sidekick_id}`;
    const basePointer = await env.BUNDLES.get(`${prefix}/current.json`);
    pointer = basePointer === null ? null : ((await basePointer.json()) as { version?: string });
  }
  if (pointer === null || typeof pointer.version !== "string") {
    return new Response(EXPIRED_PAGE, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  const html = await env.BUNDLES.get(`${prefix}/${pointer.version}/index.html`);
  if (html === null) {
    return new Response(EXPIRED_PAGE, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  // The page as built, plus the web app bits (manifest, Add to Home Screen) and the passkey sheet
  // (guest-web-pages.ts, staging round 2026-12-19).
  const pageText = withGuestWebBits(await html.text());
  return new Response(pageText, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      // Same rule the shell enforces: the page talks only to its own origin.
      "Content-Security-Policy": "default-src 'self' 'unsafe-inline' blob: data:; connect-src 'self'",
      "X-Midas-Bundle-Version": pointer.version,
    },
  });
}

// GET /i/<token>: on a phone with Midas the universal link opens the app instead. Here, in a
// browser, the invited person becomes a web guest.
async function handleInviteOpen(c: Context<{ Bindings: SpaceBindings }>) {
  const token = c.req.param("token") ?? "";
  const invite = await liveInvite(c.env.DB, token);
  if (invite === null) {
    const guest = await guestFromCookie(c);
    if (guest !== null) {
      return c.redirect("/g", 302);
    }
    return new Response(EXPIRED_PAGE, { status: 410, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  const target = await personRow(c.env.DB, invite.space_id, invite.person_id);
  if (target === null || target.user_id !== null || target.removed_at !== null) {
    return new Response(EXPIRED_PAGE, { status: 410, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  const guestToken = randomToken();
  const guestHash = await sha256Hex(guestToken);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const stored = await currentSpaceValue(c.env.DB, invite.space_id, `${PERSON_KEY_PREFIX}${invite.person_id}`);
  await c.env.DB.batch([
    boundStatement(c.env.DB, "UPDATE space_invites SET used_at = ? WHERE token_hash = ?", nowIso, invite.token_hash),
    boundStatement(c.env.DB, "INSERT INTO space_guests (token_hash, space_id, person_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)", guestHash, invite.space_id, invite.person_id, nowIso, nowMs + GUEST_LIFETIME_MS),
    boundStatement(c.env.DB, "UPDATE space_people SET joined_at = ? WHERE space_id = ? AND person_id = ?", nowIso, invite.space_id, invite.person_id),
    serverPersonOpStatement(c.env.DB, invite.space_id, invite.person_id, stored, { joinedAt: nowIso, via: "web" }, nowIso),
  ]);
  const maxAge = Math.floor(GUEST_LIFETIME_MS / 1000);
  c.header("Set-Cookie", `${GUEST_COOKIE}=${guestToken}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`);
  return c.redirect("/g", 302);
}

// GET /g: the guest's page.
async function handleGuestPage(c: Context<{ Bindings: SpaceBindings }>) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    // No session in this browser (a later visit, or the Home Screen web app): sign in with the
    // guest's passkey (guest-web.ts).
    return new Response(GUEST_SIGN_IN_PAGE, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": GUEST_WEB_CSP } });
  }
  const space = await spaceById(c.env.DB, guest.space_id);
  if (space === null) {
    return new Response(EXPIRED_PAGE, { status: 410, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  return guestPage(c.env, space);
}

type GuestKeyRow = { key: string; value: string | null };

// The current shared records of a space, as {key: "~sp/…", value} sorted by key.
async function spaceRecords(db: D1Database, spaceId: string, prefix: string): Promise<Array<{ key: string; value: unknown }>> {
  const statement = boundStatement(
    db,
    `SELECT o.key, o.value FROM space_ops o
     JOIN (SELECT key, MAX(seq) AS seq FROM space_ops WHERE space_id = ? GROUP BY key) latest ON latest.seq = o.seq
     WHERE o.deleted = 0 ORDER BY o.key`,
    spaceId,
  );
  const rows = (await statement.all<GuestKeyRow>()).results;
  const records = [];
  for (const row of rows) {
    const fullKey = `~${spaceId}/${row.key}`;
    if (fullKey.startsWith(prefix) && row.value !== null) {
      records.push({ key: fullKey, value: JSON.parse(row.value) });
    }
  }
  return records;
}

async function guestPersonalRecords(db: D1Database, guest: GuestRow, prefix: string): Promise<Array<{ key: string; value: unknown }>> {
  const statement = boundStatement(db, "SELECT key, value FROM space_guest_records WHERE guest_token_hash = ? ORDER BY key", guest.token_hash);
  const rows = (await statement.all<GuestKeyRow>()).results;
  const records = [];
  for (const row of rows) {
    // A NULL value is a deleted record.
    if (row.key.startsWith(prefix) && row.value !== null) {
      records.push({ key: row.key, value: JSON.parse(row.value) });
    }
  }
  return records;
}

// What the guest's page reads under "space:<id>": who they are in their one space.
async function guestSpaceRecord(db: D1Database, guest: GuestRow) {
  const spaceRecord = await currentSpaceValue(db, guest.space_id, SPACE_RECORD_KEY);
  return { key: `space:${guest.space_id}`, value: { me: guest.person_id, role: "member", name: spaceRecord?.name ?? null, guest: true } };
}

function compareRecordKeys(first: { key: string }, second: { key: string }): number {
  if (first.key === second.key) {
    return 0;
  }
  return first.key < second.key ? -1 : 1;
}

// RFC 7396 merge patch, the same rule as the shell's store.update.
function mergePatch(target: unknown, patch: unknown): unknown {
  if (!isPlainObject(patch)) {
    return patch;
  }
  const result: Record<string, unknown> = isPlainObject(target) ? { ...target } : {};
  for (const fieldName of Object.keys(patch)) {
    const patchValue = patch[fieldName];
    if (patchValue === null) {
      delete result[fieldName];
    } else {
      result[fieldName] = mergePatch(result[fieldName], patchValue);
    }
  }
  return result;
}

async function guestGet(db: D1Database, guest: GuestRow, key: string): Promise<unknown> {
  if (key === `space:${guest.space_id}`) {
    return (await guestSpaceRecord(db, guest)).value;
  }
  const spaceKey = splitSpaceKey(key);
  if (spaceKey !== null) {
    if (spaceKey.spaceId !== guest.space_id) {
      return null;
    }
    return currentSpaceValue(db, guest.space_id, spaceKey.innerKey);
  }
  const statement = boundStatement(db, "SELECT value FROM space_guest_records WHERE guest_token_hash = ? AND key = ?", guest.token_hash, key);
  const row = await statement.first<{ value: string | null }>();
  if (row === null || row.value === null) {
    return null;
  }
  return JSON.parse(row.value);
}

// Writes one guest op: shared keys through the same plan as a push, personal keys to the guest's
// own table. Returns the reason it was refused, or null.
async function guestWrite(env: SpaceBindings, guest: GuestRow, key: string, value: unknown, deleted: boolean): Promise<string | null> {
  const nowIso = new Date().toISOString();
  if (isSpaceKey(key)) {
    const space = await spaceById(env.DB, guest.space_id);
    if (space === null) {
      return "no such space";
    }
    const op: CleanOp = { opId: randomOpId("web"), sidekickId: space.sidekick_id, key, value: deleted ? null : JSON.stringify(value), deleted: deleted ? 1 : 0, clientTime: nowIso, sidekickVersion: null };
    const plan = await planSpaceOps({ db: env.DB, bucket: env.BUNDLES, userId: null, guest: { spaceId: guest.space_id, personId: guest.person_id }, receivedAt: nowIso }, [op], [value]);
    if (plan.rejected.length > 0) {
      return plan.rejected[0].error;
    }
    await env.DB.batch(plan.statements);
    await sendSpaceNotices(env.DB, env, plan.notices, Date.now());
    return null;
  }
  if (key.startsWith("request:")) {
    // Shell requests (invites, share sheet) need the app; a guest's are dropped.
    return null;
  }
  // A delete keeps the row with value NULL (no-data-loss rule).
  const storedValue = deleted ? null : JSON.stringify(value);
  await boundStatement(
    env.DB,
    "INSERT INTO space_guest_records (guest_token_hash, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(guest_token_hash, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    guest.token_hash,
    key,
    storedValue,
    nowIso,
  ).run();
  return null;
}

// Stamps "$type" from the space owner's manifest (the shell does this for Midas users).
async function stampForGuest(env: SpaceBindings, guest: GuestRow, key: string, value: unknown): Promise<unknown> {
  const space = await spaceById(env.DB, guest.space_id);
  if (space === null || !isPlainObject(value)) {
    return value;
  }
  const innerKey = splitSpaceKey(key)?.innerKey ?? key;
  const ownPointer = await env.BUNDLES.get(`sidekicks/${space.sidekick_id}/users/${space.owner_user_id}/current.json`);
  const basePointer = ownPointer === null ? await env.BUNDLES.get(`sidekicks/${space.sidekick_id}/current.json`) : null;
  const pointerObject = ownPointer ?? basePointer;
  if (pointerObject === null) {
    return value;
  }
  const pointer = (await pointerObject.json()) as { version?: string };
  const prefix = ownPointer !== null ? `sidekicks/${space.sidekick_id}/users/${space.owner_user_id}` : `sidekicks/${space.sidekick_id}`;
  const manifestObject = await env.BUNDLES.get(`${prefix}/${pointer.version}/manifest.json`);
  if (manifestObject === null) {
    return value;
  }
  const manifest = (await manifestObject.json()) as { types?: Record<string, unknown> };
  return recordSchema.stampType(manifest.types ?? {}, innerKey, value);
}

// POST /_midas/store for web guests: the same ops the shell answers for a Midas user.
async function handleGuestStore(c: Context<{ Bindings: SpaceBindings }>) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    return c.json({ ok: false, error: "invite expired" }, 401);
  }
  const body = await readJsonObjectBody(c);
  const op = body.op;
  const key = typeof body.key === "string" ? body.key : "";
  if (op === "shell") {
    return c.json({ ok: true, guest: true, capabilities: [] });
  }
  if (op === "get") {
    return c.json({ ok: true, value: await guestGet(c.env.DB, guest, key) });
  }
  if (op === "query") {
    const prefix = typeof body.prefix === "string" ? body.prefix : "";
    const records = [...(await spaceRecords(c.env.DB, guest.space_id, prefix)), ...(await guestPersonalRecords(c.env.DB, guest, prefix))];
    const spaceEntry = await guestSpaceRecord(c.env.DB, guest);
    if (spaceEntry.key.startsWith(prefix)) {
      records.push(spaceEntry);
    }
    records.sort(compareRecordKeys);
    return c.json({ ok: true, records });
  }
  if (op === "set" || op === "update") {
    let value: unknown = body.value;
    if (op === "update") {
      value = mergePatch(await guestGet(c.env.DB, guest, key), body.patch);
    }
    const stamped = await stampForGuest(c.env, guest, key, value);
    const problem = await guestWrite(c.env, guest, key, stamped, false);
    if (problem !== null) {
      return c.json({ ok: false, error: problem });
    }
    return c.json({ ok: true, value: stamped });
  }
  if (op === "delete") {
    const problem = await guestWrite(c.env, guest, key, null, true);
    if (problem !== null) {
      return c.json({ ok: false, error: problem });
    }
    return c.json({ ok: true });
  }
  return c.json({ ok: false, error: "unknown op" });
}

export const guestRoutes = new Hono<{ Bindings: SpaceBindings }>();
guestRoutes.get("/i/:token", handleInviteOpen);
guestRoutes.get("/g", handleGuestPage);
guestRoutes.post("/_midas/store", handleGuestStore);
