// Alarm tools: every action a person can take in this Sidekick, as functions jess (and later any
// outside agent) can call (jess router, founder 2026-10-21). manifest.json "agent" describes each
// tool; this file does the work. The shell runs it in JavaScriptCore and writes the ops it returns
// through RecordWriter; nothing here touches the store.
//
// The blocks between "copied from index.html" markers are the page's own code, character for
// character: the deploy gate refuses this file when one no longer appears in index.html, so an
// alarm set or skipped by voice is written exactly as the page writes it, follow-ups included.
// Change the page, then copy the block here again.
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
var SETTINGS_CATALOGUE = {"entries":[{"key":"look","label":"Look (Plain, Night, Big)","type":"choice","part":"page","values":["plain","night","big"],"default":"plain"},{"key":"theme","label":"Appearance (light or dark)","type":"choice","part":"page","values":["auto","light","dark"],"default":"auto"},{"key":"accent","label":"Accent colour (Add, Skip, Undo)","type":"colour","part":"accent","default":"#FF9F0A"},{"key":"clock","label":"Clock (phone setting, 12 hour or 24 hour)","type":"choice","part":"clock","values":["auto","12","24"],"default":"auto"},{"key":"page.colour","label":"Background colour","type":"colour","part":"page","selector":"body","css":"--bg","default":"#F2F2F7","role":"background","darkDefault":"#000000"},{"key":"text.colour","label":"Text colour","type":"colour","part":"text","selector":"body","css":"--ink","default":"#000000","role":"text","darkDefault":"#FFFFFF","follows":"allText.colour"},{"key":"allText.colour","label":"All text colour","type":"colour","part":"all-text","selector":"body","css":["--ink","--ink-2"],"default":"#000000","darkDefault":"#FFFFFF","role":"text"},{"key":"font.family","label":"Font","type":"font","part":"font","selector":"body","default":"system"},{"key":"text.weight","label":"Text weight (bold)","type":"weight","part":"text-weight","selector":"body, body *","default":"auto"},{"key":"page.size","label":"Size of everything on the page","type":"size","part":"page","selector":".screen","default":"m"},{"key":"skip.show","label":"Skip button on repeating alarms","type":"show","part":"skip","selector":".skipbtn","default":true,"tools":["alarm.skip_next"]},{"key":"nextCard.size","label":"Next alarm card size","type":"size","part":"next-card","selector":".next","default":"m"},{"key":"nextCard.colour","label":"Next alarm card colour","type":"colour","part":"next-card","selector":".next","css":"background-color","default":"#FFFFFF"},{"key":"rows.size","label":"Alarm rows size","type":"size","part":"rows","selector":".list","default":"m"},{"key":"title.colour","label":"Big title colour","type":"colour","part":"title","selector":".topbar h1","css":"color","default":"#000000","role":"text","darkDefault":"#FFFFFF","follows":"allText.colour"},{"key":"title.size","label":"Big title size","type":"size","part":"title","selector":".topbar h1","default":"m"},{"key":"title.weight","label":"Big title weight (bold)","type":"weight","part":"title","selector":".topbar h1","default":"auto"},{"key":"title.show","label":"Big title","type":"show","part":"title","selector":".topbar h1","default":true},{"key":"help.show","label":"Help (?) button","type":"show","part":"help","selector":".help-q","default":true},{"key":"toast.colour","label":"Undo message colour","type":"colour","part":"toast","selector":".toast","css":"background-color","default":"#1E1E1E"}]};
/* copied from index.html: end */

var MidasSidekickTools = (function createAlarmTools() {
  'use strict';

  /* copied from index.html: begin */
var AlarmLogic = (function createAlarmLogic() {
  'use strict';

  /* AlarmLogic: everything the page and tools.js share (docs/briefs/alarm-sidekick.md). Pure:
     no store, no DOM. Every function takes records or values and returns new values or ops
     ({ op: 'set', key, value } / { op: 'delete', key }); the page writes them through the store,
     tools.js hands them to the shell. tools.js carries this block character for character. */

  var ALARM_PREFIX = 'reminder:';
  var SETTINGS_KEY = 'settings:self';
  var ALARM_TYPE = 'alarm.item';
  var ROLE_ALARM = 'alarm';
  var ROLE_FOLLOWUP = 'followup';
  var DEFAULT_LABEL = 'Alarm';
  var LABEL_MAX = 60;
  var SOUND_NAME_MAX = 40;
  var SOUNDS = ['sunrise', 'chimes', 'marimba', 'birds', 'piano', 'classic', 'pulse', 'loud'];
  var SOUND_NAMES = {
    sunrise: 'Sunrise', chimes: 'Chimes', marimba: 'Marimba', birds: 'Birds',
    piano: 'Piano', classic: 'Classic', pulse: 'Pulse', loud: 'Loud'
  };
  var DEFAULT_SOUND = 'sunrise';
  // Absent snoozeMinutes rings again after 9 minutes (the shell's default); 0 = no Snooze
  var DEFAULT_SNOOZE = 9;
  var SNOOZE_LENGTHS = [5, 9, 10, 15, 20, 30];
  var FILE_SOUND_PATTERN = /^file:[A-Za-z0-9_-]{1,64}$/;
  var DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
  var WEEKDAYS = [1, 2, 3, 4, 5];
  var WEEKEND = [0, 6];
  var REPEAT_WORDS = ['once', 'daily', 'weekdays', 'weekends'];
  // A weekly repeat rings at least once in 7 days; 15 covers a skip plus a full week
  var SEARCH_DAYS = 15;
  var MINUTE_MS = 60000;

  /* ---------- Small helpers ---------- */

  function isObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function pad2(number) {
    return String(number).padStart(2, '0');
  }

  function dayKey(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function dateFromDayKey(key) {
    var parts = String(key).split('-');
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  }

  // The local wall-clock moment hour:minute on the day of baseDay. Built from the calendar date,
  // never by adding 24 h, so 7:00 stays 7:00 across a daylight-saving change.
  function atDate(hour, minute, baseDay) {
    return new Date(baseDay.getFullYear(), baseDay.getMonth(), baseDay.getDate(), hour, minute, 0, 0);
  }

  function dayAfter(date, days) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  }

  function toDate(now) {
    return now instanceof Date ? now : new Date(now);
  }

  function keyOf(id) {
    return ALARM_PREFIX + id;
  }

  function idOf(key) {
    return String(key).slice(ALARM_PREFIX.length);
  }

  // A random id; tools.js runs with a seeded Math.random in the repair checks
  function newId(now) {
    var randomPart = Math.random().toString(36).slice(2, 10);
    return 'a' + toDate(now).getTime().toString(36) + randomPart;
  }

  function escapeHtml(text) {
    var map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    function replaceChar(character) {
      return map[character];
    }
    return String(text).replace(/[&<>"']/g, replaceChar);
  }

  // Control characters out, trimmed, at most 60 characters (the ringing screen's space)
  function cleanLabel(text) {
    var withoutControls = String(text === null || text === undefined ? '' : text).replace(/[\u0000-\u001f\u007f]/g, '');
    return withoutControls.trim().slice(0, LABEL_MAX);
  }

  // An imported file's name without its extension, for the Sound list
  function cleanSoundName(fileName) {
    var withoutExtension = String(fileName || '').replace(/\.[A-Za-z0-9]{1,5}$/, '');
    var cleaned = withoutExtension.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, SOUND_NAME_MAX);
    return cleaned || 'Sound';
  }

  /* ---------- Which records are alarms ---------- */

  // A follow-up alarm (the wake puzzle, brief section 4): it rings for its alarm and is never
  // shown as an alarm of its own
  function isFollowup(value) {
    return isObject(value) && (value.role === ROLE_FOLLOWUP || typeof value.of === 'string');
  }

  function isAlarmValue(value) {
    if (!isObject(value) || isFollowup(value)) {
      return false;
    }
    return value.$type === undefined || value.$type === ALARM_TYPE;
  }

  function isAlarmEntry(entry) {
    return isObject(entry) && typeof entry.key === 'string' && entry.key.indexOf(ALARM_PREFIX) === 0 && isAlarmValue(entry.value);
  }

  // The alarms the person sees: every reminder: record of this Sidekick that is not a follow-up
  function alarmEntries(records) {
    var list = Array.isArray(records) ? records : [];
    return list.filter(isAlarmEntry);
  }

  // The follow-up records that ring for one alarm
  function followupEntries(records, alarmId) {
    var list = Array.isArray(records) ? records : [];
    var found = [];
    for (var index = 0; index < list.length; index += 1) {
      var entry = list[index];
      var isOwnFollowup = isObject(entry) && String(entry.key).indexOf(ALARM_PREFIX) === 0 && isFollowup(entry.value) && entry.value.of === alarmId;
      if (isOwnFollowup) {
        found.push(entry);
      }
    }
    return found;
  }

  function entryFor(records, key) {
    var list = Array.isArray(records) ? records : [];
    for (var index = 0; index < list.length; index += 1) {
      if (list[index] && list[index].key === key) {
        return list[index];
      }
    }
    return null;
  }

  /* ---------- Repeats ---------- */

  // The weekdays an alarm rings on (0 = Sunday), or null for a one-time alarm
  function weekdaysOf(repeat) {
    if (!isObject(repeat)) {
      return null;
    }
    if (repeat.every === 'day') {
      return ALL_DAYS.slice();
    }
    if (repeat.every === 'week' && Array.isArray(repeat.weekdays) && repeat.weekdays.length > 0) {
      return repeat.weekdays.slice();
    }
    return null;
  }

  function compareNumbers(first, second) {
    return first - second;
  }

  function uniqueSortedDays(days) {
    var unique = [];
    for (var index = 0; index < days.length; index += 1) {
      var day = days[index];
      var isDay = typeof day === 'number' && day >= 0 && day <= 6 && Math.floor(day) === day;
      if (isDay && unique.indexOf(day) === -1) {
        unique.push(day);
      }
    }
    unique.sort(compareNumbers);
    return unique;
  }

  // Only the two shapes AlarmKit repeats itself, so they ring without Midas running
  function repeatFromDays(days) {
    var sortedDays = uniqueSortedDays(Array.isArray(days) ? days : []);
    if (sortedDays.length === 0) {
      return null;
    }
    if (sortedDays.length === 7) {
      return { every: 'day' };
    }
    return { every: 'week', weekdays: sortedDays };
  }

  // A tool's repeat: "once", "daily", "weekdays", "weekends" or a list of weekdays.
  // Returns { days } or { problem }.
  function daysFromChoice(choice) {
    if (Array.isArray(choice)) {
      var days = uniqueSortedDays(choice);
      if (days.length === 0 || days.length !== choice.length) {
        return { problem: 'Days are 0 (Sunday) to 6 (Saturday)' };
      }
      return { days: days };
    }
    if (REPEAT_WORDS.indexOf(choice) === -1) {
      return { problem: 'Repeat once, daily, weekdays, weekends or on chosen days' };
    }
    if (choice === 'daily') {
      return { days: ALL_DAYS.slice() };
    }
    if (choice === 'weekdays') {
      return { days: WEEKDAYS.slice() };
    }
    if (choice === 'weekends') {
      return { days: WEEKEND.slice() };
    }
    return { days: [] };
  }

  function dayName(day) {
    return DAY_SHORT[day];
  }

  // "Every Day", "Weekdays", "Weekends", "Mon, Wed, Fri"; "Never" for none (Apple Clock's word)
  function daysText(days) {
    var sortedDays = uniqueSortedDays(Array.isArray(days) ? days : []);
    var joined = sortedDays.join('');
    if (joined === '') {
      return 'Never';
    }
    if (joined === '0123456') {
      return 'Every Day';
    }
    if (joined === '12345') {
      return 'Weekdays';
    }
    if (joined === '06') {
      return 'Weekends';
    }
    return sortedDays.map(dayName).join(', ');
  }

  /* ---------- Clock ---------- */

  // clock setting: '24', '12' or 'auto' (the phone's own setting, read from Intl)
  function uses24Hour(clockSetting) {
    if (clockSetting === '24') {
      return true;
    }
    if (clockSetting === '12') {
      return false;
    }
    var options = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions();
    return options.hourCycle === 'h23' || options.hourCycle === 'h24' || options.hour12 === false;
  }

  function timeParts(hour, minute, use24) {
    var minuteText = pad2(minute);
    if (use24) {
      return { main: pad2(hour) + ':' + minuteText, ampm: '' };
    }
    var hour12 = hour % 12 === 0 ? 12 : hour % 12;
    return { main: hour12 + ':' + minuteText, ampm: hour < 12 ? 'AM' : 'PM' };
  }

  function timeText(hour, minute, use24) {
    var parts = timeParts(hour, minute, use24);
    return parts.ampm ? parts.main + ' ' + parts.ampm : parts.main;
  }

  // "7:30", "07:30", "19:30", "7:30 am", "730a", "7 pm" into { hour, minute }, or null
  function parseTime(text) {
    var match = /^\s*(\d{1,2})(?:[:.]?(\d{2}))?\s*([ap])?\.?\s*m?\.?\s*$/i.exec(String(text || ''));
    if (!match) {
      return null;
    }
    var hour = Number(match[1]);
    var minute = match[2] ? Number(match[2]) : 0;
    var half = match[3] ? match[3].toLowerCase() : '';
    if (half !== '' && (hour < 1 || hour > 12)) {
      return null;
    }
    if (half === 'p' && hour < 12) {
      hour += 12;
    }
    if (half === 'a' && hour === 12) {
      hour = 0;
    }
    if (hour > 23 || minute > 59) {
      return null;
    }
    return { hour: hour, minute: minute };
  }

  // The alarm's time of day, read on the phone's clock from `at`
  function clockOf(alarm) {
    var at = new Date(alarm.baseAt || alarm.at);
    return { hour: at.getHours(), minute: at.getMinutes() };
  }

  /* ---------- When it rings ---------- */

  // For a one-time alarm: today at that time if still ahead, else tomorrow
  function nextOneTime(hour, minute, now) {
    var nowDate = toDate(now);
    var today = atDate(hour, minute, nowDate);
    if (today > nowDate) {
      return today;
    }
    return atDate(hour, minute, dayAfter(nowDate, 1));
  }

  // The next scheduled ring after `now`, snooze left out. A repeat keeps the wall-clock time of
  // `at` and never rings before `at` (that is how Skip works, records.md section 3), nor at or
  // before `doneThrough` (Done on the countdown card).
  function scheduledRing(alarm, now) {
    var nowDate = toDate(now);
    if (!isObject(alarm) || alarm.done || typeof alarm.at !== 'string') {
      return null;
    }
    var anchor = new Date(alarm.at);
    if (isNaN(anchor.getTime())) {
      return null;
    }
    var days = weekdaysOf(alarm.repeat);
    if (days === null) {
      return anchor > nowDate ? anchor : null;
    }
    var after = nowDate;
    if (typeof alarm.doneThrough === 'string' && new Date(alarm.doneThrough) > after) {
      after = new Date(alarm.doneThrough);
    }
    var startDay = anchor > after ? anchor : after;
    for (var offset = 0; offset < SEARCH_DAYS; offset += 1) {
      var candidate = atDate(anchor.getHours(), anchor.getMinutes(), dayAfter(startDay, offset));
      var dayAllowed = days.indexOf(candidate.getDay()) !== -1;
      if (dayAllowed && candidate > after && candidate >= anchor) {
        return candidate;
      }
    }
    return null;
  }

  // The next ring the person will hear: a pending snooze first, else the scheduled one
  function nextRing(alarm, now) {
    var nowDate = toDate(now);
    if (!isObject(alarm) || alarm.done) {
      return null;
    }
    if (typeof alarm.snoozedUntil === 'string' && new Date(alarm.snoozedUntil) > nowDate) {
      return new Date(alarm.snoozedUntil);
    }
    return scheduledRing(alarm, nowDate);
  }

  // "Rings in 42 min", "Rings in 9 h 22 min", past a day "Rings Tue 7:00 AM" (AL-HOME-02)
  function ringsInText(ringDate, now, use24) {
    if (!ringDate) {
      return '';
    }
    var totalMinutes = Math.max(1, Math.ceil((ringDate.getTime() - toDate(now).getTime()) / MINUTE_MS));
    if (totalMinutes < 60) {
      return 'Rings in ' + totalMinutes + ' min';
    }
    if (totalMinutes < 24 * 60) {
      var hours = Math.floor(totalMinutes / 60);
      var minutes = totalMinutes % 60;
      var minutePart = minutes ? ' ' + minutes + ' min' : '';
      return 'Rings in ' + hours + ' h' + minutePart;
    }
    return 'Rings ' + DAY_SHORT[ringDate.getDay()] + ' ' + timeText(ringDate.getHours(), ringDate.getMinutes(), use24);
  }

  // The line under a row's time: "Today", "Tomorrow" for a one-time alarm, else its days
  function repeatText(alarm, now) {
    var days = weekdaysOf(alarm.repeat);
    if (days !== null) {
      return daysText(days);
    }
    var nowDate = toDate(now);
    var at = new Date(alarm.at);
    if (dayKey(at) === dayKey(nowDate)) {
      return 'Today';
    }
    if (dayKey(at) === dayKey(dayAfter(nowDate, 1))) {
      return 'Tomorrow';
    }
    return DAY_SHORT[at.getDay()] + ' ' + at.getDate();
  }

  function skippedText(alarm) {
    if (typeof alarm.skip !== 'string') {
      return '';
    }
    return 'Skipped ' + DAY_SHORT[dateFromDayKey(alarm.skip).getDay()];
  }

  function soundOf(alarm) {
    return isSound(alarm.sound) ? alarm.sound : DEFAULT_SOUND;
  }

  function isSound(value) {
    return typeof value === 'string' && (SOUNDS.indexOf(value) !== -1 || FILE_SOUND_PATTERN.test(value));
  }

  function soundLabel(sound, soundName) {
    if (Object.prototype.hasOwnProperty.call(SOUND_NAMES, sound)) {
      return SOUND_NAMES[sound];
    }
    return soundName || 'Sound';
  }

  function snoozeOf(alarm) {
    var minutes = alarm.snoozeMinutes;
    var isWhole = typeof minutes === 'number' && Math.floor(minutes) === minutes && minutes >= 0 && minutes <= 60;
    return isWhole ? minutes : DEFAULT_SNOOZE;
  }

  /* ---------- Home: sorted alarms ---------- */

  function minutesOfDay(alarm) {
    var clock = clockOf(alarm);
    return clock.hour * 60 + clock.minute;
  }

  // On alarms first by next ring; off alarms after, by time of day; then by key so it never flickers
  function compareRows(first, second) {
    if (first.ring && second.ring && first.ring.getTime() !== second.ring.getTime()) {
      return first.ring - second.ring;
    }
    if (first.ring && !second.ring) {
      return -1;
    }
    if (second.ring && !first.ring) {
      return 1;
    }
    var byTime = minutesOfDay(first.value) - minutesOfDay(second.value);
    if (byTime !== 0) {
      return byTime;
    }
    return first.key < second.key ? -1 : 1;
  }

  // [{ key, id, value, ring }] for every alarm (never a follow-up), in home order
  function sortedAlarms(records, now) {
    var entries = alarmEntries(records);
    var rows = [];
    for (var index = 0; index < entries.length; index += 1) {
      var entry = entries[index];
      rows.push({ key: entry.key, id: idOf(entry.key), value: entry.value, ring: nextRing(entry.value, now) });
    }
    rows.sort(compareRows);
    return rows;
  }

  /* ---------- Writing an alarm ---------- */

  // fields: { hour, minute, days, label, sound, soundName, snoozeMinutes, timeZone }
  function alarmValue(fields, now, existing) {
    var nowDate = toDate(now);
    var value = isObject(existing) ? copyJson(existing) : {};
    var repeat = repeatFromDays(fields.days);
    var oldClock = isObject(existing) && typeof existing.at === 'string' ? clockOf(existing) : null;
    var sameTime = oldClock !== null && oldClock.hour === fields.hour && oldClock.minute === fields.minute;
    var sameRepeat = isObject(existing) && JSON.stringify(existing.repeat || null) === JSON.stringify(repeat);
    value.$type = ALARM_TYPE;
    value.title = cleanLabel(fields.label) || DEFAULT_LABEL;
    value.reminderType = 'alarm';
    value.role = ROLE_ALARM;
    value.timeZone = fields.timeZone;
    if (repeat === null) {
      delete value.repeat;
      value.at = nextOneTime(fields.hour, fields.minute, nowDate).toISOString();
    } else {
      value.repeat = repeat;
      value.at = atDate(fields.hour, fields.minute, nowDate).toISOString();
    }
    // Saving turns the alarm on and starts its schedule again (Clock does the same)
    delete value.done;
    delete value.skip;
    delete value.baseAt;
    // A pending snooze belongs to the old time; a label or sound change keeps it
    if (!(sameTime && sameRepeat)) {
      delete value.snoozedUntil;
    }
    value.sound = isSound(fields.sound) ? fields.sound : DEFAULT_SOUND;
    if (FILE_SOUND_PATTERN.test(value.sound) && fields.soundName) {
      value.soundName = cleanSoundName(fields.soundName);
    } else {
      delete value.soundName;
    }
    value.snoozeMinutes = typeof fields.snoozeMinutes === 'number' ? fields.snoozeMinutes : DEFAULT_SNOOZE;
    if (!isObject(existing)) {
      value.createdAt = nowDate.toISOString();
    }
    return value;
  }

  // The fields of a stored alarm, for the edit sheet and for a partial edit
  function fieldsOf(alarm, timeZone) {
    var clock = clockOf(alarm);
    var days = weekdaysOf(alarm.repeat);
    return {
      hour: clock.hour, minute: clock.minute, days: days === null ? [] : days,
      label: alarm.title === DEFAULT_LABEL ? '' : String(alarm.title || ''),
      sound: soundOf(alarm), soundName: alarm.soundName || '', snoozeMinutes: snoozeOf(alarm),
      timeZone: timeZone || alarm.timeZone
    };
  }

  // On: a one-time alarm whose time passed rings at that time's next occurrence; a repeat keeps
  // its `at`. Off: `done: true`, so the engine books nothing.
  function switchedValue(alarm, on, now) {
    var value = copyJson(alarm);
    if (!on) {
      value.done = true;
      return value;
    }
    delete value.done;
    delete value.snoozedUntil;
    delete value.completedAt;
    if (weekdaysOf(value.repeat) === null) {
      var clock = clockOf(value);
      value.at = nextOneTime(clock.hour, clock.minute, now).toISOString();
    }
    return value;
  }

  // Skip next (AL-ROW-04): `baseAt` keeps the old `at`, `skip` the day left out, and `at` moves
  // to the first ring after that day, so the engine books nothing for it. Null when it cannot.
  function skippedValue(alarm, now) {
    if (weekdaysOf(alarm.repeat) === null || alarm.done || typeof alarm.skip === 'string') {
      return null;
    }
    var ring = scheduledRing(alarm, now);
    if (ring === null) {
      return null;
    }
    var endOfSkippedDay = new Date(ring.getFullYear(), ring.getMonth(), ring.getDate(), 23, 59, 59);
    var after = scheduledRing(alarm, endOfSkippedDay);
    if (after === null) {
      return null;
    }
    var value = copyJson(alarm);
    value.baseAt = alarm.at;
    value.skip = dayKey(ring);
    value.at = after.toISOString();
    delete value.snoozedUntil;
    return value;
  }

  function unskippedValue(alarm) {
    if (typeof alarm.baseAt !== 'string') {
      return null;
    }
    var value = copyJson(alarm);
    value.at = alarm.baseAt;
    delete value.baseAt;
    delete value.skip;
    return value;
  }

  /* ---------- Follow-ups follow their alarm ---------- */

  function shiftedIso(iso, minutes) {
    var date = new Date(iso);
    var shifted = new Date(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes() + minutes, 0, 0);
    return shifted.toISOString();
  }

  // A follow-up rings `after` minutes behind its alarm, with the alarm's repeat, skip and on/off
  function mirroredFollowup(alarm, followup) {
    var value = copyJson(followup);
    var minutes = typeof followup.after === 'number' ? followup.after : 1;
    var fields = ['repeat', 'done', 'skip', 'timeZone', 'sound', 'soundName'];
    for (var index = 0; index < fields.length; index += 1) {
      var field = fields[index];
      if (alarm[field] === undefined) {
        delete value[field];
      } else {
        value[field] = copyJson(alarm[field]);
      }
    }
    value.at = shiftedIso(alarm.at, minutes);
    if (typeof alarm.baseAt === 'string') {
      value.baseAt = shiftedIso(alarm.baseAt, minutes);
    } else {
      delete value.baseAt;
    }
    value.reminderType = 'alarm';
    value.role = ROLE_FOLLOWUP;
    value.snoozeMinutes = 0;
    delete value.snoozedUntil;
    return value;
  }

  /* ---------- Deleted means hidden (founder, 2026-11-28 (e); 2026-11-29) ---------- */
  // A deleted alarm and its follow-ups move to hidden: records (hidden:reminder-<id>): out of the
  // page, the widget, jess and AlarmKit (they read reminder: only), and nothing is lost. `key` is
  // where it was; `value` is what it held.
  function hiddenKey(fromKey) {
    return 'hidden:' + String(fromKey).replace(':', '-');
  }

  function hiddenRecord(fromKey, value, nowIso) {
    return { $type: 'alarm.hidden', hiddenAt: nowIso, key: fromKey, value: copyJson(value) };
  }

  // The ops that set an alarm and bring its follow-ups along (or, with value null, hide and delete
  // them with it: every hidden: copy is written before anything is removed)
  function alarmOps(records, key, value, nowIso) {
    var ops = [];
    var followups = followupEntries(records, idOf(key));
    if (value === null) {
      var hiddenAt = typeof nowIso === 'string' ? nowIso : new Date().toISOString();
      var alarmEntry = entryFor(records, key);
      var removed = alarmEntry ? [alarmEntry].concat(followups) : followups;
      for (var hideIndex = 0; hideIndex < removed.length; hideIndex += 1) {
        var hiddenEntry = removed[hideIndex];
        ops.push({ op: 'set', key: hiddenKey(hiddenEntry.key), value: hiddenRecord(hiddenEntry.key, hiddenEntry.value, hiddenAt) });
      }
      ops.push({ op: 'delete', key: key });
      for (var deleteIndex = 0; deleteIndex < followups.length; deleteIndex += 1) {
        ops.push({ op: 'delete', key: followups[deleteIndex].key });
      }
      return ops;
    }
    ops.push({ op: 'set', key: key, value: value });
    for (var index = 0; index < followups.length; index += 1) {
      ops.push({ op: 'set', key: followups[index].key, value: mirroredFollowup(value, followups[index].value) });
    }
    return ops;
  }

  /* ---------- On open ---------- */

  function isOneTimeOver(value, nowDate) {
    var snoozeAhead = typeof value.snoozedUntil === 'string' && new Date(value.snoozedUntil) > nowDate;
    var atPassed = typeof value.at === 'string' && new Date(value.at) <= nowDate;
    return weekdaysOf(value.repeat) === null && atPassed && !snoozeAhead;
  }

  // D2 (founder, 2026-11-28): a one-time alarm deletes itself once its time has passed (it rang,
  // or it was off at that time), never while a snooze is still to ring. A skip whose day is over
  // is cleared (records.md section 3). A follow-up whose alarm is gone goes too.
  function tidyOps(records, now) {
    var nowDate = toDate(now);
    var today = dayKey(nowDate);
    var list = Array.isArray(records) ? records : [];
    var alarmIds = [];
    var entries = alarmEntries(list);
    for (var idIndex = 0; idIndex < entries.length; idIndex += 1) {
      alarmIds.push(idOf(entries[idIndex].key));
    }
    var ops = [];
    for (var index = 0; index < list.length; index += 1) {
      var entry = list[index];
      var isOwn = isAlarmEntry(entry) || (isObject(entry) && String(entry.key).indexOf(ALARM_PREFIX) === 0 && isFollowup(entry.value));
      if (!isOwn) {
        continue;
      }
      var value = entry.value;
      var orphan = isFollowup(value) && alarmIds.indexOf(value.of) === -1;
      if (orphan || isOneTimeOver(value, nowDate)) {
        ops.push({ op: 'delete', key: entry.key });
        continue;
      }
      if (typeof value.skip === 'string' && value.skip < today) {
        var cleared = copyJson(value);
        delete cleared.skip;
        delete cleared.baseAt;
        ops.push({ op: 'set', key: entry.key, value: cleared });
      }
    }
    return ops;
  }

  // The records after ops, for the next step to read
  function applyOps(records, ops) {
    var next = (Array.isArray(records) ? records : []).slice();
    for (var opIndex = 0; opIndex < ops.length; opIndex += 1) {
      var op = ops[opIndex];
      var position = -1;
      for (var index = 0; index < next.length; index += 1) {
        if (next[index].key === op.key) {
          position = index;
        }
      }
      if (op.op === 'delete') {
        if (position !== -1) {
          next.splice(position, 1);
        }
      } else if (position === -1) {
        next.push({ key: op.key, value: op.value });
      } else {
        next[position] = { key: op.key, value: op.value };
      }
    }
    return next;
  }

  /* ---------- Finding an alarm by words (tools) ---------- */

  // An alarm by its id, its key, its label or its time ("7:00", "19:30", "6:30 am").
  // Returns { entry } or { problem: 'none' | 'many' }.
  function findAlarm(records, words) {
    var entries = alarmEntries(records);
    var text = String(words || '').trim();
    var lower = text.toLowerCase();
    var byLabel = [];
    var byTime = [];
    var clock = parseTime(text);
    for (var index = 0; index < entries.length; index += 1) {
      var entry = entries[index];
      if (entry.key === text || idOf(entry.key) === text) {
        return { entry: entry };
      }
      if (String(entry.value.title || '').toLowerCase() === lower && lower !== '') {
        byLabel.push(entry);
      }
      if (clock !== null) {
        var alarmClock = clockOf(entry.value);
        if (alarmClock.hour === clock.hour && alarmClock.minute === clock.minute) {
          byTime.push(entry);
        }
      }
    }
    var matches = byLabel.length > 0 ? byLabel : byTime;
    if (matches.length === 1) {
      return { entry: matches[0] };
    }
    return { problem: matches.length === 0 ? 'none' : 'many' };
  }

  return {
    ALARM_PREFIX: ALARM_PREFIX,
    SETTINGS_KEY: SETTINGS_KEY,
    ALARM_TYPE: ALARM_TYPE,
    ROLE_ALARM: ROLE_ALARM,
    ROLE_FOLLOWUP: ROLE_FOLLOWUP,
    DEFAULT_LABEL: DEFAULT_LABEL,
    LABEL_MAX: LABEL_MAX,
    SOUNDS: SOUNDS,
    SOUND_NAMES: SOUND_NAMES,
    DEFAULT_SOUND: DEFAULT_SOUND,
    DEFAULT_SNOOZE: DEFAULT_SNOOZE,
    SNOOZE_LENGTHS: SNOOZE_LENGTHS,
    DAY_SHORT: DAY_SHORT,
    DAY_LONG: DAY_LONG,
    dayKey: dayKey,
    atDate: atDate,
    keyOf: keyOf,
    idOf: idOf,
    newId: newId,
    escapeHtml: escapeHtml,
    cleanLabel: cleanLabel,
    cleanSoundName: cleanSoundName,
    isFollowup: isFollowup,
    isAlarmValue: isAlarmValue,
    alarmEntries: alarmEntries,
    followupEntries: followupEntries,
    entryFor: entryFor,
    weekdaysOf: weekdaysOf,
    repeatFromDays: repeatFromDays,
    daysFromChoice: daysFromChoice,
    daysText: daysText,
    uses24Hour: uses24Hour,
    timeParts: timeParts,
    timeText: timeText,
    parseTime: parseTime,
    clockOf: clockOf,
    nextOneTime: nextOneTime,
    scheduledRing: scheduledRing,
    nextRing: nextRing,
    ringsInText: ringsInText,
    repeatText: repeatText,
    skippedText: skippedText,
    isSound: isSound,
    soundOf: soundOf,
    soundLabel: soundLabel,
    snoozeOf: snoozeOf,
    sortedAlarms: sortedAlarms,
    alarmValue: alarmValue,
    fieldsOf: fieldsOf,
    switchedValue: switchedValue,
    skippedValue: skippedValue,
    unskippedValue: unskippedValue,
    mirroredFollowup: mirroredFollowup,
    alarmOps: alarmOps,
    hiddenKey: hiddenKey,
    hiddenRecord: hiddenRecord,
    tidyOps: tidyOps,
    applyOps: applyOps,
    findAlarm: findAlarm
  };
})();
  /* copied from index.html: end */

  var Logic = AlarmLogic;

  /* ======================================================================
     Each handler is (input, records, now) → { ops, result } or { refused, result }: records are
     this Sidekick's records as [{ key, value }]; now is an ISO instant. A refusal changes nothing.
     ====================================================================== */

  function finished(ops, text, extra) {
    var result = { text: text };
    var extraFields = extra ? Object.keys(extra) : [];
    for (var index = 0; index < extraFields.length; index += 1) {
      result[extraFields[index]] = extra[extraFields[index]];
    }
    return { ops: ops, result: result };
  }

  function refuse(reason, text) {
    return { refused: reason, result: { text: text } };
  }

  function deviceTimeZone() {
    var options = Intl.DateTimeFormat().resolvedOptions();
    return options.timeZone || 'UTC';
  }

  function settingsOf(records) {
    var entry = Logic.entryFor(records, Logic.SETTINGS_KEY);
    return entry && entry.value && typeof entry.value === 'object' ? entry.value : {};
  }

  function use24For(records) {
    return Logic.uses24Hour(settingsOf(records).clock);
  }

  // The alarm the words name, or a refusal saying what was missing
  function pickAlarm(records, words) {
    var found = Logic.findAlarm(records, words);
    if (found.problem === 'none') {
      return { refusal: refuse('not-found', 'No Alarm Like That') };
    }
    if (found.problem === 'many') {
      return { refusal: refuse('ambiguous', 'Which Alarm?') };
    }
    return { entry: found.entry };
  }

  function summaryOf(row, now, use24) {
    var clock = Logic.clockOf(row.value);
    return {
      id: row.id,
      time: Logic.timeText(clock.hour, clock.minute, use24),
      label: row.value.title,
      repeat: Logic.repeatText(row.value, now),
      on: !row.value.done,
      nextRing: row.ring ? row.ring.toISOString() : null,
      skipped: Logic.skippedText(row.value) || null,
      sound: Logic.soundLabel(Logic.soundOf(row.value), row.value.soundName),
      snoozeMinutes: Logic.snoozeOf(row.value)
    };
  }

  function summaries(records, now) {
    var rows = Logic.sortedAlarms(records, now);
    var use24 = use24For(records);
    var list = [];
    for (var index = 0; index < rows.length; index += 1) {
      list.push(summaryOf(rows[index], now, use24));
    }
    return list;
  }

  // What jess sees: every alarm (never a follow-up) with its time, label, repeat and state
  function context(records, now) {
    return { alarms: summaries(records || [], new Date(now)) };
  }

  /* ---------- Checking a tool's fields ---------- */

  function soundProblem(sound) {
    if (sound === null || sound === undefined || Logic.SOUNDS.indexOf(sound) !== -1) {
      return null;
    }
    return refuse('value-not-offered', 'Sounds: ' + Logic.SOUNDS.join(', '));
  }

  function snoozeProblem(minutes) {
    if (minutes === null || minutes === undefined || minutes === 0 || Logic.SNOOZE_LENGTHS.indexOf(minutes) !== -1) {
      return null;
    }
    return refuse('value-not-offered', 'Snooze is 5, 9, 10, 15, 20 or 30 min, or off');
  }

  // A tool's fields over the alarm's own (an edit) or the page's start (an add)
  function mergedFields(base, input) {
    var fields = Object.assign({}, base);
    if (input.time !== null && input.time !== undefined) {
      var clock = Logic.parseTime(input.time);
      if (clock === null) {
        return { refusal: refuse('bad-time', 'Say a time like 07:30') };
      }
      fields.hour = clock.hour;
      fields.minute = clock.minute;
    }
    if (input.repeat !== null && input.repeat !== undefined) {
      var picked = Logic.daysFromChoice(input.repeat);
      if (picked.problem) {
        return { refusal: refuse('value-not-offered', picked.problem) };
      }
      fields.days = picked.days;
    }
    if (input.label !== null && input.label !== undefined) {
      fields.label = Logic.cleanLabel(input.label);
    }
    var problem = soundProblem(input.sound) || snoozeProblem(input.snoozeMinutes);
    if (problem) {
      return { refusal: problem };
    }
    if (input.sound !== null && input.sound !== undefined) {
      fields.sound = input.sound;
      fields.soundName = '';
    }
    if (input.snoozeMinutes !== null && input.snoozeMinutes !== undefined) {
      fields.snoozeMinutes = input.snoozeMinutes;
    }
    return { fields: fields };
  }

  /* ---------- The tools ---------- */

  function list(input, records, now) {
    var alarms = summaries(records, new Date(now));
    var text = alarms.length === 1 ? '1 Alarm' : alarms.length + ' Alarms';
    return finished([], text, { alarms: alarms });
  }

  function add(input, records, now) {
    var nowDate = new Date(now);
    if (input.time === null || input.time === undefined) {
      return refuse('bad-time', 'Say a time like 07:30');
    }
    var start = {
      hour: 0, minute: 0, days: [], label: '', sound: Logic.DEFAULT_SOUND, soundName: '',
      snoozeMinutes: Logic.DEFAULT_SNOOZE, timeZone: deviceTimeZone()
    };
    var merged = mergedFields(start, input);
    if (merged.refusal) {
      return merged.refusal;
    }
    var key = Logic.keyOf(Logic.newId(nowDate));
    var value = Logic.alarmValue(merged.fields, nowDate, null);
    var ring = Logic.nextRing(value, nowDate);
    return finished(Logic.alarmOps(records, key, value), Logic.ringsInText(ring, nowDate, use24For(records)), { id: Logic.idOf(key) });
  }

  function edit(input, records, now) {
    var nowDate = new Date(now);
    var picked = pickAlarm(records, input.alarm);
    if (picked.refusal) {
      return picked.refusal;
    }
    var entry = picked.entry;
    var merged = mergedFields(Logic.fieldsOf(entry.value, deviceTimeZone()), input);
    if (merged.refusal) {
      return merged.refusal;
    }
    var value = Logic.alarmValue(merged.fields, nowDate, entry.value);
    var ring = Logic.nextRing(value, nowDate);
    return finished(Logic.alarmOps(records, entry.key, value), Logic.ringsInText(ring, nowDate, use24For(records)), { id: Logic.idOf(entry.key) });
  }

  // "all" turns every alarm on or off at once
  function switchEvery(records, on, nowDate) {
    var entries = Logic.alarmEntries(records);
    var ops = [];
    var current = records;
    for (var index = 0; index < entries.length; index += 1) {
      var entry = entries[index];
      if (Boolean(entry.value.done) === !on) {
        continue;
      }
      var entryOps = Logic.alarmOps(current, entry.key, Logic.switchedValue(entry.value, on, nowDate));
      ops = ops.concat(entryOps);
      current = Logic.applyOps(current, entryOps);
    }
    if (ops.length === 0) {
      return refuse('nothing-to-change', on ? 'Already On' : 'Already Off');
    }
    return finished(ops, on ? 'Turned On' : 'Turned Off');
  }

  function setOn(input, records, now) {
    var nowDate = new Date(now);
    var on = input.on === true;
    if (String(input.alarm || '').trim().toLowerCase() === 'all') {
      return switchEvery(records, on, nowDate);
    }
    var picked = pickAlarm(records, input.alarm);
    if (picked.refusal) {
      return picked.refusal;
    }
    var entry = picked.entry;
    if (Boolean(entry.value.done) === !on) {
      return refuse('nothing-to-change', on ? 'Already On' : 'Already Off');
    }
    var value = Logic.switchedValue(entry.value, on, nowDate);
    var text = on ? Logic.ringsInText(Logic.nextRing(value, nowDate), nowDate, use24For(records)) : 'Turned Off';
    return finished(Logic.alarmOps(records, entry.key, value), text, { id: Logic.idOf(entry.key) });
  }

  function skipNext(input, records, now) {
    var picked = pickAlarm(records, input.alarm);
    if (picked.refusal) {
      return picked.refusal;
    }
    var entry = picked.entry;
    if (!Logic.weekdaysOf(entry.value.repeat)) {
      return refuse('not-repeating', 'Only Repeating Alarms Skip');
    }
    if (typeof entry.value.skip === 'string') {
      return refuse('nothing-to-change', 'Already Skipped');
    }
    var value = Logic.skippedValue(entry.value, new Date(now));
    if (value === null) {
      return refuse('turned-off', 'Alarm Is Off');
    }
    return finished(Logic.alarmOps(records, entry.key, value), Logic.skippedText(value), { id: Logic.idOf(entry.key) });
  }

  function unskip(input, records, now) {
    var nowDate = new Date(now);
    var picked = pickAlarm(records, input.alarm);
    if (picked.refusal) {
      return picked.refusal;
    }
    var entry = picked.entry;
    var value = Logic.unskippedValue(entry.value);
    if (value === null) {
      return refuse('nothing-to-change', 'Not Skipped');
    }
    var text = Logic.ringsInText(Logic.nextRing(value, nowDate), nowDate, use24For(records));
    return finished(Logic.alarmOps(records, entry.key, value), text, { id: Logic.idOf(entry.key) });
  }

  // Delete hides the alarm and its follow-ups (Logic.alarmOps with null)
  function remove(input, records, now) {
    var picked = pickAlarm(records, input.alarm);
    if (picked.refusal) {
      return picked.refusal;
    }
    var nowIso = new Date(now).toISOString();
    return finished(Logic.alarmOps(records, picked.entry.key, null, nowIso), 'Deleted', { id: Logic.idOf(picked.entry.key) });
  }

  return {
    context: context,
    handlers: {
      list: list,
      add: add,
      edit: edit,
      set_on: setOn,
      skip_next: skipNext,
      unskip: unskip,
      delete: remove
    }
  };
})();

// The settings engine's set_setting, and "turned off" for a hidden feature's tool (repair lanes W5)
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "alarm", catalogue: SETTINGS_CATALOGUE });

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
