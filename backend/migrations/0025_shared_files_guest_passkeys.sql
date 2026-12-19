-- Staging round (founder, 2026-12-19; docs/briefs/staging-round-2026-12-19.md, media-guests):
-- 1. Shared files: a file referenced by a record in a space ("file:<id>" anywhere in the value) is
--    readable by every joined member and by that space's web guests. Each reference is noted here
--    with who wrote it; the bytes stay under the writer's own R2 prefix (owner_key), so a member can
--    only ever expose their own files.
-- 2. Uploads with no size cap: large files go up in parts (R2 multipart) because a Worker refuses
--    request bodies over 100 MB. An open upload and the parts received are kept here so the phone
--    can resume after a lost connection.
-- 3. Guest passkeys: a web guest saves a passkey on the Midas website and signs in with it later.
-- Additive only. Apply with: node scripts/migrate.mjs --env staging|live (staging first).

-- owner_key: the R2 prefix of the writer's files: a user id, or "spaces/<spaceId>/<personId>" for a
-- web guest.
CREATE TABLE space_files (
  space_id TEXT NOT NULL REFERENCES spaces(id),
  file_id TEXT NOT NULL,
  owner_key TEXT NOT NULL,
  person_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (space_id, file_id, owner_key)
);
CREATE INDEX space_files_by_file ON space_files(file_id);

-- One open upload per owner and file id; completed_at is set when R2 has the whole file.
CREATE TABLE file_uploads (
  id TEXT PRIMARY KEY,
  owner_key TEXT NOT NULL,
  file_id TEXT NOT NULL,
  r2_upload_id TEXT NOT NULL,
  content_type TEXT NOT NULL,
  part_size INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE UNIQUE INDEX file_uploads_one_open ON file_uploads(owner_key, file_id) WHERE completed_at IS NULL;

CREATE TABLE file_upload_parts (
  upload_id TEXT NOT NULL REFERENCES file_uploads(id),
  part_number INTEGER NOT NULL,
  etag TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploaded_at TEXT NOT NULL,
  PRIMARY KEY (upload_id, part_number)
);

-- A web guest's passkey, bound to their person in one space. public_key is the COSE key, base64url.
CREATE TABLE space_guest_passkeys (
  credential_id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id),
  person_id TEXT NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX space_guest_passkeys_by_person ON space_guest_passkeys(space_id, person_id);
