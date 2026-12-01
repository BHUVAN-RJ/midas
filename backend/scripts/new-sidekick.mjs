#!/usr/bin/env node
// Stamps a new Sidekick's plumbing (create-sidekick skill, founder 2026-11-30: "Make builds the
// Sidekick itself"), so a build writes only the Sidekick's own logic:
//
//   node scripts/new-sidekick.mjs --id <id> --name "<Name>" --out <dir>
//        [--like <existing sidekick id>] [--icon <SF Symbol>] [--colour #RRGGBB]
//   node scripts/new-sidekick.mjs --sync --out <dir>
//
// Writes into <dir>:
//   sidekick/index.html     one CSP-ready page: no-zoom viewport, light and dark, safe areas, the
//                           store helper and the settings engine pasted as every page has them,
//                           and a working list (SidekickLogic + SidekickApp) the build replaces
//   sidekick/manifest.json  id, name, icon light/dark, types, settings catalogue, agent block,
//                           repair facts
//   sidekick/tools.js       every SidekickLogic plan as a tool; SidekickLogic copied from the page
//   tests/<id>-core.test.ts the plumbing every made Sidekick keeps (never edited by the build)
//   agent.md                its own repair agent (the runner/agents/*.md placeholders and rules)
//
// --sync copies the page's SidekickLogic block into tools.js again after the build changed it, and
// manifest.json's settings catalogue into the page, tools.js, the settings type and set_setting.
// The output passes the deploy gate as it is; "FILL:" lines mark what the build still writes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { COPY_BEGIN, COPY_END, checkBundleFiles, copiedBlocks } from "./bundle-tools.mjs";
import { textColourOn } from "./setting-contrast-tools.mjs";
import { ENGINE_FIRST_LINE, MidasSettings, manifestWithSettings, pageWithEngine, setSettingTool, toolsWithEngine } from "./settings-engine-tools.mjs";

export const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const TEMPLATE_FOLDER = new URL("./sidekick-template/", import.meta.url);
const STORE_HELPER_PATH = new URL("../../shell/sdk/midas-store.js", import.meta.url);
const USAGE = 'usage: node scripts/new-sidekick.mjs --id <id> --name "<Name>" --out <dir> [--like <sidekick id>] [--icon <SF Symbol>] [--colour #RRGGBB]\n       node scripts/new-sidekick.mjs --sync --out <dir>';

// The id is a record namespace ("<id>.item"), a tool prefix ("<id>.add", "<id>__add" on the
// wire, at most 64) and an R2 folder: lower case letters, digits and "-", a letter first.
const SIDEKICK_ID_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
const NAME_MAX_CHARACTERS = 40;
const HEX_COLOUR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const SYMBOL_PATTERN = /^[a-z0-9]+(\.[a-z0-9]+)*$/;
export const DEFAULT_ICON = "sparkles";
export const DEFAULT_COLOUR = "#2F6FEB";
// The marker the build replaces; check-sidekick.mjs lists every file still holding one
export const FILL_MARKER = "FILL:";

/* ---------- Inputs ---------- */

export function sidekickIdProblem(sidekickId) {
  if (typeof sidekickId !== "string" || !SIDEKICK_ID_PATTERN.test(sidekickId)) {
    return "--id must be lower case letters, digits and -, starting with a letter, at most 40 characters";
  }
  if (sidekickId.endsWith("-") || sidekickId.includes("--")) {
    return "--id must not end with - or hold --";
  }
  return null;
}

export function nameProblem(name) {
  if (typeof name !== "string" || name.trim().length === 0 || name.length > NAME_MAX_CHARACTERS) {
    return `--name must be 1 to ${NAME_MAX_CHARACTERS} characters`;
  }
  return null;
}

/* ---------- Colours ---------- */

function channelsOf(colour) {
  const red = parseInt(colour.slice(1, 3), 16);
  const green = parseInt(colour.slice(3, 5), 16);
  const blue = parseInt(colour.slice(5, 7), 16);
  return [red, green, blue];
}

function colourFrom(channels) {
  let text = "#";
  for (const channel of channels) {
    const clamped = Math.max(0, Math.min(255, Math.round(channel)));
    text += clamped.toString(16).padStart(2, "0");
  }
  return text.toUpperCase();
}

// The tile in dark mode: same hue, deeper (docs/ICONS.md)
export function deeperColour(colour) {
  const deeper = [];
  for (const channel of channelsOf(colour)) {
    deeper.push(channel * 0.7);
  }
  return colourFrom(deeper);
}

// The accent on the dark page: same hue, lighter, so it reads on black
export function lighterColour(colour) {
  const lighter = [];
  for (const channel of channelsOf(colour)) {
    lighter.push(channel + (255 - channel) * 0.3);
  }
  return colourFrom(lighter);
}

/* ---------- The settings catalogue every made Sidekick starts with ---------- */

// The look of every part the template draws (each row's title, note and Remove button get colour,
// size and, where they can be hidden, show: check-sidekick.mjs names a row's parts row-title,
// row-note and <verb>-button) and one behaviour setting, rows.order, read by SidekickLogic.view
// (founder, 2026-12-01: every part has its settings; every Sidekick has behaviour settings). The
// build adds entries for its own parts and 1 to 3 behaviour settings of its own.
//
// Repair-ready (founder, 2026-12-01, docs/SIDEKICK-REPAIR-READY.md sections 2 and 3): every colour
// entry has its role and its dark default (the value in the page's dark :root), and says what it
// sits on when that is not the page background (on), so the setting lane keeps it readable; a show
// entry for a part tied to an action names that action's tool; title.weight comes after
// text.weight. sidekick-repair-ready-check.mjs holds a made Sidekick to the same.
export const ROW_ORDER_SETTING = { key: "rows.order", label: "Order of the list (newest first, oldest first or A to Z)", type: "choice", part: "rows", values: ["newest", "oldest", "az"], default: "newest" };

export function rowPartEntries(sidekickId) {
  const removeButton = '.row .act[data-action="remove"]';
  const onRows = ["rows.colour"];
  return [
    { key: "rowTitle.colour", label: "Row title colour", type: "colour", part: "row-title", selector: ".row .t", css: "color", default: "#1C1C1E", role: "text", darkDefault: "#F5F5F7", follows: "allText.colour", on: onRows },
    { key: "rowTitle.size", label: "Row title size", type: "size", part: "row-title", selector: ".row .t", default: "m" },
    { key: "rowNote.colour", label: "Note under each row colour", type: "colour", part: "row-note", selector: ".row .n", css: "color", default: "#6E6E73", role: "text", darkDefault: "#98989F", on: onRows },
    { key: "rowNote.size", label: "Note under each row size", type: "size", part: "row-note", selector: ".row .n", default: "m" },
    { key: "rowNote.show", label: "Note under each row", type: "show", part: "row-note", selector: ".row .n", default: true },
    { key: "removeButton.colour", label: "Remove button colour", type: "colour", part: "remove-button", selector: removeButton, css: "color", default: "#6E6E73", role: "text", darkDefault: "#98989F", on: onRows },
    { key: "removeButton.size", label: "Remove button size", type: "size", part: "remove-button", selector: removeButton, default: "m" },
    { key: "removeButton.show", label: "Remove button", type: "show", part: "remove-button", selector: removeButton, default: true, tools: [`${sidekickId}.remove`] },
  ];
}

// The page's :root colours, light and dark: the template's CSS (@@ACCENT@@ and the rest) and the
// catalogue's defaults come from here, so they cannot drift apart
export function pageColours(accent) {
  const accentOnDark = lighterColour(accent);
  return {
    light: { bg: "#FFFFFF", card: "#F7F7F8", ink: "#1C1C1E", ink2: "#6E6E73", accent, accentInk: textColourOn(accent), toast: "#1C1C1E", toastInk: "#FFFFFF" },
    dark: { bg: "#000000", card: "#1C1C1E", ink: "#F5F5F7", ink2: "#98989F", accent: accentOnDark, accentInk: textColourOn(accentOnDark), toast: "#F5F5F7", toastInk: "#000000" },
  };
}

export function baseCatalogue(accent, sidekickId) {
  const { light, dark } = pageColours(accent);
  return {
    entries: [
      { key: "page.colour", label: "Background colour", type: "colour", part: "page", selector: ":root", css: "--bg", default: light.bg, role: "background", darkDefault: dark.bg },
      { key: "allText.colour", label: "All text colour", type: "colour", part: "all-text", selector: "body", css: ["--ink", "--ink2"], default: light.ink, darkDefault: dark.ink, role: "text" },
      { key: "page.size", label: "Size of everything on the page", type: "size", part: "page", selector: "#main", default: "m" },
      { key: "font.family", label: "Font", type: "font", part: "font", selector: "body", default: "system" },
      { key: "text.weight", label: "Text weight (bold)", type: "weight", part: "text-weight", selector: "body, body *", default: "auto" },
      { key: "accent.colour", label: "Main button colour", type: "colour", part: "accent", selector: ":root", css: "--accent", default: accent, darkDefault: dark.accent, role: "background" },
      { key: "accentText.colour", label: "Main button text colour", type: "colour", part: "accent", selector: ":root", css: "--accent-ink", default: light.accentInk, darkDefault: dark.accentInk, role: "text", contrast: "text", on: ["accent.colour"] },
      { key: "title.colour", label: "Big title colour", type: "colour", part: "title", selector: ".title", css: "color", default: light.ink, role: "text", darkDefault: dark.ink, follows: "allText.colour" },
      { key: "title.size", label: "Big title size", type: "size", part: "title", selector: ".title", default: "m" },
      { key: "title.weight", label: "Big title weight (bold)", type: "weight", part: "title", selector: ".title", default: "auto" },
      { key: "title.show", label: "Big title", type: "show", part: "title", selector: ".title", default: true },
      { key: "addBox.show", label: "Box to add an item", type: "show", part: "add-box", selector: ".add", default: true, tools: [`${sidekickId}.add`] },
      { key: "rows.colour", label: "Rows colour", type: "colour", part: "rows", selector: ":root", css: "--card", default: light.card, darkDefault: dark.card, role: "background", on: [] },
      { key: "undoBar.colour", label: "Undo bar colour", type: "colour", part: "undo-bar", selector: ":root", css: "--toast", default: light.toast, darkDefault: dark.toast, role: "background", on: [] },
      { key: "undoBar.textColour", label: "Undo bar text colour", type: "colour", part: "undo-bar", selector: ":root", css: "--toast-ink", default: light.toastInk, darkDefault: dark.toastInk, role: "text", contrast: "text", on: ["undoBar.colour"] },
      ...rowPartEntries(sidekickId),
      { ...ROW_ORDER_SETTING },
    ],
  };
}

/* ---------- manifest.json ---------- */

function stringSchema(maxLength) {
  return { type: "string", minLength: 1, maxLength };
}

function baseTypes(sidekickId) {
  return {
    "item:": {
      $type: `${sidekickId}.item`,
      schema: {
        type: "object",
        required: ["name"],
        properties: { $type: { type: "string" }, name: stringSchema(80), createdAt: { type: "string", format: "date-time" } },
      },
    },
    "hidden:": {
      $type: `${sidekickId}.hidden`,
      schema: {
        type: "object",
        required: ["hiddenAt", "key", "value"],
        properties: { $type: { type: "string" }, hiddenAt: { type: "string", format: "date-time" }, key: stringSchema(200), value: { type: "object" } },
      },
    },
    "glance:": {
      $type: `${sidekickId}.glance`,
      schema: {
        type: "object",
        required: ["items"],
        properties: {
          $type: { type: "string" },
          items: {
            type: "array",
            maxItems: 5,
            items: { type: "object", properties: { title: { type: "string", maxLength: 80 }, note: { type: "string", maxLength: 80 } } },
          },
        },
      },
    },
  };
}

function nameOnlySchema(description) {
  return {
    type: "object",
    additionalProperties: false,
    required: ["name"],
    properties: { name: { type: "string", description } },
  };
}

function baseTools(sidekickId) {
  return [
    { name: `${sidekickId}.add`, description: "Add an item.", _meta: { "midas/page-actions": ["add"] }, inputSchema: nameOnlySchema("What to add, as said.") },
    { name: `${sidekickId}.remove`, description: "Remove an item. Undo brings it back.", _meta: { "midas/page-actions": ["remove"] }, inputSchema: nameOnlySchema("The item's name, or a part of it.") },
  ];
}

export function scaffoldManifest({ sidekickId, name, icon, colour, catalogue }) {
  const manifest = {
    id: sidekickId,
    name,
    icon: { symbol: icon, background: colour, backgroundDark: deeperColour(colour) },
    reads: [],
    types: baseTypes(sidekickId),
  };
  const withSettings = manifestWithSettings(manifest, catalogue);
  const tools = baseTools(sidekickId);
  tools.push(setSettingTool(sidekickId, catalogue));
  withSettings.agent = {
    description: `${FILL_MARKER} what ${name} is for, one line, in the person's words.`,
    rules: [],
    notFor: [`${FILL_MARKER} what someone might ask that ${name} does not do.`],
    examples: [`${FILL_MARKER} one sentence a person would say for each tool.`],
    tools,
  };
  withSettings.repair = {
    keep: [
      "The page and the voice tools run the same plans (SidekickLogic.PLANS, one per tool verb); tools.js holds SidekickLogic copied from the page character for character.",
      "Delete means hide (founder, 2026-11-28): a removed record moves to a hidden: record ({ hiddenAt, key, value }) before it leaves its own prefix; never remove a person's data outright.",
      "The widget lists glance:self, which every change rewrites (SidekickLogic.withGlance); widget:main is rewritten when WIDGET_VERSION changes.",
    ],
  };
  return withSettings;
}

/* ---------- The page and tools.js ---------- */

function readTemplate(fileName) {
  return readFileSync(new URL(fileName, TEMPLATE_FOLDER), "utf8");
}

function storeHelperText() {
  const helperText = readFileSync(STORE_HELPER_PATH, "utf8");
  return helperText.trimEnd();
}

const HTML_ESCAPES = [[/&/g, "&amp;"], [/</g, "&lt;"], [/>/g, "&gt;"], [/"/g, "&quot;"]];

function escapeHtml(text) {
  let escaped = String(text);
  for (const escape of HTML_ESCAPES) {
    escaped = escaped.replace(escape[0], escape[1]);
  }
  return escaped;
}

// A name inside a JS comment or plain text: no line breaks, no comment end
function plainText(text) {
  const oneLine = String(text).replace(/[\r\n]+/g, " ");
  return oneLine.replace(/\*\//g, "* /");
}

// Fills every @@NAME@@ token; a token with no value is an error in the template
export function fillTokens(template, values) {
  function valueFor(token, tokenName) {
    if (!Object.hasOwn(values, tokenName)) {
      throw new Error(`template token @@${tokenName}@@ has no value`);
    }
    return values[tokenName];
  }
  return template.replace(/@@([A-Z_]+)@@/g, valueFor);
}

// The text of the page's SidekickLogic block: the copied block that is not the settings engine
export function logicBlockOf(text) {
  for (const block of copiedBlocks(text)) {
    if (block.text !== null && !block.text.startsWith(ENGINE_FIRST_LINE)) {
      return block.text;
    }
  }
  return null;
}

// tools.js with its SidekickLogic block replaced by logicText (the engine block is left alone)
export function toolsWithLogic(toolsText, logicText) {
  let searchFrom = 0;
  while (true) {
    const begin = toolsText.indexOf(COPY_BEGIN, searchFrom);
    if (begin === -1) {
      throw new Error("tools.js has no SidekickLogic block between copied markers");
    }
    const contentStart = toolsText.indexOf("\n", begin) + 1;
    const end = toolsText.indexOf(COPY_END, contentStart);
    if (end === -1) {
      throw new Error("tools.js has a copied block without its end marker");
    }
    const contentEnd = toolsText.lastIndexOf("\n", end) + 1;
    const content = toolsText.slice(contentStart, contentEnd);
    if (!content.startsWith(ENGINE_FIRST_LINE)) {
      return toolsText.slice(0, contentStart) + logicText + toolsText.slice(contentEnd);
    }
    searchFrom = end + COPY_END.length;
  }
}

function tokenValues({ sidekickId, name, icon, colour, like, madeOn }) {
  return {
    ID: sidekickId,
    NAME_HTML: escapeHtml(name),
    NAME_JS: JSON.stringify(name),
    NAME_JS_TEXT: plainText(name),
    NAME_COMMENT: plainText(name),
    NAME_TEXT: plainText(name),
    ICON: icon,
    ACCENT: colour,
    ACCENT_ON_DARK: lighterColour(colour),
    ACCENT_INK: pageColours(colour).light.accentInk,
    ACCENT_INK_ON_DARK: pageColours(colour).dark.accentInk,
    STORE_HELPER: storeHelperText(),
    MADE_ON: madeOn,
    LIKE_LINE: like ? `, from the pattern of the \`${like}\` Sidekick` : "",
  };
}

export function scaffoldPage(values, catalogue) {
  const filled = fillTokens(readTemplate("index.html"), values);
  const withEngine = pageWithEngine(filled, catalogue);
  if (withEngine.status !== "added") {
    throw new Error(`the settings engine could not be pasted into the page (${withEngine.status})`);
  }
  return withEngine.html;
}

export function scaffoldTools(values, html, sidekickId, catalogue) {
  const logicText = logicBlockOf(html);
  const filled = fillTokens(readTemplate("tools.js"), { ...values, LOGIC_BLOCK: "@@LOGIC_BLOCK_PLACE@@" });
  // The logic goes in after the tokens are filled, so nothing in the page's code is read as a token
  const withLogic = filled.replace("@@LOGIC_BLOCK_PLACE@@", function logicTextOnly() {
    return logicText;
  });
  const withEngine = toolsWithEngine(withLogic, sidekickId, catalogue);
  if (withEngine.status !== "added") {
    throw new Error(`the settings engine could not be pasted into tools.js (${withEngine.status})`);
  }
  return withEngine.toolsText;
}

/* ---------- --like: where the closest existing Sidekick keeps its logic ---------- */

function lineNumberAt(text, index) {
  const before = text.slice(0, index);
  return before.split("\n").length;
}

// Pointers into sidekicks/<like>/ for the build to read only the parts it needs
export function likePointers(like, repoRoot = REPO_ROOT) {
  const folder = join(repoRoot, "sidekicks", like);
  const pagePath = join(folder, "index.html");
  if (!existsSync(pagePath)) {
    throw new Error(`--like ${like}: no such Sidekick in sidekicks/`);
  }
  const html = readFileSync(pagePath, "utf8");
  const pointers = [`${join(folder, "manifest.json")} (types, agent.tools)`];
  const lastBegin = html.lastIndexOf(COPY_BEGIN);
  const lastEnd = html.lastIndexOf(COPY_END);
  if (lastBegin !== -1 && lastEnd > lastBegin) {
    pointers.push(`sed -n '${lineNumberAt(html, lastBegin)},${lineNumberAt(html, lastEnd)}p' ${pagePath} (its logic block)`);
  }
  const widgetAt = html.indexOf("function widgetRecord");
  if (widgetAt !== -1) {
    pointers.push(`sed -n '${lineNumberAt(html, widgetAt)},+40p' ${pagePath} (its widget)`);
  }
  return pointers;
}

/* ---------- Writing the folder ---------- */

function countLines(text) {
  return text.split("\n").length;
}

function writeFile(outFolder, relativePath, text, written) {
  const path = join(outFolder, relativePath);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  written[relativePath] = countLines(text);
}

// Writes the scaffold. Returns { files: { path: lines }, gate: [problems], like: [pointers] }.
export function scaffoldSidekick({ sidekickId, name, outFolder, like = null, icon = DEFAULT_ICON, colour = DEFAULT_COLOUR, force = false, madeOn = null }) {
  const problems = [sidekickIdProblem(sidekickId), nameProblem(name)];
  if (!SYMBOL_PATTERN.test(icon)) {
    problems.push("--icon must be an SF Symbol name, like leaf.fill");
  }
  if (!HEX_COLOUR_PATTERN.test(colour)) {
    problems.push("--colour must be a colour like #2F6FEB");
  }
  const found = problems.filter(Boolean);
  if (found.length > 0) {
    throw new Error(found.join("; "));
  }
  if (!force && existsSync(join(outFolder, "sidekick", "index.html"))) {
    throw new Error(`${join(outFolder, "sidekick")} already holds a Sidekick; use --sync, or --force to start again`);
  }
  const likeLines = like ? likePointers(like) : [];
  const catalogue = baseCatalogue(colour, sidekickId);
  const catalogueProblems = MidasSettings.catalogueProblems(catalogue);
  if (catalogueProblems.length > 0) {
    throw new Error(`base settings catalogue: ${catalogueProblems.join("; ")}`);
  }
  const today = madeOn ?? new Date().toISOString().slice(0, 10);
  const values = tokenValues({ sidekickId, name, icon, colour, like, madeOn: today });
  const html = scaffoldPage(values, catalogue);
  const toolsText = scaffoldTools(values, html, sidekickId, catalogue);
  const manifest = scaffoldManifest({ sidekickId, name, icon, colour, catalogue });
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const testText = fillTokens(readTemplate("core.test.ts.txt"), values);
  const agentText = fillTokens(readTemplate("agent.md"), values);

  const written = {};
  writeFile(outFolder, join("sidekick", "index.html"), html, written);
  writeFile(outFolder, join("sidekick", "manifest.json"), manifestText, written);
  writeFile(outFolder, join("sidekick", "tools.js"), toolsText, written);
  writeFile(outFolder, join("tests", `${sidekickId}-core.test.ts`), testText, written);
  writeFile(outFolder, "agent.md", agentText, written);
  const gate = checkBundleFiles(html, manifestText, sidekickId, toolsText).problems;
  return { files: written, gate, like: likeLines };
}

// The manifest's settings catalogue carried everywhere it lives: the settings: type's fields, the
// set_setting tool's key list, and the engine block in the page and in tools.js (the core test
// wants all of them to match manifest.json "settings"). Returns { html, toolsText, manifestText }.
export function withCatalogueEverywhere({ html, toolsText, manifestText }) {
  const manifest = JSON.parse(manifestText);
  const catalogue = manifest.settings;
  const catalogueProblems = MidasSettings.catalogueProblems(catalogue);
  if (catalogueProblems.length > 0) {
    throw new Error(`manifest.json settings: ${catalogueProblems.join("; ")}`);
  }
  const nextManifest = manifestWithSettings(manifest, catalogue);
  const tools = nextManifest.agent?.tools;
  if (Array.isArray(tools)) {
    const settingToolName = `${manifest.id}.set_setting`;
    for (let index = 0; index < tools.length; index += 1) {
      if (tools[index]?.name === settingToolName) {
        tools[index] = setSettingTool(manifest.id, catalogue);
      }
    }
  }
  const page = pageWithEngine(html, catalogue);
  if (page.status === "no-store-helper") {
    throw new Error("index.html has no store helper to put the settings engine after");
  }
  const toolsWithCatalogue = toolsWithEngine(toolsText, manifest.id, catalogue);
  if (toolsWithCatalogue.status === "no-export") {
    throw new Error("tools.js does not end with its MidasSidekickTools export");
  }
  return { html: page.html, toolsText: toolsWithCatalogue.toolsText, manifestText: `${JSON.stringify(nextManifest, null, 2)}\n` };
}

// Copies the page's SidekickLogic into tools.js, and the manifest's settings catalogue into the
// manifest's settings type and set_setting tool, the page and tools.js. Returns { changed }.
export function syncTools(outFolder) {
  const pagePath = join(outFolder, "sidekick", "index.html");
  const toolsPath = join(outFolder, "sidekick", "tools.js");
  const manifestPath = join(outFolder, "sidekick", "manifest.json");
  const html = readFileSync(pagePath, "utf8");
  const toolsText = readFileSync(toolsPath, "utf8");
  const manifestText = readFileSync(manifestPath, "utf8");
  const synced = withCatalogueEverywhere({ html, toolsText, manifestText });
  const logicText = logicBlockOf(synced.html);
  if (logicText === null) {
    throw new Error("index.html has no SidekickLogic block between copied markers");
  }
  const nextTools = toolsWithLogic(synced.toolsText, logicText);
  let changed = false;
  const writes = [[pagePath, html, synced.html], [toolsPath, toolsText, nextTools], [manifestPath, manifestText, synced.manifestText]];
  for (const [path, before, after] of writes) {
    if (after !== before) {
      writeFileSync(path, after);
      changed = true;
    }
  }
  return { changed };
}

/* ---------- Command line ---------- */

function optionValue(argv, flag) {
  const index = argv.indexOf(flag);
  if (index === -1) {
    return null;
  }
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${flag} needs a value`);
  }
  return value;
}

function nextSteps(sidekickId, outFolder) {
  return [
    `Write SidekickLogic in ${join(outFolder, "sidekick", "index.html")} (records, FORM, plans, view, glance, widget, HOW, SAMPLES)`,
    `Update ${join(outFolder, "sidekick", "manifest.json")}: types, agent tools (one per plan), every FILL: line`,
    `node ${join(REPO_ROOT, "backend", "scripts", "new-sidekick.mjs")} --sync --out ${outFolder}`,
    `Add a test file ${join(outFolder, "tests", `${sidekickId}-logic.test.ts`)}; fill FILL: lines in agent.md`,
    `node ${join(REPO_ROOT, "backend", "scripts", "check-sidekick.mjs")} ${outFolder}`,
  ];
}

function main(argv) {
  const outOption = optionValue(argv, "--out");
  if (outOption === null) {
    throw new Error(USAGE);
  }
  const outFolder = resolve(outOption);
  if (argv.includes("--sync")) {
    const synced = syncTools(outFolder);
    console.log(JSON.stringify({ ok: true, synced: synced.changed }));
    return 0;
  }
  const sidekickId = optionValue(argv, "--id");
  const name = optionValue(argv, "--name");
  if (sidekickId === null || name === null) {
    throw new Error(USAGE);
  }
  const result = scaffoldSidekick({
    sidekickId,
    name,
    outFolder,
    like: optionValue(argv, "--like"),
    icon: optionValue(argv, "--icon") ?? DEFAULT_ICON,
    colour: optionValue(argv, "--colour") ?? DEFAULT_COLOUR,
    force: argv.includes("--force"),
  });
  const report = { ok: result.gate.length === 0, folder: outFolder, files: result.files, gate: result.gate, like: result.like, next: nextSteps(sidekickId, outFolder) };
  console.log(JSON.stringify(report, null, 2));
  return report.ok ? 0 : 1;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
