// Groceries reads Recipes' hand-off only after a person's tap (founder, 2026-11-30, pick 2): the
// shell's "Connect Groceries to Recipes" sheet must only ever follow a tap, as in the Timer. The
// page never sends the cross-Sidekick read op on open or when it is shown again; a tap on From
// Recipes (the chip under the add bar, or the row in the ••• menu) reads and puts the items on
// the list, and a later tap reads again without taking anything twice. The whole page script is
// run here in a small stand-in page with a stand-in shell store.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("../../sidekicks/grocery/index.html", import.meta.url), "utf8");

type Value = Record<string, unknown>;
type Sent = { op: string; key?: string; value?: Value; type?: string; prefix?: string };
type Listener = (event: unknown) => unknown;

const HANDOFF = {
  key: "grocery-add:abc",
  sidekick: "recipes",
  value: { items: [{ name: "Eggs", qty: 3 }, { name: "Flour", qty: 200, unit: "g" }], source: { kind: "recipe", id: "recipe:l1", title: "Lasagna" }, createdAt: "2026-11-30T17:00:00.000Z" },
};

function pageScripts(pageHtml: string): string[] {
  const found: string[] = [];
  const pattern = /<script>([\s\S]*?)<\/script>/g;
  let match = pattern.exec(pageHtml);
  while (match !== null) {
    found.push(match[1]);
    match = pattern.exec(pageHtml);
  }
  return found;
}

// A stand-in page: every element the page asks for, the listeners it adds, and a shell store
// that keeps records and answers the read op with Recipes' hand-off
function openPage(startRecords: Record<string, Value>) {
  const records: Record<string, Value> = { ...startRecords };
  const sent: Sent[] = [];
  const documentListeners: Record<string, Listener[]> = {};
  const elements: Record<string, Value> = {};

  function makeElement(id: string): Value {
    const listeners: Record<string, Listener[]> = {};
    function addListener(type: string, listener: Listener) {
      listeners[type] = listeners[type] ?? [];
      listeners[type].push(listener);
    }
    function setProperty() {
      return undefined;
    }
    function nothing() {
      return null;
    }
    return { id, innerHTML: "", hidden: false, className: "", value: "", textContent: "", dataset: {}, style: { setProperty }, listeners, addEventListener: addListener, focus: nothing, appendChild: nothing, querySelector: nothing };
  }

  function elementById(id: string) {
    if (elements[id] === undefined) {
      elements[id] = makeElement(id);
    }
    return elements[id];
  }

  function addDocumentListener(type: string, listener: Listener) {
    documentListeners[type] = documentListeners[type] ?? [];
    documentListeners[type].push(listener);
  }

  function answer(request: Sent): Value {
    if (request.op === "get") {
      return { ok: true, value: records[request.key as string] ?? null };
    }
    if (request.op === "set") {
      records[request.key as string] = request.value as Value;
      return { ok: true };
    }
    if (request.op === "delete") {
      delete records[request.key as string];
      return { ok: true };
    }
    if (request.op === "query") {
      const keys = Object.keys(records).filter(function hasPrefix(key) {
        return key.startsWith(request.prefix as string);
      });
      keys.sort();
      const found = keys.map(function asRecord(key) {
        return { key, value: records[key] };
      });
      return { ok: true, records: found };
    }
    if (request.op === "read") {
      return { ok: true, records: [HANDOFF] };
    }
    if (request.op === "shell") {
      return { ok: true, requests: [] };
    }
    return { ok: true, focus: null };
  }

  async function fetchStandIn(url: string, options: { body: string }) {
    const request = JSON.parse(options.body) as Sent;
    sent.push(request);
    const reply = answer(request);
    return { ok: true, json: async function replyJson() { return reply; } };
  }

  function noTimer() {
    return 0;
  }
  function notDark() {
    return { matches: false };
  }
  function noElements() {
    return [];
  }
  const body = makeElement("body");
  const documentStandIn = {
    getElementById: elementById,
    addEventListener: addDocumentListener,
    body,
    head: makeElement("head"),
    documentElement: makeElement("html"),
    createElement: makeElement,
    querySelectorAll: noElements,
    visibilityState: "visible",
    hidden: false,
  };
  const windowStandIn = { location: { origin: "https://grocery.test" }, matchMedia: notDark, setTimeout: noTimer, innerHeight: 800 };
  const context = vm.createContext({ document: documentStandIn, window: windowStandIn, fetch: fetchStandIn, setTimeout: noTimer, clearTimeout: noTimer, setInterval: noTimer, clearInterval: noTimer, console });
  for (const script of pageScripts(html)) {
    vm.runInContext(script, context);
  }
  return { records, sent, documentListeners, elementById };
}

async function settle() {
  for (let round = 0; round < 40; round += 1) {
    await new Promise(function nextTurn(resolve) {
      setImmediate(resolve);
    });
  }
}

function readsSent(sent: Sent[]): Sent[] {
  return sent.filter(function isRead(request) {
    return request.op === "read";
  });
}

function itemNames(records: Record<string, Value>): string[] {
  const names: string[] = [];
  for (const key of Object.keys(records)) {
    if (key.startsWith("item:")) {
      names.push(String(records[key].name));
    }
  }
  names.sort();
  return names;
}

// A tap on a control with this data-action, through the page's own click listener
function tap(page: ReturnType<typeof openPage>, action: string) {
  const control = { dataset: { action } };
  function closestControl(selector: string) {
    return selector === "[data-action]" ? control : null;
  }
  for (const listener of page.documentListeners.click ?? []) {
    listener({ target: { closest: closestControl } });
  }
}

describe("grocery: Recipes' hand-off is read only after a tap", () => {
  it("sends no read on open, nor when the page is shown again", async () => {
    const page = openPage({});
    await settle();
    expect(page.sent.length).toBeGreaterThan(0);
    for (const listener of page.documentListeners.visibilitychange ?? []) {
      listener({});
    }
    await settle();
    expect(readsSent(page.sent)).toEqual([]);
    expect(itemNames(page.records)).toEqual([]);
  });

  it("reads and takes the items on a tap on From Recipes, once each", async () => {
    const page = openPage({});
    await settle();
    tap(page, "take-recipes");
    await settle();
    expect(readsSent(page.sent)).toEqual([{ op: "read", type: "recipes.groceryAdd" }]);
    expect(itemNames(page.records)).toEqual(["Eggs", "Flour"]);
    expect(page.records["taken:recipes:abc"]).toBeTruthy();
    tap(page, "take-recipes");
    await settle();
    expect(readsSent(page.sent).length).toBe(2);
    expect(itemNames(page.records)).toEqual(["Eggs", "Flour"]);
  });

  it("offers From Recipes in the chips under the add bar and in the ••• menu", async () => {
    const page = openPage({});
    await settle();
    expect(String(page.elementById("chips").innerHTML)).toContain('data-action="take-recipes"');
    tap(page, "toggle-menu");
    await settle();
    expect(String(page.elementById("head").innerHTML)).toContain('data-action="take-recipes"');
  });
});
