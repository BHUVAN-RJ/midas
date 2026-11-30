// Groceries reads the recipes hand-off with the shell's raw read op, not an SDK call (interface
// owner agent/cross-sidekick, 2026-11-28: every page pins midas-store.js unchanged, so the op is
// POSTed like `shell`): { op: "read", type } to /_midas/store, answered
// { ok: true, records: [{ key, value, sidekick }] } or { ok: false, error }. The page's own
// readOtherSidekick is run here against a stand-in fetch.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../../sidekicks/grocery/index.html", import.meta.url), "utf8");

function readFunctionSource(pageHtml: string) {
  const start = pageHtml.indexOf("  async function readOtherSidekick(type) {");
  const end = pageHtml.indexOf("\n  }\n", start) + "\n  }\n".length;
  if (start === -1 || end <= start) {
    throw new Error("readOtherSidekick is not in index.html");
  }
  return pageHtml.slice(start, end);
}

type Sent = { url: string; body: Record<string, unknown> };

function pageReaderWith(answer: () => Promise<unknown>) {
  const sent: Sent[] = [];
  async function fetchStandIn(url: string, options: { body: string }) {
    sent.push({ url, body: JSON.parse(options.body) });
    const reply = await answer();
    return { json: async function replyJson() { return reply; } };
  }
  const context = { fetch: fetchStandIn, window: { location: { origin: "https://sidekick.test" } }, JSON, Array };
  const reader = vm.runInNewContext(readFunctionSource(html) + "\n;readOtherSidekick;", context);
  return { reader, sent };
}

describe("grocery: reading another Sidekick through the shell's read op", () => {
  it("POSTs op read with the $type to the store address and returns the records", async () => {
    const records = [{ key: "grocery-add:abc", sidekick: "recipes", value: { items: [{ name: "Eggs" }] } }];
    const { reader, sent } = pageReaderWith(async function granted() {
      return { ok: true, records };
    });
    const found = await reader("recipes.groceryAdd");
    expect(JSON.parse(JSON.stringify(found))).toEqual(records);
    expect(sent).toEqual([{ url: "https://sidekick.test/_midas/store", body: { op: "read", type: "recipes.groceryAdd" } }]);
  });

  it("takes nothing when not granted, on an old shell, or when the call fails", async () => {
    const refused = pageReaderWith(async function notGranted() {
      return { ok: false, error: "not granted" };
    });
    expect(await refused.reader("recipes.groceryAdd")).toHaveLength(0);
    const oldShell = pageReaderWith(async function unknownOp() {
      return { ok: false, error: "unknown op read" };
    });
    expect(await oldShell.reader("recipes.groceryAdd")).toHaveLength(0);
    const broken = pageReaderWith(async function failing() {
      throw new Error("offline");
    });
    expect(await broken.reader("recipes.groceryAdd")).toHaveLength(0);
  });

  it("is what the page calls on open for the hand-off", () => {
    expect(html).toContain("await readOtherSidekick(Logic.HANDOFF_TYPE)");
    expect(html).not.toContain("store.read(");
  });
});
