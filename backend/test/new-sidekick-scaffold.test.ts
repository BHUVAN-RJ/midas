// The create-sidekick scaffold (founder, 2026-11-30, docs/PRODUCT.md "Plan additions, 2026-11-30:
// Make builds the Sidekick itself"): backend/scripts/new-sidekick.mjs stamps the plumbing so a build
// writes only the Sidekick's own logic. Its output must pass the deploy gate as it is, keep the
// page from zooming, carry the store helper and the current settings engine, ship a small widget,
// and give the Sidekick its own repair agent with the runner's placeholders. The page itself runs
// against a fake shell: a typed name is saved, remove hides with Undo, the widget is written.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasShellTypes from "../../shell/sdk/shell-types.js";
import { checkBundleFiles, loadToolsScript } from "../scripts/bundle-tools.mjs";
import { currentSettingsEngine, findEngineBlock } from "../scripts/settings-engine-tools.mjs";
import { deeperColour, logicBlockOf, scaffoldSidekick, sidekickIdProblem, syncTools } from "../scripts/new-sidekick.mjs";

const SIDEKICK_ID = "plant-water-3f9a1c";
const AGENT_PLACEHOLDERS = [
  "{{DRAWING_NOTE}}", "{{UNCLEAR_RULE}}", "{{TYPES}}", "{{INTEL_TOOL}}", "{{CHECK_TOOL}}", "{{REPORT_ID}}",
  "{{REPORTED_AT}}", "{{KIND}}", "{{DEVICE}}", "{{APP_VERSION}}", "{{BUNDLE_VERSION}}", "{{REPORT_FILES}}",
  "{{TRANSCRIPT}}", "{{WRITING}}", "{{NOTIFICATIONS_SECTION_4}}", "{{NOTIFICATIONS_SECTION_7}}", "{{WIDGETS}}", "{{ICONS}}",
];

type Value = Record<string, unknown>;
type StoreRequest = { op: string; key?: string; value?: Value; prefix?: string };

function scaffoldInto(options: Value = {}) {
  const outFolder = mkdtempSync(join(tmpdir(), "new-sidekick-"));
  const result = scaffoldSidekick({ sidekickId: SIDEKICK_ID, name: "Plant Water", outFolder, icon: "leaf.fill", colour: "#2E9E5B", madeOn: "2026-11-30", ...options });
  function read(relativePath: string) {
    return readFileSync(join(outFolder, relativePath), "utf8");
  }
  return { outFolder, result, read };
}

function viewportOf(html: string): string {
  const match = /<meta\s+name="viewport"\s+content="([^"]*)"/.exec(html);
  return match ? match[1] : "";
}

function pageScript(html: string) {
  const start = html.indexOf("<script>") + "<script>".length;
  const end = html.indexOf("</script>", start);
  return html.slice(start, end);
}

function ignore() {
  // timers and scrolling are not part of these checks
}

// The page run whole in Node against a fake shell answering the store protocol; every write is
// checked against the manifest's types and the shell's, as the shell's write gate does
async function openPage(html: string, manifest: { types: Value }) {
  const allTypes = { ...manifest.types, ...MidasShellTypes };
  const records = new Map<string, Value>();
  const listeners: Record<string, Array<(event: unknown) => unknown>> = {};
  const main = { innerHTML: "" };

  function answer(request: StoreRequest): Value {
    const key = String(request.key ?? "");
    if (request.op === "shell") {
      return { ok: true, requests: ["home-screen.widget"] };
    }
    if (request.op === "set") {
      const value = JSON.parse(JSON.stringify(request.value)) as Value;
      const stamped = MidasRecordSchema.stampType(allTypes, key, value) as Value;
      const problem = MidasRecordSchema.checkRecord(allTypes, key, stamped);
      if (problem !== null) {
        return { ok: false, error: problem };
      }
      records.set(key, stamped);
      return { ok: true };
    }
    if (request.op === "get") {
      return { ok: true, value: records.has(key) ? records.get(key) : null };
    }
    if (request.op === "delete") {
      records.delete(key);
      return { ok: true };
    }
    if (request.op === "query") {
      const found: Array<{ key: string; value: Value }> = [];
      const keys = Array.from(records.keys());
      keys.sort();
      for (const recordKey of keys) {
        if (recordKey.startsWith(String(request.prefix ?? ""))) {
          found.push({ key: recordKey, value: records.get(recordKey) as Value });
        }
      }
      return { ok: true, records: found };
    }
    return { ok: false, error: `unknown op ${request.op}` };
  }

  async function fetchFromPage(url: string, options: { body: string }) {
    const reply = answer(JSON.parse(options.body) as StoreRequest);
    return { ok: true, json: async function replyJson() { return reply; } };
  }

  function addEventListener(type: string, listener: (event: unknown) => unknown) {
    listeners[type] = listeners[type] ?? [];
    listeners[type].push(listener);
  }

  const sandbox: Value = {
    window: { location: { origin: `sidekick://${SIDEKICK_ID}` } },
    document: {
      visibilityState: "visible", hidden: false, addEventListener,
      getElementById: function elementById(id: string) {
        return id === "main" ? main : null;
      },
      querySelector: function noElement() {
        return null;
      },
      querySelectorAll: function noElements() {
        return [];
      },
    },
    fetch: fetchFromPage,
    console: { warn: ignore, log: ignore },
    setTimeout, clearTimeout, setInterval: ignore, clearInterval: ignore,
    Intl, Date, Math, JSON, Promise, Array, Object, String, Number,
  };
  vm.createContext(sandbox);
  vm.runInContext(`${pageScript(html)}\n;globalThis.__app = SidekickApp;`, sandbox);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const app = sandbox.__app as any;
  await app.whenReady();

  // The add form submitted with these typed values, as Return or the Add button does
  async function submitForm(typed: Record<string, string>) {
    let prevented = false;
    let wasReset = false;
    const elements: Record<string, { value: string }> = {};
    for (const name of Object.keys(typed)) {
      elements[name] = { value: typed[name] };
    }
    const form = {
      elements,
      reset: function resetForm() {
        wasReset = true;
      },
      contains: function containsNothing() {
        return false;
      },
    };
    const event = {
      target: { closest: function closestForm() { return form; } },
      preventDefault: function preventSubmit() {
        prevented = true;
      },
    };
    for (const listener of listeners.submit ?? []) {
      await listener(event);
    }
    // saveForm runs after the handler returns; let it finish
    await new Promise(function waitForSave(resolve) {
      setTimeout(resolve, 20);
    });
    return { prevented, wasReset };
  }

  async function tap(action: string, key: string | null = null) {
    const element = {
      getAttribute: function attributeOf(name: string) {
        return name === "data-key" ? key : null;
      },
    };
    await app.act(action, element);
  }

  function keysWithPrefix(prefix: string): string[] {
    const keys: string[] = [];
    for (const key of records.keys()) {
      if (key.startsWith(prefix)) {
        keys.push(key);
      }
    }
    return keys;
  }

  return { records, main, submitForm, tap, keysWithPrefix };
}

describe("new-sidekick.mjs: the scaffold a build starts from", () => {
  it("passes the deploy gate as it is", () => {
    const { result, read } = scaffoldInto();
    expect(result.gate).toEqual([]);
    const gate = checkBundleFiles(read("sidekick/index.html"), read("sidekick/manifest.json"), SIDEKICK_ID, read("sidekick/tools.js"));
    expect(gate.problems).toEqual([]);
  });

  it("never zooms: the viewport and touch-action every page keeps (founder, 2026-11-08)", () => {
    const { read } = scaffoldInto();
    const html = read("sidekick/index.html");
    expect(viewportOf(html)).toBe("width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover");
    expect(html).toMatch(/html\s*\{\s*touch-action:\s*manipulation;\s*\}/);
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain("env(safe-area-inset-bottom)");
  });

  it("pastes the store helper and the current settings engine, in the page and in tools.js", () => {
    const { read } = scaffoldInto();
    const html = read("sidekick/index.html");
    const toolsText = read("sidekick/tools.js");
    const storeHelper = readFileSync(new URL("../../shell/sdk/midas-store.js", import.meta.url), "utf8");
    expect(html).toContain(storeHelper.trimEnd());
    const manifest = JSON.parse(read("sidekick/manifest.json"));
    expect(findEngineBlock(html)?.engineText).toBe(currentSettingsEngine());
    expect(findEngineBlock(toolsText)?.engineText).toBe(currentSettingsEngine());
    expect(findEngineBlock(html)?.catalogue).toEqual(manifest.settings);
    expect(logicBlockOf(toolsText)).toBe(logicBlockOf(html));
  });

  it("writes a manifest with a light and a dark tile, typed records, tools and a set_setting", () => {
    const { read } = scaffoldInto();
    const manifest = JSON.parse(read("sidekick/manifest.json"));
    expect(manifest.id).toBe(SIDEKICK_ID);
    expect(manifest.icon).toEqual({ symbol: "leaf.fill", background: "#2E9E5B", backgroundDark: deeperColour("#2E9E5B") });
    expect(manifest.icon.backgroundDark).not.toBe(manifest.icon.background);
    const toolNames: string[] = [];
    for (const tool of manifest.agent.tools) {
      toolNames.push(tool.name);
    }
    expect(toolNames).toEqual([`${SIDEKICK_ID}.add`, `${SIDEKICK_ID}.remove`, `${SIDEKICK_ID}.set_setting`]);
    for (const prefix of Object.keys(manifest.types)) {
      expect(manifest.types[prefix].$type.startsWith(`${SIDEKICK_ID}.`), prefix).toBe(true);
    }
    // What the build still writes is marked, so check-sidekick.mjs can refuse an unfinished build
    expect(manifest.agent.description).toContain("FILL:");
  });

  it("ships a small widget the shell accepts", () => {
    const { read } = scaffoldInto();
    const loaded = loadToolsScript(read("sidekick/tools.js"));
    if (!("tools" in loaded)) {
      throw new Error(loaded.problem);
    }
    const widget = loaded.tools.logic.widgetRecord();
    expect(widget.small).toBeTruthy();
    const stamped = MidasRecordSchema.stampType(MidasShellTypes, "widget:main", widget);
    expect(MidasRecordSchema.checkRecord(MidasShellTypes, "widget:main", stamped)).toBeNull();
  });

  it("gives the Sidekick its own repair agent with the runner's placeholders and the no-zoom rule", () => {
    const { read } = scaffoldInto({ like: "timer" });
    const agentText = read("agent.md");
    for (const placeholder of AGENT_PLACEHOLDERS) {
      expect(agentText, placeholder).toContain(placeholder);
    }
    expect(agentText).toContain("The page never zooms (founder, 2026-11-08)");
    expect(agentText).toContain("maximum-scale=1, user-scalable=no");
    expect(agentText).toContain("`timer`");
    for (const relativePath of ["sidekick/index.html", "sidekick/manifest.json", "sidekick/tools.js", "agent.md", `tests/${SIDEKICK_ID}-core.test.ts`]) {
      expect(read(relativePath), relativePath).not.toMatch(/@@[A-Z_]+@@/);
    }
  });

  it("refuses an id the gate and the wire cannot take, and an existing Sidekick without --force", () => {
    expect(sidekickIdProblem("Plant Water")).not.toBeNull();
    expect(sidekickIdProblem("9plants")).not.toBeNull();
    expect(sidekickIdProblem("plant-water-")).not.toBeNull();
    expect(sidekickIdProblem(SIDEKICK_ID)).toBeNull();
    const { outFolder } = scaffoldInto();
    function scaffoldAgain() {
      scaffoldSidekick({ sidekickId: SIDEKICK_ID, name: "Plant Water", outFolder });
    }
    expect(scaffoldAgain).toThrow(/already holds a Sidekick/);
  });

  it("--sync copies a changed SidekickLogic into tools.js; without it the gate refuses", () => {
    const { outFolder, read } = scaffoldInto();
    const pagePath = join(outFolder, "sidekick", "index.html");
    const changed = read("sidekick/index.html").replace("const EMPTY_TEXT = 'No Items';", "const EMPTY_TEXT = 'No Plants';");
    writeFileSync(pagePath, changed);
    const before = checkBundleFiles(changed, read("sidekick/manifest.json"), SIDEKICK_ID, read("sidekick/tools.js"));
    expect(before.problems.join(" ")).toContain("no longer matches index.html");
    expect(syncTools(outFolder).changed).toBe(true);
    const after = checkBundleFiles(changed, read("sidekick/manifest.json"), SIDEKICK_ID, read("sidekick/tools.js"));
    expect(after.problems).toEqual([]);
    expect(read("sidekick/tools.js")).toContain("const EMPTY_TEXT = 'No Plants';");
  });

  it("the page runs: a typed name is saved, the widget and its glance are written, remove hides with Undo", async () => {
    const { read } = scaffoldInto();
    const manifest = JSON.parse(read("sidekick/manifest.json"));
    const page = await openPage(read("sidekick/index.html"), manifest);
    expect(page.records.has("widget:main")).toBe(true);
    const submitted = await page.submitForm({ name: "Fern" });
    expect(submitted.prevented).toBe(true);
    expect(submitted.wasReset).toBe(true);
    const itemKeys = page.keysWithPrefix("item:");
    expect(itemKeys.length).toBe(1);
    const itemKey = itemKeys[0];
    expect(page.records.get(itemKey)?.name).toBe("Fern");
    expect(JSON.stringify(page.records.get("glance:self"))).toContain("Fern");
    expect(page.main.innerHTML).toContain("Fern");
    await page.tap("remove", itemKey);
    expect(page.records.has(itemKey)).toBe(false);
    const hiddenKeys = page.keysWithPrefix("hidden:");
    expect(hiddenKeys.length).toBe(1);
    expect((page.records.get(hiddenKeys[0])?.value as Value).name).toBe("Fern");
    await page.tap("undo");
    expect(page.records.get(itemKey)?.name).toBe("Fern");
  });
});
