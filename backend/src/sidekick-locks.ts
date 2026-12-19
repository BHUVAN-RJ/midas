import { Hono } from "hono";
import type { Context } from "hono";
import { requireSession } from "./auth";
import { boundStatement, readJsonBody } from "./shared-helpers";
import { assignedSidekickIds } from "./sidekicks";

// Face ID lock per Sidekick, the server's side (founder, 2026-12-18; staging round brief section 3;
// shape agreed between platform-shell and reminder-queue, 2026-12-19).
// PUT /me/sidekick-locks { locked: [ids] }: the full set, replacing the last one. GET answers the
// same { locked: [...] }: sorted, deduped, only Sidekicks the person has.
// A locked Sidekick: every server push for it keeps its title and the Sidekick's name and drops
// the body text; connector (Claude) calls into it are refused with "sidekick is locked" (a
// connector cannot pass Face ID). Record sync is unaffected.

export const SIDEKICK_LOCKED = "sidekick is locked";
const MAX_LOCKED = 200;

type LockBindings = { DB: D1Database };
type LockEnv = { Bindings: LockBindings; Variables: { userId: string } };

export async function isSidekickLocked(db: D1Database, userId: string, sidekickId: string): Promise<boolean> {
  const statement = boundStatement(db, "SELECT locked FROM sidekick_locks WHERE user_id = ? AND sidekick_id = ?", userId, sidekickId);
  const row = await statement.first<{ locked: number }>();
  return row !== null && row.locked === 1;
}

export async function lockedSidekickIds(db: D1Database, userId: string): Promise<string[]> {
  const statement = boundStatement(db, "SELECT sidekick_id FROM sidekick_locks WHERE user_id = ? AND locked = 1 ORDER BY sidekick_id", userId);
  const result = await statement.all<{ sidekick_id: string }>();
  const ids: string[] = [];
  for (const row of result.results) {
    ids.push(row.sidekick_id);
  }
  return ids;
}

// The requested ids, or null when the body is not { locked: [strings] }.
function requestedIds(body: Record<string, unknown>): string[] | null {
  const locked = body.locked;
  if (!Array.isArray(locked) || locked.length > MAX_LOCKED) {
    return null;
  }
  const ids: string[] = [];
  for (const entry of locked) {
    if (typeof entry !== "string") {
      return null;
    }
    ids.push(entry);
  }
  return ids;
}

// Stores the full set: the person's Sidekicks among the ids are locked, every other lock is lifted.
export async function replaceLocks(db: D1Database, userId: string, requested: string[], nowIso: string): Promise<string[]> {
  const assigned = new Set(await assignedSidekickIds(db, userId));
  const keep = new Set<string>();
  for (const sidekickId of requested) {
    if (assigned.has(sidekickId)) {
      keep.add(sidekickId);
    }
  }
  const lockedIds = Array.from(keep);
  lockedIds.sort();
  const statements: D1PreparedStatement[] = [];
  const liftOthers = boundStatement(
    db,
    "UPDATE sidekick_locks SET locked = 0, updated_at = ? WHERE user_id = ? AND locked = 1 AND sidekick_id NOT IN (SELECT value FROM json_each(?))",
    nowIso,
    userId,
    JSON.stringify(lockedIds),
  );
  statements.push(liftOthers);
  for (const sidekickId of lockedIds) {
    const lock = boundStatement(
      db,
      `INSERT INTO sidekick_locks (user_id, sidekick_id, locked, updated_at) VALUES (?, ?, 1, ?)
       ON CONFLICT(user_id, sidekick_id) DO UPDATE SET locked = 1, updated_at = excluded.updated_at`,
      userId,
      sidekickId,
      nowIso,
    );
    statements.push(lock);
  }
  await db.batch(statements);
  return lockedIds;
}

async function handlePutLocks(c: Context<LockEnv>) {
  const body = await readJsonBody(c);
  const requested = requestedIds(body);
  if (requested === null) {
    return c.json({ error: "locked must be a list of Sidekick ids" }, 400);
  }
  const nowIso = new Date().toISOString();
  const locked = await replaceLocks(c.env.DB, c.get("userId"), requested, nowIso);
  return c.json({ locked });
}

async function handleGetLocks(c: Context<LockEnv>) {
  const locked = await lockedSidekickIds(c.env.DB, c.get("userId"));
  return c.json({ locked });
}

export const sidekickLockRoutes = new Hono<LockEnv>();
sidekickLockRoutes.use("*", requireSession);
sidekickLockRoutes.put("/sidekick-locks", handlePutLocks);
sidekickLockRoutes.get("/sidekick-locks", handleGetLocks);
