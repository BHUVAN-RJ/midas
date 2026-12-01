// Pure helpers for the database scripts (assign, backup), kept apart from the wrangler calls so
// they can be tested. `wrangler d1 execute --command` takes no bound parameters, so values are
// quoted here, and only after they pass the same checks the routes use.

const SIDEKICK_ID_PATTERN = /^[a-z0-9-]{1,40}$/;
const MAX_NAME_LENGTH = 50;

// A SQL string literal: single quotes doubled. Refuses control characters outright.
export function sqlLiteral(text) {
  if (typeof text !== "string" || /[\u0000-\u001f]/.test(text)) {
    throw new Error("value cannot be used in SQL");
  }
  const escapedText = text.replaceAll("'", "''");
  return `'${escapedText}'`;
}

export function checkAssignArgs(userName, sidekickId) {
  const problems = [];
  const trimmedName = typeof userName === "string" ? userName.trim() : "";
  if (trimmedName.length === 0 || trimmedName.length > MAX_NAME_LENGTH) {
    problems.push(`name must be 1 to ${MAX_NAME_LENGTH} characters`);
  }
  if (!SIDEKICK_ID_PATTERN.test(sidekickId ?? "")) {
    problems.push("sidekick id must be lowercase letters, digits and dashes");
  }
  return problems;
}

// Names are unique regardless of case (migration 0002), so this finds at most one user.
export function findUserSql(userName) {
  const nameLiteral = sqlLiteral(userName.trim());
  return `SELECT id, name FROM users WHERE name = ${nameLiteral} COLLATE NOCASE`;
}

// Insert only. Assigning a Sidekick the user already has changes nothing.
export function assignmentSql(userId, sidekickId, assignedAt) {
  const userLiteral = sqlLiteral(userId);
  const sidekickLiteral = sqlLiteral(sidekickId);
  const timeLiteral = sqlLiteral(assignedAt.toISOString());
  return `INSERT OR IGNORE INTO assignments (user_id, sidekick_id, assigned_at) VALUES (${userLiteral}, ${sidekickLiteral}, ${timeLiteral})`;
}

// Gives every user a Sidekick (jess for everyone, founder 2026-10-22). Insert only: a user who
// already has it keeps their row.
export function assignToEveryoneSql(sidekickId, assignedAt) {
  const sidekickLiteral = sqlLiteral(sidekickId);
  const timeLiteral = sqlLiteral(assignedAt.toISOString());
  return `INSERT OR IGNORE INTO assignments (user_id, sidekick_id, assigned_at) SELECT id, ${sidekickLiteral}, ${timeLiteral} FROM users`;
}

// How many users there are, how many have the Sidekick on their home, and how many deleted it
// (build 22: deleting sets removed_at and keeps the row, so INSERT OR IGNORE never gives it back).
export function assignmentCountsSql(sidekickId) {
  const sidekickLiteral = sqlLiteral(sidekickId);
  return `SELECT (SELECT COUNT(*) FROM users) AS users, COUNT(CASE WHEN removed_at IS NULL THEN 1 END) AS active, COUNT(removed_at) AS removed FROM assignments WHERE sidekick_id = ${sidekickLiteral}`;
}

// Every account but guests (names starting "~guest-", src/guest-accounts.ts GUEST_NAME_PREFIX)
// gets the Sidekick (founder, 2026-11-29 answer 4, staging): a new row, or a row the person deleted
// comes back (removed_at cleared, placed at the end like a new one, as make.ts does for a rebuilt
// Sidekick). A row already on the home keeps its place.
export const GUEST_NAME_LIKE = "~guest-%";

export function assignToEveryoneButGuestsSql(sidekickId, assignedAt) {
  const sidekickLiteral = sqlLiteral(sidekickId);
  const timeLiteral = sqlLiteral(assignedAt.toISOString());
  const guestLiteral = sqlLiteral(GUEST_NAME_LIKE);
  return `INSERT INTO assignments (user_id, sidekick_id, assigned_at) SELECT id, ${sidekickLiteral}, ${timeLiteral} FROM users WHERE name NOT LIKE ${guestLiteral} ON CONFLICT(user_id, sidekick_id) DO UPDATE SET removed_at = NULL, assigned_at = excluded.assigned_at WHERE assignments.removed_at IS NOT NULL`;
}

// Accounts but guests, how many of them have the Sidekick on their home, and how many guests have it
export function assignmentCountsButGuestsSql(sidekickId) {
  const sidekickLiteral = sqlLiteral(sidekickId);
  const guestLiteral = sqlLiteral(GUEST_NAME_LIKE);
  const accounts = `(SELECT COUNT(*) FROM users WHERE name NOT LIKE ${guestLiteral}) AS accounts`;
  const active = `(SELECT COUNT(*) FROM assignments JOIN users ON users.id = assignments.user_id WHERE assignments.sidekick_id = ${sidekickLiteral} AND assignments.removed_at IS NULL AND users.name NOT LIKE ${guestLiteral}) AS active`;
  const guests = `(SELECT COUNT(*) FROM assignments JOIN users ON users.id = assignments.user_id WHERE assignments.sidekick_id = ${sidekickLiteral} AND assignments.removed_at IS NULL AND users.name LIKE ${guestLiteral}) AS guests`;
  return `SELECT ${accounts}, ${active}, ${guests}`;
}

// Rows from `wrangler d1 execute --json` output: an array with one result set per statement.
export function rowsFromWranglerJson(outputText) {
  const resultSets = JSON.parse(outputText);
  const firstResultSet = resultSets[0] ?? {};
  return firstResultSet.results ?? [];
}

// "live-midas-20261011T090000Z.sql": sorts by time, names the environment and database.
export function backupFileName(environment, takenAt) {
  const isoTime = takenAt.toISOString();
  const withoutSeparators = isoTime.replace(/[-:]/g, "");
  const timestamp = withoutSeparators.replace(/\.\d+Z$/, "Z");
  return `${environment.name}-${environment.database}-${timestamp}.sql`;
}
