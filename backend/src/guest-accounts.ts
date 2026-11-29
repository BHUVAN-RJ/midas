import { findPersonObjects, personReportIds, personRowStatements, removePersonObjects } from "./account-deletion";
import type { DeletionBindings } from "./account-deletion";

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

function boundStatement(db: D1Database, sql: string, ...params: unknown[]): D1PreparedStatement {
  const prepared = db.prepare(sql);
  return prepared.bind(...params);
}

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
  const labelled = personRowStatements(env.DB, userId);
  const statements = labelled.map(statementOf);
  await env.DB.batch(statements);
  return true;
}

function statementOf(labelled: { statement: D1PreparedStatement }): D1PreparedStatement {
  return labelled.statement;
}
