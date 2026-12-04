import { Hono } from "hono";
import type { Context } from "hono";
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { requireSession } from "./auth";
import { boundStatement } from "./shared-helpers";

// Sidekicks in Claude (founder, 2026-12-03; docs/PRODUCT.md "Plan additions, 2026-12-03: Sidekicks
// in Claude"): one D1 row per Allow, so Settings can list and disconnect without scanning KV, and so
// every MCP call can check the connection is still live with one D1 read.
//   GET    /account/connectors           the person's live connections (name, when made, last used)
//   DELETE /account/connectors/:grantId  disconnects one at once
// Delete Account (account.ts) disconnects every one at once.
//
// The row's grant_id is the OAuth library's own grant id (taken from the code at Allow), so a
// revoke here reaches the same grant in KV. The D1 row is the source of truth for "live": KV can
// be stale or unreachable, D1 is checked on every call. Nothing is ever deleted here (no-data-loss
// rail): a disconnect sets revoked_at. Account deletion removes the rows (account-deletion.ts).

// Only the bindings this file uses. OAUTH_PROVIDER is set by the OAuth library on requests it
// routes (CONNECTOR on); without it the KV side is skipped and the D1 revoke still cuts access.
export type ConnectorGrantBindings = {
  DB: D1Database;
  CONNECTOR?: string;
  OAUTH_PROVIDER?: OAuthHelpers;
};

type GrantVariables = { userId: string };
type GrantEnv = { Bindings: ConnectorGrantBindings; Variables: GrantVariables };
type GrantContext = Context<GrantEnv>;

// An Allow whose code was never exchanged has no use; after this long it is not listed.
export const UNUSED_GRANT_LISTED_MS = 10 * 60 * 1000;
const GRANT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function isConnectorOn(env: { CONNECTOR?: string }): boolean {
  return env.CONNECTOR === "on";
}

// Live: the row exists, is the user's (when given), is not revoked, and the user has not asked to
// delete their account. Any of those failing means the next MCP call answers 401.
export async function isGrantLive(db: D1Database, grantId: string, userId?: string): Promise<boolean> {
  if (typeof grantId !== "string" || grantId.length === 0) {
    return false;
  }
  const statement = boundStatement(
    db,
    `SELECT g.user_id AS user_id FROM connector_grants g
     JOIN users u ON u.id = g.user_id
     WHERE g.grant_id = ? AND g.revoked_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM account_deletion_requests r WHERE r.user_id = g.user_id)`,
    grantId,
  );
  const row = await statement.first<{ user_id: string }>();
  if (row === null) {
    return false;
  }
  return userId === undefined || row.user_id === userId;
}

export async function markGrantUsed(db: D1Database, grantId: string, nowIso: string): Promise<void> {
  const statement = boundStatement(db, "UPDATE connector_grants SET last_used_at = ? WHERE grant_id = ?", nowIso, grantId);
  await statement.run();
}

export type NewGrant = { grantId: string; userId: string; clientId: string; clientName: string; nowIso: string };

// The Allow's row, in one batch with the mirror of the library's revokeExistingGrants: the same
// person's earlier grants for the same client are revoked in KV by the library, here in D1.
export async function recordGrant(db: D1Database, grant: NewGrant): Promise<void> {
  const revokeEarlier = boundStatement(
    db,
    "UPDATE connector_grants SET revoked_at = ? WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL",
    grant.nowIso,
    grant.userId,
    grant.clientId,
  );
  const insertGrant = boundStatement(
    db,
    "INSERT INTO connector_grants (grant_id, user_id, client_id, client_name, created_at) VALUES (?, ?, ?, ?, ?)",
    grant.grantId,
    grant.userId,
    grant.clientId,
    grant.clientName,
    grant.nowIso,
  );
  await db.batch([revokeEarlier, insertGrant]);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// KV side of a revoke. A failure is logged, never thrown: D1 already cut access.
async function revokeInKv(env: ConnectorGrantBindings, grantId: string, userId: string): Promise<void> {
  const helpers = env.OAUTH_PROVIDER;
  if (helpers === undefined) {
    return;
  }
  try {
    await helpers.revokeGrant(grantId, userId);
  } catch (error) {
    console.error(`connector grant ${grantId} not revoked in KV: ${errorMessage(error)}`);
  }
}

// Every grant id the library holds for the person, across pages.
async function kvGrantIds(helpers: OAuthHelpers, userId: string): Promise<string[]> {
  const grantIds: string[] = [];
  let cursor: string | undefined = undefined;
  for (;;) {
    const page = await helpers.listUserGrants(userId, { cursor });
    for (const grant of page.items) {
      grantIds.push(grant.id);
    }
    if (page.cursor === undefined) {
      return grantIds;
    }
    cursor = page.cursor;
  }
}

// Disconnect one. False when the person has no such live grant.
export async function revokeConnectorGrant(env: ConnectorGrantBindings, userId: string, grantId: string, nowIso: string): Promise<boolean> {
  const statement = boundStatement(
    env.DB,
    "UPDATE connector_grants SET revoked_at = ? WHERE grant_id = ? AND user_id = ? AND revoked_at IS NULL",
    nowIso,
    grantId,
    userId,
  );
  const result = await statement.run();
  const changed = (result.meta?.changes ?? 0) > 0;
  if (changed) {
    await revokeInKv(env, grantId, userId);
  }
  return changed;
}

// Delete Account: every connection goes at once, D1 first (the wall every call checks), then KV.
export async function revokeAllConnectorGrants(env: ConnectorGrantBindings, userId: string, nowIso: string): Promise<void> {
  const statement = boundStatement(env.DB, "UPDATE connector_grants SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", nowIso, userId);
  await statement.run();
  const helpers = env.OAUTH_PROVIDER;
  if (helpers === undefined) {
    return;
  }
  try {
    const grantIds = await kvGrantIds(helpers, userId);
    for (const grantId of grantIds) {
      await revokeInKv(env, grantId, userId);
    }
  } catch (error) {
    console.error(`connector grants of ${userId} not listed in KV: ${errorMessage(error)}`);
  }
}

type GrantRow = { grant_id: string; client_name: string | null; created_at: string; last_used_at: string | null };

export type ListedConnector = { grantId: string; name: string; connectedAt: string; lastUsedAt: string | null };

function listedConnector(row: GrantRow): ListedConnector {
  return { grantId: row.grant_id, name: row.client_name ?? "Claude", connectedAt: row.created_at, lastUsedAt: row.last_used_at };
}

export async function listConnectors(db: D1Database, userId: string, nowMs: number): Promise<ListedConnector[]> {
  const unusedCutoff = new Date(nowMs - UNUSED_GRANT_LISTED_MS).toISOString();
  // A grant never used yet is listed only while its Allow is fresh (its code may still be exchanged)
  const statement = boundStatement(
    db,
    `SELECT grant_id, client_name, created_at, last_used_at FROM connector_grants
     WHERE user_id = ? AND revoked_at IS NULL AND (last_used_at IS NOT NULL OR created_at > ?)
     ORDER BY created_at DESC`,
    userId,
    unusedCutoff,
  );
  const result = await statement.all<GrantRow>();
  return result.results.map(listedConnector);
}

async function handleListConnectors(c: GrantContext) {
  if (!isConnectorOn(c.env)) {
    return c.json({ connectors: [] });
  }
  const connectors = await listConnectors(c.env.DB, c.get("userId"), Date.now());
  return c.json({ connectors });
}

async function handleDisconnect(c: GrantContext) {
  const grantId = c.req.param("grantId") ?? "";
  if (!isConnectorOn(c.env) || !GRANT_ID_PATTERN.test(grantId)) {
    return c.json({ error: "no such connection" }, 404);
  }
  const nowIso = new Date().toISOString();
  const revoked = await revokeConnectorGrant(c.env, c.get("userId"), grantId, nowIso);
  if (!revoked) {
    return c.json({ error: "no such connection" }, 404);
  }
  return c.json({ disconnected: true });
}

export const connectorGrantRoutes = new Hono<GrantEnv>();
connectorGrantRoutes.use("*", requireSession);
connectorGrantRoutes.get("/", handleListConnectors);
connectorGrantRoutes.delete("/:grantId", handleDisconnect);
