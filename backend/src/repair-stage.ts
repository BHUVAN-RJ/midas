import type { Context } from "hono";
import { boundStatement, readJsonBody } from "./shared-helpers";

// The repair tag follows the real stage (founder, 2026-11-29; docs/PRODUCT.md "The repair tag
// follows the real stage"). While a code repair runs, the runner posts what the job is doing; the
// phone reads it from GET /repairs/lanes/:clientReportId and the tag shows that word.
//
// POST /repairs/:id/stage {"stage": "editing" | "checking" | "finishing"} (runner only)
//   -> 400 bad id or bad stage ('reading' is never posted: the server derives it)
//   -> 404 no such report
//   -> 409 { error: "cancelled", cancelled: true } after X on the tag
//   -> 409 { error: "not running" } unless the report is running
//   -> 200 { id, stage } with the stage now stored
// Finishing is final for the attempt: a later editing or checking is not stored (200, "finishing").
// Editing and checking may alternate: the latest one wins.
//
// Stored in stage, stage_at and stage_attempt (migration 0020). Never touches status, updated_at or
// the lease. Self-contained on purpose: repairs.ts and repair-sort.ts import this file.

export const RUNNER_STAGES = ["reading", "editing", "checking", "finishing"] as const;
export type RunnerStage = (typeof RUNNER_STAGES)[number];

// What the runner may post; reading is what a running job is before any of these
const POSTED_STAGES = new Set<string>(["editing", "checking", "finishing"]);
const KNOWN_STAGES = new Set<string>(RUNNER_STAGES);
const REPORT_ID_PATTERN = /^[0-9a-f-]{36}$/;

type StageBindings = { DB: D1Database };

type StageRow = {
  id: string;
  status: string;
  attempts: number;
  stage: string | null;
  stage_attempt: number | null;
  cancelled_at: string | null;
};

// The fields stageForLane reads; the stage columns are optional so a row from a database without
// migration 0020 still answers (reading)
export type StageFields = {
  status: string;
  attempts?: number | null;
  stage?: string | null;
  stage_attempt?: number | null;
};

async function readStageRow(db: D1Database, reportId: string): Promise<StageRow | null> {
  const statement = boundStatement(
    db,
    "SELECT id, status, attempts, stage, stage_attempt, cancelled_at FROM repair_reports WHERE id = ?",
    reportId,
  );
  return statement.first<StageRow>();
}

// Stores the stage only while the job runs, is not cancelled, and has not already reached
// finishing in this attempt. IS (not =) so a NULL stage or stage_attempt never blocks the first post.
function storeStageStatement(db: D1Database, reportId: string, stage: string, at: string): D1PreparedStatement {
  return boundStatement(
    db,
    `UPDATE repair_reports SET stage = ?, stage_at = ?, stage_attempt = attempts
     WHERE id = ? AND status = 'running' AND cancelled_at IS NULL
       AND NOT (stage IS 'finishing' AND stage_attempt IS attempts)`,
    stage,
    at,
    reportId,
  );
}

// The stage the row holds for its current attempt, or null (a stage from an earlier attempt is old)
function currentStoredStage(row: StageFields): RunnerStage | null {
  const stored = row.stage ?? null;
  if (stored === null || !KNOWN_STAGES.has(stored)) {
    return null;
  }
  const attempts = row.attempts ?? null;
  const stageAttempt = row.stage_attempt ?? null;
  if (attempts === null || stageAttempt !== attempts) {
    return null;
  }
  return stored as RunnerStage;
}

// What the lane reply says the job is doing:
//   running -> the stored stage of this attempt, else "reading";
//   fix_ready and deployed_live -> "finishing" (so the tag never flashes Reading… before the notice);
//   anything else (received, queued, failed) -> null.
export function stageForLane(row: StageFields): RunnerStage | null {
  if (row.status === "fix_ready" || row.status === "deployed_live") {
    return "finishing";
  }
  if (row.status !== "running") {
    return null;
  }
  return currentStoredStage(row) ?? "reading";
}

function isCancelled(row: StageRow): boolean {
  return row.cancelled_at !== null && row.cancelled_at !== undefined;
}

// POST /repairs/:id/stage
export async function handleSetStage(c: Context) {
  const env = c.env as StageBindings;
  const reportId = c.req.param("id") ?? "";
  if (!REPORT_ID_PATTERN.test(reportId)) {
    return c.json({ error: "bad report id" }, 400);
  }
  const body = await readJsonBody(c);
  const requestedStage = typeof body.stage === "string" ? body.stage : "";
  if (!POSTED_STAGES.has(requestedStage)) {
    return c.json({ error: "bad stage" }, 400);
  }
  const row = await readStageRow(env.DB, reportId);
  if (row === null) {
    return c.json({ error: "no such report" }, 404);
  }
  // A cancelled report's status is failed: tell the runner it was cancelled, not "not running"
  if (isCancelled(row)) {
    return c.json({ error: "cancelled", cancelled: true }, 409);
  }
  if (row.status !== "running") {
    return c.json({ error: "not running" }, 409);
  }
  const postedAt = new Date().toISOString();
  const stored = await storeStageStatement(env.DB, reportId, requestedStage, postedAt).run();
  const changedRows = stored.meta?.changes ?? 0;
  if (changedRows > 0) {
    return c.json({ id: reportId, stage: requestedStage });
  }
  // Nothing changed: finishing already stands, or the row moved on between the read and the update
  const after = await readStageRow(env.DB, reportId);
  if (after === null) {
    return c.json({ error: "no such report" }, 404);
  }
  if (isCancelled(after)) {
    return c.json({ error: "cancelled", cancelled: true }, 409);
  }
  if (after.status !== "running") {
    return c.json({ error: "not running" }, 409);
  }
  return c.json({ id: reportId, stage: currentStoredStage(after) ?? "reading" });
}
