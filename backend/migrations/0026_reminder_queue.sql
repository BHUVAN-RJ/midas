-- Server reminder queue (founder, 2026-12-19; docs/NOTIFICATIONS.md 6.7). The phone books the
-- soonest 48 reminders with iOS; the server sends an APNs alert at due time for any reminder the
-- phone did not book. Rows hold ids and times only; a reminder's text is read from ops when sent.
-- Apply with: node scripts/migrate.mjs --env staging|live

-- What the phone last said it booked with iOS: one row per person, updated by each report.
-- bookings is JSON [{ "id": "<booking identifier>", "at": "<ISO>" | null }]; names is JSON
-- { "<sidekickId>": "<name on its tile>" }.
CREATE TABLE reminder_phone_reports (
  user_id TEXT PRIMARY KEY,
  time_zone TEXT NOT NULL,
  locale TEXT,
  names TEXT NOT NULL,
  bookings TEXT NOT NULL,
  reported_at TEXT NOT NULL
);

-- One row per reminder record: when it is next due. checked_through: every due moment at or
-- before it has been considered. source_seq: the op the row was last read from.
CREATE TABLE reminder_queue (
  user_id TEXT NOT NULL,
  sidekick_id TEXT NOT NULL,
  key TEXT NOT NULL,
  next_due_at TEXT,
  checked_through TEXT NOT NULL,
  source_seq INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, sidekick_id, key)
);
CREATE INDEX reminder_queue_due ON reminder_queue(next_due_at);

-- Every server send, written before it goes out, so one identifier is sent at most once.
-- delivered: 1 when APNs took it for at least one device.
CREATE TABLE reminder_pushes (
  user_id TEXT NOT NULL,
  booking_id TEXT NOT NULL,
  sidekick_id TEXT NOT NULL,
  reminder_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('occurrence', 'snooze')),
  due_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  result TEXT,
  delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered IN (0, 1)),
  PRIMARY KEY (user_id, booking_id)
);
CREATE INDEX reminder_pushes_by_user_due ON reminder_pushes(user_id, due_at);

-- How far the cron has read the op log (one row). Starts at 0 so reminders written before the
-- queue existed are read too.
CREATE TABLE reminder_queue_cursor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_seq INTEGER NOT NULL
);
INSERT INTO reminder_queue_cursor (id, last_seq) VALUES (1, 0);
