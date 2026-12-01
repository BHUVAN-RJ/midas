// Groceries gets the settings engine and keeps its own settings (founder, 2026-11-30, picks 3 and
// 10): preset, look, theme, accent, textSize, group, aisleOrder, qtyStyle, showSources, doneGoes,
// clearCart, tickSound, add, suggest, swipeRight and swipeLeft stay its own (ownKeys, its own
// set_setting); the engine's look keys sit beside them in settings:self. The catalogue passes the
// platform's checks (settings-engine-every-sidekick); an own change keeps the look keys, a look
// change keeps the own options, and the page re-applies its own options when settings:self is
// changed from outside (jess, a setting repair).
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { ATTACH_CALL, MidasSettings, currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";
import { NO_LOOK, contrastRatio, readableChanges, valuesShown } from "../src/repair-setting-look";

const folder = new URL("../../sidekicks/grocery/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(readFileSync(new URL("manifest.json", folder), "utf8"));
const catalogue = manifest.settings as { entries: Array<{ key: string; type: string; role?: string; follows?: string; selector?: string; darkDefault?: string }> };

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

const NOW = "2026-11-30T18:00:00.000Z";
const OWN_KEYS = ["preset", "look", "theme", "accent", "textSize", "group", "aisleOrder", "qtyStyle", "showSources", "doneGoes", "clearCart", "tickSound", "add", "suggest", "swipeRight", "swipeLeft"];

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string } };

function keys(): string[] {
  return catalogue.entries.map(function keyOf(entry) {
    return entry.key;
  });
}

function ownKeysInTools(): string[] {
  const callStart = toolsText.lastIndexOf(ATTACH_CALL);
  const callLine = toolsText.slice(callStart, toolsText.indexOf("\n", callStart));
  const found = /ownKeys:\s*(\[[^\]]*\])/.exec(callLine);
  return found === null ? [] : JSON.parse(found[1]);
}

function setSettingEnum(): string[] {
  const tool = manifest.agent.tools.find(function isSet(candidate: { name: string }) {
    return candidate.name === "grocery.set_setting";
  });
  return tool.inputSchema.properties.field.enum;
}

function call(verb: string, input: Value, records: Records): Outcome {
  const outcome = tools.handlers[verb](input, JSON.parse(JSON.stringify(records)), NOW);
  return JSON.parse(JSON.stringify(outcome));
}

function settingsWritten(outcome: Outcome): Value {
  const op = (outcome.ops ?? []).find(function isSettings(candidate) {
    return candidate.key === "settings:self" && candidate.op === "set";
  });
  return op!.value!;
}

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

describe("grocery: the settings engine and its catalogue", () => {
  it("the page and tools.js carry the sdk engine and the manifest's catalogue", () => {
    const engine = currentSettingsEngine();
    expect(findEngineBlock(html)?.engineText).toBe(engine);
    expect(findEngineBlock(toolsText)?.engineText).toBe(engine);
    expect(findEngineBlock(html)?.catalogue).toEqual(catalogue);
    expect(findEngineBlock(toolsText)?.catalogue).toEqual(catalogue);
    expect(MidasSettings.catalogueProblems(catalogue)).toEqual([]);
  });

  it("keeps Groceries' own keys, and set_setting offers every catalogue key", () => {
    expect(ownKeysInTools()).toEqual(OWN_KEYS);
    const offered = setSettingEnum();
    for (const key of keys()) {
      expect(offered, key).toContain(key);
    }
  });

  it("settings: holds every engine key with the schema the engine writes", () => {
    const properties = manifest.types["settings:"].schema.properties;
    for (const entry of catalogue.entries) {
      if (OWN_KEYS.includes(entry.key)) {
        continue;
      }
      expect(properties[entry.key], entry.key).toEqual(MidasSettings.propertySchemaFor(entry));
    }
  });

  it("has a background with a dark default, the accent as main colour, textSize as size, all text, a font and bold everywhere", () => {
    const background = catalogue.entries.find(function isBackground(entry) {
      return entry.role === "background";
    });
    expect(background?.darkDefault).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(keys()).toEqual(expect.arrayContaining(["accent", "textSize", "allText.colour"]));
    expect(MidasSettings.entryFor(catalogue, "font.family").type).toBe("font");
    const textWeight = MidasSettings.entryFor(catalogue, "text.weight");
    expect(textWeight.type).toBe("weight");
    expect(textWeight.selector).toBe("body, body *");
    expect(keys().indexOf("title.weight")).toBeGreaterThan(keys().indexOf("text.weight"));
  });

  it("a dark background keeps every text readable", () => {
    const background = catalogue.entries.find(function isBackground(entry) {
      return entry.role === "background";
    })!;
    const change = { key: background.key, label: "Background", value: "#111111", previous: null };
    const extra = readableChanges(catalogue as never, null, NO_LOOK, [change]);
    expect(extra.length).toBeGreaterThan(0);
    const shown = valuesShown(catalogue as never, null, NO_LOOK) as Record<string, unknown>;
    for (const added of extra) {
      shown[added.key] = added.value;
    }
    for (const entry of catalogue.entries) {
      const leftToFollowed = typeof entry.follows === "string" && keys().includes(entry.follows);
      if (entry.role !== "text" || leftToFollowed) {
        continue;
      }
      expect(contrastRatio(String(shown[entry.key]), "#111111"), entry.key).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("grocery: own settings and look settings live side by side", () => {
  const withLook: Records = [{ key: "settings:self", value: { $type: "grocery.settings", preset: "custom", look: "paper", group: "recipe", "font.family": "serif", "page.colour": "#EEF6FF" } }];

  it("an own change keeps the look keys", () => {
    const outcome = call("set_setting", { field: "group", value: "aisle" }, withLook);
    const written = settingsWritten(outcome);
    expect(written).toMatchObject({ group: "aisle", look: "paper", "font.family": "serif", "page.colour": "#EEF6FF" });
    expect(schemaProblem("settings:self", written)).toBeNull();
  });

  it("a look change goes through the engine and keeps the own options", () => {
    const outcome = call("set_setting", { field: "text.weight", value: "bold" }, withLook);
    const written = settingsWritten(outcome);
    expect(written).toMatchObject({ "text.weight": "bold", group: "recipe", look: "paper", "font.family": "serif" });
    expect(schemaProblem("settings:self", written)).toBeNull();
  });

  it("an own option the catalogue lacks still goes to the own set_setting", () => {
    expect(call("set_setting", { field: "look", value: "neon" }, withLook).refused).toBe("not-offered");
    expect(call("set_setting", { field: "aisleOrder", value: "dairy" }, withLook).refused).toBe("not-offered");
  });
});

/* ---------- The page re-applies its own options when settings:self changes from outside ---------- */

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

type Listener = () => unknown;

function openPage(start: Records) {
  const records: Record<string, Value> = {};
  for (const record of start) {
    records[record.key] = record.value;
  }
  const elements: Record<string, Value> = {};
  const intervals: Listener[] = [];

  function makeElement(id: string): Value {
    function setProperty() {
      return undefined;
    }
    function nothing() {
      return null;
    }
    return { id, innerHTML: "", hidden: false, className: "", value: "", textContent: "", dataset: {}, style: { setProperty }, addEventListener: nothing, focus: nothing, appendChild: nothing, querySelector: nothing };
  }

  function elementById(id: string) {
    if (elements[id] === undefined) {
      elements[id] = makeElement(id);
    }
    return elements[id];
  }

  function answer(request: { op: string; key?: string; value?: Value; prefix?: string }): Value {
    if (request.op === "get") {
      return { ok: true, value: records[request.key as string] ?? null };
    }
    if (request.op === "set") {
      records[request.key as string] = request.value as Value;
      return { ok: true };
    }
    if (request.op === "query") {
      const matching = Object.keys(records).filter(function hasPrefix(key) {
        return key.startsWith(request.prefix as string);
      });
      const found = matching.map(function asRecord(key) {
        return { key, value: records[key] };
      });
      return { ok: true, records: found };
    }
    if (request.op === "shell") {
      return { ok: true, requests: [] };
    }
    return { ok: true, focus: null, records: [] };
  }

  async function fetchStandIn(url: string, options: { body: string }) {
    const reply = answer(JSON.parse(options.body));
    return { ok: true, json: async function replyJson() { return reply; } };
  }

  function noTimer() {
    return 0;
  }
  function keepInterval(listener: Listener) {
    intervals.push(listener);
    return intervals.length;
  }
  function notDark() {
    return { matches: false };
  }
  function nothing() {
    return null;
  }
  function noElements() {
    return [];
  }
  const documentStandIn = {
    getElementById: elementById,
    addEventListener: nothing,
    body: makeElement("body"),
    head: makeElement("head"),
    documentElement: makeElement("html"),
    createElement: makeElement,
    querySelectorAll: noElements,
    visibilityState: "visible",
    hidden: false,
  };
  const windowStandIn = { location: { origin: "https://grocery.test" }, matchMedia: notDark, setTimeout: noTimer, innerHeight: 800 };
  const context = vm.createContext({ document: documentStandIn, window: windowStandIn, fetch: fetchStandIn, setTimeout: noTimer, clearTimeout: noTimer, setInterval: keepInterval, clearInterval: noTimer, console });
  for (const script of pageScripts(html)) {
    vm.runInContext(script, context);
  }
  return { records, intervals, elementById };
}

async function settle() {
  for (let round = 0; round < 40; round += 1) {
    await new Promise(function nextTurn(resolve) {
      setImmediate(resolve);
    });
  }
}

describe("grocery page: a change to settings:self from outside", () => {
  it("re-applies Groceries' own options and draws the look keys", async () => {
    const page = openPage([
      { key: "item:a", value: { $type: "grocery.item", name: "Milk", list: "main", done: false, waiting: false, aisle: "dairy", createdAt: NOW, order: 1, mine: true } },
      { key: "settings:self", value: { $type: "grocery.settings", preset: "custom", look: "paper", group: "recipe" } },
    ]);
    await settle();
    expect(String(page.elementById("list").innerHTML)).not.toContain("Dairy &amp; Eggs");
    page.records["settings:self"] = { $type: "grocery.settings", preset: "custom", look: "paper", group: "aisle", "font.family": "serif" };
    for (const tick of page.intervals) {
      tick();
    }
    await settle();
    expect(String(page.elementById("list").innerHTML)).toContain("Dairy &amp; Eggs");
    // The engine drew the look key into its style element
    expect(String(page.elementById("midas-settings").textContent)).toContain("font-family");
  });
});
