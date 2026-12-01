// Delete means hide in Groceries (founder, 2026-11-30, pick 1): a swiped-away item and an item a
// removed recipe leaves with nothing go to a hidden:item-<id> record { $type grocery.hidden,
// hiddenAt, key, value } written first, then leave the list; the page's Undo puts the item back
// and drops the hidden copy. Clear Cart stays a real delete. No bin, no restore. The tools
// (grocery.remove, grocery.remove_recipe) do the same. The page is run here in a small stand-in
// page with a stand-in shell store; the tools are loaded the way the deploy gate loads them.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/grocery/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

const NOW = "2026-11-30T18:00:00.000Z";

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };
type Sent = { op: string; key?: string; value?: Value; prefix?: string };
type Listener = (event: unknown) => unknown;

function item(name: string, fields: Value = {}): Value {
  return { $type: "grocery.item", name, list: "main", done: false, waiting: false, aisle: "other", createdAt: "2026-11-29T18:00:00.000Z", order: 1, mine: true, ...fields };
}

const LASAGNA = { kind: "recipe", id: "recipe:b21c", title: "Lasagna" };

function startRecords(): Records {
  return [
    { key: "item:a", value: item("Milk", { qty: 2, aisle: "dairy" }) },
    { key: "item:b", value: item("Eggs", { qty: 5, aisle: "dairy", from: [{ ...LASAGNA, qty: 3 }] }) },
    { key: "item:c", value: item("Chopped tomatoes", { qty: 2, unit: "can", aisle: "pantry", mine: undefined, from: [{ ...LASAGNA, qty: 2, unit: "can" }] }) },
    { key: "item:d", value: item("Bread", { done: true, doneAt: "2026-11-30T17:00:00.000Z", aisle: "bakery" }) },
    { key: "settings:self", value: { $type: "grocery.settings", preset: "custom", look: "paper", group: "recipe" } },
  ];
}

function call(verb: string, input: Value, records: Records = startRecords()): Outcome {
  const outcome = tools.handlers[verb](input, JSON.parse(JSON.stringify(records)), NOW);
  return JSON.parse(JSON.stringify(outcome));
}

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

function keysOf(ops: Array<{ op: string; key?: string }>): string[] {
  return ops.map(function opAndKey(op) {
    return op.op + " " + op.key;
  });
}

function hiddenOps(ops: Array<{ key?: string }>) {
  return ops.filter(function isHidden(op) {
    return String(op.key).startsWith("hidden:");
  });
}

describe("grocery tools: remove and remove_recipe hide", () => {
  it("remove writes the hidden copy first, then takes the item off", () => {
    const outcome = call("remove", { name: "milk" });
    expect(keysOf(outcome.ops!)).toEqual(["set hidden:item-a", "delete item:a"]);
    const hidden = outcome.ops![0].value!;
    expect(hidden).toEqual({ $type: "grocery.hidden", hiddenAt: NOW, key: "item:a", value: startRecords()[0].value });
    expect(schemaProblem("hidden:item-a", hidden)).toBeNull();
  });

  it("remove_recipe hides an item it leaves with nothing and keeps the rest", () => {
    const outcome = call("remove_recipe", { recipe: "lasagna" });
    const keys = keysOf(outcome.ops!);
    expect(keys).toContain("set item:b");
    expect(keys.indexOf("set hidden:item-c")).toBeGreaterThan(-1);
    expect(keys.indexOf("set hidden:item-c")).toBeLessThan(keys.indexOf("delete item:c"));
    expect(hiddenOps(outcome.ops!).length).toBe(1);
    const hidden = outcome.ops!.find(function isTomatoes(op) {
      return op.key === "hidden:item-c";
    })!.value!;
    expect(hidden.value).toMatchObject({ name: "Chopped tomatoes", qty: 2, unit: "can" });
    expect(schemaProblem("hidden:item-c", hidden)).toBeNull();
  });

  it("clear_cart still deletes outright", () => {
    const outcome = call("clear_cart", {});
    expect(keysOf(outcome.ops!)).toEqual(["delete item:d"]);
  });

  it("the manifest declares the hidden: type", () => {
    expect(manifest.types["hidden:"].$type).toBe("grocery.hidden");
  });
});

/* ---------- The page ---------- */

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

function openPage(start: Records) {
  const records: Record<string, Value> = {};
  for (const record of start) {
    records[record.key] = record.value;
  }
  const sent: Sent[] = [];
  const documentListeners: Record<string, Listener[]> = {};
  const elements: Record<string, Value & { listeners: Record<string, Listener[]> }> = {};

  function makeElement(id: string) {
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
      return { ok: true, records: [] };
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
  const documentStandIn = {
    getElementById: elementById,
    addEventListener: addDocumentListener,
    body: makeElement("body"),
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

function fire(page: ReturnType<typeof openPage>, type: string, event: unknown) {
  for (const listener of page.documentListeners[type] ?? []) {
    listener(event);
  }
}

// A swipe to the left on the item's row, through the page's own pointer listeners
function swipeLeft(page: ReturnType<typeof openPage>, key: string) {
  const inner = { style: {} };
  const background = { className: "" };
  function partOfRow(selector: string) {
    return selector === ".row-bg" ? background : inner;
  }
  const row = { dataset: { key }, querySelector: partOfRow };
  function closestRow(selector: string) {
    return selector === ".row" ? row : null;
  }
  const target = { closest: closestRow };
  fire(page, "pointerdown", { target, clientX: 300, clientY: 100 });
  fire(page, "pointermove", { target, clientX: 250, clientY: 100 });
  fire(page, "pointermove", { target, clientX: 150, clientY: 100 });
  fire(page, "pointerup", { target, clientX: 150, clientY: 100 });
}

function tapUndo(page: ReturnType<typeof openPage>) {
  const undo = page.elementById("toast-undo");
  for (const listener of undo.listeners.click ?? []) {
    listener({});
  }
}

function writesAfter(sent: Sent[], from: number): string[] {
  const writes: string[] = [];
  for (const request of sent.slice(from)) {
    if (request.op === "set" || request.op === "delete") {
      if (!String(request.key).startsWith("widget:") && !String(request.key).startsWith("settings:")) {
        writes.push(request.op + " " + request.key);
      }
    }
  }
  return writes;
}

describe("grocery page: swipe-remove and remove-recipe hide", () => {
  it("a swipe to the left hides the item, and Undo puts it back and drops the hidden copy", async () => {
    const page = openPage(startRecords());
    await settle();
    const before = page.sent.length;
    swipeLeft(page, "item:a");
    await settle();
    expect(writesAfter(page.sent, before)).toEqual(["set hidden:item-a", "delete item:a"]);
    expect(page.records["hidden:item-a"]).toMatchObject({ key: "item:a", value: { name: "Milk", qty: 2 } });
    expect(page.records["item:a"]).toBeUndefined();
    const afterHide = page.sent.length;
    tapUndo(page);
    await settle();
    expect(writesAfter(page.sent, afterHide).sort()).toEqual(["delete hidden:item-a", "set item:a"]);
    expect(page.records["item:a"]).toMatchObject({ name: "Milk", qty: 2 });
    expect(page.records["hidden:item-a"]).toBeUndefined();
  });

  it("Remove on a recipe hides what it leaves with nothing", async () => {
    const page = openPage(startRecords());
    await settle();
    const before = page.sent.length;
    const control = { dataset: { action: "remove-recipe", recipe: "recipe:b21c" } };
    function closestControl(selector: string) {
      return selector === "[data-action]" ? control : null;
    }
    fire(page, "click", { target: { closest: closestControl } });
    await settle();
    const writes = writesAfter(page.sent, before);
    expect(writes).toContain("set hidden:item-c");
    expect(writes.indexOf("set hidden:item-c")).toBeLessThan(writes.indexOf("delete item:c"));
    expect(page.records["hidden:item-c"]).toMatchObject({ $type: "grocery.hidden", key: "item:c" });
    expect(page.records["item:b"]).toMatchObject({ qty: 2 });
  });
});
