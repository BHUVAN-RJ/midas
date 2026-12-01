// Recipes tools: every action a person can take in this Sidekick, as functions jess (and later any
// outside agent) can call (jess router, founder 2026-10-21). manifest.json "agent" describes each
// tool; this file does the work. The shell runs it in JavaScriptCore and writes the ops it returns
// through RecordWriter; nothing here touches the store.
//
// The block between "copied from index.html" markers is the page's own code, character for
// character: the deploy gate refuses this file when it no longer appears in index.html, so a
// recipe saved by voice is written exactly as the page writes it. Change the page, then copy the
// block here again.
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
var SETTINGS_CATALOGUE = {"entries":[{"key":"page.colour","label":"Background colour","type":"colour","part":"page","selector":":root","css":"--bg","default":"#FFFFFF","role":"background","darkDefault":"#000000"},{"key":"greyText.colour","label":"Grey text colour (counts, labels, amounts)","type":"colour","part":"grey-text","selector":":root","css":"--ink2","default":"#6E6E73","role":"text","darkDefault":"#98989F","follows":"allText.colour"},{"key":"page.size","label":"Size of everything on the page","type":"size","part":"page","selector":"#main","default":"m"},{"key":"allText.colour","label":"All text colour","type":"colour","part":"all-text","selector":"body","css":["--ink","--ink2"],"default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text"},{"key":"font.family","label":"Font","type":"font","part":"font","selector":"body","default":"system"},{"key":"text.weight","label":"Text weight (bold)","type":"weight","part":"text-weight","selector":"body, body *","default":"auto"},{"key":"accent.colour","label":"Main button and link colour","type":"colour","part":"accent","selector":":root","css":"--accent","default":"#E8553D","darkDefault":"#FF6B52"},{"key":"accentText.colour","label":"Main button text colour","type":"colour","part":"accent","selector":":root","css":"--accent-ink","default":"#FFFFFF","darkDefault":"#000000"},{"key":"title.colour","label":"Big titles (Recipes, a recipe's name) colour","type":"colour","part":"title","selector":".title, .r-title","css":"color","default":"#1C1C1E","role":"text","darkDefault":"#F5F5F7","follows":"allText.colour"},{"key":"title.size","label":"Big titles (Recipes, a recipe's name) size","type":"size","part":"title","selector":".title, .r-title","default":"m"},{"key":"title.weight","label":"Big titles (Recipes, a recipe's name) weight (bold)","type":"weight","part":"title","selector":".title, .r-title","default":"auto"},{"key":"search.show","label":"Search box","type":"show","part":"search","selector":".search","default":true},{"key":"fields.colour","label":"Search box, fields and grey buttons colour","type":"colour","part":"fields","selector":":root","css":"--bg2","default":"#F2F2F4","darkDefault":"#1C1C1E"},{"key":"recipeNames.colour","label":"Recipe names in the list colour","type":"colour","part":"recipe-names","selector":".rows .row .t","css":"color","default":"#1C1C1E","role":"text","darkDefault":"#F5F5F7","follows":"allText.colour"},{"key":"recipeNames.size","label":"Recipe names in the list size","type":"size","part":"recipe-names","selector":".rows .row","default":"m"},{"key":"headings.size","label":"Headings (Ingredients, Steps, Notes) size","type":"size","part":"headings","selector":".h2, .sub, .lbl","default":"m"},{"key":"ingredients.size","label":"Ingredients size","type":"size","part":"ingredients","selector":".ing","default":"m"},{"key":"steps.colour","label":"Step cards colour","type":"colour","part":"steps","selector":":root","css":"--card","default":"#F7F7F8","darkDefault":"#1C1C1E"},{"key":"steps.size","label":"Step cards size","type":"size","part":"steps","selector":".cards","default":"m"},{"key":"timers.size","label":"Step timer buttons size","type":"size","part":"timers","selector":".timer","default":"m"},{"key":"notes.show","label":"Notes on a recipe","type":"show","part":"notes","selector":".notes, .h2:has(+ .notes)","default":true},{"key":"delete.colour","label":"Delete colour","type":"colour","part":"delete","selector":":root","css":"--danger","default":"#FF3B30"},{"key":"undoBar.colour","label":"Undo bar colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast","default":"#1C1C1E","darkDefault":"#F5F5F7"},{"key":"undoBar.textColour","label":"Undo bar text colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast-ink","default":"#FFFFFF","darkDefault":"#000000"}]};
/* copied from index.html: end */

var MidasSidekickTools = (function createRecipesTools() {
  'use strict';

  /* copied from index.html: begin */
var RecipesLogic = (function createRecipesLogic() {
  'use strict';

  // Record keys (docs/primitives/recipes/records.md)
  const RECIPE_PREFIX = 'recipe:';
  const GROCERY_PREFIX = 'grocery-add:';
  const TIMER_PREFIX = 'reminder:timer-';
  const RECENT_KEY = 'recent:main';
  const WIDGET_KEY = 'widget:main';
  const WIDGET_VERSION = 1;
  const TRASH_DAYS = 30;
  // An Add-to-Groceries hand-off older than this is cleared when Recipes opens (founder, 2026-11-30)
  const HANDOFF_DAYS = 30;
  const DAY_MS = 86400000;
  const MINUTE_MS = 60000;
  // A finished timer stays visible for an hour, then the page removes its record
  const TIMER_KEEP_MS = 3600000;
  const RECENT_LIMIT = 3;
  const NOTES_LIMIT = 120;
  // Agreed with the grocery agent, 2026-11-28 (grocery primitive records.md section 5)
  const GROCERY_UNITS = ['g', 'kg', 'ml', 'l', 'tsp', 'tbsp', 'cup', 'oz', 'lb', 'pack', 'can', 'bunch'];
  const GROCERY_ITEM_LIMIT = 200;
  // Unticked when Add to Groceries opens (RC-GROC-02); salt-and-pepper lines count as staples
  const STAPLES = ['salt', 'pepper', 'black pepper', 'olive oil', 'oil', 'water'];
  const FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875, '⅕': 0.2 };
  const FRACTION_CHARS = '½⅓⅔¼¾⅛⅜⅝⅞⅕';
  const NICE_FRACTIONS = [[0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾']];
  const UNIT_ALIASES = {
    cup: 'cup', cups: 'cup', c: 'cup',
    tablespoon: 'tbsp', tablespoons: 'tbsp', tbsp: 'tbsp', tbs: 'tbsp', tbl: 'tbsp',
    teaspoon: 'tsp', teaspoons: 'tsp', tsp: 'tsp',
    g: 'g', gram: 'g', grams: 'g', kg: 'kg', kilogram: 'kg', kilograms: 'kg',
    ml: 'ml', milliliter: 'ml', milliliters: 'ml', millilitre: 'ml', millilitres: 'ml',
    l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
    oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
    clove: 'clove', cloves: 'clove', can: 'can', cans: 'can', pinch: 'pinch', dash: 'dash',
    bunch: 'bunch', bunches: 'bunch', slice: 'slice', slices: 'slice', stick: 'stick', sticks: 'stick',
    pack: 'pack', packs: 'pack', packet: 'pack', packets: 'pack', sprig: 'sprig', sprigs: 'sprig'
  };
  // Counted things round to the nearest half when scaled ("1.33 eggs" is never shown)
  const COUNT_UNITS = ['', 'clove', 'can', 'slice', 'stick', 'bunch', 'pack', 'sprig'];
  const PLURAL_UNITS = ['cup', 'clove', 'can', 'slice', 'stick', 'pack', 'sprig', 'bunch'];
  const NEVER_SCALE_PATTERN = /\b(to taste|pinch|dash|for serving|for the pan|for greasing|as needed|for dusting|for garnish)\b/i;
  const TRAILING_NOTE_PATTERN = /\s+(to taste|for serving|for the pan|for greasing|for dusting|for garnish|as needed)\b/i;
  const NUMBER_SOURCE = '(\\d+\\s+\\d+\\/\\d+|\\d*\\s*[' + FRACTION_CHARS + ']|\\d+\\/\\d+|\\d+(?:\\.\\d+)?)';
  const LINE_PATTERN = new RegExp('^\\s*' + NUMBER_SOURCE + '(?:\\s*(?:-|–|to)\\s*' + NUMBER_SOURCE + ')?\\s*(.*)$', 'i');
  const STARTS_WITH_NUMBER = new RegExp('^' + NUMBER_SOURCE);
  // "bake 25-30 minutes", "1 hour", "45 sec": the lower end of a range is the timer
  const TIME_PATTERN = /(\d+)(?:\s*(?:-|–|to)\s*\d+)?\s*(minutes?|mins?|hours?|hrs?|seconds?|secs?)\b/gi;
  const INGREDIENT_HEADERS = /^(ingredients?)\s*:?$/i;
  const STEP_HEADERS = /^(method|directions|instructions|steps|preparation)\s*:?$/i;
  const WIDGET_TINT = '#E8553D';

  /* ---------- Small helpers ---------- */

  function copyJson(value) {
    if (value === null || value === undefined) {
      return value;
    }
    return JSON.parse(JSON.stringify(value));
  }

  function normalise(text) {
    const lower = String(text || '').toLowerCase();
    const decomposed = lower.normalize('NFD');
    return decomposed.replace(/[̀-ͯ]/g, '').trim();
  }

  function capitalise(text) {
    const value = String(text || '').trim();
    return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
  }

  function cleanLines(lines) {
    const kept = [];
    for (const line of Array.isArray(lines) ? lines : []) {
      const text = String(line === null || line === undefined ? '' : line).trim();
      if (text) {
        kept.push(text);
      }
    }
    return kept;
  }

  /* ---------- Ingredient lines (TECH.md 4) ---------- */

  function parseNumber(token) {
    const clean = String(token).trim();
    const mixed = clean.match(/^(\d+)\s+(\d+)\/(\d+)$/);
    if (mixed) {
      return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
    }
    const unicode = clean.match(/^(\d*)\s*([½⅓⅔¼¾⅛⅜⅝⅞⅕])$/);
    if (unicode) {
      const whole = unicode[1] ? Number(unicode[1]) : 0;
      return whole + FRACTIONS[unicode[2]];
    }
    const fraction = clean.match(/^(\d+)\/(\d+)$/);
    if (fraction) {
      return Number(fraction[1]) / Number(fraction[2]);
    }
    const plain = Number(clean);
    return isNaN(plain) ? null : plain;
  }

  // "2-3 cloves garlic, minced" -> { line, qty: 2, qtyMax: 3, unit: 'clove', name: 'garlic', note: 'minced' }
  function parseIngredient(line) {
    const text = String(line || '').trim();
    const result = { line: text };
    if (NEVER_SCALE_PATTERN.test(text)) {
      result.scale = false;
    }
    let rest = text;
    const numbered = text.match(LINE_PATTERN);
    if (numbered) {
      const qty = parseNumber(numbered[1]);
      if (qty !== null && qty > 0) {
        result.qty = qty;
      }
      if (numbered[2]) {
        const qtyMax = parseNumber(numbered[2]);
        if (qtyMax !== null && qtyMax > (result.qty || 0)) {
          result.qtyMax = qtyMax;
        }
      }
      rest = numbered[3];
      // "1 (14 oz) can tomatoes": the size in brackets is a note, the can is the unit
      const sized = rest.match(/^\(([^)]+)\)\s*(.*)$/);
      if (sized) {
        result.note = sized[1].trim();
        rest = sized[2];
      }
      const withUnit = rest.match(/^([A-Za-z]+)\.?\s+(.*)$/);
      if (withUnit && UNIT_ALIASES[withUnit[1].toLowerCase()]) {
        result.unit = UNIT_ALIASES[withUnit[1].toLowerCase()];
        rest = withUnit[2];
      }
      rest = rest.replace(/^of\s+/i, '');
    } else {
      // "Pinch of salt": the unit comes first, with no number
      const leading = rest.match(/^(pinch|dash)\s+of\s+(.*)$/i);
      if (leading) {
        result.unit = leading[1].toLowerCase();
        rest = leading[2];
      }
    }
    const commaAt = rest.indexOf(',');
    let name = commaAt >= 0 ? rest.slice(0, commaAt) : rest;
    let note = commaAt >= 0 ? rest.slice(commaAt + 1).trim() : '';
    const trailingAt = name.search(TRAILING_NOTE_PATTERN);
    if (trailingAt > 0) {
      const trailing = name.slice(trailingAt).trim();
      note = note ? trailing + ', ' + note : trailing;
      name = name.slice(0, trailingAt);
    }
    name = name.trim();
    if (name) {
      result.name = name;
    }
    if (note) {
      result.note = result.note ? result.note + ', ' + note : note;
    }
    return result;
  }

  function formatNumber(value) {
    const whole = Math.floor(value + 1e-9);
    const part = value - whole;
    if (part < 0.04) {
      return String(whole);
    }
    if (part > 0.96) {
      return String(whole + 1);
    }
    for (const nice of NICE_FRACTIONS) {
      if (Math.abs(part - nice[0]) < 0.04) {
        return (whole ? String(whole) : '') + nice[1];
      }
    }
    return String(Math.round(value * 10) / 10);
  }

  function roundCount(value) {
    const halves = Math.round(value * 2) / 2;
    return halves < 0.5 ? 0.5 : halves;
  }

  function unitLabel(unit, qty) {
    if (!unit) {
      return '';
    }
    const plural = qty > 1 && PLURAL_UNITS.indexOf(unit) !== -1;
    if (!plural) {
      return unit;
    }
    return unit === 'bunch' ? 'bunches' : unit + 's';
  }

  // The amount and the rest of the line at a scale factor. Units stay as written (founder,
  // 2026-11-28: metric and US conversion is a repair on request, blocks/recipe.md RC-REC-03).
  function shownIngredient(ingredient, factor) {
    const restText = ingredient.name ? ingredient.name + (ingredient.note ? ', ' + ingredient.note : '') : ingredient.line;
    if (typeof ingredient.qty !== 'number') {
      if (ingredient.unit === 'pinch' || ingredient.unit === 'dash') {
        return { amount: ingredient.unit, text: restText };
      }
      return { amount: '', text: ingredient.line };
    }
    const useFactor = ingredient.scale === false ? 1 : factor;
    const unit = ingredient.unit || '';
    let qty = ingredient.qty * useFactor;
    let qtyMax = typeof ingredient.qtyMax === 'number' ? ingredient.qtyMax * useFactor : null;
    if (useFactor !== 1 && COUNT_UNITS.indexOf(unit) !== -1) {
      qty = roundCount(qty);
      qtyMax = qtyMax === null ? null : roundCount(qtyMax);
    }
    const range = qtyMax === null ? formatNumber(qty) : formatNumber(qty) + '–' + formatNumber(qtyMax);
    const label = unitLabel(unit, qtyMax === null ? qty : qtyMax);
    return { amount: label ? range + ' ' + label : range, text: restText, qty: qty, qtyMax: qtyMax, unit: unit };
  }

  /* ---------- Step timers (RC-COOK-03) ---------- */

  function minutesFrom(value, unitWord) {
    const word = unitWord.toLowerCase();
    if (word.charAt(0) === 'h') {
      return value * 60;
    }
    if (word.charAt(0) === 's') {
      return Math.max(1, Math.round(value / 60));
    }
    return value;
  }

  // Every time said in a step: [{ minutes, said }]
  function stepTimes(text) {
    const times = [];
    const pattern = new RegExp(TIME_PATTERN.source, 'gi');
    let found = pattern.exec(String(text || ''));
    while (found !== null) {
      const minutes = minutesFrom(Number(found[1]), found[2]);
      if (minutes > 0 && minutes <= 24 * 60) {
        times.push({ minutes: minutes, said: found[0] });
      }
      found = pattern.exec(String(text || ''));
    }
    return times;
  }

  function timerLabel(minutes) {
    if (minutes < 60) {
      return minutes + ' min';
    }
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return hours + ' h' + (rest ? ' ' + rest + ' min' : '');
  }

  // The first word of the step, as the alarm's title: "Bake: Banana Bread"
  function timerTitle(recipeTitle, stepText) {
    const firstWord = String(stepText || '').trim().split(/[\s,;.]+/)[0] || 'Timer';
    return capitalise(firstWord.toLowerCase()) + ': ' + recipeTitle;
  }

  // The engine's reminder: record for a step timer (docs/NOTIFICATIONS.md 4.2). An alarm rings
  // through Silent and Focus (reminderType "alarm"; a Time Sensitive notification without AlarmKit).
  function timerRecord(recipeKey, recipe, stepIndex, minutes, nowMs, timeZone) {
    const step = recipe.steps[stepIndex];
    const notes = String(step.text).slice(0, NOTES_LIMIT);
    return {
      at: new Date(nowMs + minutes * MINUTE_MS).toISOString(),
      title: timerTitle(recipe.title, step.text).slice(0, 200),
      notes: notes,
      timeZone: timeZone,
      reminderType: 'alarm',
      recipe: recipeKey,
      step: step.id,
      minutes: minutes,
      createdAt: new Date(nowMs).toISOString()
    };
  }

  function timerKeyFor(recipeKey, stepId) {
    const recipeId = recipeKey.slice(RECIPE_PREFIX.length);
    return TIMER_PREFIX + recipeId + '-' + stepId;
  }

  // Timers done ringing more than an hour ago, and stopped ones, go
  function staleTimerKeys(timerRecords, nowMs) {
    const stale = [];
    for (const record of timerRecords) {
      const atMs = Date.parse(record.value.at);
      if (record.value.done === true || isNaN(atMs) || atMs + TIMER_KEEP_MS < nowMs) {
        stale.push(record.key);
      }
    }
    return stale;
  }

  /* ---------- Recipes ---------- */

  function makeId(nowMs, salt) {
    const random = Math.floor(Math.random() * 1e9).toString(36);
    return nowMs.toString(36) + (salt || '') + random;
  }

  function ingredientsFrom(lines, nowMs) {
    const ingredients = [];
    let section = null;
    let index = 0;
    for (const raw of cleanLines(lines)) {
      // A line ending in ":" ("For the sauce:") heads the lines under it
      if (/:$/.test(raw) && !STARTS_WITH_NUMBER.test(raw)) {
        section = raw.slice(0, -1).trim();
        continue;
      }
      const parsed = parseIngredient(raw);
      parsed.id = 'i' + makeId(nowMs, String(index));
      if (section) {
        parsed.section = section;
      }
      ingredients.push(parsed);
      index += 1;
    }
    return ingredients;
  }

  function stepsFrom(lines, nowMs) {
    const steps = [];
    let index = 0;
    for (const raw of cleanLines(lines)) {
      const text = raw.replace(/^\d+[.)]\s*/, '');
      steps.push({ id: 's' + makeId(nowMs, String(index)), text: text });
      index += 1;
    }
    return steps;
  }

  // A new recipe record from its parts; empty parts are left out (schemas refuse null)
  function newRecipe(parts, nowMs) {
    const nowIso = new Date(nowMs).toISOString();
    const recipe = {
      title: capitalise(parts.title) || 'Untitled',
      ingredients: ingredientsFrom(parts.ingredients, nowMs),
      steps: stepsFrom(parts.steps, nowMs),
      cookedCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    if (typeof parts.servings === 'number' && parts.servings >= 1) {
      recipe.servings = Math.round(parts.servings);
    }
    if (parts.notes && String(parts.notes).trim()) {
      recipe.notes = String(parts.notes).trim();
    }
    if (parts.source && parts.source.url) {
      recipe.source = { url: parts.source.url, site: parts.source.site || hostOf(parts.source.url) };
    }
    if (typeof parts.totalMin === 'number' && parts.totalMin > 0) {
      recipe.totalMin = Math.round(parts.totalMin);
    }
    recipe.importedFrom = parts.importedFrom || 'typed';
    return recipe;
  }

  function hostOf(url) {
    const withoutScheme = String(url).replace(/^https?:\/\//, '');
    return withoutScheme.split('/')[0].replace(/^www\./, '');
  }

  // Pasted text: the first line is the title; "Ingredients" and "Method" headers split the rest.
  // Without headers, a short line starting with a number or fraction is an ingredient.
  function splitPastedText(text) {
    const parts = { title: '', ingredients: [], steps: [], servings: null };
    let mode = null;
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      if (!line) {
        continue;
      }
      if (!parts.title) {
        parts.title = line;
        continue;
      }
      if (INGREDIENT_HEADERS.test(line)) {
        mode = 'ingredients';
        continue;
      }
      if (STEP_HEADERS.test(line)) {
        mode = 'steps';
        continue;
      }
      const servingsLine = line.match(/^(serves|servings|makes)\s*:?\s*(\d+)/i);
      if (servingsLine && parts.servings === null) {
        parts.servings = Number(servingsLine[2]);
        continue;
      }
      const looksLikeIngredient = STARTS_WITH_NUMBER.test(line) && line.length < 70 && !/^\d+[.)]\s/.test(line);
      if (mode === 'ingredients' || (mode === null && looksLikeIngredient)) {
        parts.ingredients.push(line);
      } else {
        parts.steps.push(line);
      }
    }
    return parts;
  }

  function isLive(recipe) {
    return recipe && !recipe.deletedAt;
  }

  // Every recipe not in the Trash, cooked lately first, then newest first (RC-LIB-02)
  function liveRecipes(recipeRecords) {
    const live = [];
    for (const record of recipeRecords) {
      if (isLive(record.value)) {
        live.push(record);
      }
    }
    live.sort(compareCookedLately);
    return live;
  }

  function compareCookedLately(left, right) {
    const leftCooked = Date.parse(left.value.lastCookedAt || '') || 0;
    const rightCooked = Date.parse(right.value.lastCookedAt || '') || 0;
    if (leftCooked !== rightCooked) {
      return rightCooked - leftCooked;
    }
    const leftMade = Date.parse(left.value.createdAt || '') || 0;
    const rightMade = Date.parse(right.value.createdAt || '') || 0;
    return rightMade - leftMade;
  }

  function trashedRecipes(recipeRecords) {
    const trashed = [];
    for (const record of recipeRecords) {
      if (record.value && record.value.deletedAt) {
        trashed.push(record);
      }
    }
    return trashed;
  }

  // In the Trash for more than 30 days: removed when the page opens
  function expiredTrashKeys(recipeRecords, nowMs) {
    const expired = [];
    for (const record of trashedRecipes(recipeRecords)) {
      const deletedMs = Date.parse(record.value.deletedAt);
      if (!isNaN(deletedMs) && deletedMs + TRASH_DAYS * DAY_MS < nowMs) {
        expired.push(record.key);
      }
    }
    return expired;
  }

  // Add-to-Groceries hand-offs made more than 30 days ago, by their own createdAt: cleared when
  // the page opens (founder, 2026-11-30). A hand-off with no readable createdAt is kept.
  function expiredHandoffKeys(groceryRecords, nowMs) {
    const expired = [];
    for (const record of Array.isArray(groceryRecords) ? groceryRecords : []) {
      const isHandoff = typeof record.key === 'string' && record.key.indexOf(GROCERY_PREFIX) === 0;
      if (!isHandoff || !record.value) {
        continue;
      }
      const createdMs = Date.parse(record.value.createdAt);
      if (!isNaN(createdMs) && createdMs + HANDOFF_DAYS * DAY_MS < nowMs) {
        expired.push(record.key);
      }
    }
    return expired;
  }

  // Search over title, site, notes and every ingredient line (RC-LIB-03)
  function matchesSearch(recipe, query) {
    const wanted = normalise(query);
    if (!wanted) {
      return true;
    }
    const haystack = [recipe.title, recipe.source ? recipe.source.site : '', recipe.notes || ''];
    for (const ingredient of recipe.ingredients || []) {
      haystack.push(ingredient.line);
    }
    return normalise(haystack.join(' ')).indexOf(wanted) !== -1;
  }

  function searchRecipes(recipeRecords, query) {
    const found = [];
    for (const record of liveRecipes(recipeRecords)) {
      if (matchesSearch(record.value, query)) {
        found.push(record);
      }
    }
    return found;
  }

  // The one recipe a title names: an exact title first, else the only title containing it
  function recipeNamed(recipeRecords, title) {
    const wanted = normalise(title);
    if (!wanted) {
      return { problem: 'no-title' };
    }
    const containing = [];
    for (const record of recipeRecords) {
      const have = normalise(record.value.title);
      if (have === wanted) {
        return { record: record };
      }
      if (have.indexOf(wanted) !== -1) {
        containing.push(record);
      }
    }
    if (containing.length === 1) {
      return { record: containing[0] };
    }
    return { problem: containing.length === 0 ? 'not-found' : 'ambiguous', matches: containing };
  }

  function sameSource(left, right) {
    return Boolean(left.source && right.source && left.source.url && left.source.url === right.source.url);
  }

  // A saved recipe with the same link or title (RC-ADD-08)
  function duplicateOf(recipeRecords, recipe) {
    for (const record of liveRecipes(recipeRecords)) {
      if (sameSource(record.value, recipe) || normalise(record.value.title) === normalise(recipe.title)) {
        return record;
      }
    }
    return null;
  }

  function scaleFactor(recipe, servingsShown) {
    if (typeof recipe.servings !== 'number' || recipe.servings < 1 || typeof servingsShown !== 'number') {
      return 1;
    }
    return servingsShown / recipe.servings;
  }

  function servingsLabel(recipe, count) {
    if (recipe.yieldText) {
      return count + ' ' + recipe.yieldText;
    }
    return count === 1 ? '1 serving' : count + ' servings';
  }

  function afterCooked(recipe, nowIso) {
    const updated = copyJson(recipe);
    updated.cookedCount = (typeof recipe.cookedCount === 'number' ? recipe.cookedCount : 0) + 1;
    updated.lastCookedAt = nowIso;
    updated.updatedAt = nowIso;
    return updated;
  }

  function afterDelete(recipe, nowIso) {
    const updated = copyJson(recipe);
    updated.deletedAt = nowIso;
    return updated;
  }

  function afterRestore(recipe, nowIso) {
    const updated = copyJson(recipe);
    delete updated.deletedAt;
    updated.updatedAt = nowIso;
    return updated;
  }

  function metaText(recipe) {
    const parts = [];
    if (recipe.source && recipe.source.site) {
      parts.push(recipe.source.site);
    }
    if (typeof recipe.totalMin === 'number') {
      parts.push(timerLabel(recipe.totalMin));
    }
    if (recipe.cookedCount) {
      parts.push(recipe.cookedCount === 1 ? 'Cooked once' : 'Cooked ' + recipe.cookedCount + ' times');
    }
    return parts.join(' · ');
  }

  /* ---------- Add to Groceries (RC-GROC) ---------- */

  function singular(word) {
    return word.replace(/(es|s)$/i, '');
  }

  function isStaple(ingredient) {
    const name = normalise(ingredient.name || ingredient.line);
    const parts = name.split(/\s+and\s+|\s*&\s*/);
    for (const part of parts) {
      let matched = false;
      for (const staple of STAPLES) {
        if (part === staple || singular(part) === singular(staple)) {
          matched = true;
        }
      }
      if (!matched) {
        return false;
      }
    }
    return true;
  }

  // Canned and jarred tomato things are pantry, not produce: checked first
  const AISLES = [
    ['pantry', /\b(crushed tomatoes|diced tomatoes|canned tomatoes|tomato sauce|tomato paste|tinned|canned)\b/i],
    ['produce', /\b(onions?|garlic|lemons?|limes?|tomato(es)?|basil|bananas?|cilantro|parsley|ginger|spinach|potato(es)?|peppers?|cabbage|apples?|carrots?|celery|herbs?|avocados?|lettuce|cucumbers?|mushrooms?|scallions?|shallots?)\b/i],
    ['dairy', /\b(milk|butter|cheese|ricotta|eggs?|cream|yogurt|yoghurt|parmesan|mozzarella|ghee|cheddar|feta)\b/i],
    ['meat', /\b(chicken|beef|pork|sausages?|bacon|fish|salmon|turkey|lamb|shrimp|prawns?|tuna)\b/i],
    ['bakery', /\b(bread|tortillas?|buns?|pita|baguette)\b/i],
    ['frozen', /\bfrozen\b/i],
    ['pantry', /\b(flour|sugar|salt|oil|rice|pasta|spaghetti|noodles|oats|raisins|vanilla|baking|cumin|paprika|oregano|masala|chili|flakes|powder|stock|broth|vinegar|honey|beans|lentils|soy sauce|crushed tomatoes|tomato sauce|tomato paste|nuts?|seeds?)\b/i]
  ];

  function aisleFor(name) {
    for (const aisle of AISLES) {
      if (aisle[1].test(name)) {
        return aisle[0];
      }
    }
    return 'other';
  }

  // One grocery item as agreed: name first, the amount scaled, ranges as their upper bound,
  // the original line kept
  function groceryItem(ingredient, factor) {
    const shown = shownIngredient(ingredient, factor);
    const item = { name: capitalise(ingredient.name || ingredient.line).slice(0, 200) };
    if (typeof shown.qty === 'number') {
      const qty = shown.qtyMax === null || shown.qtyMax === undefined ? shown.qty : shown.qtyMax;
      item.qty = Math.round(qty * 100) / 100;
      if (shown.unit) {
        item.unit = GROCERY_UNITS.indexOf(shown.unit) !== -1 ? shown.unit : shown.unit.slice(0, 20);
      }
    } else if (ingredient.unit === 'pinch' || ingredient.unit === 'dash') {
      item.unit = ingredient.unit;
    }
    if (ingredient.note) {
      item.note = String(ingredient.note).slice(0, 500);
    }
    item.line = ingredient.line;
    item.aisle = aisleFor(ingredient.name || ingredient.line);
    return item;
  }

  // Which ingredients start ticked: all but the staples
  function startingTicks(recipe) {
    const ticks = {};
    for (const ingredient of recipe.ingredients || []) {
      ticks[ingredient.id] = !isStaple(ingredient);
    }
    return ticks;
  }

  // The hand-off record Grocery reads (records.md 2), or null when nothing is ticked
  function groceryAddRecord(recipeKey, recipe, ticks, factor, nowIso) {
    const items = [];
    for (const ingredient of recipe.ingredients || []) {
      if (ticks[ingredient.id] && items.length < GROCERY_ITEM_LIMIT) {
        items.push(groceryItem(ingredient, factor));
      }
    }
    if (items.length === 0) {
      return null;
    }
    return {
      items: items,
      source: { kind: 'recipe', id: recipeKey, title: recipe.title },
      createdAt: nowIso
    };
  }

  // Ticks for a tool call: everything except the names said to skip and the staples
  function ticksSkipping(recipe, skipNames) {
    const ticks = startingTicks(recipe);
    const skips = [];
    for (const name of Array.isArray(skipNames) ? skipNames : []) {
      skips.push(singular(normalise(name)));
    }
    for (const ingredient of recipe.ingredients || []) {
      const have = singular(normalise(ingredient.name || ingredient.line));
      for (const skip of skips) {
        if (skip && (have === skip || have.indexOf(skip) !== -1)) {
          ticks[ingredient.id] = false;
        }
      }
    }
    return ticks;
  }

  /* ---------- Widget (recipe.md 5) ---------- */

  // Up to three recipes cooked lately, for the widget's resting look
  function recentRecord(recipeRecords) {
    const items = [];
    for (const record of liveRecipes(recipeRecords)) {
      if (items.length >= RECENT_LIMIT) {
        break;
      }
      items.push({ title: record.value.title });
    }
    return { items: items };
  }

  // One glance: "how long is left on my timer?", else the recipes cooked lately
  function widgetRecord() {
    const header = function headerFor(symbol, words) {
      return { hstack: [{ symbol: symbol, color: 'accent', size: 13 }, { text: words, style: 'caption', color: 'secondary' }], spacing: 4 };
    };
    const timerLook = function timerLookFor(lines) {
      return {
        vstack: [header('timer', 'Timer'), { timer: '$timers.next.at', style: 'countdown', font: 'number' }, { text: '$timers.next.title', style: 'caption', lines: lines }],
        align: 'leading', spacing: 4, if: '$timers.next'
      };
    };
    const restingLook = function restingLookFor(limit) {
      return {
        vstack: [header('fork.knife', 'Recipes'), { list: '$recent.items', limit: limit, row: { text: '$item.title', style: 'body', lines: 1 }, empty: 'No Recipes' }],
        align: 'leading', spacing: 6, unless: '$timers.next'
      };
    };
    return {
      version: WIDGET_VERSION,
      name: 'Recipes',
      tint: WIDGET_TINT,
      sources: {
        timers: { records: 'reminder:', when: 'today', where: { $type: 'recipes.timer' } },
        recent: { record: RECENT_KEY }
      },
      small: { vstack: [timerLook(2), restingLook(3)], align: 'leading' },
      medium: { vstack: [timerLook(1), restingLook(3)], align: 'leading' }
    };
  }

  function sameWidget(existing, wanted) {
    return Boolean(existing) && existing.version === wanted.version;
  }

  return {
    RECIPE_PREFIX: RECIPE_PREFIX,
    GROCERY_PREFIX: GROCERY_PREFIX,
    TIMER_PREFIX: TIMER_PREFIX,
    RECENT_KEY: RECENT_KEY,
    WIDGET_KEY: WIDGET_KEY,
    STAPLES: STAPLES,
    copyJson: copyJson,
    normalise: normalise,
    parseIngredient: parseIngredient,
    formatNumber: formatNumber,
    shownIngredient: shownIngredient,
    stepTimes: stepTimes,
    timerLabel: timerLabel,
    timerRecord: timerRecord,
    timerKeyFor: timerKeyFor,
    staleTimerKeys: staleTimerKeys,
    makeId: makeId,
    newRecipe: newRecipe,
    ingredientsFrom: ingredientsFrom,
    stepsFrom: stepsFrom,
    splitPastedText: splitPastedText,
    liveRecipes: liveRecipes,
    trashedRecipes: trashedRecipes,
    expiredTrashKeys: expiredTrashKeys,
    expiredHandoffKeys: expiredHandoffKeys,
    searchRecipes: searchRecipes,
    recipeNamed: recipeNamed,
    duplicateOf: duplicateOf,
    scaleFactor: scaleFactor,
    servingsLabel: servingsLabel,
    afterCooked: afterCooked,
    afterDelete: afterDelete,
    afterRestore: afterRestore,
    metaText: metaText,
    isStaple: isStaple,
    aisleFor: aisleFor,
    groceryItem: groceryItem,
    startingTicks: startingTicks,
    groceryAddRecord: groceryAddRecord,
    ticksSkipping: ticksSkipping,
    recentRecord: recentRecord,
    widgetRecord: widgetRecord,
    sameWidget: sameWidget
  };
})();
/* copied from index.html: end */

  const Logic = RecipesLogic;
  const DELETE_MARK = 'delete';

  /* ======================================================================
     The tools. Each handler is (input, records, now) → { ops, result } or { refused, result }:
     input is the tool's arguments as manifest.json "agent" describes them; records are this
     Sidekick's records as [{ key, value }]; now is an ISO instant. ops are whole records to set
     (and, for a stopped timer, a record to delete); nothing is written by a handler. A refusal
     changes nothing.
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
    return { op: DELETE_MARK, key: key };
  }

  function deviceTimeZone() {
    const options = Intl.DateTimeFormat().resolvedOptions();
    return options.timeZone || 'UTC';
  }

  /* ---------- Reading the records ---------- */

  function recordsWithPrefix(records, prefix) {
    const found = [];
    for (const record of records) {
      if (record.key.indexOf(prefix) === 0) {
        found.push(record);
      }
    }
    return found;
  }

  function liveOf(records) {
    return Logic.liveRecipes(recordsWithPrefix(records, Logic.RECIPE_PREFIX));
  }

  function trashOf(records) {
    return Logic.trashedRecipes(recordsWithPrefix(records, Logic.RECIPE_PREFIX));
  }

  // The one recipe the user named, or a refusal saying why not
  function namedRecipe(candidates, title) {
    const found = Logic.recipeNamed(candidates, title);
    if (found.record) {
      return found;
    }
    if (found.problem === 'ambiguous') {
      const titles = [];
      for (const record of found.matches.slice(0, 5)) {
        titles.push(record.value.title);
      }
      return { refusal: refuse('ambiguous', 'Which one: ' + titles.join(', ') + '?') };
    }
    return { refusal: refuse('not-found', 'No recipe called ' + String(title || '').trim()) };
  }

  // The page's servings stepper: never below 1; a recipe without servings is not scaled
  function factorFor(recipe, servings) {
    if (typeof servings !== 'number' || servings < 1) {
      return 1;
    }
    return Logic.scaleFactor(recipe, Math.round(servings));
  }

  function ingredientLines(recipe, factor) {
    const lines = [];
    for (const ingredient of recipe.ingredients || []) {
      const shown = Logic.shownIngredient(ingredient, factor);
      lines.push(shown.amount ? shown.amount + ' ' + shown.text : shown.text);
    }
    return lines;
  }

  function stepLines(recipe) {
    const lines = [];
    const steps = recipe.steps || [];
    for (let index = 0; index < steps.length; index += 1) {
      lines.push((index + 1) + '. ' + steps[index].text);
    }
    return lines;
  }

  function stepAt(recipe, stepNumber) {
    const steps = recipe.steps || [];
    if (typeof stepNumber !== 'number' || stepNumber < 1 || stepNumber > steps.length) {
      return null;
    }
    return Math.floor(stepNumber) - 1;
  }

  /* ---------- Handlers ---------- */

  // The page's Paste Text / Type It and Save (save-draft)
  function addRecipe(input, records, now) {
    const nowMs = Date.parse(now);
    const title = String(input.title || '').trim();
    if (!title) {
      return refuse('no-title', 'Say the recipe’s name');
    }
    const parts = {
      title: title,
      ingredients: input.ingredients,
      steps: input.steps,
      servings: input.servings,
      notes: input.notes,
      importedFrom: 'agent'
    };
    const value = Logic.newRecipe(parts, nowMs);
    const key = Logic.RECIPE_PREFIX + Logic.makeId(nowMs, '');
    const ops = [setOp(key, value)];
    const recipeRecords = recordsWithPrefix(records, Logic.RECIPE_PREFIX).concat([{ key: key, value: value }]);
    ops.push(setOp(Logic.RECENT_KEY, Logic.recentRecord(recipeRecords)));
    return done(ops, 'Saved ' + value.title, { key: key });
  }

  // The page's search box
  function findRecipes(input, records) {
    const found = Logic.searchRecipes(recordsWithPrefix(records, Logic.RECIPE_PREFIX), input.query);
    const titles = [];
    for (const record of found) {
      titles.push(record.value.title);
    }
    if (titles.length === 0) {
      return done([], 'No Matches', { titles: titles });
    }
    return done([], titles.join(', '), { titles: titles });
  }

  // Opening a recipe and the servings stepper
  function showRecipe(input, records) {
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const recipe = named.record.value;
    const factor = factorFor(recipe, input.servings);
    const ingredients = ingredientLines(recipe, factor);
    const steps = stepLines(recipe);
    const servings = factor === 1 ? recipe.servings : Math.round(input.servings);
    const text = recipe.title + '\n' + ingredients.join('\n') + '\n\n' + steps.join('\n');
    return done([], text, { title: recipe.title, servings: servings === undefined ? null : servings, ingredients: ingredients, steps: steps });
  }

  // The page's Edit → Save; ingredient and step ids are kept by position, as on the page
  function editRecipe(input, records, now) {
    const nowMs = Date.parse(now);
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const value = Logic.copyJson(named.record.value);
    if (typeof input.newTitle === 'string' && input.newTitle.trim()) {
      value.title = input.newTitle.trim().slice(0, 200);
    }
    if (typeof input.servings === 'number' && input.servings >= 1) {
      value.servings = Math.round(input.servings);
    }
    if (typeof input.notes === 'string') {
      if (input.notes.trim()) {
        value.notes = input.notes.trim();
      } else {
        delete value.notes;
      }
    }
    if (Array.isArray(input.ingredients)) {
      const fresh = Logic.ingredientsFrom(input.ingredients, nowMs);
      for (let index = 0; index < fresh.length; index += 1) {
        const before = (value.ingredients || [])[index];
        if (before && before.id) {
          fresh[index].id = before.id;
        }
      }
      value.ingredients = fresh;
    }
    if (Array.isArray(input.steps)) {
      const fresh = Logic.stepsFrom(input.steps, nowMs);
      for (let index = 0; index < fresh.length; index += 1) {
        const before = (value.steps || [])[index];
        if (before && before.id) {
          fresh[index].id = before.id;
        }
      }
      value.steps = fresh;
    }
    value.updatedAt = new Date(nowMs).toISOString();
    const recipeRecords = replaced(recordsWithPrefix(records, Logic.RECIPE_PREFIX), named.record.key, value);
    return done([setOp(named.record.key, value), setOp(Logic.RECENT_KEY, Logic.recentRecord(recipeRecords))], 'Changed ' + value.title);
  }

  function replaced(recipeRecords, key, value) {
    const updated = [];
    for (const record of recipeRecords) {
      updated.push(record.key === key ? { key: key, value: value } : record);
    }
    return updated;
  }

  function deleteRecipe(input, records, now) {
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const value = Logic.afterDelete(named.record.value, now);
    const recipeRecords = replaced(recordsWithPrefix(records, Logic.RECIPE_PREFIX), named.record.key, value);
    return done([setOp(named.record.key, value), setOp(Logic.RECENT_KEY, Logic.recentRecord(recipeRecords))], 'Deleted ' + value.title);
  }

  function restoreRecipe(input, records, now) {
    const named = namedRecipe(trashOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const value = Logic.afterRestore(named.record.value, now);
    const recipeRecords = replaced(recordsWithPrefix(records, Logic.RECIPE_PREFIX), named.record.key, value);
    return done([setOp(named.record.key, value), setOp(Logic.RECENT_KEY, Logic.recentRecord(recipeRecords))], 'Restored ' + value.title);
  }

  function markCooked(input, records, now) {
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const value = Logic.afterCooked(named.record.value, now);
    const recipeRecords = replaced(recordsWithPrefix(records, Logic.RECIPE_PREFIX), named.record.key, value);
    return done([setOp(named.record.key, value), setOp(Logic.RECENT_KEY, Logic.recentRecord(recipeRecords))], 'Cooked ' + value.title);
  }

  // The page's Add to Groceries sheet: staples and what the user has are left unticked
  function addToGroceries(input, records, now) {
    const nowMs = Date.parse(now);
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const recipe = named.record.value;
    const ticks = Logic.ticksSkipping(recipe, input.skip);
    const value = Logic.groceryAddRecord(named.record.key, recipe, ticks, factorFor(recipe, input.servings), new Date(nowMs).toISOString());
    if (value === null) {
      return refuse('nothing-to-add', 'Nothing to add');
    }
    const key = Logic.GROCERY_PREFIX + Logic.makeId(nowMs, '');
    return done([setOp(key, value)], 'Added ' + value.items.length + ' to Groceries', { key: key, count: value.items.length });
  }

  // A step's timer button
  function startTimer(input, records, now) {
    const nowMs = Date.parse(now);
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const recipe = named.record.value;
    const stepIndex = stepAt(recipe, input.step);
    if (stepIndex === null) {
      return refuse('no-step', recipe.title + ' has ' + (recipe.steps || []).length + ' steps');
    }
    let minutes = typeof input.minutes === 'number' ? Math.round(input.minutes) : null;
    if (minutes === null) {
      const times = Logic.stepTimes(recipe.steps[stepIndex].text);
      minutes = times.length > 0 ? times[0].minutes : null;
    }
    if (minutes === null || minutes < 1 || minutes > 1440) {
      return refuse('no-time', 'How many minutes?');
    }
    const value = Logic.timerRecord(named.record.key, recipe, stepIndex, minutes, nowMs, deviceTimeZone());
    const key = Logic.timerKeyFor(named.record.key, recipe.steps[stepIndex].id);
    return done([setOp(key, value)], 'Started ' + Logic.timerLabel(minutes) + ' timer', { key: key, at: value.at });
  }

  // A running timer's Stop
  function stopTimer(input, records) {
    const named = namedRecipe(liveOf(records), input.title);
    if (named.refusal) {
      return named.refusal;
    }
    const recipe = named.record.value;
    const wanted = [];
    if (input.step === null || input.step === undefined) {
      for (const step of recipe.steps || []) {
        wanted.push(Logic.timerKeyFor(named.record.key, step.id));
      }
    } else {
      const stepIndex = stepAt(recipe, input.step);
      if (stepIndex === null) {
        return refuse('no-step', recipe.title + ' has ' + (recipe.steps || []).length + ' steps');
      }
      wanted.push(Logic.timerKeyFor(named.record.key, recipe.steps[stepIndex].id));
    }
    const ops = [];
    for (const record of recordsWithPrefix(records, Logic.TIMER_PREFIX)) {
      if (wanted.indexOf(record.key) !== -1) {
        ops.push(deleteOp(record.key));
      }
    }
    if (ops.length === 0) {
      return refuse('no-timer', 'No timer running');
    }
    return done(ops, ops.length === 1 ? 'Stopped timer' : 'Stopped ' + ops.length + ' timers');
  }

  /* ---------- What jess is told about this Sidekick's records ---------- */

  function buildContext(records, now) {
    const nowMs = Date.parse(now);
    const titles = [];
    for (const record of liveOf(records)) {
      titles.push(record.value.title);
    }
    const timers = [];
    for (const record of recordsWithPrefix(records, Logic.TIMER_PREFIX)) {
      const atMs = Date.parse(record.value.at);
      if (record.value.done !== true && atMs > nowMs) {
        timers.push({ title: record.value.title, minutesLeft: Math.ceil((atMs - nowMs) / 60000) });
      }
    }
    return { recipes: titles.slice(0, 100), recipeCount: titles.length, runningTimers: timers };
  }

  return {
    context: buildContext,
    handlers: {
      add: addRecipe,
      find: findRecipes,
      show: showRecipe,
      edit: editRecipe,
      delete: deleteRecipe,
      restore: restoreRecipe,
      mark_cooked: markCooked,
      add_to_groceries: addToGroceries,
      start_timer: startTimer,
      stop_timer: stopTimer
    }
  };
})();

// The settings engine's set_setting, and "turned off" for a hidden feature's tool (repair lanes W5)
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "recipes", catalogue: SETTINGS_CATALOGUE });

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
