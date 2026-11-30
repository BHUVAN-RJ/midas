// The shared Worker helpers added in the build 47 clean-up (src/shared-helpers.ts, founder
// 2026-11-29): the two JSON body readers, cutting text, hashes, bundle prefixes, OpenRouter cost
// and running work after the response.
import { Hono } from "hono";
import type { Context } from "hono";
import { describe, expect, it } from "vitest";
import {
  cutToLength,
  openRouterCostOf,
  readJsonBody,
  readJsonObjectBody,
  runAfterResponse,
  sameBytes,
  sha256Bytes,
  sha256Hex,
  sidekickBasePrefix,
  sidekickUserPrefix,
} from "../src/shared-helpers";

async function echoAnyBody(c: Context) {
  const body = await readJsonBody(c);
  return c.json({ body });
}

async function echoObjectBody(c: Context) {
  const body = await readJsonObjectBody(c);
  return c.json({ body });
}

const bodyApp = new Hono();
bodyApp.post("/any", echoAnyBody);
bodyApp.post("/object", echoObjectBody);

async function postBody(path: string, rawBody: string | null): Promise<unknown> {
  const init: RequestInit = { method: "POST", headers: { "content-type": "application/json" } };
  if (rawBody !== null) {
    init.body = rawBody;
  }
  const response = await bodyApp.request(path, init);
  const reply = (await response.json()) as { body: unknown };
  return reply.body;
}

describe("readJsonBody and readJsonObjectBody", () => {
  it("both return an object body as sent", async () => {
    expect(await postBody("/any", '{"a":1}')).toEqual({ a: 1 });
    expect(await postBody("/object", '{"a":1}')).toEqual({ a: 1 });
  });

  it("differ on an array: readJsonBody passes it through, readJsonObjectBody gives {}", async () => {
    expect(await postBody("/any", "[1,2]")).toEqual([1, 2]);
    expect(await postBody("/object", "[1,2]")).toEqual({});
  });

  it("give {} for a scalar, invalid JSON or no body", async () => {
    for (const path of ["/any", "/object"]) {
      expect(await postBody(path, "3")).toEqual({});
      expect(await postBody(path, "{not json")).toEqual({});
      expect(await postBody(path, null)).toEqual({});
    }
  });
});

describe("cutToLength", () => {
  it("counts an emoji as one character and ends a cut with …", () => {
    expect(cutToLength("ab😀cd", 3)).toBe("ab…");
    expect(cutToLength("ab😀", 3)).toBe("ab😀");
    expect(cutToLength("short", 10)).toBe("short");
  });
});

describe("hashes", () => {
  it("sha256Hex gives the standard digest", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("sha256Bytes is the same digest as bytes", async () => {
    const bytes = await sha256Bytes("abc");
    expect(bytes.length).toBe(32);
    expect(bytes[0]).toBe(0xba);
    expect(bytes[31]).toBe(0xad);
  });

  it("sameBytes is true only for equal bytes of equal length", async () => {
    const first = await sha256Bytes("abc");
    const again = await sha256Bytes("abc");
    const other = await sha256Bytes("abd");
    expect(sameBytes(first, again)).toBe(true);
    expect(sameBytes(first, other)).toBe(false);
    expect(sameBytes(first, first.slice(0, 31))).toBe(false);
  });
});

describe("bundle prefixes", () => {
  it("name the base and the user's copy", () => {
    expect(sidekickBasePrefix("reminders")).toBe("sidekicks/reminders");
    expect(sidekickUserPrefix("reminders", "u_1-A")).toBe("sidekicks/reminders/users/u_1-A");
  });

  it("refuses a user id that could leave the users/ prefix", () => {
    function prefixWithSlash() {
      return sidekickUserPrefix("reminders", "a/b");
    }
    expect(prefixWithSlash).toThrow("bad user id");
  });
});

describe("openRouterCostOf", () => {
  it("reads usage.cost, else 0", () => {
    expect(openRouterCostOf({ usage: { cost: 0.0012 } })).toBe(0.0012);
    expect(openRouterCostOf({ usage: { cost: "0.1" } })).toBe(0);
    expect(openRouterCostOf({})).toBe(0);
    expect(openRouterCostOf(null)).toBe(0);
  });
});

describe("runAfterResponse", () => {
  it("awaits the work itself when there is no execution context", async () => {
    let finished = false;
    async function slowWork() {
      await new Promise<void>(function resolveSoon(resolve) {
        setTimeout(resolve, 10);
      });
      finished = true;
    }
    const contextWithoutExecution = {
      get executionCtx(): ExecutionContext {
        throw new Error("This context does not have an ExecutionContext");
      },
    } as unknown as Context;
    await runAfterResponse(contextWithoutExecution, slowWork());
    expect(finished).toBe(true);
  });

  it("hands the work to waitUntil when there is one", async () => {
    const handed: Promise<unknown>[] = [];
    function waitUntil(promise: Promise<unknown>) {
      handed.push(promise);
    }
    const contextWithExecution = { executionCtx: { waitUntil } } as unknown as Context;
    const work = Promise.resolve("done");
    await runAfterResponse(contextWithExecution, work);
    expect(handed).toEqual([work]);
  });
});
