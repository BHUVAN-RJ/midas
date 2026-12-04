import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { makeFakeR2 } from "./fake-r2";
import { makeMigratedD1 } from "./migrated-d1";

// Shared set-up for the Sidekicks in Claude run tests (founder, 2026-12-03): a migrated D1, a
// fake R2 holding real Sidekicks from sidekicks/<id>/ (manifest.json and tools.js exactly as
// deployed) or a small test Sidekick, users with sessions, and assignments.

const SIDEKICKS_DIRECTORY = fileURLToPath(new URL("../../../sidekicks/", import.meta.url));

export const FIXED_VERSION = "v1";

export type ConnectorTestEnv = ReturnType<typeof makeConnectorEnv>;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// The R2 objects of one deployed version with tools.js beside it, as deploy-sidekick.mjs writes them
function bundleObjects(sidekickId: string, version: string, manifestText: string, toolsText: string): Record<string, string> {
  const pointer = { version, scriptHashes: [], tools: "tools.js" };
  return {
    [`sidekicks/${sidekickId}/current.json`]: JSON.stringify(pointer),
    [`sidekicks/${sidekickId}/${version}/manifest.json`]: manifestText,
    [`sidekicks/${sidekickId}/${version}/tools.js`]: toolsText,
    [`sidekicks/${sidekickId}/${version}/index.html`]: "<!doctype html><title>page</title>",
  };
}

// A real Sidekick from the repo, as deployed
export function realSidekickObjects(sidekickId: string, version = FIXED_VERSION): Record<string, string> {
  const manifestText = readFileSync(`${SIDEKICKS_DIRECTORY}${sidekickId}/manifest.json`, "utf8");
  const toolsText = readFileSync(`${SIDEKICKS_DIRECTORY}${sidekickId}/tools.js`, "utf8");
  return bundleObjects(sidekickId, version, manifestText, toolsText);
}

// A made-up Sidekick for behaviour real ones cannot show on demand
export function testSidekickObjects(sidekickId: string, manifest: Record<string, unknown>, toolsText: string, version = FIXED_VERSION): Record<string, string> {
  return bundleObjects(sidekickId, version, JSON.stringify(manifest), toolsText);
}

export function makeConnectorEnv(seed: Record<string, string>) {
  return {
    DB: makeMigratedD1(),
    BUNDLES: makeFakeR2(seed),
    FILES: makeFakeR2(),
  };
}

// A user with a session token, as the sync tests make them
export function addUser(env: ConnectorTestEnv, userId: string): string {
  const token = `token-${userId}`;
  env.DB.execute("INSERT OR IGNORE INTO users (id, name, created_at) VALUES (?, ?, 'then')", userId, userId);
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'then', ?)", sha256Hex(token), userId, Date.now() + 3600000);
  return token;
}

export function assign(env: ConnectorTestEnv, userId: string, sidekickId: string): void {
  env.DB.execute("INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, ?, '2026-12-01T00:00:00.000Z')", userId, sidekickId);
}

// A personal record as if the phone had pushed it
let seededOpCount = 0;
export function seedRecord(env: ConnectorTestEnv, userId: string, sidekickId: string, key: string, value: unknown): void {
  seededOpCount += 1;
  const opId = `seed-${String(seededOpCount).padStart(8, "0")}`;
  env.DB.execute(
    "INSERT INTO ops (op_id, user_id, sidekick_id, key, value, deleted, client_time, received_at) VALUES (?, ?, ?, ?, ?, 0, NULL, '2026-12-01T00:00:00.000Z')",
    opId,
    userId,
    sidekickId,
    key,
    JSON.stringify(value),
  );
}

export function opRows(env: ConnectorTestEnv, userId: string): Array<Record<string, unknown>> {
  return env.DB.query("SELECT op_id, user_id, sidekick_id, key, value, deleted FROM ops WHERE user_id = ? ORDER BY seq", userId);
}
