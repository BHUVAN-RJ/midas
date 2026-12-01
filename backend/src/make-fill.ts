import { Hono } from "hono";
import type { Context, Next } from "hono";
import { briefFor, makeAutoBuildOn, mergedTimings } from "./make-build";
import type { BuildBrief, BuildRow, MakeBuildBindings } from "./make-build";
import { isRunnerToken } from "./repairs";
import { SIDEKICK_ID_PATTERN } from "./sidekicks";
import { boundStatement, isPlainObject, readJsonObjectBody } from "./shared-helpers";

// Make fills a made Sidekick in after it ships (founder, 2026-12-01; docs/PRODUCT.md section 2,
// "Plan additions, 2026-12-01: Make fills a made Sidekick in after it ships; settings are checked;
// behaviour settings"). Staging only, like the build (MAKE_AUTO_BUILD=on); migration 0023.
//
//   1. The runner reports a build Built with fill: true (its MIDAS_<ENV>_RUNNER_MAKE_FILL switch):
//      the row's fill_status turns queued, fill_from_version the version just deployed.
//   2. The runner's fill worker, beside its job loop, claims it (POST /make/fills/claim), reads the
//      person's copy as it is now (GET /make/fills/:id/copy: files, tests, version), runs Claude
//      Code with the fill-in skill, checks, and before it publishes asks the version again
//      (?versionOnly=1): it publishes only on top of the copy it started from.
//   3. It reports published (the new version), stopped (the copy moved twice: a repair landed) or
//      failed (POST /make/fills/:id/status). The person is not told: the thread already says Built.
// No step here writes to the person's records or pushes anything.

type FillVariables = { userId: string; caller: "user" | "runner" };
type FillEnv = { Bindings: MakeBuildBindings; Variables: FillVariables };
type FillContext = Context<FillEnv>;

export const FILL_STATUSES = ["queued", "running", "published", "stopped", "failed"] as const;
// A fill-in does research and a build: longer than a build; the heartbeat renews it
export const FILL_LEASE_MS = 30 * 60 * 1000;
export const MAX_FILL_ATTEMPTS = 2;
const MAX_DETAIL_LENGTH = 1000;
const BUILD_ID_PATTERN = /^[a-f0-9]{32}$/;
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const VERSION_PATTERN = /^[A-Za-z0-9TZ_.-]{1,80}$/;
// bundle-tools.mjs TEST_FILE_NAME_PATTERN: one flat name
const TEST_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$/;
const TESTS_INDEX = "tests/index.json";
const COPY_FILES = ["index.html", "manifest.json", "tools.js"];

export type FillRow = BuildRow & {
  fill_status: string | null;
  fill_from_version: string | null;
  fill_version: string | null;
  fill_runner_id: string | null;
  fill_lease_until: number | null;
  fill_attempts: number;
  fill_detail: string | null;
  fill_timings: string;
  fill_queued_at: string | null;
  fill_finished_at: string | null;
};

export type FillBrief = BuildBrief & { fromVersion: string | null; fillAttempts: number };

function nowIso(): string {
  return new Date().toISOString();
}

function fillTimingsOf(row: { fill_timings: string | null }): Record<string, number> {
  try {
    const parsed = JSON.parse(row.fill_timings ?? "{}") as unknown;
    return isPlainObject(parsed) ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

async function readFillRow(db: D1Database, buildId: string): Promise<FillRow | null> {
  const statement = boundStatement(db, "SELECT * FROM make_builds WHERE id = ?", buildId);
  return statement.first<FillRow>();
}

/* ---------- Step 1: queued with Built ---------- */

// Queues the fill-in on a build just marked built. Returns "queued", or null when the database
// cannot take it (no migration 0023 yet): Built never fails for the fill-in's sake.
export async function queueFillIn(db: D1Database, buildId: string, version: string | null, at: string): Promise<"queued" | null> {
  const statement = boundStatement(
    db,
    "UPDATE make_builds SET fill_status = 'queued', fill_from_version = ?, fill_queued_at = ?, fill_attempts = 0, fill_lease_until = NULL, updated_at = ? WHERE id = ? AND status = 'built'",
    version,
    at,
    at,
    buildId,
  );
  try {
    const result = await statement.run();
    return (result.meta?.changes ?? 0) > 0 ? "queued" : null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`make fill-in not queued for ${buildId}: ${message}`);
    return null;
  }
}

/* ---------- Step 2: the runner's claim ---------- */

// Fill-ins whose lease ran out MAX_FILL_ATTEMPTS times fail quietly (the person has their
// Sidekick as built; the founder sees the row).
async function failExhaustedFills(db: D1Database, nowMs: number): Promise<void> {
  const at = nowIso();
  const statement = boundStatement(
    db,
    "UPDATE make_builds SET fill_status = 'failed', fill_detail = ?, fill_lease_until = NULL, fill_finished_at = ?, updated_at = ? WHERE fill_status = 'running' AND fill_lease_until < ? AND fill_attempts >= ?",
    `lease expired ${MAX_FILL_ATTEMPTS} times`,
    at,
    at,
    nowMs,
    MAX_FILL_ATTEMPTS,
  );
  await statement.run();
}

// POST /make/fills/claim {"runnerId"?} -> 200 the fill-in's brief, or 204 when none waits (and
// always where Make's automatic build is off). One statement picks and leases the oldest.
async function handleClaimFill(c: FillContext) {
  if (!makeAutoBuildOn(c.env)) {
    return c.body(null, 204);
  }
  const body = await readJsonObjectBody(c);
  const runnerId = typeof body.runnerId === "string" && body.runnerId.length <= 80 ? body.runnerId : "runner";
  const nowMs = Date.now();
  await failExhaustedFills(c.env.DB, nowMs);
  const claim = boundStatement(
    c.env.DB,
    `UPDATE make_builds
     SET fill_status = 'running', fill_runner_id = ?, fill_lease_until = ?, fill_attempts = fill_attempts + 1, updated_at = ?
     WHERE id = (
       SELECT id FROM make_builds
       WHERE status = 'built' AND (fill_status = 'queued' OR (fill_status = 'running' AND fill_lease_until < ? AND fill_attempts < ?))
       ORDER BY fill_queued_at LIMIT 1
     )
     RETURNING *`,
    runnerId,
    nowMs + FILL_LEASE_MS,
    nowIso(),
    nowMs,
    MAX_FILL_ATTEMPTS,
  );
  const claimed = await claim.all<FillRow>();
  if (claimed.results.length === 0) {
    return c.body(null, 204);
  }
  const row = claimed.results[0];
  const brief = await briefFor(c.env.DB, row);
  const fillBrief: FillBrief = { ...brief, fromVersion: row.fill_from_version, fillAttempts: row.fill_attempts, timings: fillTimingsOf(row) };
  return c.json(fillBrief);
}

/* ---------- The copy as it is now ---------- */

async function readText(bucket: R2Bucket, key: string): Promise<string | null> {
  const stored = await bucket.get(key);
  return stored === null ? null : stored.text();
}

async function readJson(bucket: R2Bucket, key: string): Promise<Record<string, unknown> | null> {
  const text = await readText(bucket, key);
  if (text === null) {
    return null;
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function userPrefix(row: FillRow): string {
  return `sidekicks/${row.sidekick_id}/users/${row.user_id}`;
}

// The version the person runs now, from their own pointer; null when they have none
async function currentVersion(bucket: R2Bucket, row: FillRow): Promise<string | null> {
  const pointer = await readJson(bucket, `${userPrefix(row)}/current.json`);
  const version = pointer?.version;
  return typeof version === "string" && VERSION_PATTERN.test(version) ? version : null;
}

function isTestName(name: unknown): name is string {
  return typeof name === "string" && TEST_NAME_PATTERN.test(name) && name !== "index.json";
}

type CopyFiles = { version: string; files: Record<string, string>; tests: Record<string, string> };

async function readCopy(bucket: R2Bucket, row: FillRow, version: string): Promise<CopyFiles | { problem: string }> {
  const versionPrefix = `${userPrefix(row)}/${version}`;
  const files: Record<string, string> = {};
  for (const fileName of COPY_FILES) {
    const text = await readText(bucket, `${versionPrefix}/${fileName}`);
    if (text !== null) {
      files[fileName] = text;
    } else if (fileName !== "tools.js") {
      return { problem: `${versionPrefix} has no ${fileName}` };
    }
  }
  const index = await readJson(bucket, `${versionPrefix}/${TESTS_INDEX}`);
  const listed = Array.isArray(index?.files) ? (index.files as unknown[]) : [];
  const tests: Record<string, string> = {};
  for (const name of listed.filter(isTestName)) {
    const body = await readText(bucket, `${versionPrefix}/tests/${name}`);
    if (body === null) {
      return { problem: `${versionPrefix} is missing test file ${name}` };
    }
    tests[name] = body;
  }
  return { version, files, tests };
}

// The fill-in's row while it runs, or the reply that refuses the call
async function runningFill(c: FillContext): Promise<FillRow | Response> {
  if (!makeAutoBuildOn(c.env)) {
    return c.json({ error: "Make builds are off on this server" }, 404);
  }
  const buildId = c.req.param("id") ?? "";
  if (!BUILD_ID_PATTERN.test(buildId)) {
    return c.json({ error: "bad build id" }, 400);
  }
  const row = await readFillRow(c.env.DB, buildId);
  if (row === null) {
    return c.json({ error: "no such build" }, 404);
  }
  if (row.fill_status !== "running") {
    return c.json({ error: `the fill-in is ${row.fill_status ?? "not asked for"}` }, 409);
  }
  if (!SIDEKICK_ID_PATTERN.test(row.sidekick_id) || !USER_ID_PATTERN.test(row.user_id)) {
    return c.json({ error: "bad Sidekick or user id" }, 409);
  }
  return row;
}

// GET /make/fills/:id/copy[?versionOnly=1] -> { version, files?, tests? }: the person's own copy
// as it is now (409 when they have none). versionOnly: the race check before the publish.
async function handleReadCopy(c: FillContext) {
  const row = await runningFill(c);
  if (row instanceof Response) {
    return row;
  }
  const version = await currentVersion(c.env.BUNDLES, row);
  if (version === null) {
    return c.json({ error: `no copy of ${row.sidekick_id} for this person` }, 409);
  }
  if (c.req.query("versionOnly") === "1") {
    return c.json({ version });
  }
  const copy = await readCopy(c.env.BUNDLES, row, version);
  if ("problem" in copy) {
    return c.json({ error: copy.problem }, 409);
  }
  return c.json(copy);
}

/* ---------- Step 3: the result ---------- */

function cleanDetail(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, MAX_DETAIL_LENGTH);
}

// POST /make/fills/:id/status {status, version?, detail?, timings?}
//   running    the heartbeat: renews the lease
//   published  the filled-in copy is live for the person (version required)
//   stopped    the copy moved while it worked, twice (detail: what moved)
//   failed     detail required
// Only a running fill-in takes a status. Nothing is pushed: the person is not told.
async function handleFillStatus(c: FillContext) {
  const row = await runningFill(c);
  if (row instanceof Response) {
    return row;
  }
  const body = await readJsonObjectBody(c);
  const requested = typeof body.status === "string" ? body.status : "";
  const at = nowIso();
  if (requested === "running") {
    const renew = boundStatement(c.env.DB, "UPDATE make_builds SET fill_lease_until = ?, updated_at = ? WHERE id = ?", Date.now() + FILL_LEASE_MS, at, row.id);
    await renew.run();
    return c.json({ id: row.id, fill: "running" });
  }
  const timings = mergedTimings(fillTimingsOf(row), body.timings);
  const detail = cleanDetail(body.detail);
  if (requested === "published") {
    const version = typeof body.version === "string" && VERSION_PATTERN.test(body.version) ? body.version : null;
    if (version === null) {
      return c.json({ error: "published needs the version" }, 400);
    }
    const update = boundStatement(
      c.env.DB,
      "UPDATE make_builds SET fill_status = 'published', fill_version = ?, fill_detail = ?, fill_timings = ?, fill_lease_until = NULL, fill_finished_at = ?, updated_at = ? WHERE id = ?",
      version,
      detail,
      JSON.stringify(timings),
      at,
      at,
      row.id,
    );
    await update.run();
    return c.json({ id: row.id, fill: "published", version, timings });
  }
  if (requested === "stopped" || requested === "failed") {
    if (detail === null) {
      return c.json({ error: `${requested} needs a detail` }, 400);
    }
    const update = boundStatement(
      c.env.DB,
      "UPDATE make_builds SET fill_status = ?, fill_detail = ?, fill_timings = ?, fill_lease_until = NULL, fill_finished_at = ?, updated_at = ? WHERE id = ?",
      requested,
      detail,
      JSON.stringify(timings),
      at,
      at,
      row.id,
    );
    await update.run();
    return c.json({ id: row.id, fill: requested, timings });
  }
  return c.json({ error: `unknown status ${requested || "nothing"}` }, 400);
}

// The Mac mini runner's token only (repairs.ts), never a person's session.
async function requireFillRunner(c: FillContext, next: Next) {
  if (!(await isRunnerToken(c as unknown as Parameters<typeof isRunnerToken>[0]))) {
    return c.json({ error: "runner token required" }, 401);
  }
  await next();
}

export const makeFillRoutes = new Hono<FillEnv>();
makeFillRoutes.post("/fills/claim", requireFillRunner, handleClaimFill);
makeFillRoutes.get("/fills/:id/copy", requireFillRunner, handleReadCopy);
makeFillRoutes.post("/fills/:id/status", requireFillRunner, handleFillStatus);
