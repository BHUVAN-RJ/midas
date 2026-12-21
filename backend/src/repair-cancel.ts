import type { Context } from "hono";
import { undoSettingReport } from "./repair-setting";
import type { UndoRow } from "./repair-setting";

// An X on the repair tag cancels the repair (founder, 2026-11-22; docs/PRODUCT.md "An X on the
// repair tag cancels the repair"). The phone calls this for a report it already sent; one still in
// its outbox is simply never sent.
//
// POST /repairs/:clientReportId/cancel (the person's session; the phone's own report id)
//   -> 200 { id, status, cancelled: true }   cancelled now, or already cancelled (idempotent)
//   -> 200 { id, status, cancelled: false }  already finished (deployed_live or failed): nothing
//                                            changes; with publish first a fix already live stays
//   -> 404                                   no such report for this person (not sent, or someone
//                                            else's: told apart from nothing)
//
// Cancelled is stored as status 'failed', fail_reason CANCELLED_REASON and cancelled_at (migration
// 0017; the status CHECK cannot gain 'cancelled'). Nothing is removed (the no-data-loss rule). So:
//   - no runner claims it (claims take only queued, or running with an expired lease);
//   - a sort still running or a question card still waiting is dropped (sort_status 'dropped'),
//     so the sort places nothing, the setting lane writes nothing and an answer gets 410;
//   - a job already running learns it from its next status post or heartbeat (409 cancelled: true)
//     and from GET /repairs/:id (cancelled: true), and the publish routes refuse it.
// No event is written: neither the founder nor the person is told of a repair the person dropped.
//
// X on a setting repair that was already placed (its change is on the page) takes the change back,
// as its Undo would, so a later "undo that" sees the right repair (founder, 2026-11-28, decision d).
// X on an undo row puts back what it undid, and that repair counts as not undone again. The reply
// then says takenBack: true.

export const CANCELLED_REASON = "cancelled by the person";
const CLIENT_REPORT_ID_PATTERN = /^[A-Za-z0-9-]{1,80}$/;
// A repair that already ended is left as it is. One that failed on our side (fail_kind our_fault,
// founder 2026-12-19) has not ended: the person still sees "Editing" and it waits for a re-run, so
// X cancels it like any edit on its way.
const FINISHED_STATUSES = new Set(["deployed_live", "failed"]);
const OUR_FAULT_KIND = "our_fault";

function hasFinished(row: CancelRow): boolean {
  if (row.status === "failed" && row.fail_kind === OUR_FAULT_KIND) {
    return false;
  }
  return FINISHED_STATUSES.has(row.status);
}

type CancelBindings = { DB: D1Database; BUNDLES: R2Bucket };

type CancelRow = UndoRow & {
  status: string;
  sort_status: string | null;
  cancelled_at: string | null;
  fail_kind?: string | null;
};

async function readCancelRow(db: D1Database, userId: string, clientReportId: string): Promise<CancelRow | null> {
  const prepared = db.prepare(
    `SELECT id, user_id, sidekick_id, status, sort_status, cancelled_at, fail_kind, lane, setting_changes, setting_undone_at, undo_of
     FROM repair_reports WHERE user_id = ? AND client_report_id = ?`,
  );
  const statement = prepared.bind(userId, clientReportId);
  return statement.first<CancelRow>();
}

function cancelReply(row: CancelRow, takenBack = false) {
  const reply: { id: string; status: string; cancelled: boolean; takenBack?: boolean } = { id: row.id, status: row.status, cancelled: row.cancelled_at !== null };
  if (takenBack) {
    reply.takenBack = true;
  }
  return reply;
}

// A setting repair (or an undo) the sort already placed: its change is on the page
function placedSettingChange(row: CancelRow): boolean {
  return row.sort_status === "sorted" && row.lane === "setting" && row.setting_changes !== null && row.setting_undone_at === null;
}

// Takes the placed change back; true when something went back. Never throws: the cancel stands.
async function takeBackPlacedChange(env: CancelBindings, row: CancelRow): Promise<boolean> {
  try {
    const outcome = await undoSettingReport(env, row);
    const undoneId = row.undo_of ?? null;
    if (outcome.ok && undoneId !== null) {
      const standsAgain = env.DB.prepare("UPDATE repair_reports SET setting_undone_at = NULL WHERE id = ?");
      await standsAgain.bind(undoneId).run();
    }
    return outcome.ok;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`repair cancel ${row.id}: change not taken back: ${message}`);
    return false;
  }
}

// One statement marks the report, only while it has not finished, so a runner finishing at the same
// moment either wins (the cancel then changes nothing) or loses (its status post gets 409).
function cancelStatement(db: D1Database, reportId: string, at: string): D1PreparedStatement {
  const prepared = db.prepare(
    `UPDATE repair_reports
       SET status = 'failed', fail_reason = ?, cancelled_at = ?, updated_at = ?, fail_kind = NULL,
           sort_status = CASE WHEN sort_status IN ('sorting', 'asking') THEN 'dropped' ELSE sort_status END
     WHERE id = ? AND cancelled_at IS NULL
       AND (status NOT IN ('deployed_live', 'failed') OR (status = 'failed' AND fail_kind IS 'our_fault'))`,
  );
  return prepared.bind(CANCELLED_REASON, at, at, reportId);
}

export async function handleCancelRepair(c: Context) {
  const env = c.env as CancelBindings;
  const userId = c.get("userId") as string;
  const clientReportId = c.req.param("clientReportId") ?? "";
  if (!CLIENT_REPORT_ID_PATTERN.test(clientReportId)) {
    return c.json({ error: "bad report id" }, 400);
  }
  const row = await readCancelRow(env.DB, userId, clientReportId);
  if (row === null) {
    return c.json({ error: "no such report" }, 404);
  }
  if (row.cancelled_at !== null || hasFinished(row)) {
    return c.json(cancelReply(row));
  }
  const cancelledAt = new Date().toISOString();
  const cancelled = await cancelStatement(env.DB, row.id, cancelledAt).run();
  const after = await readCancelRow(env.DB, userId, clientReportId);
  const shown = after ?? row;
  const cancelledNow = (cancelled.meta?.changes ?? 0) > 0;
  const takenBack = cancelledNow && placedSettingChange(row) ? await takeBackPlacedChange(env, row) : false;
  console.log(JSON.stringify({ event: "repair-cancelled", reportId: row.id, userId, previousStatus: row.status, cancelled: shown.cancelled_at !== null, takenBack }));
  return c.json(cancelReply(shown, takenBack));
}
