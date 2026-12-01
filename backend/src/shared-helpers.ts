// Shared Worker helpers, one copy each (build 47 clean-up, founder 2026-11-29).
// No runtime imports here: some src files that use these (jess.ts, voice.ts, the repair models)
// are also loaded straight into Node by the bench and eval scripts, so this module may only use
// type-only imports and syntax Node can strip.
import type { Context } from "hono";

// Prepares and binds in one named step.
export function boundStatement(db: D1Database, sql: string, ...params: unknown[]): D1PreparedStatement {
  const prepared = db.prepare(sql);
  return prepared.bind(...params);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The request's JSON body when it is any object, arrays included (they pass through as they are);
// invalid or missing JSON gives {}.
export async function readJsonBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const body = await c.req.json();
    if (typeof body === "object" && body !== null) {
      return body as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

// The request's JSON body only when it is a plain object; an array, anything else, or invalid or
// missing JSON gives {}.
export async function readJsonObjectBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const body = await c.req.json();
    if (isPlainObject(body)) {
      return body;
    }
    return {};
  } catch {
    return {};
  }
}

// Global fetch, looked up at call time, so a passed reference is never detached from the Worker.
export function workerFetch(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, init);
}

// Runs work after the response, in waitUntil; without an execution context (a test that passes
// none) it runs before the response instead.
export async function runAfterResponse(c: Context, work: Promise<unknown>): Promise<void> {
  let executionContext: { waitUntil(promise: Promise<unknown>): void } | null = null;
  try {
    executionContext = c.executionCtx;
  } catch {
    executionContext = null;
  }
  if (executionContext === null) {
    await work;
    return;
  }
  executionContext.waitUntil(work);
}

export async function userExists(db: D1Database, userId: string): Promise<boolean> {
  const statement = boundStatement(db, "SELECT 1 AS found FROM users WHERE id = ?", userId);
  const row = await statement.first();
  return row !== null;
}

// Cuts text to at most `limit` characters, counted as a person would (an emoji is one), ending
// with "…" when anything was cut.
export function cutToLength(text: string, limit: number): string {
  const characters = Array.from(text);
  if (characters.length <= limit) {
    return text;
  }
  return `${characters.slice(0, limit - 1).join("")}…`;
}

// What an OpenRouter reply says the call cost, in US dollars; 0 when it does not say.
export function openRouterCostOf(json: Record<string, unknown> | null): number {
  const usage = json?.usage as { cost?: unknown } | undefined;
  return typeof usage?.cost === "number" ? usage.cost : 0;
}

const textEncoder = new TextEncoder();

export function bytesToHex(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let hex = "";
  for (const byte of view) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(text));
  return bytesToHex(digest);
}

export async function sha256Bytes(text: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(text));
  return new Uint8Array(digest);
}

// Compares digests of equal length without stopping at the first difference.
export function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

// User ids are base64url (auth.ts randomId); nothing here can leave the users/ prefix.
const BUNDLE_USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// Where a Sidekick's base bundle lives in R2.
export function sidekickBasePrefix(sidekickId: string): string {
  return `sidekicks/${sidekickId}`;
}

// Where one user's own copy of a Sidekick lives in R2; a user id that is not one throws.
export function sidekickUserPrefix(sidekickId: string, userId: string): string {
  if (!BUNDLE_USER_ID_PATTERN.test(userId)) {
    throw new Error("bad user id");
  }
  return `sidekicks/${sidekickId}/users/${userId}`;
}
