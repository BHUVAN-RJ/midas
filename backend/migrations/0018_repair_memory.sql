-- Repair fixes from build 46 testing (founder, 2026-11-26; docs/PRODUCT.md). The status, lane and
-- repair_events.kind CHECKs cannot gain new values without rebuilding the tables, which the
-- no-data-loss rails forbid, so each fix has its own column.
--
-- circled: what the phone found under the circle, JSON [{ text, tag, settingKeys }]; NULL when the
--   phone sent none. Read by the sort and the setting lane (repair-sort.ts repairContextOf).
-- appearance: the phone's light or dark mode when Send was tapped; NULL when not sent.
-- current_colours: the page's real colours now, JSON { key: "#RRGGBB" }; NULL when not sent.
-- final_status: 'placed' once a row is done without a runner job (setting, undo, not a request,
--   shell can't, jess command), set in the statement that places it. NULL for runner jobs (their
--   status says how they ended), for a question still waiting and for rows from before this.
-- undo_of: the report whose setting change this report took back ("undo that", the sort's undo
--   lane). Its lane is stored as 'setting' (the lane CHECK is fixed); the phone hears lane 'undo'.
-- data_loss_at: when the person's words were read as a data-loss complaint ("my reminders are
--   gone"); the founder's Mac is told through a repair_events row with alert 'data_loss'.
-- repair_events.alert: 'data_loss' on the founder's data-loss alert (kind 'request_received',
--   audience 'founder'); NULL on every other event.
-- Additive only. Apply with: node scripts/migrate.mjs --env staging|live (staging first).

ALTER TABLE repair_reports ADD COLUMN circled TEXT;
ALTER TABLE repair_reports ADD COLUMN appearance TEXT CHECK (appearance IN ('light', 'dark'));
ALTER TABLE repair_reports ADD COLUMN current_colours TEXT;
ALTER TABLE repair_reports ADD COLUMN final_status TEXT CHECK (final_status IN ('placed'));
ALTER TABLE repair_reports ADD COLUMN undo_of TEXT;
ALTER TABLE repair_reports ADD COLUMN data_loss_at TEXT;
ALTER TABLE repair_events ADD COLUMN alert TEXT CHECK (alert IN ('data_loss'));
CREATE INDEX repair_reports_by_sidekick ON repair_reports(user_id, sidekick_id, created_at);
