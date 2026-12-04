// Daily Planner tools: every action a person can take in this Sidekick, as functions jess (and later any
// outside agent) can call (jess router, founder 2026-10-21). manifest.json "agent" describes each
// tool; this file does the work. The shell runs it in JavaScriptCore and writes the ops it returns
// through RecordWriter; nothing here touches the store.
//
// The blocks between "copied from index.html" markers are the page's own code, character for
// character: the deploy gate refuses this file when one no longer appears in index.html. After a
// change to the page's SidekickLogic, copy it here again:
//   node <repo>/backend/scripts/new-sidekick.mjs --sync --out <folder>
// Every handler is a plan of SidekickLogic.PLANS (the tool "<id>.<verb>" runs PLANS[verb]), so a
// new tool needs a plan in the page and an entry in manifest.json, and nothing here.
//
// A plain script: one global (MidasSidekickTools), a CommonJS export at the end for Node.
/* copied from index.html: begin */
// Midas settings engine for Sidekicks (repair lanes W5, founder D1, 2026-11-13). Paste this into
// the Sidekick page's inline script, after the store helper, and into tools.js between
// "copied from index.html" markers. It is core: the Make It Yours panel may be hidden, this engine
// may not be removed (runner/core-checks/settings-engine.mjs).
//
// The Sidekick's manifest.json "settings" is its catalogue: every setting a person can change by
// saying it, with its type, allowed values, default and the page part it changes:
//
//   "settings": {
//     "entries": [
//       { "key": "drop.colour", "label": "Water drop colour", "type": "colour", "part": "drop",
//         "selector": ".drop", "css": "--drop-colour", "default": "#2F9BEA" },
//       { "key": "streak.show", "label": "Streak chip", "type": "show", "part": "streak",
//         "selector": ".streak", "default": true, "tools": [] },
//       { "key": "dates.format", "label": "Date format", "type": "dateFormat", "part": "dates",
//         "values": ["day-month", "month-day"], "default": "day-month" }
//     ],
//     "alsoSet": { "preset": "custom" }          (optional: written with every change)
//   }
//
// Types:
//   colour      "#RRGGBB"; with a selector the engine sets `css` (a property, or a --custom one)
//   size        s | m | l | xl; with a selector the engine scales the part (zoom)
//   show        true | false; with a selector false hides the part; a tool it names answers
//               "turned off" while it is off (D1: the code and the tool stay)
//   dateFormat  one of DATE_FORMATS; the page formats its dates through formatDate
//   choice      one of `values`; the page's own code reads it
//   font        one of FONT_NAMES; with a selector the engine sets font-family on the part and
//               everything in it. "handwriting" is the Midas hand (Caveat Bold, the wordmark's own
//               file), served by the shell at MIDAS_HAND_URL; the rest are iOS fonts
//   weight      one of WEIGHT_NAMES; with a selector the engine sets font-weight (auto: as built)
// An entry with a selector is drawn by this engine alone; one without is read by the page.
//
// Optional on a colour entry, read by the backend's setting lane (backend/src/repair-setting*.ts)
// to keep text readable when a background changes (founder, 2026-11-26):
//   "role": "background" | "text"   what the colour paints
//   "darkDefault": "#RRGGBB"        the part's colour as built in dark mode
//   "follows": "<key>"              a text colour that, while unset, is the colour of that entry
//                                   (Reminders: most text follows "All text colour")
//
// Every value lives in one record, settings:self, next to anything else the page keeps there.
// The page:
//
//   var settingsWatch = MidasSettings.watch({ catalogue: SETTINGS_CATALOGUE,
//     read: readSettingsRecord,                    (the page's own read of settings:self)
//     onChange: function redrawForSettings(values) { renderAll(); } });
//   MidasSettings.formatDate(SETTINGS_CATALOGUE, settingsWatch.record(), 'dates.format', date)
//     || pageOwnFormat(date);                      (null while the format is auto, the page's own)
//
// tools.js, before its export:
//
//   MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: 'hydration',
//     catalogue: SETTINGS_CATALOGUE });
//
// It is a plain script: no imports, one global, a CommonJS export at the end for Node and the
// Worker (backend/src/repair-setting.ts checks and writes the same values with it).
var MidasSettings = (function createMidasSettings() {
  'use strict';

  var RECORD_KEY = 'settings:self';
  var TYPES = ['colour', 'size', 'show', 'dateFormat', 'choice', 'font', 'weight'];
  var SIZES = ['s', 'm', 'l', 'xl'];
  // How much each size scales a part; m is the page as drawn
  var SIZE_ZOOM = { s: 0.85, m: 1, l: 1.2, xl: 1.4 };
  // auto: the page's own format, as built
  var DATE_FORMATS = ['auto', 'day-month', 'month-day', 'day-month-year', 'month-day-year', 'weekday-day-month', 'weekday-month-day', 'numeric-day-first', 'numeric-month-first'];
  // Font families a person can pick by saying it (founder, 2026-11-26: "Font family and bold are
  // settings"). The first run's three chips are handwriting, rounded and typewriter (founder,
  // 2026-11-28, docs/briefs/first-run-edit-first.md).
  var FONT_NAMES = ['system', 'rounded', 'serif', 'mono', 'typewriter', 'handwriting', 'marker', 'chalkboard'];
  var FONT_STACKS = {
    system: '-apple-system, system-ui, sans-serif',
    rounded: 'ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif',
    serif: 'ui-serif, "New York", Georgia, serif',
    mono: 'ui-monospace, "SF Mono", Menlo, monospace',
    typewriter: '"American Typewriter", "Courier New", serif',
    handwriting: '"MidasHand", "Noteworthy", cursive',
    marker: '"Marker Felt", "Chalkboard SE", cursive',
    chalkboard: '"Chalkboard SE", "Chalkboard", cursive'
  };
  // The Midas hand, served by the shell from its own bundle on the page's own origin
  // (SidekickSchemeHandler); outside the app the URL answers nothing and the next font is used
  var MIDAS_HAND_URL = '/_midas/fonts/midas-hand.ttf';
  var MIDAS_HAND_FACE = '@font-face { font-family: "MidasHand"; src: url("' + MIDAS_HAND_URL + '") format("truetype"); font-weight: 100 900; font-display: block; }';
  // auto: the page's own weights, as built
  var FONT_WEIGHTS = { regular: 400, medium: 500, semibold: 600, bold: 700, heavy: 800 };
  var WEIGHT_NAMES = ['auto', 'regular', 'medium', 'semibold', 'bold', 'heavy'];
  var ROLES = ['background', 'text'];
  var COLOUR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
  var KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)?$/;
  var PART_PATTERN = /^[a-z][a-z0-9-]{0,40}$/;
  // A CSS property name, or a custom property (--name)
  var CSS_PATTERN = /^(--)?[a-z][a-z0-9-]{0,60}$/;
  // A selector may not leave its rule or load anything
  var SELECTOR_FORBIDDEN = /[{};@\\<>]|url\s*\(/i;
  var MAX_ENTRIES = 120;
  var STYLE_ID = 'midas-settings';
  var WATCH_INTERVAL_MS = 1000;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var ON_WORDS = ['true', 'on', 'yes', 'show', 'shown', 'visible'];
  var OFF_WORDS = ['false', 'off', 'no', 'hide', 'hidden', 'remove'];

  function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /* ---------- The catalogue ---------- */

  function entriesOf(catalogue) {
    if (!isPlainObject(catalogue) || !Array.isArray(catalogue.entries)) {
      return [];
    }
    return catalogue.entries;
  }

  function entryFor(catalogue, key) {
    var entries = entriesOf(catalogue);
    for (var index = 0; index < entries.length; index += 1) {
      if (entries[index].key === key) {
        return entries[index];
      }
    }
    return null;
  }

  // The values an entry may take, as a list; a colour takes any #RRGGBB and gives null
  function allowedValues(entry) {
    if (entry.type === 'show') {
      return [true, false];
    }
    if (entry.type === 'size') {
      return Array.isArray(entry.values) ? entry.values : SIZES;
    }
    if (entry.type === 'dateFormat') {
      return Array.isArray(entry.values) ? entry.values : DATE_FORMATS;
    }
    if (entry.type === 'choice') {
      return Array.isArray(entry.values) ? entry.values : [];
    }
    if (entry.type === 'font') {
      return Array.isArray(entry.values) ? entry.values : FONT_NAMES;
    }
    if (entry.type === 'weight') {
      return Array.isArray(entry.values) ? entry.values : WEIGHT_NAMES;
    }
    return null;
  }

  // The values a type knows, for checking an entry's own `values` list; null for a free list
  function knownValuesOf(type) {
    if (type === 'size') {
      return SIZES;
    }
    if (type === 'dateFormat') {
      return DATE_FORMATS;
    }
    if (type === 'font') {
      return FONT_NAMES;
    }
    if (type === 'weight') {
      return WEIGHT_NAMES;
    }
    return null;
  }

  function entryProblems(entry, index, seenKeys) {
    var where = 'settings.entries[' + index + ']';
    if (!isPlainObject(entry)) {
      return [where + ' must be an object'];
    }
    var problems = [];
    if (typeof entry.key !== 'string' || !KEY_PATTERN.test(entry.key)) {
      problems.push(where + '.key must be a name like "title.colour"');
    } else if (seenKeys.indexOf(entry.key) !== -1) {
      problems.push(where + '.key "' + entry.key + '" is listed twice');
    } else {
      seenKeys.push(entry.key);
    }
    if (typeof entry.label !== 'string' || entry.label.trim().length === 0 || entry.label.length > 80) {
      problems.push(where + '.label must be a few words');
    }
    if (TYPES.indexOf(entry.type) === -1) {
      problems.push(where + '.type must be one of ' + TYPES.join(', '));
      return problems;
    }
    if (typeof entry.part !== 'string' || !PART_PATTERN.test(entry.part)) {
      problems.push(where + '.part must name the page part it changes');
    }
    if (entry.selector !== undefined) {
      var selectorIsText = typeof entry.selector === 'string' && entry.selector.trim().length > 0 && entry.selector.length <= 300;
      if (!selectorIsText || SELECTOR_FORBIDDEN.test(entry.selector)) {
        problems.push(where + '.selector must be a plain CSS selector');
      }
      if (entry.type === 'dateFormat' || entry.type === 'choice') {
        problems.push(where + ' is read by the page; it has no selector');
      }
    }
    if (entry.type === 'colour') {
      if (entry.selector !== undefined && cssProperties(entry).length === 0) {
        problems.push(where + '.css must name the property (or properties) the colour sets');
      }
    }
    var values = allowedValues(entry);
    if (entry.values !== undefined) {
      var listFits = Array.isArray(entry.values) && entry.values.length > 0;
      if (!listFits || entry.type === 'colour' || entry.type === 'show') {
        problems.push(where + '.values must be a list, for size, dateFormat, choice, font and weight only');
      } else if (knownValuesOf(entry.type) !== null) {
        var known = knownValuesOf(entry.type);
        for (var valueIndex = 0; valueIndex < entry.values.length; valueIndex += 1) {
          if (known.indexOf(entry.values[valueIndex]) === -1) {
            problems.push(where + '.values has "' + entry.values[valueIndex] + '", not a ' + entry.type);
          }
        }
      }
    }
    if (entry.type === 'choice' && !Array.isArray(entry.values)) {
      problems.push(where + ' is a choice and needs values');
    }
    var defaultFits = values === null ? COLOUR_PATTERN.test(String(entry['default'])) : values.indexOf(entry['default']) !== -1;
    if (!defaultFits) {
      problems.push(where + '.default must be one of its values');
    }
    problems = problems.concat(contrastFieldProblems(entry, where));
    if (entry.tools !== undefined) {
      var toolsFit = Array.isArray(entry.tools) && entry.type === 'show';
      if (!toolsFit) {
        problems.push(where + '.tools is a list, for show only');
      }
    }
    return problems;
  }

  // role, darkDefault and follows: colour entries only
  function contrastFieldProblems(entry, where) {
    var problems = [];
    var isColour = entry.type === 'colour';
    if (entry.role !== undefined && (!isColour || ROLES.indexOf(entry.role) === -1)) {
      problems.push(where + '.role is background or text, for a colour only');
    }
    if (entry.darkDefault !== undefined && (!isColour || !COLOUR_PATTERN.test(String(entry.darkDefault)))) {
      problems.push(where + '.darkDefault is a colour like #000000, for a colour only');
    }
    var followsFits = isColour && typeof entry.follows === 'string' && KEY_PATTERN.test(entry.follows) && entry.follows !== entry.key;
    if (entry.follows !== undefined && !followsFits) {
      problems.push(where + '.follows names another colour setting');
    }
    return problems;
  }

  // Why a manifest's "settings" is not a catalogue; empty when it is.
  function catalogueProblems(catalogue) {
    if (!isPlainObject(catalogue)) {
      return ['settings must be an object with entries'];
    }
    if (!Array.isArray(catalogue.entries) || catalogue.entries.length === 0) {
      return ['settings.entries must list at least one setting'];
    }
    if (catalogue.entries.length > MAX_ENTRIES) {
      return ['settings.entries holds at most ' + MAX_ENTRIES];
    }
    var problems = [];
    var seenKeys = [];
    for (var index = 0; index < catalogue.entries.length; index += 1) {
      problems = problems.concat(entryProblems(catalogue.entries[index], index, seenKeys));
    }
    if (catalogue.alsoSet !== undefined && !isPlainObject(catalogue.alsoSet)) {
      problems.push('settings.alsoSet must be an object');
    }
    return problems;
  }

  // The CSS properties a colour entry sets: "color", "--accent" or a list of them; empty when
  // any of them is not a property name
  function cssProperties(entry) {
    var names = Array.isArray(entry.css) ? entry.css : [entry.css];
    if (names.length === 0 || names.length > 6) {
      return [];
    }
    for (var index = 0; index < names.length; index += 1) {
      if (typeof names[index] !== 'string' || !CSS_PATTERN.test(names[index])) {
        return [];
      }
    }
    return names;
  }

  /* ---------- Values ---------- */

  // The value an entry takes from what was said or stored, or { problem }. "On", "hide", "blue"
  // as "#0000FF" are a person's words; the backend's model gives the exact value.
  function checkValue(entry, said) {
    if (entry === null || entry === undefined) {
      return { problem: 'no such setting' };
    }
    if (entry.type === 'colour') {
      var colour = typeof said === 'string' ? said.trim() : '';
      if (!COLOUR_PATTERN.test(colour)) {
        return { problem: entry.label + ' takes a colour like #2F6FEB' };
      }
      return { value: colour.toUpperCase() };
    }
    if (entry.type === 'show') {
      if (typeof said === 'boolean') {
        return { value: said };
      }
      var word = String(said === null || said === undefined ? '' : said).trim().toLowerCase();
      if (ON_WORDS.indexOf(word) !== -1) {
        return { value: true };
      }
      if (OFF_WORDS.indexOf(word) !== -1) {
        return { value: false };
      }
      return { problem: entry.label + ' is on or off' };
    }
    var values = allowedValues(entry);
    for (var index = 0; index < values.length; index += 1) {
      if (values[index] === said) {
        return { value: said };
      }
    }
    // Choices may be booleans written as words ("on" / "off")
    var text = String(said === null || said === undefined ? '' : said).trim().toLowerCase();
    for (var choiceIndex = 0; choiceIndex < values.length; choiceIndex += 1) {
      var choice = values[choiceIndex];
      var matchesText = typeof choice === 'string' && choice.toLowerCase() === text;
      var matchesOn = choice === true && ON_WORDS.indexOf(text) !== -1;
      var matchesOff = choice === false && OFF_WORDS.indexOf(text) !== -1;
      if (matchesText || matchesOn || matchesOff) {
        return { value: choice };
      }
    }
    return { problem: entry.label + ' takes ' + values.join(', ') };
  }

  // Every setting's value: the stored one when it fits, else the default
  function valuesFrom(catalogue, record) {
    var values = {};
    var stored = isPlainObject(record) ? record : {};
    var entries = entriesOf(catalogue);
    for (var index = 0; index < entries.length; index += 1) {
      var entry = entries[index];
      var picked = Object.prototype.hasOwnProperty.call(stored, entry.key) ? checkValue(entry, stored[entry.key]) : { problem: 'unset' };
      values[entry.key] = picked.problem ? entry['default'] : picked.value;
    }
    return values;
  }

  // The settings:self value with these changes (and alsoSet) over what is stored; nothing else in
  // the record is touched. A change to null removes the key (Undo of a setting never set).
  function recordWith(catalogue, record, changes) {
    var next = isPlainObject(record) ? copyJson(record) : {};
    var changedKeys = Object.keys(changes);
    for (var index = 0; index < changedKeys.length; index += 1) {
      var key = changedKeys[index];
      if (changes[key] === null) {
        delete next[key];
      } else {
        next[key] = changes[key];
      }
    }
    var alsoSet = isPlainObject(catalogue) && isPlainObject(catalogue.alsoSet) ? catalogue.alsoSet : {};
    var alsoKeys = Object.keys(alsoSet);
    for (var alsoIndex = 0; alsoIndex < alsoKeys.length; alsoIndex += 1) {
      next[alsoKeys[alsoIndex]] = alsoSet[alsoKeys[alsoIndex]];
    }
    return next;
  }

  // The JSON Schema of an entry's field in settings:self (manifest "types", "settings:")
  function propertySchemaFor(entry) {
    if (entry.type === 'colour') {
      return { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$' };
    }
    if (entry.type === 'show') {
      return { type: 'boolean' };
    }
    var values = allowedValues(entry);
    var jsonTypes = [];
    for (var index = 0; index < values.length; index += 1) {
      var jsonType = typeof values[index];
      if (jsonTypes.indexOf(jsonType) === -1) {
        jsonTypes.push(jsonType);
      }
    }
    return { type: jsonTypes.length === 1 ? jsonTypes[0] : jsonTypes, enum: values.slice() };
  }

  /* ---------- Drawing ---------- */

  function cssRuleFor(entry, value) {
    if (entry.type === 'colour') {
      var declarations = [];
      var properties = cssProperties(entry);
      for (var index = 0; index < properties.length; index += 1) {
        declarations.push(properties[index] + ': ' + value + ' !important;');
      }
      return entry.selector + ' { ' + declarations.join(' ') + ' }';
    }
    if (entry.type === 'size') {
      if (value === 'm') {
        return '';
      }
      return entry.selector + ' { zoom: ' + SIZE_ZOOM[value] + ' !important; }';
    }
    if (entry.type === 'show') {
      return value === false ? entry.selector + ' { display: none !important; }' : '';
    }
    if (entry.type === 'font') {
      return fontRuleFor(entry.selector, value);
    }
    if (entry.type === 'weight') {
      var weight = FONT_WEIGHTS[value];
      return weight ? entry.selector + ' { font-weight: ' + weight + ' !important; }' : '';
    }
    return '';
  }

  // The part and everything in it (form fields do not inherit a font) in the picked family; the
  // Midas hand brings its @font-face with it. system is the page as built.
  function fontRuleFor(selector, value) {
    if (value === 'system' || !Object.prototype.hasOwnProperty.call(FONT_STACKS, value)) {
      return '';
    }
    var parts = String(selector).split(',');
    var targets = [];
    for (var index = 0; index < parts.length; index += 1) {
      var part = parts[index].trim();
      targets.push(part, part + ' *');
    }
    var rule = targets.join(', ') + ' { font-family: ' + FONT_STACKS[value] + ' !important; }';
    return value === 'handwriting' ? MIDAS_HAND_FACE + '\n' + rule : rule;
  }

  // The style sheet for the stored settings. A setting left at its default draws nothing, so the
  // page is exactly as built until the person changes something.
  function cssFor(catalogue, record) {
    var stored = isPlainObject(record) ? record : {};
    var rules = [];
    var entries = entriesOf(catalogue);
    for (var index = 0; index < entries.length; index += 1) {
      var entry = entries[index];
      if (typeof entry.selector !== 'string' || !Object.prototype.hasOwnProperty.call(stored, entry.key)) {
        continue;
      }
      var picked = checkValue(entry, stored[entry.key]);
      if (picked.problem) {
        continue;
      }
      var rule = cssRuleFor(entry, picked.value);
      if (rule !== '') {
        rules.push(rule);
      }
    }
    return rules.join('\n');
  }

  function pad(number) {
    return number < 10 ? '0' + number : String(number);
  }

  // A date in one of DATE_FORMATS (English month and weekday names, as the pages write them);
  // null for auto, when the page writes the date its own way
  function formatDateAs(format, date) {
    if (format === 'auto') {
      return null;
    }
    var day = date.getDate();
    var month = MONTHS[date.getMonth()];
    var year = date.getFullYear();
    var weekday = WEEKDAYS[date.getDay()];
    if (format === 'month-day') {
      return month + ' ' + day;
    }
    if (format === 'day-month-year') {
      return day + ' ' + month + ' ' + year;
    }
    if (format === 'month-day-year') {
      return month + ' ' + day + ', ' + year;
    }
    if (format === 'weekday-day-month') {
      return weekday + ' ' + day + ' ' + month;
    }
    if (format === 'weekday-month-day') {
      return weekday + ', ' + month + ' ' + day;
    }
    if (format === 'numeric-day-first') {
      return pad(day) + '/' + pad(date.getMonth() + 1) + '/' + year;
    }
    if (format === 'numeric-month-first') {
      return pad(date.getMonth() + 1) + '/' + pad(day) + '/' + year;
    }
    return day + ' ' + month;
  }

  function formatDate(catalogue, record, key, date) {
    var entry = entryFor(catalogue, key);
    var values = valuesFrom(catalogue, record);
    var format = entry === null ? 'auto' : values[key];
    return formatDateAs(format, date);
  }

  /* ---------- The page: draw now, and again whenever settings:self changes ---------- */

  function styleElement() {
    var element = document.getElementById(STYLE_ID);
    if (element === null) {
      element = document.createElement('style');
      element.id = STYLE_ID;
    }
    // Last in the head, so a person's setting wins over the page's own rules
    document.head.appendChild(element);
    return element;
  }

  // options: { catalogue, read() -> Promise<record|null>, onChange(values, record), intervalMs }.
  // Reads settings:self at once, then every second while the page is shown and whenever it is
  // shown again; draws and calls onChange only when the record changed.
  function watch(options) {
    var lastText = null;
    var lastRecord = null;
    var checking = false;
    var intervalMs = options.intervalMs || WATCH_INTERVAL_MS;

    // The page control a set_setting tool names (manifest _meta "midas/page-actions")
    function drawSettings(record) {
      styleElement().textContent = cssFor(options.catalogue, record);
    }

    async function check() {
      if (checking) {
        return;
      }
      checking = true;
      try {
        var record = await options.read();
        var text = JSON.stringify(record === undefined ? null : record);
        if (text !== lastText) {
          var isFirst = lastText === null;
          lastText = text;
          lastRecord = record === undefined ? null : record;
          drawSettings(lastRecord);
          if (!isFirst && typeof options.onChange === 'function') {
            options.onChange(valuesFrom(options.catalogue, lastRecord), lastRecord);
          }
        }
      } catch (error) {
        // The page keeps its last settings when the shell is busy; the next check tries again
      } finally {
        checking = false;
      }
    }

    function checkWhenShown() {
      if (!document.hidden) {
        check();
      }
    }

    document.addEventListener('visibilitychange', checkWhenShown);
    var timer = setInterval(checkWhenShown, intervalMs);
    var ready = check();

    return {
      ready: ready,
      check: check,
      record: function currentRecord() {
        return lastRecord;
      },
      values: function currentValues() {
        return valuesFrom(options.catalogue, lastRecord);
      },
      stop: function stopWatching() {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', checkWhenShown);
      }
    };
  }

  /* ---------- tools.js: set_setting, and "turned off" for hidden features ---------- */

  function settingsRecordIn(records) {
    var list = Array.isArray(records) ? records : [];
    for (var index = 0; index < list.length; index += 1) {
      if (list[index] && list[index].key === RECORD_KEY) {
        return list[index].value;
      }
    }
    return null;
  }

  // The show setting that has turned this tool off, or null
  function offSettingFor(catalogue, record, toolName) {
    var values = valuesFrom(catalogue, record);
    var entries = entriesOf(catalogue);
    for (var index = 0; index < entries.length; index += 1) {
      var entry = entries[index];
      var namesTool = entry.type === 'show' && Array.isArray(entry.tools) && entry.tools.indexOf(toolName) !== -1;
      if (namesTool && values[entry.key] === false) {
        return entry;
      }
    }
    return null;
  }

  // set_setting through the catalogue: { key, value } (or { field, value }, To-Do's words)
  function setSettingFrom(catalogue, input, records) {
    var fields = isPlainObject(input) ? input : {};
    var key = typeof fields.key === 'string' ? fields.key : fields.field;
    var entry = typeof key === 'string' ? entryFor(catalogue, key) : null;
    if (entry === null) {
      return { refused: 'nothing-to-change', result: { text: 'Say what to change' } };
    }
    var picked = checkValue(entry, fields.value);
    if (picked.problem) {
      return { refused: 'value-not-offered', result: { text: picked.problem } };
    }
    var record = settingsRecordIn(records);
    var current = valuesFrom(catalogue, record);
    var isStored = isPlainObject(record) && Object.prototype.hasOwnProperty.call(record, key);
    if (isStored && current[key] === picked.value) {
      return { refused: 'nothing-to-change', result: { text: 'Already set' } };
    }
    var changes = {};
    changes[key] = picked.value;
    var value = recordWith(catalogue, record, changes);
    return { ops: [{ op: 'set', key: RECORD_KEY, value: value }], result: { text: 'Changed', key: key, value: picked.value } };
  }

  function turnedOffHandler(verb, handler, sidekickId, catalogue) {
    var toolName = sidekickId + '.' + verb;
    return function handleUnlessTurnedOff(input, records, now) {
      var entry = offSettingFor(catalogue, settingsRecordIn(records), toolName);
      if (entry !== null) {
        return { refused: 'turned-off', result: { text: entry.label + ' is turned off' } };
      }
      return handler(input, records, now);
    };
  }

  // options: { sidekickId, catalogue, ownKeys }. Gives the tools a set_setting when they have
  // none; with their own (To-Do's Make It Yours), keys in ownKeys and presets stay theirs and the
  // rest of the catalogue goes through the engine. Every other tool a hidden feature names answers
  // "turned off".
  function attachTools(tools, options) {
    var catalogue = options.catalogue;
    var ownKeys = Array.isArray(options.ownKeys) ? options.ownKeys : [];
    var handlers = isPlainObject(tools) && isPlainObject(tools.handlers) ? tools.handlers : {};
    var ownSetSetting = typeof handlers.set_setting === 'function' ? handlers.set_setting : null;
    var wrapped = {};
    var verbs = Object.keys(handlers);
    for (var index = 0; index < verbs.length; index += 1) {
      var verb = verbs[index];
      wrapped[verb] = verb === 'set_setting' ? handlers[verb] : turnedOffHandler(verb, handlers[verb], options.sidekickId, catalogue);
    }

    function setSetting(input, records, now) {
      var fields = isPlainObject(input) ? input : {};
      var key = typeof fields.key === 'string' ? fields.key : fields.field;
      var isOwn = Boolean(fields.preset) || ownKeys.indexOf(key) !== -1;
      if (ownSetSetting !== null && isOwn) {
        return ownSetSetting(input, records, now);
      }
      return setSettingFrom(catalogue, input, records);
    }

    wrapped.set_setting = setSetting;
    var attached = {};
    var toolFields = isPlainObject(tools) ? Object.keys(tools) : [];
    for (var fieldIndex = 0; fieldIndex < toolFields.length; fieldIndex += 1) {
      attached[toolFields[fieldIndex]] = tools[toolFields[fieldIndex]];
    }
    attached.handlers = wrapped;
    return attached;
  }

  return {
    RECORD_KEY: RECORD_KEY,
    TYPES: TYPES,
    SIZES: SIZES,
    FONT_NAMES: FONT_NAMES,
    FONT_STACKS: FONT_STACKS,
    WEIGHT_NAMES: WEIGHT_NAMES,
    FONT_WEIGHTS: FONT_WEIGHTS,
    SIZE_ZOOM: SIZE_ZOOM,
    DATE_FORMATS: DATE_FORMATS,
    FONT_NAMES: FONT_NAMES,
    FONT_STACKS: FONT_STACKS,
    MIDAS_HAND_URL: MIDAS_HAND_URL,
    catalogueProblems: catalogueProblems,
    entryFor: entryFor,
    allowedValues: allowedValues,
    checkValue: checkValue,
    valuesFrom: valuesFrom,
    recordWith: recordWith,
    propertySchemaFor: propertySchemaFor,
    cssFor: cssFor,
    formatDate: formatDate,
    formatDateAs: formatDateAs,
    watch: watch,
    setSettingFrom: setSettingFrom,
    offSettingFor: offSettingFor,
    attachTools: attachTools
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSettings;
}
var SETTINGS_CATALOGUE = {"entries":[{"key":"page.colour","label":"Background colour","type":"colour","part":"page","selector":":root","css":"--bg","default":"#F2F2F5","darkDefault":"#000000","role":"background"},{"key":"allText.colour","label":"All text colour","type":"colour","part":"all-text","selector":"body","css":["--ink","--ink2"],"default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text"},{"key":"page.size","label":"Size of everything on the page","type":"size","part":"page","selector":"#main","default":"m"},{"key":"font.family","label":"Font","type":"font","part":"font","selector":"body","default":"system"},{"key":"text.weight","label":"Text weight (bold)","type":"weight","part":"text-weight","selector":"body, body *","default":"auto"},{"key":"accent.colour","label":"Main colour (buttons, today)","type":"colour","part":"accent","selector":":root","css":"--accent","default":"#4F5BD5","darkDefault":"#8C98F5","role":"background"},{"key":"accentText.colour","label":"Main button text colour","type":"colour","part":"accent","selector":":root","css":"--accent-ink","default":"#FFFFFF","darkDefault":"#000000","role":"text","contrast":"text","on":["accent.colour"]},{"key":"title.colour","label":"Big title colour","type":"colour","part":"title","selector":".title","css":"color","default":"#1C1C1E","role":"text","darkDefault":"#F5F5F7","follows":"allText.colour"},{"key":"title.size","label":"Big title size","type":"size","part":"title","selector":".title","default":"m"},{"key":"title.weight","label":"Big title weight (bold)","type":"weight","part":"title","selector":".title","default":"auto"},{"key":"title.show","label":"Big title","type":"show","part":"title","selector":".title","default":true},{"key":"sheet.colour","label":"Timeline background colour","type":"colour","part":"sheet-body","selector":":root","css":"--sheet","default":"#FFFFFF","darkDefault":"#1C1C1E","role":"background"},{"key":"bubble.colour","label":"Bubble colour (tasks still to come)","type":"colour","part":"bubble","selector":":root","css":"--bubble","default":"#E9E9EE","darkDefault":"#2C2C2E","role":"background"},{"key":"bubble.size","label":"Bubble size","type":"size","part":"bubble","selector":".bubble","default":"m"},{"key":"line.colour","label":"Line between tasks colour","type":"colour","part":"line","selector":":root","css":"--line","default":"#D6D6DC","darkDefault":"#3A3A3C","role":"background"},{"key":"rowTitle.colour","label":"Task title colour","type":"colour","part":"row-title","selector":".row .t","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour","on":["sheet.colour"]},{"key":"rowTitle.size","label":"Task title size","type":"size","part":"row-title","selector":".row .t","default":"m"},{"key":"rowNote.colour","label":"Time under each task colour","type":"colour","part":"row-note","selector":".row .n","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text","on":["sheet.colour"]},{"key":"rowNote.size","label":"Time under each task size","type":"size","part":"row-note","selector":".row .n","default":"m"},{"key":"rowNote.show","label":"Time under each task","type":"show","part":"row-note","selector":".row .n","default":true},{"key":"completeButton.colour","label":"Done circle colour","type":"colour","part":"complete-button","selector":".row .act[data-action=\"complete\"]","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text","on":["sheet.colour"]},{"key":"completeButton.size","label":"Done circle size","type":"size","part":"complete-button","selector":".row .act[data-action=\"complete\"]","default":"m"},{"key":"completeButton.show","label":"Done circle","type":"show","part":"complete-button","selector":".row .act[data-action=\"complete\"]","default":true,"tools":["planner.complete"]},{"key":"uncompleteButton.colour","label":"Ticked circle colour","type":"colour","part":"uncomplete-button","selector":".row .act[data-action=\"uncomplete\"]","css":"color","default":"#FFFFFF","darkDefault":"#FFFFFF","role":"text","on":[]},{"key":"uncompleteButton.size","label":"Ticked circle size","type":"size","part":"uncomplete-button","selector":".row .act[data-action=\"uncomplete\"]","default":"m"},{"key":"uncompleteButton.show","label":"Ticked circle","type":"show","part":"uncomplete-button","selector":".row .act[data-action=\"uncomplete\"]","default":true,"tools":["planner.uncomplete"]},{"key":"resizeButton.colour","label":"+15m button colour","type":"colour","part":"resize-button","selector":".row .act[data-action=\"resize\"]","css":"color","default":"#4F5BD5","darkDefault":"#8C98F5","role":"text","on":[]},{"key":"resizeButton.size","label":"+15m button size","type":"size","part":"resize-button","selector":".row .act[data-action=\"resize\"]","default":"m"},{"key":"resizeButton.show","label":"+15m button","type":"show","part":"resize-button","selector":".row .act[data-action=\"resize\"]","default":true,"tools":["planner.resize"]},{"key":"moveButton.colour","label":"Today and Plan buttons colour","type":"colour","part":"move-button","selector":".row .act[data-action=\"move\"]","css":"color","default":"#4F5BD5","darkDefault":"#8C98F5","role":"text","on":[]},{"key":"moveButton.size","label":"Today and Plan buttons size","type":"size","part":"move-button","selector":".row .act[data-action=\"move\"]","default":"m"},{"key":"moveButton.show","label":"Today and Plan buttons","type":"show","part":"move-button","selector":".row .act[data-action=\"move\"]","default":true,"tools":["planner.move"]},{"key":"removeButton.colour","label":"Remove button colour","type":"colour","part":"remove-button","selector":".sheet-acts .act[data-action=\"remove\"]","css":"color","default":"#C7372B","darkDefault":"#FF6B5E","role":"text","on":[]},{"key":"removeButton.size","label":"Remove button size","type":"size","part":"remove-button","selector":".sheet-acts .act[data-action=\"remove\"]","default":"m"},{"key":"removeButton.show","label":"Remove button","type":"show","part":"remove-button","selector":".sheet-acts .act[data-action=\"remove\"]","default":true,"tools":["planner.remove"]},{"key":"gap.colour","label":"Free time line colour","type":"colour","part":"gap","selector":".gap","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text","on":["sheet.colour"]},{"key":"gap.size","label":"Free time line size","type":"size","part":"gap","selector":".gap","default":"m"},{"key":"gap.show","label":"Free time lines","type":"show","part":"gap","selector":".tl-gap","default":true},{"key":"nowLine.colour","label":"Now line colour","type":"colour","part":"tl-now","selector":":root","css":"--now","default":"#4F5BD5","darkDefault":"#8C98F5","role":"background"},{"key":"nowLine.size","label":"Now line size","type":"size","part":"tl-now","selector":".tl-now","default":"m"},{"key":"nowLine.show","label":"Now line","type":"show","part":"tl-now","selector":".tl-now","default":true},{"key":"weekStrip.colour","label":"Week strip colour","type":"colour","part":"week-strip","selector":".week-strip","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"weekStrip.size","label":"Week strip size","type":"size","part":"week-strip","selector":".week-strip","default":"m"},{"key":"weekStrip.show","label":"Week strip","type":"show","part":"week-strip","selector":".week-strip","default":true},{"key":"capacity.colour","label":"Planned and free time colour","type":"colour","part":"capacity","selector":".capacity","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text"},{"key":"capacity.size","label":"Planned and free time size","type":"size","part":"capacity","selector":".capacity","default":"m"},{"key":"capacity.show","label":"Planned and free time","type":"show","part":"capacity","selector":".capacity","default":true},{"key":"groupLabel.colour","label":"All Day and Overdue labels colour","type":"colour","part":"group-label","selector":".group-label","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text","on":["sheet.colour"]},{"key":"groupLabel.size","label":"All Day and Overdue labels size","type":"size","part":"group-label","selector":".group-label","default":"m"},{"key":"replan.colour","label":"Replan button colour","type":"colour","part":"replan","selector":".replan","css":"background","default":"#4F5BD5","darkDefault":"#8C98F5","role":"background"},{"key":"replan.size","label":"Replan button size","type":"size","part":"replan","selector":".replan","default":"m"},{"key":"replan.show","label":"Replan button","type":"show","part":"replan","selector":".replan","default":true,"tools":["planner.replan"]},{"key":"tabs.colour","label":"Tab bar colour","type":"colour","part":"tabs","selector":":root","css":"--tabbar","default":"#FFFFFF","darkDefault":"#2C2C2E","role":"background"},{"key":"tabs.size","label":"Tab bar size","type":"size","part":"tabs","selector":".tabs","default":"m"},{"key":"addButton.size","label":"Add button size","type":"size","part":"plus","selector":".plus","default":"m"},{"key":"addButton.show","label":"Add button","type":"show","part":"plus","selector":".plus","default":true,"tools":["planner.add"]},{"key":"anchors.show","label":"Wake Up and Bedtime","type":"show","part":"anchor","selector":".tl-anchor","default":true},{"key":"undoBar.colour","label":"Undo bar colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"background","on":[]},{"key":"undoBar.textColour","label":"Undo bar text colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast-ink","default":"#FFFFFF","darkDefault":"#000000","role":"text","contrast":"text","on":["undoBar.colour"]},{"key":"day.wake","label":"Wake-up time","type":"choice","part":"day","values":["05:00","05:30","06:00","06:30","07:00","07:30","08:00","08:30","09:00","09:30","10:00"],"default":"07:00"},{"key":"day.sleep","label":"Bedtime","type":"choice","part":"day","values":["21:00","21:30","22:00","22:30","23:00","23:30","00:00","00:30","01:00"],"default":"23:00"},{"key":"tasks.length","label":"Length of a new task in minutes","type":"choice","part":"day","values":["15","30","45","60"],"default":"15"},{"key":"alerts.before","label":"Alert before a task starts (minutes)","type":"choice","part":"day","values":["none","5","10","15","30"],"default":"none"},{"key":"week.start","label":"First day of the week","type":"choice","part":"day","values":["monday","sunday"],"default":"monday"}]};
/* copied from index.html: end */

var MidasSidekickTools = (function createSidekickTools() {
  'use strict';

  /* copied from index.html: begin */
// SidekickLogic: everything the page and the voice tools (tools.js) share. tools.js holds a copy of
// this block, character for character (the deploy gate checks it): after a change here run
//   node <repo>/backend/scripts/new-sidekick.mjs --sync --out <folder>
// Each plan (one per action, named by the tool's verb) is (records, input, now) and returns
// { ops, text } (ops: [{ op: 'set', key, value }] or [{ op: 'delete', key }]) or { refused, text }.
// It never writes; the page and the shell apply the ops. records: [{ key, value }]; now: ISO time.
var SidekickLogic = (function createSidekickLogic() {
  'use strict';

  /* ---------- Records (each prefix is declared in manifest.json "types") ---------- */
  const SIDEKICK_ID = 'planner';
  // A task is a reminder: record (docs/primitives/daily-planner/records.md section 2): the shell's
  // notification engine books its start notification and early alerts from it, and the widget's
  // "today" source lists it. No `at`: the task is in the Inbox.
  const ITEM_PREFIX = 'reminder:';
  const ITEM_TYPE = SIDEKICK_ID + '.item';
  // Delete means hide: a removed task is kept in a hidden: record (founder, 2026-11-28)
  const HIDDEN_PREFIX = 'hidden:';
  // What the widget's fallback lists, written by the page and the tools after every change
  const GLANCE_KEY = 'glance:self';
  const WIDGET_KEY = 'widget:main';
  // Bump when widgetRecord() changes, so the page writes it again
  const WIDGET_VERSION = 1;
  const DAY_MS = 86400000;
  const MINUTE_MS = 60000;
  const DAY_MINUTES = 1440;
  // Every setting lives in settings:self (manifest.json "settings"). The look ones are drawn by the
  // settings engine; a key this block reads (setting(records, '<key>')) is a behaviour setting.
  const SETTINGS_KEY = 'settings:self';

  const TITLE_MAX = 200;
  const ICON_MAX = 16;
  const SNAP_MINUTES = 5;
  // Free time shorter than this is not called out between two tasks
  const GAP_MIN_MINUTES = 15;
  // The "+15m" on the task running now (extend, DP-FOC-02)
  const EXTEND_MINUTES = 15;
  const SHIFT_MAX_MINUTES = 720;
  // An all-day task keeps its day as that day at 08:00, the time its notification comes (records.md 3.2)
  const ALL_DAY_ALERT_MINUTES = 480;
  const DURATION_CHOICES = [1, 15, 30, 45, 60, 90];
  const SHIFT_CHOICES = [15, 30, 60];
  // Bubble height grows with the task's length, not in proportion (records.md recipe 6.3: 57 pt at
  // 15 min, about 130 at 60 min, capped)
  const BUBBLE_MIN = 56;
  const BUBBLE_MAX = 200;
  const BUBBLE_PER_MINUTE = 1.6;
  const DOTS_PER_DAY = 4;

  // Task colours, in the order the add sheet offers them; `words` are what a person may say
  const PALETTE = [
    { name: 'coral', hex: '#F2766B', words: ['coral', 'red', 'salmon'] },
    { name: 'orange', hex: '#F5A04A', words: ['orange'] },
    { name: 'yellow', hex: '#E5B530', words: ['yellow', 'gold'] },
    { name: 'green', hex: '#5DB37E', words: ['green'] },
    { name: 'teal', hex: '#3FA7A3', words: ['teal', 'turquoise', 'cyan'] },
    { name: 'blue', hex: '#4F8EDB', words: ['blue'] },
    { name: 'indigo', hex: '#7B6FE0', words: ['indigo', 'purple', 'violet'] },
    { name: 'pink', hex: '#D96BA8', words: ['pink', 'magenta'] }
  ];
  const ICONS = ['⭐', '⏰', '☕', '🍳', '💻', '📞', '📧', '📚', '🏃', '💪', '🧘', '🛒', '🧹', '🚗', '🎉', '💊', '🌙'];
  const DEFAULT_ICON = '⭐';
  // A new task's icon and colour from words in its title, until the person picks their own
  const ICON_WORDS = [
    { words: ['wake', 'rise', 'alarm'], icon: '⏰', colour: 'coral' },
    { words: ['coffee', 'tea'], icon: '☕', colour: 'orange' },
    { words: ['breakfast', 'lunch', 'dinner', 'eat', 'meal', 'cook', 'brunch'], icon: '🍳', colour: 'orange' },
    { words: ['work', 'code', 'meeting', 'review', 'focus', 'project', 'standup', 'report'], icon: '💻', colour: 'blue' },
    { words: ['call', 'phone', 'ring'], icon: '📞', colour: 'teal' },
    { words: ['email', 'mail', 'reply', 'message'], icon: '📧', colour: 'teal' },
    { words: ['read', 'study', 'book', 'learn', 'homework', 'class', 'lecture', 'exam'], icon: '📚', colour: 'indigo' },
    { words: ['run', 'jog', 'walk', 'hike'], icon: '🏃', colour: 'green' },
    { words: ['gym', 'workout', 'lift', 'exercise', 'training', 'swim'], icon: '💪', colour: 'green' },
    { words: ['yoga', 'meditate', 'stretch', 'breathe'], icon: '🧘', colour: 'teal' },
    { words: ['shop', 'groceries', 'grocery', 'buy', 'market'], icon: '🛒', colour: 'yellow' },
    { words: ['clean', 'laundry', 'tidy', 'dishes', 'vacuum'], icon: '🧹', colour: 'yellow' },
    { words: ['drive', 'commute', 'car', 'pick', 'drop'], icon: '🚗', colour: 'blue' },
    { words: ['party', 'fun', 'game', 'movie', 'friends', 'date', 'birthday'], icon: '🎉', colour: 'pink' },
    { words: ['meds', 'pill', 'pills', 'medicine', 'vitamin', 'vitamins'], icon: '💊', colour: 'pink' },
    { words: ['sleep', 'bed', 'nap', 'wind'], icon: '🌙', colour: 'indigo' }
  ];
  const WEEKDAY_WORDS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const REPLAN_TARGETS = ['today', 'tomorrow', 'inbox'];

  /* ---------- The add form ---------- */
  // The add sheet's text field (the rest are pickers); typed text is never lost
  const FORM = [
    { name: 'title', label: 'Title', type: 'text', placeholder: 'Title', required: true }
  ];
  const ADD_LABEL = 'Add';
  const EMPTY_TEXT = 'No Tasks';
  const INBOX_EMPTY_TEXT = 'No Inbox Tasks';
  // "How Daily Planner Works": a few short lines (docs/WRITING.md)
  const HOW = [
    'Tap + to add a task. Pick Inbox to plan it later.',
    'Tap the circle when a task is done. Tap a task to change it.',
    'Hold a task and drag it to a new time.',
    'Replan moves unfinished tasks to today.'
  ];

  /* ---------- Small helpers ---------- */

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function makeId(now) {
    const timePart = Date.parse(now).toString(36);
    const randomPart = Math.floor(Math.random() * 1e6).toString(36);
    return timePart + randomPart;
  }

  function cleanText(value, maxLength) {
    const text = String(value === null || value === undefined ? '' : value);
    const trimmed = text.trim();
    return trimmed.slice(0, maxLength);
  }

  function withPrefix(records, prefix) {
    const found = [];
    for (const record of records || []) {
      if (record && typeof record.key === 'string' && record.key.indexOf(prefix) === 0) {
        found.push(record);
      }
    }
    return found;
  }

  function setOp(key, value) {
    return { op: 'set', key: key, value: value };
  }

  /* ---------- Behaviour settings ---------- */

  // A setting's value as the person set it, else its default (the engine checks it is allowed).
  // MidasSettings and SETTINGS_CATALOGUE are the settings engine's, pasted above this block in the
  // page and in tools.js.
  function setting(records, key) {
    const values = MidasSettings.valuesFrom(SETTINGS_CATALOGUE, recordValue(records, SETTINGS_KEY));
    return values[key];
  }

  // day.wake: the Wake Up bubble, and where a day's first free time starts
  function wakeMinutes(records) {
    return minutesOfText(setting(records, 'day.wake'));
  }

  // day.sleep: the Bedtime bubble; a time after midnight still ends the same planner day
  function sleepMinutes(records) {
    const minutes = minutesOfText(setting(records, 'day.sleep'));
    const wake = wakeMinutes(records);
    return minutes <= wake ? minutes + DAY_MINUTES : minutes;
  }

  // tasks.length: how long a new task is when no length is said
  function defaultLength(records) {
    return Number(setting(records, 'tasks.length'));
  }

  // alerts.before: the early alert a new timed task gets (the start notification always comes)
  function alertsFor(records) {
    const before = setting(records, 'alerts.before');
    if (before === 'none') {
      return null;
    }
    const minutes = Number(before);
    return [{ id: 's' + minutes, kind: 'before', minutes: minutes }];
  }

  // week.start: the first day of the week strip, the week view and the month
  function weekStartDay(records) {
    return setting(records, 'week.start') === 'sunday' ? 0 : 1;
  }

  /* ---------- Days and times ---------- */

  function deviceZone() {
    const options = Intl.DateTimeFormat().resolvedOptions();
    return options.timeZone || 'UTC';
  }

  const wallFormatters = {};

  function wallFormatter(zone) {
    if (!wallFormatters[zone]) {
      const options = { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' };
      wallFormatters[zone] = new Intl.DateTimeFormat('en-US', options);
    }
    return wallFormatters[zone];
  }

  // The wall clock in a zone at an instant: { date: 'YYYY-MM-DD', minutes since midnight }
  function wallClock(ms, zone) {
    const fields = {};
    for (const part of wallFormatter(zone).formatToParts(new Date(ms))) {
      fields[part.type] = part.value;
    }
    const hour = Number(fields.hour) % 24;
    return { date: fields.year + '-' + fields.month + '-' + fields.day, minutes: hour * 60 + Number(fields.minute) };
  }

  // How far the zone's wall clock is ahead of UTC at an instant
  function zoneOffsetMs(ms, zone) {
    const wall = wallClock(ms, zone);
    const wallAsUtc = Date.parse(wall.date + 'T00:00:00Z') + wall.minutes * MINUTE_MS;
    const wholeMinute = ms - (((ms % MINUTE_MS) + MINUTE_MS) % MINUTE_MS);
    return wallAsUtc - wholeMinute;
  }

  // The instant a wall-clock time on a day has in a zone. Minutes past 1440 run into the next day;
  // a time skipped by a daylight saving jump moves forward, as the shell's engine does.
  function instantFor(date, minutes, zone) {
    const guess = Date.parse(date + 'T00:00:00Z') + minutes * MINUTE_MS;
    const firstOffset = zoneOffsetMs(guess, zone);
    let instant = guess - firstOffset;
    const secondOffset = zoneOffsetMs(instant, zone);
    if (secondOffset !== firstOffset) {
      instant = guess - secondOffset;
    }
    return new Date(instant).toISOString();
  }

  function addDays(date, count) {
    const moved = new Date(Date.parse(date + 'T00:00:00Z') + count * DAY_MS);
    return moved.toISOString().slice(0, 10);
  }

  function weekdayOf(date) {
    return new Date(Date.parse(date + 'T00:00:00Z')).getUTCDay();
  }

  function minutesOfText(text) {
    const parts = String(text).split(':');
    return Number(parts[0]) * 60 + Number(parts[1]);
  }

  function twoDigits(number) {
    return (number < 10 ? '0' : '') + number;
  }

  // 'HH:MM' for minutes since midnight (a time input's value)
  function clockText(minutes) {
    const inDay = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
    return twoDigits(Math.floor(inDay / 60)) + ':' + twoDigits(inDay % 60);
  }

  function snapUp(minutes) {
    return Math.ceil(minutes / SNAP_MINUTES) * SNAP_MINUTES;
  }

  function snapNearest(minutes) {
    return Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES;
  }

  let timeFormat = null;

  function timeFormatter() {
    if (timeFormat === null) {
      timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
    }
    return timeFormat;
  }

  // "9:30 AM" (or "09:30" where the phone uses 24 hours)
  function timeText(minutes) {
    const inDay = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
    return timeFormatter().format(new Date(Date.UTC(2000, 0, 1, Math.floor(inDay / 60), inDay % 60)));
  }

  // "9:30" without AM or PM, for the time column
  function shortTimeText(minutes) {
    const inDay = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
    const instant = new Date(Date.UTC(2000, 0, 1, Math.floor(inDay / 60), inDay % 60));
    let text = '';
    for (const part of timeFormatter().formatToParts(instant)) {
      if (part.type !== 'dayPeriod') {
        text += part.value;
      }
    }
    return text.trim();
  }

  // "1h 30m", "45m", "2h"
  function durationText(minutes) {
    const whole = Math.max(0, Math.round(minutes));
    const hours = Math.floor(whole / 60);
    const rest = whole % 60;
    if (hours === 0) {
      return rest + 'm';
    }
    return rest === 0 ? hours + 'h' : hours + 'h ' + rest + 'm';
  }

  // "Fri, Dec 5"
  function dayText(date) {
    const options = { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' };
    return new Intl.DateTimeFormat(undefined, options).format(new Date(Date.parse(date + 'T00:00:00Z')));
  }

  function weekdayText(date) {
    const options = { weekday: 'short', timeZone: 'UTC' };
    return new Intl.DateTimeFormat(undefined, options).format(new Date(Date.parse(date + 'T00:00:00Z')));
  }

  // "9:00–10:30 AM (1h 30m)"; a point in time is its time alone
  function rangeText(start, duration) {
    if (duration <= 0) {
      return timeText(start);
    }
    return shortTimeText(start) + '–' + timeText(start + duration) + ' (' + durationText(duration) + ')';
  }

  // Today and the time now, on the phone's clock
  function clockOf(now) {
    const zone = deviceZone();
    const wall = wallClock(Date.parse(now), zone);
    return { zone: zone, today: wall.date, minutes: wall.minutes };
  }

  /* ---------- What the person said ---------- */

  // 'today', 'tomorrow', a weekday or 'YYYY-MM-DD' -> a day; null when not said; undefined when unclear
  function dayFromInput(value, clock) {
    if (value === null || value === undefined || String(value).trim() === '') {
      return null;
    }
    const word = String(value).trim().toLowerCase();
    if (word === 'today') {
      return clock.today;
    }
    if (word === 'tomorrow') {
      return addDays(clock.today, 1);
    }
    if (word === 'yesterday') {
      return addDays(clock.today, -1);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(word) && !Number.isNaN(Date.parse(word + 'T00:00:00Z'))) {
      return word;
    }
    const weekday = WEEKDAY_WORDS.indexOf(word);
    if (weekday !== -1) {
      const ahead = (weekday - weekdayOf(clock.today) + 7) % 7;
      return addDays(clock.today, ahead);
    }
    return undefined;
  }

  // '14:30', '2:30 pm', '9', '9am' -> minutes since midnight; null when not said; undefined when unclear
  function startFromInput(value) {
    if (value === null || value === undefined || String(value).trim() === '') {
      return null;
    }
    const match = /^(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?$/i.exec(String(value).trim());
    if (!match) {
      return undefined;
    }
    let hours = Number(match[1]);
    const minutes = match[2] ? Number(match[2]) : 0;
    const period = match[3] ? match[3].charAt(0).toLowerCase() : '';
    if (minutes > 59 || hours > 23) {
      return undefined;
    }
    if (period) {
      if (hours < 1 || hours > 12) {
        return undefined;
      }
      hours = (hours % 12) + (period === 'p' ? 12 : 0);
    }
    return hours * 60 + minutes;
  }

  // Whole minutes, 0 to a day; null when not said; undefined when not a length
  function durationFromInput(value) {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    const minutes = Number(value);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > DAY_MINUTES) {
      return undefined;
    }
    return minutes;
  }

  function paletteEntryFor(colour) {
    if (colour === null || colour === undefined) {
      return null;
    }
    const wanted = String(colour).trim().toLowerCase();
    for (const entry of PALETTE) {
      if (entry.hex.toLowerCase() === wanted || entry.name === wanted || entry.words.indexOf(wanted) !== -1) {
        return entry;
      }
    }
    return null;
  }

  function rgbOf(hex) {
    const number = parseInt(String(hex).slice(1), 16);
    return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
  }

  // The palette colour a stored colour is drawn with (a colour from elsewhere takes the nearest)
  function paletteNameOf(hex) {
    const exact = paletteEntryFor(hex);
    if (exact) {
      return exact.name;
    }
    if (!/^#[0-9A-Fa-f]{6}$/.test(String(hex))) {
      return PALETTE[0].name;
    }
    const wanted = rgbOf(hex);
    let best = PALETTE[0];
    let bestDistance = Infinity;
    for (const entry of PALETTE) {
      const candidate = rgbOf(entry.hex);
      const distance = Math.pow(candidate[0] - wanted[0], 2) + Math.pow(candidate[1] - wanted[1], 2) + Math.pow(candidate[2] - wanted[2], 2);
      if (distance < bestDistance) {
        best = entry;
        bestDistance = distance;
      }
    }
    return best.name;
  }

  function cleanIcon(value) {
    const icon = cleanText(value, ICON_MAX);
    return icon.length > 0 ? icon : null;
  }

  function wordsOf(title) {
    const lowered = String(title).toLowerCase();
    return lowered.split(/[^a-z]+/);
  }

  // The icon and colour a title suggests: a word it holds, else a colour from its letters
  function guessLook(title) {
    const words = wordsOf(title);
    for (const group of ICON_WORDS) {
      for (const word of group.words) {
        if (words.indexOf(word) !== -1) {
          return { icon: group.icon, colour: paletteEntryFor(group.colour).hex };
        }
      }
    }
    let sum = 0;
    const text = String(title);
    for (let index = 0; index < text.length; index += 1) {
      sum += text.charCodeAt(index);
    }
    return { icon: DEFAULT_ICON, colour: PALETTE[sum % PALETTE.length].hex };
  }

  /* ---------- Tasks ---------- */

  function wholeDuration(value) {
    const minutes = Number(value);
    return Number.isFinite(minutes) && minutes > 0 ? Math.min(Math.round(minutes), DAY_MINUTES) : 0;
  }

  // A task as the planner reads it: its day and start on the phone's clock, or in the Inbox
  function taskOf(record, zone) {
    const value = record.value || {};
    const atMs = typeof value.at === 'string' ? Date.parse(value.at) : NaN;
    const scheduledAt = !Number.isNaN(atMs);
    const task = {
      key: record.key,
      value: value,
      title: String(value.title || ''),
      duration: wholeDuration(value.duration),
      done: value.done === true,
      inbox: !scheduledAt,
      allDay: scheduledAt && value.allDay === true,
      day: null,
      start: null,
      end: null
    };
    if (scheduledAt) {
      const wall = wallClock(atMs, zone);
      task.day = wall.date;
      if (!task.allDay) {
        task.start = wall.minutes;
        task.end = wall.minutes + task.duration;
      }
    }
    return task;
  }

  function tasksOf(records, zone) {
    const tasks = [];
    for (const record of withPrefix(records, ITEM_PREFIX)) {
      if (record.value && typeof record.value === 'object') {
        tasks.push(taskOf(record, zone));
      }
    }
    return tasks;
  }

  function byStart(first, second) {
    if (first.start !== second.start) {
      return first.start - second.start;
    }
    return first.duration - second.duration;
  }

  function byDayThenStart(first, second) {
    if (first.day !== second.day) {
      return first.day < second.day ? -1 : 1;
    }
    const firstStart = first.allDay ? -1 : first.start;
    const secondStart = second.allDay ? -1 : second.start;
    return firstStart - secondStart;
  }

  function byInboxOrder(first, second) {
    const firstOrder = typeof first.value.order === 'number' ? first.value.order : Infinity;
    const secondOrder = typeof second.value.order === 'number' ? second.value.order : Infinity;
    if (firstOrder !== secondOrder) {
      return firstOrder < secondOrder ? -1 : 1;
    }
    return String(first.value.createdAt).localeCompare(String(second.value.createdAt));
  }

  function narrowed(tasks, keep) {
    const kept = [];
    for (const task of tasks) {
      if (keep(task)) {
        kept.push(task);
      }
    }
    return kept;
  }

  // The one task the input names: { key } from the page, or { title } from a voice tool (a part of
  // the title is enough when only one task has it). Several fit: the open ones, then today's.
  function findTask(records, input, clock) {
    const tasks = tasksOf(records, clock.zone);
    if (input && typeof input.key === 'string') {
      for (const task of tasks) {
        if (task.key === input.key) {
          return { task: task };
        }
      }
      return { refused: 'not-found', text: 'Not Found' };
    }
    const wanted = cleanText(input && input.title, TITLE_MAX).toLowerCase();
    if (!wanted) {
      return { refused: 'not-found', text: 'Say Which Task' };
    }
    const exact = [];
    const partial = [];
    for (const task of tasks) {
      const title = task.title.toLowerCase();
      if (title === wanted) {
        exact.push(task);
      } else if (title.indexOf(wanted) !== -1) {
        partial.push(task);
      }
    }
    let matches = exact.length > 0 ? exact : partial;
    if (matches.length > 1) {
      const open = narrowed(matches, function isOpen(task) {
        return !task.done;
      });
      matches = open.length > 0 ? open : matches;
    }
    if (matches.length > 1) {
      const onToday = narrowed(matches, function isOnToday(task) {
        return task.day === clock.today;
      });
      matches = onToday.length > 0 ? onToday : matches;
    }
    if (matches.length === 1) {
      return { task: matches[0] };
    }
    if (matches.length > 1) {
      return { refused: 'ambiguous', text: 'Which One?' };
    }
    return { refused: 'not-found', text: 'Not Found' };
  }

  /* ---------- Finding free time ---------- */

  // The timed tasks of a day as busy spans, leaving out the tasks being placed
  function busyTimes(tasks, day, skipKeys) {
    const busy = [];
    for (const task of tasks) {
      if (task.day === day && !task.inbox && !task.allDay && skipKeys.indexOf(task.key) === -1) {
        busy.push({ start: task.start, end: task.start + Math.max(task.duration, 1) });
      }
    }
    return busy;
  }

  // The first start at or after `from` (on the 5-minute marks) where the task fits between the
  // busy spans
  function firstFreeStart(busy, from, duration) {
    let start = snapUp(from);
    let moved = true;
    while (moved) {
      moved = false;
      for (const slot of busy) {
        if (start < slot.end && start + Math.max(duration, 1) > slot.start) {
          start = snapUp(slot.end);
          moved = true;
        }
      }
    }
    return start;
  }

  // Where looking for free time starts: now on today, wake-up time on any other day
  function searchFrom(records, day, clock) {
    const wake = wakeMinutes(records);
    return day === clock.today ? Math.max(clock.minutes, wake) : wake;
  }

  // The start a new task of this length gets on a day: the first free time ('HH:MM')
  function freeStart(records, now, day, duration) {
    const clock = clockOf(now);
    const busy = busyTimes(tasksOf(records, clock.zone), day, []);
    return clockText(firstFreeStart(busy, searchFrom(records, day, clock), duration));
  }

  /* ---------- Writing a task ---------- */

  // The task's value placed at `place`: { inbox } | { day, allDay } | { day, start }. A changed time
  // drops the shell's snoozes (records.md 3.3); the Inbox drops every notification field.
  function placed(value, place, zone, now) {
    const next = copyJson(value);
    delete next.snoozedUntil;
    delete next.snoozes;
    delete next.doneThrough;
    if (place.inbox) {
      delete next.at;
      delete next.allDay;
      delete next.timeZone;
      delete next.alerts;
    } else if (place.allDay) {
      next.at = instantFor(place.day, ALL_DAY_ALERT_MINUTES, zone);
      next.allDay = true;
      next.timeZone = zone;
      delete next.alerts;
    } else {
      next.at = instantFor(place.day, place.start, zone);
      delete next.allDay;
      next.timeZone = zone;
    }
    next.updatedAt = now;
    return next;
  }

  // "Inbox", "Today", "Fri, Dec 5", "9:30 AM" or "Fri, Dec 5, 9:30 AM"
  function placeWords(place, clock) {
    if (place.inbox) {
      return 'Inbox';
    }
    const onDay = place.day === clock.today ? '' : dayText(place.day);
    if (place.allDay) {
      return onDay || 'Today';
    }
    return onDay ? onDay + ', ' + timeText(place.start) : timeText(place.start);
  }

  /* ---------- Plans: one per action, named by the tool's verb ---------- */

  function add(records, input, now) {
    const fields = input || {};
    const title = cleanText(fields.title, TITLE_MAX);
    if (!title) {
      return { refused: 'empty', text: 'Type a Title' };
    }
    const clock = clockOf(now);
    const duration = durationFromInput(fields.duration);
    if (duration === undefined) {
      return { refused: 'bad-duration', text: 'Say How Long' };
    }
    const day = dayFromInput(fields.day, clock);
    if (day === undefined) {
      return { refused: 'bad-day', text: 'Say a Day' };
    }
    const start = startFromInput(fields.start);
    if (start === undefined) {
      return { refused: 'bad-time', text: 'Say a Time' };
    }
    const length = duration === null ? defaultLength(records) : duration;
    const look = guessLook(title);
    const picked = paletteEntryFor(fields.colour);
    const value = {
      $type: ITEM_TYPE,
      title: title,
      colour: picked ? picked.hex : look.colour,
      icon: cleanIcon(fields.icon) || look.icon,
      duration: length,
      done: false,
      createdAt: now,
      updatedAt: now
    };
    // No day, no time and not all day: the Inbox (DP-ADD-05)
    const toInbox = fields.inbox === true || (day === null && start === null && fields.allDay !== true);
    let place = { inbox: true };
    if (!toInbox) {
      const placeDay = day === null ? clock.today : day;
      if (fields.allDay === true) {
        place = { day: placeDay, allDay: true };
      } else if (start !== null) {
        place = { day: placeDay, start: start };
      } else {
        const busy = busyTimes(tasksOf(records, clock.zone), placeDay, []);
        place = { day: placeDay, start: firstFreeStart(busy, searchFrom(records, placeDay, clock), length) };
      }
    }
    const saved = placed(value, place, clock.zone, now);
    const alerts = alertsFor(records);
    if (alerts && !place.inbox && !place.allDay) {
      saved.alerts = alerts;
    }
    const key = ITEM_PREFIX + makeId(now);
    const words = place.inbox ? ' to Inbox' : ', ' + placeWords(place, clock);
    return { ops: [setOp(key, saved)], text: 'Added ' + title + words };
  }

  function edit(records, input, now) {
    const fields = input || {};
    const clock = clockOf(now);
    const found = findTask(records, fields, clock);
    if (!found.task) {
      return found;
    }
    const task = found.task;
    const newTitle = cleanText(fields.newTitle, TITLE_MAX);
    const picked = paletteEntryFor(fields.colour);
    const icon = cleanIcon(fields.icon);
    if (fields.colour !== null && fields.colour !== undefined && !picked) {
      return { refused: 'bad-colour', text: 'Pick a Colour' };
    }
    const value = copyJson(task.value);
    let changed = false;
    if (newTitle && newTitle !== value.title) {
      value.title = newTitle;
      changed = true;
    }
    if (picked && picked.hex !== value.colour) {
      value.colour = picked.hex;
      changed = true;
    }
    if (icon && icon !== value.icon) {
      value.icon = icon;
      changed = true;
    }
    if (!changed) {
      return { refused: 'nothing-to-change', text: 'Already Set' };
    }
    value.updatedAt = now;
    return { ops: [setOp(task.key, value)], text: 'Changed ' + value.title };
  }

  // A new day or time (DP-RES-01 drag, DP-ADD-06 plan from the Inbox, the edit sheet's pickers)
  function move(records, input, now) {
    const fields = input || {};
    const clock = clockOf(now);
    const found = findTask(records, fields, clock);
    if (!found.task) {
      return found;
    }
    const task = found.task;
    const day = dayFromInput(fields.day, clock);
    if (day === undefined) {
      return { refused: 'bad-day', text: 'Say a Day' };
    }
    const start = startFromInput(fields.start);
    if (start === undefined) {
      return { refused: 'bad-time', text: 'Say a Time' };
    }
    if (day === null && start === null && fields.allDay !== true && fields.allDay !== false) {
      return { refused: 'no-when', text: 'Say When' };
    }
    const placeDay = day !== null ? day : task.day || clock.today;
    let place;
    if (fields.allDay === true) {
      place = { day: placeDay, allDay: true };
    } else if (start !== null) {
      place = { day: placeDay, start: start };
    } else if (!task.inbox && !task.allDay) {
      place = { day: placeDay, start: task.start };
    } else if (task.allDay && fields.allDay !== false) {
      place = { day: placeDay, allDay: true };
    } else {
      const busy = busyTimes(tasksOf(records, clock.zone), placeDay, [task.key]);
      place = { day: placeDay, start: firstFreeStart(busy, searchFrom(records, placeDay, clock), task.duration) };
    }
    const value = placed(task.value, place, clock.zone, now);
    const alerts = alertsFor(records);
    if (alerts && !place.allDay && !value.alerts) {
      value.alerts = alerts;
    }
    return { ops: [setOp(task.key, value)], text: 'Moved ' + task.title + ' to ' + placeWords(place, clock) };
  }

  // A new length (DP-RES-01 resize, DP-ADD-02 length chips, DP-FOC-02 extend)
  function resize(records, input, now) {
    const fields = input || {};
    const clock = clockOf(now);
    const found = findTask(records, fields, clock);
    if (!found.task) {
      return found;
    }
    const task = found.task;
    const duration = durationFromInput(fields.duration);
    if (duration === undefined) {
      return { refused: 'bad-duration', text: 'Say How Long' };
    }
    const by = fields.by === null || fields.by === undefined ? null : Number(fields.by);
    if (by !== null && (!Number.isInteger(by) || Math.abs(by) > DAY_MINUTES)) {
      return { refused: 'bad-duration', text: 'Say How Long' };
    }
    if (duration === null && by === null) {
      return { refused: 'bad-duration', text: 'Say How Long' };
    }
    const wanted = duration !== null ? duration : task.duration + by;
    const length = Math.min(Math.max(wanted, 0), DAY_MINUTES);
    if (length === task.duration) {
      return { refused: 'nothing-to-change', text: 'Already ' + durationText(length) };
    }
    const value = copyJson(task.value);
    value.duration = length;
    value.updatedAt = now;
    return { ops: [setOp(task.key, value)], text: 'Changed ' + task.title + ' to ' + durationText(length) };
  }

  function complete(records, input, now) {
    const clock = clockOf(now);
    const found = findTask(records, input || {}, clock);
    if (!found.task) {
      return found;
    }
    const task = found.task;
    if (task.done) {
      return { refused: 'already-done', text: 'Already Done' };
    }
    // The same Done every writer makes (records.md 3.5): done and completedAt stop its notifications
    const value = copyJson(task.value);
    value.done = true;
    value.completedAt = now;
    value.doneDay = clock.today;
    delete value.snoozedUntil;
    delete value.snoozes;
    value.updatedAt = now;
    return { ops: [setOp(task.key, value)], text: 'Completed ' + task.title };
  }

  function uncomplete(records, input, now) {
    const clock = clockOf(now);
    const found = findTask(records, input || {}, clock);
    if (!found.task) {
      return found;
    }
    const task = found.task;
    if (!task.done) {
      return { refused: 'not-done', text: 'Not Done Yet' };
    }
    const value = copyJson(task.value);
    value.done = false;
    delete value.completedAt;
    delete value.doneDay;
    value.updatedAt = now;
    return { ops: [setOp(task.key, value)], text: 'Reopened ' + task.title };
  }

  function remove(records, input, now) {
    const clock = clockOf(now);
    const found = findTask(records, input || {}, clock);
    if (!found.task) {
      return found;
    }
    const task = found.task;
    const hiddenKey = HIDDEN_PREFIX + task.key.replace(':', '-');
    const hidden = { $type: SIDEKICK_ID + '.hidden', hiddenAt: now, key: task.key, value: copyJson(task.value) };
    return { ops: [setOp(hiddenKey, hidden), { op: 'delete', key: task.key }], text: 'Removed ' + task.title };
  }

  function toInbox(records, input, now) {
    const clock = clockOf(now);
    const found = findTask(records, input || {}, clock);
    if (!found.task) {
      return found;
    }
    const task = found.task;
    if (task.inbox) {
      return { refused: 'already-in-inbox', text: 'Already in Inbox' };
    }
    const value = placed(task.value, { inbox: true }, clock.zone, now);
    return { ops: [setOp(task.key, value)], text: 'Moved ' + task.title + ' to Inbox' };
  }

  // Unfinished tasks whose time has passed: days before today, and today's that have ended
  function replanCandidates(tasks, clock) {
    const candidates = [];
    for (const task of tasks) {
      if (task.done || task.inbox) {
        continue;
      }
      const earlierDay = task.day < clock.today;
      const endedToday = task.day === clock.today && !task.allDay && task.end <= clock.minutes;
      if (earlierDay || endedToday) {
        candidates.push(task);
      }
    }
    candidates.sort(byDayThenStart);
    return candidates;
  }

  // Replan (DP-RES-02, DP-RES-03): every unfinished task whose time has passed goes to today's
  // free time (or tomorrow's, or the Inbox), in the order they were planned
  function replan(records, input, now) {
    const fields = input || {};
    const target = fields.to === null || fields.to === undefined ? 'today' : String(fields.to).toLowerCase();
    if (REPLAN_TARGETS.indexOf(target) === -1) {
      return { refused: 'bad-target', text: 'Say Today, Tomorrow or Inbox' };
    }
    const clock = clockOf(now);
    const tasks = tasksOf(records, clock.zone);
    const candidates = replanCandidates(tasks, clock);
    if (candidates.length === 0) {
      return { refused: 'nothing', text: 'Nothing to Replan' };
    }
    const targetDay = target === 'tomorrow' ? addDays(clock.today, 1) : clock.today;
    const skipKeys = [];
    for (const task of candidates) {
      skipKeys.push(task.key);
    }
    const busy = busyTimes(tasks, targetDay, skipKeys);
    let cursor = searchFrom(records, targetDay, clock);
    const ops = [];
    for (const task of candidates) {
      let place;
      if (target === 'inbox') {
        place = { inbox: true };
      } else if (task.allDay) {
        place = { day: targetDay, allDay: true };
      } else {
        const start = firstFreeStart(busy, cursor, task.duration);
        busy.push({ start: start, end: start + Math.max(task.duration, 1) });
        cursor = start + task.duration;
        place = { day: targetDay, start: start };
      }
      const value = placed(task.value, place, clock.zone, now);
      value.replanCount = (Number(task.value.replanCount) || 0) + 1;
      ops.push(setOp(task.key, value));
    }
    return { ops: ops, text: 'Replanned ' + candidates.length };
  }

  // Shift the rest (DP-RES-04): every unfinished timed task from a task (or from now) to the end
  // of its day moves by the same minutes
  function shift(records, input, now) {
    const fields = input || {};
    const minutes = Number(fields.minutes);
    if (!Number.isInteger(minutes) || minutes === 0 || Math.abs(minutes) > SHIFT_MAX_MINUTES) {
      return { refused: 'bad-duration', text: 'Say How Long' };
    }
    const clock = clockOf(now);
    let day;
    let from;
    const namesTask = typeof fields.key === 'string' || cleanText(fields.title, TITLE_MAX) !== '';
    if (namesTask) {
      const found = findTask(records, fields, clock);
      if (!found.task) {
        return found;
      }
      if (found.task.inbox || found.task.allDay) {
        return { refused: 'not-timed', text: 'Pick a Task with a Time' };
      }
      day = found.task.day;
      from = found.task.start;
    } else {
      const saidDay = dayFromInput(fields.day, clock);
      if (saidDay === undefined) {
        return { refused: 'bad-day', text: 'Say a Day' };
      }
      day = saidDay === null ? clock.today : saidDay;
      from = day === clock.today ? clock.minutes : 0;
    }
    const ops = [];
    for (const task of tasksOf(records, clock.zone)) {
      if (task.day === day && !task.inbox && !task.allDay && !task.done && task.start >= from) {
        const value = placed(task.value, { day: day, start: task.start + minutes }, clock.zone, now);
        ops.push(setOp(task.key, value));
      }
    }
    if (ops.length === 0) {
      return { refused: 'nothing', text: 'Nothing to Shift' };
    }
    const count = ops.length === 1 ? '1 Task ' : ops.length + ' Tasks ';
    const direction = minutes > 0 ? ' Later' : ' Earlier';
    return { ops: ops, text: 'Moved ' + count + durationText(Math.abs(minutes)) + direction };
  }

  // Every plan by verb: each is a voice tool (manifest.json agent.tools "<id>.<verb>") and a page action
  const PLANS = {
    add: add,
    edit: edit,
    move: move,
    resize: resize,
    complete: complete,
    uncomplete: uncomplete,
    remove: remove,
    to_inbox: toInbox,
    replan: replan,
    shift: shift
  };

  // The shell's Done (a notification's button, a widget tick) writes only done and completedAt;
  // the page adds doneDay, the local day it was done, when it next opens (records.md 3.5)
  function settleOps(records, now) {
    const zone = clockOf(now).zone;
    const ops = [];
    for (const record of withPrefix(records, ITEM_PREFIX)) {
      const value = record.value || {};
      const doneAtMs = typeof value.completedAt === 'string' ? Date.parse(value.completedAt) : NaN;
      if (value.done === true && !value.doneDay && !Number.isNaN(doneAtMs)) {
        const next = copyJson(value);
        next.doneDay = wallClock(doneAtMs, zone).date;
        ops.push(setOp(record.key, next));
      }
    }
    return ops;
  }

  /* ---------- What the page shows ---------- */

  function bubbleHeight(duration) {
    if (duration <= 15) {
      return BUBBLE_MIN;
    }
    return Math.round(Math.min(BUBBLE_MIN + (duration - 15) * BUBBLE_PER_MINUTE, BUBBLE_MAX));
  }

  // One task as the page draws it. kind: 'timed' | 'allDay' | 'overdue' | 'inbox'.
  // actions: the buttons on its row, each a plan's verb with the input the tap sends.
  function taskRow(task, kind, clock, selectedDay) {
    const isToday = task.day === clock.today;
    const current = kind === 'timed' && isToday && !task.done && task.start <= clock.minutes && clock.minutes < task.end;
    const ended = kind === 'timed' && (task.day < clock.today || (isToday && task.end <= clock.minutes));
    let note = '';
    if (kind === 'timed') {
      note = current ? durationText(task.end - clock.minutes) + ' left' : rangeText(task.start, task.duration);
    } else if (kind === 'allDay') {
      note = 'All Day';
    } else if (kind === 'overdue') {
      note = task.allDay ? dayText(task.day) : dayText(task.day) + ', ' + timeText(task.start);
    } else {
      note = durationText(task.duration);
    }
    const actions = [];
    if (current) {
      actions.push({ action: 'resize', label: '+' + EXTEND_MINUTES + 'm', primary: false, input: { duration: task.duration + EXTEND_MINUTES } });
    }
    if (kind === 'overdue') {
      actions.push({ action: 'move', label: 'Today', primary: false, input: { day: 'today' } });
    }
    if (kind === 'inbox') {
      actions.push({ action: 'move', label: 'Plan', primary: false, input: { day: selectedDay, allDay: false } });
    }
    actions.push(task.done ? { action: 'uncomplete', label: 'Not Done', primary: true } : { action: 'complete', label: 'Done', primary: true });
    const fill = current ? Math.round(((clock.minutes - task.start) / Math.max(task.duration, 1)) * 100) : 0;
    return {
      key: task.key,
      kind: kind,
      title: task.title,
      note: note,
      late: kind === 'overdue',
      done: task.done,
      current: current,
      past: ended || task.done,
      fill: fill,
      icon: task.value.icon || DEFAULT_ICON,
      colour: paletteNameOf(task.value.colour),
      height: kind === 'timed' ? bubbleHeight(task.duration) : BUBBLE_MIN,
      start: task.start,
      end: task.end,
      duration: task.duration,
      replanned: Number(task.value.replanCount) || 0,
      actions: actions
    };
  }

  function anchorRank(entry) {
    if (entry.kind === 'anchor') {
      return entry.which === 'wake' ? 0 : 2;
    }
    return 1;
  }

  function byMinutesThenRank(first, second) {
    if (first.minutes !== second.minutes) {
      return first.minutes - second.minutes;
    }
    return anchorRank(first) - anchorRank(second);
  }

  // The day as a string of entries (DP-DAY-01): Wake Up, the tasks, Bedtime; with the free time
  // between them (DP-TIME-04), a note where tasks overlap (DP-TIME-08) and the now line (DP-TIME-01)
  function timelineItems(timedRows, wake, sleep, clock, isToday) {
    const entries = [{ kind: 'anchor', which: 'wake', minutes: wake, end: wake, title: 'Wake Up', icon: '⏰' }];
    for (const row of timedRows) {
      entries.push({ kind: 'task', minutes: row.start, end: row.end, row: row });
    }
    entries.push({ kind: 'anchor', which: 'sleep', minutes: sleep, end: sleep, title: 'Bedtime', icon: '🌙' });
    entries.sort(byMinutesThenRank);
    const items = [];
    let cursor = null;
    let previousKind = null;
    for (const entry of entries) {
      if (cursor !== null) {
        if (entry.kind === 'task' && previousKind === 'task' && entry.minutes < cursor) {
          items.push({ kind: 'overlap' });
        } else if (entry.minutes - cursor >= GAP_MIN_MINUTES) {
          items.push({ kind: 'gap', from: cursor, to: entry.minutes, minutes: entry.minutes - cursor, past: isToday && entry.minutes <= clock.minutes });
        }
      }
      items.push(entry);
      cursor = cursor === null ? entry.end : Math.max(cursor, entry.end);
      previousKind = entry.kind;
    }
    let running = false;
    for (const row of timedRows) {
      if (row.current) {
        running = true;
      }
    }
    if (!isToday || running) {
      return items;
    }
    // The now line goes before the first entry still to come; free time it cuts is counted from now
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      const upcoming = (item.kind === 'task' || item.kind === 'anchor') && item.minutes > clock.minutes;
      if (!upcoming) {
        continue;
      }
      let at = index;
      const before = items[index - 1];
      if (before && before.kind === 'gap') {
        at = index - 1;
        before.from = Math.max(before.from, clock.minutes);
        before.minutes = before.to - before.from;
        before.past = false;
      }
      items.splice(at, 0, { kind: 'now', minutes: clock.minutes, text: shortTimeText(clock.minutes) });
      return items;
    }
    items.push({ kind: 'now', minutes: clock.minutes, text: shortTimeText(clock.minutes) });
    return items;
  }

  // The day's load (DP-TIME-06): planned time against the time awake
  function capacityOf(timedRows, wake, sleep) {
    let planned = 0;
    for (const row of timedRows) {
      planned += row.duration;
    }
    const awake = Math.max(sleep - wake, 1);
    const free = Math.max(awake - planned, 0);
    const ratio = planned / awake;
    let level = 'ok';
    if (ratio > 1) {
      level = 'over';
    } else if (ratio > 0.8) {
      level = 'warn';
    }
    let text = durationText(planned) + ' planned · ' + durationText(free) + ' free';
    if (planned === 0) {
      text = durationText(awake) + ' free';
    } else if (level === 'over') {
      text = durationText(planned) + ' planned · Over by ' + durationText(planned - awake);
    }
    return { planned: planned, free: free, level: level, text: text };
  }

  function dotsFor(tasks, day) {
    const dots = [];
    for (const task of tasks) {
      if (task.day === day && dots.length < DOTS_PER_DAY) {
        dots.push(paletteNameOf(task.value.colour));
      }
    }
    return dots;
  }

  function firstOfWeek(records, day) {
    const back = (weekdayOf(day) - weekStartDay(records) + 7) % 7;
    return addDays(day, -back);
  }

  // The week strip (DP-NAV-01): the selected day's week, each day with its task colours
  function weekStrip(records, tasks, selectedDay, clock) {
    const first = firstOfWeek(records, selectedDay);
    const days = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const date = addDays(first, offset);
      days.push({
        date: date,
        weekday: weekdayText(date),
        number: Number(date.slice(8)),
        isToday: date === clock.today,
        isSelected: date === selectedDay,
        dots: dotsFor(tasks, date)
      });
    }
    return days;
  }

  // Everything the page shows for a day. options.day: 'YYYY-MM-DD' (today when absent).
  function view(records, now, options) {
    const clock = clockOf(now);
    const day = options && typeof options.day === 'string' ? options.day : clock.today;
    const isToday = day === clock.today;
    const tasks = tasksOf(records, clock.zone);
    const wake = wakeMinutes(records);
    const sleep = sleepMinutes(records);
    const dayTimed = [];
    const dayAllDay = [];
    const overdue = [];
    const inbox = [];
    for (const task of tasks) {
      if (task.inbox) {
        inbox.push(task);
      } else if (task.day === day) {
        if (task.allDay) {
          dayAllDay.push(task);
        } else {
          dayTimed.push(task);
        }
      } else if (isToday && task.day < clock.today && !task.done) {
        overdue.push(task);
      }
    }
    dayTimed.sort(byStart);
    overdue.sort(byDayThenStart);
    inbox.sort(byInboxOrder);
    const timedRows = [];
    for (const task of dayTimed) {
      timedRows.push(taskRow(task, 'timed', clock, day));
    }
    const allDayRows = [];
    for (const task of dayAllDay) {
      allDayRows.push(taskRow(task, 'allDay', clock, day));
    }
    const overdueRows = [];
    for (const task of overdue) {
      overdueRows.push(taskRow(task, 'overdue', clock, day));
    }
    const inboxRows = [];
    for (const task of inbox) {
      inboxRows.push(taskRow(task, 'inbox', clock, day));
    }
    const rows = allDayRows.concat(timedRows, overdueRows, inboxRows);
    return {
      day: day,
      today: clock.today,
      isToday: isToday,
      nowMinutes: clock.minutes,
      wake: wake,
      sleep: sleep,
      week: weekStrip(records, tasks, day, clock),
      allDay: allDayRows,
      items: timelineItems(timedRows, wake, sleep, clock, isToday),
      overdue: overdueRows,
      replanCount: isToday ? replanCandidates(tasks, clock).length : 0,
      inbox: inboxRows,
      capacity: capacityOf(timedRows, wake, sleep),
      rows: rows,
      empty: EMPTY_TEXT,
      inboxEmpty: INBOX_EMPTY_TEXT
    };
  }

  // The week view (DP-NAV-03): seven columns, each day's tasks in time order, all-day first
  function weekView(records, now, day) {
    const clock = clockOf(now);
    const tasks = tasksOf(records, clock.zone);
    const first = firstOfWeek(records, day);
    const columns = [];
    for (let offset = 0; offset < 7; offset += 1) {
      const date = addDays(first, offset);
      const onDay = [];
      for (const task of tasks) {
        if (task.day === date) {
          onDay.push(task);
        }
      }
      onDay.sort(byDayThenStart);
      const items = [];
      for (const task of onDay) {
        items.push({ key: task.key, title: task.title, icon: task.value.icon || DEFAULT_ICON, colour: paletteNameOf(task.value.colour), done: task.done });
      }
      columns.push({ date: date, weekday: weekdayText(date), number: Number(date.slice(8)), isToday: date === clock.today, items: items });
    }
    return { first: first, last: addDays(first, 6), columns: columns };
  }

  // The month (DP-NAV-04): weeks of days, each with its task colours; null pads the first week
  function monthView(records, now, monthDay, selectedDay) {
    const clock = clockOf(now);
    const tasks = tasksOf(records, clock.zone);
    const firstDay = monthDay.slice(0, 8) + '01';
    const lead = (weekdayOf(firstDay) - weekStartDay(records) + 7) % 7;
    const cells = [];
    for (let index = 0; index < lead; index += 1) {
      cells.push(null);
    }
    let date = firstDay;
    while (date.slice(0, 7) === firstDay.slice(0, 7)) {
      cells.push({ date: date, number: Number(date.slice(8)), isToday: date === clock.today, isSelected: date === selectedDay, dots: dotsFor(tasks, date) });
      date = addDays(date, 1);
    }
    const weekdays = [];
    const weekFirst = firstOfWeek(records, firstDay);
    for (let offset = 0; offset < 7; offset += 1) {
      weekdays.push(weekdayText(addDays(weekFirst, offset)));
    }
    return { month: firstDay, previous: addDays(firstDay, -1).slice(0, 8) + '01', next: date, weekdays: weekdays, cells: cells };
  }

  /* ---------- The widget (docs/WIDGETS.md): small at least ---------- */

  // The fallback glance: today's open tasks, all-day first, then by time
  function glance(records, now) {
    const shown = view(records, now);
    const items = [];
    for (const row of shown.rows) {
      const isToday = row.kind === 'allDay' || row.kind === 'timed';
      if (items.length < 5 && isToday && !row.done) {
        const note = row.kind === 'allDay' ? 'All Day' : timeText(row.start);
        items.push({ title: String(row.title).slice(0, 80), note: String(note).slice(0, 80) });
      }
    }
    return { $type: SIDEKICK_ID + '.glance', items: items };
  }

  const ACCENT = { light: '#4F5BD5', dark: '#8C98F5' };
  // Today's tasks of this Sidekick, read by the shell from the reminder: records themselves, so
  // the widget moves on at each task's time and at midnight without the page open
  const TODAY_SOURCE = { records: ITEM_PREFIX, when: 'today', where: { $type: ITEM_TYPE }, limit: 50 };

  function widgetHeader(style) {
    return {
      spacing: 4,
      hstack: [
        { symbol: 'calendar.day.timeline.left', color: ACCENT, size: 13 },
        { text: 'Today', style: style, color: ACCENT },
        { spacer: true },
        { text: '$today.done/$today.count', style: 'caption', color: 'secondary', if: '$today.count' }
      ]
    };
  }

  function widgetRow() {
    return {
      spacing: 8,
      hstack: [
        { tick: '$item', size: 16, color: ACCENT },
        { text: '$item.title', style: 'body', lines: 1 },
        { spacer: true },
        { text: '$item.time', style: 'caption', color: { if: '$item.late', then: { light: '#C7372B', dark: '#FF6B5E' }, else: 'secondary' }, if: '$item.time' }
      ]
    };
  }

  // Small: what is next and when; nothing today: "No Tasks"; all ticked: "All Done"
  function smallWidget() {
    const next = {
      spacing: 2,
      align: 'leading',
      if: '$today.next',
      vstack: [
        { text: 'Up Next', style: 'caption', color: 'secondary' },
        { text: '$today.next.title', style: 'headline', lines: 2 },
        { text: '$today.next.time', style: 'caption', color: ACCENT, if: '$today.next.time' }
      ]
    };
    const allDone = { vstack: [{ text: 'All Done', style: 'headline', unless: '$today.next' }], if: '$today.count' };
    const nothing = { text: EMPTY_TEXT, style: 'headline', color: 'secondary', unless: '$today.count' };
    return { spacing: 6, align: 'leading', vstack: [widgetHeader('caption'), { spacer: true }, next, allDone, nothing, { spacer: true }] };
  }

  function listWidget(limit) {
    return {
      spacing: 6,
      align: 'leading',
      vstack: [
        widgetHeader('headline'),
        { list: '$today.items', limit: limit, spacing: 6, row: widgetRow(), empty: 'All Done', more: '+$more more' },
        { spacer: true }
      ]
    };
  }

  function widgetRecord() {
    return {
      version: WIDGET_VERSION,
      name: 'Daily Planner',
      tint: '#4F5BD5',
      sources: { today: TODAY_SOURCE },
      small: smallWidget(),
      medium: listWidget(4),
      large: listWidget(9)
    };
  }

  /* ---------- For jess: a short summary of the records (titles and times only) ---------- */

  function context(records, now) {
    const shown = view(records, now);
    const today = [];
    for (const row of shown.allDay) {
      today.push(row.title + ' (all day' + (row.done ? ', done' : '') + ')');
    }
    for (const item of shown.items) {
      if (item.kind === 'task') {
        today.push(timeText(item.row.start) + ' ' + item.row.title + ' (' + durationText(item.row.duration) + (item.row.done ? ', done' : '') + ')');
      }
    }
    const overdue = [];
    for (const row of shown.overdue) {
      overdue.push(row.title + ' (' + row.note + ')');
    }
    const inbox = [];
    for (const row of shown.inbox) {
      inbox.push(row.title + (row.done ? ' (done)' : ''));
    }
    return { today: today.slice(0, 60), overdue: overdue.slice(0, 30), inbox: inbox.slice(0, 60), count: shown.rows.length };
  }

  /* ---------- Applying ops (shared plumbing; no need to change) ---------- */

  function recordsAfter(records, ops) {
    const byKey = {};
    const order = [];
    for (const record of records || []) {
      byKey[record.key] = record.value;
      order.push(record.key);
    }
    for (const change of ops) {
      if (change.op === 'delete') {
        delete byKey[change.key];
      } else {
        if (!Object.prototype.hasOwnProperty.call(byKey, change.key)) {
          order.push(change.key);
        }
        byKey[change.key] = change.value;
      }
    }
    const after = [];
    for (const key of order) {
      if (Object.prototype.hasOwnProperty.call(byKey, key)) {
        after.push({ key: key, value: byKey[key] });
      }
    }
    return after;
  }

  function recordValue(records, key) {
    for (const record of records || []) {
      if (record.key === key) {
        return record.value;
      }
    }
    return null;
  }

  function sameGlance(first, second) {
    return Boolean(first) && Boolean(second) && JSON.stringify(first.items) === JSON.stringify(second.items);
  }

  // The ops plus the glance write when the change moves what the widget shows
  function withGlance(records, ops, now) {
    const after = recordsAfter(records, ops);
    const wanted = glance(after, now);
    if (sameGlance(recordValue(after, GLANCE_KEY), wanted)) {
      return ops;
    }
    return ops.concat([{ op: 'set', key: GLANCE_KEY, value: wanted }]);
  }

  // The ops that put back what ops changed (the page's Undo)
  function undoOps(records, ops) {
    const undo = [];
    const seen = {};
    for (const change of ops) {
      if (seen[change.key]) {
        continue;
      }
      seen[change.key] = true;
      const before = recordValue(records, change.key);
      if (before === null) {
        undo.push({ op: 'delete', key: change.key });
      } else {
        undo.push({ op: 'set', key: change.key, value: copyJson(before) });
      }
    }
    return undo;
  }

  /* ---------- Samples: the core test runs every call on these records ---------- */
  // One call (at least) for every tool; each record written must fit manifest.json "types".
  // now is 09:00 in Los Angeles: Gym is running, Write Report is later today, Breakfast is done,
  // Call Bank was two days ago and not done, Buy Stamps is in the Inbox, Pay Rent is all day.
  const SAMPLES = {
    now: '2026-12-03T17:00:00.000Z',
    records: [
      { key: 'reminder:gym01', value: { $type: ITEM_TYPE, title: 'Gym', colour: '#5DB37E', icon: '💪', at: '2026-12-03T16:30:00.000Z', timeZone: 'America/Los_Angeles', duration: 60, done: false, createdAt: '2026-12-02T18:00:00.000Z', updatedAt: '2026-12-02T18:00:00.000Z' } },
      { key: 'reminder:rep02', value: { $type: ITEM_TYPE, title: 'Write Report', colour: '#4F8EDB', icon: '💻', at: '2026-12-03T19:00:00.000Z', timeZone: 'America/Los_Angeles', duration: 90, done: false, createdAt: '2026-12-02T18:01:00.000Z', updatedAt: '2026-12-02T18:01:00.000Z' } },
      { key: 'reminder:brk03', value: { $type: ITEM_TYPE, title: 'Breakfast', colour: '#F5A04A', icon: '🍳', at: '2026-12-03T15:30:00.000Z', timeZone: 'America/Los_Angeles', duration: 30, done: true, completedAt: '2026-12-03T16:05:00.000Z', doneDay: '2026-12-03', createdAt: '2026-12-02T18:02:00.000Z', updatedAt: '2026-12-03T16:05:00.000Z' } },
      { key: 'reminder:bnk04', value: { $type: ITEM_TYPE, title: 'Call Bank', colour: '#3FA7A3', icon: '📞', at: '2026-12-01T17:00:00.000Z', timeZone: 'America/Los_Angeles', duration: 15, done: false, createdAt: '2026-11-30T18:00:00.000Z', updatedAt: '2026-11-30T18:00:00.000Z' } },
      { key: 'reminder:stm05', value: { $type: ITEM_TYPE, title: 'Buy Stamps', colour: '#E5B530', icon: '🛒', duration: 15, done: false, createdAt: '2026-12-01T18:00:00.000Z', updatedAt: '2026-12-01T18:00:00.000Z' } },
      { key: 'reminder:rnt06', value: { $type: ITEM_TYPE, title: 'Pay Rent', colour: '#D96BA8', icon: '⭐', at: '2026-12-03T16:00:00.000Z', allDay: true, timeZone: 'America/Los_Angeles', duration: 0, done: false, createdAt: '2026-12-01T18:00:00.000Z', updatedAt: '2026-12-01T18:00:00.000Z' } }
    ],
    calls: [
      { tool: 'add', input: { title: 'Call Mom', day: 'today', start: '18:00', duration: null, allDay: null, inbox: null } },
      { tool: 'add', input: { title: 'Renew Passport', day: null, start: null, duration: null, allDay: null, inbox: null } },
      { tool: 'edit', input: { title: 'Gym', newTitle: 'Gym Class', colour: 'blue', icon: null } },
      { tool: 'move', input: { title: 'Write Report', day: 'tomorrow', start: '10:00', allDay: null } },
      { tool: 'resize', input: { title: 'Gym', duration: 90, by: null } },
      { tool: 'complete', input: { title: 'Gym' } },
      { tool: 'uncomplete', input: { title: 'Breakfast' } },
      { tool: 'remove', input: { title: 'Buy Stamps' } },
      { tool: 'to_inbox', input: { title: 'Write Report' } },
      { tool: 'replan', input: { to: 'today' } },
      { tool: 'shift', input: { title: null, minutes: 30, day: 'today' } }
    ]
  };

  return {
    SIDEKICK_ID: SIDEKICK_ID,
    ITEM_PREFIX: ITEM_PREFIX,
    ITEM_TYPE: ITEM_TYPE,
    HIDDEN_PREFIX: HIDDEN_PREFIX,
    GLANCE_KEY: GLANCE_KEY,
    WIDGET_KEY: WIDGET_KEY,
    SETTINGS_KEY: SETTINGS_KEY,
    WIDGET_VERSION: WIDGET_VERSION,
    DAY_MS: DAY_MS,
    FORM: FORM,
    ADD_LABEL: ADD_LABEL,
    HOW: HOW,
    PALETTE: PALETTE,
    ICONS: ICONS,
    DURATION_CHOICES: DURATION_CHOICES,
    SHIFT_CHOICES: SHIFT_CHOICES,
    PLANS: PLANS,
    SAMPLES: SAMPLES,
    findTask: findTask,
    settleOps: settleOps,
    setting: setting,
    clockOf: clockOf,
    addDays: addDays,
    clockText: clockText,
    timeText: timeText,
    durationText: durationText,
    snapNearest: snapNearest,
    guessLook: guessLook,
    paletteNameOf: paletteNameOf,
    freeStart: freeStart,
    view: view,
    weekView: weekView,
    monthView: monthView,
    glance: glance,
    widgetRecord: widgetRecord,
    context: context,
    recordsAfter: recordsAfter,
    withGlance: withGlance,
    undoOps: undoOps
  };
})();
/* copied from index.html: end */

  const Logic = SidekickLogic;

  // A plan's answer as a tool's: { ops, result: { text } } or { refused, result: { text } }; the
  // widget's glance is kept current the same way the page keeps it
  function toolAnswer(planned, records, now) {
    if (planned.refused) {
      return { refused: planned.refused, result: { text: planned.text } };
    }
    const ops = Logic.withGlance(records, planned.ops, now);
    return { ops: ops, result: { text: planned.text } };
  }

  function handlerFor(verb) {
    return function runPlanAsTool(input, records, now) {
      const planned = Logic.PLANS[verb](records, input || {}, now);
      return toolAnswer(planned, records, now);
    };
  }

  const handlers = {};
  for (const verb of Object.keys(Logic.PLANS)) {
    handlers[verb] = handlerFor(verb);
  }

  return { context: Logic.context, handlers: handlers, logic: Logic };
})();

// The settings engine's set_setting, and "turned off" for a hidden feature's tool (repair lanes W5)
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "planner", catalogue: SETTINGS_CATALOGUE });

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
