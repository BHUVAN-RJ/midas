-- Face ID lock per Sidekick, server side (founder, 2026-12-18; staging round brief section 3,
-- shape agreed with platform-shell 2026-12-19). The phone sends the full set of locked Sidekicks
-- (PUT /me/sidekick-locks). For a locked Sidekick the server's pushes drop their body text and
-- connector (Claude) calls into it are refused. Unlocking sets locked = 0: rows are never removed.
-- Apply with: node scripts/migrate.mjs --env staging|live

CREATE TABLE sidekick_locks (
  user_id TEXT NOT NULL,
  sidekick_id TEXT NOT NULL,
  locked INTEGER NOT NULL CHECK (locked IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, sidekick_id)
);
