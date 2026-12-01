// Is a made Sidekick repair-ready? (founder, 2026-12-01; CLAUDE.md "Every Sidekick is repair-ready",
// docs/SIDEKICK-REPAIR-READY.md). check-sidekick.mjs runs this beside the settings check
// (sidekick-settings-check.mjs): every rule of the guide that can be checked from the files alone,
// so looks stay a quick change (the setting lane) and a repair cannot quietly break them.
//
// What it checks (guide section in brackets; done check number from its section 8):
//   catalogue    catalogueProblems is empty, at most 120 entries (3; done 1)
//   required     a page background (role background, dark default, first background), the main
//                colour accent.colour, page.size, allText.colour, font.family, text.weight reaching
//                every text ("R, R *"), title colour, size, weight and show, every weight entry
//                after text.weight (3; done 2)
//   colours      role and darkDefault on every colour; a :root colour's default and darkDefault are
//                the page's light and dark :root values; a part colour's are those of the page rule
//                for its selector; a colour that follows another starts as that one; a text colour
//                on a part with its own background colour names it in "on"; every pair the setting
//                lane keeps readable (its own contrastPairs) reads in light and in dark (2; done 3)
//   show         a show entry for a part tied to an action names that action's tool (2; done 2)
//   reach        every class a catalogue selector names is on the page (2)
//   page         colours as :root variables with a dark :root; no inline colours, no JS colours,
//                no !important on a property the engine sets, no canvas, no SVG colour attributes,
//                no fonts by URL, no font stacks of its own; the viewport never zooms (2; done 4, 8)
//   engine       the sdk's engine text, the manifest's catalogue, identical in the page and tools.js;
//                MidasSettings.watch in the page; attachTools in tools.js (4; done 5, 7)
//   manifest     the settings: type holds every engine key with the engine's schema; set_setting's
//                key list holds every key (4; done 6)
//   data         a hidden: type ({ hiddenAt, key, value }); a sample call that deletes a record
//                writes its hidden: record first; repair.keep lines (5; done 9, 10)
// Not here: the runner agent file and TEMPLATE_BY_SIDEKICK (done 11) and a platform test listing the
// Sidekick (done 12) are for built-in Sidekicks; a made copy carries its own agent (REPAIR_AGENT.md)
// and its own tests. Widgets: the copy's core test.
import { isDeepStrictEqual } from "node:util";
import { contrastTools, contrastUnavailable } from "./setting-contrast-tools.mjs";
import { loadToolsSteady, partForVerb } from "./sidekick-settings-check.mjs";
import { ATTACH_CALL, MidasSettings, WATCH_CALL, currentSettingsEngine, findEngineBlock, textOutsideEngine } from "./settings-engine-tools.mjs";

export const MAX_ENTRIES = 120;
export const MAIN_COLOUR_KEY = "accent.colour";
export const TITLE_KEYS = ["title.colour", "title.size", "title.weight", "title.show"];
const PREFIX = "repair-ready:";
const HEX = /^#[0-9A-Fa-f]{6}$/;
// The properties the engine sets (midas-settings.js cssRuleFor): a page !important on one of these
// beats the engine's own rule
const ENGINE_PROPERTIES = ["color", "background", "background-color", "font-family", "font-weight", "zoom", "display"];
// The system font stack a page may name; every other font goes through font.family
const SYSTEM_FONTS = ["-apple-system", "blinkmacsystemfont", "system-ui", "sans-serif", "serif", "monospace", "ui-sans-serif", "ui-serif", "ui-monospace", "ui-rounded", "inherit", "initial"];
const STYLE_BLOCK = /<style>([\s\S]*?)<\/style>/g;
const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;
const CLASS_NAME = /\.([A-Za-z_][A-Za-z0-9_-]*)/g;

function problem(text) {
  return `${PREFIX} ${text}`;
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function upper(colour) {
  return String(colour).toUpperCase();
}

/* ---------- The page's CSS ---------- */

// The page's own CSS (its <style> blocks; the engine draws its rules from script, not here)
export function pageCss(html) {
  const blocks = [];
  for (const match of html.matchAll(STYLE_BLOCK)) {
    blocks.push(match[1]);
  }
  return blocks.join("\n");
}

// The custom properties set on :root, light (outside any @media) and dark
// (@media (prefers-color-scheme: dark) { :root { ... } }): { light: { "--bg": "#FFFFFF" }, dark }
export function rootColours(css) {
  const plain = css.replace(CSS_COMMENT, "");
  const darkStart = plain.search(/@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)\s*\{/);
  const light = {};
  const dark = {};
  for (const match of plain.matchAll(/:root\s*\{([^}]*)\}/g)) {
    const insideDark = darkStart !== -1 && match.index > darkStart && match.index < closingBraceAfter(plain, darkStart);
    const target = insideDark ? dark : light;
    for (const declaration of match[1].matchAll(/(--[A-Za-z0-9-]+)\s*:\s*([^;]+);?/g)) {
      target[declaration[1]] = declaration[2].trim();
    }
  }
  return { light, dark, hasDark: darkStart !== -1 };
}

// The index just after the brace that closes the block opened at the first "{" after start
function closingBraceAfter(text, start) {
  let depth = 0;
  for (let index = text.indexOf("{", start); index < text.length; index += 1) {
    if (text[index] === "{") {
      depth += 1;
    } else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        return index + 1;
      }
    }
  }
  return text.length;
}

// Every rule outside @media: [{ selectors: [".row .t"], declarations: { color: "var(--ink)" } }]
function plainRules(css) {
  const plain = css.replace(CSS_COMMENT, "");
  const rules = [];
  let depth = 0;
  let selectorStart = 0;
  for (let index = 0; index < plain.length; index += 1) {
    const character = plain[index];
    if (character === "{") {
      const selectorText = plain.slice(selectorStart, index).trim();
      if (depth === 0 && !selectorText.startsWith("@")) {
        const close = plain.indexOf("}", index);
        rules.push({ selectors: selectorText.split(",").map(trimmed), declarations: declarationsOf(plain.slice(index + 1, close)) });
        index = close;
        selectorStart = close + 1;
        continue;
      }
      depth += 1;
      selectorStart = index + 1;
    } else if (character === "}") {
      depth = Math.max(0, depth - 1);
      selectorStart = index + 1;
    }
  }
  return rules;
}

function trimmed(text) {
  return text.trim();
}

function declarationsOf(body) {
  const declarations = {};
  for (const part of body.split(";")) {
    const colon = part.indexOf(":");
    if (colon > 0) {
      declarations[part.slice(0, colon).trim().toLowerCase()] = part.slice(colon + 1).trim();
    }
  }
  return declarations;
}

// The :root variable a part's colour comes from: the page rule for the entry's selector (or the
// selector without a trailing [attribute], ".row .act" for '.row .act[data-action="remove"]')
// with color: var(--x); null when the page draws it some other way
function variableForSelector(rules, selector, cssProperty) {
  const candidates = [selector, selector.replace(/\[[^\]]*\]$/, "")];
  let found = null;
  for (const rule of rules) {
    const matches = rule.selectors.some(function isCandidate(ruleSelector) {
      return candidates.includes(ruleSelector);
    });
    const value = rule.declarations[cssProperty];
    const variable = typeof value === "string" ? /^var\((--[A-Za-z0-9-]+)\)$/.exec(value) : null;
    if (matches && variable !== null) {
      found = variable[1];
    }
  }
  return found;
}

/* ---------- The catalogue ---------- */

function entriesOf(catalogue) {
  return isPlainObject(catalogue) && Array.isArray(catalogue.entries) ? catalogue.entries : [];
}

function entryNamed(entries, key) {
  return entries.find(function hasKey(entry) {
    return entry.key === key;
  }) ?? null;
}

// "R, R *" for every root R
export function reachesEveryText(selector) {
  const parts = String(selector).split(",").map(trimmed);
  const roots = parts.filter(function isRoot(part) {
    return !part.endsWith(" *");
  });
  const everyRootCovered = roots.every(function hasPartner(root) {
    return parts.includes(`${root} *`);
  });
  return roots.length > 0 && everyRootCovered && parts.length === roots.length * 2;
}

// The keys tools.js's own set_setting keeps (attachTools' ownKeys), or none
export function ownKeysOf(toolsText) {
  const callStart = toolsText.lastIndexOf(ATTACH_CALL);
  if (callStart === -1) {
    return [];
  }
  const callLine = toolsText.slice(callStart, toolsText.indexOf("\n", callStart));
  const found = /ownKeys:\s*(\[[^\]]*\])/.exec(callLine);
  if (found === null) {
    return [];
  }
  try {
    return JSON.parse(found[1]);
  } catch {
    return [];
  }
}

export function requiredEntryProblems(entries) {
  const problems = [];
  const backgrounds = entries.filter(function isBackground(entry) {
    return entry.type === "colour" && entry.role === "background";
  });
  if (backgrounds.length === 0 || !HEX.test(String(backgrounds[0].darkDefault))) {
    problems.push(problem('the page background needs a colour entry with role "background" and a darkDefault, listed before every other background'));
  }
  const needs = [
    [MAIN_COLOUR_KEY, "colour", "the main colour"],
    ["allText.colour", "colour", "one all text colour"],
    ["font.family", "font", "the font"],
    ["text.weight", "weight", "bold that reaches every text"],
    ["title.colour", "colour", "the title's colour"],
    ["title.size", "size", "the title's size"],
    ["title.weight", "weight", "the title's weight"],
    ["title.show", "show", "the title's show"],
  ];
  for (const [key, type, what] of needs) {
    const entry = entryNamed(entries, key);
    if (entry === null || entry.type !== type) {
      problems.push(problem(`no ${key} (${type}): ${what}`));
    }
  }
  const pageSize = entryNamed(entries, "page.size");
  const ownSize = entryNamed(entries, "textSize");
  if (pageSize === null && ownSize === null) {
    problems.push(problem("no page.size (size): make everything bigger"));
  }
  if (pageSize !== null && ownSize !== null) {
    problems.push(problem("page.size and an own textSize fight: keep one"));
  }
  const allText = entryNamed(entries, "allText.colour");
  if (allText !== null && allText.role !== "text") {
    problems.push(problem('allText.colour needs role "text"'));
  }
  const textWeight = entryNamed(entries, "text.weight");
  if (textWeight !== null && !reachesEveryText(textWeight.selector)) {
    problems.push(problem(`text.weight's selector must be "R, R *" for every root R (now "${textWeight.selector}")`));
  }
  const textWeightIndex = entries.indexOf(textWeight);
  entries.forEach(function weightAfterText(entry, index) {
    if (entry.type === "weight" && entry !== textWeight && textWeight !== null && index < textWeightIndex) {
      problems.push(problem(`${entry.key} must come after text.weight (the later rule wins)`));
    }
  });
  return problems;
}

/* ---------- Colours ---------- */

// The colour each entry shows as built in one mode: default (light) or darkDefault (dark)
function builtColours(entries, mode) {
  const colours = {};
  for (const entry of entries) {
    if (entry.type !== "colour") {
      continue;
    }
    const value = mode === "dark" ? entry.darkDefault ?? entry.default : entry.default;
    if (HEX.test(String(value))) {
      colours[entry.key] = upper(value);
    }
  }
  return colours;
}

function sideColour(side, colours) {
  return side.fixed !== null ? side.fixed : colours[side.key] ?? null;
}

// Every pair the setting lane keeps readable, as built, in light and in dark
export function contrastProblems(catalogue) {
  if (contrastTools === null) {
    return [];
  }
  const problems = [];
  const entries = entriesOf(catalogue);
  for (const mode of ["light", "dark"]) {
    const colours = builtColours(entries, mode);
    for (const pair of contrastTools.contrastPairs(catalogue)) {
      const fore = sideColour(pair.fore, colours);
      const back = sideColour(pair.back, colours);
      if (fore === null || back === null) {
        continue;
      }
      const ratio = contrastTools.contrastRatio(fore, back);
      if (ratio < pair.minimum) {
        const foreName = pair.fore.key ?? pair.fore.fixed;
        const backName = pair.back.key ?? pair.back.fixed;
        problems.push(problem(`${foreName} (${fore}) on ${backName} (${back}) reads at ${ratio.toFixed(2)}:1 in ${mode}; it needs ${pair.minimum}:1`));
      }
    }
  }
  return problems;
}

function firstCssVariable(entry) {
  const list = Array.isArray(entry.css) ? entry.css : [entry.css];
  const variable = list.find(function isVariable(name) {
    return typeof name === "string" && name.startsWith("--");
  });
  return variable ?? null;
}

function sameColour(found, expected) {
  return typeof found === "string" && HEX.test(found.trim()) && upper(found.trim()) === upper(expected);
}

// default and darkDefault against the page's own CSS, light and dark
function colourMatchesPage(entry, roots, rules) {
  const problems = [];
  let variable = null;
  if (entry.selector === ":root" || entry.selector === "body" || entry.selector === "html") {
    variable = firstCssVariable(entry);
  } else if (typeof entry.selector === "string") {
    variable = variableForSelector(rules, entry.selector, typeof entry.css === "string" ? entry.css : "color");
  }
  if (variable === null) {
    return problems;
  }
  if (roots.light[variable] !== undefined && !sameColour(roots.light[variable], entry.default)) {
    problems.push(problem(`${entry.key}'s default ${entry.default} is not the page's ${variable} (${roots.light[variable]})`));
  }
  if (!HEX.test(String(entry.darkDefault))) {
    return problems;
  }
  if (roots.dark[variable] === undefined) {
    problems.push(problem(`${variable} (${entry.key}) has no value in the dark :root`));
  } else if (!sameColour(roots.dark[variable], entry.darkDefault)) {
    problems.push(problem(`${entry.key}'s darkDefault ${entry.darkDefault} is not the page's dark ${variable} (${roots.dark[variable]})`));
  }
  return problems;
}

export function colourProblems({ catalogue, html }) {
  const problems = [];
  const entries = entriesOf(catalogue);
  const css = pageCss(html);
  const roots = rootColours(css);
  const rules = plainRules(css);
  const backgroundsByPart = new Map();
  for (const entry of entries) {
    if (entry.type === "colour" && entry.role === "background") {
      backgroundsByPart.set(entry.part, entry.key);
    }
  }
  for (const entry of entries) {
    if (entry.type !== "colour") {
      continue;
    }
    if (entry.role !== "background" && entry.role !== "text") {
      problems.push(problem(`${entry.key} needs role "background" or "text"`));
    }
    if (!HEX.test(String(entry.darkDefault))) {
      problems.push(problem(`${entry.key} needs a darkDefault (its value in the page's dark :root)`));
    }
    problems.push(...colourMatchesPage(entry, roots, rules));
    if (typeof entry.follows === "string") {
      const followed = entryNamed(entries, entry.follows);
      if (followed === null || followed.type !== "colour") {
        problems.push(problem(`${entry.key} follows ${entry.follows}, which is not a colour setting`));
      } else if (upper(followed.default) !== upper(entry.default) || upper(followed.darkDefault) !== upper(entry.darkDefault)) {
        problems.push(problem(`${entry.key} follows ${entry.follows} but does not start as its colour, light and dark`));
      }
    }
    // A text colour drawn on its own part's background (a button's label, the undo bar's text)
    const ownBackground = backgroundsByPart.get(entry.part);
    const sitsOn = Array.isArray(entry.on) ? entry.on : [];
    if (entry.role === "text" && ownBackground !== undefined && ownBackground !== entry.key && !sitsOn.includes(ownBackground)) {
      problems.push(problem(`${entry.key} sits on ${ownBackground}: say so with "on": ["${ownBackground}"]`));
    }
  }
  problems.push(...contrastProblems(catalogue));
  return problems;
}

/* ---------- Show, reach ---------- */

export function showToolProblems({ entries, sidekickId, toolNames }) {
  const problems = [];
  for (const entry of entries) {
    if (entry.type !== "show" || typeof entry.part !== "string" || !entry.part.endsWith("-button")) {
      continue;
    }
    const verbTools = toolNames.filter(function isThisVerb(name) {
      const verb = name.slice(sidekickId.length + 1);
      return name.startsWith(`${sidekickId}.`) && partForVerb(verb) === entry.part;
    });
    const named = Array.isArray(entry.tools) ? entry.tools : [];
    for (const toolName of verbTools) {
      if (!named.includes(toolName)) {
        problems.push(problem(`${entry.key} hides the ${entry.part}: name its tool in "tools": ["${toolName}"]`));
      }
    }
  }
  return problems;
}

// Every class a selector names is on the page (outside the engine); else the entry changes nothing
export function reachProblems({ entries, html }) {
  const problems = [];
  const page = textOutsideEngine(html);
  for (const entry of entries) {
    if (typeof entry.selector !== "string") {
      continue;
    }
    for (const match of entry.selector.matchAll(CLASS_NAME)) {
      const className = match[1];
      const named = new RegExp(`class=\\\\?["'][^"']*\\b${className}\\b|\\.${className}\\b`);
      if (!named.test(page)) {
        problems.push(problem(`${entry.key}'s selector names .${className}, which the page never draws`));
      }
    }
  }
  return problems;
}

/* ---------- The page ---------- */

function fontFamiliesIn(declarations) {
  const families = [];
  if (typeof declarations["font-family"] === "string") {
    families.push(...declarations["font-family"].split(","));
  }
  if (typeof declarations.font === "string" && declarations.font !== "inherit") {
    // font: [style] [weight] size[/line-height] family, family
    const sizeMatch = /\d[\d.]*(px|pt|em|rem|%)?(\/[\d.]+\w*)?\s+/.exec(declarations.font);
    if (sizeMatch !== null) {
      families.push(...declarations.font.slice(sizeMatch.index + sizeMatch[0].length).split(","));
    }
  }
  return families.map(function cleanFamily(family) {
    return family.trim().replace(/^["']|["']$/g, "").toLowerCase();
  }).filter(Boolean);
}

export function pageProblems(html) {
  const problems = [];
  const css = pageCss(html);
  const plainCss = css.replace(CSS_COMMENT, "");
  const roots = rootColours(css);
  const page = textOutsideEngine(html);
  if (Object.keys(roots.light).length === 0) {
    problems.push(problem("colours are not CSS variables on :root"));
  }
  if (!roots.hasDark || Object.keys(roots.dark).length === 0) {
    problems.push(problem("no dark :root (@media (prefers-color-scheme: dark) { :root { ... } })"));
  }
  for (const [variable, value] of Object.entries(roots.light)) {
    if (/^#[0-9A-Fa-f]{3,8}$/.test(value) && roots.dark[variable] === undefined) {
      problems.push(problem(`${variable} has no dark value`));
    }
  }
  if (/style\s*=\s*\\?["'][^"']*(color|background)\s*:/i.test(page)) {
    problems.push(problem("an inline style sets a colour; use a class and a :root variable"));
  }
  if (/\.style\.(color|background|backgroundColor|fill|stroke)\s*=|\.style\.setProperty\(/.test(page)) {
    problems.push(problem("script sets a colour on an element's style; use a class and a :root variable"));
  }
  if (/<canvas|createElement\(\s*['"]canvas/.test(page)) {
    problems.push(problem("a canvas: CSS and settings cannot reach what it draws"));
  }
  if (/\s(fill|stroke)\s*=\s*\\?["']#/.test(page)) {
    problems.push(problem("an SVG colour attribute; use currentColor or a variable"));
  }
  if (/@font-face|@import|url\(/i.test(plainCss)) {
    problems.push(problem("a font or style loaded by URL; fonts come only through font.family"));
  }
  for (const rule of plainRules(css)) {
    for (const [property, value] of Object.entries(rule.declarations)) {
      if (/!important/.test(value) && (ENGINE_PROPERTIES.includes(property) || property.startsWith("--"))) {
        problems.push(problem(`!important on ${property} (${rule.selectors.join(", ")}) beats the settings engine`));
      }
    }
    for (const family of fontFamiliesIn(rule.declarations)) {
      if (!SYSTEM_FONTS.includes(family) && !family.startsWith("var(")) {
        problems.push(problem(`its own font "${family}" (${rule.selectors.join(", ")}); fonts come only through font.family`));
      }
    }
  }
  if (!/maximum-scale=1/.test(html) || !/user-scalable=no/.test(html) || !/touch-action:\s*manipulation/.test(css)) {
    problems.push(problem("the page can zoom: viewport maximum-scale=1, user-scalable=no and html { touch-action: manipulation; }"));
  }
  return problems;
}

/* ---------- The engine and the manifest ---------- */

export function engineProblems({ html, toolsText, catalogue }) {
  const problems = [];
  const engine = currentSettingsEngine();
  const pageBlock = findEngineBlock(html);
  const toolsBlock = findEngineBlock(toolsText);
  if (pageBlock === null || pageBlock.engineText !== engine) {
    problems.push(problem("the page's settings engine is not the sdk's (shell/sdk/midas-settings.js), unchanged"));
  }
  if (toolsBlock === null || toolsBlock.engineText !== engine) {
    problems.push(problem("tools.js's settings engine is not the sdk's, unchanged"));
  }
  if (pageBlock !== null && !isDeepStrictEqual(pageBlock.catalogue, catalogue)) {
    problems.push(problem("the page's SETTINGS_CATALOGUE is not manifest.json's settings: run new-sidekick.mjs --sync"));
  }
  if (toolsBlock !== null && !isDeepStrictEqual(toolsBlock.catalogue, catalogue)) {
    problems.push(problem("tools.js's SETTINGS_CATALOGUE is not manifest.json's settings: run new-sidekick.mjs --sync"));
  }
  if (!textOutsideEngine(html).includes(WATCH_CALL)) {
    problems.push(problem("the page does not call MidasSettings.watch, so it does not redraw on a setting"));
  }
  if (!textOutsideEngine(toolsText).includes(ATTACH_CALL)) {
    problems.push(problem("tools.js does not call MidasSettings.attachTools, so set_setting is missing"));
  }
  return problems;
}

export function manifestProblems({ manifest, sidekickId, entries, ownKeys }) {
  const problems = [];
  const properties = manifest?.types?.["settings:"]?.schema?.properties ?? {};
  const setTool = (manifest?.agent?.tools ?? []).find(function isSetSetting(tool) {
    return tool?.name === `${sidekickId}.set_setting`;
  });
  const field = setTool?.inputSchema?.properties?.key ?? setTool?.inputSchema?.properties?.field;
  const offered = Array.isArray(field?.enum) ? field.enum : [];
  if (setTool === undefined) {
    problems.push(problem(`no ${sidekickId}.set_setting tool`));
  }
  for (const entry of entries) {
    if (setTool !== undefined && !offered.includes(entry.key)) {
      problems.push(problem(`${sidekickId}.set_setting does not offer ${entry.key}`));
    }
    if (!ownKeys.includes(entry.key) && !isDeepStrictEqual(properties[entry.key], MidasSettings.propertySchemaFor(entry))) {
      problems.push(problem(`the settings: type does not hold ${entry.key} as the engine writes it`));
    }
  }
  const hidden = manifest?.types?.["hidden:"]?.schema;
  const hiddenFields = Array.isArray(hidden?.required) ? hidden.required : [];
  const keepsAll = ["hiddenAt", "key", "value"].every(function isRequired(name) {
    return hiddenFields.includes(name);
  });
  if (!keepsAll) {
    problems.push(problem('no hidden: type with { hiddenAt, key, value }: delete means hide'));
  }
  const keep = manifest?.repair?.keep;
  const keepLines = Array.isArray(keep) ? keep.filter(function isLine(line) {
    return typeof line === "string" && line.trim().length > 0;
  }) : [];
  if (keepLines.length === 0) {
    problems.push(problem("no repair.keep lines in manifest.json: what a repair must not break"));
  }
  return problems;
}

// A sample call that deletes one of the person's records writes its hidden: record in the same ops
export function deleteHidesProblems(tools) {
  const problems = [];
  const logic = tools.logic;
  const calls = Array.isArray(logic?.SAMPLES?.calls) ? logic.SAMPLES.calls : [];
  for (const call of calls) {
    const handler = tools.handlers?.[call.tool];
    if (typeof handler !== "function") {
      continue;
    }
    const records = JSON.parse(JSON.stringify(logic.SAMPLES.records ?? []));
    const answer = handler(call.input, records, logic.SAMPLES.now);
    const ops = Array.isArray(answer?.ops) ? answer.ops : [];
    const hiddenKeys = ops.filter(function isHiddenSet(op) {
      return op?.op === "set" && String(op.key).startsWith("hidden:");
    });
    for (const op of ops) {
      const ownRecord = op?.op === "delete" && !/^(hidden|glance|settings|widget):/.test(String(op.key));
      if (ownRecord && hiddenKeys.length === 0) {
        problems.push(problem(`${call.tool} deletes ${op.key} without a hidden: record: delete means hide`));
      }
    }
  }
  return problems;
}

/* ---------- All of it ---------- */

// Every repair-ready problem of a made Sidekick's files; empty when it is repair-ready.
// Returns { problems, notes } (notes: what could not be checked here, and why).
export function repairReadyProblems({ html, manifestText, toolsText }) {
  const notes = contrastUnavailable === null ? [] : [`contrast not checked: ${contrastUnavailable}`];
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    return { problems: [problem("manifest.json is not JSON")], notes };
  }
  const catalogue = manifest?.settings;
  const entries = entriesOf(catalogue);
  const sidekickId = String(manifest?.id ?? "");
  const problems = [];
  if (entries.length === 0) {
    return { problems: [problem("manifest.json has no settings catalogue")], notes };
  }
  problems.push(...MidasSettings.catalogueProblems(catalogue).map(problem));
  if (entries.length > MAX_ENTRIES) {
    problems.push(problem(`${entries.length} settings; at most ${MAX_ENTRIES}`));
  }
  problems.push(...requiredEntryProblems(entries));
  problems.push(...colourProblems({ catalogue, html }));
  const toolNames = (manifest?.agent?.tools ?? []).map(function toolName(tool) {
    return String(tool?.name);
  });
  problems.push(...showToolProblems({ entries, sidekickId, toolNames }));
  problems.push(...reachProblems({ entries, html }));
  problems.push(...pageProblems(html));
  if (typeof toolsText !== "string") {
    problems.push(problem("no tools.js"));
    return { problems, notes };
  }
  problems.push(...engineProblems({ html, toolsText, catalogue }));
  problems.push(...manifestProblems({ manifest, sidekickId, entries, ownKeys: ownKeysOf(toolsText) }));
  const loaded = loadToolsSteady(toolsText);
  if (loaded.tools !== undefined) {
    try {
      problems.push(...deleteHidesProblems(loaded.tools));
    } catch (error) {
      problems.push(problem(`a sample call fails: ${error?.message ?? String(error)}`));
    }
  }
  return { problems, notes };
}
