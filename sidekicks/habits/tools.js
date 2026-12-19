// Habits tools: every action a person can take in this Sidekick, as functions jess (and later any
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
var SETTINGS_CATALOGUE = {"entries":[{"key":"page.colour","label":"Background colour","type":"colour","part":"page","selector":":root","css":"--bg","default":"#FFFFFF","role":"background","darkDefault":"#000000"},{"key":"allText.colour","label":"All text colour","type":"colour","part":"all-text","selector":"body","css":["--ink","--ink2"],"default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text"},{"key":"page.size","label":"Size of everything on the page","type":"size","part":"page","selector":"#main","default":"m"},{"key":"font.family","label":"Font","type":"font","part":"font","selector":"body","default":"system"},{"key":"text.weight","label":"Text weight (bold)","type":"weight","part":"text-weight","selector":"body, body *","default":"auto"},{"key":"accent.colour","label":"Main button colour","type":"colour","part":"accent","selector":":root","css":"--accent","default":"#FFE600","darkDefault":"#FFEE4D","role":"background"},{"key":"accentText.colour","label":"Main button text colour","type":"colour","part":"accent","selector":":root","css":"--accent-ink","default":"#000000","darkDefault":"#000000","role":"text","contrast":"text","on":["accent.colour"]},{"key":"title.colour","label":"Big title colour","type":"colour","part":"title","selector":".title","css":"color","default":"#1C1C1E","role":"text","darkDefault":"#F5F5F7","follows":"allText.colour"},{"key":"title.size","label":"Big title size","type":"size","part":"title","selector":".title","default":"m"},{"key":"title.weight","label":"Big title weight (bold)","type":"weight","part":"title","selector":".title","default":"auto"},{"key":"title.show","label":"Big title","type":"show","part":"title","selector":".title","default":true},{"key":"rows.colour","label":"Rows colour","type":"colour","part":"rows","selector":":root","css":"--card","default":"#F7F7F8","darkDefault":"#1C1C1E","role":"background","on":[]},{"key":"undoBar.colour","label":"Undo bar colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"background","on":[]},{"key":"undoBar.textColour","label":"Undo bar text colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast-ink","default":"#FFFFFF","darkDefault":"#000000","role":"text","contrast":"text","on":["undoBar.colour"]},{"key":"rowTitle.colour","label":"Row title colour","type":"colour","part":"row-title","selector":".row .t","css":"color","default":"#1C1C1E","role":"text","darkDefault":"#F5F5F7","follows":"allText.colour","on":["rows.colour"]},{"key":"rowTitle.size","label":"Row title size","type":"size","part":"row-title","selector":".row .t","default":"m"},{"key":"rowNote.colour","label":"Note under each row colour","type":"colour","part":"row-note","selector":".row .n","css":"color","default":"#6E6E73","role":"text","darkDefault":"#98989F","on":["rows.colour"]},{"key":"rowNote.size","label":"Note under each row size","type":"size","part":"row-note","selector":".row .n","default":"m"},{"key":"rowNote.show","label":"Note under each row","type":"show","part":"row-note","selector":".row .n","default":true},{"key":"checkInButton.colour","label":"Check-in circle colour","type":"colour","part":"check-in-button","selector":".row .act[data-action=\"check_in\"]","css":"color","default":"#6E6E73","darkDefault":"#98989F","contrast":"graphic","role":"text","on":["rows.colour"]},{"key":"checkInButton.size","label":"Check-in circle size","type":"size","part":"check-in-button","selector":".row .act[data-action=\"check_in\"]","default":"m"},{"key":"checkInButton.show","label":"Check-in circle","type":"show","part":"check-in-button","selector":".row .act[data-action=\"check_in\"]","default":true,"tools":["habits.check_in"]},{"key":"uncheckButton.colour","label":"Done circle colour","type":"colour","part":"uncheck-button","selector":":root","css":"--done","default":"#1C1C1E","darkDefault":"#FFEE4D","role":"background","on":[]},{"key":"doneMark.colour","label":"Tick colour on a done circle","type":"colour","part":"uncheck-button","selector":":root","css":"--done-ink","default":"#FFE600","darkDefault":"#000000","role":"text","contrast":"graphic","on":["uncheckButton.colour"]},{"key":"uncheckButton.size","label":"Done circle size","type":"size","part":"uncheck-button","selector":".row .act[data-action=\"uncheck\"]","default":"m"},{"key":"uncheckButton.show","label":"Done circle","type":"show","part":"uncheck-button","selector":".row .act[data-action=\"uncheck\"]","default":true,"tools":["habits.uncheck"]},{"key":"dayChip.colour","label":"Today and Yesterday buttons colour","type":"colour","part":"day-chip","selector":":root","css":"--chip","default":"#F2F2F4","darkDefault":"#1C1C1E","role":"background","on":[]},{"key":"dayChipOn.colour","label":"Chosen day button colour","type":"colour","part":"day-chip","selector":":root","css":"--chip-on","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"background","on":[]},{"key":"dayChipOn.textColour","label":"Chosen day button text colour","type":"colour","part":"day-chip","selector":":root","css":"--chip-on-ink","default":"#FFFFFF","darkDefault":"#000000","role":"text","contrast":"text","on":["dayChipOn.colour"]},{"key":"dayChip.size","label":"Today and Yesterday buttons size","type":"size","part":"day-chip","selector":".day-chip","default":"m"},{"key":"dayChip.show","label":"Today and Yesterday buttons","type":"show","part":"day-chip","selector":".day-chips","default":true},{"key":"sectionHead.colour","label":"Section headings colour (Not Today, Paused, Friends)","type":"colour","part":"section-head","selector":".section-head","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text"},{"key":"sectionHead.size","label":"Section headings size","type":"size","part":"section-head","selector":".section-head","default":"m"},{"key":"sectionHead.show","label":"Section headings","type":"show","part":"section-head","selector":".section-head","default":true},{"key":"newButton.colour","label":"New Habit button colour","type":"colour","part":"new-btn","selector":".new-btn","css":"background-color","default":"#FFE600","darkDefault":"#FFEE4D","role":"background","on":[]},{"key":"newButton.textColour","label":"New Habit button text colour","type":"colour","part":"new-btn","selector":".new-btn","css":"color","default":"#000000","darkDefault":"#000000","role":"text","contrast":"text","on":["newButton.colour"]},{"key":"newButton.size","label":"New Habit button size","type":"size","part":"new-btn","selector":".new-btn","default":"m"},{"key":"newButton.show","label":"New Habit button","type":"show","part":"new-btn","selector":".new-btn","default":true,"tools":["habits.add"]},{"key":"statNumber.colour","label":"Big numbers colour (days done, in a row)","type":"colour","part":"stat-number","selector":".stat-number","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"statNumber.size","label":"Big numbers size","type":"size","part":"stat-number","selector":".stat-number","default":"m"},{"key":"calendar.colour","label":"Calendar numbers colour","type":"colour","part":"calendar","selector":".calendar","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"calendar.size","label":"Calendar size","type":"size","part":"calendar","selector":".calendar","default":"m"},{"key":"calendar.show","label":"Calendar","type":"show","part":"calendar","selector":".calendar","default":true},{"key":"pill.colour","label":"Habit buttons colour (Edit, Pause, Share)","type":"colour","part":"pill","selector":".pill","css":"background-color","default":"#F2F2F4","darkDefault":"#1C1C1E","role":"background","on":[]},{"key":"pill.textColour","label":"Habit buttons text colour","type":"colour","part":"pill","selector":".pill","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","contrast":"text","on":["pill.colour"]},{"key":"pill.size","label":"Habit buttons size","type":"size","part":"pill","selector":".pill","default":"m"},{"key":"friendName.colour","label":"Friend names colour","type":"colour","part":"friend-name","selector":".friend-name","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"friendName.size","label":"Friend names size","type":"size","part":"friend-name","selector":".friend-name","default":"m"},{"key":"friends.show","label":"Friends' habits on Today","type":"show","part":"friend-name","selector":".friends","default":true},{"key":"sheet.colour","label":"New and Edit sheet colour","type":"colour","part":"sheet","selector":".sheet","css":"background-color","default":"#FFFFFF","darkDefault":"#000000","role":"background","on":[]},{"key":"sheet.size","label":"New and Edit sheet size","type":"size","part":"sheet","selector":".sheet","default":"m"},{"key":"day.starts","label":"When a day ends (4 AM or midnight)","type":"choice","part":"rows","values":["4am","midnight"],"default":"4am"},{"key":"week.starts","label":"First day of the week","type":"choice","part":"rows","values":["monday","sunday"],"default":"monday"},{"key":"streak.grace","label":"Missed days a week that keep a run going","type":"choice","part":"rows","values":["2","1","0"],"default":"2"},{"key":"appearance","label":"Light or dark (System follows the phone)","type":"choice","part":"page","values":["system","light","dark"],"default":"system"}]};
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
// Primitive: docs/primitives/habits/ (records.md has every shape used here).
var SidekickLogic = (function createSidekickLogic() {
  'use strict';

  /* ---------- Records (each prefix is declared in manifest.json "types") ---------- */
  const SIDEKICK_ID = 'habits';
  // One record per habit: the lasting definition (name, cue, schedule, pauses, start day)
  const HABIT_PREFIX = 'habit:';
  // One record per day: which habits were done that day, plus count/of for the reminder's listen
  const DAY_PREFIX = 'day:';
  // Delete means hide: a removed habit is kept in a hidden: record (founder, 2026-11-28)
  const HIDDEN_PREFIX = 'hidden:';
  // My name, for the people I share with (asked once, on Add People)
  const PROFILE_KEY = 'profile:self';
  // The space I own for my shared habits: { spaceId, me } (docs/SHARING.md)
  const SHARE_KEY = 'share:self';
  // Things only the page can do (Messages for an invite): a voice tool leaves one, the page runs it
  const PENDING_PREFIX = 'pending:';
  // The one daily reminder, quiet once every habit due today is done (NOTIFICATIONS 6.6)
  const REMINDER_KEY = 'reminder:daily';
  const DEFAULT_REMINDER_TIME = '20:00';
  // What the widget shows, written by the page and the tools after every change
  const GLANCE_KEY = 'glance:self';
  const WIDGET_KEY = 'widget:main';
  // Bump when widgetRecord() changes, so the page writes it again
  const WIDGET_VERSION = 1;
  const DAY_MS = 86400000;
  const HOUR_MS = 3600000;
  // A shared habit carries at most this many done days (two years; one record stays far under 64 KB)
  const SHARED_DAYS_MAX = 730;
  const NAME_MAX = 80;
  const CUE_MAX = 80;
  // Every setting lives in settings:self (manifest.json "settings"). The look ones are drawn by the
  // settings engine; a key this block reads (setting(records, '<key>')) is a behaviour setting.
  const SETTINGS_KEY = 'settings:self';

  /* ---------- The add form: one field per input of the add tool ---------- */
  const FORM = [
    { name: 'name', label: 'Habit', type: 'text', placeholder: 'Read 10 pages', required: true },
    { name: 'cue', label: 'After', type: 'text', placeholder: 'Dinner', required: false }
  ];
  const ADD_LABEL = 'Add';
  const EMPTY_TEXT = 'No Habits';
  // "How Habits Works": a few short lines (docs/WRITING.md)
  const HOW = [
    'Tap the circle when it is done. Tap again to undo.',
    'A day runs until 4 AM.',
    'Up to 2 missed days a week keep a run going. Days done never reset.',
    'Share a habit to let people see it. Everything else stays private.'
  ];
  const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const EVERY_KINDS = ['day', 'weekdays', 'week'];

  /* ---------- Small helpers ---------- */

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function makeId(now) {
    const timePart = Date.parse(now).toString(36);
    const randomPart = Math.floor(Math.random() * 1e6).toString(36);
    return timePart + randomPart;
  }

  function randomLetters(count) {
    const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let text = '';
    for (let index = 0; index < count; index += 1) {
      text += letters.charAt(Math.floor(Math.random() * letters.length));
    }
    return text;
  }

  function cleanText(value, maxLength) {
    const text = String(value === null || value === undefined ? '' : value);
    const trimmed = text.replace(/\s+/g, ' ').trim();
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

  function habitIdOf(key) {
    return key.slice(HABIT_PREFIX.length);
  }

  function sameJson(first, second) {
    return JSON.stringify(first) === JSON.stringify(second);
  }

  function capitalised(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  /* ---------- Days (local YYYY-MM-DD strings, never parsed through UTC) ---------- */

  function pad(number) {
    return number < 10 ? '0' + number : String(number);
  }

  function dayOfDate(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function dateOfDay(day) {
    const parts = day.split('-');
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  }

  // Calendar arithmetic on the date parts, so a daylight-saving night never skips or repeats a day
  function addDays(day, count) {
    const date = dateOfDay(day);
    date.setDate(date.getDate() + count);
    return dayOfDate(date);
  }

  function weekdayOf(day) {
    return dateOfDay(day).getDay();
  }

  function isDay(text) {
    return typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text);
  }

  // day.starts: a check-in before 4 AM belongs to the day before (founder, 2026-12-19)
  function dayStartHour(records) {
    return setting(records, 'day.starts') === 'midnight' ? 0 : 4;
  }

  function todayOf(records, now) {
    const shifted = new Date(Date.parse(now) - dayStartHour(records) * HOUR_MS);
    return dayOfDate(shifted);
  }

  // week.starts: Monday (default) or Sunday; "this week" and N-a-week habits count from it
  function weekStartOf(records, day) {
    const firstWeekday = setting(records, 'week.starts') === 'sunday' ? 0 : 1;
    const back = (weekdayOf(day) - firstWeekday + 7) % 7;
    return addDays(day, -back);
  }

  // "today", "yesterday", a YYYY-MM-DD day, or nothing (today)
  function dayFromInput(records, input, now) {
    const today = todayOf(records, now);
    const said = input && typeof input.day === 'string' ? input.day.trim().toLowerCase() : '';
    if (said === '' || said === 'today') {
      return { day: today };
    }
    if (said === 'yesterday') {
      return { day: addDays(today, -1) };
    }
    if (isDay(said)) {
      if (said > today) {
        return { refused: 'future', text: 'Can’t Check In Ahead' };
      }
      return { day: said };
    }
    return { refused: 'bad-day', text: 'Which Day?' };
  }

  function dayWords(records, day, now) {
    const today = todayOf(records, now);
    if (day === today) {
      return '';
    }
    if (day === addDays(today, -1)) {
      return ' Yesterday';
    }
    const date = dateOfDay(day);
    return ' ' + WEEKDAY_NAMES[date.getDay()] + ' ' + (date.getMonth() + 1) + '/' + date.getDate();
  }

  /* ---------- Behaviour settings ---------- */

  // A setting's value as the person set it, else its default (the engine checks it is allowed).
  // MidasSettings and SETTINGS_CATALOGUE are the settings engine's, pasted above this block.
  function setting(records, key) {
    const values = MidasSettings.valuesFrom(SETTINGS_CATALOGUE, recordValue(records, SETTINGS_KEY));
    return values[key];
  }

  // streak.grace: missed days a week that keep a run going (founder: "2 skips a week")
  function graceOf(records) {
    const value = Number(setting(records, 'streak.grace'));
    return Number.isFinite(value) ? value : 2;
  }

  /* ---------- Habits ---------- */

  function habitsOf(records) {
    return withPrefix(records, HABIT_PREFIX);
  }

  function byOrder(first, second) {
    const orderDifference = (first.value.order || 0) - (second.value.order || 0);
    if (orderDifference !== 0) {
      return orderDifference;
    }
    return String(first.value.createdAt).localeCompare(String(second.value.createdAt));
  }

  function activeHabits(records) {
    const active = [];
    for (const habit of habitsOf(records)) {
      if (!habit.value.archivedAt) {
        active.push(habit);
      }
    }
    active.sort(byOrder);
    return active;
  }

  function archivedHabits(records) {
    const archived = [];
    for (const habit of habitsOf(records)) {
      if (habit.value.archivedAt) {
        archived.push(habit);
      }
    }
    archived.sort(byOrder);
    return archived;
  }

  // The one habit the input names: { key } from the page, or { name } from a voice tool (a part of
  // the name is enough when only one habit has it). Two habits fitting the words: refuse.
  function findHabit(records, input, includeArchived) {
    const habits = includeArchived ? habitsOf(records) : activeHabits(records);
    if (input && typeof input.key === 'string') {
      for (const habit of habitsOf(records)) {
        if (habit.key === input.key) {
          return { habit: habit };
        }
      }
      return { refused: 'not-found', text: 'Not Found' };
    }
    const wanted = cleanText(input && input.name, NAME_MAX).toLowerCase();
    if (!wanted) {
      return { refused: 'not-found', text: 'Which Habit?' };
    }
    const exact = [];
    const partial = [];
    for (const habit of habits) {
      const name = String(habit.value.name || '').toLowerCase();
      if (name === wanted) {
        exact.push(habit);
      } else if (name.indexOf(wanted) !== -1 || wanted.indexOf(name) !== -1) {
        partial.push(habit);
      }
    }
    const matches = exact.length > 0 ? exact : partial;
    if (matches.length === 1) {
      return { habit: matches[0] };
    }
    if (matches.length > 1) {
      return { refused: 'ambiguous', text: 'Which One?' };
    }
    return { refused: 'not-found', text: 'Not Found' };
  }

  // { every: 'day' } | { every: 'weekdays', weekdays: [0..6] } | { every: 'week', times: 1..6 }
  function scheduleFromInput(input, fallback) {
    const every = input && typeof input.every === 'string' ? input.every : null;
    if (every === null) {
      return { schedule: fallback || { every: 'day' } };
    }
    if (EVERY_KINDS.indexOf(every) === -1) {
      return { refused: 'bad-schedule', text: 'Every Day, Some Days or Times a Week?' };
    }
    if (every === 'day') {
      return { schedule: { every: 'day' } };
    }
    if (every === 'weekdays') {
      const days = [];
      for (const weekday of Array.isArray(input.weekdays) ? input.weekdays : []) {
        const number = Number(weekday);
        if (Number.isInteger(number) && number >= 0 && number <= 6 && days.indexOf(number) === -1) {
          days.push(number);
        }
      }
      if (days.length === 0) {
        return { refused: 'no-days', text: 'Which Days?' };
      }
      days.sort();
      return { schedule: { every: 'weekdays', weekdays: days } };
    }
    const times = Number(input.times);
    if (!Number.isInteger(times) || times < 1 || times > 6) {
      return { refused: 'bad-times', text: 'How Many Times a Week?' };
    }
    return { schedule: { every: 'week', times: times } };
  }

  function scheduleWords(schedule) {
    if (!schedule || schedule.every === 'day') {
      return 'Every day';
    }
    if (schedule.every === 'weekdays') {
      const names = [];
      for (const weekday of schedule.weekdays || []) {
        names.push(WEEKDAY_NAMES[weekday]);
      }
      return names.join(' ');
    }
    return schedule.times + (schedule.times === 1 ? ' time a week' : ' times a week');
  }

  function isPausedOn(habit, day) {
    for (const pause of habit.pauses || []) {
      const started = pause.from <= day;
      const notEnded = !pause.until || day <= pause.until;
      if (started && notEnded) {
        return true;
      }
    }
    return false;
  }

  function openPause(habit) {
    for (const pause of habit.pauses || []) {
      if (!pause.until) {
        return pause;
      }
    }
    return null;
  }

  function pausedNow(habit, today) {
    return isPausedOn(habit, today);
  }

  // Scheduled on that weekday (an N-a-week habit can be done any day)
  function scheduledOn(habit, day) {
    if (day < habit.startDay || isPausedOn(habit, day)) {
      return false;
    }
    const schedule = habit.schedule || { every: 'day' };
    if (schedule.every === 'weekdays') {
      return (schedule.weekdays || []).indexOf(weekdayOf(day)) !== -1;
    }
    return true;
  }

  /* ---------- Marks: which days each habit was done ---------- */

  // { habitId: { 'YYYY-MM-DD': true } } from my day: records
  function marksOf(records) {
    const marks = {};
    for (const record of withPrefix(records, DAY_PREFIX)) {
      const day = record.key.slice(DAY_PREFIX.length);
      for (const habitId of record.value.done || []) {
        if (!marks[habitId]) {
          marks[habitId] = {};
        }
        marks[habitId][day] = true;
      }
    }
    return marks;
  }

  function doneDaysIn(doneDays, fromDay, toDay) {
    let count = 0;
    for (const day of Object.keys(doneDays)) {
      if (day >= fromDay && day <= toDay) {
        count += 1;
      }
    }
    return count;
  }

  function pausedDaysIn(habit, fromDay, toDay) {
    let count = 0;
    for (let day = fromDay; day <= toDay; day = addDays(day, 1)) {
      if (isPausedOn(habit, day)) {
        count += 1;
      }
    }
    return count;
  }

  // Run for an every-day or some-days habit: done days back from today; a week with more misses
  // than the grace ends it. Today unfinished is not a miss (the day is not over).
  function dailyRun(records, habit, doneDays, today) {
    const grace = graceOf(records);
    let run = 0;
    let weekStart = weekStartOf(records, today);
    let missesThisWeek = 0;
    for (let day = today; day >= habit.startDay; day = addDays(day, -1)) {
      if (day < weekStart) {
        weekStart = weekStartOf(records, day);
        missesThisWeek = 0;
      }
      if (doneDays[day]) {
        run += 1;
      } else if (day !== today && scheduledOn(habit, day)) {
        missesThisWeek += 1;
        if (missesThisWeek > grace) {
          break;
        }
      }
    }
    return run;
  }

  // Run for an N-a-week habit: done days in the current week and every earlier week back to the
  // first week that fell short (paused days lower what a week needs)
  function weeklyRun(records, habit, doneDays, today) {
    const times = habit.schedule.times;
    const thisWeek = weekStartOf(records, today);
    let run = doneDaysIn(doneDays, thisWeek, today);
    let weekStart = addDays(thisWeek, -7);
    while (addDays(weekStart, 6) >= habit.startDay) {
      const weekEnd = addDays(weekStart, 6);
      const from = weekStart < habit.startDay ? habit.startDay : weekStart;
      const openDays = 7 - pausedDaysIn(habit, from, weekEnd) - (from > weekStart ? dayCount(weekStart, from) : 0);
      const needed = Math.min(times, Math.max(0, openDays));
      const done = doneDaysIn(doneDays, from, weekEnd);
      if (done < needed) {
        break;
      }
      run += done;
      weekStart = addDays(weekStart, -7);
    }
    return run;
  }

  function dayCount(fromDay, toDay) {
    return Math.round((dateOfDay(toDay) - dateOfDay(fromDay)) / DAY_MS);
  }

  // { total, run, week, doneToday } for one habit and its done days
  function statsOf(records, habit, doneDays, today) {
    const run = habit.schedule && habit.schedule.every === 'week' ? weeklyRun(records, habit, doneDays, today) : dailyRun(records, habit, doneDays, today);
    const weekStart = weekStartOf(records, today);
    return {
      total: Object.keys(doneDays).length,
      run: run,
      week: doneDaysIn(doneDays, weekStart, today),
      doneToday: Boolean(doneDays[today])
    };
  }

  // Due on that day: scheduled, and for N-a-week until the week's count is met (or done that day)
  function dueOn(records, habit, doneDays, day) {
    if (habit.archivedAt || !scheduledOn(habit, day)) {
      return false;
    }
    if (doneDays[day]) {
      return true;
    }
    if (habit.schedule && habit.schedule.every === 'week') {
      const weekStart = weekStartOf(records, day);
      const doneInWeek = doneDaysIn(doneDays, weekStart, addDays(weekStart, 6));
      return doneInWeek < habit.schedule.times;
    }
    return true;
  }

  function progressWords(stats, habit) {
    const parts = [];
    if (habit.cue) {
      parts.push('After ' + habit.cue);
    }
    if (habit.schedule && habit.schedule.every === 'week') {
      parts.push(stats.week + ' of ' + habit.schedule.times + ' this week');
    }
    parts.push(stats.total + (stats.total === 1 ? ' day' : ' days'));
    if (stats.run > 1) {
      parts.push(stats.run + ' in a row');
    }
    return parts.join(' · ');
  }

  /* ---------- The day record (count/of let the reminder go quiet) ---------- */

  function dayRecordOps(recordsNow, day) {
    const key = DAY_PREFIX + day;
    const existing = recordValue(recordsNow, key);
    const marks = marksOf(recordsNow);
    const done = [];
    let count = 0;
    let due = 0;
    for (const habit of activeHabits(recordsNow)) {
      const habitId = habitIdOf(habit.key);
      const doneDays = marks[habitId] || {};
      if (doneDays[day]) {
        done.push(habitId);
        count += 1;
      }
      if (dueOn(recordsNow, habit.value, doneDays, day)) {
        due += 1;
      }
    }
    // Marks of archived or hidden habits stay, so Restore and Undo bring their days back
    for (const habitId of existing && existing.done ? existing.done : []) {
      if (done.indexOf(habitId) === -1) {
        done.push(habitId);
      }
    }
    const wanted = { $type: SIDEKICK_ID + '.day', day: day, done: done, count: count, of: Math.max(due, count) };
    if (existing && sameJson(existing.done, wanted.done) && existing.count === wanted.count && existing.of === wanted.of) {
      return [];
    }
    if (!existing && done.length === 0) {
      return [];
    }
    return [{ op: 'set', key: key, value: wanted }];
  }

  function markOps(records, habitKey, day, done) {
    const key = DAY_PREFIX + day;
    const existing = recordValue(records, key);
    const habitId = habitIdOf(habitKey);
    const list = existing && Array.isArray(existing.done) ? existing.done.slice() : [];
    const at = list.indexOf(habitId);
    if (done && at === -1) {
      list.push(habitId);
    }
    if (!done && at !== -1) {
      list.splice(at, 1);
    }
    const marked = { $type: SIDEKICK_ID + '.day', day: day, done: list, count: 0, of: 0 };
    const after = recordsAfterOps(records, [{ op: 'set', key: key, value: marked }]);
    const settled = dayRecordOps(after, day);
    return settled.length > 0 ? settled : [{ op: 'set', key: key, value: marked }];
  }

  /* ---------- Plans: one per action, named by the tool's verb ---------- */

  function add(records, input, now) {
    const name = capitalised(cleanText(input && input.name, NAME_MAX));
    if (!name) {
      return { refused: 'empty', text: 'Type a Habit' };
    }
    for (const habit of activeHabits(records)) {
      if (String(habit.value.name).toLowerCase() === name.toLowerCase()) {
        return { refused: 'already', text: name + ' Is Already Here' };
      }
    }
    const planned = scheduleFromInput(input, null);
    if (planned.refused) {
      return planned;
    }
    const cue = cleanText(input && input.cue, CUE_MAX).replace(/^after\s+/i, '');
    let lastOrder = 0;
    for (const habit of habitsOf(records)) {
      lastOrder = Math.max(lastOrder, habit.value.order || 0);
    }
    const value = { $type: SIDEKICK_ID + '.habit', name: name, schedule: planned.schedule, startDay: todayOf(records, now), order: lastOrder + 1, createdAt: now };
    if (cue) {
      value.cue = cue;
    }
    const ops = [{ op: 'set', key: HABIT_PREFIX + makeId(now), value: value }];
    // The first habit turns on the one daily reminder (8 PM); set_reminder changes or stops it
    const isFirst = habitsOf(records).length === 0 && !recordValue(records, REMINDER_KEY);
    if (isFirst) {
      const reminder = set_reminder(recordsAfterOps(records, ops), { time: DEFAULT_REMINDER_TIME }, now);
      return { ops: ops.concat(reminder.ops), text: 'Added ' + name + '. Reminder 8:00 PM' };
    }
    return { ops: ops, text: 'Added ' + name };
  }

  function check_in(records, input, now) {
    const found = findHabit(records, input, false);
    if (!found.habit) {
      return found;
    }
    const when = dayFromInput(records, input, now);
    if (when.refused) {
      return when;
    }
    const habit = found.habit;
    const ops = markOps(records, habit.key, when.day, true);
    // A day before the habit started moves its start back, so the day counts
    if (when.day < habit.value.startDay) {
      const moved = copyJson(habit.value);
      moved.startDay = when.day;
      ops.unshift({ op: 'set', key: habit.key, value: moved });
    }
    return { ops: ops, text: 'Done: ' + habit.value.name + dayWords(records, when.day, now) };
  }

  function uncheck(records, input, now) {
    const found = findHabit(records, input, false);
    if (!found.habit) {
      return found;
    }
    const when = dayFromInput(records, input, now);
    if (when.refused) {
      return when;
    }
    const doneDays = marksOf(records)[habitIdOf(found.habit.key)] || {};
    if (!doneDays[when.day]) {
      return { refused: 'not-done', text: found.habit.value.name + ' Isn’t Checked' };
    }
    return { ops: markOps(records, found.habit.key, when.day, false), text: 'Unchecked ' + found.habit.value.name + dayWords(records, when.day, now) };
  }

  function edit(records, input, now) {
    const found = findHabit(records, input, true);
    if (!found.habit) {
      return found;
    }
    const value = copyJson(found.habit.value);
    const newName = capitalised(cleanText(input && input.newName, NAME_MAX));
    if (newName) {
      value.name = newName;
    }
    if (input && typeof input.cue === 'string') {
      const cue = cleanText(input.cue, CUE_MAX).replace(/^after\s+/i, '');
      if (cue) {
        value.cue = cue;
      } else {
        delete value.cue;
      }
    }
    const planned = scheduleFromInput(input, value.schedule);
    if (planned.refused) {
      return planned;
    }
    value.schedule = planned.schedule;
    if (sameJson(value, found.habit.value)) {
      return { refused: 'same', text: 'Already Like That' };
    }
    return { ops: [{ op: 'set', key: found.habit.key, value: value }], text: 'Saved ' + value.name };
  }

  // The habits an action for "all" or one name covers
  function habitsForInput(records, input) {
    if (input && input.all === true) {
      return { habits: activeHabits(records) };
    }
    const found = findHabit(records, input, false);
    if (!found.habit) {
      return found;
    }
    return { habits: [found.habit] };
  }

  function pause(records, input, now) {
    const chosen = habitsForInput(records, input);
    if (!chosen.habits) {
      return chosen;
    }
    const today = todayOf(records, now);
    const until = input && isDay(input.until) && input.until >= today ? input.until : null;
    const ops = [];
    const names = [];
    for (const habit of chosen.habits) {
      if (pausedNow(habit.value, today)) {
        continue;
      }
      const value = copyJson(habit.value);
      const entry = { from: today };
      if (until) {
        entry.until = until;
      }
      value.pauses = (value.pauses || []).concat([entry]);
      ops.push({ op: 'set', key: habit.key, value: value });
      names.push(habit.value.name);
    }
    if (ops.length === 0) {
      return { refused: 'already', text: 'Already Paused' };
    }
    const settled = ops.concat(dayRecordOps(recordsAfterOps(records, ops), today));
    return { ops: settled, text: 'Paused ' + (input && input.all === true ? 'All' : names[0]) };
  }

  function resume(records, input, now) {
    const chosen = habitsForInput(records, input);
    if (!chosen.habits) {
      return chosen;
    }
    const today = todayOf(records, now);
    const yesterday = addDays(today, -1);
    const ops = [];
    const names = [];
    for (const habit of chosen.habits) {
      if (!pausedNow(habit.value, today)) {
        continue;
      }
      const value = copyJson(habit.value);
      const kept = [];
      for (const entry of value.pauses || []) {
        const coversToday = entry.from <= today && (!entry.until || today <= entry.until);
        if (!coversToday) {
          kept.push(entry);
        } else if (entry.from <= yesterday) {
          kept.push({ from: entry.from, until: yesterday });
        }
      }
      if (kept.length > 0) {
        value.pauses = kept;
      } else {
        delete value.pauses;
      }
      ops.push({ op: 'set', key: habit.key, value: value });
      names.push(habit.value.name);
    }
    if (ops.length === 0) {
      return { refused: 'not-paused', text: 'Not Paused' };
    }
    const settled = ops.concat(dayRecordOps(recordsAfterOps(records, ops), today));
    return { ops: settled, text: 'Resumed ' + (input && input.all === true ? 'All' : names[0]) };
  }

  function archive(records, input, now) {
    const found = findHabit(records, input, false);
    if (!found.habit) {
      return found;
    }
    const value = copyJson(found.habit.value);
    value.archivedAt = now;
    const ops = [{ op: 'set', key: found.habit.key, value: value }];
    const settled = ops.concat(dayRecordOps(recordsAfterOps(records, ops), todayOf(records, now)));
    return { ops: settled, text: 'Archived ' + value.name };
  }

  function restore(records, input, now) {
    const found = input && typeof input.key === 'string' ? findHabit(records, input, true) : findHabit(archivedOnly(records), input, true);
    if (!found.habit) {
      return found;
    }
    if (!found.habit.value.archivedAt) {
      return { refused: 'not-archived', text: found.habit.value.name + ' Isn’t Archived' };
    }
    const value = copyJson(found.habit.value);
    delete value.archivedAt;
    const ops = [{ op: 'set', key: found.habit.key, value: value }];
    const settled = ops.concat(dayRecordOps(recordsAfterOps(records, ops), todayOf(records, now)));
    return { ops: settled, text: 'Restored ' + value.name };
  }

  function archivedOnly(records) {
    const kept = [];
    for (const record of records || []) {
      const isHabit = record.key.indexOf(HABIT_PREFIX) === 0;
      if (!isHabit || record.value.archivedAt) {
        kept.push(record);
      }
    }
    return kept;
  }

  function remove(records, input, now) {
    const found = findHabit(records, input, true);
    if (!found.habit) {
      return found;
    }
    const habit = found.habit;
    const hiddenKey = HIDDEN_PREFIX + habit.key.replace(':', '-');
    const hidden = { $type: SIDEKICK_ID + '.hidden', hiddenAt: now, key: habit.key, value: copyJson(habit.value) };
    const ops = [{ op: 'set', key: hiddenKey, value: hidden }, { op: 'delete', key: habit.key }];
    const settled = ops.concat(dayRecordOps(recordsAfterOps(records, ops), todayOf(records, now)));
    return { ops: settled, text: 'Deleted ' + habit.value.name };
  }

  /* ---------- The daily reminder ---------- */

  function reminderAt(records, time, now) {
    const parts = time.split(':');
    const first = new Date(Date.parse(now));
    first.setHours(Number(parts[0]), Number(parts[1]), 0, 0);
    if (first.getTime() <= Date.parse(now)) {
      first.setDate(first.getDate() + 1);
    }
    return first.toISOString();
  }

  function localZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch (error) {
      return null;
    }
  }

  function reminderNotes(records) {
    const names = [];
    for (const habit of activeHabits(records)) {
      names.push(habit.value.name);
    }
    return names.join(' · ').slice(0, 200);
  }

  function set_reminder(records, input, now) {
    const raw = input && typeof input.time === 'string' ? input.time.trim() : '';
    const existing = recordValue(records, REMINDER_KEY);
    if (raw === '' || raw.toLowerCase() === 'off') {
      if (!existing) {
        return { refused: 'already-off', text: 'Reminder Is Off' };
      }
      return { ops: [{ op: 'delete', key: REMINDER_KEY }], text: 'Reminder Off' };
    }
    const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
    if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
      return { refused: 'bad-time', text: 'What Time?' };
    }
    const time = pad(Number(match[1])) + ':' + match[2];
    const value = existing ? copyJson(existing) : {};
    value.$type = SIDEKICK_ID + '.reminder';
    value.title = 'Habits';
    value.at = reminderAt(records, time, now);
    value.time = time;
    value.repeat = { every: 'day' };
    value.reminderType = 'normal';
    // Quiet once today's day record says every due habit is done (count reaches of)
    value.listen = { key: DAY_PREFIX + '{today}', field: 'count', goal: 1, dayGoalField: 'of' };
    const zone = localZone();
    if (zone) {
      value.timeZone = zone;
    }
    const notes = reminderNotes(records);
    if (notes) {
      value.notes = notes;
    } else {
      delete value.notes;
    }
    return { ops: [{ op: 'set', key: REMINDER_KEY, value: value }], text: 'Reminder ' + timeWords(time) };
  }

  function timeWords(time) {
    const parts = time.split(':');
    const hour = Number(parts[0]);
    const suffix = hour < 12 ? ' AM' : ' PM';
    const twelve = hour % 12 === 0 ? 12 : hour % 12;
    return twelve + ':' + parts[1] + suffix;
  }

  // The reminder's habit list follows the habits (only once a reminder exists)
  function reminderFollowOps(records) {
    const existing = recordValue(records, REMINDER_KEY);
    if (!existing) {
      return [];
    }
    const notes = reminderNotes(records);
    if ((existing.notes || '') === notes) {
      return [];
    }
    const value = copyJson(existing);
    if (notes) {
      value.notes = notes;
    } else {
      delete value.notes;
    }
    return [{ op: 'set', key: REMINDER_KEY, value: value }];
  }

  /* ---------- Sharing (docs/SHARING.md: one space I own; friends read my shared habits) ---------- */

  function myShare(records) {
    const share = recordValue(records, SHARE_KEY);
    return share && share.spaceId ? share : null;
  }

  function spaceKey(spaceId, innerKey) {
    return '~' + spaceId + '/' + innerKey;
  }

  function peopleIn(records, spaceId) {
    const prefix = spaceKey(spaceId, 'person:');
    const people = [];
    for (const record of withPrefix(records, prefix)) {
      people.push({ id: record.key.slice(prefix.length), name: record.value.name, joined: Boolean(record.value.joinedAt), gone: Boolean(record.value.leftAt || record.value.removedAt) });
    }
    return people;
  }

  function myName(records) {
    const profile = recordValue(records, PROFILE_KEY);
    return profile && profile.name ? profile.name : '';
  }

  function share(records, input, now) {
    const found = findHabit(records, input, false);
    if (!found.habit) {
      return found;
    }
    const wanted = !(input && input.shared === false);
    const value = copyJson(found.habit.value);
    if (Boolean(value.shared) === wanted) {
      return { refused: 'same', text: wanted ? 'Already Shared' : 'Already Private' };
    }
    if (wanted) {
      value.shared = true;
    } else {
      delete value.shared;
    }
    const people = myShare(records) ? peopleIn(records, myShare(records).spaceId).length - 1 : 0;
    const text = wanted ? (people > 0 ? 'Shared ' + value.name : 'Shared ' + value.name + '. Add People to Show It') : value.name + ' Is Private';
    return { ops: [{ op: 'set', key: found.habit.key, value: value }], text: text };
  }

  function namesFrom(input) {
    const raw = input && Array.isArray(input.names) ? input.names : [];
    const names = [];
    for (const item of raw) {
      const name = capitalised(cleanText(item, 40));
      if (name && names.indexOf(name) === -1) {
        names.push(name);
      }
    }
    return names;
  }

  function add_people(records, input, now) {
    const names = namesFrom(input);
    if (names.length === 0) {
      return { refused: 'no-person', text: 'Who?' };
    }
    const typedName = capitalised(cleanText(input && input.myName, 40));
    const me = typedName || myName(records);
    if (!me) {
      return { refused: 'no-name', text: 'Type Your Name First' };
    }
    const ops = [];
    if (typedName && typedName !== myName(records)) {
      ops.push({ op: 'set', key: PROFILE_KEY, value: { $type: SIDEKICK_ID + '.profile', name: typedName } });
    }
    let shared = myShare(records);
    if (!shared) {
      shared = { $type: SIDEKICK_ID + '.share', spaceId: 'sp_' + randomLetters(12), me: 'p' + randomLetters(8) };
      ops.push({ op: 'set', key: SHARE_KEY, value: shared });
      // space:info first: it makes the space on the server (docs/SHARING.md section 3)
      ops.push({ op: 'set', key: spaceKey(shared.spaceId, 'space:info'), value: { name: me + '’s Habits', owner: shared.me } });
      ops.push({ op: 'set', key: spaceKey(shared.spaceId, 'person:' + shared.me), value: { name: me } });
    }
    const existing = peopleIn(records, shared.spaceId);
    const added = [];
    for (const name of names) {
      let already = false;
      for (const person of existing) {
        if (!person.gone && String(person.name).toLowerCase() === name.toLowerCase()) {
          already = true;
        }
      }
      if (!already) {
        const personId = 'p' + randomLetters(8);
        ops.push({ op: 'set', key: spaceKey(shared.spaceId, 'person:' + personId), value: { name: name } });
        added.push(name);
      }
    }
    if (added.length === 0) {
      return { refused: 'already-in', text: names.join(', ') + ' Already Added' };
    }
    return { ops: ops, text: 'Added ' + added.join(', ') };
  }

  function invite(records, input, now) {
    const shared = myShare(records);
    if (!shared) {
      return { refused: 'no-people', text: 'Add People First' };
    }
    const wanted = cleanText((input && (input.person || input.name)) || '', 40).toLowerCase();
    const byId = input && typeof input.personId === 'string' ? input.personId : null;
    const matches = [];
    for (const person of peopleIn(records, shared.spaceId)) {
      if (person.id === shared.me || person.gone) {
        continue;
      }
      const nameMatches = wanted && String(person.name).toLowerCase().indexOf(wanted) !== -1;
      if (person.id === byId || nameMatches) {
        matches.push(person);
      }
    }
    if (matches.length === 0) {
      return { refused: 'not-found', text: 'Not Found' };
    }
    if (matches.length > 1) {
      return { refused: 'ambiguous', text: 'Which One?' };
    }
    const person = matches[0];
    if (person.joined) {
      return { refused: 'joined', text: person.name + ' Already Joined' };
    }
    const pending = { $type: SIDEKICK_ID + '.pending', kind: 'invite', spaceId: shared.spaceId, personId: person.id, at: now };
    return { ops: [{ op: 'set', key: PENDING_PREFIX + makeId(now), value: pending }], text: 'Invite ' + person.name + ' in Messages' };
  }

  // The copy of each shared habit in my space: name, cue, schedule, pauses, done days
  function sharedCopy(habit, doneDays, me) {
    const days = Object.keys(doneDays).sort();
    const copy = { $type: SIDEKICK_ID + '.habit', name: habit.name, schedule: habit.schedule, startDay: habit.startDay, order: habit.order || 0, createdAt: habit.createdAt, days: days.slice(-SHARED_DAYS_MAX), by: me };
    if (habit.cue) {
      copy.cue = habit.cue;
    }
    if (habit.pauses) {
      copy.pauses = habit.pauses;
    }
    return copy;
  }

  function shareMirrorOps(records) {
    const shared = myShare(records);
    if (!shared) {
      return [];
    }
    const marks = marksOf(records);
    const ops = [];
    const wantedKeys = {};
    for (const habit of activeHabits(records)) {
      if (!habit.value.shared) {
        continue;
      }
      const habitId = habitIdOf(habit.key);
      const key = spaceKey(shared.spaceId, HABIT_PREFIX + habitId);
      wantedKeys[key] = true;
      const wanted = sharedCopy(habit.value, marks[habitId] || {}, shared.me);
      if (!sameJson(recordValue(records, key), wanted)) {
        ops.push({ op: 'set', key: key, value: wanted });
      }
    }
    for (const record of withPrefix(records, spaceKey(shared.spaceId, HABIT_PREFIX))) {
      if (!wantedKeys[record.key]) {
        ops.push({ op: 'delete', key: record.key });
      }
    }
    return ops;
  }

  // Friends: every space this Sidekick is in that is not mine (its space:info arrives with the
  // space's records), with the habits its owner shares
  function friendsOf(records, today) {
    const friends = [];
    const mine = myShare(records);
    for (const record of records || []) {
      const match = /^~(sp_[A-Za-z0-9]+)\/space:info$/.exec(record.key);
      const spaceId = match ? match[1] : null;
      if (!spaceId || (mine && mine.spaceId === spaceId)) {
        continue;
      }
      const info = recordValue(records, spaceKey(spaceId, 'space:info')) || {};
      const owner = info.owner ? recordValue(records, spaceKey(spaceId, 'person:' + info.owner)) : null;
      const name = owner && owner.name ? owner.name : (info.name || 'Friend');
      const habits = [];
      for (const copy of withPrefix(records, spaceKey(spaceId, HABIT_PREFIX))) {
        const doneDays = {};
        for (const day of copy.value.days || []) {
          doneDays[day] = true;
        }
        const stats = statsOf(records, copy.value, doneDays, today);
        habits.push({ key: copy.key, title: copy.value.name, note: progressWords(stats, copy.value), doneToday: stats.doneToday, paused: isPausedOn(copy.value, today), order: copy.value.order || 0 });
      }
      habits.sort(byOrderField);
      friends.push({ spaceId: spaceId, name: name, habits: habits });
    }
    return friends;
  }

  function byOrderField(first, second) {
    return first.order - second.order;
  }

  /* ---------- Every plan by verb: each is a voice tool and a page action ---------- */
  const PLANS = {
    add: add,
    check_in: check_in,
    uncheck: uncheck,
    edit: edit,
    pause: pause,
    resume: resume,
    archive: archive,
    restore: restore,
    remove: remove,
    set_reminder: set_reminder,
    share: share,
    add_people: add_people,
    invite: invite
  };

  /* ---------- What the page shows ---------- */

  function habitRow(records, habit, doneDays, day, today) {
    const stats = statsOf(records, habit.value, doneDays, day);
    const done = Boolean(doneDays[day]);
    const action = done ? { action: 'uncheck', label: 'Undo', primary: false } : { action: 'check_in', label: 'Done', primary: true };
    return { key: habit.key, title: habit.value.name, note: progressWords(stats, habit.value), late: false, done: done, shared: Boolean(habit.value.shared), stats: stats, actions: [action] };
  }

  // The day's lists: due (the tick list), later (not due that day), paused, archived, friends
  function viewFor(records, now, day) {
    const today = todayOf(records, now);
    const shownDay = isDay(day) && day <= today ? day : today;
    const marks = marksOf(records);
    const rows = [];
    const later = [];
    const paused = [];
    for (const habit of activeHabits(records)) {
      const doneDays = marks[habitIdOf(habit.key)] || {};
      const row = habitRow(records, habit, doneDays, shownDay, today);
      if (isPausedOn(habit.value, shownDay)) {
        row.actions = [];
        paused.push(row);
      } else if (dueOn(records, habit.value, doneDays, shownDay)) {
        rows.push(row);
      } else if (shownDay >= habit.value.startDay) {
        row.note = scheduleWords(habit.value.schedule) + ' · ' + row.note;
        later.push(row);
      }
    }
    const archived = [];
    for (const habit of archivedHabits(records)) {
      archived.push({ key: habit.key, title: habit.value.name, note: (marks[habitIdOf(habit.key)] ? Object.keys(marks[habitIdOf(habit.key)]).length : 0) + ' days' });
    }
    let doneCount = 0;
    for (const row of rows) {
      if (row.done) {
        doneCount += 1;
      }
    }
    return {
      day: shownDay,
      today: today,
      dayStartHour: dayStartHour(records),
      rows: rows,
      later: later,
      paused: paused,
      archived: archived,
      done: doneCount,
      of: rows.length,
      friends: friendsOf(records, today),
      empty: EMPTY_TEXT
    };
  }

  function view(records, now) {
    return viewFor(records, now, null);
  }

  // One habit in full: stats, its schedule and every done day (the calendar)
  function detail(records, key, now) {
    const habit = recordValue(records, key);
    if (!habit) {
      return null;
    }
    const today = todayOf(records, now);
    const doneDays = marksOf(records)[habitIdOf(key)] || {};
    const stats = statsOf(records, habit, doneDays, today);
    const lastWeekStart = addDays(weekStartOf(records, today), -7);
    const lastWeek = doneDaysIn(doneDays, lastWeekStart, addDays(lastWeekStart, 6));
    return { key: key, habit: habit, stats: stats, lastWeek: lastWeek, schedule: scheduleWords(habit.schedule), doneDays: doneDays, today: today, paused: pausedNow(habit, today), weekStart: setting(records, 'week.starts') === 'sunday' ? 0 : 1 };
  }

  /* ---------- The widget (docs/WIDGETS.md): small at least ---------- */

  // The glance the widget lists: today's due habits, done and of
  function glance(records, now) {
    const shown = view(records, now);
    const items = [];
    for (const row of shown.rows.slice(0, 6)) {
      items.push({ title: String(row.title).slice(0, 80), note: row.done ? 'Done' : '' });
    }
    let line = EMPTY_TEXT;
    if (shown.of > 0) {
      line = shown.done === shown.of ? 'All Done' : (shown.of - shown.done) + ' Left';
    } else if (activeHabits(records).length > 0) {
      line = 'Nothing Due';
    }
    return { $type: SIDEKICK_ID + '.glance', items: items, done: shown.done, of: shown.of, line: line };
  }

  function widgetRecord() {
    const ink = { light: '#1C1C1E', dark: '#F5F5F7' };
    const done = { light: '#1C1C1E', dark: '#FFEE4D' };
    const header = { hstack: [{ symbol: 'leaf.fill', color: done, size: 13 }, { text: 'Habits', style: 'caption', color: 'secondary' }], spacing: 4 };
    const ring = { ring: { value: '$glance.done', of: '$glance.of', label: '$glance.done/$glance.of' }, color: done, if: '$glance.of' };
    const row = { hstack: [{ text: '$item.title', style: 'body', lines: 1, color: ink }, { spacer: true }, { text: '$item.note', style: 'caption', color: 'secondary', lines: 1 }] };
    return {
      version: WIDGET_VERSION,
      name: 'Habits today',
      tint: '#1C1C1E',
      background: { light: '#FFFFFF', dark: '#1C1C1E' },
      sources: { glance: { record: GLANCE_KEY } },
      small: { vstack: [header, { spacer: true }, ring, { spacer: true }, { text: '$glance.line', style: 'headline', color: ink, lines: 1 }], align: 'leading', spacing: 6 },
      medium: { hstack: [{ vstack: [header, { spacer: true }, ring, { text: '$glance.line', style: 'headline', color: ink, lines: 1 }], align: 'leading', spacing: 6 }, { list: '$glance.items', limit: 4, row: row, empty: EMPTY_TEXT, more: '+$more more' }], spacing: 14 }
    };
  }

  /* ---------- For jess: a short summary of the records ---------- */

  function context(records, now) {
    const shown = view(records, now);
    const habits = [];
    const marks = marksOf(records);
    for (const habit of activeHabits(records)) {
      const stats = statsOf(records, habit.value, marks[habitIdOf(habit.key)] || {}, shown.today);
      habits.push({ name: habit.value.name, cue: habit.value.cue || null, schedule: scheduleWords(habit.value.schedule), doneToday: stats.doneToday, daysDone: stats.total, inARow: stats.run, thisWeek: stats.week, paused: pausedNow(habit.value, shown.today), shared: Boolean(habit.value.shared) });
    }
    const archived = [];
    for (const row of shown.archived) {
      archived.push(row.title);
    }
    const friends = [];
    for (const friend of shown.friends) {
      const names = [];
      for (const habit of friend.habits) {
        names.push(habit.title + (habit.doneToday ? ' (done today)' : ''));
      }
      friends.push({ name: friend.name, habits: names });
    }
    const shared = myShare(records);
    const people = [];
    if (shared) {
      for (const person of peopleIn(records, shared.spaceId)) {
        if (person.id !== shared.me && !person.gone) {
          people.push(person.name + (person.joined ? '' : ' (not joined)'));
        }
      }
    }
    const reminder = recordValue(records, REMINDER_KEY);
    return { today: shown.today, dueToday: shown.of, doneToday: shown.done, habits: habits.slice(0, 60), archived: archived.slice(0, 60), people: people, friends: friends, reminder: reminder && reminder.time ? reminder.time : 'off', myName: myName(records) || null };
  }

  /* ---------- Applying ops (shared plumbing) ---------- */

  function recordsAfterOps(records, ops) {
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

  function recordsAfter(records, ops) {
    return recordsAfterOps(records, ops);
  }

  function sameGlance(first, second) {
    return Boolean(first) && Boolean(second) && sameJson(first.items, second.items) && first.done === second.done && first.of === second.of && first.line === second.line;
  }

  // The ops plus what follows from them: today's day record, the shared copies, the reminder's
  // list and the widget's glance (the page and every tool run this after a plan)
  function withGlance(records, ops, now) {
    let all = ops.slice();
    const today = todayOf(records, now);
    const afterPlan = recordsAfterOps(records, all);
    let touchesToday = false;
    for (const change of all) {
      if (change.key === DAY_PREFIX + today) {
        touchesToday = true;
      }
    }
    if (!touchesToday && recordValue(afterPlan, DAY_PREFIX + today)) {
      all = all.concat(dayRecordOps(afterPlan, today));
    }
    const afterDay = recordsAfterOps(records, all);
    all = all.concat(shareMirrorOps(afterDay));
    all = all.concat(reminderFollowOps(afterDay));
    const after = recordsAfterOps(records, all);
    const wanted = glance(after, now);
    if (!sameGlance(recordValue(after, GLANCE_KEY), wanted)) {
      all.push({ op: 'set', key: GLANCE_KEY, value: wanted });
    }
    return all;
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
  // Saturday 2026-12-19, 18:00 UTC (10:00 in California). Read 10 pages missed Mon and Wed this
  // week (a grace of 2 keeps its run, 0 ends it); Gym was done on Sunday 12-13 (a Sunday week
  // counts it this week, a Monday week does not). Stretch is paused from today.
  const SAMPLES = {
    now: '2026-12-19T18:00:00.000Z',
    records: [
      { key: 'habit:read', value: { $type: SIDEKICK_ID + '.habit', name: 'Read 10 pages', cue: 'dinner', schedule: { every: 'day' }, startDay: '2026-12-07', order: 1, createdAt: '2026-12-07T18:00:00.000Z', shared: true } },
      { key: 'habit:gym', value: { $type: SIDEKICK_ID + '.habit', name: 'Gym', schedule: { every: 'week', times: 3 }, startDay: '2026-12-07', order: 2, createdAt: '2026-12-07T18:05:00.000Z' } },
      { key: 'habit:stretch', value: { $type: SIDEKICK_ID + '.habit', name: 'Stretch', cue: 'I wake up', schedule: { every: 'weekdays', weekdays: [1, 2, 3, 4, 5] }, startDay: '2026-12-07', order: 3, createdAt: '2026-12-07T18:10:00.000Z', pauses: [{ from: '2026-12-10', until: '2026-12-11' }, { from: '2026-12-19' }] } },
      { key: 'habit:floss', value: { $type: SIDEKICK_ID + '.habit', name: 'Floss', schedule: { every: 'day' }, startDay: '2026-11-01', order: 4, createdAt: '2026-11-01T18:10:00.000Z', archivedAt: '2026-12-01T18:00:00.000Z' } },
      { key: 'day:2026-12-07', value: { $type: SIDEKICK_ID + '.day', day: '2026-12-07', done: ['read', 'stretch'], count: 2, of: 3 } },
      { key: 'day:2026-12-08', value: { $type: SIDEKICK_ID + '.day', day: '2026-12-08', done: ['read', 'stretch', 'gym'], count: 3, of: 3 } },
      { key: 'day:2026-12-09', value: { $type: SIDEKICK_ID + '.day', day: '2026-12-09', done: ['read', 'stretch'], count: 2, of: 3 } },
      { key: 'day:2026-12-10', value: { $type: SIDEKICK_ID + '.day', day: '2026-12-10', done: ['read', 'gym'], count: 2, of: 2 } },
      { key: 'day:2026-12-12', value: { $type: SIDEKICK_ID + '.day', day: '2026-12-12', done: ['read', 'gym'], count: 2, of: 2 } },
      { key: 'day:2026-12-13', value: { $type: SIDEKICK_ID + '.day', day: '2026-12-13', done: ['read', 'gym'], count: 2, of: 2 } },
      { key: 'day:2026-12-16', value: { $type: SIDEKICK_ID + '.day', day: '2026-12-16', done: ['stretch'], count: 1, of: 3 } },
      { key: 'day:2026-12-18', value: { $type: SIDEKICK_ID + '.day', day: '2026-12-18', done: ['read', 'stretch', 'gym'], count: 3, of: 3 } },
      { key: 'reminder:daily', value: { $type: SIDEKICK_ID + '.reminder', title: 'Habits', at: '2026-12-08T04:00:00.000Z', time: '20:00', repeat: { every: 'day' }, timeZone: 'America/Los_Angeles', reminderType: 'normal', notes: 'Read 10 pages · Gym · Stretch', listen: { key: 'day:{today}', field: 'count', goal: 1, dayGoalField: 'of' } } },
      { key: 'profile:self', value: { $type: SIDEKICK_ID + '.profile', name: 'Bhuvan' } },
      { key: 'share:self', value: { $type: SIDEKICK_ID + '.share', spaceId: 'sp_mine12345678', me: 'pme00001' } },
      { key: '~sp_mine12345678/person:pme00001', value: { name: 'Bhuvan' } },
      { key: '~sp_mine12345678/person:paman001', value: { name: 'Aman', joinedAt: '2026-12-10T18:00:00.000Z', via: 'midas' } },
      { key: '~sp_mine12345678/person:ppriya01', value: { name: 'Priya' } },
      { key: '~sp_aman12345678/space:info', value: { name: 'Aman’s Habits', owner: 'paman002' } },
      { key: '~sp_aman12345678/person:paman002', value: { name: 'Aman' } },
      { key: '~sp_aman12345678/habit:run', value: { $type: SIDEKICK_ID + '.habit', name: 'Run 5k', schedule: { every: 'week', times: 3 }, startDay: '2026-12-01', order: 1, createdAt: '2026-12-01T18:00:00.000Z', days: ['2026-12-14', '2026-12-16', '2026-12-19'], by: 'paman002' } }
    ],
    calls: [
      { tool: 'add', input: { name: 'Meditate', cue: 'After coffee', every: 'weekdays', weekdays: [1, 3, 5], times: null } },
      { tool: 'check_in', input: { name: 'Read', day: null } },
      { tool: 'check_in', input: { name: 'Stretch', day: 'yesterday' } },
      { tool: 'uncheck', input: { name: 'Gym', day: '2026-12-18' } },
      { tool: 'edit', input: { name: 'Gym', newName: null, cue: 'Work', every: 'week', weekdays: null, times: 4 } },
      { tool: 'pause', input: { name: 'Gym', all: false, until: '2026-12-27' } },
      { tool: 'resume', input: { name: null, all: true } },
      { tool: 'archive', input: { name: 'Gym' } },
      { tool: 'restore', input: { name: 'Floss' } },
      { tool: 'remove', input: { name: 'Stretch' } },
      { tool: 'set_reminder', input: { time: '21:30' } },
      { tool: 'share', input: { name: 'Gym', shared: true } },
      { tool: 'add_people', input: { names: ['Sam'], myName: null } },
      { tool: 'invite', input: { person: 'Priya' } }
    ]
  };

  return {
    SIDEKICK_ID: SIDEKICK_ID,
    HABIT_PREFIX: HABIT_PREFIX,
    DAY_PREFIX: DAY_PREFIX,
    HIDDEN_PREFIX: HIDDEN_PREFIX,
    PENDING_PREFIX: PENDING_PREFIX,
    PROFILE_KEY: PROFILE_KEY,
    SHARE_KEY: SHARE_KEY,
    REMINDER_KEY: REMINDER_KEY,
    DEFAULT_REMINDER_TIME: DEFAULT_REMINDER_TIME,
    GLANCE_KEY: GLANCE_KEY,
    WIDGET_KEY: WIDGET_KEY,
    SETTINGS_KEY: SETTINGS_KEY,
    WIDGET_VERSION: WIDGET_VERSION,
    DAY_MS: DAY_MS,
    FORM: FORM,
    ADD_LABEL: ADD_LABEL,
    HOW: HOW,
    WEEKDAY_NAMES: WEEKDAY_NAMES,
    PLANS: PLANS,
    SAMPLES: SAMPLES,
    findHabit: findHabit,
    setting: setting,
    todayOf: todayOf,
    addDays: addDays,
    weekdayOf: weekdayOf,
    statsOf: statsOf,
    scheduleWords: scheduleWords,
    timeWords: timeWords,
    myShare: myShare,
    myName: myName,
    peopleIn: peopleIn,
    view: view,
    viewFor: viewFor,
    detail: detail,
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
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "habits", catalogue: SETTINGS_CATALOGUE });

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
