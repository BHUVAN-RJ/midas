// Voice Notes tools: every action a person can take in this Sidekick, as functions jess (and later
// any outside agent) can call (jess router, founder 2026-10-21). manifest.json "agent" describes
// each tool; this file does the work. The shell runs it in JavaScriptCore and writes the ops it
// returns through RecordWriter; nothing here touches the store. Recording is not a tool: it needs
// the microphone on the phone (the Midas app records, founder 2026-11-28).
//
// The block between "copied from index.html" markers is the page's own code, character for
// character: the deploy gate refuses this file when it no longer appears in index.html.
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
var SETTINGS_CATALOGUE = {"entries":[{"key":"home","label":"Opens on (the list or Record)","type":"choice","part":"home","values":["list","record"],"default":"list"},{"key":"noteStyle","label":"Note shows (audio or text)","type":"choice","part":"note","values":["audio","text"],"default":"audio"},{"key":"titleFrom","label":"Title from (first words or date and time)","type":"choice","part":"titles","values":["words","date"],"default":"words"},{"key":"quality","label":"Recording quality (voice or music)","type":"choice","part":"recording","values":["voice","music"],"default":"voice"},{"key":"speed","label":"Playback speed","type":"choice","part":"playback","values":[0.5,0.75,1,1.25,1.5,1.75,2],"default":1},{"key":"skip","label":"Skip back and forward (seconds)","type":"choice","part":"playback","values":[5,10,15,30],"default":10},{"key":"deleted","label":"Deleted notes (keep 30 days or delete now)","type":"choice","part":"deleted","values":["keep30","now"],"default":"keep30"},{"key":"theme","label":"Appearance (light or dark)","type":"choice","part":"page","values":["auto","light","dark"],"default":"auto"},{"key":"accent","label":"Main colour (Record button, links)","type":"colour","part":"accent","default":"#F76B15"},{"key":"page.colour","label":"Background colour","type":"colour","part":"page","selector":":root","css":"--paper","default":"#FFFFFF","role":"background","darkDefault":"#000000"},{"key":"text.colour","label":"Text colour","type":"colour","part":"text","selector":":root","css":"--ink","default":"#1C1C1E","role":"text","darkDefault":"#F2F2F7","follows":"allText.colour"},{"key":"allText.colour","label":"All text colour","type":"colour","part":"all-text","selector":"body","css":["--ink","--ink2"],"default":"#1C1C1E","darkDefault":"#F2F2F7","role":"text"},{"key":"font.family","label":"Font","type":"font","part":"font","selector":"body","default":"system"},{"key":"text.weight","label":"Text weight (bold)","type":"weight","part":"text-weight","selector":"body, body *","default":"auto"},{"key":"page.size","label":"Size of everything on the page","type":"size","part":"page","selector":"#main","default":"m"},{"key":"title.colour","label":"Big title colour","type":"colour","part":"title","selector":".h1","css":"color","default":"#1C1C1E","role":"text","darkDefault":"#F2F2F7","follows":"allText.colour"},{"key":"title.size","label":"Big title size","type":"size","part":"title","selector":".h1","default":"m"},{"key":"title.weight","label":"Big title weight (bold)","type":"weight","part":"title","selector":".h1","default":"auto"},{"key":"title.show","label":"Big title","type":"show","part":"title","selector":".h1","default":true},{"key":"search.show","label":"Search box","type":"show","part":"search","selector":".search","default":true,"tools":["voice-notes.search"]},{"key":"noteNames.colour","label":"Note names colour","type":"colour","part":"note-names","selector":".note-row .t","css":"color","default":"#1C1C1E","role":"text","darkDefault":"#F2F2F7","follows":"allText.colour"},{"key":"rows.size","label":"Note rows size","type":"size","part":"rows","selector":".note-row","default":"m"},{"key":"help.show","label":"Help (?) button","type":"show","part":"help","selector":".help","default":true},{"key":"toast.colour","label":"Undo message colour","type":"colour","part":"toast","selector":":root","css":"--toast","default":"#1C1C1E"}]};
/* copied from index.html: end */

var MidasSidekickTools = (function createVoiceNotesTools() {
  'use strict';

  /* copied from index.html: begin */
var VoiceLogic = (function createVoiceLogic() {
  'use strict';

  const NOTE_PREFIX = 'voice:';
  const SETTINGS_KEY = 'settings:self';
  const WIDGET_KEY = 'widget:main';
  const KEEP_DAYS = 30;
  const DAY_MS = 86400000;
  // Founder, 2026-11-28: the title is the first few words said, plain (no model)
  const TITLE_WORDS = 6;
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const SKIPS = [5, 10, 15, 30];
  const ACCENTS = ['#F76B15', '#E5484D', '#2F6FEB', '#30A46C', '#1C1C1E'];
  // Founder picks, 2026-11-28: orange, skip 10 s, Apple-like list first
  const DEFAULT_SETTINGS = {
    home: 'list', noteStyle: 'audio', titleFrom: 'words', quality: 'voice', speed: 1, skip: 10,
    deleted: 'keep30', theme: 'auto', accent: '#F76B15'
  };
  const CHOICES = {
    home: ['list', 'record'],
    noteStyle: ['audio', 'text'],
    titleFrom: ['words', 'date'],
    quality: ['voice', 'music'],
    deleted: ['keep30', 'now'],
    theme: ['auto', 'light', 'dark']
  };
  const SETTING_FIELDS = ['home', 'noteStyle', 'titleFrom', 'quality', 'speed', 'skip', 'deleted', 'theme', 'accent'];

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /* ---------- Settings ---------- */

  function isAllowedSetting(field, value) {
    if (field === 'speed') {
      return SPEEDS.indexOf(value) !== -1;
    }
    if (field === 'skip') {
      return SKIPS.indexOf(value) !== -1;
    }
    if (field === 'accent') {
      return typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value);
    }
    const choices = CHOICES[field];
    return Array.isArray(choices) && choices.indexOf(value) !== -1;
  }

  function settingsFrom(value) {
    const settings = copyJson(DEFAULT_SETTINGS);
    if (!isPlainObject(value)) {
      return settings;
    }
    for (const field of SETTING_FIELDS) {
      if (isAllowedSetting(field, value[field])) {
        settings[field] = value[field];
      }
    }
    return settings;
  }

  // A setting said as text ("1.5", "10", "dark") → { value } or { problem }
  function settingValueFrom(field, text) {
    if (SETTING_FIELDS.indexOf(field) === -1) {
      return { problem: 'unknown-setting' };
    }
    const said = String(text == null ? '' : text).trim();
    let value = said;
    if (field === 'speed' || field === 'skip') {
      const numberText = said.replace(/[x×s]$/i, '').replace(/\s*(seconds?|secs?)$/i, '');
      value = Number(numberText);
    }
    if (field === 'accent') {
      value = said.toUpperCase();
    }
    if (!isAllowedSetting(field, value)) {
      return { problem: 'value-not-offered' };
    }
    return { value: value };
  }

  function settingsRecord(settings, existing, nowIso) {
    const record = isPlainObject(existing) ? copyJson(existing) : {};
    for (const field of SETTING_FIELDS) {
      record[field] = settings[field];
    }
    record.updatedAt = nowIso;
    return record;
  }

  /* ---------- Notes ---------- */

  function noteIdOf(key) {
    return key.slice(NOTE_PREFIX.length);
  }

  function compareNewestFirst(first, second) {
    if (first.note.recordedAt === second.note.recordedAt) {
      return first.id < second.id ? 1 : -1;
    }
    return first.note.recordedAt < second.note.recordedAt ? 1 : -1;
  }

  function compareDeletedLatestFirst(first, second) {
    return first.note.deletedAt < second.note.deletedAt ? 1 : -1;
  }

  // records: [{ key, value }] → [{ id, key, note }] newest first
  function notesFrom(records, wantDeleted) {
    const found = [];
    for (const record of records) {
      if (typeof record.key !== 'string' || record.key.indexOf(NOTE_PREFIX) !== 0 || !isPlainObject(record.value)) {
        continue;
      }
      if (typeof record.value.recordedAt !== 'string') {
        continue;
      }
      const isDeleted = typeof record.value.deletedAt === 'string';
      if (isDeleted !== wantDeleted) {
        continue;
      }
      found.push({ id: noteIdOf(record.key), key: record.key, note: record.value });
    }
    found.sort(wantDeleted ? compareDeletedLatestFirst : compareNewestFirst);
    return found;
  }

  function liveNotes(records) {
    return notesFrom(records, false);
  }

  function deletedNotes(records) {
    return notesFrom(records, true);
  }

  function findNote(list, id) {
    for (const item of list) {
      if (item.id === id) {
        return item;
      }
    }
    return null;
  }

  // The first words said, as a title: no punctuation at the ends, first letter capital
  function firstWords(transcript, count) {
    const words = String(transcript || '').trim().split(/\s+/);
    const kept = [];
    for (const word of words) {
      const cleaned = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}']+$/gu, '');
      if (cleaned !== '') {
        kept.push(cleaned);
      }
      if (kept.length === count) {
        break;
      }
    }
    if (kept.length === 0) {
      return '';
    }
    const joined = kept.join(' ');
    return joined.charAt(0).toUpperCase() + joined.slice(1);
  }

  function zoneOf(note, fallbackZone) {
    return typeof note.timeZone === 'string' && note.timeZone !== '' ? note.timeZone : fallbackZone;
  }

  function safeZone(timeZone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timeZone });
      return timeZone;
    } catch (error) {
      return 'UTC';
    }
  }

  // "Fri 28 Nov, 9:41 AM"
  function dateTitle(iso, timeZone) {
    const date = new Date(iso);
    const zone = safeZone(timeZone);
    const dayPart = date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: zone });
    const timePart = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
    return dayPart.replace(',', '') + ', ' + timePart;
  }

  function timeOfDay(iso, timeZone) {
    const date = new Date(iso);
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: safeZone(timeZone) });
  }

  // YYYY-MM-DD in a zone
  function dayKeyOf(iso, timeZone) {
    const date = new Date(iso);
    return date.toLocaleDateString('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: safeZone(timeZone) });
  }

  function displayTitle(note, settings, deviceZone) {
    if (note.named === true && typeof note.title === 'string' && note.title !== '') {
      return note.title;
    }
    const hasWords = note.transcriptStatus === 'done' && typeof note.transcript === 'string';
    if (settings.titleFrom === 'words' && hasWords) {
      const words = firstWords(note.transcript, TITLE_WORDS);
      if (words !== '') {
        return words;
      }
    }
    return dateTitle(note.recordedAt, zoneOf(note, deviceZone));
  }

  function formatLength(milliseconds) {
    const totalSeconds = Math.max(0, Math.floor((Number(milliseconds) || 0) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const paddedSeconds = seconds < 10 ? '0' + seconds : String(seconds);
    if (hours > 0) {
      const paddedMinutes = minutes < 10 ? '0' + minutes : String(minutes);
      return hours + ':' + paddedMinutes + ':' + paddedSeconds;
    }
    return minutes + ':' + paddedSeconds;
  }

  function speedLabel(speed) {
    return String(speed) + '×';
  }

  /* ---------- Search (VN-FIND-01): titles and transcripts, case and accent blind ---------- */

  function foldText(text) {
    const lower = String(text || '').toLowerCase();
    const decomposed = lower.normalize('NFD');
    return decomposed.replace(/[̀-ͯ]/g, '');
  }

  function segmentsOf(note) {
    return Array.isArray(note.segments) ? note.segments : [];
  }

  // The first line holding the words, or null
  function matchingSegment(note, query) {
    const folded = foldText(query).trim();
    if (folded === '') {
      return null;
    }
    for (const segment of segmentsOf(note)) {
      if (isPlainObject(segment) && foldText(segment.text).indexOf(folded) !== -1) {
        return segment;
      }
    }
    return null;
  }

  function transcriptExcerpt(note, query) {
    const transcript = String(note.transcript || '');
    const at = foldText(transcript).indexOf(foldText(query).trim());
    if (at === -1) {
      return null;
    }
    const start = Math.max(0, at - 40);
    const end = Math.min(transcript.length, at + 80);
    return (start > 0 ? '…' : '') + transcript.slice(start, end) + (end < transcript.length ? '…' : '');
  }

  // [{ id, key, note, line, t }] for notes whose title or transcript holds the words
  function searchNotes(records, query, settings, deviceZone) {
    const folded = foldText(query).trim();
    const results = [];
    if (folded === '') {
      return results;
    }
    for (const item of liveNotes(records)) {
      const segment = matchingSegment(item.note, query);
      const excerpt = segment ? segment.text : transcriptExcerpt(item.note, query);
      const titleHit = foldText(displayTitle(item.note, settings, deviceZone)).indexOf(folded) !== -1;
      if (!segment && !excerpt && !titleHit) {
        continue;
      }
      results.push({ id: item.id, key: item.key, note: item.note, line: excerpt, t: segment ? segment.t : null });
    }
    return results;
  }

  /* ---------- Changes ---------- */

  function newNoteValue(nowIso, timeZone) {
    return { recordedAt: nowIso, createdAt: nowIso, timeZone: timeZone, transcriptStatus: 'recording', durationMs: 0 };
  }

  // An empty title goes back to the automatic one
  function noteAfterRename(note, title, nowIso) {
    const renamed = copyJson(note);
    const cleaned = String(title == null ? '' : title).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (cleaned === '') {
      delete renamed.title;
      delete renamed.named;
    } else {
      renamed.title = cleaned;
      renamed.named = true;
    }
    renamed.updatedAt = nowIso;
    return renamed;
  }

  function noteAfterDelete(note, nowIso) {
    const deleted = copyJson(note);
    deleted.deletedAt = nowIso;
    deleted.updatedAt = nowIso;
    return deleted;
  }

  function noteAfterRestore(note, nowIso) {
    const restored = copyJson(note);
    delete restored.deletedAt;
    restored.updatedAt = nowIso;
    return restored;
  }

  // Notes in Recently Deleted for 30 days or more, removed when the page opens
  function expiredNotes(records, nowMs) {
    const expired = [];
    for (const item of deletedNotes(records)) {
      const deletedMs = Date.parse(item.note.deletedAt);
      if (!isNaN(deletedMs) && nowMs - deletedMs >= KEEP_DAYS * DAY_MS) {
        expired.push(item);
      }
    }
    return expired;
  }

  function daysLeft(note, nowMs) {
    const deletedMs = Date.parse(note.deletedAt);
    const left = KEEP_DAYS - Math.floor((nowMs - deletedMs) / DAY_MS);
    return Math.max(0, Math.min(KEEP_DAYS, left));
  }

  /* ---------- Widget (VN-OUT-01; docs/WIDGETS.md) ---------- */

  const WIDGET_BACKGROUND = { light: '#FFFFFF', dark: '#1C1C1E' };
  const WIDGET_MIC = { light: '#F76B15', dark: '#FF8A3D' };
  const WIDGET_INK = { light: '#1C1C1E', dark: '#F2F2F7' };
  const WIDGET_GREY = { light: '#8E8E93', dark: '#98989F' };

  function widgetLine(item, settings, deviceZone) {
    return {
      title: displayTitle(item.note, settings, deviceZone).slice(0, 80),
      meta: timeOfDay(item.note.recordedAt, zoneOf(item.note, deviceZone)) + ' · ' + formatLength(item.note.durationMs)
    };
  }

  function widgetRows(lines) {
    const rows = [];
    for (const line of lines) {
      rows.push({ vstack: [
        { text: line.title, style: 'headline', color: WIDGET_INK, lines: 1 },
        { text: line.meta, style: 'caption', color: WIDGET_GREY }
      ], spacing: 2, align: 'leading' });
    }
    if (rows.length === 0) {
      rows.push({ text: 'No Notes', style: 'headline', color: WIDGET_INK });
    }
    return rows;
  }

  // The latest two notes are written into the description (the shell has no "latest" source;
  // docs/primitives/voice-notes/shell/widget-gaps.md); version changes with them
  function widgetRecord(records, settings, deviceZone) {
    const latest = liveNotes(records).slice(0, 2);
    const lines = [];
    for (const item of latest) {
      lines.push(widgetLine(item, settings, deviceZone));
    }
    const mic = { symbol: 'mic.fill', color: WIDGET_MIC, size: 30 };
    const first = lines.length > 0 ? lines[0] : { title: 'No Notes', meta: '' };
    const smallParts = [mic, { spacer: true }, { text: first.title, style: 'headline', color: WIDGET_INK, lines: 2 }];
    if (first.meta !== '') {
      smallParts.push({ text: first.meta, style: 'caption', color: WIDGET_GREY });
    }
    const value = {
      name: 'Voice Notes',
      tint: '#F76B15',
      background: WIDGET_BACKGROUND,
      small: { vstack: smallParts, spacing: 4, align: 'leading' },
      medium: { hstack: [
        { symbol: 'mic.fill', color: WIDGET_MIC, size: 40 },
        { vstack: widgetRows(lines), spacing: 10, align: 'leading' },
        { spacer: true }
      ], spacing: 16 }
    };
    value.version = widgetVersion(value);
    return value;
  }

  // A short number from the description, so the page rewrites the widget only when it changed
  function widgetVersion(value) {
    const text = JSON.stringify(value);
    let hash = 7;
    for (let index = 0; index < text.length; index++) {
      hash = (hash * 31 + text.charCodeAt(index)) % 1000000007;
    }
    return hash;
  }

  return {
    NOTE_PREFIX: NOTE_PREFIX,
    SETTINGS_KEY: SETTINGS_KEY,
    WIDGET_KEY: WIDGET_KEY,
    KEEP_DAYS: KEEP_DAYS,
    TITLE_WORDS: TITLE_WORDS,
    SPEEDS: SPEEDS,
    SKIPS: SKIPS,
    ACCENTS: ACCENTS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    SETTING_FIELDS: SETTING_FIELDS,
    isAllowedSetting: isAllowedSetting,
    settingsFrom: settingsFrom,
    settingValueFrom: settingValueFrom,
    settingsRecord: settingsRecord,
    noteIdOf: noteIdOf,
    liveNotes: liveNotes,
    deletedNotes: deletedNotes,
    findNote: findNote,
    firstWords: firstWords,
    dateTitle: dateTitle,
    timeOfDay: timeOfDay,
    dayKeyOf: dayKeyOf,
    zoneOf: zoneOf,
    displayTitle: displayTitle,
    formatLength: formatLength,
    speedLabel: speedLabel,
    foldText: foldText,
    matchingSegment: matchingSegment,
    searchNotes: searchNotes,
    newNoteValue: newNoteValue,
    noteAfterRename: noteAfterRename,
    noteAfterDelete: noteAfterDelete,
    noteAfterRestore: noteAfterRestore,
    expiredNotes: expiredNotes,
    daysLeft: daysLeft,
    widgetRecord: widgetRecord
  };
})();
  /* copied from index.html: end */

  const Logic = VoiceLogic;
  const MAX_LIST = 50;
  const DEFAULT_LIST = 10;
  const MAX_TRANSCRIPT_TEXT = 4000;

  /* ======================================================================
     The tools. Each handler is (input, records, now) → { ops, result } or { refused, result }:
     input is the tool's arguments as manifest.json "agent" describes them; records are this
     Sidekick's records as [{ key, value }]; now is an ISO instant. ops are whole records to set
     or delete; nothing is written by a handler. A refusal changes nothing.
     ====================================================================== */

  function done(ops, text, extra) {
    const result = { text: text };
    if (extra) {
      for (const field of Object.keys(extra)) {
        result[field] = extra[field];
      }
    }
    return { ops: ops, result: result };
  }

  function refuse(reason, text) {
    return { refused: reason, result: { text: text } };
  }

  function setOp(key, value) {
    return { op: 'set', key: key, value: value };
  }

  function deleteOp(key) {
    return { op: 'delete', key: key };
  }

  function deviceTimeZone() {
    const options = Intl.DateTimeFormat().resolvedOptions();
    return options.timeZone || 'UTC';
  }

  function recordValue(records, key) {
    for (const record of records) {
      if (record.key === key) {
        return record.value;
      }
    }
    return null;
  }

  function settingsOf(records) {
    return Logic.settingsFrom(recordValue(records, Logic.SETTINGS_KEY));
  }

  // A note as jess reads it
  function summary(item, settings) {
    const zone = Logic.zoneOf(item.note, deviceTimeZone());
    return {
      id: item.id,
      title: Logic.displayTitle(item.note, settings, deviceTimeZone()),
      recordedAt: item.note.recordedAt,
      date: Logic.dateTitle(item.note.recordedAt, zone),
      length: Logic.formatLength(item.note.durationMs)
    };
  }

  // The note an id names, or the newest one when the id is null
  function pickNote(list, id) {
    if (typeof id === 'string' && id !== '') {
      return Logic.findNote(list, id);
    }
    return list.length > 0 ? list[0] : null;
  }

  /* ---------- Handlers ---------- */

  function listNotes(input, records) {
    const settings = settingsOf(records);
    let limit = DEFAULT_LIST;
    if (typeof input.limit === 'number' && input.limit >= 1) {
      limit = Math.min(MAX_LIST, Math.floor(input.limit));
    }
    const day = typeof input.day === 'string' && input.day !== '' ? input.day : null;
    if (day !== null && !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return refuse('day-not-offered', 'Say a day like 2026-11-28');
    }
    const found = [];
    for (const item of Logic.liveNotes(records)) {
      const zone = Logic.zoneOf(item.note, deviceTimeZone());
      if (day !== null && Logic.dayKeyOf(item.note.recordedAt, zone) !== day) {
        continue;
      }
      found.push(summary(item, settings));
      if (found.length === limit) {
        break;
      }
    }
    if (found.length === 0) {
      return done([], 'No Notes', { notes: [] });
    }
    return done([], found.length === 1 ? '1 note' : found.length + ' notes', { notes: found });
  }

  function searchNotes(input, records) {
    const settings = settingsOf(records);
    const query = typeof input.query === 'string' ? input.query : '';
    if (query.trim() === '') {
      return refuse('no-words', 'Say what to look for');
    }
    const results = Logic.searchNotes(records, query, settings, deviceTimeZone());
    const notes = [];
    for (const result of results) {
      const shown = summary(result, settings);
      shown.line = result.line;
      notes.push(shown);
    }
    if (notes.length === 0) {
      return done([], 'No Results', { notes: [] });
    }
    return done([], notes.length === 1 ? 'Found 1 note' : 'Found ' + notes.length + ' notes', { notes: notes });
  }

  function getNote(input, records) {
    const settings = settingsOf(records);
    const item = pickNote(Logic.liveNotes(records), input.id);
    if (!item) {
      return refuse('no-such-note', 'No such note');
    }
    const shown = summary(item, settings);
    const transcript = typeof item.note.transcript === 'string' ? item.note.transcript : '';
    shown.transcript = transcript.slice(0, MAX_TRANSCRIPT_TEXT);
    shown.transcriptCut = transcript.length > MAX_TRANSCRIPT_TEXT;
    const text = transcript === '' ? shown.title : shown.title + ': ' + shown.transcript;
    return done([], text, { note: shown });
  }

  function renameNote(input, records, now) {
    const settings = settingsOf(records);
    const item = pickNote(Logic.liveNotes(records), input.id);
    if (!item) {
      return refuse('no-such-note', 'No such note');
    }
    const renamed = Logic.noteAfterRename(item.note, input.title, now);
    const title = Logic.displayTitle(renamed, settings, deviceTimeZone());
    return done([setOp(item.key, renamed)], 'Renamed “' + title + '”', { id: item.id, title: title });
  }

  function deleteNote(input, records, now) {
    const settings = settingsOf(records);
    const item = pickNote(Logic.liveNotes(records), input.id);
    if (!item) {
      return refuse('no-such-note', 'No such note');
    }
    const title = Logic.displayTitle(item.note, settings, deviceTimeZone());
    if (settings.deleted === 'now') {
      return done([deleteOp(item.key)], 'Deleted “' + title + '”', { id: item.id });
    }
    const deleted = Logic.noteAfterDelete(item.note, now);
    return done([setOp(item.key, deleted)], 'Deleted “' + title + '”', { id: item.id });
  }

  function restoreNote(input, records, now) {
    const settings = settingsOf(records);
    const item = pickNote(Logic.deletedNotes(records), input.id);
    if (!item) {
      return refuse('no-such-note', 'Nothing in Recently Deleted');
    }
    const restored = Logic.noteAfterRestore(item.note, now);
    const title = Logic.displayTitle(restored, settings, deviceTimeZone());
    return done([setOp(item.key, restored)], 'Recovered “' + title + '”', { id: item.id });
  }

  function setSetting(input, records, now) {
    const parsed = Logic.settingValueFrom(input.field, input.value);
    if (parsed.problem) {
      return refuse(parsed.problem, 'Can’t set ' + String(input.field) + ' to ' + String(input.value));
    }
    const settings = settingsOf(records);
    settings[input.field] = parsed.value;
    const record = Logic.settingsRecord(settings, recordValue(records, Logic.SETTINGS_KEY), now);
    return done([setOp(Logic.SETTINGS_KEY, record)], 'Set ' + input.field + ' to ' + String(parsed.value), { field: input.field, value: parsed.value });
  }

  // What jess knows before choosing a tool: the newest notes and the settings that matter
  function buildContext(records) {
    const settings = settingsOf(records);
    const latest = [];
    const live = Logic.liveNotes(records);
    for (const item of live.slice(0, 5)) {
      latest.push(summary(item, settings));
    }
    return {
      notes: live.length,
      recentlyDeleted: Logic.deletedNotes(records).length,
      latest: latest,
      speed: Logic.speedLabel(settings.speed),
      skipSeconds: settings.skip,
      deleted: settings.deleted
    };
  }

  return {
    context: buildContext,
    handlers: {
      list: listNotes,
      search: searchNotes,
      get: getNote,
      rename: renameNote,
      delete: deleteNote,
      restore: restoreNote,
      set_setting: setSetting
    }
  };
})();

// The settings engine's set_setting, and "turned off" for a hidden feature's tool (repair lanes W5)
var VOICE_OWN_SET_SETTING = MidasSidekickTools.handlers.set_setting;
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "voice-notes", catalogue: SETTINGS_CATALOGUE, ownKeys: ["home","noteStyle","titleFrom","quality","speed","skip","deleted","theme","accent"] });
var VOICE_ENGINE_SET_SETTING = MidasSidekickTools.handlers.set_setting;

// A field neither Voice Notes nor the catalogue has goes to Voice Notes' own set_setting, which
// answers "unknown-setting" (the engine alone would say "nothing-to-change")
function setVoiceOrLookSetting(input, records, now) {
  var field = input && typeof input.field === 'string' ? input.field : input && input.key;
  if (MidasSettings.entryFor(SETTINGS_CATALOGUE, field) === null) {
    return VOICE_OWN_SET_SETTING(input, records, now);
  }
  return VOICE_ENGINE_SET_SETTING(input, records, now);
}
MidasSidekickTools.handlers.set_setting = setVoiceOrLookSetting;

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
