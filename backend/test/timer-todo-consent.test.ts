// Timer and To-Do through the shell's cross-Sidekick piece (founder, 2026-11-28: a write into another
// Sidekick only as the direct result of a person's tap; shell piece agent/cross-sidekick). The first
// read or tick shows the shell's Allow sheet, so the page must never read To-Do when it opens or
// comes back on screen, only after a tap (opening the track picker). And the tick must be the first
// thing the Done tap sends: the shell accepts update-shared only within 1.5 s of the finger tap.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../../sidekicks/timer/index.html", import.meta.url), "utf8");

type Value = Record<string, unknown>;
type StoreRequest = { op: string; key?: string; value?: Value; prefix?: string; type?: string };

function pageScript(pageHtml: string) {
  const start = pageHtml.indexOf("<script>") + "<script>".length;
  const end = pageHtml.indexOf("</script>", start);
  return pageHtml.slice(start, end);
}

function ignore() {
  // timers and the look are not part of these checks
}

async function openPage() {
  const records = new Map<string, Value>();
  const sent: string[] = [];
  const listeners: Record<string, () => Promise<void>> = {};
  const todo = { title: "Finish essay", done: false, order: 1 };

  function answer(request: StoreRequest): Value {
    sent.push(request.op);
    if (request.op === "read") {
      return { ok: true, records: [{ key: "reminder:essay", value: todo, sidekick: "todo" }] };
    }
    if (request.op === "update-shared") {
      return { ok: true, value: todo };
    }
    if (request.op === "set") {
      records.set(String(request.key), request.value as Value);
      return { ok: true };
    }
    if (request.op === "get") {
      return { ok: true, value: records.get(String(request.key)) ?? null };
    }
    if (request.op === "delete") {
      records.delete(String(request.key));
      return { ok: true };
    }
    if (request.op === "query") {
      const found: Array<{ key: string; value: Value }> = [];
      for (const [key, value] of records) {
        if (key.startsWith(String(request.prefix))) {
          found.push({ key, value });
        }
      }
      return { ok: true, records: found };
    }
    return { ok: false, error: "unknown op " + request.op };
  }

  async function fetchFromPage(url: string, requestOptions: { body: string }) {
    const reply = answer(JSON.parse(requestOptions.body) as StoreRequest);
    return { json: async () => reply };
  }

  function listen(name: string, handler: () => Promise<void>) {
    listeners[name] = handler;
  }

  const main = { innerHTML: "" };
  const sandbox: Value = {
    window: { location: { origin: "sidekick://timer" } },
    document: {
      visibilityState: "visible", documentElement: null, addEventListener: listen,
      getElementById: function elementById(id: string) {
        return id === "main" ? main : null;
      },
      querySelector: function noElement() {
        return null;
      },
    },
    fetch: fetchFromPage,
    console: { warn: ignore, log: ignore },
    setTimeout, clearTimeout, setInterval: ignore,
    Intl, Date, Math, JSON, Promise, Array, Object, String, Number,
  };
  vm.createContext(sandbox);
  vm.runInContext(pageScript(html) + "\n;globalThis.__app = TimerApp;", sandbox);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const app = sandbox.__app as any;
  await app.whenReady();

  async function tap(action: string, attributes: Record<string, string> = {}) {
    const element = {
      getAttribute: function attributeOf(name: string) {
        return Object.hasOwn(attributes, name) ? attributes[name] : null;
      },
    };
    await app.act(action, element);
  }

  return { app, sent, listeners, records, tap };
}

function sessionKey(records: Map<string, Value>) {
  for (const key of records.keys()) {
    if (key.startsWith("session:")) {
      return key;
    }
  }
  throw new Error("no session");
}

describe("Timer and To-Do: the Allow sheet only after a tap", () => {
  it("opening the page and coming back on screen never read or write To-Do", async () => {
    const page = await openPage();
    await page.listeners.visibilitychange();
    expect(page.sent).not.toContain("read");
    expect(page.sent).not.toContain("update-shared");
  });

  it("opening the track picker reads To-Do", async () => {
    const page = await openPage();
    await page.tap("open-track-picker");
    expect(page.sent).toContain("read");
  });

  it("the Done tap sends the tick before anything else", async () => {
    const page = await openPage();
    await page.tap("open-track-picker");
    await page.tap("choose-todo", { "data-sidekick": "todo", "data-key": "reminder:essay" });
    await page.tap("start", { "data-mode": "stopwatch", "data-minutes": "0" });
    const before = page.sent.length;
    await page.tap("finish-todo", { "data-key": sessionKey(page.records) });
    expect(page.sent[before]).toBe("update-shared");
  });
});
