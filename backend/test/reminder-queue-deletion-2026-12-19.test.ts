import { describe, expect, it } from "vitest";
import { hasReminderQueueTables, personRowStatements } from "../src/account-deletion";
import type { DeletionBindings } from "../src/account-deletion";
import { GUEST_NAME_PREFIX, discardGuestAccount } from "../src/guest-accounts";
import { makeMigratedD1 } from "../test/helpers/migrated-d1";

// Deletion removes the person's rows for real (founder, 2026-11-02, docs/PRODUCT.md "Carrying out a
// deletion"; App Store 5.1.1(v)), including the tables the staging round added (PRODUCT.md "Plan
// additions, 2026-12-18/19": server reminder queue, Face ID lock): reminder_phone_reports,
// reminder_queue, reminder_pushes, sidekick_locks. A discarded guest's rows go the same way.

const NEW_TABLES = ["reminder_phone_reports", "reminder_queue", "reminder_pushes", "sidekick_locks"];
const GUEST = "u-guest-1";
const KEEPER = "u-keeper";

// An empty R2 stand-in: the guest has no objects.
function emptyBucket() {
  async function listObjects() {
    return { objects: [], delimitedPrefixes: [], truncated: false };
  }
  async function deleteKeys() {}
  return { list: listObjects, delete: deleteKeys };
}

function seedNewTables(db: ReturnType<typeof makeMigratedD1>, userId: string) {
  db.execute("INSERT INTO reminder_phone_reports (user_id, time_zone, locale, names, bookings, reported_at) VALUES (?, 'UTC', NULL, '{}', '[]', 'then')", userId);
  db.execute("INSERT INTO reminder_queue (user_id, sidekick_id, key, next_due_at, checked_through, source_seq, updated_at) VALUES (?, 'reminders', 'reminder:a', NULL, 'then', 1, 'then')", userId);
  db.execute("INSERT INTO reminder_pushes (user_id, booking_id, sidekick_id, reminder_id, kind, due_at, created_at) VALUES (?, 'reminder|reminders|a|occurrence|1', 'reminders', 'a', 'occurrence', 'then', 'then')", userId);
  db.execute("INSERT INTO sidekick_locks (user_id, sidekick_id, locked, updated_at) VALUES (?, 'journal', 1, 'then')", userId);
}

function countsOf(db: ReturnType<typeof makeMigratedD1>, userId: string): number[] {
  const counts: number[] = [];
  for (const table of NEW_TABLES) {
    const rows = db.query(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`, userId);
    counts.push(Number(rows[0].count));
  }
  return counts;
}

function namesOf(labelled: Array<{ name: string }>): string[] {
  const names: string[] = [];
  for (const entry of labelled) {
    names.push(entry.name);
  }
  return names;
}

describe("account deletion covers the reminder queue and lock tables", () => {
  it("the migrated database has all four tables, and the deletion lists them only when it does", async () => {
    const db = makeMigratedD1();
    expect(await hasReminderQueueTables(db as unknown as D1Database)).toBe(true);
    const withTables = namesOf(personRowStatements(db as unknown as D1Database, "u-x", false, true));
    for (const table of NEW_TABLES) {
      expect(withTables).toContain(table);
    }
    expect(withTables[withTables.length - 1]).toBe("users");
    const withoutTables = namesOf(personRowStatements(db as unknown as D1Database, "u-x", false, false));
    for (const table of NEW_TABLES) {
      expect(withoutTables).not.toContain(table);
    }
  });

  it("a discarded guest's rows in the four tables go; another person's stay", async () => {
    const db = makeMigratedD1();
    db.execute("INSERT INTO users (id, name, created_at) VALUES (?, ?, 'then')", GUEST, `${GUEST_NAME_PREFIX}abc`);
    db.execute("INSERT INTO users (id, name, created_at) VALUES (?, 'Keeper', 'then')", KEEPER);
    seedNewTables(db, GUEST);
    seedNewTables(db, KEEPER);
    const env = { DB: db, BUNDLES: emptyBucket(), FILES: emptyBucket() };
    const removed = await discardGuestAccount(env as unknown as DeletionBindings, GUEST);
    expect(removed).toBe(true);
    expect(countsOf(db, GUEST)).toEqual([0, 0, 0, 0]);
    expect(countsOf(db, KEEPER)).toEqual([1, 1, 1, 1]);
  });
});
