-- Make fills a made Sidekick in after it ships (founder, 2026-12-01; docs/PRODUCT.md section 2,
-- "Plan additions, 2026-12-01: Make fills a made Sidekick in after it ships; settings are checked;
-- behaviour settings"). Once a build is Built, the runner may ask for a second, background job on
-- the same copy: research, the copy's primitives, every part's settings, behaviour settings, then a
-- new version of the copy. The person is not told. The fill-in's state lives on the build's row:
--   fill_status        NULL (none asked) | queued | running | published | stopped | failed
--                      stopped: the copy moved (a repair landed) twice while it worked
--   fill_from_version  the copy's version the fill-in starts from (the build's own, at queue time)
--   fill_version       the version it published
--   fill_runner_id, fill_lease_until, fill_attempts   leased like a build (the runner's heartbeat)
--   fill_detail        why it stopped or failed (short)
--   fill_timings       JSON, milliseconds per stage (research and build, check, publish, ...)
-- Account deletion removes the whole row (account-deletion.ts, make_builds), these columns with it.
-- Additive only. Apply with: node scripts/migrate.mjs --env staging (live gets no fill-in rows).

ALTER TABLE make_builds ADD COLUMN fill_status TEXT CHECK (fill_status IS NULL OR fill_status IN ('queued','running','published','stopped','failed'));
ALTER TABLE make_builds ADD COLUMN fill_from_version TEXT;
ALTER TABLE make_builds ADD COLUMN fill_version TEXT;
ALTER TABLE make_builds ADD COLUMN fill_runner_id TEXT;
ALTER TABLE make_builds ADD COLUMN fill_lease_until INTEGER;
ALTER TABLE make_builds ADD COLUMN fill_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE make_builds ADD COLUMN fill_detail TEXT;
ALTER TABLE make_builds ADD COLUMN fill_timings TEXT NOT NULL DEFAULT '{}';
ALTER TABLE make_builds ADD COLUMN fill_queued_at TEXT;
ALTER TABLE make_builds ADD COLUMN fill_finished_at TEXT;
CREATE INDEX make_builds_fill_queue ON make_builds(fill_status, fill_queued_at);
