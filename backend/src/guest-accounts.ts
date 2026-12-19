import { findPersonObjects, hasReminderQueueTables, personReportIds, personRowStatements, removePersonObjects } from "./account-deletion";
import type { DeletionBindings } from "./account-deletion";
import { boundStatement } from "./shared-helpers";

// Guest accounts (first run, edit first; founder, 2026-11-28, docs/briefs/first-run-edit-first.md
// section 3). A new install gets a server account with no passkey from its first second, so its
// first edit is a real repair on its own Reminders. Saving a passkey turns that same account into
// a normal one (auth.ts, /auth/guest/register). Sign In with an existing passkey discards it: the
// person's own account has its own Reminders, no merge.
//
// No new column: a guest is an account whose name carries GUEST_NAME_PREFIX and that has no
// passkey. A person can never choose a name with that prefix (auth.ts cleanName refuses it).

export const GUEST_NAME_PREFIX = "~guest-";

type GuestRow = { name: string; passkey_count: number };

export function guestNameFor(userId: string): string {
  return `${GUEST_NAME_PREFIX}${userId}`;
}

export function isGuestName(name: string): boolean {
  return name.startsWith(GUEST_NAME_PREFIX);
}

// True only for an account that is still a guest: the reserved name and no passkey. A saved
// account (passkey attached, name chosen) is never a guest again.
export async function isGuestAccount(db: D1Database, userId: string): Promise<boolean> {
  const statement = boundStatement(db, "SELECT users.name AS name, (SELECT COUNT(*) FROM passkeys WHERE passkeys.user_id = users.id) AS passkey_count FROM users WHERE users.id = ?", userId);
  const row = await statement.first<GuestRow>();
  if (row === null) {
    return false;
  }
  return isGuestName(row.name) && row.passkey_count === 0;
}

// Everything the guest has, gone: its R2 objects (a repaired copy of a Sidekick, Edit screenshots),
// then its rows in one batch, the same lists Delete Account uses. Refuses anything that is not a
// guest, so a real account can never be removed here. Returns whether it removed anything.
export async function discardGuestAccount(env: DeletionBindings, userId: string): Promise<boolean> {
  const stillGuest = await isGuestAccount(env.DB, userId);
  if (!stillGuest) {
    return false;
  }
  const reportIds = await personReportIds(env.DB, userId);
  // A guest never reached Make's founder inbox with files of its own: no founder copies to find
  const objects = await findPersonObjects(env, userId, null, reportIds);
  await removePersonObjects(env, objects);
  // A guest's reminders reach the reminder queue too (0026), so its rows go with the guest.
  const withReminderQueue = await hasReminderQueueTables(env.DB);
  const labelled = personRowStatements(env.DB, userId, false, withReminderQueue);
  const statements = labelled.map(statementOf);
  await env.DB.batch(statements);
  return true;
}

function statementOf(labelled: { statement: D1PreparedStatement }): D1PreparedStatement {
  return labelled.statement;
}

/* ---------- Guest limits (founder, 2026-11-28, docs/PRODUCT.md "Guest accounts before the passkey") ---------- */

// The first-run playground is Reminders only, and a guest gets at most 5 repairs before it saves
// its passkey. A saved account is never limited here.
export const GUEST_REPAIR_SIDEKICK_ID = "reminders";
export const GUEST_REPAIR_LIMIT = 5;
export const GUEST_REMINDERS_ONLY_TEXT = "Only Reminders while you try Midas.";
export const GUEST_REPAIR_LIMIT_TEXT = "Save your account to keep editing.";

export type GuestRepairRefusal = {
  status: 403;
  error: string;
  reason: "guest-reminders-only" | "guest-repair-limit";
};

type CountRow = { count: number };

// Null when this account may file a new repair on this Sidekick; else why not. Counts every repair
// the guest has filed (the repair layer's and jess's), so a sixth is refused whichever way it comes.
export async function guestRepairRefusal(db: D1Database, userId: string, sidekickId: string): Promise<GuestRepairRefusal | null> {
  const stillGuest = await isGuestAccount(db, userId);
  if (!stillGuest) {
    return null;
  }
  if (sidekickId !== GUEST_REPAIR_SIDEKICK_ID) {
    return { status: 403, error: GUEST_REMINDERS_ONLY_TEXT, reason: "guest-reminders-only" };
  }
  const countStatement = boundStatement(db, "SELECT COUNT(*) AS count FROM repair_reports WHERE user_id = ?", userId);
  const counted = await countStatement.first<CountRow>();
  const filed = counted === null ? 0 : Number(counted.count);
  if (filed >= GUEST_REPAIR_LIMIT) {
    return { status: 403, error: GUEST_REPAIR_LIMIT_TEXT, reason: "guest-repair-limit" };
  }
  return null;
}

// Guest creation: at most 10 per client IP in 24 hours (migration 0019, guest_signups). Only a
// SHA-256 of the IP is stored, and the daily cron forgets it after the window.
export const GUEST_SIGNUPS_PER_IP = 10;
export const GUEST_SIGNUP_WINDOW_MS = 24 * 60 * 60 * 1000;
export const GUEST_SIGNUP_LIMIT_TEXT = "Too many new accounts. Try again tomorrow.";

export async function hashClientIp(clientIp: string): Promise<string> {
  const encoded = new TextEncoder().encode(`guest-signup:${clientIp}`);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  const bytes = Array.from(new Uint8Array(digest));
  const hexParts = bytes.map(byteToHex);
  return hexParts.join("");
}

function byteToHex(byte: number): string {
  return byte.toString(16).padStart(2, "0");
}

// True when this IP hash already made the limit's worth of guests inside the window.
export async function guestSignupLimitReached(db: D1Database, ipHash: string, nowMs: number): Promise<boolean> {
  const windowStartIso = new Date(nowMs - GUEST_SIGNUP_WINDOW_MS).toISOString();
  const countStatement = boundStatement(db, "SELECT COUNT(*) AS count FROM guest_signups WHERE ip_hash = ? AND created_at > ?", ipHash, windowStartIso);
  const counted = await countStatement.first<CountRow>();
  const made = counted === null ? 0 : Number(counted.count);
  return made >= GUEST_SIGNUPS_PER_IP;
}

// Written in the same batch as the guest account itself.
export function guestSignupStatement(db: D1Database, ipHash: string, createdAtIso: string): D1PreparedStatement {
  return boundStatement(db, "INSERT INTO guest_signups (id, ip_hash, created_at) VALUES (?, ?, ?)", crypto.randomUUID(), ipHash, createdAtIso);
}

/* ---------- Cleanup (daily cron) ---------- */

// A guest never saved and made more than 7 days ago is removed, at most GUEST_CLEANUP_BATCH a run
// (the oldest first; the next day's run takes the rest). discardGuestAccount checks each one is
// still a guest, so a saved account is never removed.
export const GUEST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const GUEST_CLEANUP_BATCH = 200;

type StaleGuestRow = { id: string };

export type GuestCleanupResult = { removed: number; failed: number; forgottenIps: number };

export async function removeStaleGuests(env: DeletionBindings, nowMs: number, batchLimit = GUEST_CLEANUP_BATCH): Promise<GuestCleanupResult> {
  const cutoffIso = new Date(nowMs - GUEST_MAX_AGE_MS).toISOString();
  // substr, not LIKE: "_" would be a wildcard. The passkey check is repeated by discardGuestAccount.
  const staleStatement = boundStatement(
    env.DB,
    `SELECT users.id AS id FROM users
     WHERE substr(users.name, 1, ?) = ? AND users.created_at < ?
       AND NOT EXISTS (SELECT 1 FROM passkeys WHERE passkeys.user_id = users.id)
     ORDER BY users.created_at LIMIT ?`,
    GUEST_NAME_PREFIX.length,
    GUEST_NAME_PREFIX,
    cutoffIso,
    batchLimit,
  );
  const stale = await staleStatement.all<StaleGuestRow>();
  let removed = 0;
  let failed = 0;
  for (const row of stale.results) {
    try {
      const wasRemoved = await discardGuestAccount(env, row.id);
      if (wasRemoved) {
        removed += 1;
      }
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      console.error(`guest cleanup for ${row.id} failed: ${message}`);
    }
  }
  const forgottenIps = await forgetOldSignupIps(env.DB, nowMs);
  console.log(JSON.stringify({ event: "guest-cleanup", removed, failed, forgottenIps }));
  return { removed, failed, forgottenIps };
}

// The IP hash is needed only inside the 24 hour window; after it the row keeps just its time.
async function forgetOldSignupIps(db: D1Database, nowMs: number): Promise<number> {
  const windowStartIso = new Date(nowMs - GUEST_SIGNUP_WINDOW_MS).toISOString();
  const forget = boundStatement(db, "UPDATE guest_signups SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at <= ?", windowStartIso);
  const result = await forget.run();
  return Number(result.meta?.changes ?? 0);
}
