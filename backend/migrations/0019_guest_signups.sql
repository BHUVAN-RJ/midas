-- Guest account creation is rate limited (founder, 2026-11-28, docs/PRODUCT.md "Guest accounts
-- before the passkey"): at most 10 guests per client IP in 24 hours (backend/src/guest-accounts.ts).
-- One row per POST /auth/guest that made an account. Only a SHA-256 of the IP is kept, and the
-- daily cron sets it to NULL once the row is older than 24 hours, so no IP outlives the window.
-- No user_id: the count must hold even after the guest itself is discarded.
-- Numbered 0019 because 0017 and 0018 are taken on unmerged branches (repair cancel, repair memory).
-- Apply with: node scripts/migrate.mjs --env staging|live

CREATE TABLE guest_signups (
  id TEXT PRIMARY KEY,
  ip_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX guest_signups_by_ip ON guest_signups(ip_hash, created_at);
CREATE INDEX guest_signups_by_time ON guest_signups(created_at);
