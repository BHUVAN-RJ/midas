-- A failed edit never sits on "Taking a Deeper Look" forever (founder, 2026-12-19; docs/PRODUCT.md
-- "Plan additions, 2026-12-19"). Every failed repair is one of three kinds:
--
-- fail_kind:
--   our_fault    the runner or the agent broke (runner error, agent blocked or crashed, timed out,
--                no or bad outcome.json). The person hears nothing and keeps seeing "Editing"; the
--                founder is alerted at once; the report waits (status 'failed') for the runner to
--                re-queue it when it starts or its code changes (POST /repairs/jobs/rerun).
--   unsupported  the agent says the shell or SDK cannot do it. The person gets one line once
--                ("Alarm can't do that yet. Sent to Midas.", lane shell_cant) and the tag closes.
--   couldnt_fix  the agent tried and the checks failed: "Taking a Deeper Look" while the founder
--                finishes it by hand (2026-11-01 rule). Also an our_fault report re-run too often.
--   NULL on rows from before this migration, and on failures that are not repair failures
--   (no change, cancelled).
-- reruns: how many times an our_fault report was re-queued; capped (repairs.ts MAX_OUR_FAULT_RERUNS),
--   after which it becomes couldnt_fix and the founder is alerted to finish it by hand.
--
-- The status CHECK cannot gain a new value without rebuilding the table, which the no-data-loss
-- rails forbid, so the kind has its own column. Additive only.
-- Apply with: node scripts/migrate.mjs --env staging|live (staging first).

ALTER TABLE repair_reports ADD COLUMN fail_kind TEXT CHECK (fail_kind IN ('our_fault', 'unsupported', 'couldnt_fix'));
ALTER TABLE repair_reports ADD COLUMN reruns INTEGER NOT NULL DEFAULT 0;
CREATE INDEX repair_reports_by_fail_kind ON repair_reports(fail_kind, status);
