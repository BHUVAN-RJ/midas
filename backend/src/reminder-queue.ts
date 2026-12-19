import { Hono } from "hono";
import type { Context } from "hono";
import { requireSession } from "./auth";
import { sendToUserDevices, pushFetchFromEnv } from "./push";
import type { PushBindings } from "./push";
import type { FetchLike } from "./apns";
import {
  epochSuffix,
  formatTimeText,
  isRealZone,
  latestOccurrence,
  occurrencesAfter,
  parseQueueReminder,
} from "./reminder-schedule";
import type { QueueReminder } from "./reminder-schedule";
import { boundStatement, isPlainObject, readJsonBody } from "./shared-helpers";
import { isSidekickLocked } from "./sidekick-locks";

// Server reminder queue (founder, 2026-12-19: "there's a reminder queue in the backend of the
// server ... Do that."; docs/NOTIFICATIONS.md 6.7). iOS holds 64 notifications per app and the
// phone books the soonest 48; every reminder past them is sent from here as an APNs alert at its
// time. The phone stays first: the server sends only what the phone reported it did not book.
//
// 1. POST /push/reminders/booked: the phone's bookings, zone, locale and Sidekick names; the
//    answer lists what the server sent, so the phone's missed notice never repeats it.
// 2. The minute cron (REMINDER_QUEUE_CRON): new `reminder:` ops into reminder_queue, then each row
//    now due: work out the occurrence or snooze, skip it when the phone has it, else send once.

export const REMINDER_QUEUE_CRON = "* * * * *";
// A due moment older than this is left to the phone's missed notice (NOTIFICATIONS.md 6.5).
export const STALE_DUE_MS = 10 * 60 * 1000;
// Bookings already due stay counted this long after a later report, and sends are listed back
// to the phone this far back.
export const KEEP_PAST_MS = 2 * 24 * 60 * 60 * 1000;
export const OPS_PER_RUN = 1000;
export const DUE_ROWS_PER_RUN = 200;
export const MAX_REPORTED_BOOKINGS = 200;
const MAX_BOOKING_ID_LENGTH = 400;
const MAX_NAMES = 200;
const MAX_NAME_LENGTH = 100;
const MAX_LOCALE_LENGTH = 35;
const BOOKING_PREFIX = "reminder|";
const REMINDER_KEY_PREFIX = "reminder:";
const NOTIFICATION_CATEGORY = "midas.reminder";
const BODY_SEPARATOR = " · ";

export type ReportedBooking = { id: string; at: string | null };

export type PhoneReport = {
  timeZone: string;
  locale: string | null;
  names: Record<string, string>;
  bookings: ReportedBooking[];
};

type ReportRow = {
  time_zone: string;
  locale: string | null;
  names: string;
  bookings: string;
};

type SentRow = { booking_id: string; kind: string; due_at: string };

/* ---------- Identifiers ---------- */

export function bookingIdentifier(sidekickId: string, reminderId: string, kind: "occurrence" | "snooze", instantMs: number): string {
  return `${BOOKING_PREFIX}${sidekickId}|${reminderId}|${kind}|${epochSuffix(instantMs)}`;
}

function repeatingPrefix(sidekickId: string, reminderId: string): string {
  return `${BOOKING_PREFIX}${sidekickId}|${reminderId}|repeating|`;
}

/* ---------- The phone's report ---------- */

function parseReportedBookings(value: unknown): ReportedBooking[] | string {
  if (!Array.isArray(value)) {
    return "bookings must be a list";
  }
  if (value.length > MAX_REPORTED_BOOKINGS) {
    return `at most ${MAX_REPORTED_BOOKINGS} bookings`;
  }
  const bookings: ReportedBooking[] = [];
  for (const entry of value) {
    if (!isPlainObject(entry)) {
      return "each booking must be an object";
    }
    const bookingId = entry.id;
    const isGoodId = typeof bookingId === "string" && bookingId.startsWith(BOOKING_PREFIX) && bookingId.length <= MAX_BOOKING_ID_LENGTH;
    if (!isGoodId) {
      return "booking id must be a reminder identifier";
    }
    const at = entry.at ?? null;
    const isGoodAt = at === null || (typeof at === "string" && Number.isFinite(Date.parse(at)));
    if (!isGoodAt) {
      return "booking at must be a date or null";
    }
    const atIso = at === null ? null : new Date(Date.parse(at)).toISOString();
    bookings.push({ id: bookingId, at: atIso });
  }
  return bookings;
}

function parseNames(value: unknown): Record<string, string> | string {
  if (value === undefined || value === null) {
    return {};
  }
  if (!isPlainObject(value)) {
    return "names must be an object";
  }
  const entries = Object.entries(value);
  if (entries.length > MAX_NAMES) {
    return `at most ${MAX_NAMES} names`;
  }
  const names: Record<string, string> = {};
  for (const [sidekickId, name] of entries) {
    if (typeof name !== "string" || name.length > MAX_NAME_LENGTH) {
      return "each name must be a short string";
    }
    names[sidekickId] = name;
  }
  return names;
}

// The report in a request body, or why it cannot be used.
export function parsePhoneReport(body: Record<string, unknown>): PhoneReport | string {
  if (!isRealZone(body.timeZone)) {
    return "timeZone must be an IANA zone";
  }
  const locale = body.locale ?? null;
  if (locale !== null && (typeof locale !== "string" || locale.length > MAX_LOCALE_LENGTH)) {
    return "locale must be a short string";
  }
  const bookings = parseReportedBookings(body.bookings);
  if (typeof bookings === "string") {
    return bookings;
  }
  const names = parseNames(body.names);
  if (typeof names === "string") {
    return names;
  }
  return { timeZone: body.timeZone, locale, names, bookings };
}

function parseStoredBookings(text: string): ReportedBooking[] {
  try {
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? (parsed as ReportedBooking[]) : [];
  } catch {
    return [];
  }
}

function parseStoredNames(text: string): Record<string, string> {
  try {
    const parsed = JSON.parse(text) as unknown;
    return isPlainObject(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

// The bookings to keep: the new report, plus earlier ones already due in the last 2 days. A
// booking that fired has left iOS's pending list, but it was the phone's, so it stays counted.
export function mergeBookings(previous: ReportedBooking[], reported: ReportedBooking[], nowMs: number): ReportedBooking[] {
  const merged = new Map<string, ReportedBooking>();
  for (const booking of previous) {
    if (booking.at === null) {
      continue;
    }
    const atMs = Date.parse(booking.at);
    const isRecentPast = atMs <= nowMs && atMs >= nowMs - KEEP_PAST_MS;
    if (isRecentPast) {
      merged.set(booking.id, booking);
    }
  }
  for (const booking of reported) {
    merged.set(booking.id, booking);
  }
  return Array.from(merged.values());
}

async function readReport(db: D1Database, userId: string): Promise<ReportRow | null> {
  const statement = boundStatement(db, "SELECT time_zone, locale, names, bookings FROM reminder_phone_reports WHERE user_id = ?", userId);
  return statement.first<ReportRow>();
}

// Stores a report. A first report, or a new zone, sends every queued reminder of the person back
// through the cron, so its next due moment is worked out in the phone's zone.
export async function storePhoneReport(db: D1Database, userId: string, report: PhoneReport, nowMs: number): Promise<void> {
  const nowIso = new Date(nowMs).toISOString();
  const previous = await readReport(db, userId);
  const previousBookings = previous === null ? [] : parseStoredBookings(previous.bookings);
  const bookings = mergeBookings(previousBookings, report.bookings, nowMs);
  const upsert = boundStatement(
    db,
    `INSERT INTO reminder_phone_reports (user_id, time_zone, locale, names, bookings, reported_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET time_zone = excluded.time_zone, locale = excluded.locale,
       names = excluded.names, bookings = excluded.bookings, reported_at = excluded.reported_at`,
    userId,
    report.timeZone,
    report.locale,
    JSON.stringify(report.names),
    JSON.stringify(bookings),
    nowIso,
  );
  await upsert.run();
  const zoneChanged = previous === null || previous.time_zone !== report.timeZone;
  if (zoneChanged) {
    const recheck = boundStatement(db, "UPDATE reminder_queue SET next_due_at = ?, updated_at = ? WHERE user_id = ?", nowIso, nowIso, userId);
    await recheck.run();
  }
}

// What the server delivered to this person in the last 2 days, for the phone's ledger.
export async function recentServerSends(db: D1Database, userId: string, nowMs: number): Promise<Array<{ id: string; kind: string; at: string }>> {
  const sinceIso = new Date(nowMs - KEEP_PAST_MS).toISOString();
  const statement = boundStatement(
    db,
    "SELECT booking_id, kind, due_at FROM reminder_pushes WHERE user_id = ? AND due_at >= ? AND delivered = 1 ORDER BY due_at",
    userId,
    sinceIso,
  );
  const result = await statement.all<SentRow>();
  const sends = [];
  for (const row of result.results) {
    sends.push({ id: row.booking_id, kind: row.kind, at: row.due_at });
  }
  return sends;
}

// POST /push/reminders/booked -> { ok: true, sent: [{ id, kind, at }] }
export async function handleBookedReport(c: Context): Promise<Response> {
  const body = await readJsonBody(c);
  const report = parsePhoneReport(body);
  if (typeof report === "string") {
    return c.json({ error: report }, 400);
  }
  const db = (c.env as PushBindings).DB;
  const userId = c.get("userId") as string;
  const nowMs = Date.now();
  await storePhoneReport(db, userId, report, nowMs);
  const sent = await recentServerSends(db, userId, nowMs);
  return c.json({ ok: true, sent });
}

/* ---------- Reading ops into the queue ---------- */

type OpHead = {
  seq: number;
  user_id: string;
  sidekick_id: string;
  key: string;
  deleted: number;
  received_at: string;
  value: string | null;
};

type QueueRow = {
  user_id: string;
  sidekick_id: string;
  key: string;
  checked_through: string;
};

function isEligible(reminder: QueueReminder | null): reminder is QueueReminder {
  if (reminder === null || reminder.done) {
    return false;
  }
  // Left to the phone in v1 (NOTIFICATIONS.md 6.7): hourly times, listening reminders, Alarms.
  return !reminder.everyHours && !reminder.listens && reminder.level !== "alarm";
}

// The first moment after afterMs the reminder is due: its next occurrence (past doneThrough) or
// its snooze. Null: nothing more to send.
export function nextDueMs(reminder: QueueReminder | null, afterMs: number, phoneZone: string): number | null {
  if (!isEligible(reminder)) {
    return null;
  }
  const occurrenceFloorMs = Math.max(afterMs, reminder.doneThroughMs ?? -Infinity);
  const nextOccurrences = occurrencesAfter(reminder, occurrenceFloorMs, 1, phoneZone);
  let soonest: number | null = nextOccurrences.length > 0 ? nextOccurrences[0] : null;
  const snoozeMs = reminder.snoozedUntilMs;
  if (snoozeMs !== null && snoozeMs > afterMs && (soonest === null || snoozeMs < soonest)) {
    soonest = snoozeMs;
  }
  return soonest;
}

function isoOrNull(instantMs: number | null): string | null {
  return instantMs === null ? null : new Date(instantMs).toISOString();
}

async function readCursor(db: D1Database): Promise<number> {
  const statement = db.prepare("SELECT last_seq FROM reminder_queue_cursor WHERE id = 1");
  const row = await statement.first<{ last_seq: number }>();
  return row === null ? 0 : row.last_seq;
}

// Reads the ops after the cursor into reminder_queue: one row per `reminder:` key, its next due
// moment worked out from the op. checked_through starts at the op's arrival, so a reminder written
// a moment before it was due is still sent; a later op for the key keeps the row's checked_through.
export async function ingestReminderOps(db: D1Database, nowMs: number): Promise<number> {
  const cursor = await readCursor(db);
  const opsStatement = boundStatement(
    db,
    `SELECT seq, user_id, sidekick_id, key, deleted, received_at,
       CASE WHEN key LIKE 'reminder:%' THEN value ELSE NULL END AS value
     FROM ops WHERE seq > ? ORDER BY seq LIMIT ?`,
    cursor,
    OPS_PER_RUN,
  );
  const opsResult = await opsStatement.all<OpHead>();
  const ops = opsResult.results;
  if (ops.length === 0) {
    return 0;
  }
  const nowIso = new Date(nowMs).toISOString();
  const zones = new Map<string, string>();
  let reminderOpCount = 0;
  for (const op of ops) {
    if (!op.key.startsWith(REMINDER_KEY_PREFIX)) {
      continue;
    }
    reminderOpCount += 1;
    const phoneZone = await phoneZoneOf(db, op.user_id, zones);
    const reminder = op.deleted === 1 ? null : parseQueueReminder(op.value);
    const receivedMs = Date.parse(op.received_at);
    // The row's next due is worked out from the op's arrival; the cron moves it on.
    const nextDue = isoOrNull(nextDueMs(reminder, Math.min(receivedMs, nowMs), phoneZone));
    const upsert = boundStatement(
      db,
      `INSERT INTO reminder_queue (user_id, sidekick_id, key, next_due_at, checked_through, source_seq, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, sidekick_id, key) DO UPDATE SET next_due_at = excluded.next_due_at,
         source_seq = excluded.source_seq, updated_at = excluded.updated_at
       WHERE excluded.source_seq > reminder_queue.source_seq`,
      op.user_id,
      op.sidekick_id,
      op.key,
      nextDue,
      new Date(Math.min(receivedMs, nowMs)).toISOString(),
      op.seq,
      nowIso,
    );
    await upsert.run();
  }
  const lastSeq = ops[ops.length - 1].seq;
  const moveCursor = boundStatement(db, "UPDATE reminder_queue_cursor SET last_seq = ? WHERE id = 1 AND last_seq < ?", lastSeq, lastSeq);
  await moveCursor.run();
  return reminderOpCount;
}

// The zone the person's phone reported; UTC until it has reported (nothing is sent before then).
async function phoneZoneOf(db: D1Database, userId: string, cache: Map<string, string>): Promise<string> {
  const cached = cache.get(userId);
  if (cached !== undefined) {
    return cached;
  }
  const report = await readReport(db, userId);
  const zone = report === null ? "UTC" : report.time_zone;
  cache.set(userId, zone);
  return zone;
}

/* ---------- Sending what is due ---------- */

export type DueSend = {
  bookingId: string;
  kind: "occurrence" | "snooze";
  dueMs: number;
  // The time shown in the body: the occurrence (for a snooze, the one it was snoozed from).
  shownMs: number;
};

// What fell due in (afterMs, nowMs] and is not stale: the latest occurrence (one notice even if
// several passed) and the item's snooze.
export function dueSends(reminder: QueueReminder | null, sidekickId: string, reminderId: string, afterMs: number, nowMs: number, phoneZone: string): DueSend[] {
  if (!isEligible(reminder)) {
    return [];
  }
  const freshFromMs = Math.max(afterMs, nowMs - STALE_DUE_MS);
  const sends: DueSend[] = [];
  const occurrenceFloorMs = Math.max(freshFromMs, reminder.doneThroughMs ?? -Infinity);
  const occurrenceMs = latestOccurrence(reminder, occurrenceFloorMs, nowMs, phoneZone);
  if (occurrenceMs !== null) {
    const bookingId = bookingIdentifier(sidekickId, reminderId, "occurrence", occurrenceMs);
    sends.push({ bookingId, kind: "occurrence", dueMs: occurrenceMs, shownMs: occurrenceMs });
  }
  const snoozeMs = reminder.snoozedUntilMs;
  if (snoozeMs !== null && snoozeMs > freshFromMs && snoozeMs <= nowMs) {
    const snoozedFromMs = latestOccurrence(reminder, -8.64e15, snoozeMs, phoneZone) ?? reminder.atMs;
    const bookingId = bookingIdentifier(sidekickId, reminderId, "snooze", snoozeMs);
    sends.push({ bookingId, kind: "snooze", dueMs: snoozeMs, shownMs: snoozedFromMs });
  }
  return sends;
}

// Whether the phone has this one: its identifier was reported, or the reminder is an iOS
// repeating trigger on the phone (iOS fires every occurrence itself).
export function phoneHasIt(bookings: ReportedBooking[], bookingId: string, sidekickId: string, reminderId: string): boolean {
  const repeating = repeatingPrefix(sidekickId, reminderId);
  for (const booking of bookings) {
    if (booking.id === bookingId || booking.id.startsWith(repeating)) {
      return true;
    }
  }
  return false;
}

// The APNs payload: Layout A, the reminder category (Done, Snooze), and the ids the shell's
// buttons read (NotificationPayload in NotificationBooking.swift).
// A Face ID locked Sidekick's push keeps its title and the Sidekick's name and drops the body
// (founder, 2026-12-18; shape agreed with platform-shell 2026-12-19).
export function reminderPushPayload(reminder: QueueReminder, sidekickId: string, reminderId: string, send: DueSend, report: { time_zone: string; locale: string | null; names: Record<string, string> }, locked = false): Record<string, unknown> {
  const alert: Record<string, string> = { title: reminder.title };
  if (!locked) {
    const timeText = formatTimeText(send.shownMs, report.time_zone, report.locale);
    const bodyParts = [timeText];
    if (reminder.notes.length > 0) {
      bodyParts.push(reminder.notes);
    }
    alert.body = bodyParts.join(BODY_SEPARATOR);
  }
  const sidekickName = report.names[sidekickId];
  if (typeof sidekickName === "string" && sidekickName.length > 0) {
    alert.subtitle = sidekickName;
  }
  const interruptionLevel = reminder.level === "active" ? "active" : "time-sensitive";
  return {
    aps: {
      alert,
      sound: "default",
      category: NOTIFICATION_CATEGORY,
      "thread-id": sidekickId,
      "interruption-level": interruptionLevel,
    },
    midasSidekickId: sidekickId,
    midasReminderId: reminderId,
    midasBookingId: send.bookingId,
  };
}

type LatestOp = { value: string | null; deleted: number };

async function latestReminderValue(db: D1Database, row: QueueRow): Promise<string | null> {
  const statement = boundStatement(
    db,
    "SELECT value, deleted FROM ops WHERE user_id = ? AND sidekick_id = ? AND key = ? ORDER BY seq DESC LIMIT 1",
    row.user_id,
    row.sidekick_id,
    row.key,
  );
  const latest = await statement.first<LatestOp>();
  if (latest === null || latest.deleted === 1) {
    return null;
  }
  return latest.value;
}

// Claims an identifier, then sends. The claim (a unique row) comes first, so a second run that
// reaches the same identifier sends nothing.
async function claimAndSend(db: D1Database, env: PushBindings, fetchImpl: FetchLike, row: QueueRow, reminderId: string, send: DueSend, payload: Record<string, unknown>, nowMs: number): Promise<boolean> {
  const nowIso = new Date(nowMs).toISOString();
  const claim = boundStatement(
    db,
    `INSERT INTO reminder_pushes (user_id, booking_id, sidekick_id, reminder_id, kind, due_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, booking_id) DO NOTHING`,
    row.user_id,
    send.bookingId,
    row.sidekick_id,
    reminderId,
    send.kind,
    new Date(send.dueMs).toISOString(),
    nowIso,
  );
  const claimResult = await claim.run();
  if (claimResult.meta.changes !== 1) {
    return false;
  }
  const result = await sendToUserDevices(db, env, row.user_id, payload, fetchImpl, nowMs);
  const delivered = result.startsWith("sent ") && !result.startsWith("sent 0 ") ? 1 : 0;
  const record = boundStatement(db, "UPDATE reminder_pushes SET result = ?, delivered = ? WHERE user_id = ? AND booking_id = ?", result, delivered, row.user_id, send.bookingId);
  await record.run();
  return true;
}

// One queue row now due: send what the phone does not have, then move the row on.
async function processDueRow(db: D1Database, env: PushBindings, fetchImpl: FetchLike, row: QueueRow, nowMs: number, reports: Map<string, ReportRow | null>): Promise<number> {
  if (!reports.has(row.user_id)) {
    reports.set(row.user_id, await readReport(db, row.user_id));
  }
  const report = reports.get(row.user_id) ?? null;
  const phoneZone = report === null ? "UTC" : report.time_zone;
  const reminderId = row.key.slice(REMINDER_KEY_PREFIX.length);
  const valueText = await latestReminderValue(db, row);
  const reminder = parseQueueReminder(valueText);
  const checkedThroughMs = Date.parse(row.checked_through);
  let sentCount = 0;
  // A person whose phone never reported runs an older shell that books everything itself.
  if (report !== null && reminder !== null) {
    const bookings = parseStoredBookings(report.bookings);
    const names = parseStoredNames(report.names);
    const sends = dueSends(reminder, row.sidekick_id, reminderId, checkedThroughMs, nowMs, phoneZone);
    const locked = sends.length > 0 && (await isSidekickLocked(db, row.user_id, row.sidekick_id));
    for (const send of sends) {
      if (phoneHasIt(bookings, send.bookingId, row.sidekick_id, reminderId)) {
        continue;
      }
      const payload = reminderPushPayload(reminder, row.sidekick_id, reminderId, send, { time_zone: report.time_zone, locale: report.locale, names }, locked);
      const didSend = await claimAndSend(db, env, fetchImpl, row, reminderId, send, payload, nowMs);
      sentCount += didSend ? 1 : 0;
    }
  }
  const nowIso = new Date(nowMs).toISOString();
  const nextDue = isoOrNull(nextDueMs(reminder, nowMs, phoneZone));
  const moveOn = boundStatement(
    db,
    "UPDATE reminder_queue SET next_due_at = ?, checked_through = ?, updated_at = ? WHERE user_id = ? AND sidekick_id = ? AND key = ?",
    nextDue,
    nowIso,
    nowIso,
    row.user_id,
    row.sidekick_id,
    row.key,
  );
  await moveOn.run();
  return sentCount;
}

export type QueueRunResult = { ingested: number; due: number; sent: number; failed: number };

// The minute cron: read new ops, then send what is due. One row failing never stops the others.
export async function runReminderQueue(env: PushBindings, nowMs: number, fetchImpl: FetchLike = pushFetchFromEnv(env)): Promise<QueueRunResult> {
  const db = env.DB;
  const ingested = await ingestReminderOps(db, nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const dueStatement = boundStatement(
    db,
    "SELECT user_id, sidekick_id, key, checked_through FROM reminder_queue WHERE next_due_at IS NOT NULL AND next_due_at <= ? ORDER BY next_due_at LIMIT ?",
    nowIso,
    DUE_ROWS_PER_RUN,
  );
  const dueResult = await dueStatement.all<QueueRow>();
  const reports = new Map<string, ReportRow | null>();
  let sent = 0;
  let failed = 0;
  for (const row of dueResult.results) {
    try {
      sent += await processDueRow(db, env, fetchImpl, row, nowMs, reports);
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`reminder queue ${row.user_id} ${row.sidekick_id} ${row.key} failed: ${message}`);
    }
  }
  return { ingested, due: dueResult.results.length, sent, failed };
}

// Mounted at /push/reminders (index.ts), before /push.
export const reminderQueueRoutes = new Hono<{ Bindings: PushBindings; Variables: { userId: string } }>();
reminderQueueRoutes.use("*", requireSession);
reminderQueueRoutes.post("/booked", handleBookedReport);
