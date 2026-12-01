-- Make builds the Sidekick itself (founder, 2026-11-30; docs/PRODUCT.md section 2, "Plan additions,
-- 2026-11-30: Make builds the Sidekick itself"). Staging only (MAKE_AUTO_BUILD=on); live never
-- writes a row. One row per Make request that the server builds automatically:
--   asking   the question cards go out one at a time (questions holds the ones not sent yet)
--   queued   every card answered; waits for the Mac mini runner (POST /make/builds/claim)
--   running  claimed, leased like a repair job (lease_until, attempts)
--   built    deployed privately to the person and assigned; the request shows Built
--   failed   the person got a plain line, the founder a push; the request is back with him
-- The person's words, the cards and the answers stay in the person's own records (ops); this row
-- holds no copy of them once the cards are sent (questions is cleared at queue time).
-- timings: JSON, milliseconds per stage (questions, queue wait, agent, check, deploy, ...).
-- No foreign key to users: an account deletion removes the person's ops; this row only names ids.
-- Additive only. Apply with: node scripts/migrate.mjs --env staging (live needs no row).

CREATE TABLE make_builds (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('asking','queued','running','built','failed')),
  name TEXT NOT NULL,
  sidekick_id TEXT NOT NULL,
  questions TEXT,
  card_ids TEXT NOT NULL DEFAULT '[]',
  question_model TEXT,
  question_error TEXT,
  runner_id TEXT,
  lease_until INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  fail_reason TEXT,
  fail_detail TEXT,
  plan TEXT,
  version TEXT,
  timings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  queued_at TEXT,
  claimed_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX make_builds_request ON make_builds(user_id, request_id);
CREATE INDEX make_builds_queue ON make_builds(status, queued_at);
