// Settings are checked, not hoped for (founder, 2026-12-01; docs/PRODUCT.md section 2, "Plan
// additions, 2026-12-01: Make fills a made Sidekick in after it ships; settings are checked;
// behaviour settings"): check-sidekick.mjs fails a made Sidekick when a part its page draws has no
// colour or size setting (or show, where it can be hidden), when it has no behaviour setting, or
// when a behaviour setting it reads changes nothing. The scaffold ships the row parts' settings and
// one behaviour setting (rows.order) wired into its view, so a scaffold passes as it is; its core
// test exercises every behaviour setting; --sync carries a changed catalogue everywhere; the page
// redraws when a behaviour setting changes.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { findEngineBlock, MidasSettings } from "../scripts/settings-engine-tools.mjs";
import { scaffoldSidekick, syncTools } from "../scripts/new-sidekick.mjs";
import { appStyleClasses, loadToolsSteady, partForVerb, settingsProblems } from "../scripts/sidekick-settings-check.mjs";

const SIDEKICK_ID = "shop-list-4c2d9e";
const CHECK_SCRIPT = fileURLToPath(new URL("../scripts/check-sidekick.mjs", import.meta.url));
const RUN_TIMEOUT_MS = 120_000;

type Entry = { key: string; type: string; part: string; selector?: string; values?: unknown[]; default: unknown };

function scaffolded(): string {
  const outFolder = mkdtempSync(join(tmpdir(), "settings-checked-"));
  scaffoldSidekick({ sidekickId: SIDEKICK_ID, name: "Shop List", outFolder, madeOn: "2026-12-01" });
  return outFolder;
}

function read(folder: string, relativePath: string): string {
  return readFileSync(join(folder, relativePath), "utf8");
}

function rewrite(folder: string, relativePath: string, change: (text: string) => string) {
  const path = join(folder, relativePath);
  writeFileSync(path, change(readFileSync(path, "utf8")));
}

// A scaffold with its FILL: lines written, as a finished build leaves it
function filledScaffold(): string {
  const folder = scaffolded();
  function withoutFillMarkers(text: string): string {
    return text.split("FILL: ").join("");
  }
  rewrite(folder, "sidekick/manifest.json", withoutFillMarkers);
  rewrite(folder, "agent.md", withoutFillMarkers);
  return folder;
}

function problemsOf(folder: string): string[] {
  return settingsProblems({ html: read(folder, "sidekick/index.html"), manifestText: read(folder, "sidekick/manifest.json"), toolsText: read(folder, "sidekick/tools.js") });
}

// The manifest's catalogue without the entries whose key starts with one of these
function dropEntries(folder: string, keyStarts: string[]) {
  const manifest = JSON.parse(read(folder, "sidekick/manifest.json"));
  manifest.settings.entries = manifest.settings.entries.filter(function isKept(entry: Entry) {
    return !keyStarts.some(function startsWith(start) {
      return entry.key.startsWith(start);
    });
  });
  writeFileSync(join(folder, "sidekick", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}

// The page and tools.js changed the same way (the copied SidekickLogic block stays equal)
function changeLogic(folder: string, from: string, to: string) {
  for (const relativePath of ["sidekick/index.html", "sidekick/tools.js"]) {
    rewrite(folder, relativePath, function replaced(text) {
      expect(text, relativePath).toContain(from);
      return text.replace(from, to);
    });
  }
}

const ORDER_READ = "const order = setting(records, 'rows.order');";
const ORDER_SORT = "items.sort(ROW_ORDERS[order] || byNewest);";

describe("the scaffold ships every part's settings and a behaviour setting, and passes as it is", () => {
  it("has rows.order (a choice its view reads) and colour, size and show for the row's title, note and Remove button", () => {
    const folder = scaffolded();
    const manifest = JSON.parse(read(folder, "sidekick/manifest.json"));
    expect(MidasSettings.catalogueProblems(manifest.settings)).toEqual([]);
    const byPart: Record<string, string[]> = {};
    for (const entry of manifest.settings.entries as Entry[]) {
      byPart[entry.part] = [...(byPart[entry.part] ?? []), entry.type];
    }
    expect(byPart["row-title"]).toEqual(["colour", "size"]);
    expect(byPart["row-note"]).toEqual(["colour", "size", "show"]);
    expect(byPart["remove-button"]).toEqual(["colour", "size", "show"]);
    const order = (manifest.settings.entries as Entry[]).find(function isOrder(entry) {
      return entry.key === "rows.order";
    });
    expect(order?.type).toBe("choice");
    expect(order?.values).toEqual(["newest", "oldest", "az"]);
    expect(problemsOf(folder)).toEqual([]);
  });

  it("names a row action's part by its verb", () => {
    expect(partForVerb("remove")).toBe("remove-button");
    expect(partForVerb("mark_done")).toBe("mark-done-button");
    expect(partForVerb("markDone")).toBe("mark-done-button");
  });

  it("rows.order changes the list: newest first, oldest first, A to Z", () => {
    const folder = scaffolded();
    const loaded = loadToolsSteady(read(folder, "sidekick/tools.js"));
    if (!("tools" in loaded)) {
      throw new Error(loaded.problem);
    }
    const logic = loaded.tools.logic;
    function titlesFor(order: string): string[] {
      const records = [...logic.SAMPLES.records, { key: "settings:self", value: { "rows.order": order } }];
      const titles: string[] = [];
      for (const row of logic.view(records, logic.SAMPLES.now).rows) {
        titles.push(row.title);
      }
      return titles;
    }
    expect(titlesFor("newest")).toEqual(["Bread", "Milk", "Apples"]);
    expect(titlesFor("oldest")).toEqual(["Apples", "Milk", "Bread"]);
    expect(titlesFor("az")).toEqual(["Apples", "Bread", "Milk"]);
  });
});

describe("a part the page draws without its settings fails", () => {
  it("a row action button with no colour, size or show", () => {
    const folder = scaffolded();
    dropEntries(folder, ["removeButton."]);
    expect(problemsOf(folder)).toEqual(['settings: the remove button on a row (part "remove-button") has no colour, size, show setting']);
  });

  it("a note under a row with no show setting, once the view draws notes", () => {
    const folder = scaffolded();
    changeLogic(folder, "note: '', late: false", "note: 'Added', late: false");
    expect(problemsOf(folder)).toEqual([]);
    dropEntries(folder, ["rowNote.show"]);
    expect(problemsOf(folder)).toEqual(['settings: the note under a row (part "row-note") has no show setting']);
  });

  it("a class in the page's own style with no settings; a state listed as not a part; a class with its settings", () => {
    const folder = scaffolded();
    const marker = "/* APP STYLE";
    rewrite(folder, "sidekick/index.html", function addOwnStyle(text) {
      const end = text.indexOf("</style>");
      return `${text.slice(0, end)}.chip { color: var(--accent); }\n.row.done .t { opacity: .5; }\n${text.slice(end)}`;
    });
    expect(read(folder, "sidekick/index.html")).toContain(marker);
    expect(appStyleClasses(read(folder, "sidekick/index.html"))).toEqual(["chip", "done", "row", "t"]);
    const problems = problemsOf(folder);
    expect(problems.join("\n")).toContain("the page draws .chip (APP STYLE) but no setting gives its colour, size");
    expect(problems.join("\n")).toContain("the page draws .done (APP STYLE)");
    // .row and .t are covered by the row parts' selectors
    expect(problems.join("\n")).not.toContain(".row (APP");
    expect(problems.join("\n")).not.toContain(".t (APP");

    rewrite(folder, "sidekick/index.html", function listState(text) {
      return text.replace(".row.done .t { opacity: .5; }", "/* not a part: done */\n.row.done .t { opacity: .5; }");
    });
    const manifest = JSON.parse(read(folder, "sidekick/manifest.json"));
    manifest.settings.entries.push({ key: "chip.colour", label: "Chip colour", type: "colour", part: "chip", selector: ".chip", css: "color", default: "#2F6FEB" });
    manifest.settings.entries.push({ key: "chip.size", label: "Chip size", type: "size", part: "chip", selector: ".chip", default: "m" });
    writeFileSync(join(folder, "sidekick", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    expect(problemsOf(folder)).toEqual([]);
  });
});

describe("behaviour settings: at least one, read by the logic, changing a result", () => {
  it("none read by SidekickLogic fails", () => {
    const folder = scaffolded();
    changeLogic(folder, ORDER_READ, "const order = 'newest';");
    expect(problemsOf(folder)).toEqual(["settings: no behaviour setting; add 1 to 3 (a choice SidekickLogic reads with setting(records, '<key>'): order, defaults, units, what counts, when it resets)"]);
  });

  it("one read that changes nothing fails", () => {
    const folder = scaffolded();
    changeLogic(folder, ORDER_SORT, "items.sort(byNewest);");
    expect(problemsOf(folder)).toEqual(["settings: rows.order is read but no value changes the view or a tool's answer on SAMPLES; make it change the result, or give SAMPLES records that show the difference"]);
  });

  it("a look setting the logic happens to name is not a behaviour setting", () => {
    const folder = scaffolded();
    changeLogic(folder, ORDER_READ, "const order = setting(records, 'rowTitle.size') ? 'newest' : 'newest';");
    expect(problemsOf(folder)[0]).toContain("no behaviour setting");
  });
});

function runCheck(folder: string): Promise<{ exitCode: number; result: { ok: boolean; gate: string[]; settings: string[]; tests: { passed: number; failed: number } } }> {
  return new Promise(function startCheck(resolve, reject) {
    execFile(process.execPath, [CHECK_SCRIPT, folder], { encoding: "utf8", timeout: RUN_TIMEOUT_MS }, function finishCheck(error, stdout, stderr) {
      const exitCode = error ? Number((error as { code?: number }).code ?? 1) : 0;
      try {
        resolve({ exitCode, result: JSON.parse(stdout.trim()) });
      } catch {
        reject(new Error(`check printed no JSON (exit ${exitCode}): ${stdout}\n${stderr}`));
      }
    });
  });
}

describe("check-sidekick.mjs, run for real", () => {
  it("a filled scaffold is ok; one whose behaviour setting changes nothing is not, by the check and by its own core test", async () => {
    const passing = filledScaffold();
    const inert = filledScaffold();
    changeLogic(inert, ORDER_SORT, "items.sort(byNewest);");
    const unlabelled = filledScaffold();
    dropEntries(unlabelled, ["removeButton."]);
    // The core test reads the catalogue in the page and tools.js too: carry it there
    syncTools(unlabelled);

    const [ok, notOk, noButtonSettings] = await Promise.all([runCheck(passing), runCheck(inert), runCheck(unlabelled)]);

    expect(ok.result.settings).toEqual([]);
    expect(ok.result.ok).toBe(true);
    expect(ok.exitCode).toBe(0);

    expect(notOk.result.gate).toEqual([]);
    expect(notOk.result.settings.join(" ")).toContain("rows.order is read but no value changes");
    expect(notOk.result.tests.failed).toBeGreaterThan(0);
    expect(notOk.result.ok).toBe(false);
    expect(notOk.exitCode).toBe(1);

    expect(noButtonSettings.result.settings.join(" ")).toContain('part "remove-button"');
    expect(noButtonSettings.result.tests.failed).toBeGreaterThan(0);
    expect(noButtonSettings.result.ok).toBe(false);
  }, RUN_TIMEOUT_MS);
});

describe("--sync carries a changed catalogue everywhere it lives", () => {
  it("the page, tools.js, the settings: type and set_setting's key list", () => {
    const folder = scaffolded();
    const manifest = JSON.parse(read(folder, "sidekick/manifest.json"));
    manifest.settings.entries.push({ key: "rows.newAt", label: "Where new items go", type: "choice", part: "rows", values: ["top", "bottom"], default: "top" });
    writeFileSync(join(folder, "sidekick", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    expect(syncTools(folder).changed).toBe(true);
    const synced = JSON.parse(read(folder, "sidekick/manifest.json"));
    expect(findEngineBlock(read(folder, "sidekick/index.html"))?.catalogue).toEqual(synced.settings);
    expect(findEngineBlock(read(folder, "sidekick/tools.js"))?.catalogue).toEqual(synced.settings);
    expect(synced.types["settings:"].schema.properties["rows.newAt"]).toEqual(MidasSettings.propertySchemaFor(synced.settings.entries.at(-1)));
    const setSetting = synced.agent.tools.find(function isSetSetting(tool: { name: string }) {
      return tool.name === `${SIDEKICK_ID}.set_setting`;
    });
    expect(setSetting.inputSchema.properties.key.enum).toContain("rows.newAt");
    expect(syncTools(folder).changed).toBe(false);
  });
});

describe("the page redraws when a behaviour setting changes", () => {
  it("settings:self changing to oldest first reorders the rows on screen without a tap", async () => {
    const folder = scaffolded();
    const html = read(folder, "sidekick/index.html");
    const records = new Map<string, unknown>();
    records.set("item:a1", { $type: `${SIDEKICK_ID}.item`, name: "Older", createdAt: "2026-11-30T08:00:00.000Z" });
    records.set("item:a2", { $type: `${SIDEKICK_ID}.item`, name: "Newer", createdAt: "2026-12-01T08:00:00.000Z" });
    const main = { innerHTML: "" };
    const intervalCallbacks: Array<() => void> = [];
    function answer(request: { op: string; key?: string; value?: unknown; prefix?: string }) {
      if (request.op === "get") {
        return { ok: true, value: records.has(String(request.key)) ? records.get(String(request.key)) : null };
      }
      if (request.op === "set") {
        records.set(String(request.key), request.value);
        return { ok: true };
      }
      if (request.op === "query") {
        const found: Array<{ key: string; value: unknown }> = [];
        for (const key of Array.from(records.keys()).sort()) {
          if (key.startsWith(String(request.prefix ?? ""))) {
            found.push({ key, value: records.get(key) });
          }
        }
        return { ok: true, records: found };
      }
      return { ok: true, requests: [] };
    }
    async function fetchFromPage(_url: string, options: { body: string }) {
      const reply = answer(JSON.parse(options.body));
      return { ok: true, json: async function replyJson() { return reply; } };
    }
    function ignore() {}
    const sandbox: Record<string, unknown> = {
      window: { location: { origin: `sidekick://${SIDEKICK_ID}` } },
      document: {
        visibilityState: "visible",
        hidden: false,
        addEventListener: ignore,
        getElementById: function elementById(id: string) {
          return id === "main" ? main : null;
        },
        querySelector: function noElement() {
          return null;
        },
        createElement: function styleElement() {
          return { id: "", textContent: "" };
        },
        head: { appendChild: ignore },
      },
      fetch: fetchFromPage,
      console: { warn: ignore, log: ignore },
      setTimeout,
      clearTimeout,
      setInterval: function captureInterval(callback: () => void) {
        intervalCallbacks.push(callback);
        return 1;
      },
      clearInterval: ignore,
      Intl, Date, Math, JSON, Promise, Array, Object, String, Number,
    };
    vm.createContext(sandbox);
    const start = html.indexOf("<script>") + "<script>".length;
    const script = html.slice(start, html.indexOf("</script>", start));
    vm.runInContext(`${script}\n;globalThis.__app = SidekickApp;`, sandbox);
    await (sandbox.__app as { whenReady: () => Promise<void> }).whenReady();
    function waitABit() {
      return new Promise(function settle(resolve) {
        setTimeout(resolve, 30);
      });
    }
    await waitABit();
    expect(main.innerHTML.indexOf("Newer")).toBeLessThan(main.innerHTML.indexOf("Older"));

    // A setting repair or jess writes settings:self; the engine's watch notices on its next check
    records.set("settings:self", { $type: `${SIDEKICK_ID}.settings`, "rows.order": "oldest" });
    expect(intervalCallbacks.length).toBeGreaterThan(0);
    for (const callback of intervalCallbacks) {
      callback();
    }
    await waitABit();
    expect(main.innerHTML.indexOf("Older")).toBeLessThan(main.innerHTML.indexOf("Newer"));
  });
});
