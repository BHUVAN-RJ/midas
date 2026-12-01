// Settings are checked, not hoped for (founder, 2026-12-01; docs/PRODUCT.md section 2, "Plan
// additions, 2026-12-01: Make fills a made Sidekick in after it ships; settings are checked;
// behaviour settings"). Used by check-sidekick.mjs (every Sidekick Make builds or fills in) and by
// the core test every made Sidekick carries (sidekick-template/core.test.ts.txt). Not part of the
// deploy gate: the 14 built-in Sidekicks get theirs in a separate round (founder to say when).
//
// Two rules:
//
// 1. Every part the page draws has its settings: colour and size at least, and show where it can
//    be hidden. The parts are
//      - from the view (SidekickLogic.view on SAMPLES, before and after every sample call):
//        a row title is the part "row-title" (colour, size), a row note "row-note" (colour, size,
//        show), each row action "<verb>-button" (colour, size, show; "mark_done" is
//        "mark-done-button");
//      - from the page's own style: every class a rule after the "APP STYLE" marker names
//        (colour, size), unless a comment "not a part: done, late" lists it (a state, not a part).
//    A view part is covered by entries with that `part`; a style class by entries whose `part` is
//    the class or whose `selector` names it.
// 2. At least one behaviour setting: a catalogue entry that is not a look (colour, size, font,
//    weight, show, dateFormat) whose key SidekickLogic reads (the key, quoted, in the copied
//    SidekickLogic block). Each one must change a result: some value other than its default
//    changes the view of SAMPLES or the answer of a SAMPLES call.
import vm from "node:vm";
import { COPY_BEGIN, COPY_END } from "./bundle-tools.mjs";
import { ENGINE_FIRST_LINE, MidasSettings } from "./settings-engine-tools.mjs";

export const LOOK_TYPES = ["colour", "size", "font", "weight", "show", "dateFormat"];
export const APP_STYLE_MARKER = "/* APP STYLE";
export const SETTINGS_KEY = "settings:self";
const TOOLS_GLOBAL = "MidasSidekickTools";
const LOAD_TIMEOUT_MS = 2000;
// Every comment in a style; "not a part:" comments list state classes
const COMMENT_PATTERN = /\/\*[\s\S]*?\*\//g;
const NOT_A_PART_PATTERN = /^\/\*\s*not a part:\s*([\s\S]*?)\*\/$/;
const CLASS_IN_SELECTOR_PATTERN = /\.([A-Za-z_][A-Za-z0-9_-]*)/g;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function entriesOf(catalogue) {
  return isPlainObject(catalogue) && Array.isArray(catalogue.entries) ? catalogue.entries : [];
}

/* ---------- Running tools.js the same way every time ---------- */

// tools.js in its own context with Math.random fixed, so two runs of a plan that makes an id give
// the same id and only a setting can make their answers differ. Returns { tools } or { problem }.
export function loadToolsSteady(toolsText) {
  const sandbox = { console: { log() {}, warn() {}, error() {} } };
  vm.createContext(sandbox);
  const prelude = "Math.random = function steadyRandom() { return 0.5; };\n";
  const epilogue = `\n;globalThis.__tools = typeof ${TOOLS_GLOBAL} === "undefined" ? null : ${TOOLS_GLOBAL};`;
  try {
    vm.runInContext(`${prelude}${toolsText}${epilogue}`, sandbox, { timeout: LOAD_TIMEOUT_MS });
  } catch (error) {
    return { problem: `tools.js does not run: ${error?.message ?? String(error)}` };
  }
  if (!isPlainObject(sandbox.__tools) || !isPlainObject(sandbox.__tools.logic)) {
    return { problem: `tools.js must set ${TOOLS_GLOBAL} with its logic` };
  }
  return { tools: sandbox.__tools };
}

/* ---------- Parts the page draws ---------- */

// "mark_done" / "markDone" -> "mark-done-button"
export function partForVerb(verb) {
  const spaced = String(verb).replace(/([a-z0-9])([A-Z])/g, "$1-$2");
  const lowered = spaced.toLowerCase();
  const dashed = lowered.replace(/[^a-z0-9]+/g, "-");
  const trimmed = dashed.replace(/^-+|-+$/g, "");
  return `${trimmed}-button`;
}

function sampleCalls(logic) {
  const calls = logic?.SAMPLES?.calls;
  return Array.isArray(calls) ? calls : [];
}

function sampleRecords(logic) {
  const records = logic?.SAMPLES?.records;
  return Array.isArray(records) ? JSON.parse(JSON.stringify(records)) : [];
}

// The record sets the view is drawn from: SAMPLES, and SAMPLES after each sample call
function sampleStates(tools) {
  const logic = tools.logic;
  const now = logic.SAMPLES?.now;
  const states = [sampleRecords(logic)];
  for (const call of sampleCalls(logic)) {
    const handler = tools.handlers?.[call.tool];
    if (typeof handler !== "function") {
      continue;
    }
    const answer = handler(call.input, sampleRecords(logic), now);
    if (Array.isArray(answer?.ops) && typeof logic.recordsAfter === "function") {
      states.push(logic.recordsAfter(sampleRecords(logic), answer.ops));
    }
  }
  return states;
}

function addNeed(parts, part, needs, why) {
  if (!parts.has(part)) {
    parts.set(part, { part, needs, why });
  }
}

// The parts the view draws: [{ part, needs: ["colour", "size", "show"?], why }]
export function viewParts(tools) {
  const parts = new Map();
  const logic = tools.logic;
  if (typeof logic.view !== "function") {
    return [];
  }
  for (const records of sampleStates(tools)) {
    const shown = logic.view(records, logic.SAMPLES?.now);
    const rows = Array.isArray(shown?.rows) ? shown.rows : [];
    for (const row of rows) {
      if (typeof row?.title === "string" && row.title.length > 0) {
        addNeed(parts, "row-title", ["colour", "size"], "each row's title");
      }
      if (typeof row?.note === "string" && row.note.length > 0) {
        addNeed(parts, "row-note", ["colour", "size", "show"], "the note under a row");
      }
      for (const rowAction of Array.isArray(row?.actions) ? row.actions : []) {
        if (typeof rowAction?.action === "string") {
          addNeed(parts, partForVerb(rowAction.action), ["colour", "size", "show"], `the ${rowAction.action} button on a row`);
        }
      }
    }
  }
  return Array.from(parts.values());
}

// The page's own style rules: the text after the APP STYLE marker up to </style>
function appStyleText(html) {
  const start = html.indexOf(APP_STYLE_MARKER);
  if (start === -1) {
    return "";
  }
  const end = html.indexOf("</style>", start);
  return html.slice(start, end === -1 ? html.length : end);
}

function namesInNotAPart(comment) {
  const match = NOT_A_PART_PATTERN.exec(comment);
  if (match === null) {
    return [];
  }
  const names = [];
  for (const rawName of match[1].split(",")) {
    const name = rawName.trim().replace(/^\./, "");
    if (name.length > 0) {
      names.push(name);
    }
  }
  return names;
}

// Classes the page's own rules name, minus the ones listed as states
export function appStyleClasses(html) {
  const styleText = appStyleText(html);
  const states = new Set();
  for (const comment of styleText.match(COMMENT_PATTERN) ?? []) {
    for (const name of namesInNotAPart(comment)) {
      states.add(name);
    }
  }
  const rules = styleText.replace(COMMENT_PATTERN, "");
  const found = new Set();
  // The selector of a rule is the text before its "{" since the last "}" or "{"
  const selectorPattern = /([^{}]+)\{/g;
  let selectorMatch = selectorPattern.exec(rules);
  while (selectorMatch !== null) {
    const selector = selectorMatch[1];
    if (!selector.trim().startsWith("@")) {
      for (const classMatch of selector.matchAll(CLASS_IN_SELECTOR_PATTERN)) {
        found.add(classMatch[1]);
      }
    }
    selectorMatch = selectorPattern.exec(rules);
  }
  const classes = [];
  for (const className of found) {
    if (!states.has(className)) {
      classes.push(className);
    }
  }
  classes.sort();
  return classes;
}

function selectorNamesClass(selector, className) {
  if (typeof selector !== "string") {
    return false;
  }
  const escaped = className.replace(/[-]/g, "\\-");
  return new RegExp(`\\.${escaped}(?![A-Za-z0-9_-])`).test(selector);
}

// The setting types covering a view part (by part name) or a style class (part or selector)
function coveredTypes(catalogue, part, className = null) {
  const types = new Set();
  for (const entry of entriesOf(catalogue)) {
    const byPart = entry.part === part;
    const bySelector = className !== null && selectorNamesClass(entry.selector, className);
    if (byPart || bySelector) {
      types.add(entry.type);
    }
  }
  return types;
}

function missingTypes(needs, covered) {
  const missing = [];
  for (const need of needs) {
    if (!covered.has(need)) {
      missing.push(need);
    }
  }
  return missing;
}

// Problems for parts without their settings
export function partProblems({ html, catalogue, tools }) {
  const problems = [];
  for (const drawn of viewParts(tools)) {
    const missing = missingTypes(drawn.needs, coveredTypes(catalogue, drawn.part));
    if (missing.length > 0) {
      problems.push(`settings: ${drawn.why} (part "${drawn.part}") has no ${missing.join(", ")} setting`);
    }
  }
  for (const className of appStyleClasses(html)) {
    const missing = missingTypes(["colour", "size"], coveredTypes(catalogue, className, className));
    if (missing.length > 0) {
      problems.push(`settings: the page draws .${className} (APP STYLE) but no setting gives its ${missing.join(", ")}; add them (part "${className}"), or list it in /* not a part: ${className} */ when it is a state`);
    }
  }
  return problems;
}

/* ---------- Behaviour settings ---------- */

// The copied SidekickLogic block (the copied block that is not the settings engine)
export function logicTextOf(text) {
  let searchFrom = 0;
  while (true) {
    const begin = text.indexOf(COPY_BEGIN, searchFrom);
    if (begin === -1) {
      return "";
    }
    const contentStart = begin + COPY_BEGIN.length;
    const end = text.indexOf(COPY_END, contentStart);
    if (end === -1) {
      return "";
    }
    const content = text.slice(contentStart, end);
    if (!content.trimStart().startsWith(ENGINE_FIRST_LINE)) {
      return content;
    }
    searchFrom = end + COPY_END.length;
  }
}

function quotedIn(text, key) {
  return text.includes(`'${key}'`) || text.includes(`"${key}"`) || text.includes(`\`${key}\``);
}

// Entries that are not looks and whose key SidekickLogic reads
export function behaviourEntries(catalogue, logicText) {
  const found = [];
  for (const entry of entriesOf(catalogue)) {
    const isLook = LOOK_TYPES.includes(entry.type);
    if (!isLook && typeof entry.key === "string" && quotedIn(logicText, entry.key)) {
      found.push(entry);
    }
  }
  return found;
}

function withSetting(records, key, value) {
  const others = records.filter(function isNotSettings(record) {
    return record.key !== SETTINGS_KEY;
  });
  const existing = records.find(function isSettings(record) {
    return record.key === SETTINGS_KEY;
  });
  const settingsValue = { ...(existing?.value ?? {}), [key]: value };
  return [...others, { key: SETTINGS_KEY, value: settingsValue }];
}

// Everything the Sidekick shows and does on SAMPLES with this value of the setting, as text
export function resultsWith(tools, key, value) {
  const logic = tools.logic;
  const now = logic.SAMPLES?.now;
  const records = withSetting(sampleRecords(logic), key, value);
  const results = { view: logic.view(records, now), calls: [] };
  for (const call of sampleCalls(logic)) {
    const handler = tools.handlers?.[call.tool];
    if (typeof handler === "function") {
      results.calls.push(handler(call.input, withSetting(sampleRecords(logic), key, value), now));
    }
  }
  return JSON.stringify(results);
}

// The values of a behaviour setting that change a result (other than its default)
export function valuesThatChangeResults(tools, entry) {
  const allowed = MidasSettings.allowedValues(entry) ?? [];
  const asBuilt = resultsWith(tools, entry.key, entry.default);
  const changing = [];
  for (const value of allowed) {
    if (value !== entry.default && resultsWith(tools, entry.key, value) !== asBuilt) {
      changing.push(value);
    }
  }
  return changing;
}

export function behaviourProblems({ catalogue, logicText, tools }) {
  const behaviours = behaviourEntries(catalogue, logicText);
  if (behaviours.length === 0) {
    return ["settings: no behaviour setting; add 1 to 3 (a choice SidekickLogic reads with setting(records, '<key>'): order, defaults, units, what counts, when it resets)"];
  }
  const problems = [];
  for (const entry of behaviours) {
    let changing;
    try {
      changing = valuesThatChangeResults(tools, entry);
    } catch (error) {
      problems.push(`settings: running with ${entry.key} set fails: ${error?.message ?? String(error)}`);
      continue;
    }
    if (changing.length === 0) {
      problems.push(`settings: ${entry.key} is read but no value changes the view or a tool's answer on SAMPLES; make it change the result, or give SAMPLES records that show the difference`);
    }
  }
  return problems;
}

/* ---------- Both rules ---------- */

// Every settings problem of a Sidekick's files; empty when the settings are complete.
export function settingsProblems({ html, manifestText, toolsText }) {
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    return ["settings: manifest.json is not JSON"];
  }
  const catalogue = manifest?.settings;
  if (entriesOf(catalogue).length === 0) {
    return ["settings: manifest.json has no settings catalogue"];
  }
  if (typeof toolsText !== "string") {
    return ["settings: no tools.js to run the logic with"];
  }
  const loaded = loadToolsSteady(toolsText);
  if (loaded.problem !== undefined) {
    return [`settings: ${loaded.problem}`];
  }
  const problems = [];
  try {
    problems.push(...partProblems({ html, catalogue, tools: loaded.tools }));
  } catch (error) {
    problems.push(`settings: the view does not run on SAMPLES: ${error?.message ?? String(error)}`);
  }
  problems.push(...behaviourProblems({ catalogue, logicText: logicTextOf(toolsText), tools: loaded.tools }));
  return problems;
}
