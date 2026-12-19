// Grounding tools: every action a person can take in this Sidekick, as functions jess (and later any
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
var SETTINGS_CATALOGUE = {"entries":[{"key":"page.colour","label":"Background colour","type":"colour","part":"page","selector":":root","css":"--bg","default":"#F4F1EC","role":"background","darkDefault":"#171513"},{"key":"allText.colour","label":"All text colour","type":"colour","part":"all-text","selector":"body","css":["--ink","--ink2"],"default":"#2B2723","role":"text","darkDefault":"#EFEAE3"},{"key":"page.size","label":"Size of everything on the page","type":"size","part":"page","selector":"#main","default":"m"},{"key":"font.family","label":"Font","type":"font","part":"font","selector":"body","default":"system"},{"key":"text.weight","label":"Text weight (bold)","type":"weight","part":"text-weight","selector":"body, body *","default":"auto"},{"key":"accent.colour","label":"Main button colour","type":"colour","part":"accent","selector":":root","css":"--accent","default":"#8A5A3C","role":"background","darkDefault":"#D9A77F"},{"key":"accentText.colour","label":"Main button text colour","type":"colour","part":"accent","selector":":root","css":"--accent-ink","default":"#FFFFFF","role":"text","darkDefault":"#1E1610","contrast":"text","on":["accent.colour"]},{"key":"title.colour","label":"Big title colour","type":"colour","part":"title","selector":".title","css":"color","default":"#2B2723","role":"text","darkDefault":"#EFEAE3","follows":"allText.colour"},{"key":"title.size","label":"Big title size","type":"size","part":"title","selector":".title","default":"m"},{"key":"title.weight","label":"Big title weight (bold)","type":"weight","part":"title","selector":".title","default":"auto"},{"key":"title.show","label":"Big title","type":"show","part":"title","selector":".title","default":true},{"key":"rows.colour","label":"Rows colour","type":"colour","part":"rows","selector":":root","css":"--card","default":"#FBFAF7","role":"background","darkDefault":"#211E1B","on":[]},{"key":"undoBar.colour","label":"Undo bar colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast","default":"#2B2723","role":"background","darkDefault":"#EFEAE3","on":[]},{"key":"undoBar.textColour","label":"Undo bar text colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast-ink","default":"#F4F1EC","role":"text","darkDefault":"#171513","contrast":"text","on":["undoBar.colour"]},{"key":"rowTitle.colour","label":"Row title colour","type":"colour","part":"row-title","selector":".row .t","css":"color","default":"#2B2723","role":"text","darkDefault":"#EFEAE3","follows":"allText.colour","on":["rows.colour"]},{"key":"rowTitle.size","label":"Row title size","type":"size","part":"row-title","selector":".row .t","default":"m"},{"key":"rowNote.colour","label":"Note under each row colour","type":"colour","part":"row-note","selector":".row .n","css":"color","default":"#6B635A","role":"text","darkDefault":"#A69D92","on":["rows.colour"]},{"key":"rowNote.size","label":"Note under each row size","type":"size","part":"row-note","selector":".row .n","default":"m"},{"key":"rowNote.show","label":"Note under each row","type":"show","part":"row-note","selector":".row .n","default":true},{"key":"removeButton.colour","label":"Remove button colour","type":"colour","part":"remove-button","selector":".row .act[data-action=\"remove\"]","css":"color","default":"#6B635A","role":"text","darkDefault":"#A69D92","on":["rows.colour"]},{"key":"removeButton.size","label":"Remove button size","type":"size","part":"remove-button","selector":".row .act[data-action=\"remove\"]","default":"m"},{"key":"removeButton.show","label":"Remove button","type":"show","part":"remove-button","selector":".row .act[data-action=\"remove\"]","default":true,"tools":["grounding.remove"]},{"key":"start.colour","label":"Start button colour","type":"colour","part":"start","selector":":root","css":"--start","default":"#8A5A3C","role":"background","darkDefault":"#D9A77F","on":[]},{"key":"startText.colour","label":"Start button text colour","type":"colour","part":"start","selector":":root","css":"--start-ink","default":"#FFFFFF","role":"text","darkDefault":"#1E1610","contrast":"text","on":["start.colour"]},{"key":"start.size","label":"Start button size","type":"size","part":"start","selector":".start","default":"m"},{"key":"stage.colour","label":"Exercise background colour","type":"colour","part":"stage","selector":":root","css":"--stage","default":"#F4F1EC","role":"background","darkDefault":"#171513"},{"key":"stage.size","label":"Exercise picture and words size","type":"size","part":"stage","selector":".stage","default":"m"},{"key":"picture.colour","label":"Breathing shape colour","type":"colour","part":"picture","selector":".visual, .orb, .square, .pulse, .wings, .body, .squeeze, .pebble, .thermo, .sweep, .horizon","css":"--shape","default":"#C9A27E","role":"background","darkDefault":"#C99A70","on":[]},{"key":"pictureSoft.colour","label":"Breathing shape soft colour","type":"colour","part":"picture","selector":".visual, .orb, .square, .pulse, .wings, .body, .squeeze, .pebble, .thermo, .sweep, .horizon","css":"--shape2","default":"#EADCCB","role":"background","darkDefault":"#3A3129","on":[]},{"key":"picture.size","label":"Breathing shape size","type":"size","part":"picture","selector":".visual, .orb, .square, .pulse, .wings, .body, .squeeze, .pebble, .thermo, .sweep, .horizon","default":"m"},{"key":"phase.colour","label":"Exercise words colour","type":"colour","part":"phase","selector":":root","css":"--phase","default":"#2B2723","role":"text","darkDefault":"#EFEAE3","on":["stage.colour"]},{"key":"phaseSmall.colour","label":"Exercise count and small words colour","type":"colour","part":"phase","selector":":root","css":"--count","default":"#6B635A","role":"text","darkDefault":"#A69D92","on":["stage.colour"]},{"key":"phase.size","label":"Exercise words size","type":"size","part":"phase","selector":".phase","default":"m"},{"key":"phase.show","label":"Exercise words","type":"show","part":"phase","selector":".phase","default":true},{"key":"exName.colour","label":"Exercise name and time left colour","type":"colour","part":"ex-name","selector":".ex-name","css":"color","default":"#6B635A","role":"text","darkDefault":"#A69D92","on":["stage.colour"]},{"key":"exName.size","label":"Exercise name and time left size","type":"size","part":"ex-name","selector":".ex-name","default":"m"},{"key":"exName.show","label":"Exercise name and time left","type":"show","part":"ex-name","selector":".ex-name","default":true},{"key":"holdNote.colour","label":"Note under the exercise colour","type":"colour","part":"hold-note","selector":".hold-note","css":"color","default":"#6B635A","role":"text","darkDefault":"#A69D92","on":["stage.colour"]},{"key":"holdNote.size","label":"Note under the exercise size","type":"size","part":"hold-note","selector":".hold-note","default":"m"},{"key":"holdNote.show","label":"Note under the exercise","type":"show","part":"hold-note","selector":".hold-note","default":true},{"key":"passes.colour","label":"\"This will pass.\" colour","type":"colour","part":"passes","selector":".passes","css":"color","default":"#2B2723","role":"text","darkDefault":"#EFEAE3","on":["stage.colour"]},{"key":"passes.size","label":"\"This will pass.\" size","type":"size","part":"passes","selector":".passes","default":"m"},{"key":"passes.show","label":"\"This will pass.\" line","type":"show","part":"passes","selector":".passes","default":true},{"key":"quietButton.colour","label":"Pause, Next and Stop buttons colour","type":"colour","part":"quiet","selector":".quiet","css":"background","default":"#E7E1D7","role":"background","darkDefault":"#26221E","on":[]},{"key":"quietButton.size","label":"Pause, Next and Stop buttons size","type":"size","part":"quiet","selector":".quiet","default":"m"},{"key":"senses.colour","label":"5-4-3-2-1 words colour","type":"colour","part":"senses","selector":".senses","css":"color","default":"#2B2723","role":"text","darkDefault":"#EFEAE3","on":["stage.colour"]},{"key":"senses.size","label":"5-4-3-2-1 size","type":"size","part":"senses","selector":".senses","default":"m"},{"key":"pips.colour","label":"Dots for each one found colour","type":"colour","part":"pips","selector":".pips i","css":"background","default":"#E7E1D7","role":"background","darkDefault":"#26221E","on":[]},{"key":"pips.size","label":"Dots for each one found size","type":"size","part":"pips","selector":".pips","default":"m"},{"key":"pips.show","label":"Dots for each one found","type":"show","part":"pips","selector":".pips","default":true},{"key":"afterTitle.colour","label":"\"How Tense Now?\" colour","type":"colour","part":"after-title","selector":".after-title","css":"color","default":"#2B2723","role":"text","darkDefault":"#EFEAE3","follows":"allText.colour"},{"key":"afterTitle.size","label":"\"How Tense Now?\" size","type":"size","part":"after-title","selector":".after-title","default":"m"},{"key":"rating.colour","label":"Number buttons colour","type":"colour","part":"rating","selector":".rating","css":"background","default":"#FBFAF7","role":"background","darkDefault":"#211E1B","on":[]},{"key":"rating.size","label":"Number buttons size","type":"size","part":"rating","selector":".rating","default":"m"},{"key":"ends.colour","label":"\"0 calm\" and \"10 worst\" colour","type":"colour","part":"ends","selector":".ends","css":"color","default":"#6B635A","role":"text","darkDefault":"#A69D92"},{"key":"ends.size","label":"\"0 calm\" and \"10 worst\" size","type":"size","part":"ends","selector":".ends","default":"m"},{"key":"ends.show","label":"\"0 calm\" and \"10 worst\"","type":"show","part":"ends","selector":".ends","default":true},{"key":"noteBox.colour","label":"Note box colour","type":"colour","part":"note-box","selector":".note-box input","css":"background","default":"#FBFAF7","role":"background","darkDefault":"#211E1B","on":[]},{"key":"noteBox.size","label":"Note box size","type":"size","part":"note-box","selector":".note-box","default":"m"},{"key":"noteBox.show","label":"Note box","type":"show","part":"note-box","selector":".note-box","default":true},{"key":"doneButton.colour","label":"Done button colour","type":"colour","part":"done-btn","selector":".done-btn","css":"background","default":"#8A5A3C","role":"background","darkDefault":"#D9A77F","on":[]},{"key":"doneButton.size","label":"Done button size","type":"size","part":"done-btn","selector":".done-btn","default":"m"},{"key":"againButton.colour","label":"Again button colour","type":"colour","part":"again-btn","selector":".again-btn","css":"background","default":"#E7E1D7","role":"background","darkDefault":"#26221E","on":[]},{"key":"againButton.size","label":"Again button size","type":"size","part":"again-btn","selector":".again-btn","default":"m"},{"key":"againButton.show","label":"Again button","type":"show","part":"again-btn","selector":".again-btn","default":true},{"key":"optionLabel.colour","label":"Small headings colour","type":"colour","part":"option-label","selector":".option-label","css":"color","default":"#6B635A","role":"text","darkDefault":"#A69D92"},{"key":"optionLabel.size","label":"Small headings size","type":"size","part":"option-label","selector":".option-label","default":"m"},{"key":"optionLabel.show","label":"Small headings","type":"show","part":"option-label","selector":".option-label","default":true},{"key":"choice.colour","label":"Option buttons colour","type":"colour","part":"choice","selector":".choice","css":"background","default":"#FBFAF7","role":"background","darkDefault":"#211E1B","on":[]},{"key":"choice.size","label":"Option buttons size","type":"size","part":"choice","selector":".choice","default":"m"},{"key":"theme.palette","label":"Colours (stone, sage, fog, forest, charcoal, ink and clay)","type":"choice","part":"theme","values":["stone","sage","fog","forest","charcoal","clay"],"default":"stone"},{"key":"theme.mode","label":"Light or dark (automatic follows the phone)","type":"choice","part":"theme","values":["system","light","dark"],"default":"system"},{"key":"exercise.default","label":"What Start begins (the last one, or a set one)","type":"choice","part":"exercise","values":["last","paced","sigh","box","478","chest","senses","butterfly","body","pmr","object","cold","orient","categories","place"],"default":"last"},{"key":"session.minutes","label":"How long a breathing exercise runs (minutes)","type":"choice","part":"session","values":["1","2","3","5"],"default":"3"},{"key":"breath.pace","label":"Breathing pace (slower, usual or faster)","type":"choice","part":"breath","values":["slower","usual","faster"],"default":"usual"},{"key":"haptics.mode","label":"Vibration on each step","type":"choice","part":"haptics","values":["on","off"],"default":"on"},{"key":"sound.mode","label":"Soft tone on each step","type":"choice","part":"sound","values":["off","tones"],"default":"off"},{"key":"open.start","label":"When Grounding opens: show Start, or start the last one right away","type":"choice","part":"open","values":["home","last"],"default":"home"}]};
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
  const SIDEKICK_ID = 'grounding';
  // One finished (or stopped) exercise: what, when, how long, an optional 0-10 and note
  const SESSION_PREFIX = 'session:';
  // "Start Box Breathing" said to jess: the page starts it the next time it opens
  const START_KEY = 'start:self';
  // Delete means hide: a removed session is kept in a hidden: record (founder, 2026-11-28)
  const HIDDEN_PREFIX = 'hidden:';
  // What the widget shows, written by the page and the tools after every change
  const GLANCE_KEY = 'glance:self';
  const WIDGET_KEY = 'widget:main';
  // Bump when widgetRecord() changes, so the page writes it again
  const WIDGET_VERSION = 1;
  const DAY_MS = 86400000;
  // Every setting lives in settings:self (manifest.json "settings"). The look ones are drawn by the
  // settings engine; a key this block reads (setting(records, '<key>')) is a behaviour setting.
  const SETTINGS_KEY = 'settings:self';
  // A start asked for by voice counts for this long; after that the page opens as usual
  const START_FRESH_MS = 10 * 60000;
  // A stopped exercise shorter than this is not logged
  const MIN_LOGGED_SECONDS = 15;
  const NOTE_MAX = 500;
  const HISTORY_SHOWN = 60;

  /* ---------- The activities ---------- */
  // Three kinds, one engine:
  //   breath  phases repeated for the chosen length (session.minutes) at the chosen pace
  //           (breath.pace); feel: in (shape grows), in2 (the sigh's top-up), hold, out (shrinks).
  //           Holds are in (founder, 2026-12-18) with one plain note; 4-7-8 runs 4 rounds (Weil).
  //   guided  timed steps, each with words, a pose for the picture and a feel for the taps
  //   taps    the person taps for each one they find (5-4-3-2-1, the categories game)
  // visual: the full-screen picture the page draws; a step's pose moves it.
  // Founder, 2026-12-19: "more activities, not only breathing", each full-screen and animated.
  const ACTIVITIES = [
    { id: 'paced', group: 'breathe', name: 'Paced Breathing', line: '6 a minute', kind: 'breath', visual: 'orb',
      phases: [['in', 4], ['out', 6]] },
    { id: 'sigh', group: 'breathe', name: 'Cyclic Sigh', line: 'Two in, long out', kind: 'breath', visual: 'orb',
      phases: [['in', 2.5], ['in2', 1], ['out', 6.5]] },
    { id: 'box', group: 'breathe', name: 'Box Breathing', line: '4-4-4-4', kind: 'breath', visual: 'square', holds: true,
      phases: [['in', 4], ['hold', 4], ['out', 4], ['hold', 4]] },
    { id: '478', group: 'breathe', name: '4-7-8 Breathing', line: 'In 4, hold 7, out 8', kind: 'breath', visual: 'orb', holds: true, rounds: 4,
      phases: [['in', 4], ['hold', 7], ['out', 8]] },
    { id: 'chest', group: 'breathe', name: 'Hand on Chest', line: 'Feel it rise and fall', kind: 'breath', visual: 'pulse',
      words: { in: 'Feel It Rise', out: 'Feel It Fall' }, phases: [['in', 4], ['out', 6]] },
    { id: 'senses', group: 'ground', name: '5-4-3-2-1', line: 'See, touch, hear, smell, taste', kind: 'taps', visual: 'senses',
      items: [[5, 'Things You See'], [4, 'Things You Can Touch'], [3, 'Things You Hear'], [2, 'Things You Smell'], [1, 'Thing You Taste']] },
    { id: 'butterfly', group: 'ground', name: 'Butterfly Tap', line: 'Arms crossed, tap each shoulder', kind: 'guided', visual: 'wings',
      intro: 'Cross your arms. Tap with the phone.', repeat: [['Left', 'left', 'left', 1], ['Right', 'right', 'right', 1]], repeatSeconds: 90 },
    { id: 'body', group: 'ground', name: 'Body Scan', line: 'Feet to face, slowly', kind: 'guided', visual: 'body',
      steps: [['Feet', 'Notice your feet on the floor.', 'feet', 'soft', 15], ['Legs', 'Notice your legs.', 'legs', 'soft', 12],
        ['Belly', 'Notice your belly move.', 'belly', 'soft', 12], ['Chest', 'Notice your chest.', 'chest', 'soft', 12],
        ['Hands', 'Notice your hands.', 'hands', 'soft', 12], ['Shoulders', 'Let your shoulders drop.', 'shoulders', 'soft', 12],
        ['Jaw', 'Unclench your jaw.', 'jaw', 'soft', 10], ['Face', 'Soften your face.', 'face', 'soft', 12],
        ['Whole Body', 'Notice all of you, here.', 'all', 'soft', 15]] },
    { id: 'pmr', group: 'ground', name: 'Tense and Release', line: 'Squeeze, then let go', kind: 'guided', visual: 'squeeze',
      pairs: [['Hands', 'Make fists.'], ['Arms', 'Bend and tighten your arms.'], ['Shoulders', 'Lift your shoulders to your ears.'],
        ['Face', 'Scrunch your face.'], ['Belly', 'Tighten your belly.'], ['Legs', 'Press your feet down hard.']] },
    { id: 'object', group: 'ground', name: 'Hold an Object', line: 'Weight, texture, temperature', kind: 'guided', visual: 'pebble',
      steps: [['Hold Something', 'A key, a cup, a stone.', 'rest', 'soft', 10], ['Weight', 'Is it heavy or light?', 'tilt', 'soft', 15],
        ['Temperature', 'Warm or cool?', 'rest', 'soft', 15], ['Texture', 'Smooth, rough, soft?', 'tilt', 'soft', 15],
        ['Edges', 'Trace every edge.', 'turn', 'soft', 15], ['Colour', 'Name every colour on it.', 'rest', 'soft', 15]] },
    { id: 'cold', group: 'ground', name: 'Cold Water', line: 'Cold on the face, 30 seconds', kind: 'guided', visual: 'thermo',
      note: 'Skip this one with a heart condition.',
      steps: [['Get Cold Water', 'A bowl of cold water, or a cold pack.', 'warm', 'soft', 20],
        ['Face In', 'Hold your breath. Cold on eyes and cheeks.', 'cold', 'medium', 30], ['Breathe Out', 'Slowly. Let it settle.', 'cool', 'soft', 20]] },
    { id: 'orient', group: 'ground', name: 'Look Around', line: 'Turn slowly and name things', kind: 'guided', visual: 'sweep',
      steps: [['Look Left', 'Turn your head slowly.', 'left', 'soft', 10], ['Name It', 'Name what you see there.', 'left', 'soft', 10],
        ['Look Right', 'Turn slowly the other way.', 'right', 'soft', 10], ['Something Blue', 'Find something blue.', 'centre', 'soft', 10],
        ['Something Round', 'Find something round.', 'left', 'soft', 10], ['The Light', 'Where does the light come from?', 'right', 'soft', 10],
        ['You Are Here', 'Name the room you are in.', 'centre', 'soft', 10]] },
    { id: 'categories', group: 'ground', name: 'Categories Game', line: 'One for each letter', kind: 'taps', visual: 'letter',
      categories: ['Animals', 'Foods', 'Cities', 'Names', 'Things in a Kitchen'], letters: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'L', 'M', 'P', 'S', 'T'] },
    { id: 'place', group: 'ground', name: 'Calm Place', line: 'Picture somewhere calm', kind: 'guided', visual: 'horizon',
      steps: [['Picture a Place', 'Real or made up, calm to you.', 'dawn', 'soft', 15], ['See', 'What colours are there?', 'day', 'soft', 15],
        ['Hear', 'What sounds are there?', 'day', 'soft', 15], ['Feel', 'What does the air feel like?', 'dusk', 'soft', 15],
        ['Stay', 'Stay here a while.', 'dusk', 'soft', 25]] }
  ];
  const DEFAULT_EXERCISE = 'paced';
  const GROUPS = [['breathe', 'Breathe'], ['ground', 'Ground']];
  const PHASE_WORDS = { in: 'In', in2: 'In Again', hold: 'Hold', out: 'Out' };
  // Breath phases to the picture's pose: in and in2 grow it, out shrinks it, hold keeps it
  const PHASE_POSES = { in: 'full', in2: 'full', hold: 'hold', out: 'empty' };
  // Tense and Release: tense this long, then release this long (Bernstein and Borkovec, shortened)
  const TENSE_SECONDS = 5;
  const RELEASE_SECONDS = 10;
  // breath.pace: every breath phase times this (slower phases are longer)
  const PACE_FACTORS = { slower: 1.25, usual: 1, faster: 0.8 };
  const HOLD_NOTE = 'Holds can feel tight. Breathe out any time.';
  const PASSES_LINE = 'This will pass.';
  const EMPTY_TEXT = 'No Sessions';
  // "How Grounding Works": a few short lines (docs/WRITING.md)
  const HOW = ['Tap Start. Follow the picture.', 'Each step taps the phone, so eyes can stay closed.', 'Tap the screen to pause, or for the next one.', 'Wellness exercises, not medical care.'];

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

  function recordValue(records, key) {
    for (const record of records || []) {
      if (record.key === key) {
        return record.value;
      }
    }
    return null;
  }

  function exerciseById(id) {
    for (const exercise of ACTIVITIES) {
      if (exercise.id === id) {
        return exercise;
      }
    }
    return null;
  }

  // An exercise from what was said: its id, its name or a part of it ("box", "sigh", "4 7 8")
  function exerciseFromWords(words) {
    const said = cleanText(words, 80).toLowerCase();
    if (!said) {
      return null;
    }
    const squashed = said.replace(/[^a-z0-9]/g, '');
    if (!squashed) {
      return null;
    }
    for (const exercise of ACTIVITIES) {
      const name = exercise.name.toLowerCase();
      const plainName = name.replace(/[^a-z0-9]/g, '');
      const named = squashed === exercise.id || plainName.indexOf(squashed) !== -1 || squashed.indexOf(exercise.id) !== -1;
      if (named) {
        return exercise;
      }
    }
    if (said.indexOf('sense') !== -1 || said.indexOf('ground') !== -1) {
      return exerciseById('senses');
    }
    if (said.indexOf('square') !== -1) {
      return exerciseById('box');
    }
    if (said.indexOf('slow') !== -1 || said.indexOf('pace') !== -1 || said.indexOf('breath') !== -1) {
      return exerciseById('paced');
    }
    return null;
  }

  function sessionsOf(records) {
    const sessions = withPrefix(records, SESSION_PREFIX);
    sessions.sort(byNewest);
    return sessions;
  }

  function byNewest(first, second) {
    return String(second.value.startedAt).localeCompare(String(first.value.startedAt));
  }

  /* ---------- Behaviour settings ---------- */

  // A setting's value as the person set it, else its default (the engine checks it is allowed).
  // MidasSettings and SETTINGS_CATALOGUE are the settings engine's, pasted above this block.
  function setting(records, key) {
    const values = MidasSettings.valuesFrom(SETTINGS_CATALOGUE, recordValue(records, SETTINGS_KEY));
    return values[key];
  }

  // The activity Start begins: exercise.default, or the last one done ("last")
  function startExercise(records) {
    const chosen = setting(records, 'exercise.default');
    const fixed = exerciseById(chosen);
    if (fixed) {
      return fixed;
    }
    const sessions = sessionsOf(records);
    const lastDone = sessions.length > 0 ? exerciseById(sessions[0].value.exercise) : null;
    return lastDone || exerciseById(DEFAULT_EXERCISE);
  }

  function roundSeconds(seconds) {
    return Math.round(seconds * 10) / 10;
  }

  function makeStep(word, line, pose, feel, seconds) {
    const ms = Math.round(seconds * 1000);
    return { word: word, line: line, pose: pose, feel: feel, seconds: roundSeconds(seconds), ms: ms };
  }

  // Box breathing walks the square's corners; every other breath grows and shrinks its shape
  function breathSteps(activity, factor) {
    const steps = [];
    activity.phases.forEach(function addPhase(phase, index) {
      const kind = phase[0];
      const word = (activity.words && activity.words[kind]) || PHASE_WORDS[kind];
      const pose = activity.visual === 'square' ? 'c' + index : PHASE_POSES[kind];
      steps.push(makeStep(word, '', pose, kind, phase[1] * factor));
    });
    return steps;
  }

  function guidedSteps(activity) {
    const steps = [];
    if (activity.pairs) {
      for (const pair of activity.pairs) {
        steps.push(makeStep(pair[0], pair[1], 'tight', 'tense', TENSE_SECONDS));
        steps.push(makeStep('Let Go', 'Feel the difference.', 'loose', 'release', RELEASE_SECONDS));
      }
      return steps;
    }
    if (activity.repeat) {
      for (const beat of activity.repeat) {
        steps.push(makeStep(beat[0], '', beat[1], beat[2], beat[3]));
      }
      return steps;
    }
    for (const step of activity.steps) {
      steps.push(makeStep(step[0], step[1], step[2], step[3], step[4]));
    }
    return steps;
  }

  // The categories game plays a different category each time (by how many were played before)
  function tapItems(records, activity) {
    const items = [];
    if (activity.items) {
      for (const item of activity.items) {
        items.push({ big: String(item[0]), word: item[1], count: item[0] });
      }
      return items;
    }
    let played = 0;
    for (const session of sessionsOf(records)) {
      if (session.value.exercise === activity.id) {
        played += 1;
      }
    }
    const category = activity.categories[played % activity.categories.length];
    for (const letter of activity.letters) {
      items.push({ big: letter, word: category, count: 1 });
    }
    return items;
  }

  // Everything the page needs to run one activity: steps with times, rounds, haptics and sound
  function sessionPlan(records, exerciseId) {
    const activity = exerciseById(exerciseId) || startExercise(records);
    const minutes = Number(setting(records, 'session.minutes')) || 3;
    const factor = PACE_FACTORS[setting(records, 'breath.pace')] || 1;
    const plan = {
      exercise: activity.id,
      name: activity.name,
      line: activity.line,
      kind: activity.kind,
      visual: activity.visual,
      minutes: minutes,
      haptics: setting(records, 'haptics.mode') !== 'off',
      sound: setting(records, 'sound.mode') === 'tones',
      holdNote: activity.holds ? HOLD_NOTE : activity.note || '',
      passes: activity.intro || PASSES_LINE,
      steps: [],
      items: [],
      rounds: 1,
      cycleMs: 0,
      totalMs: 0
    };
    if (activity.kind === 'taps') {
      plan.items = tapItems(records, activity);
      return plan;
    }
    const steps = activity.kind === 'breath' ? breathSteps(activity, factor) : guidedSteps(activity);
    let cycleMs = 0;
    for (const step of steps) {
      cycleMs += step.ms;
    }
    let rounds = 1;
    if (activity.kind === 'breath') {
      rounds = activity.rounds || Math.max(1, Math.round(minutes * 60000 / cycleMs));
    } else if (activity.repeatSeconds) {
      rounds = Math.max(1, Math.round(activity.repeatSeconds * 1000 / cycleMs));
    }
    plan.steps = steps;
    plan.cycleMs = cycleMs;
    plan.rounds = rounds;
    plan.totalMs = cycleMs * rounds;
    return plan;
  }

  // Where an activity is at elapsedMs: { round, index, phase (the step), phaseLeftMs, leftMs, done }
  function phaseAt(plan, elapsedMs) {
    if (!plan.steps || plan.steps.length === 0 || elapsedMs >= plan.totalMs) {
      return { done: true, leftMs: 0 };
    }
    const round = Math.floor(elapsedMs / plan.cycleMs);
    let inCycle = elapsedMs - round * plan.cycleMs;
    for (let index = 0; index < plan.steps.length; index += 1) {
      const step = plan.steps[index];
      if (inCycle < step.ms) {
        return { done: false, round: round, index: index, phase: step, phaseLeftMs: step.ms - inCycle, leftMs: plan.totalMs - elapsedMs };
      }
      inCycle -= step.ms;
    }
    return { done: true, leftMs: 0 };
  }

  /* ---------- Haptics (contract: docs/briefs/staging-round-2026-12-19.md section 3) ---------- */
  // Felt with eyes closed: In = quick light taps getting stronger; In Again = two firm taps;
  // Hold = one soft tap; Out = one medium tap, then slow taps fading; Tense = firm taps getting
  // stronger; Let Go = one soft tap; Butterfly = left light, right firm; a guided step = one soft tap.
  const IN_TAP_MS = 500;
  const OUT_TAP_MS = 1000;
  const TENSE_TAP_MS = 400;
  const MAX_HAPTIC_EVENTS = 1500;

  function risingTaps(startMs, ms, everyMs, style, from, to) {
    const taps = [];
    const count = Math.max(1, Math.floor(ms / everyMs));
    for (let tap = 0; tap < count; tap += 1) {
      const intensity = Math.round((from + (to - from) * tap / count) * 100) / 100;
      taps.push({ at: startMs + tap * everyMs, style: style, intensity: intensity });
    }
    return taps;
  }

  function tapsFor(step, startMs) {
    if (step.feel === 'in') {
      return risingTaps(startMs, step.ms, IN_TAP_MS, 'light', 0.3, 0.8);
    }
    if (step.feel === 'in2') {
      return [{ at: startMs, style: 'rigid', intensity: 0.8 }, { at: startMs + 200, style: 'rigid', intensity: 0.8 }];
    }
    if (step.feel === 'out') {
      const fading = risingTaps(startMs, step.ms, OUT_TAP_MS, 'soft', 0.5, 0.2);
      fading[0] = { at: startMs, style: 'medium', intensity: 0.7 };
      return fading;
    }
    if (step.feel === 'tense') {
      return risingTaps(startMs, step.ms, TENSE_TAP_MS, 'rigid', 0.4, 1);
    }
    if (step.feel === 'left') {
      return [{ at: startMs, style: 'light', intensity: 0.6 }];
    }
    if (step.feel === 'right') {
      return [{ at: startMs, style: 'medium', intensity: 0.9 }];
    }
    if (step.feel === 'medium') {
      return [{ at: startMs, style: 'medium', intensity: 0.8 }];
    }
    return [{ at: startMs, style: 'soft', intensity: 0.5 }];
  }

  // The pattern from fromMs to the end, its times from fromMs (a resume starts at 0 again)
  function hapticPattern(plan, fromMs) {
    const pattern = [];
    if (!plan.haptics || !plan.steps || plan.steps.length === 0) {
      return pattern;
    }
    let startMs = 0;
    for (let round = 0; round < plan.rounds; round += 1) {
      for (const step of plan.steps) {
        for (const tap of tapsFor(step, startMs)) {
          if (tap.at >= fromMs && pattern.length < MAX_HAPTIC_EVENTS) {
            tap.at = tap.at - fromMs;
            pattern.push(tap);
          }
        }
        startMs += step.ms;
      }
    }
    return pattern;
  }

  // One tap for a tap activity: medium when a new item starts, light otherwise
  function senseTap(newItem) {
    return [{ at: 0, style: newItem ? 'medium' : 'light', intensity: newItem ? 0.8 : 0.5 }];
  }

  /* ---------- Plans: one per action, named by the tool's verb ---------- */

  // start: the next open of the page starts this exercise (by voice: "I'm panicking")
  function start(records, input, now) {
    const words = input && (input.exercise || input.name);
    const exercise = words ? exerciseFromWords(words) : startExercise(records);
    if (!exercise) {
      return { refused: 'not-found', text: 'No Such Exercise' };
    }
    const value = { $type: SIDEKICK_ID + '.start', exercise: exercise.id, requestedAt: now };
    return { ops: [{ op: 'set', key: START_KEY, value: value }], text: 'Starting ' + exercise.name };
  }

  // A start asked for by voice that the page should run now, or null
  function pendingStart(records, now) {
    const asked = recordValue(records, START_KEY);
    if (!asked || !exerciseById(asked.exercise)) {
      return null;
    }
    const age = Date.parse(now) - Date.parse(asked.requestedAt);
    return age >= 0 && age <= START_FRESH_MS ? asked.exercise : null;
  }

  function ratingFrom(value) {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0 || number > 10) {
      return undefined;
    }
    return number;
  }

  // log: one exercise done. From the page: { exercise, seconds, startedAt }; by voice: { exercise,
  // minutes, rating }. The page's own session goes in at the end of the exercise.
  function log(records, input, now) {
    const exercise = exerciseFromWords(input && input.exercise) || startExercise(records);
    let seconds = Number(input && input.seconds);
    if (!Number.isFinite(seconds) || seconds <= 0) {
      const minutes = Number(input && input.minutes);
      seconds = Number.isFinite(minutes) && minutes > 0 ? minutes * 60 : sessionPlan(records, exercise.id).minutes * 60;
    }
    seconds = Math.min(Math.round(seconds), 4 * 3600);
    if (seconds < MIN_LOGGED_SECONDS) {
      return { refused: 'too-short', text: 'Too Short to Save' };
    }
    const rating = ratingFrom(input && input.rating);
    if (rating === undefined) {
      return { refused: 'rating', text: 'Say 0 to 10' };
    }
    const startedAt = typeof (input && input.startedAt) === 'string' && !Number.isNaN(Date.parse(input.startedAt)) ? input.startedAt : new Date(Date.parse(now) - seconds * 1000).toISOString();
    const value = { $type: SIDEKICK_ID + '.session', exercise: exercise.id, startedAt: startedAt, endedAt: now, seconds: seconds };
    if (rating !== null) {
      value.rating = rating;
    }
    const ops = [{ op: 'set', key: SESSION_PREFIX + makeId(now), value: value }];
    return { ops: ops, text: 'Saved ' + exercise.name };
  }

  // The session the input names: { key } from the page, else the latest
  function findSession(records, input) {
    const sessions = sessionsOf(records);
    if (input && typeof input.key === 'string' && input.key) {
      for (const session of sessions) {
        if (session.key === input.key) {
          return { session: session };
        }
      }
      return { refused: 'not-found', text: 'Not Found' };
    }
    if (sessions.length === 0) {
      return { refused: 'not-found', text: EMPTY_TEXT };
    }
    return { session: sessions[0] };
  }

  // rate: how tense after (0 calm, 10 worst) and an optional note, on a session (latest if none)
  function rate(records, input, now) {
    const found = findSession(records, input);
    if (!found.session) {
      return found;
    }
    const rating = ratingFrom(input && input.rating);
    if (rating === undefined) {
      return { refused: 'rating', text: 'Say 0 to 10' };
    }
    const hasNote = input && typeof input.note === 'string';
    if (rating === null && !hasNote) {
      return { refused: 'empty', text: 'Say 0 to 10' };
    }
    const value = copyJson(found.session.value);
    if (rating !== null) {
      value.rating = rating;
    }
    if (hasNote) {
      const note = cleanText(input.note, NOTE_MAX);
      if (note) {
        value.note = note;
      } else {
        delete value.note;
      }
    }
    const text = rating !== null ? 'Saved ' + rating : 'Saved Note';
    return { ops: [{ op: 'set', key: found.session.key, value: value }], text: text };
  }

  // remove: a session off the history (hidden, Undo brings it back); the latest when none named
  function remove(records, input, now) {
    const found = findSession(records, input);
    if (!found.session) {
      return found;
    }
    const session = found.session;
    const hiddenKey = HIDDEN_PREFIX + session.key.replace(':', '-');
    const hidden = { $type: SIDEKICK_ID + '.hidden', hiddenAt: now, key: session.key, value: copyJson(session.value) };
    const exercise = exerciseById(session.value.exercise);
    const name = exercise ? exercise.name : 'Session';
    return { ops: [{ op: 'set', key: hiddenKey, value: hidden }, { op: 'delete', key: session.key }], text: 'Removed ' + name };
  }

  // Every plan by verb: each is a voice tool (manifest.json agent.tools "<id>.<verb>") and a page action
  const PLANS = { start: start, log: log, rate: rate, remove: remove };

  /* ---------- What the page shows ---------- */

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function pad(number) {
    return number < 10 ? '0' + number : String(number);
  }

  function whenText(iso) {
    const date = new Date(iso);
    const hours = date.getHours();
    const twelve = hours % 12 === 0 ? 12 : hours % 12;
    const half = hours < 12 ? 'AM' : 'PM';
    return MONTHS[date.getMonth()] + ' ' + date.getDate() + ', ' + twelve + ':' + pad(date.getMinutes()) + ' ' + half;
  }

  function lengthText(seconds) {
    if (seconds < 60) {
      return seconds + ' sec';
    }
    return Math.round(seconds / 60) + ' min';
  }

  function sessionNote(value) {
    const parts = [whenText(value.startedAt), lengthText(value.seconds)];
    if (Number.isInteger(value.rating)) {
      parts.push(value.rating + '/10');
    }
    if (value.note) {
      parts.push(value.note);
    }
    return parts.join(' · ');
  }

  // rows: the history, newest first; start: what Start begins; exercises: every one, to pick
  function view(records, now) {
    const rows = [];
    for (const session of sessionsOf(records).slice(0, HISTORY_SHOWN)) {
      const exercise = exerciseById(session.value.exercise);
      rows.push({ key: session.key, title: exercise ? exercise.name : 'Session', note: sessionNote(session.value), late: false, actions: [{ action: 'remove', label: 'Remove', primary: false }] });
    }
    const exercises = [];
    for (const exercise of ACTIVITIES) {
      exercises.push({ id: exercise.id, group: exercise.group, name: exercise.name, line: exercise.line });
    }
    const first = startExercise(records);
    return {
      rows: rows,
      empty: EMPTY_TEXT,
      start: sessionPlan(records, first.id),
      exercises: exercises,
      groups: GROUPS,
      openStarts: setting(records, 'open.start') === 'last'
    };
  }

  /* ---------- The widget (docs/WIDGETS.md): small at least ---------- */

  // The glance the widget shows: the exercise Start begins and its length
  function glance(records, now) {
    const plan = sessionPlan(records, startExercise(records).id);
    const note = plan.kind === 'breath' ? plan.minutes + ' min · ' + plan.line : plan.line;
    return { $type: SIDEKICK_ID + '.glance', items: [{ title: plan.name.slice(0, 80), note: note.slice(0, 80) }] };
  }

  function widgetRecord() {
    const ink = { light: '#2B2723', dark: '#EFEAE3' };
    const soft = { light: '#6B635A', dark: '#A69D92' };
    const clay = { light: '#8A5A3C', dark: '#D9A77F' };
    const header = { hstack: [{ symbol: 'wind', color: clay, size: 13 }, { text: 'Grounding', style: 'caption', color: soft }], spacing: 4 };
    const title = { text: '$glance.items.0.title', style: 'headline', color: ink, lines: 2 };
    const note = { text: '$glance.items.0.note', style: 'caption', color: soft, lines: 1 };
    const button = { button: 'Start', icon: 'play.fill', color: clay, action: { open: true } };
    const empty = { text: 'Breathe', style: 'headline', color: ink, unless: '$glance.items' };
    return {
      version: WIDGET_VERSION,
      name: 'Grounding',
      tint: '#8A5A3C',
      background: { light: '#F4F1EC', dark: '#171513' },
      sources: { glance: { record: GLANCE_KEY } },
      small: { vstack: [header, { spacer: true }, title, empty, note, { spacer: true }, button], align: 'leading', spacing: 4 },
      medium: { hstack: [{ vstack: [header, { spacer: true }, title, empty, note], align: 'leading', spacing: 4 }, { spacer: true }, button], spacing: 8 }
    };
  }

  /* ---------- For jess: a short summary of the records ---------- */

  function context(records, now) {
    const sessions = sessionsOf(records);
    const recent = [];
    for (const session of sessions.slice(0, 10)) {
      const exercise = exerciseById(session.value.exercise);
      recent.push((exercise ? exercise.name : 'Session') + ' (' + sessionNote(session.value) + ')');
    }
    const names = [];
    for (const exercise of ACTIVITIES) {
      names.push(exercise.name);
    }
    return { exercises: names, startBegins: startExercise(records).name, recent: recent, count: sessions.length };
  }

  /* ---------- Applying ops (shared plumbing) ---------- */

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
  const SAMPLES = {
    now: '2026-12-19T18:00:00.000Z',
    records: [
      { key: 'session:a1', value: { $type: SIDEKICK_ID + '.session', exercise: 'box', startedAt: '2026-12-17T03:00:00.000Z', endedAt: '2026-12-17T03:03:00.000Z', seconds: 180, rating: 4 } },
      { key: 'session:a2', value: { $type: SIDEKICK_ID + '.session', exercise: 'sigh', startedAt: '2026-12-18T16:00:00.000Z', endedAt: '2026-12-18T16:02:00.000Z', seconds: 120 } },
      { key: 'session:a3', value: { $type: SIDEKICK_ID + '.session', exercise: 'senses', startedAt: '2026-12-16T09:00:00.000Z', endedAt: '2026-12-16T09:01:30.000Z', seconds: 90, rating: 2, note: 'Train' } },
      { key: 'start:self', value: { $type: SIDEKICK_ID + '.start', exercise: 'box', requestedAt: '2026-12-19T17:55:00.000Z' } }
    ],
    calls: [
      { tool: 'start', input: { exercise: '4-7-8' } },
      { tool: 'start', input: { exercise: null } },
      { tool: 'log', input: { exercise: 'cyclic sigh', minutes: 2, rating: 3 } },
      { tool: 'log', input: { exercise: null, minutes: null, rating: null } },
      { tool: 'rate', input: { rating: 2, note: null, key: null } },
      { tool: 'remove', input: { key: 'session:a1' } }
    ]
  };

  return {
    SIDEKICK_ID: SIDEKICK_ID,
    SESSION_PREFIX: SESSION_PREFIX,
    START_KEY: START_KEY,
    HIDDEN_PREFIX: HIDDEN_PREFIX,
    GLANCE_KEY: GLANCE_KEY,
    WIDGET_KEY: WIDGET_KEY,
    SETTINGS_KEY: SETTINGS_KEY,
    WIDGET_VERSION: WIDGET_VERSION,
    DAY_MS: DAY_MS,
    MIN_LOGGED_SECONDS: MIN_LOGGED_SECONDS,
    NOTE_MAX: NOTE_MAX,
    ACTIVITIES: ACTIVITIES,
    HOW: HOW,
    PLANS: PLANS,
    SAMPLES: SAMPLES,
    exerciseById: exerciseById,
    exerciseFromWords: exerciseFromWords,
    startExercise: startExercise,
    sessionPlan: sessionPlan,
    phaseAt: phaseAt,
    hapticPattern: hapticPattern,
    senseTap: senseTap,
    pendingStart: pendingStart,
    setting: setting,
    view: view,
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
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "grounding", catalogue: SETTINGS_CATALOGUE });

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
