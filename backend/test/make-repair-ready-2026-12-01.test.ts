// A made Sidekick is repair-ready (founder, 2026-12-01; CLAUDE.md "Every Sidekick is repair-ready",
// docs/SIDEKICK-REPAIR-READY.md; docs/PRODUCT.md section 2, "Plan additions, 2026-12-01"): the
// scaffold Make builds from meets the guide as it is, for any main colour, and check-sidekick.mjs
// fails a made Sidekick that breaks any rule of it the files can show: the catalogue's required
// entries and colour fields (role, darkDefault = the page's dark CSS, follows, on), contrast as the
// setting lane counts it, show entries naming their action's tool, the page's structure (variables
// on :root with dark, no inline colours, no !important on what the engine sets, no own fonts or
// fonts by URL, no canvas, never zooms), the engine block, the settings: type and set_setting,
// delete means hide, repair.keep. The made copy's repair agent carries the guide's hard rules word
// for word, and the create-sidekick skill points builds at the guide.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { baseCatalogue, pageColours, scaffoldSidekick, syncTools } from "../scripts/new-sidekick.mjs";
import { contrastTools, contrastUnavailable, textColourOn } from "../scripts/setting-contrast-tools.mjs";
import { reachesEveryText, repairReadyProblems, rootColours, pageCss } from "../scripts/sidekick-repair-ready-check.mjs";
import { contrastRatio } from "../src/repair-setting-look";

const SIDEKICK_ID = "shop-list-4c2d9e";
const CHECK_SCRIPT = fileURLToPath(new URL("../scripts/check-sidekick.mjs", import.meta.url));
const SKILL_FOLDER = new URL("../../.claude/skills/create-sidekick/", import.meta.url);
const RUN_TIMEOUT_MS = 120_000;

type Entry = { key: string; type: string; part: string; role?: string; darkDefault?: string; default: unknown; on?: string[]; tools?: string[]; follows?: string; selector?: string; css?: string | string[] };

function scaffolded(colour = "#2F6FEB"): string {
  const outFolder = mkdtempSync(join(tmpdir(), "repair-ready-"));
  scaffoldSidekick({ sidekickId: SIDEKICK_ID, name: "Shop List", outFolder, madeOn: "2026-12-01", colour });
  return outFolder;
}

function read(folder: string, relativePath: string): string {
  return readFileSync(join(folder, relativePath), "utf8");
}

function problemsOf(folder: string): string[] {
  return repairReadyProblems({ html: read(folder, "sidekick/index.html"), manifestText: read(folder, "sidekick/manifest.json"), toolsText: read(folder, "sidekick/tools.js") }).problems;
}

// The catalogue changed in manifest.json, then carried everywhere (--sync), so only the change counts
function changeEntries(folder: string, change: (entries: Entry[]) => Entry[]) {
  const manifest = JSON.parse(read(folder, "sidekick/manifest.json"));
  manifest.settings.entries = change(manifest.settings.entries);
  writeFileSync(join(folder, "sidekick", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  syncTools(folder);
}

function changeEntry(folder: string, key: string, fields: Partial<Entry>, dropFields: string[] = []) {
  changeEntries(folder, function changedOne(entries) {
    return entries.map(function changeIfKey(entry) {
      if (entry.key !== key) {
        return entry;
      }
      const changed: Record<string, unknown> = { ...entry, ...fields };
      for (const field of dropFields) {
        delete changed[field];
      }
      return changed as Entry;
    });
  });
}

function withoutKeys(folder: string, keys: string[]) {
  changeEntries(folder, function kept(entries) {
    return entries.filter(function notDropped(entry) {
      return !keys.includes(entry.key);
    });
  });
}

function changePage(folder: string, from: string, to: string) {
  const path = join(folder, "sidekick", "index.html");
  const html = readFileSync(path, "utf8");
  expect(html).toContain(from);
  writeFileSync(path, html.replace(from, to));
}

function addAppStyle(folder: string, css: string) {
  changePage(folder, "</style>", `${css}\n</style>`);
}

function oneProblem(folder: string): string {
  const problems = problemsOf(folder);
  expect(problems).toHaveLength(1);
  return problems[0];
}

describe("the scaffold is repair-ready as it is, whatever the main colour", () => {
  it("no problems for blue, yellow, white or black; the contrast code is the setting lane's own", () => {
    expect(contrastUnavailable).toBeNull();
    expect(contrastTools).not.toBeNull();
    for (const colour of ["#2F6FEB", "#FFD60A", "#FFFFFF", "#000000"]) {
      const folder = scaffolded(colour);
      expect(problemsOf(folder), colour).toEqual([]);
    }
  });

  it("the main button's text reads on it in light and dark; the CSS and the catalogue agree", () => {
    for (const colour of ["#2F6FEB", "#FFD60A", "#34C759"]) {
      const { light, dark } = pageColours(colour);
      expect(contrastRatio(light.accentInk, light.accent), colour).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(dark.accentInk, dark.accent), colour).toBeGreaterThanOrEqual(4.5);
      const folder = scaffolded(colour);
      const roots = rootColours(pageCss(read(folder, "sidekick/index.html")));
      expect(roots.light["--accent-ink"]).toBe(light.accentInk);
      expect(roots.dark["--accent-ink"]).toBe(dark.accentInk);
    }
    expect(textColourOn("#2F6FEB")).toBe("#FFFFFF");
    expect(textColourOn("#FFD60A")).toBe("#000000");
  });

  it("has the guide's required entries and fields", () => {
    const entries = baseCatalogue("#2F6FEB", SIDEKICK_ID).entries as Entry[];
    const keys = entries.map(function keyOf(entry) {
      return entry.key;
    });
    expect(keys[0]).toBe("page.colour");
    for (const key of ["accent.colour", "page.size", "allText.colour", "font.family", "text.weight", "title.colour", "title.size", "title.weight", "title.show"]) {
      expect(keys, key).toContain(key);
    }
    expect(keys.indexOf("title.weight")).toBeGreaterThan(keys.indexOf("text.weight"));
    for (const entry of entries) {
      if (entry.type === "colour") {
        expect(["background", "text"], entry.key).toContain(entry.role);
        expect(entry.darkDefault, entry.key).toMatch(/^#[0-9A-F]{6}$/i);
      }
    }
    function entry(key: string): Entry {
      return entries.find(function isKey(candidate) {
        return candidate.key === key;
      })!;
    }
    expect(entry("accentText.colour").on).toEqual(["accent.colour"]);
    expect(entry("undoBar.textColour").on).toEqual(["undoBar.colour"]);
    expect(entry("removeButton.show").tools).toEqual([`${SIDEKICK_ID}.remove`]);
    expect(entry("addBox.show").tools).toEqual([`${SIDEKICK_ID}.add`]);
  });
});

describe("check-sidekick fails a made Sidekick that is not repair-ready", () => {
  it("a required entry missing; title.weight before text.weight; bold that misses some text", () => {
    const noTitleShow = scaffolded();
    withoutKeys(noTitleShow, ["title.show"]);
    expect(oneProblem(noTitleShow)).toBe("repair-ready: no title.show (show): the title's show");

    const noMain = scaffolded();
    withoutKeys(noMain, ["accent.colour"]);
    expect(problemsOf(noMain).join("\n")).toContain("no accent.colour (colour): the main colour");

    const weightFirst = scaffolded();
    changeEntries(weightFirst, function titleWeightFirst(entries) {
      const titleWeight = entries.find(function isTitleWeight(entry) {
        return entry.key === "title.weight";
      })!;
      const others = entries.filter(function notTitleWeight(entry) {
        return entry !== titleWeight;
      });
      return [titleWeight, ...others];
    });
    expect(oneProblem(weightFirst)).toBe("repair-ready: title.weight must come after text.weight (the later rule wins)");

    const narrowBold = scaffolded();
    changeEntry(narrowBold, "text.weight", { selector: "body" });
    expect(oneProblem(narrowBold)).toContain("text.weight's selector must be \"R, R *\"");
    expect(reachesEveryText(".screen, .screen *")).toBe(true);
    expect(reachesEveryText(".screen, .screen *, .sheet")).toBe(false);
  });

  it("a colour without its role or dark default; a darkDefault that is not the page's dark CSS; a default that is not its light CSS", () => {
    const noRole = scaffolded();
    changeEntry(noRole, "rows.colour", {}, ["role"]);
    expect(oneProblem(noRole)).toBe('repair-ready: rows.colour needs role "background" or "text"');

    const noDark = scaffolded();
    changeEntry(noDark, "undoBar.colour", {}, ["darkDefault"]);
    // Without its dark value the bar counts as dark grey in dark mode too, under black text
    expect(problemsOf(noDark)[0]).toBe("repair-ready: undoBar.colour needs a darkDefault (its value in the page's dark :root)");

    const wrongDark = scaffolded();
    changeEntry(wrongDark, "rows.colour", { darkDefault: "#2C2C2E" });
    expect(oneProblem(wrongDark)).toBe("repair-ready: rows.colour's darkDefault #2C2C2E is not the page's dark --card (#1C1C1E)");

    const partColour = scaffolded();
    changeEntry(partColour, "rowNote.colour", { darkDefault: "#AAAAAA" });
    expect(oneProblem(partColour)).toBe("repair-ready: rowNote.colour's darkDefault #AAAAAA is not the page's dark --ink2 (#98989F)");

    const wrongLight = scaffolded();
    changeEntry(wrongLight, "page.colour", { default: "#FAFAFA" });
    expect(problemsOf(wrongLight).join("\n")).toContain("page.colour's default #FAFAFA is not the page's --bg (#FFFFFF)");
  });

  it("follows that starts elsewhere; a button's text not saying it sits on the button; a pair that does not read", () => {
    const follows = scaffolded();
    changeEntry(follows, "title.colour", { default: "#333333" });
    expect(oneProblem(follows)).toBe("repair-ready: title.colour follows allText.colour but does not start as its colour, light and dark");

    const notOn = scaffolded();
    changeEntry(notOn, "accentText.colour", {}, ["on"]);
    const notOnProblems = problemsOf(notOn);
    expect(notOnProblems[0]).toBe('repair-ready: accentText.colour sits on accent.colour: say so with "on": ["accent.colour"]');

    const unreadable = scaffolded("#FFD60A");
    changeEntry(unreadable, "accentText.colour", { default: "#FFFFFF", darkDefault: "#FFFFFF" });
    changePage(unreadable, "--accent-ink: #000000;", "--accent-ink: #FFFFFF;");
    changePage(unreadable, "--accent-ink: #000000;", "--accent-ink: #FFFFFF;");
    const unreadableProblems = problemsOf(unreadable);
    expect(unreadableProblems).toHaveLength(2);
    expect(unreadableProblems[0]).toMatch(/^repair-ready: accentText\.colour \(#FFFFFF\) on accent\.colour \(#FFD60A\) reads at 1\.\d\d:1 in light; it needs 4\.5:1$/);
    expect(unreadableProblems[1]).toContain("in dark");
  });

  it("a show entry for an action's button that does not name its tool; a selector naming a class the page never draws", () => {
    const noTool = scaffolded();
    changeEntry(noTool, "removeButton.show", { tools: [] });
    expect(oneProblem(noTool)).toBe(`repair-ready: removeButton.show hides the remove-button: name its tool in "tools": ["${SIDEKICK_ID}.remove"]`);

    const nowhere = scaffolded();
    changeEntry(nowhere, "title.show", { selector: ".big-title" });
    expect(oneProblem(nowhere)).toBe("repair-ready: title.show's selector names .big-title, which the page never draws");
  });

  it("inline colours, script colours, !important on what the engine sets, own fonts, fonts by URL, canvas, SVG colours, zoom, no dark", () => {
    const cases: Array<[string, (folder: string) => void, string]> = [
      ["inline", function inline(folder) { changePage(folder, '<div id="main"></div>', '<div id="main" style="color: #FF0000"></div>'); }, "an inline style sets a colour"],
      ["script", function script(folder) { changePage(folder, "main.innerHTML = screen", "main.style.color = '#FF0000'; main.innerHTML = screen"); }, "script sets a colour on an element's style"],
      ["important", function important(folder) { addAppStyle(folder, ".row .t { color: var(--ink) !important; }"); }, "!important on color (.row .t) beats the settings engine"],
      ["font", function ownFont(folder) { addAppStyle(folder, ".row .t { font-family: 'Comic Sans MS', sans-serif; }"); }, 'its own font "comic sans ms" (.row .t)'],
      ["url", function fontUrl(folder) { addAppStyle(folder, "@font-face { font-family: Hand; src: url(hand.ttf); }"); }, "a font or style loaded by URL"],
      ["canvas", function canvas(folder) { changePage(folder, '<div id="main"></div>', '<div id="main"></div><canvas></canvas>'); }, "a canvas"],
      ["svg", function svg(folder) { changePage(folder, '<div id="main"></div>', '<div id="main"></div><svg><path fill="#FF0000"/></svg>'); }, "an SVG colour attribute"],
      ["zoom", function zoom(folder) { changePage(folder, "user-scalable=no", "user-scalable=yes"); }, "the page can zoom"],
      ["dark", function noDark(folder) { changePage(folder, "--card: #1C1C1E;", ""); }, "--card has no dark value"],
    ];
    for (const [name, breakIt, expected] of cases) {
      const folder = scaffolded();
      breakIt(folder);
      expect(problemsOf(folder).join("\n"), name).toContain(expected);
    }
    // !important on a property the engine does not set is the page's own business
    const motion = scaffolded();
    expect(read(motion, "sidekick/index.html")).toContain("transition: none !important");
    expect(problemsOf(motion)).toEqual([]);
  });

  it("an engine changed or out of date; a catalogue not synced; no watch; set_setting or settings: missing a key", () => {
    const editedEngine = scaffolded();
    changePage(editedEngine, "var RECORD_KEY = 'settings:self';", "var RECORD_KEY = 'settings:self'; // mine");
    expect(problemsOf(editedEngine)).toContain("repair-ready: the page's settings engine is not the sdk's (shell/sdk/midas-settings.js), unchanged");

    const unsynced = scaffolded();
    const manifest = JSON.parse(read(unsynced, "sidekick/manifest.json"));
    manifest.settings.entries.push({ key: "rows.show", label: "The list", type: "show", part: "rows", selector: ".rows", default: true });
    writeFileSync(join(unsynced, "sidekick", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    const unsyncedText = problemsOf(unsynced).join("\n");
    expect(unsyncedText).toContain("the page's SETTINGS_CATALOGUE is not manifest.json's settings");
    expect(unsyncedText).toContain("tools.js's SETTINGS_CATALOGUE is not manifest.json's settings");
    expect(unsyncedText).toContain(`${SIDEKICK_ID}.set_setting does not offer rows.show`);
    expect(unsyncedText).toContain("the settings: type does not hold rows.show as the engine writes it");
    syncTools(unsynced);
    expect(problemsOf(unsynced)).toEqual([]);

    const noWatch = scaffolded();
    const html = read(noWatch, "sidekick/index.html");
    const watchAt = html.lastIndexOf("MidasSettings.watch(");
    writeFileSync(join(noWatch, "sidekick", "index.html"), `${html.slice(0, watchAt)}MidasSettings.watchNever(${html.slice(watchAt + "MidasSettings.watch(".length)}`);
    expect(problemsOf(noWatch)).toContain("repair-ready: the page does not call MidasSettings.watch, so it does not redraw on a setting");
  });

  it("a delete that does not hide; no hidden: type; no repair.keep", () => {
    const deletes = scaffolded();
    const from = "return { ops: [{ op: 'set', key: hiddenKey, value: hidden }, { op: 'delete', key: item.key }]";
    const to = "return { ops: [{ op: 'delete', key: item.key }]";
    changePage(deletes, from, to);
    syncTools(deletes);
    expect(problemsOf(deletes)).toContain("repair-ready: remove deletes item:a1 without a hidden: record: delete means hide");

    const noKeep = scaffolded();
    const manifest = JSON.parse(read(noKeep, "sidekick/manifest.json"));
    delete manifest.repair;
    delete manifest.types["hidden:"];
    writeFileSync(join(noKeep, "sidekick", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    const text = problemsOf(noKeep).join("\n");
    expect(text).toContain("no repair.keep lines in manifest.json");
    expect(text).toContain("no hidden: type with { hiddenAt, key, value }");
  });

  it("check-sidekick.mjs, run for real: ok for the scaffold; not ok, exit 1, when a show entry loses its tool", async () => {
    function runCheck(folder: string): Promise<{ exitCode: number; result: { ok: boolean; repairReady: string[]; settings: string[]; notes?: string[] } }> {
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
    function filled(folder: string) {
      for (const relativePath of ["sidekick/manifest.json", "agent.md"]) {
        writeFileSync(join(folder, relativePath), read(folder, relativePath).split("FILL: ").join(""));
      }
    }
    const good = scaffolded("#FFD60A");
    filled(good);
    const bad = scaffolded();
    filled(bad);
    changeEntry(bad, "removeButton.show", { tools: [] });
    const [okRun, badRun] = await Promise.all([runCheck(good), runCheck(bad)]);
    expect(okRun.result.repairReady).toEqual([]);
    expect(okRun.result.notes).toBeUndefined();
    expect(okRun.result.ok).toBe(true);
    expect(okRun.exitCode).toBe(0);
    expect(badRun.result.repairReady).toEqual([`repair-ready: removeButton.show hides the remove-button: name its tool in "tools": ["${SIDEKICK_ID}.remove"]`]);
    expect(badRun.result.settings).toEqual([]);
    expect(badRun.result.ok).toBe(false);
    expect(badRun.exitCode).toBe(1);
  }, RUN_TIMEOUT_MS);
});

describe("the made copy's repair agent and the skill carry the guide", () => {
  it("the agent template has section 6's hard rules word for word", () => {
    const folder = scaffolded();
    const agent = read(folder, "agent.md");
    for (const words of [
      "{{UNCLEAR_RULE}}",
      "**A preference repair adds no test**",
      "## Every asked change (founder, 2026-11-28)",
      "check every line of your checklist is done",
      "Delete means hide (founder, 2026-11-28 (e); 2026-11-29)",
      "`hidden:` record; never remove a person's data outright",
      "When this copy has the settings engine",
      `\`${SIDEKICK_ID}.set_setting\`), it is core: never remove or edit it`,
      "hidden through its show setting (D1)",
      "The page never zooms",
      "icon.backgroundDark",
      "docs/SIDEKICK-REPAIR-READY.md",
    ]) {
      expect(agent, words).toContain(words);
    }
  });

  it("SKILL.md and FILL-IN.md send builds to the guide and say which done checks a made copy skips", () => {
    const skill = readFileSync(new URL("SKILL.md", SKILL_FOLDER), "utf8");
    const fillIn = readFileSync(new URL("FILL-IN.md", SKILL_FOLDER), "utf8");
    for (const text of [skill, fillIn]) {
      expect(text).toContain("docs/SIDEKICK-REPAIR-READY.md");
      expect(text).toContain("repairReady");
    }
    expect(skill).toContain("TEMPLATE_BY_SIDEKICK");
  });
});
