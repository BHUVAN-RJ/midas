// Journal tools: every action a person can take in this Sidekick, as functions jess (and later any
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
var SETTINGS_CATALOGUE = {"entries":[{"key":"page.colour","label":"Background colour","type":"colour","part":"page","selector":":root","css":"--bg","default":"#FFFFFF","darkDefault":"#000000","role":"background"},{"key":"allText.colour","label":"All text colour","type":"colour","part":"all-text","selector":"body","css":["--ink","--ink2"],"default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text"},{"key":"page.size","label":"Size of everything on the page","type":"size","part":"page","selector":"#main","default":"m"},{"key":"font.family","label":"Font","type":"font","part":"font","selector":"body","default":"system"},{"key":"text.weight","label":"Text weight (bold)","type":"weight","part":"text-weight","selector":"body, body *","default":"auto"},{"key":"accent.colour","label":"Main colour","type":"colour","part":"accent","selector":":root","css":"--accent","default":"#9CAF88","darkDefault":"#B5C6A4","role":"background"},{"key":"accentText.colour","label":"Main button text colour","type":"colour","part":"accent","selector":":root","css":"--accent-ink","default":"#111111","darkDefault":"#111111","role":"text","on":["accent.colour","go.colour"],"contrast":"text"},{"key":"title.colour","label":"Big title colour","type":"colour","part":"title","selector":".title","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"title.size","label":"Big title size","type":"size","part":"title","selector":".title","default":"m"},{"key":"title.weight","label":"Big title weight (bold)","type":"weight","part":"title","selector":".title","default":"auto"},{"key":"title.show","label":"Big title","type":"show","part":"title","selector":".title","default":true},{"key":"fields.colour","label":"Search box, chips and buttons background","type":"colour","part":"fields","selector":":root","css":"--bg2","default":"#F3F2EF","darkDefault":"#1C1C1E","role":"background","on":[]},{"key":"undoBar.colour","label":"Undo bar colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"background","on":[]},{"key":"undoBar.textColour","label":"Undo bar text colour","type":"colour","part":"undo-bar","selector":":root","css":"--toast-ink","default":"#FFFFFF","darkDefault":"#000000","role":"text","on":["undoBar.colour"],"contrast":"text"},{"key":"dateLine.colour","label":"Date under the title colour","type":"colour","part":"date-line","selector":".date-line","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text"},{"key":"dateLine.size","label":"Date under the title size","type":"size","part":"date-line","selector":".date-line","default":"m"},{"key":"dateLine.show","label":"Date under the title","type":"show","part":"date-line","selector":".date-line","default":true},{"key":"calendarButton.colour","label":"Calendar button colour","type":"colour","part":"chip","selector":".chip","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text","on":["fields.colour"],"contrast":"text"},{"key":"calendarButton.size","label":"Calendar button size","type":"size","part":"chip","selector":".chip","default":"m"},{"key":"stepCount.colour","label":"Question number colour","type":"colour","part":"step-count","selector":".step-count","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text"},{"key":"stepCount.size","label":"Question number size","type":"size","part":"step-count","selector":".step-count","default":"m"},{"key":"stepCount.show","label":"Question number","type":"show","part":"step-count","selector":".step-count","default":true},{"key":"bigQuestion.colour","label":"Big question colour","type":"colour","part":"big-q","selector":".big-q","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"bigQuestion.size","label":"Big question size","type":"size","part":"big-q","selector":".big-q","default":"m"},{"key":"bigAnswer.colour","label":"Big answer box text colour","type":"colour","part":"big-answer","selector":".big-answer","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour","on":["card.colour"],"contrast":"text"},{"key":"bigAnswer.size","label":"Big answer box size","type":"size","part":"big-answer","selector":".big-answer","default":"m"},{"key":"backButton.colour","label":"Back button text colour","type":"colour","part":"back-btn","selector":".back-btn","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour","on":["fields.colour"],"contrast":"text"},{"key":"backButton.size","label":"Back button size","type":"size","part":"back-btn","selector":".back-btn","default":"m"},{"key":"card.colour","label":"Question cards colour","type":"colour","part":"card","selector":":root","css":"--card","default":"#F7F6F3","darkDefault":"#161617","role":"background","on":[]},{"key":"card.size","label":"Question cards size","type":"size","part":"card","selector":".card","default":"m"},{"key":"question.colour","label":"Questions colour","type":"colour","part":"question","selector":".question","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour","on":["card.colour"],"contrast":"text"},{"key":"question.size","label":"Questions size","type":"size","part":"question","selector":".question","default":"m"},{"key":"answer.colour","label":"Answers colour","type":"colour","part":"answer","selector":".answer","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour","on":["card.colour"],"contrast":"text"},{"key":"answer.size","label":"Answers size","type":"size","part":"answer","selector":".answer","default":"m"},{"key":"saved.colour","label":"Saved label colour","type":"colour","part":"status","selector":".status","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text"},{"key":"saved.size","label":"Saved label size","type":"size","part":"status","selector":".status","default":"m"},{"key":"saved.show","label":"Saved label","type":"show","part":"status","selector":".status","default":true},{"key":"sectionTitle.colour","label":"Section titles colour","type":"colour","part":"section-title","selector":".section-title","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"sectionTitle.size","label":"Section titles size","type":"size","part":"section-title","selector":".section-title","default":"m"},{"key":"lookCard.colour","label":"Look Back card edge colour","type":"colour","part":"look-card","selector":".look-card","css":"border-color","default":"#9CAF88","darkDefault":"#B5C6A4","role":"background","on":[]},{"key":"lookCard.size","label":"Look Back card size","type":"size","part":"look-card","selector":".look-card","default":"m"},{"key":"lookCard.show","label":"Look Back card","type":"show","part":"look-card","selector":".look-card","default":true},{"key":"lookTitle.colour","label":"Look Back card title colour","type":"colour","part":"look-title","selector":".look-title","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"lookTitle.size","label":"Look Back card title size","type":"size","part":"look-title","selector":".look-title","default":"m"},{"key":"go.colour","label":"Start and Add buttons colour","type":"colour","part":"go","selector":".go","css":"background-color","default":"#9CAF88","darkDefault":"#B5C6A4","role":"background","on":[]},{"key":"go.size","label":"Start and Add buttons size","type":"size","part":"go","selector":".go","default":"m"},{"key":"onThisDay.colour","label":"On This Day cards colour","type":"colour","part":"otd","selector":":root","css":"--soft","default":"#F2F5EF","darkDefault":"#1A2116","role":"background","on":[]},{"key":"onThisDay.size","label":"On This Day cards size","type":"size","part":"otd","selector":".otd","default":"m"},{"key":"onThisDay.show","label":"On This Day","type":"show","part":"otd","selector":".otd, .otd-title","default":true},{"key":"onThisDayDate.colour","label":"On This Day date colour","type":"colour","part":"otd-when","selector":".otd-when","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text","on":["onThisDay.colour"],"contrast":"text"},{"key":"onThisDayDate.size","label":"On This Day date size","type":"size","part":"otd-when","selector":".otd-when","default":"m"},{"key":"onThisDayQuestion.colour","label":"On This Day questions colour","type":"colour","part":"otd-q","selector":".otd-q","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour","on":["onThisDay.colour"],"contrast":"text"},{"key":"onThisDayQuestion.size","label":"On This Day questions size","type":"size","part":"otd-q","selector":".otd-q","default":"m"},{"key":"search.colour","label":"Search box text colour","type":"colour","part":"search","selector":".search","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour","on":["fields.colour"],"contrast":"text"},{"key":"search.size","label":"Search box size","type":"size","part":"search","selector":".search","default":"m"},{"key":"search.show","label":"Search box","type":"show","part":"search","selector":".search","default":true},{"key":"monthName.colour","label":"Month name colour","type":"colour","part":"month-name","selector":".month-name","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"monthName.size","label":"Month name size","type":"size","part":"month-name","selector":".month-name","default":"m"},{"key":"monthButtons.colour","label":"Month arrows colour","type":"colour","part":"month-btn","selector":".month-btn","css":"color","default":"#56703F","darkDefault":"#B5C6A4","role":"text"},{"key":"monthButtons.size","label":"Month arrows size","type":"size","part":"month-btn","selector":".month-btn","default":"m"},{"key":"weekdays.colour","label":"Weekday letters colour","type":"colour","part":"weekday","selector":".weekday","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text"},{"key":"weekdays.size","label":"Weekday letters size","type":"size","part":"weekday","selector":".weekday","default":"m"},{"key":"days.colour","label":"Calendar days colour","type":"colour","part":"cell","selector":".cell","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"days.size","label":"Calendar days size","type":"size","part":"cell","selector":".cell","default":"m"},{"key":"dots.colour","label":"Dots under written days colour","type":"colour","part":"dot","selector":".dot","css":"background-color","default":"#56703F","darkDefault":"#B5C6A4","role":"background","on":[]},{"key":"dots.size","label":"Dots under written days size","type":"size","part":"dot","selector":".dot","default":"m"},{"key":"dots.show","label":"Dots under written days","type":"show","part":"dot","selector":".dot","default":true},{"key":"results.colour","label":"Search results colour","type":"colour","part":"hit","selector":".hit","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"results.size","label":"Search results size","type":"size","part":"hit","selector":".hit","default":"m"},{"key":"resultDays.colour","label":"Search result days colour","type":"colour","part":"hit-day","selector":".hit-day","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"resultDays.size","label":"Search result days size","type":"size","part":"hit-day","selector":".hit-day","default":"m"},{"key":"weekQuestions.colour","label":"This Week questions colour","type":"colour","part":"week-q","selector":".week-q","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"weekQuestions.size","label":"This Week questions size","type":"size","part":"week-q","selector":".week-q","default":"m"},{"key":"weekNotes.colour","label":"This Week answers colour","type":"colour","part":"week-note","selector":".week-note","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"weekNotes.size","label":"This Week answers size","type":"size","part":"week-note","selector":".week-note","default":"m"},{"key":"weekDays.colour","label":"This Week days colour","type":"colour","part":"week-day","selector":".week-day","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text"},{"key":"weekDays.size","label":"This Week days size","type":"size","part":"week-day","selector":".week-day","default":"m"},{"key":"onThisDayButton.colour","label":"Hide From On This Day button colour","type":"colour","part":"day-btn","selector":".day-btn","css":"color","default":"#56703F","darkDefault":"#B5C6A4","role":"text"},{"key":"onThisDayButton.size","label":"Day buttons size","type":"size","part":"day-btn","selector":".day-btn","default":"m"},{"key":"onThisDayButton.show","label":"Hide From On This Day button","type":"show","part":"day-btn","selector":".otd-btn","default":true,"tools":["journal.hide_on_this_day"]},{"key":"deleteDay.colour","label":"Delete Day button colour","type":"colour","part":"delete-day","selector":".delete-day","css":"color","default":"#C0392B","darkDefault":"#FF6B5E","role":"text"},{"key":"deleteDay.size","label":"Delete Day button size","type":"size","part":"delete-day","selector":".delete-day","default":"m"},{"key":"deleteDay.show","label":"Delete Day button","type":"show","part":"delete-day","selector":".delete-day","default":true,"tools":["journal.remove"]},{"key":"setButtons.colour","label":"Evening and Look Back buttons colour","type":"colour","part":"seg-btn","selector":".seg-btn","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text","on":["fields.colour"],"contrast":"text"},{"key":"setButtons.size","label":"Evening and Look Back buttons size","type":"size","part":"seg-btn","selector":".seg-btn","default":"m"},{"key":"questionRows.colour","label":"Question rows colour","type":"colour","part":"q-row","selector":".q-row","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"questionRows.size","label":"Question rows size","type":"size","part":"q-row","selector":".q-row","default":"m"},{"key":"questionText.colour","label":"Question words colour","type":"colour","part":"q-text","selector":".q-text","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour"},{"key":"questionText.size","label":"Question words size","type":"size","part":"q-text","selector":".q-text","default":"m"},{"key":"moveButtons.colour","label":"Move buttons colour","type":"colour","part":"q-btn","selector":".q-btn","css":"color","default":"#56703F","darkDefault":"#B5C6A4","role":"text"},{"key":"moveButtons.size","label":"Move buttons size","type":"size","part":"q-btn","selector":".q-btn","default":"m"},{"key":"moveButtons.show","label":"Move buttons","type":"show","part":"q-btn","selector":".move-q","default":true,"tools":["journal.move_question"]},{"key":"removeQuestion.colour","label":"Remove buttons colour","type":"colour","part":"remove-q","selector":".remove-q","css":"color","default":"#6E6E73","darkDefault":"#98989F","role":"text"},{"key":"removeQuestion.size","label":"Remove buttons size","type":"size","part":"remove-q","selector":".remove-q","default":"m"},{"key":"removeQuestion.show","label":"Remove buttons","type":"show","part":"remove-q","selector":".remove-q","default":true,"tools":["journal.remove_question"]},{"key":"addQuestion.colour","label":"Add Question box text colour","type":"colour","part":"add-question","selector":".add-question","css":"color","default":"#1C1C1E","darkDefault":"#F5F5F7","role":"text","follows":"allText.colour","on":["fields.colour"],"contrast":"text"},{"key":"addQuestion.size","label":"Add Question box size","type":"size","part":"add-question","selector":".add-question","default":"m"},{"key":"addQuestion.show","label":"Add Question box","type":"show","part":"add-question","selector":".add-question","default":true,"tools":["journal.add_question"]},{"key":"day.start","label":"When a day starts (before it, it is still the day before)","type":"choice","part":"day","values":["midnight","2am","4am","6am"],"default":"4am"},{"key":"lookBack.day","label":"Day of the week for Look Back on the Week","type":"choice","part":"look-back","values":["sunday","monday","tuesday","wednesday","thursday","friday","saturday"],"default":"sunday"},{"key":"week.start","label":"First day of the week in the calendar","type":"choice","part":"calendar","values":["sunday","monday"],"default":"sunday"},{"key":"look.mode","label":"Light or dark (System follows the iPhone)","type":"choice","part":"look","values":["system","light","dark"],"default":"system"},{"key":"reminder.on","label":"Evening reminder (quiet once tonight's questions are answered)","type":"choice","part":"reminder","values":["off","on"],"default":"off"},{"key":"reminder.time","label":"Evening reminder time","type":"choice","part":"reminder","values":["19:00","20:00","21:00","22:00","23:00"],"default":"21:00"}]};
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
// Journal (staging round, founder 2026-12-18/19): guided questions instead of a blank page, an
// evening set every day and a weekly look-back, no AI anywhere, a calendar and no streak, a day
// that starts at 4 AM, On This Day, entries of any length (split across records past 64 KB), and
// every keystroke pause saved. No plan returns what a person wrote to a voice tool: jess and
// Claude see counts and question words only (context), never answers.
var SidekickLogic = (function createSidekickLogic() {
  'use strict';

  /* ---------- Records (each prefix is declared in manifest.json "types") ---------- */
  const SIDEKICK_ID = 'journal';
  // One record per answer: answer:<day>-<set>-<questionId> (a day is the journal day, YYYY-MM-DD)
  const ANSWER_PREFIX = 'answer:';
  // The rest of a long answer: more:<day>-<set>-<questionId>-<n>, n = 1, 2, ...
  const MORE_PREFIX = 'more:';
  // The person's own questions, one record per set: questions:evening, questions:weekly
  const QUESTIONS_PREFIX = 'questions:';
  // A day's own flags (left out of On This Day): day:<YYYY-MM-DD>
  const DAY_PREFIX = 'day:';
  const REMINDER_TIME_LABELS = { '19:00': '7 PM', '20:00': '8 PM', '21:00': '9 PM', '22:00': '10 PM', '23:00': '11 PM' };
  // The optional evening reminder (off until turned on): the phone's notification engine books it
  const REMINDER_KEY = 'reminder:evening';
  const REMINDER_TITLE = 'Tonight’s Questions';
  // Delete means hide: a deleted answer is kept in a hidden: record (founder, 2026-11-28)
  const HIDDEN_PREFIX = 'hidden:';
  // What the widget shows, written by the page and the tools after every change
  const GLANCE_KEY = 'glance:self';
  const WIDGET_KEY = 'widget:main';
  // Bump when widgetRecord() changes, so the page writes it again
  const WIDGET_VERSION = 1;
  const DAY_MS = 86400000;
  const HOUR_MS = 3600000;
  // Every setting lives in settings:self (manifest.json "settings"). The look ones are drawn by the
  // settings engine; a key this block reads (setting(records, '<key>')) is a behaviour setting.
  const SETTINGS_KEY = 'settings:self';

  const SETS = ['evening', 'weekly'];
  const SET_NAMES = { evening: 'Evening', weekly: 'Look Back' };
  // The questions a new journal starts with (drafted 2026-12-19 from the research: what went well
  // and why, naming a feeling, what is worth handling, a first step for tomorrow; weekly: the week's
  // best, what kept coming up, what to handle next week, gratitude once a week). The person adds,
  // removes and moves them; the first change writes questions:<set>.
  const DEFAULT_QUESTIONS = {
    evening: [
      { id: 'went-well', text: 'What went well today, and why?' },
      { id: 'feel', text: 'How do I feel, in one word?' },
      { id: 'handle', text: 'What’s worth handling?' },
      { id: 'tomorrow', text: 'First thing tomorrow?' }
    ],
    weekly: [
      { id: 'best', text: 'Best moment this week?' },
      { id: 'kept', text: 'What kept coming up?' },
      { id: 'next-week', text: 'What will I handle next week?' },
      { id: 'grateful', text: 'Grateful for this week?' }
    ]
  };
  // Words said to jess with no question go here
  const NOTE_QUESTION = { id: 'note', text: 'Note' };
  const QUESTION_MAX_CHARACTERS = 200;
  const QUESTIONS_MAX = 12;
  // A piece of an answer stays under this many bytes of JSON, so a record never reaches 64 KB
  const PIECE_MAX_BYTES = 40000;
  // About 8 million characters: past it the page keeps the text and says it cannot save
  const PIECES_MAX = 200;
  const EXCERPT_CHARACTERS = 280;
  const ON_THIS_DAY_YEARS = 10;

  const DAY_STARTS = { midnight: 0, '2am': 2, '4am': 4, '6am': 6 };
  const DAY_START_LABELS = { midnight: 'midnight', '2am': '2 AM', '4am': '4 AM', '6am': '6 AM' };
  const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

  // Kept for the scaffold's plumbing (the page has no add form of its own; questions are added
  // from Edit Questions)
  const FORM = [
    { name: 'text', label: 'Question', type: 'text', placeholder: 'Add Question', required: true }
  ];
  const ADD_LABEL = 'Add';
  const EMPTY_TEXT = 'No Entries';
  // "How Journal Works": a few short lines (docs/WRITING.md)
  const HOW = ['Answer tonight’s questions. Every word saves as you type.', 'Look Back on the Week comes on Sundays.', 'Edit Questions is in the ? menu.', 'Evening Reminder in the ? menu: once tonight’s questions are answered, it stays quiet.'];

  /* ---------- Small helpers ---------- */

  function copyJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function randomPart() {
    return Math.floor(Math.random() * 1e6).toString(36);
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

  // UTF-8 bytes of a string's JSON form (what the store counts against 64 KB)
  function jsonBytes(text) {
    const json = JSON.stringify(text);
    let bytes = 0;
    for (let index = 0; index < json.length; index++) {
      const code = json.charCodeAt(index);
      if (code < 0x80) {
        bytes += 1;
      } else if (code < 0x800) {
        bytes += 2;
      } else if (code >= 0xD800 && code <= 0xDBFF) {
        // A surrogate pair is one 4-byte character
        bytes += 4;
        index++;
      } else {
        bytes += 3;
      }
    }
    return bytes;
  }

  // Splits text into pieces of at most PIECE_MAX_BYTES each, never inside a surrogate pair
  function splitText(text) {
    if (jsonBytes(text) <= PIECE_MAX_BYTES) {
      return [text];
    }
    const pieces = [];
    let start = 0;
    while (start < text.length) {
      // Every character is at most 6 bytes of JSON (\u0000), so this many always fit
      let end = Math.min(text.length, start + Math.floor(PIECE_MAX_BYTES / 6));
      // Grow the piece in steps while it still fits
      let step = Math.floor(PIECE_MAX_BYTES / 6);
      while (end < text.length && step > 0) {
        const tryEnd = Math.min(text.length, end + step);
        if (jsonBytes(text.slice(start, tryEnd)) <= PIECE_MAX_BYTES) {
          end = tryEnd;
        } else {
          step = Math.floor(step / 2);
        }
      }
      const lastCode = text.charCodeAt(end - 1);
      if (end < text.length && lastCode >= 0xD800 && lastCode <= 0xDBFF) {
        end -= 1;
      }
      pieces.push(text.slice(start, end));
      start = end;
    }
    return pieces;
  }

  /* ---------- Days and time zones ---------- */

  function deviceZone() {
    const options = Intl.DateTimeFormat().resolvedOptions();
    return options.timeZone || 'UTC';
  }

  const dayFormatters = {};

  function dayFormatter(zone) {
    if (!dayFormatters[zone]) {
      const options = { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' };
      dayFormatters[zone] = new Intl.DateTimeFormat('en-US', options);
    }
    return dayFormatters[zone];
  }

  // The calendar date (YYYY-MM-DD) in a zone at an instant
  function dateIn(ms, zone) {
    const fields = {};
    for (const part of dayFormatter(zone).formatToParts(new Date(ms))) {
      fields[part.type] = part.value;
    }
    return fields.year + '-' + fields.month + '-' + fields.day;
  }

  // day.start: before this hour, it is still the day before (founder: "Day starts at 4 am")
  function dayStartHour(records) {
    const chosen = setting(records, 'day.start');
    return Object.prototype.hasOwnProperty.call(DAY_STARTS, chosen) ? DAY_STARTS[chosen] : 4;
  }

  // The journal day of an instant: the calendar date of (now - day start hours) in the phone's zone
  function journalDay(records, now) {
    const shifted = Date.parse(now) - dayStartHour(records) * HOUR_MS;
    return dateIn(shifted, deviceZone());
  }

  function dayMs(day) {
    return Date.parse(day + 'T00:00:00.000Z');
  }

  function addDays(day, count) {
    const moved = new Date(dayMs(day) + count * DAY_MS);
    return moved.toISOString().slice(0, 10);
  }

  function weekdayOf(day) {
    return new Date(dayMs(day)).getUTCDay();
  }

  function isRealDay(day) {
    if (typeof day !== 'string' || !DAY_PATTERN.test(day)) {
      return false;
    }
    const back = new Date(dayMs(day));
    return !isNaN(back.getTime()) && back.toISOString().slice(0, 10) === day;
  }

  // "Fri, Dec 19" (and the year when it is not this one)
  function dayLabel(day, today) {
    const date = new Date(dayMs(day));
    let label = SHORT_WEEKDAYS[date.getUTCDay()] + ', ' + SHORT_MONTHS[date.getUTCMonth()] + ' ' + date.getUTCDate();
    if (!today || today.slice(0, 4) !== day.slice(0, 4)) {
      label += ', ' + day.slice(0, 4);
    }
    return label;
  }

  // "Friday, December 19"
  function longDayLabel(day) {
    const date = new Date(dayMs(day));
    return WEEKDAY_NAMES[date.getUTCDay()] + ', ' + MONTHS[date.getUTCMonth()] + ' ' + date.getUTCDate();
  }

  // A day from a tool's words: YYYY-MM-DD, "today", "yesterday"; null when it is neither
  function dayFromInput(records, said, now) {
    const today = journalDay(records, now);
    if (said === null || said === undefined || String(said).trim() === '') {
      return today;
    }
    const words = String(said).trim().toLowerCase();
    if (words === 'today' || words === 'tonight') {
      return today;
    }
    if (words === 'yesterday') {
      return addDays(today, -1);
    }
    return isRealDay(words) ? words : null;
  }

  /* ---------- Behaviour settings ---------- */

  // A setting's value as the person set it, else its default (the engine checks it is allowed).
  // MidasSettings and SETTINGS_CATALOGUE are the settings engine's, pasted above this block in the
  // page and in tools.js.
  function setting(records, key) {
    const values = MidasSettings.valuesFrom(SETTINGS_CATALOGUE, recordValue(records, SETTINGS_KEY));
    return values[key];
  }

  // lookBack.day: the weekday Look Back on the Week is offered (0 = Sunday)
  function lookBackWeekday(records) {
    const index = WEEKDAYS.indexOf(setting(records, 'lookBack.day'));
    return index === -1 ? 0 : index;
  }

  // week.start: the first column of the calendar (0 = Sunday, 1 = Monday)
  function weekStartDay(records) {
    return setting(records, 'week.start') === 'monday' ? 1 : 0;
  }

  /* ---------- Questions ---------- */

  function cleanSet(said) {
    const words = String(said === null || said === undefined ? '' : said).trim().toLowerCase();
    if (words === '' || words === 'evening' || words === 'daily' || words === 'tonight') {
      return 'evening';
    }
    if (words === 'weekly' || words === 'week' || words === 'look back' || words === 'lookback') {
      return 'weekly';
    }
    return null;
  }

  function questionsOf(records, set) {
    const stored = recordValue(records, QUESTIONS_PREFIX + set);
    if (stored && Array.isArray(stored.items)) {
      return copyJson(stored.items);
    }
    return copyJson(DEFAULT_QUESTIONS[set]);
  }

  // The question the words name in a set: its id, its position ("2"), or a part of its words
  function findQuestion(questions, said) {
    const words = cleanText(said, QUESTION_MAX_CHARACTERS).toLowerCase();
    if (!words) {
      return { refused: 'not-found', text: 'Say Which Question' };
    }
    for (const question of questions) {
      if (question.id === words) {
        return { question: question };
      }
    }
    if (/^\d+$/.test(words)) {
      const position = Number(words);
      if (position >= 1 && position <= questions.length) {
        return { question: questions[position - 1] };
      }
    }
    const matches = [];
    for (const question of questions) {
      const text = question.text.toLowerCase();
      if (text === words) {
        return { question: question };
      }
      if (text.indexOf(words) !== -1 || words.indexOf(text.replace(/[?.!]+$/, '')) !== -1) {
        matches.push(question);
      }
    }
    if (matches.length === 1) {
      return { question: matches[0] };
    }
    if (matches.length > 1) {
      return { refused: 'ambiguous', text: 'Which Question?' };
    }
    return { refused: 'not-found', text: 'No Such Question' };
  }

  function questionId(text, questions, now) {
    const words = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    let id = words.slice(0, 24).replace(/-+$/, '') || 'q';
    const taken = {};
    for (const question of questions) {
      taken[question.id] = true;
    }
    taken[NOTE_QUESTION.id] = true;
    if (taken[id]) {
      id = id.slice(0, 16) + '-' + Date.parse(now).toString(36).slice(-4) + randomPart().slice(0, 2);
    }
    return id;
  }

  function questionsOps(set, items, now) {
    const value = { $type: SIDEKICK_ID + '.questions', set: set, items: items, updatedAt: now };
    return [{ op: 'set', key: QUESTIONS_PREFIX + set, value: value }];
  }

  /* ---------- Answers ---------- */

  function answerKey(day, set, id) {
    return ANSWER_PREFIX + day + '-' + set + '-' + id;
  }

  function moreKey(key, index) {
    return MORE_PREFIX + key.slice(ANSWER_PREFIX.length) + '-' + index;
  }

  // The more: records of an answer, by number
  function piecesOf(records, key) {
    const prefix = MORE_PREFIX + key.slice(ANSWER_PREFIX.length) + '-';
    const pieces = [];
    for (const record of withPrefix(records, prefix)) {
      const tail = record.key.slice(prefix.length);
      if (/^\d+$/.test(tail)) {
        pieces.push({ key: record.key, index: Number(tail), text: String(record.value.text || '') });
      }
    }
    pieces.sort(function byIndex(first, second) {
      return first.index - second.index;
    });
    return pieces;
  }

  // The whole text of an answer: its own piece and every more: piece it counts
  function fullText(records, key) {
    const answer = recordValue(records, key);
    if (!answer) {
      return '';
    }
    let text = String(answer.text || '');
    for (const piece of piecesOf(records, key)) {
      if (piece.index <= (answer.parts || 0)) {
        text += piece.text;
      }
    }
    return text;
  }

  function answersOf(records) {
    const answers = [];
    for (const record of withPrefix(records, ANSWER_PREFIX)) {
      const value = record.value || {};
      if (isRealDay(value.day) && SETS.indexOf(value.set) !== -1) {
        answers.push(record);
      }
    }
    return answers;
  }

  // Answers of one day (and one set when given), in the order of the person's questions
  function answersFor(records, day, set) {
    const found = [];
    for (const record of answersOf(records)) {
      if (record.value.day === day && (!set || record.value.set === set)) {
        found.push(record);
      }
    }
    const positions = {};
    for (const name of SETS) {
      const questions = questionsOf(records, name);
      for (let index = 0; index < questions.length; index++) {
        positions[name + '-' + questions[index].id] = index;
      }
    }
    function placeOf(record) {
      const known = positions[record.value.set + '-' + record.value.questionId];
      const fallback = typeof record.value.order === 'number' ? record.value.order : 99;
      const setPlace = record.value.set === 'evening' ? 0 : 1000;
      return setPlace + (known === undefined ? 100 + fallback : known);
    }
    found.sort(function byQuestion(first, second) {
      return placeOf(first) - placeOf(second);
    });
    return found;
  }

  // Every day with something written, newest first
  function daysWritten(records) {
    const days = {};
    for (const record of answersOf(records)) {
      if (String(record.value.text || '').trim() !== '' || (record.value.parts || 0) > 0) {
        days[record.value.day] = true;
      }
    }
    const list = Object.keys(days);
    list.sort();
    list.reverse();
    return list;
  }

  // One day as the page shows it: { day, label, skipOnThisDay, sets: { evening: [...], weekly: [...] } }
  function entryFor(records, day, today) {
    const sets = { evening: [], weekly: [] };
    for (const record of answersFor(records, day, null)) {
      const text = fullText(records, record.key);
      sets[record.value.set].push({ key: record.key, questionId: record.value.questionId, question: record.value.question, text: text });
    }
    const flags = recordValue(records, DAY_PREFIX + day);
    return { day: day, label: dayLabel(day, today), skipOnThisDay: Boolean(flags && flags.skipOnThisDay), sets: sets };
  }

  function excerpt(text) {
    const flat = String(text).replace(/\s+/g, ' ').trim();
    return flat.length > EXCERPT_CHARACTERS ? flat.slice(0, EXCERPT_CHARACTERS - 1) + '…' : flat;
  }

  // Days whose answers hold every word, newest first (searched on the phone, never sent anywhere)
  function search(records, words, today) {
    const wanted = cleanText(words, 100).toLowerCase().split(/\s+/).filter(Boolean);
    if (wanted.length === 0) {
      return [];
    }
    const hits = [];
    for (const day of daysWritten(records)) {
      const entry = entryFor(records, day, today);
      let all = '';
      let firstHit = '';
      for (const set of SETS) {
        for (const answer of entry.sets[set]) {
          all += ' ' + answer.text.toLowerCase();
          if (!firstHit && answer.text.toLowerCase().indexOf(wanted[0]) !== -1) {
            firstHit = answer.text;
          }
        }
      }
      let every = true;
      for (const word of wanted) {
        if (all.indexOf(word) === -1) {
          every = false;
        }
      }
      if (every) {
        hits.push({ day: day, label: entry.label, excerpt: excerpt(firstHit) });
      }
    }
    return hits;
  }

  /* ---------- The evening reminder (docs/NOTIFICATIONS.md 4, 6.6) ---------- */

  // day:<day> keeps how many evening questions have an answer and how many there are. The
  // reminder listens to it (field answered, the day's own goal questions), so it goes quiet once
  // every one of tonight's questions is answered. Written only when a count changes.
  function dayCountOps(records, ops, day, now) {
    const after = recordsAfter(records, ops);
    const questions = questionsOf(after, 'evening');
    let answered = 0;
    for (const question of questions) {
      if (recordValue(after, answerKey(day, 'evening', question.id))) {
        answered += 1;
      }
    }
    const key = DAY_PREFIX + day;
    const existing = recordValue(after, key);
    const hasCounts = existing && typeof existing.answered === 'number';
    if (hasCounts && existing.answered === answered && existing.questions === questions.length) {
      return [];
    }
    if (!hasCounts && answered === 0) {
      return [];
    }
    const value = Object.assign({}, existing || {}, {
      $type: SIDEKICK_ID + '.day',
      day: day,
      answered: answered,
      questions: questions.length,
      updatedAt: now
    });
    return [{ op: 'set', key: key, value: value }];
  }

  // A plan's result with day:<day> brought in line after its ops
  function withDayCounts(result, records, day, now) {
    if (!result || result.refused || !day) {
      return result;
    }
    const extra = dayCountOps(records, result.ops, day, now);
    return { ops: result.ops.concat(extra), text: result.text };
  }

  // The reminder record as the settings want it, or null when it is off
  function reminderValue(records, now) {
    if (setting(records, 'reminder.on') !== 'on') {
      return null;
    }
    const parts = String(setting(records, 'reminder.time')).split(':');
    const at = new Date(now);
    at.setHours(Number(parts[0]), Number(parts[1]), 0, 0);
    return {
      $type: SIDEKICK_ID + '.reminder',
      title: REMINDER_TITLE,
      at: at.toISOString(),
      repeat: { every: 'day' },
      reminderType: 'normal',
      timeZone: deviceZone(),
      listen: { key: DAY_PREFIX + '{today}', field: 'answered', goal: 1, dayGoalField: 'questions' }
    };
  }

  // Keeps reminder:evening in line with the settings: set when on and changed, deleted when off.
  // The page runs it on open and after a setting changes (a setting set by jess books it on the
  // next open, like Daily Progress).
  function reminderOps(records, now) {
    const existing = recordValue(records, REMINDER_KEY);
    const wanted = reminderValue(records, now);
    if (!wanted) {
      return existing ? [{ op: 'delete', key: REMINDER_KEY }] : [];
    }
    if (existing && existing.at) {
      const before = new Date(existing.at);
      const after = new Date(wanted.at);
      const sameTime = before.getHours() === after.getHours() && before.getMinutes() === after.getMinutes();
      const sameListen = JSON.stringify(existing.listen) === JSON.stringify(wanted.listen);
      if (sameTime && sameListen && existing.title === wanted.title) {
        return [];
      }
    }
    return [{ op: 'set', key: REMINDER_KEY, value: wanted }];
  }

  // What the ? menu and Make It Yours show: { on, time, label }
  function reminderView(records) {
    const time = String(setting(records, 'reminder.time'));
    return { on: setting(records, 'reminder.on') === 'on', time: time, label: REMINDER_TIME_LABELS[time] || time };
  }

  /* ---------- Plans: one per action, named by the tool's verb ---------- */

  // Writes one answer. replace: the page's autosave (the text is the whole answer); otherwise the
  // words are added under what is there (voice: "add to my journal ...").
  function writeAnswer(records, input, now) {
    const day = dayFromInput(records, input && input.day, now);
    if (!day) {
      return { refused: 'bad-day', text: 'Say a Day' };
    }
    const today = journalDay(records, now);
    if (day > today) {
      return { refused: 'future', text: 'Can’t Write Ahead' };
    }
    const set = cleanSet(input && input.set);
    if (!set) {
      return { refused: 'bad-set', text: 'Evening or Look Back?' };
    }
    const questions = questionsOf(records, set);
    let question = NOTE_QUESTION;
    let order = 99;
    const said = input && input.question;
    if (said !== null && said !== undefined && String(said).trim() !== '' && String(said).trim().toLowerCase() !== NOTE_QUESTION.id) {
      // An answer already written under a question since removed keeps its own words
      const saidId = String(said).trim();
      const earlier = recordValue(records, answerKey(day, set, saidId));
      const found = findQuestion(questions, said);
      if (found.question) {
        question = found.question;
        order = questions.indexOf(found.question);
      } else if (earlier) {
        question = { id: saidId, text: String(earlier.question || NOTE_QUESTION.text) };
        order = typeof earlier.order === 'number' ? earlier.order : 99;
      } else {
        return found;
      }
    }
    const key = answerKey(day, set, question.id);
    const before = recordValue(records, key);
    const typed = String(input && input.text !== null && input.text !== undefined ? input.text : '');
    const replace = Boolean(input && input.replace);
    if (!replace && typed.trim() === '') {
      return { refused: 'empty', text: 'Say What to Write' };
    }
    let text = typed;
    if (!replace) {
      const existing = fullText(records, key);
      text = existing.trim() === '' ? typed.trim() : existing.replace(/\s+$/, '') + '\n' + typed.trim();
    }
    const ops = [];
    const oldPieces = piecesOf(records, key);
    if (text.trim() === '') {
      // An answer emptied on the page leaves; nothing else was in it
      if (!before) {
        return { ops: [], text: 'Saved' };
      }
      ops.push({ op: 'delete', key: key });
      for (const piece of oldPieces) {
        ops.push({ op: 'delete', key: piece.key });
      }
      return { ops: ops, text: 'Saved' };
    }
    const pieces = splitText(text);
    if (pieces.length > PIECES_MAX) {
      return { refused: 'too-long', text: 'Too Long to Save' };
    }
    const value = {
      $type: SIDEKICK_ID + '.answer',
      day: day,
      set: set,
      questionId: question.id,
      question: question.text.slice(0, QUESTION_MAX_CHARACTERS),
      text: pieces[0],
      parts: pieces.length - 1,
      order: order,
      createdAt: before && before.createdAt ? before.createdAt : now,
      updatedAt: now,
      timeZone: deviceZone()
    };
    ops.push({ op: 'set', key: key, value: value });
    for (let index = 1; index < pieces.length; index++) {
      const piece = { $type: SIDEKICK_ID + '.more', answer: key, n: index, text: pieces[index] };
      const pieceKey = moreKey(key, index);
      const old = recordValue(records, pieceKey);
      if (!old || old.text !== piece.text || old.answer !== key) {
        ops.push({ op: 'set', key: pieceKey, value: piece });
      }
    }
    for (const piece of oldPieces) {
      if (piece.index >= pieces.length) {
        ops.push({ op: 'delete', key: piece.key });
      }
    }
    const result = replace ? 'Saved' : 'Added to ' + dayLabel(day, today);
    return { ops: ops, text: result };
  }

  // Deletes a day's answers (or one set's): each goes to a hidden: record first; Undo restores.
  // Long answers' more: pieces stay where they are, so Undo needs only the answer back.
  function removeAnswers(records, input, now) {
    const today = journalDay(records, now);
    let day = null;
    let set = null;
    if (input && typeof input.key === 'string' && input.key.indexOf(ANSWER_PREFIX) === 0) {
      const answer = recordValue(records, input.key);
      if (!answer) {
        return { refused: 'not-found', text: 'Not Found' };
      }
      day = answer.day;
      set = answer.set;
    } else {
      day = dayFromInput(records, input && input.day, now);
      if (!day) {
        return { refused: 'bad-day', text: 'Say a Day' };
      }
      if (input && input.set !== null && input.set !== undefined && String(input.set).trim() !== '') {
        set = cleanSet(input.set);
        if (!set) {
          return { refused: 'bad-set', text: 'Evening or Look Back?' };
        }
      }
    }
    const answers = answersFor(records, day, set);
    if (answers.length === 0) {
      return { refused: 'not-found', text: 'Nothing on ' + dayLabel(day, today) };
    }
    const ops = [];
    for (const answer of answers) {
      const hiddenKey = HIDDEN_PREFIX + answer.key.replace(':', '-');
      const hidden = { $type: SIDEKICK_ID + '.hidden', hiddenAt: now, key: answer.key, value: copyJson(answer.value) };
      ops.push({ op: 'set', key: hiddenKey, value: hidden });
      ops.push({ op: 'delete', key: answer.key });
    }
    return { ops: ops, text: 'Deleted ' + dayLabel(day, today) };
  }

  // Leaves a day out of On This Day (a painful anniversary), or puts it back
  function hide_on_this_day(records, input, now) {
    const today = journalDay(records, now);
    const day = dayFromInput(records, input && input.day, now);
    if (!day) {
      return { refused: 'bad-day', text: 'Say a Day' };
    }
    const hide = !(input && input.hide === false);
    const key = DAY_PREFIX + day;
    const existing = recordValue(records, key);
    if (hide) {
      // The day's answered counts (the reminder's listen) stay in the record
      const value = Object.assign({}, existing || {}, { $type: SIDEKICK_ID + '.day', day: day, skipOnThisDay: true, updatedAt: now });
      return { ops: [{ op: 'set', key: key, value: value }], text: 'Hidden From On This Day' };
    }
    if (!existing || !existing.skipOnThisDay) {
      return { ops: [], text: 'Shown in On This Day' };
    }
    if (typeof existing.answered === 'number') {
      const kept = Object.assign({}, existing, { updatedAt: now });
      delete kept.skipOnThisDay;
      return { ops: [{ op: 'set', key: key, value: kept }], text: 'Shown in On This Day' };
    }
    return { ops: [{ op: 'delete', key: key }], text: 'Shown in On This Day' };
  }

  function addQuestion(records, input, now) {
    const set = cleanSet(input && input.set);
    if (!set) {
      return { refused: 'bad-set', text: 'Evening or Look Back?' };
    }
    const text = cleanText(input && input.text, QUESTION_MAX_CHARACTERS);
    if (!text) {
      return { refused: 'empty', text: 'Type a Question' };
    }
    const questions = questionsOf(records, set);
    if (questions.length >= QUESTIONS_MAX) {
      return { refused: 'full', text: QUESTIONS_MAX + ' Questions at Most' };
    }
    const question = { id: questionId(text, questions, now), text: text };
    const position = input && Number.isInteger(input.position) ? input.position : questions.length + 1;
    const index = Math.max(0, Math.min(questions.length, position - 1));
    questions.splice(index, 0, question);
    return { ops: questionsOps(set, questions, now), text: 'Added Question' };
  }

  // Removes a question from the set; answers already written keep it
  function removeQuestion(records, input, now) {
    const set = cleanSet(input && input.set);
    if (!set) {
      return { refused: 'bad-set', text: 'Evening or Look Back?' };
    }
    const questions = questionsOf(records, set);
    const found = findQuestion(questions, input && input.question);
    if (!found.question) {
      return found;
    }
    if (questions.length === 1) {
      return { refused: 'last', text: 'Keep One Question' };
    }
    questions.splice(questions.indexOf(found.question), 1);
    return { ops: questionsOps(set, questions, now), text: 'Removed Question' };
  }

  // Moves a question to a position (1 is first)
  function move_question(records, input, now) {
    const set = cleanSet(input && input.set);
    if (!set) {
      return { refused: 'bad-set', text: 'Evening or Look Back?' };
    }
    const questions = questionsOf(records, set);
    const found = findQuestion(questions, input && input.question);
    if (!found.question) {
      return found;
    }
    const to = input && Number.isInteger(input.to) ? input.to : null;
    if (to === null) {
      return { refused: 'bad-position', text: 'Say Where' };
    }
    const from = questions.indexOf(found.question);
    const index = Math.max(0, Math.min(questions.length - 1, to - 1));
    if (index === from) {
      return { ops: [], text: 'Already There' };
    }
    questions.splice(from, 1);
    questions.splice(index, 0, found.question);
    return { ops: questionsOps(set, questions, now), text: 'Moved Question' };
  }

  // The day an answer plan touches (a key from a tap, or a day said by voice)
  function dayOfInput(records, input, now) {
    if (input && typeof input.key === 'string' && input.key.indexOf(ANSWER_PREFIX) === 0) {
      const answer = recordValue(records, input.key);
      return answer ? answer.day : null;
    }
    return dayFromInput(records, input && input.day, now);
  }

  // Each plan that changes what counts as answered brings day:<day> in line (the reminder's listen)
  function write(records, input, now) {
    return withDayCounts(writeAnswer(records, input, now), records, dayOfInput(records, input, now), now);
  }

  function remove(records, input, now) {
    return withDayCounts(removeAnswers(records, input, now), records, dayOfInput(records, input, now), now);
  }

  // Adding or removing an evening question changes tonight's goal
  function add_question(records, input, now) {
    return withDayCounts(addQuestion(records, input, now), records, journalDay(records, now), now);
  }

  function remove_question(records, input, now) {
    return withDayCounts(removeQuestion(records, input, now), records, journalDay(records, now), now);
  }

  // Every plan by verb: each is a voice tool (manifest.json agent.tools "<id>.<verb>") and a page action
  const PLANS = {
    write: write,
    remove: remove,
    hide_on_this_day: hide_on_this_day,
    add_question: add_question,
    remove_question: remove_question,
    move_question: move_question
  };

  /* ---------- What the page shows ---------- */

  // Entries from this date in earlier years, skipping days the person hid
  function onThisDay(records, today) {
    const found = [];
    for (let years = 1; years <= ON_THIS_DAY_YEARS; years++) {
      const year = Number(today.slice(0, 4)) - years;
      const day = String(year).padStart(4, '0') + today.slice(4);
      if (!isRealDay(day)) {
        continue;
      }
      const entry = entryFor(records, day, today);
      if (entry.skipOnThisDay) {
        continue;
      }
      const lines = [];
      for (const set of SETS) {
        for (const answer of entry.sets[set]) {
          if (answer.text.trim() !== '') {
            lines.push({ question: answer.question, text: excerpt(answer.text) });
          }
        }
      }
      if (lines.length > 0) {
        found.push({ day: day, label: dayLabel(day, today), yearsAgo: years, when: years === 1 ? '1 Year Ago' : years + ' Years Ago', lines: lines });
      }
    }
    return found;
  }

  // The week before a look-back day, grouped by evening question: what kept coming up
  function weekNotes(records, today) {
    const groups = [];
    const byId = {};
    const first = addDays(today, -6);
    for (const question of questionsOf(records, 'evening').concat([NOTE_QUESTION])) {
      const group = { questionId: question.id, question: question.text, lines: [] };
      byId[question.id] = group;
      groups.push(group);
    }
    for (const record of answersOf(records)) {
      const value = record.value;
      if (value.set !== 'evening' || value.day < first || value.day > today) {
        continue;
      }
      let group = byId[value.questionId];
      if (!group) {
        group = { questionId: value.questionId, question: value.question, lines: [] };
        byId[value.questionId] = group;
        groups.push(group);
      }
      group.lines.push({ day: value.day, label: SHORT_WEEKDAYS[weekdayOf(value.day)], text: excerpt(fullText(records, record.key)) });
    }
    const shown = [];
    for (const group of groups) {
      if (group.lines.length > 0) {
        group.lines.sort(function byDay(first, second) {
          return first.day.localeCompare(second.day);
        });
        shown.push(group);
      }
    }
    return shown;
  }

  // Look Back is offered on its weekday and the day after, until one is written that week
  function lookBackDue(records, today) {
    const wanted = lookBackWeekday(records);
    const weekday = weekdayOf(today);
    const onDay = weekday === wanted || weekday === (wanted + 1) % 7;
    if (!onDay) {
      return false;
    }
    const first = addDays(today, -6);
    for (const record of answersOf(records)) {
      if (record.value.set === 'weekly' && record.value.day >= first && record.value.day <= today) {
        return false;
      }
    }
    return true;
  }

  // The days written in a month ("YYYY-MM"), and the grid's first weekday
  function month(records, monthKey) {
    const written = {};
    for (const day of daysWritten(records)) {
      if (day.slice(0, 7) === monthKey) {
        written[day] = true;
      }
    }
    return { month: monthKey, written: written };
  }

  // Everything the page draws for today
  function view(records, now) {
    const today = journalDay(records, now);
    const startKey = setting(records, 'day.start');
    const lookBackIndex = lookBackWeekday(records);
    return {
      today: today,
      todayLabel: longDayLabel(today),
      dayStartsAt: DAY_START_LABELS[startKey] || '4 AM',
      lookBackDay: WEEKDAY_NAMES[lookBackIndex],
      weekStart: weekStartDay(records),
      lookBackDue: lookBackDue(records, today),
      questions: { evening: questionsOf(records, 'evening'), weekly: questionsOf(records, 'weekly') },
      entry: entryFor(records, today, today),
      onThisDay: onThisDay(records, today),
      daysWritten: daysWritten(records).length,
      reminder: reminderView(records),
      rows: [],
      empty: EMPTY_TEXT
    };
  }

  /* ---------- The widget (docs/WIDGETS.md): small at least ---------- */

  // The glance: did I write tonight, how many of the last 7 days. Never a word of what was written.
  function glance(records, now) {
    const today = journalDay(records, now);
    const days = daysWritten(records);
    let lastSeven = 0;
    const first = addDays(today, -6);
    for (const day of days) {
      if (day >= first && day <= today) {
        lastSeven += 1;
      }
    }
    let status = 'No Entries';
    if (days.length > 0) {
      status = days[0] === today ? 'Written Tonight' : 'Last: ' + dayLabel(days[0], today);
    }
    const week = lastSeven === 1 ? '1 day of 7' : lastSeven + ' days of 7';
    const lookBack = lookBackDue(records, today) ? 'Look Back Today' : '';
    return { $type: SIDEKICK_ID + '.glance', day: today, status: status, week: week, lookBack: lookBack, written: days[0] === today };
  }

  function widgetRecord() {
    const header = { hstack: [{ symbol: 'book.closed', color: 'accent', size: 13 }, { text: 'Journal', style: 'caption', color: 'secondary' }], spacing: 4 };
    const status = { text: '$glance.status', style: 'headline', lines: 2 };
    const week = { text: '$glance.week', style: 'caption', color: 'secondary', lines: 1 };
    const lookBack = { text: '$glance.lookBack', style: 'caption', color: 'accent', lines: 1, if: '$glance.lookBack' };
    return {
      version: WIDGET_VERSION,
      name: 'Journal',
      tint: '#6F8A5B',
      sources: { glance: { record: GLANCE_KEY } },
      small: { vstack: [header, { spacer: true }, status, week, lookBack], align: 'leading', spacing: 4 },
      medium: { vstack: [header, { spacer: true }, status, week, lookBack], align: 'leading', spacing: 4 }
    };
  }

  /* ---------- For jess: counts and question words only, never what was written ---------- */

  function context(records, now) {
    const today = journalDay(records, now);
    const days = daysWritten(records);
    const questions = {};
    for (const set of SETS) {
      const texts = [];
      for (const question of questionsOf(records, set)) {
        texts.push(question.text);
      }
      questions[set] = texts;
    }
    return { today: today, writtenToday: days[0] === today, daysWritten: days.length, questions: questions };
  }

  /* ---------- Applying ops (shared plumbing; no need to change) ---------- */

  function recordsAfter(records, ops) {
    const byKey = {};
    const order = [];
    for (const record of records || []) {
      byKey[record.key] = record.value;
      order.push(record.key);
    }
    for (const change of ops || []) {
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
    if (!first || !second) {
      return false;
    }
    return first.day === second.day && first.status === second.status && first.week === second.week && first.lookBack === second.lookBack && first.written === second.written;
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
  // Days are a year and more back, so they are in the past in every time zone.
  const SAMPLES = {
    now: '2026-12-19T20:00:00.000Z',
    records: [
      { key: 'answer:2025-12-19-evening-went-well', value: { $type: SIDEKICK_ID + '.answer', day: '2025-12-19', set: 'evening', questionId: 'went-well', question: 'What went well today, and why?', text: 'Moved into the new place.', parts: 0, order: 0, createdAt: '2025-12-20T04:00:00.000Z', updatedAt: '2025-12-20T04:00:00.000Z', timeZone: 'America/Los_Angeles' } },
      { key: 'answer:2025-12-19-evening-handle', value: { $type: SIDEKICK_ID + '.answer', day: '2025-12-19', set: 'evening', questionId: 'handle', question: 'What’s worth handling?', text: 'Unpack the kitchen.', parts: 0, order: 2, createdAt: '2025-12-20T04:01:00.000Z', updatedAt: '2025-12-20T04:01:00.000Z', timeZone: 'America/Los_Angeles' } },
      { key: 'answer:2024-12-19-weekly-best', value: { $type: SIDEKICK_ID + '.answer', day: '2024-12-19', set: 'weekly', questionId: 'best', question: 'Best moment this week?', text: 'Dinner with friends.', parts: 0, order: 0, createdAt: '2024-12-20T04:00:00.000Z', updatedAt: '2024-12-20T04:00:00.000Z', timeZone: 'America/Los_Angeles' } },
      { key: 'day:2024-12-19', value: { $type: SIDEKICK_ID + '.day', day: '2024-12-19', skipOnThisDay: true, updatedAt: '2025-01-02T00:00:00.000Z' } }
    ],
    calls: [
      { tool: 'write', input: { day: '2025-12-18', set: 'evening', question: 'went well', text: 'A long walk.', replace: false } },
      { tool: 'write', input: { day: '2025-12-19', set: 'evening', question: 'went-well', text: 'Moved in. Slept well.', replace: true } },
      { tool: 'remove', input: { day: '2025-12-19', set: null } },
      { tool: 'hide_on_this_day', input: { day: '2025-12-19', hide: true } },
      { tool: 'add_question', input: { set: 'evening', text: 'Who did I talk to?', position: null } },
      { tool: 'remove_question', input: { set: 'evening', question: 'tomorrow' } },
      { tool: 'move_question', input: { set: 'weekly', question: 'grateful', to: 1 } }
    ]
  };

  return {
    SIDEKICK_ID: SIDEKICK_ID,
    ANSWER_PREFIX: ANSWER_PREFIX,
    MORE_PREFIX: MORE_PREFIX,
    QUESTIONS_PREFIX: QUESTIONS_PREFIX,
    DAY_PREFIX: DAY_PREFIX,
    HIDDEN_PREFIX: HIDDEN_PREFIX,
    GLANCE_KEY: GLANCE_KEY,
    WIDGET_KEY: WIDGET_KEY,
    SETTINGS_KEY: SETTINGS_KEY,
    WIDGET_VERSION: WIDGET_VERSION,
    DAY_MS: DAY_MS,
    PIECE_MAX_BYTES: PIECE_MAX_BYTES,
    SETS: SETS,
    SET_NAMES: SET_NAMES,
    NOTE_QUESTION: NOTE_QUESTION,
    FORM: FORM,
    ADD_LABEL: ADD_LABEL,
    HOW: HOW,
    PLANS: PLANS,
    REMINDER_KEY: REMINDER_KEY,
    reminderOps: reminderOps,
    reminderValue: reminderValue,
    reminderView: reminderView,
    dayCountOps: dayCountOps,
    SAMPLES: SAMPLES,
    MONTHS: MONTHS,
    setting: setting,
    jsonBytes: jsonBytes,
    splitText: splitText,
    journalDay: journalDay,
    addDays: addDays,
    weekdayOf: weekdayOf,
    dayLabel: dayLabel,
    longDayLabel: longDayLabel,
    questionsOf: questionsOf,
    answerKey: answerKey,
    fullText: fullText,
    answersFor: answersFor,
    daysWritten: daysWritten,
    entryFor: entryFor,
    search: search,
    onThisDay: onThisDay,
    weekNotes: weekNotes,
    lookBackDue: lookBackDue,
    month: month,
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
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "journal", catalogue: SETTINGS_CATALOGUE });

if (typeof module !== 'undefined' && module.exports) {
  module.exports = MidasSidekickTools;
}
