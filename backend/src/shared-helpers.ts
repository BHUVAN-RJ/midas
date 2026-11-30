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
