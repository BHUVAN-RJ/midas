import type { Context } from "hono";
import { boundStatement, isPlainObject, readJsonObjectBody } from "./shared-helpers";

// Files for people who share (staging round, founder 2026-12-19; docs/briefs/staging-round-2026-12-19.md,
// media-guests). Three things live here so the signed-in routes (files.ts) and the web guest routes
// (guest-files.ts) answer the same way:
//
// 1. Who owns a file's bytes: a Midas user keeps them under "<userId>/<fileId>", a web guest under
//    "spaces/<spaceId>/<personId>/<fileId>" (the owner key is everything before the last slash).
// 2. Who may read a file: its owner, plus every joined member and web guest of a space whose
//    records reference "file:<id>" written by that owner (space_files, filled when the shared op is
//    stored). Only the writer's own prefix is ever looked up, so a reference can never expose
//    someone else's file.
// 3. Uploads with no size cap: R2 multipart in parts, because a Worker refuses request bodies over
//    100 MB. The open upload and every part received are kept in D1, so the phone resumes after a
//    lost connection by asking for the same file id again.

export const FILE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const PERSON_ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;
const SPACE_ID_PATTERN = /^sp_[A-Za-z0-9]{12,32}$/;
const FILE_REFERENCE_PATTERN = /^file:([A-Za-z0-9_-]{8,64})$/;
export const DEFAULT_CONTENT_TYPE = "application/octet-stream";
// Only plain media types; a parameter such as charset is kept, anything odd is replaced.
const CONTENT_TYPE_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(;\s*[a-z0-9-]+=[A-Za-z0-9._-]+)?$/i;

// R2's rules for parts: every part but the last at least 5 MiB, all of them the same size. A part is
// one request, so it stays well under the Worker's 100 MB body limit.
export const MIN_PART_BYTES = 5 * 1024 * 1024;
export const MAX_PART_BYTES = 50 * 1024 * 1024;
export const DEFAULT_PART_BYTES = 8 * 1024 * 1024;
export const MAX_PARTS = 10000;
// A record that references more files than this is still stored; only the first are shared.
const MAX_REFERENCES_PER_RECORD = 100;

export type FileReader =
  | { kind: "user"; userId: string }
  | { kind: "guest"; spaceId: string; personId: string };

type FileBindings = { DB: D1Database; FILES?: R2Bucket };

export function ownerKeyOf(reader: FileReader): string {
  if (reader.kind === "user") {
    if (!USER_ID_PATTERN.test(reader.userId)) {
      throw new Error("bad user id");
    }
    return reader.userId;
  }
  if (!SPACE_ID_PATTERN.test(reader.spaceId) || !PERSON_ID_PATTERN.test(reader.personId)) {
    throw new Error("bad guest");
  }
  return `spaces/${reader.spaceId}/${reader.personId}`;
}

export function objectKey(ownerKey: string, fileId: string): string {
  if (!FILE_ID_PATTERN.test(fileId)) {
    throw new Error("bad file id");
  }
  return `${ownerKey}/${fileId}`;
}

export function cleanContentType(header: string | undefined): string {
  if (header === undefined || !CONTENT_TYPE_PATTERN.test(header.trim())) {
    return DEFAULT_CONTENT_TYPE;
  }
  return header.trim();
}

export function fileAnswer(fileId: string, size: number, contentType: string) {
  return { id: fileId, ref: `file:${fileId}`, size, contentType };
}

function noFilesAnswer(c: Context) {
  return c.json({ error: "files are not set up on this server" }, 503);
}

// ---------------------------------------------------------------------------------------------
// Shared references

// Every distinct "file:<id>" string in a record value, nested objects and lists included.
export function fileReferencesIn(value: unknown): string[] {
  const found = new Set<string>();
  collectReferences(value, found);
  const fileIds = Array.from(found);
  return fileIds.slice(0, MAX_REFERENCES_PER_RECORD);
}

function collectReferences(value: unknown, found: Set<string>): void {
  if (typeof value === "string") {
    const match = FILE_REFERENCE_PATTERN.exec(value);
    if (match !== null) {
      found.add(match[1]);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectReferences(item, found);
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const fieldValue of Object.values(value)) {
      collectReferences(fieldValue, found);
    }
  }
}

// Notes each file a shared record references, as the writer's file. Run in the same batch as the op.
export function spaceFileStatements(db: D1Database, spaceId: string, personId: string, ownerKey: string, value: unknown, receivedAt: string): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  for (const fileId of fileReferencesIn(value)) {
    const statement = boundStatement(
      db,
      "INSERT INTO space_files (space_id, file_id, owner_key, person_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(space_id, file_id, owner_key) DO NOTHING",
      spaceId,
      fileId,
      ownerKey,
      personId,
      receivedAt,
    );
    statements.push(statement);
  }
  return statements;
}

// The owner keys whose file with this id the reader may see through a space they are in.
async function sharedOwnerKeys(db: D1Database, fileId: string, reader: FileReader): Promise<string[]> {
  let statement: D1PreparedStatement;
  if (reader.kind === "user") {
    statement = boundStatement(
      db,
      `SELECT DISTINCT f.owner_key FROM space_files f
       JOIN space_people p ON p.space_id = f.space_id
       WHERE f.file_id = ? AND p.user_id = ? AND p.left_at IS NULL AND p.removed_at IS NULL
       ORDER BY f.created_at`,
      fileId,
      reader.userId,
    );
  } else {
    statement = boundStatement(db, "SELECT DISTINCT owner_key FROM space_files WHERE file_id = ? AND space_id = ? ORDER BY created_at", fileId, reader.spaceId);
  }
  const rows = (await statement.all<{ owner_key: string }>()).results;
  const ownerKeys: string[] = [];
  for (const row of rows) {
    ownerKeys.push(row.owner_key);
  }
  return ownerKeys;
}

// The reader's own file, else the first shared one they may see; null when none.
export async function findReadableFile(db: D1Database, bucket: R2Bucket, fileId: string, reader: FileReader): Promise<R2ObjectBody | null> {
  if (!FILE_ID_PATTERN.test(fileId)) {
    return null;
  }
  const ownKey = ownerKeyOf(reader);
  const own = await bucket.get(objectKey(ownKey, fileId));
  if (own !== null) {
    return own;
  }
  const ownerKeys = await sharedOwnerKeys(db, fileId, reader);
  for (const ownerKey of ownerKeys) {
    if (ownerKey === ownKey) {
      continue;
    }
    const shared = await bucket.get(objectKey(ownerKey, fileId));
    if (shared !== null) {
      return shared;
    }
  }
  return null;
}

export async function handleFileDownload(c: Context, env: FileBindings, fileId: string, reader: FileReader): Promise<Response> {
  if (env.FILES === undefined) {
    return noFilesAnswer(c);
  }
  const object = await findReadableFile(env.DB, env.FILES, fileId, reader);
  if (object === null) {
    return c.json({ error: "no such file" }, 404);
  }
  const contentType = object.httpMetadata?.contentType ?? DEFAULT_CONTENT_TYPE;
  return new Response(object.body, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(object.size),
      "Cache-Control": "private, no-store",
    },
  });
}

// ---------------------------------------------------------------------------------------------
// One-request upload (up to maxBytes), for small files

export async function handleSingleUpload(c: Context, env: FileBindings, ownerKey: string, requestedId: string | undefined, maxBytes: number): Promise<Response> {
  const bucket = env.FILES;
  if (bucket === undefined) {
    return noFilesAnswer(c);
  }
  const declaredLength = Number(c.req.header("Content-Length") ?? "0");
  if (declaredLength > maxBytes) {
    return c.json({ error: `file is over ${maxBytes} bytes`, parts: true }, 413);
  }
  if (requestedId !== undefined && !FILE_ID_PATTERN.test(requestedId)) {
    return c.json({ error: "file id must be 8 to 64 letters, digits, - or _" }, 400);
  }
  const fileId = requestedId ?? crypto.randomUUID().replaceAll("-", "");
  const key = objectKey(ownerKey, fileId);

  // A retry of an upload the server already has: the stored file wins, nothing is overwritten.
  const existing = await bucket.get(key);
  if (existing !== null) {
    return c.json(fileAnswer(fileId, existing.size, existing.httpMetadata?.contentType ?? DEFAULT_CONTENT_TYPE), 200);
  }

  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength === 0) {
    return c.json({ error: "file is empty" }, 400);
  }
  if (bytes.byteLength > maxBytes) {
    return c.json({ error: `file is over ${maxBytes} bytes`, parts: true }, 413);
  }
  const contentType = cleanContentType(c.req.header("Content-Type"));
  await bucket.put(key, bytes, {
    httpMetadata: { contentType },
    customMetadata: { owner: ownerKey, uploadedAt: new Date().toISOString() },
  });
  return c.json(fileAnswer(fileId, bytes.byteLength, contentType), 201);
}

// ---------------------------------------------------------------------------------------------
// Uploads in parts

type UploadRow = {
  id: string;
  owner_key: string;
  file_id: string;
  r2_upload_id: string;
  content_type: string;
  part_size: number;
  completed_at: string | null;
};

type PartRow = { part_number: number; etag: string; size: number };

function newUploadId(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let text = "";
  for (const byte of bytes) {
    text += byte.toString(16).padStart(2, "0");
  }
  return `up_${text}`;
}

async function openUploadFor(db: D1Database, ownerKey: string, fileId: string): Promise<UploadRow | null> {
  const statement = boundStatement(db, "SELECT id, owner_key, file_id, r2_upload_id, content_type, part_size, completed_at FROM file_uploads WHERE owner_key = ? AND file_id = ? AND completed_at IS NULL", ownerKey, fileId);
  return statement.first<UploadRow>();
}

// The upload only its owner can use; anyone else gets null, the same as an unknown id.
async function ownedUpload(db: D1Database, uploadId: string, ownerKey: string): Promise<UploadRow | null> {
  const statement = boundStatement(db, "SELECT id, owner_key, file_id, r2_upload_id, content_type, part_size, completed_at FROM file_uploads WHERE id = ?", uploadId);
  const row = await statement.first<UploadRow>();
  if (row === null || row.owner_key !== ownerKey) {
    return null;
  }
  return row;
}

async function partsOf(db: D1Database, uploadId: string): Promise<PartRow[]> {
  const statement = boundStatement(db, "SELECT part_number, etag, size FROM file_upload_parts WHERE upload_id = ? ORDER BY part_number", uploadId);
  return (await statement.all<PartRow>()).results;
}

function partList(parts: PartRow[]) {
  const listed = [];
  for (const part of parts) {
    listed.push({ partNumber: part.part_number, size: part.size });
  }
  return listed;
}

async function uploadAnswer(db: D1Database, upload: UploadRow) {
  const parts = await partsOf(db, upload.id);
  return { done: false, uploadId: upload.id, fileId: upload.file_id, partSize: upload.part_size, parts: partList(parts) };
}

function chosenPartSize(raw: unknown): number | null {
  if (raw === undefined) {
    return DEFAULT_PART_BYTES;
  }
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < MIN_PART_BYTES || raw > MAX_PART_BYTES) {
    return null;
  }
  return raw;
}

// POST .../uploads {fileId, contentType?, partSize?}: starts an upload, or answers the open one for
// this file id with the parts already received (resume). A file the server already has answers
// {done: true, ...file}.
export async function handleUploadStart(c: Context, env: FileBindings, ownerKey: string): Promise<Response> {
  const bucket = env.FILES;
  if (bucket === undefined) {
    return noFilesAnswer(c);
  }
  const body = await readJsonObjectBody(c);
  const fileId = typeof body.fileId === "string" ? body.fileId : "";
  if (!FILE_ID_PATTERN.test(fileId)) {
    return c.json({ error: "fileId must be 8 to 64 letters, digits, - or _" }, 400);
  }
  const partSize = chosenPartSize(body.partSize);
  if (partSize === null) {
    return c.json({ error: `partSize must be ${MIN_PART_BYTES} to ${MAX_PART_BYTES} bytes` }, 400);
  }
  const key = objectKey(ownerKey, fileId);
  const existing = await bucket.get(key);
  if (existing !== null) {
    return c.json({ done: true, ...fileAnswer(fileId, existing.size, existing.httpMetadata?.contentType ?? DEFAULT_CONTENT_TYPE) }, 200);
  }
  const open = await openUploadFor(env.DB, ownerKey, fileId);
  if (open !== null) {
    return c.json(await uploadAnswer(env.DB, open), 200);
  }

  const contentType = cleanContentType(typeof body.contentType === "string" ? body.contentType : undefined);
  const multipart = await bucket.createMultipartUpload(key, {
    httpMetadata: { contentType },
    customMetadata: { owner: ownerKey, uploadedAt: new Date().toISOString() },
  });
  const upload: UploadRow = { id: newUploadId(), owner_key: ownerKey, file_id: fileId, r2_upload_id: multipart.uploadId, content_type: contentType, part_size: partSize, completed_at: null };
  const insert = boundStatement(
    env.DB,
    "INSERT INTO file_uploads (id, owner_key, file_id, r2_upload_id, content_type, part_size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
    upload.id,
    ownerKey,
    fileId,
    upload.r2_upload_id,
    contentType,
    partSize,
    new Date().toISOString(),
  );
  const outcome = await insert.run();
  if ((outcome.meta?.changes ?? 1) === 0) {
    // Two starts raced; the first one's upload is the open one. R2 drops the unused one by itself.
    const winner = await openUploadFor(env.DB, ownerKey, fileId);
    if (winner !== null) {
      return c.json(await uploadAnswer(env.DB, winner), 200);
    }
  }
  return c.json(await uploadAnswer(env.DB, upload), 201);
}

// GET .../uploads/:uploadId: the parts received so far.
export async function handleUploadStatus(c: Context, env: FileBindings, ownerKey: string, uploadId: string): Promise<Response> {
  const upload = await ownedUpload(env.DB, uploadId, ownerKey);
  if (upload === null) {
    return c.json({ error: "no such upload" }, 404);
  }
  if (upload.completed_at !== null) {
    return c.json({ done: true, uploadId: upload.id, fileId: upload.file_id }, 200);
  }
  return c.json(await uploadAnswer(env.DB, upload), 200);
}

// PUT .../uploads/:uploadId/parts/:partNumber, the part's bytes as the body. Sending a part again
// replaces it (a retry after a lost answer).
export async function handleUploadPart(c: Context, env: FileBindings, ownerKey: string, uploadId: string, rawPartNumber: string): Promise<Response> {
  const bucket = env.FILES;
  if (bucket === undefined) {
    return noFilesAnswer(c);
  }
  const upload = await ownedUpload(env.DB, uploadId, ownerKey);
  if (upload === null) {
    return c.json({ error: "no such upload" }, 404);
  }
  if (upload.completed_at !== null) {
    return c.json({ error: "upload is finished" }, 409);
  }
  const partNumber = Number(rawPartNumber);
  if (!/^\d{1,5}$/.test(rawPartNumber) || partNumber < 1 || partNumber > MAX_PARTS) {
    return c.json({ error: `part number must be 1 to ${MAX_PARTS}` }, 400);
  }
  const declaredLength = Number(c.req.header("Content-Length") ?? "0");
  if (declaredLength > upload.part_size) {
    return c.json({ error: `part is over ${upload.part_size} bytes` }, 413);
  }
  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength === 0) {
    return c.json({ error: "part is empty" }, 400);
  }
  if (bytes.byteLength > upload.part_size) {
    return c.json({ error: `part is over ${upload.part_size} bytes` }, 413);
  }
  const multipart = bucket.resumeMultipartUpload(objectKey(ownerKey, upload.file_id), upload.r2_upload_id);
  const uploaded = await multipart.uploadPart(partNumber, bytes);
  const record = boundStatement(
    env.DB,
    "INSERT INTO file_upload_parts (upload_id, part_number, etag, size, uploaded_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(upload_id, part_number) DO UPDATE SET etag = excluded.etag, size = excluded.size, uploaded_at = excluded.uploaded_at",
    upload.id,
    partNumber,
    uploaded.etag,
    bytes.byteLength,
    new Date().toISOString(),
  );
  await record.run();
  return c.json({ partNumber, size: bytes.byteLength }, 200);
}

// Why the received parts cannot make one file, or null: numbered 1..n with none missing, every
// part but the last exactly the part size.
export function partsProblem(parts: Array<{ part_number: number; size: number }>, partSize: number): string | null {
  if (parts.length === 0) {
    return "no parts received";
  }
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part.part_number !== index + 1) {
      return `part ${index + 1} is missing`;
    }
    const isLast = index === parts.length - 1;
    if (!isLast && part.size !== partSize) {
      return `part ${part.part_number} must be ${partSize} bytes`;
    }
  }
  return null;
}

// POST .../uploads/:uploadId/complete: joins the parts into the file. Answers the file like a
// one-request upload (201), or 200 when it was finished before.
export async function handleUploadComplete(c: Context, env: FileBindings, ownerKey: string, uploadId: string): Promise<Response> {
  const bucket = env.FILES;
  if (bucket === undefined) {
    return noFilesAnswer(c);
  }
  const upload = await ownedUpload(env.DB, uploadId, ownerKey);
  if (upload === null) {
    return c.json({ error: "no such upload" }, 404);
  }
  const key = objectKey(ownerKey, upload.file_id);
  if (upload.completed_at !== null) {
    const stored = await bucket.get(key);
    if (stored === null) {
      return c.json({ error: "no such file" }, 404);
    }
    return c.json(fileAnswer(upload.file_id, stored.size, stored.httpMetadata?.contentType ?? upload.content_type), 200);
  }
  const parts = await partsOf(env.DB, upload.id);
  const problem = partsProblem(parts, upload.part_size);
  if (problem !== null) {
    return c.json({ error: problem, parts: partList(parts) }, 400);
  }
  const multipart = bucket.resumeMultipartUpload(key, upload.r2_upload_id);
  const uploadedParts = [];
  let totalSize = 0;
  for (const part of parts) {
    uploadedParts.push({ partNumber: part.part_number, etag: part.etag });
    totalSize += part.size;
  }
  const object = await multipart.complete(uploadedParts);
  await boundStatement(env.DB, "UPDATE file_uploads SET completed_at = ? WHERE id = ?", new Date().toISOString(), upload.id).run();
  return c.json(fileAnswer(upload.file_id, object?.size ?? totalSize, upload.content_type), 201);
}
