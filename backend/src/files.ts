import { Hono } from "hono";
import type { Context } from "hono";
import { requireSession } from "./auth";
import {
  FILE_ID_PATTERN,
  handleFileDownload,
  handleSingleUpload,
  handleUploadComplete,
  handleUploadPart,
  handleUploadStart,
  handleUploadStatus,
  objectKey,
} from "./file-access";

// Files (unified data plan, section 7; founder 2026-10-15): screenshots, images and other things
// larger than a record. The file lives in the FILES bucket under <userId>/<fileId>; a record holds
// the reference "file:<fileId>" (schema: ^file:[A-Za-z0-9_-]{1,64}$). Nothing here is ever deleted
// or overwritten: a second upload under the same id answers with what is stored.
//
// One request carries at most 20 MB (MAX_FILE_BYTES). There is no cap on a file (founder,
// 2026-12-19): anything larger goes up in parts through /files/uploads (file-access.ts).
// A file is read by its owner, and by every member of a space whose shared records reference it
// (file-access.ts, staging round 2026-12-19).
//
// Buckets: midas-files-staging (staging), midas-files (live, created by the founder); bound as
// FILES in wrangler.jsonc (the lead). Without the binding the routes answer 503, so a Worker
// deployed before the binding still runs.

type FilesBindings = {
  DB: D1Database;
  FILES?: R2Bucket;
  RP_ID?: string;
};

type FilesVariables = {
  userId: string;
};

type FilesEnv = { Bindings: FilesBindings; Variables: FilesVariables };
type FilesContext = Context<FilesEnv>;

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
// The shell chooses the id (X-Midas-File-Id), so a retry of the same upload lands on the same key.
export { FILE_ID_PATTERN };
export const FILE_ID_HEADER = "X-Midas-File-Id";

export function fileKey(userId: string, fileId: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(userId)) {
    throw new Error("bad file key");
  }
  return objectKey(userId, fileId);
}

export function fileReference(fileId: string): string {
  return `file:${fileId}`;
}

export function newFileId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

// POST /files, the bytes as the body, Content-Type the file's type, X-Midas-File-Id optional.
// Answers {id, ref, size, contentType}: 201 when stored now, 200 when the id was stored before.
// Over 20 MB: 413 with {parts: true}; send it through /files/uploads instead.
async function handleUpload(c: FilesContext) {
  const requestedId = c.req.header(FILE_ID_HEADER);
  return handleSingleUpload(c, c.env, c.get("userId"), requestedId, MAX_FILE_BYTES);
}

// GET /files/:id: the caller's own file, or a file shared with them through a space. Anything else
// is 404.
async function handleDownload(c: FilesContext) {
  const fileId = c.req.param("id") ?? "";
  return handleFileDownload(c, c.env, fileId, { kind: "user", userId: c.get("userId") });
}

async function handleStart(c: FilesContext) {
  return handleUploadStart(c, c.env, c.get("userId"));
}

async function handleStatus(c: FilesContext) {
  return handleUploadStatus(c, c.env, c.get("userId"), c.req.param("uploadId") ?? "");
}

async function handlePart(c: FilesContext) {
  return handleUploadPart(c, c.env, c.get("userId"), c.req.param("uploadId") ?? "", c.req.param("partNumber") ?? "");
}

async function handleComplete(c: FilesContext) {
  return handleUploadComplete(c, c.env, c.get("userId"), c.req.param("uploadId") ?? "");
}

export const filesRoutes = new Hono<FilesEnv>();
filesRoutes.use("*", requireSession);
filesRoutes.post("/", handleUpload);
// Uploads in parts, before /:id so "uploads" is never read as a file id
filesRoutes.post("/uploads", handleStart);
filesRoutes.get("/uploads/:uploadId", handleStatus);
filesRoutes.put("/uploads/:uploadId/parts/:partNumber", handlePart);
filesRoutes.post("/uploads/:uploadId/complete", handleComplete);
filesRoutes.get("/:id", handleDownload);
