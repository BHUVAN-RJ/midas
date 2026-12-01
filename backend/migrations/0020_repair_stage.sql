-- The repair tag follows the real stage (founder, 2026-11-29; docs/PRODUCT.md). The runner posts
-- what the job is doing (POST /repairs/:id/stage); the phone reads it from GET /repairs/lanes.
-- stage: 'editing' | 'checking' | 'finishing' ('reading' is never stored: a running job with no
--   stage for its current attempt is reading). stage_at: when it was posted. stage_attempt: the
--   row's attempts when it was posted, so a re-claimed job starts again at reading without the
--   claim touching these columns.
-- No CHECK: the Worker validates the word.
-- Additive only. Apply with: node scripts/migrate.mjs --env staging|live (staging first).

ALTER TABLE repair_reports ADD COLUMN stage TEXT;
ALTER TABLE repair_reports ADD COLUMN stage_at TEXT;
ALTER TABLE repair_reports ADD COLUMN stage_attempt INTEGER;
