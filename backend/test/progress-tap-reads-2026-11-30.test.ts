// Daily Progress reads To-Do and Timer only after a person's tap (founder, 2026-11-30, pick 2;
// docs/CROSS-SIDEKICK.md). The first read of another Sidekick shows the shell's Allow sheet, so the
// page must never read on open, on coming back on screen, or when jess or the settings engine
// changes a setting. The taps that read: "Show To-Dos and Timer" on Today, a Timer-linked goal's
// chip, tapping into Add Goal (Timer), and turning To-Dos or Timer on in Make It Yours. Until a tap,
// the to-do counts and timer minutes already kept in a day:<date> summary are not wiped.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../../sidekicks/progress/index.html", import.meta.url), "utf8");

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

function dayString(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

const TODAY = dayString(0);
const YESTERDAY = dayString(-1);

// A stand-in for any element the page draws into
function fakeElement(id: string) {
  const classes = new Set<string>();
  const listeners: Record<string, Array<() => unknown>> = {};
  return {
    id,
    innerHTML: "",
    textContent: "",
    value: "",
    style: {} as Record<string, string>,
    offsetWidth: 0,
    classList: {
      toggle: function toggleClass(name: string, on?: boolean) {
        const wanted = on === undefined ? !classes.has(name) : on;
        if (wanted) {
          classes.add(name);
        } else {
          classes.delete(name);
        }
      },
      add: function addClass(name: string) {
        classes.add(name);
      },
      remove: function removeClass(name: string) {
        classes.delete(name);
      },
      contains: function hasClass(name: string) {
        return classes.has(name);
      },
    },
    listeners,
    addEventListener: function listen(name: string, handler: () => unknown) {
      listeners[name] = listeners[name] ?? [];
      listeners[name].push(handler);
    },
    appendChild: ignore,
    focus: ignore,
  };
}

function startRecords(): Map<string, Value> {
  const records = new Map<string, Value>();
  records.set("goal:study", { $type: "progress.goal", title: "Study", kind: "time", target: 60, trackId: "study", day: TODAY, order: 1, createdAt: new Date().toISOString() });
  records.set("goal:old", { $type: "progress.goal", title: "Gym", kind: "tick", day: YESTERDAY, order: 1, done: true, doneAt: new Date().toISOString(), createdAt: new Date().toISOString() });
  // Yesterday as summed when To-Do and Timer were last read: 2 of 3 with a to-do, 45 minutes
  records.set("day:" + YESTERDAY, { $type: "progress.day", done: 2, of: 3, pct: 67, met: true, minutes: 45, top: [] });
  return records;
}

async function openPage(records: Map<string, Value> = startRecords()) {
  const sent: StoreRequest[] = [];
  const documentListeners: Record<string, Array<() => unknown>> = {};
  const elements = new Map<string, ReturnType<typeof fakeElement>>();
  const outsideRecords: Record<string, Array<{ key: string; value: Value; sidekick: string }>> = {
    "todo.item": [{ key: "reminder:essay", value: { title: "Finish essay", done: false, when: TODAY, order: 1 }, sidekick: "todo" }],
    "timer.session": [{ key: "session:s1", value: { trackId: "study", dayKey: TODAY, durationSec: 1800 }, sidekick: "timer" }],
    "timer.track": [{ key: "track:study", value: { title: "Study", goalPer: "day", goalMin: 60 }, sidekick: "timer" }],
  };

  function answer(request: StoreRequest): Value {
    sent.push(request);
    if (request.op === "read") {
      return { ok: true, records: outsideRecords[String(request.type)] ?? [] };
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
          found.push({ key, value: JSON.parse(JSON.stringify(value)) });
        }
      }
      return { ok: true, records: found };
    }
    return { ok: false, error: "unknown op " + request.op };
  }

  async function fetchFromPage(url: string, requestOptions: { body: string }) {
    const reply = answer(JSON.parse(requestOptions.body) as StoreRequest);
    return { ok: true, json: async () => reply };
  }

  function elementById(id: string) {
    if (!elements.has(id)) {
      elements.set(id, fakeElement(id));
    }
    return elements.get(id);
  }

  const documentStandIn = {
    hidden: false,
    visibilityState: "visible",
    documentElement: fakeElement("html"),
    head: fakeElement("head"),
    body: fakeElement("body"),
    addEventListener: function listen(name: string, handler: () => unknown) {
      documentListeners[name] = documentListeners[name] ?? [];
      documentListeners[name].push(handler);
    },
    removeEventListener: ignore,
    getElementById: elementById,
    createElement: function makeElement() {
      return fakeElement("made");
    },
    querySelector: function noElement() {
      return null;
    },
    querySelectorAll: function noElements() {
      return [];
    },
  };

  const sandbox: Value = {
    window: { location: { origin: "sidekick://progress" } },
    document: documentStandIn,
    fetch: fetchFromPage,
    console: { warn: ignore, log: ignore },
    setTimeout, clearTimeout, setInterval: ignore, clearInterval: ignore,
    Intl, Date, Math, JSON, Promise, Array, Object, String, Number, Map, Set,
  };
  vm.createContext(sandbox);
  vm.runInContext(pageScript(html) + "\n;globalThis.__app = ProgressApp;", sandbox);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const app = sandbox.__app as any;
  await app.whenReady();
  await settle();

  async function tap(action: string, attributes: Record<string, string> = {}) {
    const element = {
      getAttribute: function attributeOf(name: string) {
        return Object.hasOwn(attributes, name) ? attributes[name] : null;
      },
      closest: function noHolder() {
        return null;
      },
    };
    await app.act(action, element);
    await settle();
  }

  async function goOffScreenAndBack() {
    documentStandIn.hidden = true;
    for (const handler of documentListeners.visibilitychange ?? []) {
      await handler();
    }
    documentStandIn.hidden = false;
    for (const handler of documentListeners.visibilitychange ?? []) {
      await handler();
    }
    await settle();
  }

  function readsSent(): string[] {
    const types: string[] = [];
    for (const request of sent) {
      if (request.op === "read") {
        types.push(String(request.type));
      }
    }
    return types;
  }

  return { app, sent, records, tap, goOffScreenAndBack, readsSent, main: elementById("main")!, elementById };
}

// Lets the page's queued writes and redraws finish
async function settle() {
  for (let round = 0; round < 20; round += 1) {
    await new Promise(function nextTurn(resolve) {
      setTimeout(resolve, 0);
    });
  }
}

describe("Daily Progress reads To-Do and Timer only after a tap", () => {
  it("opening the page and coming back on screen read nothing from To-Do or Timer", async () => {
    const page = await openPage();
    expect(page.app.state.loaded).toBe(true);
    await page.goOffScreenAndBack();
    expect(page.readsSent()).toEqual([]);
  });

  it("before the tap Today offers it; after it Today shows the to-do and the Timer's minutes", async () => {
    const page = await openPage();
    expect(page.main.innerHTML).toContain('data-action="show-links"');
    expect(page.main.innerHTML).not.toContain("Finish essay");
    await page.tap("show-links");
    expect(page.readsSent().sort()).toEqual(["timer.session", "timer.track", "todo.item"]);
    expect(page.main.innerHTML).toContain("Finish essay");
    expect(page.main.innerHTML).not.toContain('data-action="show-links"');
    expect(page.app.state.outside.sessions.length).toBe(1);
  });

  it("off screen and back, the next read again waits for a tap", async () => {
    const page = await openPage();
    await page.tap("show-links");
    const readsAfterTap = page.readsSent().length;
    await page.goOffScreenAndBack();
    expect(page.readsSent().length).toBe(readsAfterTap);
    expect(page.main.innerHTML).toContain('data-action="show-links"');
  });

  it("a settings change from jess or the engine reads nothing", async () => {
    const records = startRecords();
    records.set("settings:self", { $type: "progress.settings", todoLink: false, timerLink: false });
    const page = await openPage(records);
    records.set("settings:self", { $type: "progress.settings", todoLink: true, timerLink: true });
    await page.app.drawSettings();
    await settle();
    expect(page.app.state.records.some(function isOn(entry: { key: string; value: Value }) {
      return entry.key === "settings:self" && entry.value.todoLink === true;
    })).toBe(true);
    expect(page.readsSent()).toEqual([]);
  });

  it("turning To-Dos on in Make It Yours is a tap and reads To-Do", async () => {
    const records = startRecords();
    records.set("settings:self", { $type: "progress.settings", todoLink: false });
    const page = await openPage(records);
    const picks = ["cap", "counts", "unfinished", "visual", "streak", "logYesterday", "review", "reviewTime", "todoLink"];
    await page.tap("set-option", { "data-pick": String(picks.indexOf("todoLink")), "data-value": "0" });
    expect(page.readsSent()).toEqual(["todo.item"]);
  });

  it("tapping a Timer-linked goal's chip reads Timer and logs nothing by hand", async () => {
    const page = await openPage();
    await page.tap("log-plus", { "data-key": "goal:study" });
    expect(page.readsSent().sort()).toEqual(["timer.session", "timer.track"]);
    const goal = page.records.get("goal:study")!;
    expect(goal.value ?? 0).toBe(0);
    expect(goal.done).toBeUndefined();
  });

  it("tapping into Add Goal reads Timer for its track chips", async () => {
    const page = await openPage();
    const input = page.elementById("addInput")!;
    for (const handler of input.listeners.focus ?? []) {
      await handler();
    }
    await settle();
    expect(page.readsSent().sort()).toEqual(["timer.session", "timer.track"]);
  });

  it("until a tap, a kept day summary keeps its to-do counts and timer minutes", async () => {
    const page = await openPage();
    await page.goOffScreenAndBack();
    expect(page.records.get("day:" + YESTERDAY)).toEqual({ $type: "progress.day", done: 2, of: 3, pct: 67, met: true, minutes: 45, top: [] });
  });
});
