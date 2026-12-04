-- Sidekicks in Claude: remote MCP connector (founder, 2026-12-03). Additive only.

-- The person's IANA time zone, sent by the shell on each sync (X-Midas-Time-Zone).
ALTER TABLE users ADD COLUMN time_zone TEXT;

-- Fast "current records of one Sidekick" read for run_action.
CREATE INDEX IF NOT EXISTS ops_by_user_sidekick_key ON ops(user_id, sidekick_id, key, seq);

-- One row per Allow in Claude, so Settings can list and revoke without scanning KV.
CREATE TABLE connector_grants (
  grant_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  client_id TEXT NOT NULL,
  client_name TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  last_used_at TEXT
);
CREATE INDEX connector_grants_by_user ON connector_grants(user_id);

-- Audit: no input text, no record values.
CREATE TABLE connector_calls (
  id TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  client_name TEXT,
  tool TEXT NOT NULL,
  sidekick_id TEXT,
  action TEXT,
  input_hash TEXT,
  outcome TEXT NOT NULL,
  reason TEXT,
  ops INTEGER NOT NULL DEFAULT 0,
  ms INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX connector_calls_by_user_time ON connector_calls(user_id, created_at);

-- Retries of the same run_action return the first answer instead of writing twice.
CREATE TABLE connector_requests (
  grant_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  answer TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (grant_id, request_id)
);
