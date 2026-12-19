import { webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { withGuestWebBits } from "../src/guest-web-pages";

// Web guests upload with no size cap (founder, 2026-12-19; docs/briefs/staging-round-2026-12-19.md
// media-guests (b)). The page's own store (shell/sdk/midas-store.js) is pasted unchanged into every
// bundle and sends a file in one request, which the server takes only up to 20 MB. On the web, the
// script the server adds to the guest's page wraps store.putFile once the page has run: a larger file
// goes to /_midas/files/uploads in parts, skipping parts the server already has (resume); a small
// one still goes through the page's own putFile. This runs that very script against a stand-in page.

const MB = 1024 * 1024;

type FetchCall = { url: string; method: string; body: unknown };

// A Blob stand-in: only size, type, slice and arrayBuffer are used, so no real 30 MB is allocated.
function fakeBlob(size: number, type: string, offset = 0) {
  return {
    size,
    type,
    slice(start: number, end: number) {
      const sliceEnd = Math.min(end, size);
      return fakeBlob(sliceEnd - start, type, offset + start);
    },
    async arrayBuffer() {
      return { byteLength: size, offset };
    },
  };
}

function guestScript(): string {
  const html = withGuestWebBits("<!doctype html><html><head></head><body></body></html>");
  const match = /<script data-midas-guest>([\s\S]*?)<\/script>/.exec(html);
  if (match === null) {
    throw new Error("no guest script in the page");
  }
  return match[1];
}

function runPage(alreadyHave: number[]) {
  const calls: FetchCall[] = [];
  const onePutCalls: unknown[] = [];
  async function onePut(blob: unknown) {
    onePutCalls.push(blob);
    return "file:small0001";
  }
  async function fakeFetch(url: string, init: { method?: string; body?: unknown }) {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ url, method: init.method ?? "GET", body });
    let reply: Record<string, unknown> = { ok: true };
    if (url === "/_midas/files/uploads") {
      const parts = [];
      for (const partNumber of alreadyHave) {
        parts.push({ partNumber, size: 8 * MB });
      }
      reply = { ok: true, done: false, uploadId: "up_1", fileId: (body as { fileId: string }).fileId, partSize: 8 * MB, parts };
    } else if (url.endsWith("/complete")) {
      reply = { ok: true, ref: "file:big0001", id: "big0001" };
    }
    return { ok: true, status: 200, json: async () => reply };
  }
  const page: Record<string, unknown> = {
    store: { putFile: onePut },
    fetch: fakeFetch,
    crypto: webcrypto,
    document: { readyState: "complete", addEventListener() {} },
    Uint8Array,
    Math,
    JSON,
    Error,
  };
  page.window = page;
  runInNewContext(guestScript(), page);
  const store = page.store as { putFile: (blob: unknown) => Promise<string> };
  return { store, calls, onePutCalls };
}

describe("store.putFile on a guest's web page", () => {
  it("sends a 30 MB video in 8 MB parts, then completes, and answers the file reference", async () => {
    const { store, calls, onePutCalls } = runPage([]);
    const ref = await store.putFile(fakeBlob(30 * MB, "video/mp4"));
    expect(ref).toBe("file:big0001");
    expect(onePutCalls).toEqual([]);
    const start = calls[0];
    expect(start.url).toBe("/_midas/files/uploads");
    expect(start.method).toBe("POST");
    expect(start.body).toMatchObject({ contentType: "video/mp4", partSize: 8 * MB });
    expect((start.body as { fileId: string }).fileId).toMatch(/^[0-9a-f]{32}$/);
    const partCalls = calls.slice(1, -1);
    const partUrls = [];
    for (const call of partCalls) {
      partUrls.push(`${call.method} ${call.url} ${(call.body as { byteLength: number }).byteLength}`);
    }
    expect(partUrls).toEqual([
      `PUT /_midas/files/uploads/up_1/parts/1 ${8 * MB}`,
      `PUT /_midas/files/uploads/up_1/parts/2 ${8 * MB}`,
      `PUT /_midas/files/uploads/up_1/parts/3 ${8 * MB}`,
      `PUT /_midas/files/uploads/up_1/parts/4 ${6 * MB}`,
    ]);
    expect(calls[calls.length - 1].url).toBe("/_midas/files/uploads/up_1/complete");
  });

  it("skips the parts the server already has", async () => {
    const { store, calls } = runPage([1, 2]);
    await store.putFile(fakeBlob(30 * MB, "video/mp4"));
    const partUrls = [];
    for (const call of calls) {
      if (call.method === "PUT") {
        partUrls.push(call.url);
      }
    }
    expect(partUrls).toEqual(["/_midas/files/uploads/up_1/parts/3", "/_midas/files/uploads/up_1/parts/4"]);
  });

  it("a file up to 20 MB still goes through the page's own putFile", async () => {
    const { store, calls, onePutCalls } = runPage([]);
    const small = fakeBlob(20 * MB, "image/jpeg");
    const ref = await store.putFile(small);
    expect(ref).toBe("file:small0001");
    expect(onePutCalls).toEqual([small]);
    expect(calls).toEqual([]);
  });
});
