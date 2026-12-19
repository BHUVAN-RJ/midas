import { createHash } from "node:crypto";
import { expect } from "vitest";
import app from "../../src/index";
import { makeFakeR2 } from "./fake-r2";
import { makeMigratedD1 } from "./migrated-d1";

// Shared set-up for the media-guests tests (staging round, founder 2026-12-19;
// docs/briefs/staging-round-2026-12-19.md): a Photo Reel space with people, invites, a web guest,
// and an R2 stand-in that also does multipart uploads by R2's own rules, so a server that sends
// parts R2 would refuse fails here too.

export const SPACE = "sp_PhotoReel00001";
export const SECOND_SPACE = "sp_PhotoReel00002";
export const TIME = "2026-12-19T18:00:00.000Z";

const REEL_TYPES = {
  "post:": { $type: "reel.post", schema: { type: "object", properties: { $type: { type: "string" }, by: { type: "string" }, photos: { type: "array", items: { type: "string" } }, caption: { type: "string" } } } },
  "story:": { $type: "reel.story", schema: { type: "object", properties: { $type: { type: "string" }, by: { type: "string" }, photo: { type: "string" } } } },
  "comment:": { $type: "reel.comment", schema: { type: "object", properties: { $type: { type: "string" }, by: { type: "string" }, post: { type: "string" }, text: { type: "string" } } } },
};

export const GUEST_PAGE_HTML = "<!doctype html><html><head><title>Photo Reel</title></head><body><p>reel page</p></body></html>";

// R2's multipart rules: every part but the last at least 5 MiB, all parts but the last the same size.
const R2_MIN_PART = 5 * 1024 * 1024;

type PendingUpload = { key: string; contentType: string | null; parts: Map<number, { etag: string; bytes: Uint8Array }> };

async function bytesOf(value: unknown): Promise<Uint8Array> {
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (value instanceof Uint8Array) {
    return value;
  }
  if (typeof value === "string") {
    return new TextEncoder().encode(value);
  }
  throw new Error("fake multipart cannot read this part");
}

export function makeMultipartR2() {
  const base = makeFakeR2();
  const uploads = new Map<string, PendingUpload>();
  let counter = 0;
  const calls = { parts: 0, completes: 0 };

  function multipartFor(key: string, uploadId: string) {
    async function uploadPart(partNumber: number, value: unknown) {
      const upload = uploads.get(uploadId);
      if (upload === undefined || upload.key !== key) {
        throw new Error("NoSuchUpload");
      }
      const bytes = await bytesOf(value);
      counter += 1;
      const etag = `etag-${counter}`;
      upload.parts.set(partNumber, { etag, bytes });
      calls.parts += 1;
      return { partNumber, etag };
    }
    async function complete(listed: Array<{ partNumber: number; etag: string }>) {
      const upload = uploads.get(uploadId);
      if (upload === undefined || upload.key !== key) {
        throw new Error("NoSuchUpload");
      }
      const chunks: Uint8Array[] = [];
      for (let index = 0; index < listed.length; index += 1) {
        const stored = upload.parts.get(listed[index].partNumber);
        if (stored === undefined || stored.etag !== listed[index].etag) {
          throw new Error("InvalidPart");
        }
        const isLast = index === listed.length - 1;
        if (!isLast && stored.bytes.length < R2_MIN_PART) {
          throw new Error("EntityTooSmall");
        }
        if (!isLast && index > 0 && stored.bytes.length !== chunks[0].length) {
          throw new Error("parts must be the same size");
        }
        chunks.push(stored.bytes);
      }
      let total = 0;
      for (const chunk of chunks) {
        total += chunk.length;
      }
      const joined = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        joined.set(chunk, offset);
        offset += chunk.length;
      }
      await base.put(key, joined, { httpMetadata: { contentType: upload.contentType ?? undefined } });
      uploads.delete(uploadId);
      calls.completes += 1;
      return { key, size: total };
    }
    async function abort() {
      uploads.delete(uploadId);
    }
    return { key, uploadId, uploadPart, complete, abort };
  }

  async function createMultipartUpload(key: string, options?: { httpMetadata?: { contentType?: string } }) {
    counter += 1;
    const uploadId = `r2-upload-${counter}`;
    uploads.set(uploadId, { key, contentType: options?.httpMetadata?.contentType ?? null, parts: new Map() });
    return multipartFor(key, uploadId);
  }

  function resumeMultipartUpload(key: string, uploadId: string) {
    return multipartFor(key, uploadId);
  }

  return { ...base, createMultipartUpload, resumeMultipartUpload, calls };
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function makeEnv() {
  const bundles = makeFakeR2({
    "sidekicks/photo-reel/current.json": JSON.stringify({ version: "v1", scriptHashes: [] }),
    "sidekicks/photo-reel/v1/manifest.json": JSON.stringify({ id: "photo-reel", name: "Photo Reel", icon: { symbol: "camera", background: "#111111" }, reads: [], types: REEL_TYPES }),
    "sidekicks/photo-reel/v1/index.html": GUEST_PAGE_HTML,
  });
  return { DB: makeMigratedD1(), BUNDLES: bundles, FILES: makeMultipartR2() };
}

export type TestEnv = ReturnType<typeof makeEnv>;

export function addUser(env: TestEnv, userId: string): string {
  const token = `token-${userId}`;
  env.DB.execute("INSERT OR IGNORE INTO users (id, name, created_at) VALUES (?, ?, 'then')", userId, userId.slice(2));
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'then', ?)", sha256Hex(token), userId, Date.now() + 3600000);
  return token;
}

let opCounter = 0;

export type Op = { key: string; value?: unknown; deleted?: boolean };
export type PushReply = { accepted: string[]; rejected: Array<{ opId: string; error: string }> };

export async function push(env: TestEnv, token: string, ops: Op[]): Promise<PushReply> {
  const fullOps = [];
  for (const op of ops) {
    opCounter += 1;
    fullOps.push({ opId: `mg-op-${String(opCounter).padStart(6, "0")}`, sidekickId: "photo-reel", key: op.key, value: op.value, deleted: op.deleted ?? false, clientTime: TIME });
  }
  const response = await app.request("/sync/push", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ ops: fullOps }) }, env);
  expect(response.status).toBe(200);
  return (await response.json()) as PushReply;
}

export async function postJson(env: TestEnv, path: string, token: string | null, body: unknown, headers: Record<string, string> = {}) {
  const allHeaders: Record<string, string> = { "Content-Type": "application/json", ...headers };
  if (token !== null) {
    allHeaders.Authorization = `Bearer ${token}`;
  }
  return app.request(path, { method: "POST", headers: allHeaders, body: JSON.stringify(body) }, env);
}

export function k(innerKey: string, spaceId = SPACE): string {
  return `~${spaceId}/${innerKey}`;
}

// The owner's space with "me" (the owner) and one more person as a name only.
export async function makeSpace(env: TestEnv, ownerToken: string, spaceId: string, otherPersonId: string) {
  const reply = await push(env, ownerToken, [
    { key: k("space:info", spaceId), value: { $type: "midas.space", name: "Reel", owner: "me" } },
    { key: k("person:me", spaceId), value: { $type: "midas.person", name: "Bhuvan" } },
    { key: k(`person:${otherPersonId}`, spaceId), value: { $type: "midas.person", name: otherPersonId } },
  ]);
  expect(reply.rejected).toEqual([]);
}

export async function invite(env: TestEnv, ownerToken: string, spaceId: string, personId: string): Promise<string> {
  const response = await postJson(env, `/spaces/${spaceId}/invites`, ownerToken, { personId });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { url: string };
  return body.url.slice(body.url.lastIndexOf("/") + 1);
}

export async function claim(env: TestEnv, token: string, inviteToken: string) {
  const response = await postJson(env, "/invites/claim", token, { token: inviteToken });
  expect(response.status).toBe(200);
}

export async function openAsGuest(env: TestEnv, inviteToken: string): Promise<string> {
  const response = await app.request(`/i/${inviteToken}`, { method: "GET" }, env);
  expect(response.status).toBe(302);
  const cookie = response.headers.get("Set-Cookie") ?? "";
  return cookie.split(";")[0];
}

export async function uploadFile(env: TestEnv, token: string, bytes: Uint8Array, fileId: string) {
  const response = await app.request("/files", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg", "X-Midas-File-Id": fileId }, body: bytes }, env);
  expect(response.status).toBe(201);
}

export async function readFile(env: TestEnv, token: string, fileId: string) {
  return app.request(`/files/${fileId}`, { headers: { Authorization: `Bearer ${token}` } }, env);
}

export async function guestRead(env: TestEnv, cookie: string, fileId: string) {
  return app.request(`/_midas/files/${fileId}`, { headers: { Cookie: cookie } }, env);
}

export async function guestStore(env: TestEnv, cookie: string, body: Record<string, unknown>) {
  const response = await postJson(env, "/_midas/store", null, body, { Cookie: cookie });
  return (await response.json()) as Record<string, unknown>;
}

export function patternBytes(length: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) {
    bytes[index] = (index * 31 + seed) & 0xff;
  }
  return bytes;
}
