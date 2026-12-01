-- Sharing (founder, 2026-11-28; docs/SHARING.md). One protocol for every Sidekick: a space is one
-- shared thing (a split tab, a grocery list) with people in it. Shared records are ops in
-- space_ops, append only like ops. A person starts as a name; an invite (one per person, single
-- use, only its SHA-256 stored) binds a Midas user or a web guest to that person.
-- Additive only. Apply with: node scripts/migrate.mjs --env staging|live (staging first).

CREATE TABLE spaces (
  id TEXT PRIMARY KEY,
  sidekick_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

-- user_id is set once a Midas user joins as this person; guest_joined_at once a web guest does.
CREATE TABLE space_people (
  space_id TEXT NOT NULL REFERENCES spaces(id),
  person_id TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  created_at TEXT NOT NULL,
  joined_at TEXT,
  left_at TEXT,
  removed_at TEXT,
  PRIMARY KEY (space_id, person_id)
);
CREATE UNIQUE INDEX space_people_one_person_per_user ON space_people(space_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX space_people_by_user ON space_people(user_id);

CREATE TABLE space_invites (
  token_hash TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id),
  person_id TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX space_invites_by_person ON space_invites(space_id, person_id);

-- A web guest's session (cookie), bound to one person in one space.
CREATE TABLE space_guests (
  token_hash TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id),
  person_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at TEXT
);

-- A web guest's own (not shared) records, e.g. their settings:self. A deleted record keeps its row
-- with value NULL (no-data-loss rule: no DELETE in the Worker).
CREATE TABLE space_guest_records (
  guest_token_hash TEXT NOT NULL REFERENCES space_guests(token_hash),
  key TEXT NOT NULL,
  value TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (guest_token_hash, key)
);

-- key is stored without the "~<spaceId>/" part. person_id is who wrote it ('' for the server).
CREATE TABLE space_ops (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id TEXT NOT NULL UNIQUE,
  space_id TEXT NOT NULL REFERENCES spaces(id),
  key TEXT NOT NULL,
  value TEXT,
  deleted INTEGER NOT NULL CHECK (deleted IN (0, 1)),
  person_id TEXT NOT NULL,
  user_id TEXT,
  client_time TEXT,
  received_at TEXT NOT NULL
);
CREATE INDEX space_ops_by_space_seq ON space_ops(space_id, seq);
CREATE INDEX space_ops_by_space_key ON space_ops(space_id, key, seq);

CREATE TRIGGER space_ops_are_never_updated BEFORE UPDATE ON space_ops
BEGIN
  SELECT RAISE(ABORT, 'space ops are append only');
END;

CREATE TABLE space_reports (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id),
  reporter_user_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- One push per sender per space per window (docs/SHARING.md section 3).
CREATE TABLE space_push_log (
  space_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (space_id, person_id)
);
