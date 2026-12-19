// Photo Reel tools: every action a person can take in this Sidekick, as functions jess (and later any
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
var SETTINGS_CATALOGUE = {"entries":[{"key":"page.colour","label":"Background colour","type":"colour","part":"page","selector":":root","css":"--bg","default":"#FFFFFF","role":"background","darkDefault":"#000000"},{"key":"allText.colour","label":"All text colour","type":"colour","part":"all-text","selector":"body","css":["--ink","--ink2"],"default":"#111111","role":"text","darkDefault":"#F5F5F5"},{"key":"page.size","label":"Size of everything on the page","type":"size","part":"page","selector":"#main","default":"m"},{"key":"font.family","label":"Font","type":"font","part":"font","selector":"body","default":"system"},{"key":"text.weight","label":"Text weight (bold)","type":"weight","part":"text-weight","selector":"body, body *","default":"auto"},{"key":"accent.colour","label":"Main colour (buttons, New, story rings)","type":"colour","part":"accent","selector":":root","css":["--accent","--ring"],"default":"#D63A20","role":"background","darkDefault":"#FF7A62"},{"key":"accentText.colour","label":"Main button text colour","type":"colour","part":"accent","selector":":root","css":"--accent-ink","default":"#FFFFFF","role":"text","darkDefault":"#000000","contrast":"text","on":["accent.colour"]},{"key":"title.colour","label":"Big title colour","type":"colour","part":"title","selector":".title","css":"color","default":"#111111","role":"text","darkDefault":"#F5F5F5","follows":"allText.colour"},{"key":"title.size","label":"Big title size","type":"size","part":"title","selector":".title","default":"m"},{"key":"title.weight","label":"Big title weight (bold)","type":"weight","part":"title","selector":".title","default":"auto"},{"key":"title.show","label":"Big title","type":"show","part":"title","selector":".title","default":true},{"key":"surface.colour","label":"Buttons and boxes colour","type":"colour","part":"surface","selector":":root","css":"--bg2","default":"#F3F2EF","role":"background","darkDefault":"#1C1C1C","on":[]},{"key":"storyRingSeen.colour","label":"Seen story ring colour","type":"colour","part":"story-ring","selector":":root","css":"--ring-seen","default":"#C9C9C9","role":"background","darkDefault":"#3A3A3A","on":[]},{"key":"tabBar.colour","label":"Bottom bar colour","type":"colour","part":"tab-bar","selector":":root","css":"--tab","default":"#FFFFFF","role":"background","darkDefault":"#000000","on":[]},{"key":"sheet.colour","label":"Comments sheet colour","type":"colour","part":"sheet","selector":":root","css":"--sheet","default":"#FFFFFF","role":"background","darkDefault":"#121212","on":[]},{"key":"photoBox.colour","label":"Colour behind photos","type":"colour","part":"photo-box","selector":":root","css":"--media","default":"#ECEBE8","role":"background","darkDefault":"#1C1C1C","on":[]},{"key":"undoBar.colour","label":"Undo bar colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast","default":"#111111","role":"background","darkDefault":"#F5F5F5","on":[]},{"key":"undoBar.textColour","label":"Undo bar text colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast-ink","default":"#FFFFFF","role":"text","darkDefault":"#000000","contrast":"text","on":["undoBar.colour"]},{"key":"author.colour","label":"Names on posts and comments colour","type":"colour","part":"author","selector":".author","css":"color","default":"#111111","role":"text","darkDefault":"#F5F5F5","follows":"allText.colour"},{"key":"author.size","label":"Names on posts and comments size","type":"size","part":"author","selector":".author","default":"m"},{"key":"when.colour","label":"Times and counts colour","type":"colour","part":"when","selector":".when","css":"color","default":"#6B6B6B","role":"text","darkDefault":"#A3A3A3"},{"key":"when.size","label":"Times and counts size","type":"size","part":"when","selector":".when","default":"m"},{"key":"when.show","label":"Times and counts","type":"show","part":"when","selector":".when","default":true},{"key":"newBadge.colour","label":"New label colour","type":"colour","part":"new-badge","selector":".new-badge","css":"color","default":"#D63A20","role":"text","darkDefault":"#FF7A62"},{"key":"newBadge.size","label":"New label size","type":"size","part":"new-badge","selector":".new-badge","default":"m"},{"key":"newBadge.show","label":"New label","type":"show","part":"new-badge","selector":".new-badge","default":true},{"key":"caption.colour","label":"Caption colour","type":"colour","part":"caption","selector":".caption","css":"color","default":"#111111","role":"text","darkDefault":"#F5F5F5","follows":"allText.colour"},{"key":"caption.size","label":"Caption size","type":"size","part":"caption","selector":".caption","default":"m"},{"key":"caption.show","label":"Captions in the feed","type":"show","part":"caption","selector":".caption","default":true},{"key":"commentLink.colour","label":"View all comments colour","type":"colour","part":"comment-link","selector":".comment-link","css":"color","default":"#6B6B6B","role":"text","darkDefault":"#A3A3A3"},{"key":"commentLink.size","label":"View all comments size","type":"size","part":"comment-link","selector":".comment-link","default":"m"},{"key":"commentLink.show","label":"View all comments","type":"show","part":"comment-link","selector":".comment-link","default":true},{"key":"commentButton.colour","label":"Comment button colour","type":"colour","part":"comment-button","selector":".comment-button","css":"color","default":"#111111","role":"text","darkDefault":"#F5F5F5","follows":"allText.colour"},{"key":"commentButton.size","label":"Comment button size","type":"size","part":"comment-button","selector":".comment-button","default":"m"},{"key":"commentButton.show","label":"Comment button","type":"show","part":"comment-button","selector":".comment-button","default":true,"tools":["photo-reel.comment"]},{"key":"storyName.colour","label":"Names under stories colour","type":"colour","part":"story-name","selector":".story-name","css":"color","default":"#111111","role":"text","darkDefault":"#F5F5F5","follows":"allText.colour"},{"key":"storyName.size","label":"Names under stories size","type":"size","part":"story-name","selector":".story-name","default":"m"},{"key":"storyName.show","label":"Names under stories","type":"show","part":"story-name","selector":".story-name","default":true},{"key":"countBadge.colour","label":"Photo count (1/6) colour","type":"colour","part":"count-badge","selector":".count-badge","css":"color","default":"#FFFFFF","role":"text","darkDefault":"#FFFFFF","on":[]},{"key":"countBadge.size","label":"Photo count (1/6) size","type":"size","part":"count-badge","selector":".count-badge","default":"m"},{"key":"countBadge.show","label":"Photo count (1/6)","type":"show","part":"count-badge","selector":".count-badge","default":true},{"key":"tabLabel.colour","label":"Bottom bar words colour","type":"colour","part":"tab-label","selector":".tab-label","css":"color","default":"#6B6B6B","role":"text","darkDefault":"#A3A3A3","on":["tabBar.colour"]},{"key":"tabLabel.size","label":"Bottom bar words size","type":"size","part":"tab-label","selector":".tab-label","default":"m"},{"key":"tabLabel.show","label":"Bottom bar words","type":"show","part":"tab-label","selector":".tab-label","default":true},{"key":"commentText.colour","label":"Comment text colour","type":"colour","part":"comment-text","selector":".comment-text","css":"color","default":"#111111","role":"text","darkDefault":"#F5F5F5","follows":"allText.colour"},{"key":"commentText.size","label":"Comment text size","type":"size","part":"comment-text","selector":".comment-text","default":"m"},{"key":"smallButton.colour","label":"Reply, Delete and Remove colour","type":"colour","part":"small-button","selector":".small-button","css":"color","default":"#6B6B6B","role":"text","darkDefault":"#A3A3A3"},{"key":"smallButton.size","label":"Reply, Delete and Remove size","type":"size","part":"small-button","selector":".small-button","default":"m"},{"key":"friendName.colour","label":"Friend names colour","type":"colour","part":"friend-name","selector":".friend-name","css":"color","default":"#111111","role":"text","darkDefault":"#F5F5F5","follows":"allText.colour"},{"key":"friendName.size","label":"Friend names size","type":"size","part":"friend-name","selector":".friend-name","default":"m"},{"key":"friendNote.colour","label":"Invited or Friends note colour","type":"colour","part":"friend-note","selector":".friend-note","css":"color","default":"#6B6B6B","role":"text","darkDefault":"#A3A3A3"},{"key":"friendNote.size","label":"Invited or Friends note size","type":"size","part":"friend-note","selector":".friend-note","default":"m"},{"key":"friendNote.show","label":"Invited or Friends note","type":"show","part":"friend-note","selector":".friend-note","default":true},{"key":"emptyLine.colour","label":"No Posts line colour","type":"colour","part":"empty-line","selector":".empty-line","css":"color","default":"#6B6B6B","role":"text","darkDefault":"#A3A3A3"},{"key":"emptyLine.size","label":"No Posts line size","type":"size","part":"empty-line","selector":".empty-line","default":"m"},{"key":"page.theme","label":"Appearance (system, light or dark)","type":"choice","part":"page","values":["auto","light","dark"],"default":"auto"},{"key":"comments.preview","label":"Comments under a post in the feed (2 newest, all or none)","type":"choice","part":"comments","values":["2","all","none"],"default":"2"},{"key":"notify.friends","label":"Tell friends when I post (on or off)","type":"choice","part":"notify","values":["on","off"],"default":"on"},{"key":"friends.seeOld","label":"A new friend sees my earlier posts (all) or only new ones (new)","type":"choice","part":"friends","values":["all","new"],"default":"all"}]};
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
//
// Photo Reel (founder, 2026-12-18/19; docs/primitives/photo-reel/): a private photo feed for a
// person and their friends. Who sees whom: one shared space of two people per friendship
// (docs/SHARING.md), so sharing is mutual and a friend of a friend never sees you. My posts and
// stories are written into every friend space; a friend's are in our space only. Comments on my
// post are copied by my page into my other friend spaces, so everyone who sees the post sees them.
var SidekickLogic = (function createSidekickLogic() {
  'use strict';

  /* ---------- Records (each prefix is declared in manifest.json "types") ---------- */
  const SIDEKICK_ID = 'photo-reel';
  // Shared, inside "~<spaceId>/": post:<postId>, story:<storyId>, comment:<commentId>
  const POST_PREFIX = 'post:';
  const STORY_PREFIX = 'story:';
  const COMMENT_PREFIX = 'comment:';
  // Kept by the platform in every space (docs/SHARING.md section 2)
  const SPACE_INFO = 'space:info';
  const PERSON_PREFIX = 'person:';
  // Personal: the shell's "space:<spaceId>" { me, role, name, guest? } says who I am in a space
  const MEMBERSHIP_PREFIX = 'space:';
  const PROFILE_KEY = 'profile:self';
  const SEEN_KEY = 'seen:self';
  // Invites, leaving and removing wait here until the page is on screen (tools cannot ask the shell)
  const PENDING_PREFIX = 'pending:';
  // Delete means hide: a removed post or comment is kept in a hidden: record (founder, 2026-11-28)
  const HIDDEN_PREFIX = 'hidden:';
  // What the widget shows, written by the page and the tools after every change
  const GLANCE_KEY = 'glance:self';
  const WIDGET_KEY = 'widget:main';
  // Bump when widgetRecord() changes, so the page writes it again
  const WIDGET_VERSION = 1;
  const SETTINGS_KEY = 'settings:self';
  const SPACE_NAME = 'Photo Reel';
  const STORY_MS = 24 * 3600000;
  const MAX_MEDIA = 20;
  const CAPTION_MAX = 2200;
  const COMMENT_MAX = 1000;
  const NAME_MAX = 40;
  const NOTIFY_MAX = 140;
  const SEEN_STORIES_MAX = 300;
  const EMPTY_TEXT = 'No Posts';
  const HOW = ['Tap + to post photos or a video, or a story for 24 hours.', 'Add Friend sends an invite in Messages. You see each other’s posts; their friends don’t see yours.', 'Comments show to everyone who sees the post.'];

  /* ---------- Small helpers ---------- */

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function makeId(now) {
    const timePart = Date.parse(now).toString(36);
    const randomPart = Math.floor(Math.random() * 2176782336).toString(36);
    return timePart + randomPart;
  }

  // Space ids are "sp_" and 12 or more letters and digits (docs/SHARING.md)
  function makeSpaceId(now) {
    const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let id = 'sp_';
    for (let index = 0; index < 14; index += 1) {
      id += letters.charAt(Math.floor(Math.random() * letters.length));
    }
    return id + Date.parse(now).toString(36).slice(-2);
  }

  function cleanText(value, maxLength) {
    const text = String(value === null || value === undefined ? '' : value);
    const trimmed = text.trim();
    return trimmed.slice(0, maxLength);
  }

  function capitalise(name) {
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  function recordValue(records, key) {
    for (const record of records || []) {
      if (record.key === key) {
        return record.value;
      }
    }
    return null;
  }

  function sharedKey(spaceId, innerKey) {
    return '~' + spaceId + '/' + innerKey;
  }

  // "~sp_x/post:abc" -> { spaceId: 'sp_x', inner: 'post:abc' }; a personal key -> null
  function splitSharedKey(key) {
    if (typeof key !== 'string' || key.charAt(0) !== '~') {
      return null;
    }
    const slash = key.indexOf('/');
    if (slash === -1) {
      return null;
    }
    return { spaceId: key.slice(1, slash), inner: key.slice(slash + 1) };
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

  // Every shared record whose inner key starts with prefix: [{ spaceId, id, key, value }]
  function sharedWithPrefix(records, prefix) {
    const found = [];
    for (const record of records || []) {
      const parts = splitSharedKey(record && record.key);
      if (parts && parts.inner.indexOf(prefix) === 0 && record.value) {
        found.push({ spaceId: parts.spaceId, id: parts.inner.slice(prefix.length), key: record.key, value: record.value });
      }
    }
    return found;
  }

  function setOp(key, value) {
    return { op: 'set', key: key, value: value };
  }

  function deleteOp(key) {
    return { op: 'delete', key: key };
  }

  function sameName(first, second) {
    return String(first || '').trim().toLowerCase() === String(second || '').trim().toLowerCase();
  }

  /* ---------- Behaviour settings ---------- */

  // A setting's value as the person set it, else its default (the engine checks it is allowed).
  // MidasSettings and SETTINGS_CATALOGUE are the settings engine's, pasted above this block in the
  // page and in tools.js.
  function setting(records, key) {
    const values = MidasSettings.valuesFrom(SETTINGS_CATALOGUE, recordValue(records, SETTINGS_KEY));
    return values[key];
  }

  /* ---------- People and spaces ---------- */

  // Every space this Photo Reel knows: the ones with a space:info record
  function spaceIdsOf(records) {
    const ids = [];
    for (const info of sharedWithPrefix(records, SPACE_INFO)) {
      if (info.id === '' && ids.indexOf(info.spaceId) === -1) {
        ids.push(info.spaceId);
      }
    }
    return ids;
  }

  // My person id in a space: the shell's space:<id> record, else (a space I just made) its owner
  function meIn(records, spaceId) {
    const membership = recordValue(records, MEMBERSHIP_PREFIX + spaceId);
    if (membership && typeof membership.me === 'string') {
      return membership.me;
    }
    const info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    return info && typeof info.owner === 'string' ? info.owner : null;
  }

  function personIn(records, spaceId, personId) {
    return recordValue(records, sharedKey(spaceId, PERSON_PREFIX + personId));
  }

  function isGone(person) {
    return Boolean(person && (person.leftAt || person.removedAt));
  }

  // The friend of a two-person space: the person who is not me (null once they left)
  function friendIn(records, spaceId) {
    const me = meIn(records, spaceId);
    const info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    const owner = info && typeof info.owner === 'string' ? info.owner : null;
    for (const person of sharedWithPrefix(records, PERSON_PREFIX)) {
      if (person.spaceId === spaceId && person.id !== me && !isGone(person.value)) {
        // The person who made the space (and invited me) is in it from the start
        const joined = Boolean(person.value.joinedAt) || person.id === owner;
        return { spaceId: spaceId, personId: person.id, name: String(person.value.name || ''), joined: joined, via: person.value.via || null };
      }
    }
    return null;
  }

  // Spaces I left or was removed from leave the phone (docs/SHARING.md 7); a space where I am gone
  // is not one of mine either
  function friendSpaces(records) {
    const spaces = [];
    for (const spaceId of spaceIdsOf(records)) {
      const me = meIn(records, spaceId);
      if (me === null || isGone(personIn(records, spaceId, me))) {
        continue;
      }
      spaces.push(spaceId);
    }
    return spaces;
  }

  function friendsOf(records) {
    const friends = [];
    for (const spaceId of friendSpaces(records)) {
      const friend = friendIn(records, spaceId);
      if (friend) {
        friends.push(friend);
      }
    }
    friends.sort(byFriendName);
    return friends;
  }

  function byFriendName(first, second) {
    return first.name.localeCompare(second.name, undefined, { sensitivity: 'base' });
  }

  // On the web a guest has one space and no Midas (docs/SHARING.md, "Join (web)")
  function isGuest(records) {
    for (const record of withPrefix(records, MEMBERSHIP_PREFIX)) {
      if (record.value && record.value.guest === true) {
        return true;
      }
    }
    return false;
  }

  // My name: profile:self, else the name a friend gave me in a space
  function myName(records) {
    const profile = recordValue(records, PROFILE_KEY);
    if (profile && cleanText(profile.name, NAME_MAX)) {
      return cleanText(profile.name, NAME_MAX);
    }
    for (const spaceId of friendSpaces(records)) {
      const me = personIn(records, spaceId, meIn(records, spaceId));
      if (me && cleanText(me.name, NAME_MAX)) {
        return cleanText(me.name, NAME_MAX);
      }
    }
    return '';
  }

  function findFriend(records, input) {
    const friends = friendsOf(records);
    if (input && typeof input.spaceId === 'string') {
      for (const friend of friends) {
        if (friend.spaceId === input.spaceId) {
          return { friend: friend };
        }
      }
      return { refused: 'not-found', text: 'Not Found' };
    }
    const wanted = cleanText(input && input.name, NAME_MAX).toLowerCase();
    if (!wanted) {
      return { refused: 'not-found', text: 'Say Which Friend' };
    }
    const exact = [];
    const partial = [];
    for (const friend of friends) {
      const name = friend.name.toLowerCase();
      if (name === wanted) {
        exact.push(friend);
      } else if (name.indexOf(wanted) === 0) {
        partial.push(friend);
      }
    }
    const matches = exact.length > 0 ? exact : partial;
    if (matches.length === 1) {
      return { friend: matches[0] };
    }
    if (matches.length > 1) {
      return { refused: 'ambiguous', text: 'Which Friend?' };
    }
    return { refused: 'not-found', text: 'No Friend Named ' + capitalise(wanted) };
  }

  /* ---------- Posts, stories and comments, across spaces ---------- */

  function isMine(records, entry) {
    return entry.value.by === meIn(records, entry.spaceId);
  }

  function authorName(records, entry) {
    if (isMine(records, entry)) {
      return myName(records) || 'Me';
    }
    const person = personIn(records, entry.spaceId, entry.value.by);
    return cleanText((person && person.name) || entry.value.author, NAME_MAX) || 'Friend';
  }

  function byNewestEntry(first, second) {
    return String(second.value.createdAt).localeCompare(String(first.value.createdAt));
  }

  function byOldestEntry(first, second) {
    return String(first.value.createdAt).localeCompare(String(second.value.createdAt));
  }

  // One entry per post id (my posts sit in every friend space): [{ id, mine, spaceIds, value, ... }]
  function postsOf(records, prefix) {
    const byId = {};
    const order = [];
    const spaces = friendSpaces(records);
    for (const entry of sharedWithPrefix(records, prefix)) {
      if (spaces.indexOf(entry.spaceId) === -1) {
        continue;
      }
      const mine = isMine(records, entry);
      const id = entry.id;
      if (!byId[id]) {
        byId[id] = { id: id, mine: mine, spaceIds: [], keys: [], value: entry.value, author: authorName(records, entry), spaceId: entry.spaceId };
        order.push(id);
      }
      byId[id].spaceIds.push(entry.spaceId);
      byId[id].keys.push(entry.key);
    }
    const posts = [];
    for (const id of order) {
      posts.push(byId[id]);
    }
    posts.sort(byNewestEntry);
    return posts;
  }

  // The post a comment belongs to: its post field ("<postId>" or "post:<postId>"; server rule,
  // media-guests 2026-12-19)
  function postIdOf(value) {
    const named = String(value && value.post ? value.post : '');
    return named.indexOf(POST_PREFIX) === 0 ? named.slice(POST_PREFIX.length) : named;
  }

  // A copy my page made of a friend's comment on my post: copyOf names the original
  function isCopy(value) {
    return Boolean(value && value.copyOf && typeof value.copyOf.space === 'string');
  }

  // Comments on one post, one per comment id (copies in other spaces are the same comment)
  function commentsOf(records, postId) {
    const byId = {};
    const order = [];
    for (const entry of sharedWithPrefix(records, COMMENT_PREFIX)) {
      if (postIdOf(entry.value) !== postId) {
        continue;
      }
      if (!byId[entry.id]) {
        const copy = isCopy(entry.value);
        byId[entry.id] = { id: entry.id, value: entry.value, keys: [], spaceIds: [], copy: copy, mine: !copy && isMine(records, entry), author: copy ? cleanText(entry.value.author, NAME_MAX) || 'Friend' : authorName(records, entry), spaceId: entry.spaceId };
        order.push(entry.id);
      } else if (byId[entry.id].copy && !isCopy(entry.value)) {
        // The original wins over a copy
        byId[entry.id].value = entry.value;
        byId[entry.id].copy = false;
        byId[entry.id].mine = isMine(records, entry);
        byId[entry.id].author = authorName(records, entry);
        byId[entry.id].spaceId = entry.spaceId;
      }
      byId[entry.id].keys.push(entry.key);
      byId[entry.id].spaceIds.push(entry.spaceId);
    }
    const comments = [];
    for (const id of order) {
      comments.push(byId[id]);
    }
    comments.sort(byOldestEntry);
    return comments;
  }

  // Comments in the order shown: each top comment, then its replies
  function threaded(comments) {
    const ids = {};
    for (const comment of comments) {
      ids[comment.id] = true;
    }
    const shown = [];
    for (const comment of comments) {
      if (comment.value.replyTo && ids[comment.value.replyTo]) {
        continue;
      }
      shown.push(comment);
      for (const reply of comments) {
        if (reply.value.replyTo === comment.id) {
          shown.push(reply);
        }
      }
    }
    return shown;
  }

  function findPost(records, input, prefix) {
    const posts = postsOf(records, prefix || POST_PREFIX);
    if (input && typeof input.postId === 'string') {
      for (const post of posts) {
        if (post.id === input.postId) {
          return { post: post };
        }
      }
      return { refused: 'not-found', text: 'Post Not Found' };
    }
    // By voice: a friend's latest post, or with no name my own latest
    const name = cleanText(input && input.person, NAME_MAX);
    for (const post of posts) {
      const wanted = name ? !post.mine && post.author.toLowerCase().indexOf(name.toLowerCase()) === 0 : post.mine;
      if (wanted) {
        return { post: post };
      }
    }
    return { refused: 'not-found', text: name ? 'No Post From ' + capitalise(name) : 'No Posts' };
  }

  function findComment(records, input) {
    if (input && typeof input.commentId === 'string') {
      for (const post of postsOf(records, POST_PREFIX)) {
        for (const comment of commentsOf(records, post.id)) {
          if (comment.id === input.commentId) {
            return { comment: comment, post: post };
          }
        }
      }
      return { refused: 'not-found', text: 'Comment Not Found' };
    }
    // By voice: the newest comment by the person named (or mine), on any post
    const name = cleanText(input && input.person, NAME_MAX).toLowerCase();
    let best = null;
    for (const post of postsOf(records, POST_PREFIX)) {
      for (const comment of commentsOf(records, post.id)) {
        const wanted = name ? !comment.mine && comment.author.toLowerCase().indexOf(name) === 0 : comment.mine;
        if (wanted && (!best || String(comment.value.createdAt) > String(best.comment.value.createdAt))) {
          best = { comment: comment, post: post };
        }
      }
    }
    return best || { refused: 'not-found', text: 'Comment Not Found' };
  }

  function needsName(records) {
    if (myName(records)) {
      return null;
    }
    return { refused: 'no-name', text: 'Add Your Name' };
  }

  function cleanMedia(list) {
    const media = [];
    for (const item of Array.isArray(list) ? list : []) {
      if (!item || typeof item.file !== 'string' || item.file.indexOf('file:') !== 0) {
        continue;
      }
      const clean = { file: item.file, kind: item.kind === 'video' ? 'video' : 'photo' };
      if (typeof item.thumb === 'string' && item.thumb.indexOf('file:') === 0) {
        clean.thumb = item.thumb;
      }
      if (Number.isInteger(item.w) && item.w > 0 && Number.isInteger(item.h) && item.h > 0) {
        clean.w = item.w;
        clean.h = item.h;
      }
      media.push(clean);
      if (media.length === MAX_MEDIA) {
        break;
      }
    }
    return media;
  }

  function mediaWords(media) {
    let photos = 0;
    let videos = 0;
    for (const item of media) {
      if (item.kind === 'video') {
        videos += 1;
      } else {
        photos += 1;
      }
    }
    const parts = [];
    if (photos > 0) {
      parts.push(photos === 1 ? '1 photo' : photos + ' photos');
    }
    if (videos > 0) {
      parts.push(videos === 1 ? '1 video' : videos + ' videos');
    }
    return parts.join(', ');
  }

  function notifyText(text) {
    return text.length > NOTIFY_MAX ? text.slice(0, NOTIFY_MAX - 1) + '…' : text;
  }

  /* ---------- Plans: one per action, named by the tool's verb ---------- */

  // Posts photos and videos (already put with store.putFile) into every friend space
  function post(records, input, now) {
    const missingName = needsName(records);
    if (missingName) {
      return missingName;
    }
    const media = cleanMedia(input && input.media);
    if (media.length === 0) {
      return { refused: 'no-media', text: 'Pick Photos First' };
    }
    const spaces = friendSpaces(records);
    if (spaces.length === 0) {
      return { refused: 'no-friends', text: 'Add a Friend First' };
    }
    const caption = cleanText(input && input.caption, CAPTION_MAX);
    const postId = makeId(now);
    const name = myName(records);
    const tellFriends = setting(records, 'notify.friends') === 'on';
    const ops = [];
    for (const spaceId of spaces) {
      const value = { $type: SIDEKICK_ID + '.post', by: meIn(records, spaceId), author: name, media: media, caption: caption, createdAt: now };
      if (tellFriends) {
        value.notify = notifyText(name + ' posted ' + (caption ? '“' + caption + '”' : mediaWords(media)));
      }
      ops.push(setOp(sharedKey(spaceId, POST_PREFIX + postId), value));
    }
    return { ops: ops, text: 'Posted', postId: postId };
  }

  // A story: one photo or video for 24 hours, to every friend
  function postStory(records, input, now) {
    const missingName = needsName(records);
    if (missingName) {
      return missingName;
    }
    const media = cleanMedia(input && input.media).slice(0, 1);
    if (media.length === 0) {
      return { refused: 'no-media', text: 'Pick a Photo First' };
    }
    const spaces = friendSpaces(records);
    if (spaces.length === 0) {
      return { refused: 'no-friends', text: 'Add a Friend First' };
    }
    const storyId = makeId(now);
    const name = myName(records);
    const expiresAt = new Date(Date.parse(now) + STORY_MS).toISOString();
    const caption = cleanText(input && input.caption, 200);
    const tellFriends = setting(records, 'notify.friends') === 'on';
    const ops = [];
    for (const spaceId of spaces) {
      const value = { $type: SIDEKICK_ID + '.story', by: meIn(records, spaceId), author: name, media: media, createdAt: now, expiresAt: expiresAt };
      if (caption) {
        value.caption = caption;
      }
      if (tellFriends) {
        value.notify = notifyText(name + ' added a story');
      }
      ops.push(setOp(sharedKey(spaceId, STORY_PREFIX + storyId), value));
    }
    return { ops: ops, text: 'Story Added' };
  }

  // The space a comment of mine goes to, and who hears about it. On a friend's post: our space,
  // and they hear. On my post: every space with the post; only the person I reply to hears.
  function commentOps(records, found, text, replyTo, now) {
    const commentId = makeId(now);
    const name = myName(records);
    const ops = [];
    const replyTarget = replyTo ? findComment(records, { commentId: replyTo }) : null;
    let notifySpace = found.post.mine ? null : found.post.spaceId;
    if (found.post.mine && replyTarget && replyTarget.comment && !replyTarget.comment.mine) {
      notifySpace = replyTarget.comment.copy ? replyTarget.comment.value.copyOf.space : replyTarget.comment.spaceId;
    }
    for (const spaceId of found.post.spaceIds) {
      const value = { $type: SIDEKICK_ID + '.comment', by: meIn(records, spaceId), author: name, post: found.post.id, text: text, createdAt: now };
      if (replyTo) {
        value.replyTo = replyTo;
      }
      if (spaceId === notifySpace) {
        value.notify = notifyText(name + (replyTo ? ' replied: ' : ' commented: ') + text);
      }
      ops.push(setOp(sharedKey(spaceId, COMMENT_PREFIX + commentId), value));
    }
    return ops;
  }

  function comment(records, input, now) {
    const missingName = needsName(records);
    if (missingName) {
      return missingName;
    }
    const text = cleanText(input && input.text, COMMENT_MAX);
    if (!text) {
      return { refused: 'empty', text: 'Type a Comment' };
    }
    const found = findPost(records, input, POST_PREFIX);
    if (!found.post) {
      return found;
    }
    return { ops: commentOps(records, found, text, null, now), text: 'Commented' };
  }

  function reply(records, input, now) {
    const missingName = needsName(records);
    if (missingName) {
      return missingName;
    }
    const text = cleanText(input && input.text, COMMENT_MAX);
    if (!text) {
      return { refused: 'empty', text: 'Type a Reply' };
    }
    const found = findComment(records, input);
    if (!found.comment) {
      return found;
    }
    // A reply to a reply joins the same thread
    const threadId = found.comment.value.replyTo || found.comment.id;
    return { ops: commentOps(records, { post: found.post }, text, threadId, now), text: 'Replied' };
  }

  function hiddenOps(key, value, now, kind, id) {
    const hidden = { $type: SIDEKICK_ID + '.hidden', hiddenAt: now, key: key, value: copyJson(value) };
    return setOp(HIDDEN_PREFIX + kind + '-' + id, hidden);
  }

  // Only my own posts; delete means hide: hidden: first, then every space's copy leaves
  function deletePost(records, input, now) {
    const found = findPost(records, input, POST_PREFIX);
    if (!found.post) {
      return found;
    }
    if (!found.post.mine) {
      return { refused: 'not-mine', text: 'Only ' + found.post.author + ' Can Delete It' };
    }
    const ops = [hiddenOps(found.post.keys[0], found.post.value, now, 'post', found.post.id)];
    for (const key of found.post.keys) {
      ops.push(deleteOp(key));
    }
    return { ops: ops, text: 'Deleted Post' };
  }

  // My comment, or any comment on my post
  function deleteComment(records, input, now) {
    const found = findComment(records, input);
    if (!found.comment) {
      return found;
    }
    if (!found.comment.mine && !found.post.mine) {
      return { refused: 'not-mine', text: 'Only ' + found.comment.author + ' Can Delete It' };
    }
    const ops = [hiddenOps(found.comment.keys[0], found.comment.value, now, 'comment', found.comment.id)];
    for (const key of found.comment.keys) {
      ops.push(deleteOp(key));
    }
    return { ops: ops, text: 'Deleted Comment' };
  }

  function editCaption(records, input, now) {
    const found = findPost(records, input, POST_PREFIX);
    if (!found.post) {
      return found;
    }
    if (!found.post.mine) {
      return { refused: 'not-mine', text: 'Only ' + found.post.author + ' Can Edit It' };
    }
    const caption = cleanText(input && input.caption, CAPTION_MAX);
    const ops = [];
    for (const key of found.post.keys) {
      const value = copyJson(recordValue(records, key));
      value.caption = caption;
      value.editedAt = now;
      delete value.notify;
      ops.push(setOp(key, value));
    }
    return { ops: ops, text: 'Caption Saved' };
  }

  function setName(records, input, now) {
    const name = capitalise(cleanText(input && input.name, NAME_MAX));
    if (!name) {
      return { refused: 'empty', text: 'Type a Name' };
    }
    const ops = [setOp(PROFILE_KEY, { $type: SIDEKICK_ID + '.profile', name: name, updatedAt: now })];
    // My name in every friend space, so friends see it
    for (const spaceId of friendSpaces(records)) {
      const me = meIn(records, spaceId);
      const person = personIn(records, spaceId, me);
      if (person && person.name !== name) {
        const value = copyJson(person);
        value.name = name;
        ops.push(setOp(sharedKey(spaceId, PERSON_PREFIX + me), value));
      }
    }
    return { ops: ops, text: 'Name Saved' };
  }

  function pendingOp(kind, spaceId, personId, now) {
    const value = { $type: SIDEKICK_ID + '.pending', kind: kind, spaceId: spaceId, at: now };
    if (personId) {
      value.personId = personId;
    }
    return setOp(PENDING_PREFIX + kind + '-' + spaceId, value);
  }

  // A new space of two (me and the friend), my posts copied in so they see my grid, and an invite
  // that goes out through Messages when the page is next on screen
  function addFriend(records, input, now) {
    if (isGuest(records)) {
      return { refused: 'guest', text: 'Get Midas to Add Friends' };
    }
    const missingName = needsName(records);
    if (missingName) {
      return missingName;
    }
    const friendName = capitalise(cleanText(input && input.name, NAME_MAX));
    if (!friendName) {
      return { refused: 'empty', text: 'Type a Name' };
    }
    for (const friend of friendsOf(records)) {
      if (sameName(friend.name, friendName)) {
        return { refused: 'exists', text: friendName + ' Is Already a Friend' };
      }
    }
    const spaceId = makeSpaceId(now);
    const me = 'p' + makeId(now);
    const friendId = 'p' + makeId(now) + 'f';
    const ops = [
      setOp(sharedKey(spaceId, SPACE_INFO), { name: SPACE_NAME, owner: me }),
      setOp(sharedKey(spaceId, PERSON_PREFIX + me), { name: myName(records), by: me }),
      setOp(sharedKey(spaceId, PERSON_PREFIX + friendId), { name: friendName, by: me })
    ];
    if (setting(records, 'friends.seeOld') === 'all') {
      for (const mine of postsOf(records, POST_PREFIX)) {
        if (mine.mine) {
          const value = copyJson(mine.value);
          value.by = me;
          delete value.notify;
          ops.push(setOp(sharedKey(spaceId, POST_PREFIX + mine.id), value));
        }
      }
    }
    ops.push(pendingOp('invite', spaceId, friendId, now));
    return { ops: ops, text: 'Inviting ' + friendName };
  }

  function inviteAgain(records, input, now) {
    const found = findFriend(records, input);
    if (!found.friend) {
      return found;
    }
    if (found.friend.joined) {
      return { refused: 'joined', text: found.friend.name + ' Already Joined' };
    }
    return { ops: [pendingOp('invite', found.friend.spaceId, found.friend.personId, now)], text: 'Inviting ' + found.friend.name };
  }

  // The owner removes the friend; a friend who joined my space by invite leaves it
  function removeFriend(records, input, now) {
    const found = findFriend(records, input);
    if (!found.friend) {
      return found;
    }
    const spaceId = found.friend.spaceId;
    const membership = recordValue(records, MEMBERSHIP_PREFIX + spaceId);
    const info = recordValue(records, sharedKey(spaceId, SPACE_INFO));
    const owner = (membership && membership.role === 'owner') || (!membership && info && info.owner === meIn(records, spaceId));
    const ops = owner ? [pendingOp('remove', spaceId, found.friend.personId, now)] : [pendingOp('leave', spaceId, null, now)];
    return { ops: ops, text: 'Removed ' + found.friend.name };
  }

  // Every plan by verb: each is a voice tool (manifest.json agent.tools "<id>.<verb>") and a page action
  const PLANS = {
    post: post,
    post_story: postStory,
    comment: comment,
    reply: reply,
    delete_post: deletePost,
    delete_comment: deleteComment,
    edit_caption: editCaption,
    set_name: setName,
    add_friend: addFriend,
    invite_again: inviteAgain,
    remove_friend: removeFriend
  };

  /* ---------- Upkeep the page runs on open (not a person's action, so not a tool) ---------- */

  // Comments on my posts are copied into every other space that holds the post, so every friend
  // who sees the post sees them; a copy whose original was deleted leaves too.
  function commentCopyOps(records) {
    const ops = [];
    for (const mine of postsOf(records, POST_PREFIX)) {
      if (!mine.mine || mine.spaceIds.length < 2) {
        continue;
      }
      const all = sharedWithPrefix(records, COMMENT_PREFIX);
      const originals = {};
      const copies = [];
      for (const entry of all) {
        if (postIdOf(entry.value) !== mine.id) {
          continue;
        }
        if (isCopy(entry.value)) {
          copies.push(entry);
        } else if (!isMine(records, entry)) {
          originals[entry.id] = entry;
        }
      }
      for (const id of Object.keys(originals)) {
        const original = originals[id];
        // Only spaces that hold my post: the server lets the post's author write a copy there
        for (const spaceId of mine.spaceIds) {
          const key = sharedKey(spaceId, COMMENT_PREFIX + id);
          if (spaceId === original.spaceId || recordValue(records, key)) {
            continue;
          }
          const value = { $type: SIDEKICK_ID + '.comment', by: meIn(records, spaceId), author: authorName(records, original), post: mine.id, text: original.value.text, createdAt: original.value.createdAt, copyOf: { space: original.spaceId, key: COMMENT_PREFIX + id } };
          if (original.value.replyTo) {
            value.replyTo = original.value.replyTo;
          }
          ops.push(setOp(key, value));
        }
      }
      for (const copy of copies) {
        const originalGone = !originals[copy.id] && mine.spaceIds.indexOf(copy.value.copyOf.space) !== -1;
        if (originalGone && copy.value.by === meIn(records, copy.spaceId)) {
          ops.push(deleteOp(copy.key));
        }
      }
    }
    return ops;
  }

  // What has been seen: the feed up to a time, and story ids
  function seenOf(records) {
    const seen = recordValue(records, SEEN_KEY);
    return { feedAt: seen && seen.feedAt ? seen.feedAt : '', stories: seen && Array.isArray(seen.stories) ? seen.stories : [] };
  }

  function seenFeedOps(records, now) {
    const seen = seenOf(records);
    return [setOp(SEEN_KEY, { $type: SIDEKICK_ID + '.seen', feedAt: now, stories: seen.stories })];
  }

  function seenStoryOps(records, storyId) {
    const seen = seenOf(records);
    if (seen.stories.indexOf(storyId) !== -1) {
      return [];
    }
    const stories = seen.stories.concat([storyId]).slice(-SEEN_STORIES_MAX);
    const value = { $type: SIDEKICK_ID + '.seen', stories: stories };
    if (seen.feedAt) {
      value.feedAt = seen.feedAt;
    }
    return [setOp(SEEN_KEY, value)];
  }

  // The asks tools and taps left for the shell: [{ key, request }] (the page writes each request:)
  function pendingRequests(records) {
    const asks = [];
    for (const record of withPrefix(records, PENDING_PREFIX)) {
      const value = record.value || {};
      const kinds = { invite: 'space.invite', leave: 'space.leave', remove: 'space.remove' };
      if (!kinds[value.kind]) {
        continue;
      }
      const request = { kind: kinds[value.kind], spaceId: value.spaceId };
      if (value.personId) {
        request.personId = value.personId;
      }
      asks.push({ key: record.key, request: request });
    }
    return asks;
  }

  /* ---------- What the page shows ---------- */

  function storyGroups(records, now, seen) {
    const groups = {};
    const order = [];
    for (const story of postsOf(records, STORY_PREFIX)) {
      if (!(String(story.value.expiresAt) > now)) {
        continue;
      }
      const who = story.mine ? 'me' : story.spaceId;
      if (!groups[who]) {
        groups[who] = { who: who, name: story.author, mine: story.mine, items: [], seen: true };
        order.push(who);
      }
      groups[who].items.push({ id: story.id, media: story.value.media, caption: story.value.caption || '', createdAt: story.value.createdAt });
      if (!story.mine && seen.stories.indexOf(story.id) === -1) {
        groups[who].seen = false;
      }
    }
    const list = [];
    for (const who of order) {
      groups[who].items.sort(byOldestItem);
      list.push(groups[who]);
    }
    list.sort(byUnseenFirst);
    return list;
  }

  function byOldestItem(first, second) {
    return String(first.createdAt).localeCompare(String(second.createdAt));
  }

  // Mine first, then friends with something new, then the rest
  function byUnseenFirst(first, second) {
    if (first.mine !== second.mine) {
      return first.mine ? -1 : 1;
    }
    if (first.seen !== second.seen) {
      return first.seen ? 1 : -1;
    }
    return 0;
  }

  function commentView(records, comment) {
    return { id: comment.id, author: comment.author, text: String(comment.value.text || ''), createdAt: comment.value.createdAt, reply: Boolean(comment.value.replyTo), mine: comment.mine };
  }

  function postView(records, entry, seen, preview) {
    const comments = threaded(commentsOf(records, entry.id));
    const shown = [];
    const start = preview === 'all' ? 0 : Math.max(0, comments.length - (preview === 'none' ? 0 : 2));
    for (let index = start; index < comments.length; index += 1) {
      shown.push(commentView(records, comments[index]));
    }
    return {
      id: entry.id,
      author: entry.author,
      who: entry.mine ? 'me' : entry.spaceId,
      mine: entry.mine,
      media: entry.value.media,
      caption: String(entry.value.caption || ''),
      createdAt: entry.value.createdAt,
      isNew: !entry.mine && String(entry.value.createdAt) > seen.feedAt,
      commentCount: comments.length,
      comments: shown
    };
  }

  // { posts, stories, friends, me, guest, needsName, empty, rows }. who: 'me' or a friend's space id.
  function view(records, now) {
    const seen = seenOf(records);
    const preview = setting(records, 'comments.preview');
    const posts = [];
    for (const entry of postsOf(records, POST_PREFIX)) {
      posts.push(postView(records, entry, seen, preview));
    }
    return {
      posts: posts,
      stories: storyGroups(records, now, seen),
      friends: friendsOf(records),
      me: myName(records),
      guest: isGuest(records),
      needsName: !myName(records),
      empty: EMPTY_TEXT,
      rows: []
    };
  }

  // One person's grid (who: 'me' or a friend's space id), every comment of one post
  function profile(records, who) {
    const seen = seenOf(records);
    const grid = [];
    for (const entry of postsOf(records, POST_PREFIX)) {
      const isTheirs = who === 'me' ? entry.mine : !entry.mine && entry.spaceId === who;
      if (isTheirs) {
        grid.push(postView(records, entry, seen, 'none'));
      }
    }
    const friend = who === 'me' ? null : friendIn(records, who);
    return { who: who, name: who === 'me' ? myName(records) : friend ? friend.name : '', posts: grid, friendCount: who === 'me' ? friendsOf(records).length : null };
  }

  function postDetail(records, postId) {
    const found = findPost(records, { postId: postId }, POST_PREFIX);
    if (!found.post) {
      return null;
    }
    return postView(records, found.post, seenOf(records), 'all');
  }

  /* ---------- The widget (docs/WIDGETS.md): small at least ---------- */

  // The latest friends' posts, newest first
  function glance(records, now) {
    const items = [];
    let fresh = 0;
    const seen = seenOf(records);
    for (const entry of postsOf(records, POST_PREFIX)) {
      if (entry.mine) {
        continue;
      }
      if (String(entry.value.createdAt) > seen.feedAt) {
        fresh += 1;
      }
      if (items.length < 5) {
        const note = entry.value.caption ? String(entry.value.caption) : mediaWords(entry.value.media || []);
        items.push({ title: entry.author.slice(0, 80), note: note.slice(0, 80) });
      }
    }
    return { $type: SIDEKICK_ID + '.glance', items: items, fresh: fresh };
  }

  function widgetRecord() {
    const ink = { light: '#111111', dark: '#F5F5F5' };
    const soft = { light: '#6B6B6B', dark: '#A3A3A3' };
    const tomato = { light: '#D63A20', dark: '#FF7A62' };
    const header = { hstack: [{ symbol: 'photo.stack', color: tomato, size: 13 }, { text: 'Photo Reel', style: 'caption', color: soft }, { spacer: true }, { text: '$glance.fresh new', style: 'caption', color: tomato, if: '$glance.fresh' }], spacing: 4 };
    const row = { vstack: [{ text: '$item.title', style: 'headline', color: ink, lines: 1 }, { text: '$item.note', style: 'caption', color: soft, lines: 1 }], align: 'leading', spacing: 0 };
    return {
      version: WIDGET_VERSION,
      name: 'Photo Reel',
      tint: '#D63A20',
      background: { light: '#FFFFFF', dark: '#000000' },
      sources: { glance: { record: GLANCE_KEY } },
      small: { vstack: [header, { list: '$glance.items', limit: 2, row: row, empty: 'No New Posts' }, { spacer: true }], align: 'leading', spacing: 6 },
      medium: { vstack: [header, { list: '$glance.items', limit: 3, row: row, empty: 'No New Posts', more: '+$more more' }, { spacer: true }], align: 'leading', spacing: 6 }
    };
  }

  /* ---------- For jess: a short summary of the records ---------- */

  function context(records, now) {
    const shown = view(records, now);
    const posts = [];
    for (const item of shown.posts.slice(0, 20)) {
      posts.push(item.author + ': ' + (item.caption || mediaWords(item.media)) + ' (' + item.commentCount + ' comments)');
    }
    const friends = [];
    for (const friend of shown.friends) {
      friends.push(friend.joined ? friend.name : friend.name + ' (invited)');
    }
    return { me: shown.me, friends: friends, posts: posts, count: shown.posts.length };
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
    return Boolean(first) && Boolean(second) && JSON.stringify(first.items) === JSON.stringify(second.items) && first.fresh === second.fresh;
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
        const restored = copyJson(before);
        // Putting a record back does not ping friends again
        delete restored.notify;
        undo.push({ op: 'set', key: change.key, value: restored });
      }
    }
    return undo;
  }

  /* ---------- Samples: the core test runs every call on these records ---------- */
  // Me (Bhuvan) and two friends: Aman (my space sp_aaaaaaaaaaaa, I own it) and Priya (her space
  // sp_pppppppppppp, she invited me). My post p1 sits in both; Aman and Priya each posted once.
  const A = 'sp_aaaaaaaaaaaa';
  const P = 'sp_pppppppppppp';
  function sampleKey(spaceId, inner) {
    return '~' + spaceId + '/' + inner;
  }
  const SAMPLE_PHOTO = [{ file: 'file:f1', kind: 'photo', w: 1536, h: 2048 }];
  const SAMPLES = {
    now: '2026-12-19T18:00:00.000Z',
    records: [
      { key: 'profile:self', value: { $type: SIDEKICK_ID + '.profile', name: 'Bhuvan', updatedAt: '2026-12-18T10:00:00.000Z' } },
      { key: 'space:' + A, value: { me: 'pme', role: 'owner', name: 'Photo Reel' } },
      { key: 'space:' + P, value: { me: 'pbh', role: 'member', name: 'Photo Reel' } },
      { key: sampleKey(A, 'space:info'), value: { name: 'Photo Reel', owner: 'pme' } },
      { key: sampleKey(A, 'person:pme'), value: { name: 'Bhuvan', by: 'pme' } },
      { key: sampleKey(A, 'person:pam'), value: { name: 'Aman', by: 'pme', joinedAt: '2026-12-18T11:00:00.000Z', via: 'midas' } },
      { key: sampleKey(P, 'space:info'), value: { name: 'Photo Reel', owner: 'ppr' } },
      { key: sampleKey(P, 'person:ppr'), value: { name: 'Priya', by: 'ppr' } },
      { key: sampleKey(P, 'person:pbh'), value: { name: 'Bhuvan', by: 'ppr', joinedAt: '2026-12-18T12:00:00.000Z', via: 'midas' } },
      { key: sampleKey(A, 'post:p1'), value: { $type: SIDEKICK_ID + '.post', by: 'pme', author: 'Bhuvan', media: SAMPLE_PHOTO, caption: 'Tahoe', createdAt: '2026-12-18T15:00:00.000Z' } },
      { key: sampleKey(P, 'post:p1'), value: { $type: SIDEKICK_ID + '.post', by: 'pbh', author: 'Bhuvan', media: SAMPLE_PHOTO, caption: 'Tahoe', createdAt: '2026-12-18T15:00:00.000Z' } },
      { key: sampleKey(A, 'post:a1'), value: { $type: SIDEKICK_ID + '.post', by: 'pam', author: 'Aman', media: [{ file: 'file:f2', kind: 'video' }], caption: 'Lake', createdAt: '2026-12-19T09:00:00.000Z' } },
      { key: sampleKey(P, 'post:r1'), value: { $type: SIDEKICK_ID + '.post', by: 'ppr', author: 'Priya', media: [{ file: 'file:f3', kind: 'photo' }, { file: 'file:f4', kind: 'photo' }], caption: '', createdAt: '2026-12-17T09:00:00.000Z' } },
      { key: sampleKey(A, 'comment:c1'), value: { $type: SIDEKICK_ID + '.comment', by: 'pam', author: 'Aman', post: 'p1', text: 'Unreal', createdAt: '2026-12-18T16:00:00.000Z' } },
      { key: sampleKey(P, 'comment:c2'), value: { $type: SIDEKICK_ID + '.comment', by: 'ppr', author: 'Priya', post: 'p1', text: 'Next time', createdAt: '2026-12-18T17:00:00.000Z' } },
      { key: sampleKey(P, 'comment:c3'), value: { $type: SIDEKICK_ID + '.comment', by: 'ppr', author: 'Priya', post: 'p1', text: 'Which trail', createdAt: '2026-12-18T18:00:00.000Z' } },
      { key: sampleKey(A, 'story:s1'), value: { $type: SIDEKICK_ID + '.story', by: 'pam', author: 'Aman', media: [{ file: 'file:f5', kind: 'photo' }], createdAt: '2026-12-19T08:00:00.000Z', expiresAt: '2026-12-20T08:00:00.000Z' } },
      { key: 'seen:self', value: { $type: SIDEKICK_ID + '.seen', feedAt: '2026-12-18T00:00:00.000Z', stories: [] } }
    ],
    calls: [
      { tool: 'post', input: { caption: 'Sunset', media: [{ file: 'file:n1', kind: 'photo', w: 2048, h: 1536 }, { file: 'file:n2', kind: 'video' }] } },
      { tool: 'post_story', input: { caption: null, media: [{ file: 'file:n3', kind: 'photo' }] } },
      { tool: 'comment', input: { person: 'Aman', text: 'So good' } },
      { tool: 'reply', input: { person: 'Priya', text: 'The rim trail' } },
      { tool: 'delete_post', input: { person: null } },
      { tool: 'delete_comment', input: { person: 'Aman' } },
      { tool: 'edit_caption', input: { person: null, caption: 'Tahoe, day 2' } },
      { tool: 'set_name', input: { name: 'Bhuvan R' } },
      { tool: 'add_friend', input: { name: 'Sam' } },
      { tool: 'invite_again', input: { name: 'Aman' } },
      { tool: 'remove_friend', input: { name: 'Priya' } }
    ]
  };

  return {
    SIDEKICK_ID: SIDEKICK_ID,
    POST_PREFIX: POST_PREFIX,
    STORY_PREFIX: STORY_PREFIX,
    COMMENT_PREFIX: COMMENT_PREFIX,
    PENDING_PREFIX: PENDING_PREFIX,
    HIDDEN_PREFIX: HIDDEN_PREFIX,
    PROFILE_KEY: PROFILE_KEY,
    SEEN_KEY: SEEN_KEY,
    GLANCE_KEY: GLANCE_KEY,
    WIDGET_KEY: WIDGET_KEY,
    SETTINGS_KEY: SETTINGS_KEY,
    WIDGET_VERSION: WIDGET_VERSION,
    MAX_MEDIA: MAX_MEDIA,
    HOW: HOW,
    PLANS: PLANS,
    SAMPLES: SAMPLES,
    setting: setting,
    view: view,
    profile: profile,
    postDetail: postDetail,
    friendsOf: friendsOf,
    friendSpaces: friendSpaces,
    myName: myName,
    isGuest: isGuest,
    commentCopyOps: commentCopyOps,
    seenFeedOps: seenFeedOps,
    seenStoryOps: seenStoryOps,
    pendingRequests: pendingRequests,
    glance: glance,
    widgetRecord: widgetRecord,
    context: context,
    recordsAfter: recordsAfter,
    withGlance: withGlance,
    undoOps: undoOps,
    recordValueOf: recordValue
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
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "photo-reel", catalogue: SETTINGS_CATALOGUE });

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
