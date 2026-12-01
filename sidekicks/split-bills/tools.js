// Split tools: every action a person can take in this Sidekick, as functions jess (and later any
// outside agent) can call (jess router, founder 2026-10-21; "I want Jess to also be able to add
// and control stuff", founder 2026-11-28). manifest.json "agent" describes each tool; this file
// does the work. The shell runs it in JavaScriptCore and writes the ops it returns; nothing here
// touches the store.
//
// The block between "copied from index.html" markers is the page's own code, character for
// character: the deploy gate refuses this file when it no longer appears in index.html, so an
// expense added by voice is written exactly as the page writes it. Change the page, then copy the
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
var SETTINGS_CATALOGUE = {"entries":[{"key":"theme","label":"Appearance (light or dark)","type":"choice","part":"page","values":["auto","light","dark"],"default":"auto"},{"key":"textSize","label":"Text size","type":"choice","part":"page","values":["s","m","l","xl"],"default":"m"},{"key":"payApp","label":"Pay with (Venmo, Cash App or PayPal)","type":"choice","part":"settle","values":["venmo","cashapp","paypal"],"default":"venmo"},{"key":"cents","label":"Cents (always, or only when needed)","type":"choice","part":"amounts","values":[true,false],"default":true},{"key":"page.colour","label":"Background colour","type":"colour","part":"page","selector":"body","css":"--paper","default":"#FFFFFF","role":"background","darkDefault":"#121212"},{"key":"main.colour","label":"Main colour (top card and chips)","type":"colour","part":"main","selector":"body","css":"--tile-wash","default":"#DDF7F4","darkDefault":"#10302D"},{"key":"text.colour","label":"Text colour","type":"colour","part":"text","selector":"body","css":"--ink","default":"#111111","role":"text","darkDefault":"#F5F5F2","follows":"allText.colour"},{"key":"allText.colour","label":"All text colour","type":"colour","part":"all-text","selector":"body","css":["--ink","--ink-2"],"default":"#111111","darkDefault":"#F5F5F2","role":"text"},{"key":"font.family","label":"Font","type":"font","part":"font","selector":"body","default":"system"},{"key":"text.weight","label":"Text weight (bold)","type":"weight","part":"text-weight","selector":"body, body *","default":"auto"},{"key":"title.colour","label":"Big title colour","type":"colour","part":"title","selector":".h1","css":"color","default":"#111111","role":"text","darkDefault":"#F5F5F2","follows":"allText.colour"},{"key":"title.weight","label":"Big title weight (bold)","type":"weight","part":"title","selector":".h1","default":"auto"},{"key":"toast.colour","label":"Undo message colour","type":"colour","part":"toast","selector":"body","css":"--toast","default":"#111111","darkDefault":"#F5F5F2"}]};
/* copied from index.html: end */

var MidasSidekickTools = (function createSplitTools() {
  'use strict';

  /* copied from index.html: begin */
var SplitLogic = (function createSplitLogic() {
  'use strict';

  /* ---------- Keys (docs/primitives/split-bills/records.md) ---------- */

  // Shared records live inside a space: "~<spaceId>/<key>" (docs/SHARING.md section 2)
  var SPACE_KEY_PATTERN = /^~(sp_[A-Za-z0-9]{12,32})\/(.+)$/;
  var SPACE_INFO = 'space:info';
  var PERSON_PREFIX = 'person:';
  var EXPENSE_PREFIX = 'expense:';
  var PAYMENT_PREFIX = 'payment:';
  var CONFIRM_PREFIX = 'confirm:';
  // The shell's own record of who I am in a space: "space:<spaceId>" { me, role, name, guest? }
  var MEMBERSHIP_PREFIX = 'space:';
  var SETTINGS_KEY = 'settings:self';
  var SUMMARY_KEY = 'split:summary';
  var UNDO_KEY = 'undo:last';
  // Things jess asked for that need the page on screen (Messages, leaving): done on next open
  var PENDING_PREFIX = 'pending:';
  var WIDGET_KEY = 'widget:balance';
  var WIDGET_VERSION = 1;
  var TITLE_MAX = 80;
  var NAME_MAX = 60;
  var MAX_CENTS = 100000000;
  var ID_CHARACTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

  // Make It Yours (settings:self), basic first
  var CHOICES = {
    theme: ['auto', 'light', 'dark'],
    textSize: ['m', 's', 'l', 'xl'],
    payApp: ['venmo', 'cashapp', 'paypal'],
    cents: [true, false]
  };

  var HOW_LABELS = { venmo: 'Venmo', cashapp: 'Cash App', paypal: 'PayPal', other: 'Another way' };

  // Face colours, picked by name so a person has the same face in every tab
  var FACE_COLOURS = ['#FFBF00', '#9CAF88', '#FF8A65', '#C9F24D', '#7FB7E8', '#F2A7C3', '#B9A3E3', '#F5D06F'];

  var NUMBER_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  // Words of the one line that are never a title or a name
  var FILLER_WORDS = ['with', 'and', 'for', 'split', 'paid', 'pay', '&', 'me', 'i', 'on', 'the', 'a', 'an', 'ways', 'way', 'between', 'us', 'of', 'to', 'in'];

  /* ---------- Small helpers ---------- */

  function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function setOp(key, value) {
    return { op: 'set', key: key, value: value };
  }

  function deleteOp(key) {
    return { op: 'delete', key: key };
  }

  function recordValue(records, key) {
    for (var index = 0; index < records.length; index += 1) {
      if (records[index].key === key) {
        return records[index].value;
      }
    }
    return null;
  }

  function recordsWithPrefix(records, prefix) {
    var found = [];
    for (var index = 0; index < records.length; index += 1) {
      if (records[index].key.indexOf(prefix) === 0) {
        found.push(records[index]);
      }
    }
    return found;
  }

  function sharedKey(spaceId, innerKey) {
    return '~' + spaceId + '/' + innerKey;
  }

  // { spaceId, innerKey } for a shared key, else null
  function spaceKeyParts(key) {
    var match = SPACE_KEY_PATTERN.exec(key);
    if (match === null) {
      return null;
    }
    return { spaceId: match[1], innerKey: match[2] };
  }

  function randomText(length, random) {
    var text = '';
    for (var index = 0; index < length; index += 1) {
      text += ID_CHARACTERS.charAt(Math.floor(random() * ID_CHARACTERS.length));
    }
    return text;
  }

  // Ids for new records. random is Math.random on the page; tests pass a seeded one.
  function idMaker(random) {
    function makeId(kind) {
      if (kind === 'space') {
        return 'sp_' + randomText(16, random);
      }
      if (kind === 'person') {
        return 'p' + randomText(9, random);
      }
      return randomText(12, random);
    }
    return makeId;
  }

  function capitalise(text) {
    var trimmed = String(text || '').trim();
    if (!trimmed) {
      return '';
    }
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }

  // Words said about a tab or an expense that never name it ("the Tahoe trip", "the dinner")
  var TAB_FILLER = /\b(the|trip|tab|one)\b/g;
  var EXPENSE_FILLER = /\b(the|a|an|my|that|last)\b/g;

  // Lower case, the filler words gone, single spaces
  function withoutWords(text, fillerPattern) {
    var lower = String(text || '').toLowerCase();
    var withoutFiller = lower.replace(fillerPattern, ' ');
    return cleanText(withoutFiller, 200);
  }

  function cleanText(text, limit) {
    var collapsed = String(text || '').replace(/\s+/g, ' ');
    var trimmed = collapsed.trim();
    return trimmed.slice(0, limit);
  }

  function comparable(text) {
    var trimmed = String(text).trim();
    return trimmed.toLowerCase();
  }

  function sameName(first, second) {
    return comparable(first) === comparable(second);
  }

  function localDate(nowIso) {
    var date = new Date(nowIso);
    var month = String(date.getMonth() + 1);
    var day = String(date.getDate());
    return date.getFullYear() + '-' + (month.length < 2 ? '0' + month : month) + '-' + (day.length < 2 ? '0' + day : day);
  }

  // Dollars as said ("18.50") to whole cents; null when not a usable amount
  function centsFrom(dollars) {
    if (typeof dollars !== 'number' || !isFinite(dollars) || dollars <= 0) {
      return null;
    }
    var cents = Math.round(dollars * 100);
    if (cents <= 0 || cents > MAX_CENTS) {
      return null;
    }
    return cents;
  }

  function formatMoney(cents, settings) {
    var absolute = Math.abs(Math.round(cents));
    var dollars = Math.floor(absolute / 100);
    var rest = absolute % 100;
    var whole = '$' + dollars.toLocaleString('en-US');
    var showCents = !settings || settings.cents !== false || rest !== 0;
    if (!showCents) {
      return whole;
    }
    return whole + '.' + (rest < 10 ? '0' + rest : String(rest));
  }

  function faceColour(name) {
    var text = String(name || '').toLowerCase();
    var hash = 7;
    for (var index = 0; index < text.length; index += 1) {
      hash = (hash * 31 + text.charCodeAt(index)) % 1000003;
    }
    return FACE_COLOURS[hash % FACE_COLOURS.length];
  }

  /* ---------- Settings ---------- */

  function settingsFrom(value) {
    var saved = isPlainObject(value) ? value : {};
    var settings = {
      theme: 'auto',
      textSize: 'm',
      payApp: 'venmo',
      cents: true,
      name: ''
    };
    var fields = Object.keys(CHOICES);
    for (var index = 0; index < fields.length; index += 1) {
      var field = fields[index];
      if (CHOICES[field].indexOf(saved[field]) !== -1) {
        settings[field] = saved[field];
      }
    }
    if (typeof saved.name === 'string') {
      settings.name = cleanText(saved.name, NAME_MAX);
    }
    return settings;
  }

  // settings:self with Split's own settings; the look keys the settings engine wrote there
  // (founder, 2026-11-29) are kept as they are
  function settingsRecord(settings, existing) {
    var record = {};
    var saved = isPlainObject(existing) ? existing : {};
    var savedKeys = Object.keys(saved);
    for (var index = 0; index < savedKeys.length; index += 1) {
      record[savedKeys[index]] = saved[savedKeys[index]];
    }
    record.theme = settings.theme;
    record.textSize = settings.textSize;
    record.payApp = settings.payApp;
    record.cents = settings.cents;
    if (settings.name) {
      record.name = settings.name;
    }
    return record;
  }

  function isChoice(field, value) {
    if (field === 'name') {
      return typeof value === 'string' && cleanText(value, NAME_MAX).length > 0;
    }
    return Object.prototype.hasOwnProperty.call(CHOICES, field) && CHOICES[field].indexOf(value) !== -1;
  }

  function settingsAfterChange(settings, field, value) {
    var next = copyJson(settings);
    next[field] = field === 'name' ? capitalise(cleanText(value, NAME_MAX)) : value;
    return next;
  }

  /* ---------- Spaces (tabs) and people ---------- */

  function spaceIdsOf(records) {
    var ids = [];
    for (var index = 0; index < records.length; index += 1) {
      var parts = spaceKeyParts(records[index].key);
      if (parts !== null && parts.innerKey === SPACE_INFO && ids.indexOf(parts.spaceId) === -1) {
        ids.push(parts.spaceId);
      }
    }
    return ids;
  }

  function membershipOf(records, spaceId) {
    var value = recordValue(records, MEMBERSHIP_PREFIX + spaceId);
    return isPlainObject(value) ? value : null;
  }

  // My person id in a space: the shell's record; before the first sync of a tab I made, its owner
  function meIn(records, spaceId) {
    var membership = membershipOf(records, spaceId);
    if (membership !== null && typeof membership.me === 'string') {
      return membership.me;
    }
    var info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    if (membership === null && isPlainObject(info) && typeof info.owner === 'string') {
      return info.owner;
    }
    return null;
  }

  function isOwnerIn(records, spaceId) {
    var info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    var me = meIn(records, spaceId);
    return me !== null && isPlainObject(info) && info.owner === me;
  }

  function personIsGone(value) {
    return !isPlainObject(value) || typeof value.leftAt === 'string' || typeof value.removedAt === 'string';
  }

  // Everyone still in a space: me first, then in the order they were added
  function peopleIn(records, spaceId) {
    var me = meIn(records, spaceId);
    var prefix = sharedKey(spaceId, PERSON_PREFIX);
    var people = [];
    var found = recordsWithPrefix(records, prefix);
    for (var index = 0; index < found.length; index += 1) {
      var value = found[index].value;
      if (personIsGone(value)) {
        continue;
      }
      var id = found[index].key.slice(prefix.length);
      var person = { id: id, name: String(value.name), me: id === me, joined: typeof value.joinedAt === 'string', via: value.via || null };
      if (person.me) {
        people.unshift(person);
      } else {
        people.push(person);
      }
    }
    return people;
  }

  function personById(records, spaceId, personId) {
    var people = peopleIn(records, spaceId);
    for (var index = 0; index < people.length; index += 1) {
      if (people[index].id === personId) {
        return people[index];
      }
    }
    return null;
  }

  function personNamed(records, spaceId, name) {
    var people = peopleIn(records, spaceId);
    for (var index = 0; index < people.length; index += 1) {
      if (!people[index].me && sameName(people[index].name, name)) {
        return people[index];
      }
    }
    return null;
  }

  function nameOf(records, spaceId, personId) {
    var value = recordValue(records, sharedKey(spaceId, PERSON_PREFIX + personId));
    return isPlainObject(value) && typeof value.name === 'string' ? value.name : 'Someone';
  }

  // The tabs I am in (my person still there)
  function myTabs(records) {
    var tabs = [];
    var ids = spaceIdsOf(records);
    for (var index = 0; index < ids.length; index += 1) {
      var me = meIn(records, ids[index]);
      if (me === null) {
        continue;
      }
      var mine = recordValue(records, sharedKey(ids[index], PERSON_PREFIX + me));
      if (mine !== null && personIsGone(mine)) {
        continue;
      }
      tabs.push(ids[index]);
    }
    return tabs;
  }

  function othersIn(records, spaceId) {
    var others = [];
    var people = peopleIn(records, spaceId);
    for (var index = 0; index < people.length; index += 1) {
      if (!people[index].me) {
        others.push(people[index]);
      }
    }
    return others;
  }

  // On screen a tab is its name, else its people ("Aman, Priya"); never "group"
  function tabTitle(records, spaceId) {
    var info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    if (isPlainObject(info) && typeof info.name === 'string' && info.name.trim()) {
      return info.name;
    }
    var names = [];
    var others = othersIn(records, spaceId);
    for (var index = 0; index < others.length; index += 1) {
      names.push(others[index].name);
    }
    return names.length ? names.join(', ') : 'Just You';
  }

  // Every name I share a tab with, once each (for the line's chips and jess)
  function knownNames(records) {
    var names = [];
    var tabs = myTabs(records);
    for (var tabIndex = 0; tabIndex < tabs.length; tabIndex += 1) {
      var others = othersIn(records, tabs[tabIndex]);
      for (var index = 0; index < others.length; index += 1) {
        var already = false;
        for (var nameIndex = 0; nameIndex < names.length; nameIndex += 1) {
          if (sameName(names[nameIndex], others[index].name)) {
            already = true;
          }
        }
        if (!already) {
          names.push(others[index].name);
        }
      }
    }
    return names;
  }

  // My own name: Make It Yours, else what I am called in any tab
  function myName(records, settings) {
    if (settings && settings.name) {
      return settings.name;
    }
    var tabs = myTabs(records);
    for (var index = 0; index < tabs.length; index += 1) {
      var me = personById(records, tabs[index], meIn(records, tabs[index]));
      if (me !== null && me.name) {
        return me.name;
      }
    }
    return '';
  }

  // Fluid tabs: the tab whose other people are exactly these names (same people = same tab)
  function tabForNames(records, names) {
    var tabs = myTabs(records);
    for (var index = 0; index < tabs.length; index += 1) {
      var others = othersIn(records, tabs[index]);
      if (others.length !== names.length) {
        continue;
      }
      var allFound = true;
      for (var nameIndex = 0; nameIndex < names.length; nameIndex += 1) {
        if (personNamed(records, tabs[index], names[nameIndex]) === null) {
          allFound = false;
        }
      }
      if (allFound) {
        return tabs[index];
      }
    }
    return null;
  }

  // A tab as said: its name ("the Tahoe trip"), or its people ("Aman and Priya")
  function tabByWords(records, words) {
    var said = withoutWords(words, TAB_FILLER);
    if (!said) {
      return null;
    }
    var tabs = myTabs(records);
    var fits = [];
    for (var index = 0; index < tabs.length; index += 1) {
      var info = recordValue(records, sharedKey(tabs[index], SPACE_INFO));
      var name = isPlainObject(info) && typeof info.name === 'string' ? info.name : '';
      var cleanedName = withoutWords(name, TAB_FILLER);
      if (cleanedName && (cleanedName === said || cleanedName.indexOf(said) !== -1 || said.indexOf(cleanedName) !== -1)) {
        fits.push(tabs[index]);
      }
    }
    if (fits.length === 1) {
      return fits[0];
    }
    var saidNames = said.split(/\s*(?:,|\band\b|&)\s*/);
    var cleanNames = [];
    for (var nameIndex = 0; nameIndex < saidNames.length; nameIndex += 1) {
      if (saidNames[nameIndex].trim()) {
        cleanNames.push(saidNames[nameIndex].trim());
      }
    }
    return tabForNames(records, cleanNames);
  }

  function liveRecordsIn(records, spaceId, prefix) {
    var found = recordsWithPrefix(records, sharedKey(spaceId, prefix));
    var live = [];
    for (var index = 0; index < found.length; index += 1) {
      var value = found[index].value;
      if (isPlainObject(value) && typeof value.deletedAt !== 'string') {
        live.push({ key: found[index].key, id: found[index].key.slice(sharedKey(spaceId, prefix).length), value: value });
      }
    }
    return live;
  }

  function expensesIn(records, spaceId) {
    return liveRecordsIn(records, spaceId, EXPENSE_PREFIX);
  }

  function paymentsIn(records, spaceId) {
    return liveRecordsIn(records, spaceId, PAYMENT_PREFIX);
  }

  // The tab with the latest expense, for "split N ways" with no names
  function lastTab(records) {
    var best = null;
    var bestAt = '';
    var tabs = myTabs(records);
    for (var index = 0; index < tabs.length; index += 1) {
      var expenses = expensesIn(records, tabs[index]);
      for (var expenseIndex = 0; expenseIndex < expenses.length; expenseIndex += 1) {
        var at = String(expenses[expenseIndex].value.createdAt || '');
        if (best === null || at > bestAt) {
          best = tabs[index];
          bestAt = at;
        }
      }
    }
    return best;
  }

  /* ---------- Money ---------- */

  // Each person's part in cents, summing to the amount exactly. Equal: everyone pays the same
  // whole cents and the payer takes the leftover pennies (penny rule "payer"); when the payer is
  // not in it, the first people take one each. Exact: the parts given, the rest split equally.
  // Shares: by weight, leftover pennies as equal. Returns { owed } or { problem }.
  function computeOwed(amount, inIds, paidBy, mode, parts) {
    if (!Array.isArray(inIds) || inIds.length === 0) {
      return { problem: 'nobody' };
    }
    var owed = {};
    if (mode === 'shares') {
      var totalWeight = 0;
      for (var weightIndex = 0; weightIndex < inIds.length; weightIndex += 1) {
        var weight = parts && typeof parts[inIds[weightIndex]] === 'number' ? parts[inIds[weightIndex]] : 1;
        if (weight < 0) {
          return { problem: 'bad-parts' };
        }
        totalWeight += weight;
      }
      if (totalWeight <= 0) {
        return { problem: 'bad-parts' };
      }
      var given = 0;
      for (var shareIndex = 0; shareIndex < inIds.length; shareIndex += 1) {
        var share = parts && typeof parts[inIds[shareIndex]] === 'number' ? parts[inIds[shareIndex]] : 1;
        owed[inIds[shareIndex]] = Math.floor(amount * share / totalWeight);
        given += owed[inIds[shareIndex]];
      }
      spreadLeftover(owed, amount - given, inIds, paidBy);
      return { owed: owed };
    }
    var fixed = 0;
    var open = [];
    for (var index = 0; index < inIds.length; index += 1) {
      var id = inIds[index];
      if (mode === 'exact' && parts && typeof parts[id] === 'number') {
        if (!Number.isInteger(parts[id]) || parts[id] < 0) {
          return { problem: 'bad-parts' };
        }
        owed[id] = parts[id];
        fixed += parts[id];
      } else {
        open.push(id);
      }
    }
    if (fixed > amount || (open.length === 0 && fixed !== amount)) {
      return { problem: 'parts-sum' };
    }
    if (open.length > 0) {
      var rest = amount - fixed;
      var each = Math.floor(rest / open.length);
      for (var openIndex = 0; openIndex < open.length; openIndex += 1) {
        owed[open[openIndex]] = each;
      }
      spreadLeftover(owed, rest - each * open.length, open, paidBy);
    }
    return { owed: owed };
  }

  function spreadLeftover(owed, leftover, ids, paidBy) {
    if (leftover <= 0) {
      return;
    }
    if (ids.indexOf(paidBy) !== -1) {
      owed[paidBy] += leftover;
      return;
    }
    for (var index = 0; index < leftover; index += 1) {
      owed[ids[index % ids.length]] += 1;
    }
  }

  // 'waiting' (no answer yet), 'landed' (Got It) or 'notyet' (Not Yet)
  function paymentState(records, spaceId, paymentId) {
    var confirm = recordValue(records, sharedKey(spaceId, CONFIRM_PREFIX + paymentId));
    if (!isPlainObject(confirm)) {
      return 'waiting';
    }
    return confirm.landed === true ? 'landed' : 'notyet';
  }

  // What `from` owes `to` in one tab; only payments the person paid confirmed count. Negative:
  // `to` owes `from`.
  function owes(records, spaceId, from, to) {
    var total = 0;
    var expenses = expensesIn(records, spaceId);
    for (var index = 0; index < expenses.length; index += 1) {
      var expense = expenses[index].value;
      var owed = isPlainObject(expense.owed) ? expense.owed : {};
      if (expense.paidBy === to && typeof owed[from] === 'number') {
        total += owed[from];
      }
      if (expense.paidBy === from && typeof owed[to] === 'number') {
        total -= owed[to];
      }
    }
    var payments = paymentsIn(records, spaceId);
    for (var paymentIndex = 0; paymentIndex < payments.length; paymentIndex += 1) {
      var payment = payments[paymentIndex];
      if (paymentState(records, spaceId, payment.id) !== 'landed') {
        continue;
      }
      if (payment.value.from === from && payment.value.to === to) {
        total -= payment.value.amount;
      }
      if (payment.value.from === to && payment.value.to === from) {
        total += payment.value.amount;
      }
    }
    return total;
  }

  // A person's net in one tab: positive is owed to them
  function netIn(records, spaceId, personId) {
    var net = 0;
    var people = peopleIn(records, spaceId);
    var ids = [];
    for (var index = 0; index < people.length; index += 1) {
      ids.push(people[index].id);
    }
    // People who left still count while money is open with them
    var expenses = expensesIn(records, spaceId);
    for (var expenseIndex = 0; expenseIndex < expenses.length; expenseIndex += 1) {
      var owedIds = Object.keys(isPlainObject(expenses[expenseIndex].value.owed) ? expenses[expenseIndex].value.owed : {});
      owedIds.push(expenses[expenseIndex].value.paidBy);
      for (var owedIndex = 0; owedIndex < owedIds.length; owedIndex += 1) {
        if (ids.indexOf(owedIds[owedIndex]) === -1) {
          ids.push(owedIds[owedIndex]);
        }
      }
    }
    for (var idIndex = 0; idIndex < ids.length; idIndex += 1) {
      if (ids[idIndex] !== personId) {
        net += owes(records, spaceId, ids[idIndex], personId);
      }
    }
    return net;
  }

  // A payment between two people that waits for the person paid
  function waitingPayment(records, spaceId, from, to) {
    var payments = paymentsIn(records, spaceId);
    var latest = null;
    for (var index = 0; index < payments.length; index += 1) {
      var payment = payments[index];
      if (payment.value.from !== from || payment.value.to !== to) {
        continue;
      }
      if (paymentState(records, spaceId, payment.id) !== 'waiting') {
        continue;
      }
      if (latest === null || String(payment.value.createdAt) > String(latest.value.createdAt)) {
        latest = payment;
      }
    }
    return latest;
  }

  // Payments sent to me that wait for my Got It, newest first, across every tab
  function waitingForMe(records) {
    var waiting = [];
    var tabs = myTabs(records);
    for (var tabIndex = 0; tabIndex < tabs.length; tabIndex += 1) {
      var me = meIn(records, tabs[tabIndex]);
      var payments = paymentsIn(records, tabs[tabIndex]);
      for (var index = 0; index < payments.length; index += 1) {
        var payment = payments[index];
        if (payment.value.to === me && payment.value.from !== me && paymentState(records, tabs[tabIndex], payment.id) === 'waiting') {
          waiting.push({ spaceId: tabs[tabIndex], id: payment.id, key: payment.key, value: payment.value });
        }
      }
    }
    waiting.sort(compareNewestPayment);
    return waiting;
  }

  function compareNewestPayment(first, second) {
    var firstAt = String(first.value.createdAt || '');
    var secondAt = String(second.value.createdAt || '');
    if (firstAt === secondAt) {
      return 0;
    }
    return firstAt < secondAt ? 1 : -1;
  }

  // My payments the person paid said Not Yet to, so I can pay again
  function notYetFor(records, spaceId, from, to) {
    var payments = paymentsIn(records, spaceId);
    for (var index = payments.length - 1; index >= 0; index -= 1) {
      var payment = payments[index];
      if (payment.value.from === from && payment.value.to === to && paymentState(records, spaceId, payment.id) === 'notyet') {
        return payment;
      }
    }
    return null;
  }

  // A tab with no money in it that nobody else has joined (left behind by an Undo): not listed,
  // but still reused when the same people come back
  function isQuietTab(records, spaceId) {
    if (expensesIn(records, spaceId).length > 0 || paymentsIn(records, spaceId).length > 0) {
      return false;
    }
    var others = othersIn(records, spaceId);
    for (var index = 0; index < others.length; index += 1) {
      if (others[index].joined) {
        return false;
      }
    }
    return true;
  }

  function totals(records) {
    var net = 0;
    var owedToMe = 0;
    var iOwe = 0;
    var tabs = [];
    var ids = myTabs(records);
    for (var index = 0; index < ids.length; index += 1) {
      if (isQuietTab(records, ids[index])) {
        continue;
      }
      var me = meIn(records, ids[index]);
      var tabNet = netIn(records, ids[index], me);
      net += tabNet;
      if (tabNet > 0) {
        owedToMe += tabNet;
      } else {
        iOwe -= tabNet;
      }
      tabs.push({ id: ids[index], title: tabTitle(records, ids[index]), net: tabNet });
    }
    return { net: net, owedToMe: owedToMe, iOwe: iOwe, tabs: tabs };
  }

  /* ---------- The one line ---------- */

  // "Dinner 60 with Aman and Priya", "Aman paid 24 for gas", "Split the Uber three ways, 36",
  // "I had 20 of the 50 dinner with Maya". Names are matched against the people I share tabs
  // with; a capitalised word after "with" / "and" that is nobody yet is a new person.
  function parseLine(text, names) {
    var known = Array.isArray(names) ? names : [];
    var line = String(text || '').trim();
    var words = line.split(/\s+/);
    var parsed = { title: '', amount: null, names: [], newNames: [], paidBy: null, ways: null, mine: null };
    var titleWords = [];
    var amounts = [];
    for (var index = 0; index < words.length; index += 1) {
      var word = words[index];
      var cleaned = word.replace(/^[(]+|[,.!?;:)]+$/g, '');
      var lower = cleaned.toLowerCase();
      var previous = bareWord(words[index - 1]);
      var next = bareWord(words[index + 1]);
      if (!cleaned) {
        continue;
      }
      var money = /^\$?(\d{1,7}(?:\.\d{1,2})?)$/.exec(cleaned);
      if (money) {
        var numberValue = parseFloat(money[1]);
        if (next === 'ways' || next === 'way') {
          parsed.ways = Math.round(numberValue);
          continue;
        }
        amounts.push({ cents: Math.round(numberValue * 100), afterHad: previous === 'had' });
        continue;
      }
      if (NUMBER_WORDS[lower] !== undefined && (next === 'ways' || next === 'way')) {
        parsed.ways = NUMBER_WORDS[lower];
        continue;
      }
      if (lower === 'had' && (previous === 'i' || previous === 'me')) {
        continue;
      }
      var knownName = null;
      for (var nameIndex = 0; nameIndex < known.length; nameIndex += 1) {
        if (sameName(known[nameIndex], cleaned)) {
          knownName = known[nameIndex];
        }
      }
      var isAfterWith = previous === 'with' || previous === 'and' || previous === '&' || previous === 'between';
      var isPayer = next === 'paid' && index === 0;
      if (knownName !== null || (isPayer && /^[A-Z][a-z'-]+$/.test(cleaned))) {
        var name = knownName !== null ? knownName : cleaned;
        if (isPayer) {
          parsed.paidBy = name;
        }
        addName(parsed, name, knownName === null);
        continue;
      }
      if (FILLER_WORDS.indexOf(lower) !== -1) {
        continue;
      }
      if (isAfterWith && /^[A-Z][a-z'-]+$/.test(cleaned)) {
        addName(parsed, cleaned, true);
        continue;
      }
      titleWords.push(cleaned);
    }
    // "I had 20 of the 50": the larger is the total, the one after "had" is my part
    for (var amountIndex = 0; amountIndex < amounts.length; amountIndex += 1) {
      if (amounts[amountIndex].afterHad && amounts.length > 1) {
        parsed.mine = amounts[amountIndex].cents;
      } else if (parsed.amount === null) {
        parsed.amount = amounts[amountIndex].cents;
      }
    }
    parsed.title = capitalise(titleWords.join(' ')).slice(0, TITLE_MAX);
    return parsed;
  }

  // A neighbouring word without its punctuation, in lower case ("" past either end)
  function bareWord(word) {
    var withoutPunctuation = String(word || '').replace(/[,.!?;:]+$/g, '');
    return withoutPunctuation.toLowerCase();
  }

  function addName(parsed, name, isNew) {
    for (var index = 0; index < parsed.names.length; index += 1) {
      if (sameName(parsed.names[index], name)) {
        return;
      }
    }
    parsed.names.push(name);
    if (isNew) {
      parsed.newNames.push(name);
    }
  }

  /* ---------- Plans: each returns the ops to write, never writes ---------- */

  // A new tab for me and these names: space:info first (it makes the space on the server), then
  // my person, then theirs
  function planNewTab(records, me, otherNames, makeId) {
    var spaceId = makeId('space');
    var myId = makeId('person');
    var ops = [setOp(sharedKey(spaceId, SPACE_INFO), { owner: myId })];
    ops.push(setOp(sharedKey(spaceId, PERSON_PREFIX + myId), { name: me, by: myId }));
    var ids = {};
    for (var index = 0; index < otherNames.length; index += 1) {
      var personId = makeId('person');
      ids[otherNames[index].toLowerCase()] = personId;
      ops.push(setOp(sharedKey(spaceId, PERSON_PREFIX + personId), { name: capitalise(cleanText(otherNames[index], NAME_MAX)), by: myId }));
    }
    return { spaceId: spaceId, me: myId, ops: ops, ids: ids };
  }

  // Adds the names not in the tab yet. Returns { ops, added: [{ id, name }] }.
  function planAddPeople(records, spaceId, names, makeId) {
    var me = meIn(records, spaceId);
    var ops = [];
    var added = [];
    for (var index = 0; index < names.length; index += 1) {
      var name = capitalise(cleanText(names[index], NAME_MAX));
      if (!name || personNamed(records, spaceId, name) !== null) {
        continue;
      }
      var duplicate = false;
      for (var addedIndex = 0; addedIndex < added.length; addedIndex += 1) {
        if (sameName(added[addedIndex].name, name)) {
          duplicate = true;
        }
      }
      if (duplicate) {
        continue;
      }
      var personId = makeId('person');
      ops.push(setOp(sharedKey(spaceId, PERSON_PREFIX + personId), { name: name, by: me }));
      added.push({ id: personId, name: name });
    }
    return { ops: ops, added: added };
  }

  // An expense. input: { title, amount (cents), paidBy (name or null for me), names (others in
  // it), spaceId (a tab already chosen, or null), ways, mine (my part in cents, or null), parts
  // ([{ name, value }] or null), partsAre ('dollars' cents / 'shares'), date, myName }.
  // Returns { ops, spaceId, key, added } or { problem }.
  function planAddExpense(records, input, nowIso, makeId) {
    var amount = input.amount;
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > MAX_CENTS) {
      return { problem: 'no-amount' };
    }
    var names = Array.isArray(input.names) ? input.names.slice() : [];
    if (typeof input.paidBy === 'string' && input.paidBy && !sameName(input.paidBy, 'me')) {
      var payerListed = false;
      for (var nameIndex = 0; nameIndex < names.length; nameIndex += 1) {
        if (sameName(names[nameIndex], input.paidBy)) {
          payerListed = true;
        }
      }
      if (!payerListed) {
        names.push(input.paidBy);
      }
    }
    var ops = [];
    var spaceId = input.spaceId || null;
    var added = [];
    if (spaceId === null && names.length === 0) {
      var last = lastTab(records);
      var lastCount = last === null ? 0 : othersIn(records, last).length + 1;
      if (last === null || (typeof input.ways === 'number' && input.ways !== lastCount)) {
        return { problem: 'who' };
      }
      spaceId = last;
    }
    if (spaceId === null) {
      spaceId = tabForNames(records, names);
    }
    if (spaceId === null) {
      if (!input.myName) {
        return { problem: 'my-name' };
      }
      var tab = planNewTab(records, input.myName, names, makeId);
      spaceId = tab.spaceId;
      ops = ops.concat(tab.ops);
      for (var newIndex = 0; newIndex < names.length; newIndex += 1) {
        added.push({ id: tab.ids[names[newIndex].toLowerCase()], name: capitalise(names[newIndex]) });
      }
    } else if (names.length > 0) {
      // Named people missing from a named tab join it
      var joining = planAddPeople(records, spaceId, names, makeId);
      ops = ops.concat(joining.ops);
      added = added.concat(joining.added);
    }
    var afterPeople = applyOps(records, ops);
    var me = meIn(afterPeople, spaceId);
    var inIds = [];
    if (names.length > 0 && input.spaceId) {
      inIds.push(me);
      for (var inIndex = 0; inIndex < names.length; inIndex += 1) {
        var listed = personNamed(afterPeople, spaceId, names[inIndex]);
        if (listed !== null && inIds.indexOf(listed.id) === -1) {
          inIds.push(listed.id);
        }
      }
    } else {
      var everyone = peopleIn(afterPeople, spaceId);
      for (var everyoneIndex = 0; everyoneIndex < everyone.length; everyoneIndex += 1) {
        inIds.push(everyone[everyoneIndex].id);
      }
    }
    if (inIds.length < 2) {
      return { problem: 'who' };
    }
    var paidBy = me;
    if (typeof input.paidBy === 'string' && input.paidBy && !sameName(input.paidBy, 'me')) {
      var payer = personNamed(afterPeople, spaceId, input.paidBy);
      if (payer === null) {
        return { problem: 'who' };
      }
      paidBy = payer.id;
    }
    var split = splitFor(afterPeople, spaceId, inIds, input, me);
    if (split.problem) {
      return { problem: split.problem };
    }
    var computed = computeOwed(amount, inIds, paidBy, split.mode, split.parts);
    if (computed.problem) {
      return { problem: computed.problem };
    }
    var expenseId = makeId('expense');
    var key = sharedKey(spaceId, EXPENSE_PREFIX + expenseId);
    var value = {
      title: cleanText(input.title, TITLE_MAX) || 'Expense',
      amount: amount,
      date: typeof input.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : localDate(nowIso),
      paidBy: paidBy,
      split: { mode: split.mode, in: inIds },
      owed: computed.owed,
      by: me,
      createdAt: nowIso
    };
    if (split.parts) {
      value.split.parts = split.parts;
    }
    ops.push(setOp(key, value));
    return { ops: ops, spaceId: spaceId, key: key, added: added };
  }

  // The split mode and parts by person id, from "I had 20" (mine) or named parts
  function splitFor(records, spaceId, inIds, input, me) {
    var hasParts = Array.isArray(input.parts) && input.parts.length > 0;
    if (typeof input.mine !== 'number' && !hasParts) {
      return { mode: 'equal', parts: null };
    }
    var mode = input.partsAre === 'shares' ? 'shares' : 'exact';
    var parts = {};
    if (typeof input.mine === 'number') {
      parts[me] = input.mine;
    }
    var list = hasParts ? input.parts : [];
    for (var index = 0; index < list.length; index += 1) {
      var entry = list[index];
      var personId = sameName(entry.name, 'me') || sameName(entry.name, 'i') ? me : null;
      if (personId === null) {
        var person = personNamed(records, spaceId, entry.name);
        personId = person === null ? null : person.id;
      }
      if (personId === null || inIds.indexOf(personId) === -1 || typeof entry.value !== 'number' || entry.value < 0) {
        return { problem: 'bad-parts' };
      }
      parts[personId] = entry.value;
    }
    return { mode: mode, parts: parts };
  }

  // The latest live expense whose title fits the words, across my tabs (or one tab)
  function expenseByWords(records, words, spaceId) {
    var said = withoutWords(words, EXPENSE_FILLER);
    var tabs = spaceId ? [spaceId] : myTabs(records);
    var best = null;
    for (var tabIndex = 0; tabIndex < tabs.length; tabIndex += 1) {
      var expenses = expensesIn(records, tabs[tabIndex]);
      for (var index = 0; index < expenses.length; index += 1) {
        var title = String(expenses[index].value.title).toLowerCase();
        var fits = !said || title === said || title.indexOf(said) !== -1 || said.indexOf(title) !== -1;
        if (!fits) {
          continue;
        }
        var candidate = { spaceId: tabs[tabIndex], id: expenses[index].id, key: expenses[index].key, value: expenses[index].value };
        if (best === null || String(candidate.value.createdAt) > String(best.value.createdAt)) {
          best = candidate;
        }
      }
    }
    return best;
  }

  // A change to an expense: { amount (cents), title, paidBy (person id), in (person ids) }.
  // The parts are worked out again; a mode with parts goes back to equal when people change.
  function planEditExpense(records, spaceId, key, patch, nowIso) {
    var current = recordValue(records, key);
    if (!isPlainObject(current)) {
      return { problem: 'no-expense' };
    }
    var me = meIn(records, spaceId);
    var next = copyJson(current);
    if (typeof patch.amount === 'number') {
      if (!Number.isInteger(patch.amount) || patch.amount <= 0 || patch.amount > MAX_CENTS) {
        return { problem: 'no-amount' };
      }
      next.amount = patch.amount;
    }
    if (typeof patch.title === 'string' && cleanText(patch.title, TITLE_MAX)) {
      next.title = cleanText(patch.title, TITLE_MAX);
    }
    if (typeof patch.paidBy === 'string') {
      next.paidBy = patch.paidBy;
    }
    var inIds = isPlainObject(next.split) && Array.isArray(next.split.in) ? next.split.in.slice() : Object.keys(next.owed || {});
    var peopleChanged = false;
    if (Array.isArray(patch.in)) {
      inIds = patch.in.slice();
      peopleChanged = true;
    }
    if (inIds.length < 1) {
      return { problem: 'who' };
    }
    var mode = isPlainObject(next.split) && next.split.mode ? next.split.mode : 'equal';
    var parts = isPlainObject(next.split) && isPlainObject(next.split.parts) ? next.split.parts : null;
    if (peopleChanged || typeof patch.amount === 'number') {
      mode = mode === 'shares' && !peopleChanged ? 'shares' : 'equal';
      parts = mode === 'shares' ? parts : null;
    }
    var computed = computeOwed(next.amount, inIds, next.paidBy, mode, parts);
    if (computed.problem) {
      return { problem: computed.problem };
    }
    next.split = { mode: mode, in: inIds };
    if (parts) {
      next.split.parts = parts;
    }
    next.owed = computed.owed;
    next.by = me;
    next.editedAt = nowIso;
    return { ops: [setOp(key, next)], value: next };
  }

  // Deleting keeps the record with deletedAt (Undo and history); it leaves every balance
  function planDeleteExpense(records, spaceId, key, nowIso) {
    var current = recordValue(records, key);
    if (!isPlainObject(current)) {
      return { problem: 'no-expense' };
    }
    var next = copyJson(current);
    next.deletedAt = nowIso;
    next.by = meIn(records, spaceId);
    return { ops: [setOp(key, next)] };
  }

  // A payment from `from` to `to`. When I am the one paid (Got Paid), its confirm is written in
  // the same change: I am the one who confirms. Otherwise it waits for the person paid.
  function planPayment(records, spaceId, from, to, amount, how, nowIso, makeId) {
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0 || amount > MAX_CENTS) {
      return { problem: 'no-amount' };
    }
    var me = meIn(records, spaceId);
    if (from !== me && to !== me) {
      return { problem: 'not-mine' };
    }
    var paymentId = makeId('payment');
    var key = sharedKey(spaceId, PAYMENT_PREFIX + paymentId);
    var value = { from: from, to: to, amount: amount, date: localDate(nowIso), how: HOW_LABELS[how] ? how : 'other', by: me, createdAt: nowIso };
    if (to !== me) {
      value.notify = nameOf(records, spaceId, me) + ' paid you ' + formatMoney(amount, null);
    }
    var ops = [setOp(key, value)];
    if (to === me) {
      ops.push(setOp(sharedKey(spaceId, CONFIRM_PREFIX + paymentId), { by: me, at: nowIso, landed: true }));
    }
    return { ops: ops, key: key, id: paymentId };
  }

  // Got It (landed true) or Not Yet (false): only the person paid
  function planConfirm(records, spaceId, paymentId, landed, nowIso) {
    var payment = recordValue(records, sharedKey(spaceId, PAYMENT_PREFIX + paymentId));
    var me = meIn(records, spaceId);
    if (!isPlainObject(payment) || payment.to !== me) {
      return { problem: 'not-mine' };
    }
    return { ops: [setOp(sharedKey(spaceId, CONFIRM_PREFIX + paymentId), { by: me, at: nowIso, landed: landed === true })] };
  }

  function planRename(records, spaceId, name) {
    var info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    if (!isPlainObject(info)) {
      return { problem: 'no-tab' };
    }
    var next = copyJson(info);
    var clean = cleanText(name, TITLE_MAX);
    if (clean) {
      next.name = clean;
    } else {
      delete next.name;
    }
    return { ops: [setOp(sharedKey(spaceId, SPACE_INFO), next)] };
  }

  /* ---------- Applying, Undo and the summary ---------- */

  function applyOps(records, ops) {
    var next = records.slice();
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
        continue;
      }
      if (position === -1) {
        next.push({ key: op.key, value: op.value });
      } else {
        next[position] = { key: op.key, value: op.value };
      }
    }
    return next;
  }

  // Records Undo never takes back: the tab itself and its people (the server keeps people;
  // removing one is its own action), and the page's own bookkeeping
  function isUndoable(key) {
    var parts = spaceKeyParts(key);
    if (parts !== null) {
      return parts.innerKey !== SPACE_INFO && parts.innerKey.indexOf(PERSON_PREFIX) !== 0;
    }
    return key === SETTINGS_KEY;
  }

  // The ops that put these keys back as they were before `ops`
  function undoOpsFor(records, ops) {
    var undo = [];
    var seen = [];
    for (var index = 0; index < ops.length; index += 1) {
      var key = ops[index].key;
      if (seen.indexOf(key) !== -1 || !isUndoable(key)) {
        continue;
      }
      seen.push(key);
      var before = recordValue(records, key);
      if (before === null) {
        undo.push(deleteOp(key));
      } else {
        var restored = copyJson(before);
        delete restored.notify;
        undo.push(setOp(key, restored));
      }
    }
    return undo;
  }

  // Every change: its ops, then undo:last (what Undo puts back) and the summary the widget reads
  function finishChange(records, ops, words, nowIso, settings) {
    var undo = undoOpsFor(records, ops);
    var after = applyOps(records, ops);
    var finished = ops.slice();
    if (undo.length > 0) {
      finished.push(setOp(UNDO_KEY, { ops: undo, text: cleanText(words, 200) || 'Change', at: nowIso }));
    }
    finished.push(setOp(SUMMARY_KEY, summaryRecord(after, settings, nowIso)));
    return finished;
  }

  // Undo: the saved ops, the undo record gone, the summary again
  function planUndo(records, nowIso, settings) {
    var saved = recordValue(records, UNDO_KEY);
    if (!isPlainObject(saved) || !Array.isArray(saved.ops) || saved.ops.length === 0) {
      return { problem: 'nothing' };
    }
    var ops = copyJson(saved.ops);
    var after = applyOps(records, ops);
    ops.push(deleteOp(UNDO_KEY));
    ops.push(setOp(SUMMARY_KEY, summaryRecord(after, settings, nowIso)));
    return { ops: ops, text: saved.text };
  }

  function summaryRecord(records, settings, nowIso) {
    var sums = totals(records);
    var label = sums.net > 0 ? 'Owed to You' : sums.net < 0 ? 'You Owe' : 'All Settled';
    var tabs = [];
    var sorted = sums.tabs.slice();
    sorted.sort(compareByOpenMoney);
    for (var index = 0; index < sorted.length && tabs.length < 8; index += 1) {
      var tab = sorted[index];
      tabs.push({
        id: tab.id,
        title: tab.title.slice(0, 60),
        net: tab.net,
        amount: tab.net === 0 ? 'Settled' : formatMoney(tab.net, settings),
        owed: tab.net > 0,
        owe: tab.net < 0
      });
    }
    var waiting = waitingForMe(records);
    var next = '';
    if (waiting.length > 0) {
      next = nameOf(records, waiting[0].spaceId, waiting[0].value.from) + ' paid you ' + formatMoney(waiting[0].value.amount, settings);
    } else if (tabs.length > 0 && tabs[0].net !== 0) {
      next = tabs[0].title;
    }
    return {
      net: sums.net,
      owedToMe: sums.owedToMe,
      iOwe: sums.iOwe,
      label: label,
      amount: formatMoney(sums.net, settings),
      owed: sums.net > 0,
      owe: sums.net < 0,
      next: next.slice(0, 80),
      waiting: waiting.length,
      tabs: tabs,
      at: nowIso
    };
  }

  function compareByOpenMoney(first, second) {
    return Math.abs(second.net) - Math.abs(first.net);
  }

  /* ---------- Paying out (the shell opens the app; links never show on screen) ---------- */

  function payLink(how, cents, note) {
    var amount = (cents / 100).toFixed(2);
    if (how === 'venmo') {
      return 'https://venmo.com/?txn=pay&amount=' + amount + '&note=' + encodeURIComponent(note || 'Split');
    }
    if (how === 'cashapp') {
      return 'https://cash.app/';
    }
    if (how === 'paypal') {
      return 'https://www.paypal.com/myaccount/transfer/homepage/pay';
    }
    return null;
  }

  /* ---------- The widget (docs/WIDGETS.md) ---------- */

  var INK = { light: '#111111', dark: '#F5F5F2' };
  var INK_2 = { light: '#5E5E5E', dark: '#A8A8A3' };
  var OWED = { light: '#1F8A5B', dark: '#4CC38A' };
  var OWE = { light: '#C4521F', dark: '#FF8A4C' };
  var PAPER = { light: '#DDF7F4', dark: '#10302D' };

  // The amount in green (owed to me), orange (I owe) or ink (settled): three texts, one shown.
  // A colour choice takes one binding and cannot nest, so each colour is its own piece.
  function amountPieces(binding, style) {
    return [
      { text: binding + '.amount', style: style, color: OWED, if: binding + '.owed' },
      { text: binding + '.amount', style: style, color: OWE, if: binding + '.owe' },
      { text: binding + '.amount', style: style, color: INK, unless: binding + '.net' }
    ];
  }

  function widgetRecords() {
    var hero = [{ text: '$sum.label', style: 'caption', color: INK_2 }].concat(amountPieces('$sum', 'title'));
    var small = { vstack: [
      { text: 'Split', style: 'headline', color: INK },
      { spacer: true },
      { vstack: hero, spacing: 2, align: 'leading' },
      { text: '$sum.next', style: 'caption', color: INK_2, lines: 1, if: '$sum.next' }
    ], spacing: 4, align: 'leading' };
    var tabRow = { hstack: [{ text: '$item.title', style: 'caption', color: INK, lines: 1 }, { spacer: true }].concat(amountPieces('$item', 'caption')) };
    var medium = { hstack: [
      { vstack: [{ text: 'Split', style: 'headline', color: INK }, { spacer: true }].concat(hero), spacing: 2, align: 'leading' },
      { spacer: true },
      { list: '$sum.tabs', limit: 3, row: tabRow, empty: 'Nobody yet', more: '+$more more' }
    ], spacing: 12 };
    var large = { vstack: [
      { text: 'Split', style: 'headline', color: INK },
      { vstack: hero, spacing: 2, align: 'leading' },
      { text: '$sum.next', style: 'caption', color: INK_2, lines: 1, if: '$sum.next' },
      { divider: true },
      { list: '$sum.tabs', limit: 6, row: tabRow, empty: 'Nobody yet', more: '+$more more' },
      { spacer: true }
    ], spacing: 6, align: 'leading' };
    var value = {
      version: WIDGET_VERSION,
      name: 'Split',
      background: PAPER,
      sources: { sum: { record: SUMMARY_KEY } },
      small: small,
      medium: medium,
      large: large
    };
    // For a build that refuses colour pairs: one colour each, small only
    var plainSmall = { vstack: [
      { text: 'Split', style: 'headline' },
      { spacer: true },
      { text: '$sum.label', style: 'caption', color: 'secondary' },
      { text: '$sum.amount', style: 'title' },
      { text: '$sum.next', style: 'caption', color: 'secondary', lines: 1, if: '$sum.next' }
    ], spacing: 2, align: 'leading' };
    var plain = { version: WIDGET_VERSION, name: 'Split', sources: { sum: { record: SUMMARY_KEY } }, small: plainSmall };
    return { key: WIDGET_KEY, value: value, plain: plain };
  }

  function sameWidget(existing, wanted) {
    return isPlainObject(existing) && existing.version === wanted.version && JSON.stringify(existing.small) === JSON.stringify(wanted.small);
  }

  return {
    SPACE_INFO: SPACE_INFO,
    PERSON_PREFIX: PERSON_PREFIX,
    EXPENSE_PREFIX: EXPENSE_PREFIX,
    PAYMENT_PREFIX: PAYMENT_PREFIX,
    CONFIRM_PREFIX: CONFIRM_PREFIX,
    MEMBERSHIP_PREFIX: MEMBERSHIP_PREFIX,
    SETTINGS_KEY: SETTINGS_KEY,
    SUMMARY_KEY: SUMMARY_KEY,
    UNDO_KEY: UNDO_KEY,
    PENDING_PREFIX: PENDING_PREFIX,
    WIDGET_KEY: WIDGET_KEY,
    CHOICES: CHOICES,
    HOW_LABELS: HOW_LABELS,
    copyJson: copyJson,
    setOp: setOp,
    deleteOp: deleteOp,
    recordValue: recordValue,
    recordsWithPrefix: recordsWithPrefix,
    sharedKey: sharedKey,
    spaceKeyParts: spaceKeyParts,
    idMaker: idMaker,
    capitalise: capitalise,
    cleanText: cleanText,
    sameName: sameName,
    localDate: localDate,
    centsFrom: centsFrom,
    formatMoney: formatMoney,
    faceColour: faceColour,
    settingsFrom: settingsFrom,
    settingsRecord: settingsRecord,
    isChoice: isChoice,
    settingsAfterChange: settingsAfterChange,
    spaceIdsOf: spaceIdsOf,
    membershipOf: membershipOf,
    meIn: meIn,
    isOwnerIn: isOwnerIn,
    peopleIn: peopleIn,
    personById: personById,
    personNamed: personNamed,
    nameOf: nameOf,
    myTabs: myTabs,
    othersIn: othersIn,
    tabTitle: tabTitle,
    knownNames: knownNames,
    myName: myName,
    tabForNames: tabForNames,
    tabByWords: tabByWords,
    expensesIn: expensesIn,
    paymentsIn: paymentsIn,
    lastTab: lastTab,
    isQuietTab: isQuietTab,
    computeOwed: computeOwed,
    paymentState: paymentState,
    owes: owes,
    netIn: netIn,
    waitingPayment: waitingPayment,
    waitingForMe: waitingForMe,
    notYetFor: notYetFor,
    totals: totals,
    parseLine: parseLine,
    planNewTab: planNewTab,
    planAddPeople: planAddPeople,
    planAddExpense: planAddExpense,
    expenseByWords: expenseByWords,
    planEditExpense: planEditExpense,
    planDeleteExpense: planDeleteExpense,
    planPayment: planPayment,
    planConfirm: planConfirm,
    planRename: planRename,
    applyOps: applyOps,
    undoOpsFor: undoOpsFor,
    finishChange: finishChange,
    planUndo: planUndo,
    summaryRecord: summaryRecord,
    payLink: payLink,
    widgetRecords: widgetRecords,
    sameWidget: sameWidget
  };
})();
/* copied from index.html: end */
  var Logic = SplitLogic;

  /* ======================================================================
     The tools. Each handler is (input, records, now) → { ops, result } or { refused, result }:
     input is the tool's arguments as manifest.json "agent" describes them; records are this
     Sidekick's records as [{ key, value }] (shared ones as "~<space>/<key>"); now is an ISO
     instant. Nothing is written here. Every change also writes undo:last and split:summary, as
     the page does (Logic.finishChange).
     ====================================================================== */

  function done(ops, text, extra) {
    var result = { text: text };
    if (extra) {
      var fields = Object.keys(extra);
      for (var index = 0; index < fields.length; index += 1) {
        result[fields[index]] = extra[fields[index]];
      }
    }
    return { ops: ops, result: result };
  }

  function refuse(reason, text) {
    return { refused: reason, result: { text: text } };
  }

  function settingsOf(records) {
    return Logic.settingsFrom(Logic.recordValue(records, Logic.SETTINGS_KEY));
  }

  // New record ids, random as the page's
  function idsFor() {
    return Logic.idMaker(Math.random);
  }

  function finish(records, ops, words, now) {
    return Logic.finishChange(records, ops, words, now, settingsOf(records));
  }

  function money(records, cents) {
    return Logic.formatMoney(cents, settingsOf(records));
  }

  function textOrNull(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  function namesFrom(list) {
    var names = [];
    var items = Array.isArray(list) ? list : [];
    for (var index = 0; index < items.length; index += 1) {
      var name = textOrNull(items[index]);
      if (name !== null && !Logic.sameName(name, 'me') && !Logic.sameName(name, 'i')) {
        names.push(Logic.capitalise(name));
      }
    }
    return names;
  }

  function listWords(names) {
    if (names.length <= 1) {
      return names.join('');
    }
    var allButLast = names.slice(0, -1);
    return allButLast.join(', ') + ' and ' + names[names.length - 1];
  }

  // The tab the words name, { spaceId } or { refusal }; no words gives { spaceId: null }
  function tabSaid(records, words) {
    var said = textOrNull(words);
    if (said === null) {
      return { spaceId: null };
    }
    var spaceId = Logic.tabByWords(records, said);
    if (spaceId === null) {
      return { refusal: refuse('no-tab', 'No tab like “' + said + '”') };
    }
    return { spaceId: spaceId };
  }

  // The tabs a person is in with me (one tab when said)
  function tabsWith(records, name, spaceId) {
    var found = [];
    var tabs = spaceId ? [spaceId] : Logic.myTabs(records);
    for (var index = 0; index < tabs.length; index += 1) {
      var person = Logic.personNamed(records, tabs[index], name);
      if (person !== null) {
        found.push({ spaceId: tabs[index], person: person });
      }
    }
    return found;
  }

  function personRefusal(name) {
    return refuse('no-person', 'Nobody called ' + Logic.capitalise(name) + ' in Split');
  }

  /* ---------- Expenses ---------- */

  function addExpense(input, records, now) {
    var cents = Logic.centsFrom(input.amount);
    if (cents === null) {
      return refuse('no-amount', 'How much was it?');
    }
    var tab = tabSaid(records, input.tab);
    if (tab.refusal) {
      return tab.refusal;
    }
    var parts = null;
    if (Array.isArray(input.parts) && input.parts.length > 0) {
      parts = [];
      for (var index = 0; index < input.parts.length; index += 1) {
        var part = input.parts[index] || {};
        var value = input.partsAre === 'shares' ? part.amount : Logic.centsFrom(part.amount);
        if (typeof value !== 'number' || typeof part.name !== 'string') {
          return refuse('bad-parts', 'Say each part again');
        }
        parts.push({ name: part.name, value: value });
      }
    }
    var settings = settingsOf(records);
    var plan = Logic.planAddExpense(records, {
      title: Logic.capitalise(textOrNull(input.title) || 'Expense'),
      amount: cents,
      paidBy: textOrNull(input.paidBy),
      names: namesFrom(input.with),
      spaceId: tab.spaceId,
      ways: typeof input.ways === 'number' ? input.ways : null,
      mine: null,
      parts: parts,
      partsAre: input.partsAre === 'shares' ? 'shares' : 'dollars',
      date: textOrNull(input.date),
      myName: Logic.myName(records, settings)
    }, now, idsFor(now));
    if (plan.problem === 'my-name') {
      return refuse('my-name', 'What’s your name? Say “my name is …”');
    }
    if (plan.problem === 'who') {
      return refuse('who', 'Who was it with?');
    }
    if (plan.problem) {
      return refuse(plan.problem, 'The parts don’t add up to ' + money(records, cents));
    }
    var after = Logic.applyOps(records, plan.ops);
    var expense = Logic.recordValue(after, plan.key);
    var words = 'Added ' + expense.title + ' · ' + money(records, cents) + ' with ' + Logic.tabTitle(after, plan.spaceId);
    var extra = { key: plan.key, tab: Logic.tabTitle(after, plan.spaceId) };
    if (plan.added.length > 0) {
      var newNames = [];
      for (var addedIndex = 0; addedIndex < plan.added.length; addedIndex += 1) {
        newNames.push(plan.added[addedIndex].name);
      }
      extra.newPeople = newNames;
      words += '. New: ' + listWords(newNames);
    }
    return done(finish(records, plan.ops, words, now), words, extra);
  }

  function expenseNamed(records, input) {
    var tab = tabSaid(records, input.tab);
    if (tab.refusal) {
      return { refusal: tab.refusal };
    }
    var words = textOrNull(input.expense);
    if (words === null) {
      return { refusal: refuse('no-expense', 'Which expense?') };
    }
    var found = Logic.expenseByWords(records, words, tab.spaceId);
    if (found === null) {
      return { refusal: refuse('no-expense', 'No expense like “' + words + '”') };
    }
    return { expense: found };
  }

  function editExpense(input, records, now) {
    var named = expenseNamed(records, input);
    if (named.refusal) {
      return named.refusal;
    }
    var expense = named.expense;
    var spaceId = expense.spaceId;
    var patch = {};
    if (input.amount !== null && input.amount !== undefined) {
      var cents = Logic.centsFrom(input.amount);
      if (cents === null) {
        return refuse('no-amount', 'How much was it?');
      }
      patch.amount = cents;
    }
    if (textOrNull(input.title) !== null) {
      patch.title = Logic.capitalise(input.title);
    }
    var payerWords = textOrNull(input.paidBy);
    if (payerWords !== null) {
      if (Logic.sameName(payerWords, 'me') || Logic.sameName(payerWords, 'i')) {
        patch.paidBy = Logic.meIn(records, spaceId);
      } else {
        var payer = Logic.personNamed(records, spaceId, payerWords);
        if (payer === null) {
          return personRefusal(payerWords);
        }
        patch.paidBy = payer.id;
      }
    }
    var adding = namesFrom(input.add);
    var removing = namesFrom(input.remove);
    if (adding.length > 0 || removing.length > 0) {
      var inIds = expense.value.split && Array.isArray(expense.value.split.in) ? expense.value.split.in.slice() : Object.keys(expense.value.owed || {});
      for (var addIndex = 0; addIndex < adding.length; addIndex += 1) {
        var added = Logic.personNamed(records, spaceId, adding[addIndex]);
        if (added === null) {
          return personRefusal(adding[addIndex]);
        }
        if (inIds.indexOf(added.id) === -1) {
          inIds.push(added.id);
        }
      }
      for (var removeIndex = 0; removeIndex < removing.length; removeIndex += 1) {
        var removed = Logic.personNamed(records, spaceId, removing[removeIndex]);
        if (removed === null) {
          return personRefusal(removing[removeIndex]);
        }
        if (inIds.indexOf(removed.id) !== -1) {
          inIds.splice(inIds.indexOf(removed.id), 1);
        }
      }
      patch.in = inIds;
    }
    if (Object.keys(patch).length === 0) {
      return refuse('nothing-to-change', 'What should change on ' + expense.value.title + '?');
    }
    var plan = Logic.planEditExpense(records, spaceId, expense.key, patch, now);
    if (plan.problem) {
      return refuse(plan.problem, plan.problem === 'who' ? 'Someone has to be in it' : 'That doesn’t add up');
    }
    var words = 'Changed ' + plan.value.title + ' · ' + money(records, plan.value.amount);
    return done(finish(records, plan.ops, words, now), words, { key: expense.key });
  }

  function deleteExpense(input, records, now) {
    var named = expenseNamed(records, input);
    if (named.refusal) {
      return named.refusal;
    }
    var expense = named.expense;
    var plan = Logic.planDeleteExpense(records, expense.spaceId, expense.key, now);
    var words = 'Deleted ' + expense.value.title + ' · ' + money(records, expense.value.amount);
    return done(finish(records, plan.ops, words, now), words, { key: expense.key });
  }

  /* ---------- Balances ---------- */

  function netWords(records, name, net) {
    if (net > 0) {
      return name + ' owes you ' + money(records, net);
    }
    if (net < 0) {
      return 'You owe ' + name + ' ' + money(records, -net);
    }
    return 'You and ' + name + ' are settled';
  }

  // The expenses between me and one person in a tab, as "Dinner $42.00: you paid, Sam's part $14.00"
  function whyLines(records, spaceId, personId, name) {
    var me = Logic.meIn(records, spaceId);
    var lines = [];
    var expenses = Logic.expensesIn(records, spaceId);
    for (var index = 0; index < expenses.length; index += 1) {
      var value = expenses[index].value;
      var owed = value.owed || {};
      if (value.paidBy === me && typeof owed[personId] === 'number' && owed[personId] > 0) {
        lines.push(value.title + ' ' + money(records, value.amount) + ': you paid, ' + name + '’s part ' + money(records, owed[personId]));
      } else if (value.paidBy === personId && typeof owed[me] === 'number' && owed[me] > 0) {
        lines.push(value.title + ' ' + money(records, value.amount) + ': ' + name + ' paid, your part ' + money(records, owed[me]));
      }
    }
    return lines;
  }

  function balances(input, records) {
    var tab = tabSaid(records, input.tab);
    if (tab.refusal) {
      return tab.refusal;
    }
    var personWords = textOrNull(input.person);
    if (personWords !== null) {
      var places = tabsWith(records, personWords, tab.spaceId);
      if (places.length === 0) {
        return personRefusal(personWords);
      }
      var net = 0;
      var why = [];
      for (var index = 0; index < places.length; index += 1) {
        var me = Logic.meIn(records, places[index].spaceId);
        net += Logic.owes(records, places[index].spaceId, places[index].person.id, me);
        if (input.why === true) {
          why = why.concat(whyLines(records, places[index].spaceId, places[index].person.id, places[index].person.name));
        }
      }
      var text = netWords(records, places[0].person.name, net);
      if (why.length > 0) {
        text += '. ' + why.join('; ');
      }
      return done([], text, { net: net });
    }
    if (tab.spaceId !== null) {
      var spaceId = tab.spaceId;
      var myId = Logic.meIn(records, spaceId);
      var lines = [];
      var others = Logic.othersIn(records, spaceId);
      for (var otherIndex = 0; otherIndex < others.length; otherIndex += 1) {
        var owedToMe = Logic.owes(records, spaceId, others[otherIndex].id, myId);
        lines.push(netWords(records, others[otherIndex].name, owedToMe));
      }
      return done([], Logic.tabTitle(records, spaceId) + ': ' + lines.join('; '), { net: Logic.netIn(records, spaceId, myId) });
    }
    var sums = Logic.totals(records);
    if (sums.tabs.length === 0) {
      return done([], 'Nothing to split yet', { net: 0 });
    }
    var summary = sums.net > 0 ? 'Owed to you ' + money(records, sums.net) : sums.net < 0 ? 'You owe ' + money(records, -sums.net) : 'All settled';
    var tabLines = [];
    for (var tabIndex = 0; tabIndex < sums.tabs.length; tabIndex += 1) {
      var entry = sums.tabs[tabIndex];
      if (entry.net !== 0) {
        tabLines.push(entry.title + ' ' + (entry.net > 0 ? '+' : '−') + money(records, Math.abs(entry.net)));
      }
    }
    var overall = summary + (tabLines.length ? '. ' + tabLines.join('; ') : '');
    return done([], overall, { net: sums.net, owedToMe: sums.owedToMe, iOwe: sums.iOwe });
  }

  /* ---------- Settling ---------- */

  // Where money moves between me and a person: the tab said, the one tab we share, or the tabs
  // where it is owed in this direction. theyOwe true: they owe me.
  function settleTabs(records, name, tabWords, theyOwe) {
    var tab = tabSaid(records, tabWords);
    if (tab.refusal) {
      return { refusal: tab.refusal };
    }
    var places = tabsWith(records, name, tab.spaceId);
    if (places.length === 0) {
      return { refusal: personRefusal(name) };
    }
    var withMoney = [];
    for (var index = 0; index < places.length; index += 1) {
      var me = Logic.meIn(records, places[index].spaceId);
      var owed = theyOwe ? Logic.owes(records, places[index].spaceId, places[index].person.id, me) : Logic.owes(records, places[index].spaceId, me, places[index].person.id);
      if (owed > 0) {
        withMoney.push({ spaceId: places[index].spaceId, person: places[index].person, owed: owed });
      }
    }
    if (places.length === 1) {
      var only = places[0];
      var onlyMe = Logic.meIn(records, only.spaceId);
      var onlyOwed = theyOwe ? Logic.owes(records, only.spaceId, only.person.id, onlyMe) : Logic.owes(records, only.spaceId, onlyMe, only.person.id);
      return { places: [{ spaceId: only.spaceId, person: only.person, owed: Math.max(onlyOwed, 0) }] };
    }
    return { places: withMoney };
  }

  function pay(input, records, now) {
    var name = textOrNull(input.to);
    if (name === null) {
      return refuse('no-person', 'Who did you pay?');
    }
    var found = settleTabs(records, name, input.tab, false);
    if (found.refusal) {
      return found.refusal;
    }
    return planSettle(records, found.places, input.amount, input.how, now, false);
  }

  function gotPaid(input, records, now) {
    var name = textOrNull(input.from);
    if (name === null) {
      return refuse('no-person', 'Who paid you?');
    }
    var found = settleTabs(records, name, input.tab, true);
    if (found.refusal) {
      return found.refusal;
    }
    return planSettle(records, found.places, input.amount, 'other', now, true);
  }

  // One payment per tab: the amount said (one tab), or everything owed (each tab with money)
  function planSettle(records, places, amountSaid, how, now, toMe) {
    var makeId = idsFor(now);
    var said = amountSaid === null || amountSaid === undefined ? null : Logic.centsFrom(amountSaid);
    if (amountSaid !== null && amountSaid !== undefined && said === null) {
      return refuse('no-amount', 'How much?');
    }
    if (places.length === 0) {
      return refuse('settled', 'Nothing to settle');
    }
    if (said !== null && places.length > 1) {
      return refuse('which-tab', 'Which tab: ' + listWords(tabTitlesOf(records, places)) + '?');
    }
    var ops = [];
    var total = 0;
    var current = records;
    for (var index = 0; index < places.length; index += 1) {
      var place = places[index];
      var cents = said !== null ? said : place.owed;
      if (cents <= 0) {
        return refuse('settled', 'Nothing to settle with ' + place.person.name);
      }
      var me = Logic.meIn(current, place.spaceId);
      var from = toMe ? place.person.id : me;
      var to = toMe ? me : place.person.id;
      var plan = Logic.planPayment(current, place.spaceId, from, to, cents, how || 'other', now, makeId);
      if (plan.problem) {
        return refuse(plan.problem, 'Couldn’t record that');
      }
      ops = ops.concat(plan.ops);
      current = Logic.applyOps(current, plan.ops);
      total += cents;
    }
    var name = places[0].person.name;
    var words = toMe ? 'Got ' + money(records, total) + ' from ' + name : 'Paid ' + name + ' ' + money(records, total) + ' · waiting for ' + name;
    return done(finish(records, ops, words, now), words, { amount: total });
  }

  function tabTitlesOf(records, places) {
    var titles = [];
    for (var index = 0; index < places.length; index += 1) {
      titles.push(Logic.tabTitle(records, places[index].spaceId));
    }
    return titles;
  }

  // The newest payment from this person that waits for my answer
  function waitingFrom(records, name) {
    var waiting = Logic.waitingForMe(records);
    for (var index = 0; index < waiting.length; index += 1) {
      var from = Logic.personById(records, waiting[index].spaceId, waiting[index].value.from);
      if (from !== null && Logic.sameName(from.name, name)) {
        return waiting[index];
      }
    }
    return null;
  }

  function answer(input, records, now, landed) {
    var name = textOrNull(input.from);
    if (name === null) {
      return refuse('no-person', 'From who?');
    }
    var payment = waitingFrom(records, name);
    if (payment === null) {
      return refuse('nothing-waiting', 'Nothing from ' + Logic.capitalise(name) + ' waits for you');
    }
    var plan = Logic.planConfirm(records, payment.spaceId, payment.id, landed, now);
    if (plan.problem) {
      return refuse(plan.problem, 'Only the person paid can answer');
    }
    var who = Logic.nameOf(records, payment.spaceId, payment.value.from);
    var words = landed ? 'Got ' + money(records, payment.value.amount) + ' from ' + who : 'Told ' + who + ' Not Yet';
    return done(finish(records, plan.ops, words, now), words, { key: payment.key });
  }

  function confirmPayment(input, records, now) {
    return answer(input, records, now, true);
  }

  function declinePayment(input, records, now) {
    return answer(input, records, now, false);
  }

  /* ---------- People and tabs ---------- */

  // A tab as said, else the one used last
  function tabOrLast(records, words) {
    var tab = tabSaid(records, words);
    if (tab.refusal) {
      return tab;
    }
    if (tab.spaceId !== null) {
      return tab;
    }
    var last = Logic.lastTab(records);
    if (last === null) {
      return { refusal: refuse('no-tab', 'Which tab?') };
    }
    return { spaceId: last };
  }

  function addPeople(input, records, now) {
    var names = namesFrom(input.names);
    if (names.length === 0) {
      return refuse('no-person', 'Who should I add?');
    }
    var tab = tabOrLast(records, input.tab);
    if (tab.refusal) {
      return tab.refusal;
    }
    var plan = Logic.planAddPeople(records, tab.spaceId, names, idsFor(now));
    if (plan.added.length === 0) {
      return refuse('already-in', listWords(names) + ' already in ' + Logic.tabTitle(records, tab.spaceId));
    }
    var added = [];
    for (var index = 0; index < plan.added.length; index += 1) {
      added.push(plan.added[index].name);
    }
    var words = 'Added ' + listWords(added) + ' to ' + Logic.tabTitle(records, tab.spaceId);
    return done(finish(records, plan.ops, words, now), words, { added: added });
  }

  // Messages and leaving need Split on screen: jess leaves a pending: record and the page does
  // it on its next open
  function pendingOp(fields, now, makeId) {
    var value = { at: now };
    var names = Object.keys(fields);
    for (var index = 0; index < names.length; index += 1) {
      value[names[index]] = fields[names[index]];
    }
    return Logic.setOp(Logic.PENDING_PREFIX + makeId('pending'), value);
  }

  function personInOneTab(records, input, nameField) {
    var name = textOrNull(input[nameField]);
    if (name === null) {
      return { refusal: refuse('no-person', 'Who?') };
    }
    var tab = tabSaid(records, input.tab);
    if (tab.refusal) {
      return { refusal: tab.refusal };
    }
    var places = tabsWith(records, name, tab.spaceId);
    if (places.length === 0) {
      return { refusal: personRefusal(name) };
    }
    if (places.length > 1) {
      return { refusal: refuse('which-tab', 'Which tab: ' + listWords(tabTitlesOf(records, places)) + '?') };
    }
    return { place: places[0] };
  }

  function invite(input, records, now) {
    var found = personInOneTab(records, input, 'person');
    if (found.refusal) {
      return found.refusal;
    }
    var place = found.place;
    if (place.person.joined) {
      return refuse('joined', place.person.name + ' is already in');
    }
    var ops = [pendingOp({ kind: 'invite', spaceId: place.spaceId, personId: place.person.id }, now, idsFor(now))];
    var words = 'Invite for ' + place.person.name + ' opens in Split';
    return done(finish(records, ops, words, now), words);
  }

  function removePerson(input, records, now) {
    var found = personInOneTab(records, input, 'person');
    if (found.refusal) {
      return found.refusal;
    }
    var place = found.place;
    var me = Logic.meIn(records, place.spaceId);
    if (!Logic.isOwnerIn(records, place.spaceId)) {
      return refuse('not-owner', 'Only who made ' + Logic.tabTitle(records, place.spaceId) + ' can remove people');
    }
    var open = Logic.owes(records, place.spaceId, me, place.person.id) !== 0;
    var waiting = Logic.waitingPayment(records, place.spaceId, me, place.person.id) !== null || Logic.waitingPayment(records, place.spaceId, place.person.id, me) !== null;
    if (open || waiting) {
      return refuse('not-settled', 'Settle with ' + place.person.name + ' first');
    }
    var ops = [pendingOp({ kind: 'remove', spaceId: place.spaceId, personId: place.person.id }, now, idsFor(now))];
    var words = place.person.name + ' leaves ' + Logic.tabTitle(records, place.spaceId) + ' when Split opens';
    return done(finish(records, ops, words, now), words);
  }

  function nameTab(input, records, now) {
    var name = textOrNull(input.name);
    if (name === null) {
      return refuse('no-name', 'What name?');
    }
    var tab = tabOrLast(records, input.tab);
    if (tab.refusal) {
      return tab.refusal;
    }
    var before = Logic.tabTitle(records, tab.spaceId);
    var plan = Logic.planRename(records, tab.spaceId, Logic.capitalise(name));
    if (plan.problem) {
      return refuse(plan.problem, 'Which tab?');
    }
    var words = 'Named ' + before + ' ' + Logic.capitalise(name);
    return done(finish(records, plan.ops, words, now), words);
  }

  function leave(input, records, now) {
    var tab = tabSaid(records, input.tab);
    if (tab.refusal) {
      return tab.refusal;
    }
    if (tab.spaceId === null) {
      return refuse('no-tab', 'Which tab?');
    }
    var kind = input.report === true ? 'report' : 'leave';
    var ops = [pendingOp({ kind: kind, spaceId: tab.spaceId }, now, idsFor(now))];
    var words = (kind === 'report' ? 'Reports and leaves ' : 'Leaves ') + Logic.tabTitle(records, tab.spaceId) + ' when Split opens';
    return done(finish(records, ops, words, now), words);
  }

  /* ---------- Undo and settings ---------- */

  function undo(input, records, now) {
    var plan = Logic.planUndo(records, now, settingsOf(records));
    if (plan.problem) {
      return refuse('nothing', 'Nothing to undo');
    }
    return done(plan.ops, 'Undid ' + plan.text);
  }

  function setSetting(input, records, now) {
    var settings = settingsOf(records);
    if (!Logic.isChoice(input.field, input.value)) {
      return refuse('not-offered', 'That option isn’t offered');
    }
    if (input.field !== 'name' && settings[input.field] === input.value) {
      return refuse('nothing-to-change', 'Already set');
    }
    var next = Logic.settingsAfterChange(settings, input.field, input.value);
    var ops = [Logic.setOp(Logic.SETTINGS_KEY, Logic.settingsRecord(next, Logic.recordValue(records, Logic.SETTINGS_KEY)))];
    var words = input.field === 'name' ? 'Your name is ' + next.name : 'Changed ' + input.field;
    return done(finish(records, ops, words, now), words);
  }

  /* ---------- What jess is told about this Sidekick's records ---------- */

  function buildContext(records) {
    var settings = settingsOf(records);
    var tabs = [];
    var ids = Logic.myTabs(records);
    for (var index = 0; index < ids.length; index += 1) {
      var spaceId = ids[index];
      var me = Logic.meIn(records, spaceId);
      var people = [];
      var others = Logic.othersIn(records, spaceId);
      for (var otherIndex = 0; otherIndex < others.length; otherIndex += 1) {
        var other = others[otherIndex];
        var owedToMe = Logic.owes(records, spaceId, other.id, me);
        people.push({ name: other.name, joined: other.joined, owesMe: money(records, owedToMe) });
      }
      var info = Logic.recordValue(records, Logic.sharedKey(spaceId, Logic.SPACE_INFO)) || {};
      tabs.push({ tab: Logic.tabTitle(records, spaceId), named: typeof info.name === 'string', people: people, myNet: money(records, Logic.netIn(records, spaceId, me)) });
    }
    var waiting = [];
    var toAnswer = Logic.waitingForMe(records);
    for (var waitIndex = 0; waitIndex < toAnswer.length; waitIndex += 1) {
      var payment = toAnswer[waitIndex];
      waiting.push(Logic.nameOf(records, payment.spaceId, payment.value.from) + ' paid you ' + money(records, payment.value.amount));
    }
    var last = Logic.lastTab(records);
    var undoRecord = Logic.recordValue(records, Logic.UNDO_KEY);
    var sums = Logic.totals(records);
    return {
      me: Logic.myName(records, settings) || null,
      net: money(records, sums.net),
      tabs: tabs,
      waitingForMyGotIt: waiting,
      lastTab: last === null ? null : Logic.tabTitle(records, last),
      canUndo: undoRecord ? undoRecord.text : null
    };
  }

  return {
    context: buildContext,
    handlers: {
      add_expense: addExpense,
      edit_expense: editExpense,
      delete_expense: deleteExpense,
      balances: balances,
      pay: pay,
      got_paid: gotPaid,
      confirm_payment: confirmPayment,
      decline_payment: declinePayment,
      add_people: addPeople,
      invite: invite,
      remove_person: removePerson,
      name_tab: nameTab,
      leave: leave,
      undo: undo,
      set_setting: setSetting
    }
  };
})();

// The settings engine's set_setting, and "turned off" for a hidden feature's tool (repair lanes W5)
var SPLIT_OWN_SET_SETTING = MidasSidekickTools.handlers.set_setting;
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "split-bills", catalogue: SETTINGS_CATALOGUE, ownKeys: ["theme","textSize","payApp","cents","name"] });
var SPLIT_ENGINE_SET_SETTING = MidasSidekickTools.handlers.set_setting;

// A field the catalogue does not have (name, or one nobody has) goes to Split's own set_setting,
// which answers it or refuses "not-offered"
function setSplitOrLookSetting(input, records, now) {
  var field = input && typeof input.field === 'string' ? input.field : input && input.key;
  if (MidasSettings.entryFor(SETTINGS_CATALOGUE, field) === null) {
    return SPLIT_OWN_SET_SETTING(input, records, now);
  }
  return SPLIT_ENGINE_SET_SETTING(input, records, now);
}
MidasSidekickTools.handlers.set_setting = setSplitOrLookSetting;

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
