import type { Json, ToolRecord } from "./tool-runner";
import { boundStatement } from "./shared-helpers";

// Sidekicks in Claude (founder, 2026-12-03; connector plan 4.1 and VERIFY FIXES major 5). The
// records a Sidekick's tools.js sees when it runs on the server: exactly what the phone's
// store.query(sidekickId:, keyPrefix: "") holds for that user.
//   - personal records: the latest op per key of this user and Sidekick, writes only;
//   - for each space of this Sidekick the user is in now, "space:<spaceId>" = { me, role, name },
//     the record the shell writes from /spaces/pull without an op (SpaceMembership.recordValue);
//   - that space's shared records, the latest space_op per key, as "~<spaceId>/<key>".
// Every query is scoped by the user id the caller got from the token, never from tool input.

export const MAX_RECORD_KEYS = 5000;
export const MAX_RECORD_BYTES = 4 * 1024 * 1024;
const SPACE_INFO_KEY = "space:info";
const MEMBERSHIP_PREFIX = "space:";

export type CurrentRecords = { records: ToolRecord[] } | { problem: string };

type KeyValueRow = { key: string; value: string | null };
type MembershipRow = { id: string; person_id: string; role: string };

const textEncoder = new TextEncoder();

// The latest op per key, writes only (a key whose latest op is a delete is gone), as on the phone
async function personalRows(db: D1Database, userId: string, sidekickId: string): Promise<KeyValueRow[]> {
  const statement = boundStatement(
    db,
    `SELECT o.key, o.value FROM ops o
     JOIN (SELECT key, MAX(seq) AS seq FROM ops WHERE user_id = ? AND sidekick_id = ? GROUP BY key) latest ON latest.seq = o.seq
     WHERE o.deleted = 0 ORDER BY o.key`,
    userId,
    sidekickId,
  );
  const result = await statement.all<KeyValueRow>();
  return result.results;
}

// The spaces of this Sidekick the user is in now (not left, not removed)
async function membershipRows(db: D1Database, userId: string, sidekickId: string): Promise<MembershipRow[]> {
  const statement = boundStatement(
    db,
    `SELECT s.id, p.person_id, p.role FROM spaces s JOIN space_people p ON p.space_id = s.id
     WHERE p.user_id = ? AND s.sidekick_id = ? AND p.left_at IS NULL AND p.removed_at IS NULL
     ORDER BY s.created_at, s.id`,
    userId,
    sidekickId,
  );
  const result = await statement.all<MembershipRow>();
  return result.results;
}

async function spaceRows(db: D1Database, spaceId: string): Promise<KeyValueRow[]> {
  const statement = boundStatement(
    db,
    `SELECT o.key, o.value FROM space_ops o
     JOIN (SELECT key, MAX(seq) AS seq FROM space_ops WHERE space_id = ? GROUP BY key) latest ON latest.seq = o.seq
     WHERE o.deleted = 0 ORDER BY o.key`,
    spaceId,
  );
  const result = await statement.all<KeyValueRow>();
  return result.results;
}

// The space's name, from its space:info record, as /spaces/pull gives it
function spaceNameFrom(rows: KeyValueRow[]): string | null {
  for (const row of rows) {
    if (row.key !== SPACE_INFO_KEY || row.value === null) {
      continue;
    }
    const info = JSON.parse(row.value) as { name?: unknown };
    return typeof info.name === "string" ? info.name : null;
  }
  return null;
}

// What the page reads under "space:<id>": { me, role } plus name when the space has one
function membershipValue(membership: MembershipRow, name: string | null): { [key: string]: Json } {
  const value: { [key: string]: Json } = { me: membership.person_id, role: membership.role };
  if (name !== null) {
    value.name = name;
  }
  return value;
}

function compareRecordKeys(first: ToolRecord, second: ToolRecord): number {
  if (first.key < second.key) {
    return -1;
  }
  return first.key > second.key ? 1 : 0;
}

// Keys the server derives itself: a personal op can never stand in for them
function isServerDerivedKey(key: string): boolean {
  return key.startsWith("~") || key.startsWith(MEMBERSHIP_PREFIX + "sp_");
}

export async function currentRecords(db: D1Database, userId: string, sidekickId: string): Promise<CurrentRecords> {
  const records: ToolRecord[] = [];
  let totalBytes = 0;
  const personal = await personalRows(db, userId, sidekickId);
  for (const row of personal) {
    if (row.value === null || isServerDerivedKey(row.key)) {
      continue;
    }
    totalBytes += textEncoder.encode(row.value).length;
    records.push({ key: row.key, value: JSON.parse(row.value) });
  }
  const memberships = await membershipRows(db, userId, sidekickId);
  for (const membership of memberships) {
    const shared = await spaceRows(db, membership.id);
    const name = spaceNameFrom(shared);
    records.push({ key: MEMBERSHIP_PREFIX + membership.id, value: membershipValue(membership, name) });
    for (const row of shared) {
      if (row.value === null) {
        continue;
      }
      totalBytes += textEncoder.encode(row.value).length;
      records.push({ key: `~${membership.id}/${row.key}`, value: JSON.parse(row.value) });
    }
  }
  // The phone has no such cap; staging data is far below it (connector plan 4.1)
  if (records.length > MAX_RECORD_KEYS || totalBytes > MAX_RECORD_BYTES) {
    return { problem: "too many records" };
  }
  records.sort(compareRecordKeys);
  return { records };
}
