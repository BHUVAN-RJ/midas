// The JavaScript a sandbox runs around a Sidekick's tools.js (Sidekicks in Claude, founder
// 2026-12-03; docs/PRODUCT.md "Plan additions, 2026-12-03"). Used by QuickJsRunner (production,
// src/tool-runner.ts) and VmRunner (tests, test/helpers/vm-tool-runner.ts), so both run the very
// same code and their results can be compared.
//
// Three scripts, evaluated in this order in one fresh global scope:
//   1. HARNESS_SOURCE: before tools.js. Replaces Date and Intl so local time and default locale
//      are the person's (plan VERIFY FIXES blocker 2(b)): a Worker runs in UTC with no locale, and
//      QuickJS has no Intl at all. Also stubs console, freezes the clock at the call's `now`, and
//      switches off eval and the Function constructors (the deploy gate already forbids them in
//      tools.js; this is the second wall).
//   2. tools.js, as a classic script (it sets the global MidasSidekickTools).
//   3. BRIDGE_SOURCE: after tools.js. The same entry points as the phone's
//      shell/Midas/SidekickToolsEngine.swift bridgeSource, so a handler's reply crosses as JSON text.
//
// The harness reaches the host only through two functions the runner puts on the global object
// before HARNESS_SOURCE runs, which the harness takes and deletes:
//   __midasHostOffset(timeZone, utcMs) -> minutes east of UTC in that zone at that instant
//   __midasHostIntl(requestJson) -> replyJson   (answerIntlRequest below; formatting only)
// Neither can reach the network, storage or another call's data.

// Kept free of backticks and dollar-brace on purpose: it is a template literal.
export const HARNESS_SOURCE = String.raw`
(function installMidasHarness(global) {
  'use strict';
  var hostOffsetMinutes = global.__midasHostOffset;
  var hostIntl = global.__midasHostIntl;
  delete global.__midasHostOffset;
  delete global.__midasHostIntl;

  var MINUTE_MS = 60000;
  var DAY_MS = 86400000;
  var MAX_TIME_MS = 8.64e15;
  var settings = { timeZone: 'UTC', locale: 'en-US', nowMs: 0 };

  function defineHidden(target, name, value) {
    Object.defineProperty(target, name, { value: value, writable: true, configurable: true, enumerable: false });
  }

  function noOutput() {}
  defineHidden(global, 'console', { log: noOutput, info: noOutput, warn: noOutput, error: noOutput, debug: noOutput });

  /* ---------- Host calls ---------- */

  function callHost(request) {
    var reply = JSON.parse(hostIntl(JSON.stringify(request)));
    if (reply.error) {
      if (reply.error.name === 'RangeError') {
        throw new RangeError(reply.error.message);
      }
      throw new TypeError(reply.error.message);
    }
    return reply.value;
  }

  // Offsets are asked of the host once per instant and zone, then remembered for this call
  var offsetMemo = {};
  var offsetMemoSize = 0;
  function offsetAt(utcMs) {
    if (utcMs !== utcMs || utcMs > MAX_TIME_MS || utcMs < -MAX_TIME_MS) {
      return 0;
    }
    var memoKey = String(utcMs);
    var known = offsetMemo[memoKey];
    if (known !== undefined) {
      return known;
    }
    if (offsetMemoSize > 5000) {
      offsetMemo = {};
      offsetMemoSize = 0;
    }
    var minutes = hostOffsetMinutes(settings.timeZone, utcMs);
    offsetMemo[memoKey] = minutes;
    offsetMemoSize += 1;
    return minutes;
  }

  /* ---------- Date in the person's time zone ---------- */

  var NativeDate = global.Date;
  var nativeProto = NativeDate.prototype;
  var nativeGetTime = nativeProto.getTime;
  var nativeSetTime = nativeProto.setTime;
  var nativeGetTimezoneOffset = nativeProto.getTimezoneOffset;
  var nativeParse = NativeDate.parse;
  var nativeUTC = NativeDate.UTC;
  var utcGet = {
    year: nativeProto.getUTCFullYear, month: nativeProto.getUTCMonth, date: nativeProto.getUTCDate,
    day: nativeProto.getUTCDay, hours: nativeProto.getUTCHours, minutes: nativeProto.getUTCMinutes,
    seconds: nativeProto.getUTCSeconds, milliseconds: nativeProto.getUTCMilliseconds
  };

  // The wall clock in the person's zone, as a time value whose UTC fields are the local fields
  function wallFromUtc(utcMs) {
    return utcMs + offsetAt(utcMs) * MINUTE_MS;
  }

  // Wall clock back to an instant. Two candidate offsets (a day before and after) cover any one
  // change; a time that exists twice (clocks back) takes the earlier instant, and a time that does
  // not exist (clocks forward) uses the offset from before the change, as V8 and JavaScriptCore do.
  function utcFromWall(wallMs) {
    if (wallMs !== wallMs || wallMs > MAX_TIME_MS + DAY_MS || wallMs < -MAX_TIME_MS - DAY_MS) {
      return NaN;
    }
    var before = offsetAt(wallMs - DAY_MS);
    var after = offsetAt(wallMs + DAY_MS);
    var candidates = before === after ? [before] : [before, after];
    var best = NaN;
    for (var index = 0; index < candidates.length; index += 1) {
      var instant = wallMs - candidates[index] * MINUTE_MS;
      if (offsetAt(instant) === candidates[index] && (best !== best || instant < best)) {
        best = instant;
      }
    }
    if (best === best) {
      return best;
    }
    return wallMs - before * MINUTE_MS;
  }

  function wallDateOf(dateObject) {
    var time = nativeGetTime.call(dateObject);
    if (time !== time) {
      return null;
    }
    return new NativeDate(wallFromUtc(time));
  }

  // Strings: ISO date-only and anything with an explicit zone are UTC or absolute (native parse);
  // ISO date-time without a zone and other zone-less forms are the person's local time.
  var ISO_DATE_ONLY = /^([+-]\d{6}|\d{4})(-\d\d(-\d\d)?)?$/;
  var ISO_LOCAL_DATE_TIME = /^([+-]\d{6}|\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?$/;
  var HAS_ZONE = /(?:[zZ]|GMT|UTC|UT|[+-]\d\d:?\d\d|\b[ECMP][SD]T)\s*(?:\([^)]*\))?\s*$/;
  function parseDateText(text) {
    var source = String(text).trim();
    if (ISO_DATE_ONLY.test(source)) {
      return nativeParse(source);
    }
    var isoLocal = ISO_LOCAL_DATE_TIME.exec(source);
    if (isoLocal) {
      var fraction = isoLocal[7] ? Number((isoLocal[7] + '00').slice(0, 3)) : 0;
      var month = Number(isoLocal[2]);
      var day = Number(isoLocal[3]);
      var hours = Number(isoLocal[4]);
      var minutes = Number(isoLocal[5]);
      var seconds = isoLocal[6] ? Number(isoLocal[6]) : 0;
      if (month < 1 || month > 12 || day < 1 || day > 31 || hours > 24 || minutes > 59 || seconds > 59) {
        return NaN;
      }
      if (hours === 24 && (minutes !== 0 || seconds !== 0 || fraction !== 0)) {
        return NaN;
      }
      var wall = new NativeDate(0);
      wall.setUTCFullYear(Number(isoLocal[1]), month - 1, day);
      wall.setUTCHours(hours, minutes, seconds, fraction);
      return utcFromWall(nativeGetTime.call(wall));
    }
    var parsed = nativeParse(source);
    if (parsed !== parsed || HAS_ZONE.test(source)) {
      return parsed;
    }
    // A zone-less form the engine read in its own zone: take its wall clock, place it in ours
    var engineOffset = nativeGetTimezoneOffset.call(new NativeDate(parsed));
    return utcFromWall(parsed - engineOffset * MINUTE_MS);
  }

  function timeValueFromArgument(value) {
    if (value !== null && typeof value === 'object') {
      try {
        return nativeGetTime.call(value);
      } catch (notADate) {
        value = typeof value.valueOf === 'function' ? value.valueOf() : value;
        if (value !== null && typeof value === 'object') {
          value = String(value);
        }
      }
    }
    if (typeof value === 'string') {
      return parseDateText(value);
    }
    return Number(value);
  }

  function MidasDate(year, month, day, hours, minutes, seconds, milliseconds) {
    if (!new.target) {
      return describeDate(settings.nowMs, true, true);
    }
    var count = arguments.length;
    var time;
    if (count === 0) {
      time = settings.nowMs;
    } else if (count === 1) {
      time = timeValueFromArgument(year);
    } else {
      // Date.UTC does the arithmetic and the 0-99 means 1900-1999 rule; the result is a wall clock
      var wall = nativeUTC(year, month, count > 2 ? day : 1, count > 3 ? hours : 0,
        count > 4 ? minutes : 0, count > 5 ? seconds : 0, count > 6 ? milliseconds : 0);
      time = utcFromWall(wall);
    }
    return Reflect.construct(NativeDate, [time], new.target);
  }
  MidasDate.prototype = nativeProto;
  defineHidden(nativeProto, 'constructor', MidasDate);
  defineHidden(MidasDate, 'UTC', nativeUTC);
  defineHidden(MidasDate, 'parse', function parse(text) { return parseDateText(text); });
  defineHidden(MidasDate, 'now', function now() { return settings.nowMs; });
  Object.defineProperty(MidasDate, 'length', { value: 7, configurable: true });
  Object.defineProperty(MidasDate, 'name', { value: 'Date', configurable: true });

  function defineLocalGetter(name, utcGetter) {
    defineHidden(nativeProto, name, function readLocalField() {
      var wall = wallDateOf(this);
      return wall === null ? NaN : utcGetter.call(wall);
    });
  }
  defineLocalGetter('getFullYear', utcGet.year);
  defineLocalGetter('getMonth', utcGet.month);
  defineLocalGetter('getDate', utcGet.date);
  defineLocalGetter('getDay', utcGet.day);
  defineLocalGetter('getHours', utcGet.hours);
  defineLocalGetter('getMinutes', utcGet.minutes);
  defineLocalGetter('getSeconds', utcGet.seconds);
  defineLocalGetter('getMilliseconds', utcGet.milliseconds);
  defineHidden(nativeProto, 'getYear', function getYear() {
    var wall = wallDateOf(this);
    return wall === null ? NaN : utcGet.year.call(wall) - 1900;
  });
  defineHidden(nativeProto, 'getTimezoneOffset', function getTimezoneOffset() {
    var time = nativeGetTime.call(this);
    if (time !== time) {
      return NaN;
    }
    // Whole minutes, toward zero, as V8 gives it for old offsets with seconds (LMT)
    var minutesBehind = Math.trunc(-offsetAt(time));
    return minutesBehind === 0 ? 0 : minutesBehind;
  });

  // A local setter changes the wall clock with the matching UTC setter, then maps it back.
  // setFullYear on an invalid date starts from a wall clock of 0, as the spec says.
  function defineLocalSetter(name, utcSetter, invalidStartsAtZero) {
    defineHidden(nativeProto, name, function writeLocalField() {
      var time = nativeGetTime.call(this);
      var wallMs;
      if (time !== time) {
        if (!invalidStartsAtZero) {
          return NaN;
        }
        wallMs = 0;
      } else {
        wallMs = wallFromUtc(time);
      }
      var wall = new NativeDate(wallMs);
      var newWall = utcSetter.apply(wall, arguments);
      return nativeSetTime.call(this, utcFromWall(newWall));
    });
  }
  defineLocalSetter('setFullYear', nativeProto.setUTCFullYear, true);
  defineLocalSetter('setMonth', nativeProto.setUTCMonth, false);
  defineLocalSetter('setDate', nativeProto.setUTCDate, false);
  defineLocalSetter('setHours', nativeProto.setUTCHours, false);
  defineLocalSetter('setMinutes', nativeProto.setUTCMinutes, false);
  defineLocalSetter('setSeconds', nativeProto.setUTCSeconds, false);
  defineLocalSetter('setMilliseconds', nativeProto.setUTCMilliseconds, false);

  var WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function padNumber(value, width) {
    var text = String(Math.abs(value));
    while (text.length < width) {
      text = '0' + text;
    }
    return text;
  }
  function yearText(year) {
    return year < 0 ? '-' + padNumber(year, 6) : padNumber(year, 4);
  }

  // Date's own toString form: "Thu Dec 03 2026 07:00:00 GMT-0800 (Pacific Standard Time)"
  function describeDate(time, withDate, withTime) {
    if (time !== time) {
      return 'Invalid Date';
    }
    var offset = offsetAt(time);
    var wall = new NativeDate(time + offset * MINUTE_MS);
    var parts = [];
    if (withDate) {
      parts.push(WEEKDAY_NAMES[utcGet.day.call(wall)] + ' ' + MONTH_NAMES[utcGet.month.call(wall)] + ' '
        + padNumber(utcGet.date.call(wall), 2) + ' ' + yearText(utcGet.year.call(wall)));
    }
    if (withTime) {
      var sign = offset < 0 ? '-' : '+';
      var whole = Math.abs(offset);
      var zoneName = callHost({ kind: 'zoneName', timeZone: settings.timeZone, args: [{ n: String(time) }, { n: String(settings.nowMs) }] });
      parts.push(padNumber(utcGet.hours.call(wall), 2) + ':' + padNumber(utcGet.minutes.call(wall), 2) + ':'
        + padNumber(utcGet.seconds.call(wall), 2) + ' GMT' + sign + padNumber(Math.floor(whole / 60), 2)
        + padNumber(Math.floor(whole % 60), 2) + ' (' + zoneName + ')');
    }
    return parts.join(' ');
  }
  defineHidden(nativeProto, 'toString', function toString() { return describeDate(nativeGetTime.call(this), true, true); });
  defineHidden(nativeProto, 'toDateString', function toDateString() { return describeDate(nativeGetTime.call(this), true, false); });
  defineHidden(nativeProto, 'toTimeString', function toTimeString() { return describeDate(nativeGetTime.call(this), false, true); });

  function defineLocaleDateMethod(name) {
    defineHidden(nativeProto, name, function formatLocalDate(locales, options) {
      var time = nativeGetTime.call(this);
      if (time !== time) {
        return 'Invalid Date';
      }
      return callHost({ kind: 'Date', method: name, locales: chooseLocales(locales), options: optionsWithZone(options), args: [{ n: String(time) }] });
    });
  }
  defineLocaleDateMethod('toLocaleString');
  defineLocaleDateMethod('toLocaleDateString');
  defineLocaleDateMethod('toLocaleTimeString');

  defineHidden(global, 'Date', MidasDate);

  /* ---------- Intl, answered by the host with the person's zone and locale as defaults ---------- */

  function chooseLocales(locales) {
    if (locales === undefined) {
      return settings.locale;
    }
    if (typeof locales === 'string') {
      return locales;
    }
    // An empty list means the default locale, which is the person's
    if (locales.length === 0) {
      return settings.locale;
    }
    var list = [];
    for (var index = 0; index < locales.length; index += 1) {
      list.push(String(locales[index]));
    }
    return list;
  }

  function plainOptions(options) {
    var copy = {};
    if (options === undefined || options === null) {
      return copy;
    }
    for (var name in options) {
      var value = options[name];
      if (value !== undefined && typeof value !== 'function' && typeof value !== 'object') {
        copy[name] = value;
      }
    }
    return copy;
  }

  function optionsWithZone(options) {
    var copy = plainOptions(options);
    if (copy.timeZone === undefined) {
      copy.timeZone = settings.timeZone;
    }
    return copy;
  }

  // Arguments cross as small tagged objects so NaN, Infinity and undefined survive JSON
  function encodeArgument(value, isDateArgument) {
    if (value === undefined) {
      return isDateArgument ? { n: String(settings.nowMs) } : { u: 1 };
    }
    if (isDateArgument) {
      return { n: String(timeValueFromArgument(value)) };
    }
    if (typeof value === 'string') {
      return { s: value };
    }
    if (typeof value === 'number') {
      return { n: String(value) };
    }
    if (value !== null && typeof value === 'object' && typeof value.length === 'number') {
      var items = [];
      for (var index = 0; index < value.length; index += 1) {
        items.push(String(value[index]));
      }
      return { a: items };
    }
    return { n: String(Number(value)) };
  }

  function makeIntlClass(kind, methodNames, boundMethodName, takesZone, takesDates) {
    function IntlProxy(locales, options) {
      if (!(this instanceof IntlProxy)) {
        return new IntlProxy(locales, options);
      }
      var request = { kind: kind, locales: chooseLocales(locales), options: takesZone ? optionsWithZone(options) : plainOptions(options) };
      var resolved = callHost({ kind: kind, method: 'resolvedOptions', locales: request.locales, options: request.options, args: [] });
      // The person's zone is reported by the name the phone gave, not an ICU alias of it
      // (Node's ICU says Asia/Calcutta for Asia/Kolkata; iOS says Asia/Kolkata)
      var zoneWasDefaulted = takesZone && (options === undefined || options === null || options.timeZone === undefined);
      if (zoneWasDefaulted && resolved && typeof resolved === 'object') {
        resolved.timeZone = settings.timeZone;
      }
      defineHidden(this, '__request', request);
      defineHidden(this, '__resolved', resolved);
      if (boundMethodName) {
        var proxy = this;
        defineHidden(this, boundMethodName, function boundIntlMethod(first, second) {
          return callIntlMethod(proxy, boundMethodName, arguments);
        });
      }
    }
    function callIntlMethod(proxy, methodName, givenArguments) {
      var encoded = [];
      for (var index = 0; index < givenArguments.length; index += 1) {
        encoded.push(encodeArgument(givenArguments[index], takesDates));
      }
      if (takesDates && encoded.length === 0) {
        encoded.push(encodeArgument(undefined, true));
      }
      var request = proxy.__request;
      return callHost({ kind: kind, method: methodName, locales: request.locales, options: request.options, args: encoded });
    }
    methodNames.forEach(function addIntlMethod(methodName) {
      defineHidden(IntlProxy.prototype, methodName, function intlMethod() {
        return callIntlMethod(this, methodName, arguments);
      });
    });
    defineHidden(IntlProxy.prototype, 'resolvedOptions', function resolvedOptions() {
      return JSON.parse(JSON.stringify(this.__resolved));
    });
    defineHidden(IntlProxy, 'supportedLocalesOf', function supportedLocalesOf(locales) {
      return callHost({ kind: kind, method: 'supportedLocalesOf', locales: chooseLocales(locales), options: {}, args: [] });
    });
    Object.defineProperty(IntlProxy, 'name', { value: kind, configurable: true });
    return IntlProxy;
  }

  var MidasIntl = {
    DateTimeFormat: makeIntlClass('DateTimeFormat', ['formatToParts', 'formatRange', 'formatRangeToParts'], 'format', true, true),
    NumberFormat: makeIntlClass('NumberFormat', ['formatToParts', 'formatRange'], 'format', false, false),
    Collator: makeIntlClass('Collator', [], 'compare', false, false),
    PluralRules: makeIntlClass('PluralRules', ['select', 'selectRange'], null, false, false),
    RelativeTimeFormat: makeIntlClass('RelativeTimeFormat', ['format', 'formatToParts'], null, false, false),
    ListFormat: makeIntlClass('ListFormat', ['format', 'formatToParts'], null, false, false),
    getCanonicalLocales: function getCanonicalLocales(locales) {
      return callHost({ kind: 'getCanonicalLocales', locales: locales === undefined ? [] : locales, options: {}, args: [] });
    }
  };
  defineHidden(global, 'Intl', MidasIntl);

  // toLocaleString and localeCompare build a formatter per call; keep one per locales and options
  var formatterMemo = {};
  var formatterMemoSize = 0;
  function memoFormatter(IntlClass, kind, locales, options) {
    var memoKey = kind + '|' + JSON.stringify(chooseLocales(locales)) + '|' + JSON.stringify(plainOptions(options));
    var known = formatterMemo[memoKey];
    if (known !== undefined) {
      return known;
    }
    if (formatterMemoSize > 200) {
      formatterMemo = {};
      formatterMemoSize = 0;
    }
    var made = new IntlClass(locales, options);
    formatterMemo[memoKey] = made;
    formatterMemoSize += 1;
    return made;
  }

  defineHidden(Number.prototype, 'toLocaleString', function toLocaleString(locales, options) {
    return memoFormatter(MidasIntl.NumberFormat, 'NumberFormat', locales, options).format(Number(this));
  });

  // Same-shape ISO timestamps (and the empty string) sort the same by code unit as by ICU, and
  // tools.js sorts many of them; everything else is collated by the host.
  var ISO_STAMP = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/;
  function compareByCodeUnit(first, second) {
    if (first === second) {
      return 0;
    }
    return first < second ? -1 : 1;
  }
  defineHidden(String.prototype, 'localeCompare', function localeCompare(that, locales, options) {
    var first = String(this);
    var second = String(that);
    if (locales === undefined && options === undefined) {
      var sameShapeStamps = first.length === second.length && ISO_STAMP.test(first) && ISO_STAMP.test(second);
      if (first === second || first === '' || second === '' || sameShapeStamps) {
        return compareByCodeUnit(first, second);
      }
    }
    return memoFormatter(MidasIntl.Collator, 'Collator', locales, options).compare(first, second);
  });

  /* ---------- No code from strings ---------- */

  function refuseCodeFromStrings() {
    throw new EvalError('code from strings is not allowed in tools.js');
  }
  function blockConstructorOf(sampleFunction) {
    var prototype = Object.getPrototypeOf(sampleFunction);
    defineHidden(prototype, 'constructor', refuseCodeFromStrings);
  }
  defineHidden(global, 'eval', refuseCodeFromStrings);
  blockConstructorOf(function plainSample() {});
  blockConstructorOf(function* generatorSample() {});
  blockConstructorOf(async function asyncSample() {});
  blockConstructorOf(async function* asyncGeneratorSample() {});
  refuseCodeFromStrings.prototype = Function.prototype;
  defineHidden(global, 'Function', refuseCodeFromStrings);

  /* ---------- Per call: zone, locale, clock, optional seeded random ---------- */

  var nativeRandom = Math.random;
  function seededRandom(seed) {
    var state = seed >>> 0;
    return function nextSeededRandom() {
      state = (state + 0x6D2B79F5) >>> 0;
      var mixed = state;
      mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
  }

  defineHidden(global, 'midasConfigure', function midasConfigure(timeZone, locale, nowText, randomSeed) {
    if (timeZone !== settings.timeZone || locale !== settings.locale) {
      offsetMemo = {};
      offsetMemoSize = 0;
      formatterMemo = {};
      formatterMemoSize = 0;
    }
    settings.timeZone = timeZone;
    settings.locale = locale;
    settings.nowMs = nativeParse(nowText);
    defineHidden(Math, 'random', typeof randomSeed === 'number' ? seededRandom(randomSeed) : nativeRandom);
  });
})(globalThis);
`;

// After tools.js; the same entry points as SidekickToolsEngine.swift's bridgeSource. A handler's
// exception comes back as { midasError } so one bad call never breaks the context.
export const BRIDGE_SOURCE = String.raw`
function midasHasTools() {
  return typeof MidasSidekickTools === 'object' && MidasSidekickTools !== null
    && typeof MidasSidekickTools.context === 'function'
    && typeof MidasSidekickTools.handlers === 'object' && MidasSidekickTools.handlers !== null;
}
function midasHandlerNames() {
  return JSON.stringify(Object.keys(MidasSidekickTools.handlers).sort());
}
function midasRunHandler(verb, inputText, recordsText, now) {
  var handler = Object.prototype.hasOwnProperty.call(MidasSidekickTools.handlers, verb) ? MidasSidekickTools.handlers[verb] : undefined;
  if (typeof handler !== 'function') {
    return JSON.stringify({ midasNoHandler: verb });
  }
  try {
    return JSON.stringify(handler(JSON.parse(inputText), JSON.parse(recordsText), now));
  } catch (error) {
    return JSON.stringify({ midasError: String(error && error.message ? error.message : error) });
  }
}
function midasContext(recordsText, now) {
  try {
    return JSON.stringify(MidasSidekickTools.context(JSON.parse(recordsText), now));
  } catch (error) {
    return JSON.stringify({ midasError: String(error && error.message ? error.message : error) });
  }
}
`;

/* ---------- Host side: what __midasHostIntl and __midasHostOffset answer ---------- */

type EncodedArgument = { n: string } | { s: string } | { a: string[] } | { u: 1 };

type IntlRequest = {
  kind: string;
  method?: string;
  locales?: string | string[];
  options?: Record<string, unknown>;
  timeZone?: string;
  args?: EncodedArgument[];
};

// Only these classes and methods can be reached; anything else is refused.
const INTL_METHODS: Record<string, ReadonlyArray<string>> = {
  DateTimeFormat: ["format", "formatToParts", "formatRange", "formatRangeToParts", "resolvedOptions", "supportedLocalesOf"],
  NumberFormat: ["format", "formatToParts", "formatRange", "resolvedOptions", "supportedLocalesOf"],
  Collator: ["compare", "resolvedOptions", "supportedLocalesOf"],
  PluralRules: ["select", "selectRange", "resolvedOptions", "supportedLocalesOf"],
  RelativeTimeFormat: ["format", "formatToParts", "resolvedOptions", "supportedLocalesOf"],
  ListFormat: ["format", "formatToParts", "resolvedOptions", "supportedLocalesOf"],
};
const DATE_LOCALE_METHODS = new Set(["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]);
const MAX_INTL_REQUEST_CHARS = 64 * 1024;
const MAX_CACHED_FORMATTERS = 256;
const MAX_CACHED_OFFSETS = 4096;

// Formatters are costly to build; one per (class, locales, options) is kept per isolate
const formatterCache = new Map<string, unknown>();
const offsetCache = new Map<string, number>();

function decodeArgument(argument: EncodedArgument): unknown {
  if ("n" in argument) {
    return Number(argument.n);
  }
  if ("s" in argument) {
    return String(argument.s);
  }
  if ("a" in argument && Array.isArray(argument.a)) {
    const strings: string[] = [];
    for (const item of argument.a) {
      strings.push(String(item));
    }
    return strings;
  }
  return undefined;
}

function decodeArguments(request: IntlRequest): unknown[] {
  const decoded: unknown[] = [];
  for (const argument of request.args ?? []) {
    decoded.push(decodeArgument(argument));
  }
  return decoded;
}

type IntlConstructor = new (locales?: string | string[], options?: Record<string, unknown>) => Record<string, unknown>;

function cachedFormatter(kind: string, locales: string | string[] | undefined, options: Record<string, unknown>): Record<string, unknown> {
  const cacheKey = kind + "\n" + JSON.stringify(locales) + "\n" + JSON.stringify(options);
  const known = formatterCache.get(cacheKey);
  if (known !== undefined) {
    return known as Record<string, unknown>;
  }
  const intlClasses = Intl as unknown as Record<string, IntlConstructor>;
  const formatter = new intlClasses[kind](locales, options);
  if (formatterCache.size >= MAX_CACHED_FORMATTERS) {
    formatterCache.clear();
  }
  formatterCache.set(cacheKey, formatter);
  return formatter;
}

function longNameAt(timeZone: string, time: number): string {
  const formatter = cachedFormatter("DateTimeFormat", "en-US", { timeZone, timeZoneName: "long" });
  const formatParts = formatter.formatToParts as (date: number) => Array<{ type: string; value: string }>;
  const parts = formatParts.call(formatter, time);
  for (const part of parts) {
    if (part.type === "timeZoneName") {
      return part.value;
    }
  }
  return timeZone;
}

// January 1 and July 1 of the year of `time`: the lower offset is standard time, the higher summer
function yearMarkers(timeZone: string, time: number): { standard: number; summer: number } {
  const year = new Date(time).getUTCFullYear();
  const january = Date.UTC(year, 0, 1);
  const july = Date.UTC(year, 6, 1);
  const januaryOffset = hostOffsetMinutes(timeZone, january);
  const julyOffset = hostOffsetMinutes(timeZone, july);
  if (julyOffset < januaryOffset) {
    return { standard: july, summer: january };
  }
  return { standard: january, summer: july };
}

// The name in Date's toString, as V8 gives it: the zone's present-day name for standard or summer
// time (whichever the instant is in), not the historical one ("Greenwich Mean Time" for London in
// 1970, though the clocks were an hour ahead then).
function zoneLongName(timeZone: string, time: number, nowMs: number): string {
  const markersThen = yearMarkers(timeZone, time);
  const isSummerTime = hostOffsetMinutes(timeZone, time) > hostOffsetMinutes(timeZone, markersThen.standard);
  const markersNow = yearMarkers(timeZone, Number.isFinite(nowMs) ? nowMs : time);
  return longNameAt(timeZone, isSummerTime ? markersNow.summer : markersNow.standard);
}

function answerKnownRequest(request: IntlRequest): unknown {
  const kind = request.kind;
  const args = decodeArguments(request);
  if (kind === "zoneName") {
    return zoneLongName(String(request.timeZone), Number(args[0]), Number(args[1]));
  }
  if (kind === "getCanonicalLocales") {
    return Intl.getCanonicalLocales(request.locales);
  }
  if (kind === "Date") {
    const method = String(request.method);
    if (!DATE_LOCALE_METHODS.has(method)) {
      throw new TypeError("not offered: Date." + method);
    }
    const date = new Date(Number(args[0]));
    const dateMethod = (date as unknown as Record<string, (locales: unknown, options: unknown) => string>)[method];
    return dateMethod.call(date, request.locales, request.options ?? {});
  }
  const offered = INTL_METHODS[kind];
  const method = String(request.method);
  if (offered === undefined || !offered.includes(method)) {
    throw new TypeError("not offered: Intl." + kind + "." + method);
  }
  if (method === "supportedLocalesOf") {
    const intlClasses = Intl as unknown as Record<string, { supportedLocalesOf(locales: unknown): string[] }>;
    return intlClasses[kind].supportedLocalesOf(request.locales);
  }
  const formatter = cachedFormatter(kind, request.locales, request.options ?? {});
  const formatterMethod = formatter[method] as (...methodArgs: unknown[]) => unknown;
  return formatterMethod.apply(formatter, args);
}

// __midasHostIntl: one formatting request in, { value } or { error: { name, message } } out
export function answerIntlRequest(requestText: string): string {
  try {
    if (typeof requestText !== "string" || requestText.length > MAX_INTL_REQUEST_CHARS) {
      throw new RangeError("Intl request too big");
    }
    const request = JSON.parse(requestText) as IntlRequest;
    const value = answerKnownRequest(request);
    return JSON.stringify({ value: value === undefined ? null : value });
  } catch (error) {
    const name = error instanceof RangeError ? "RangeError" : "TypeError";
    const message = error instanceof Error ? error.message : String(error);
    return JSON.stringify({ error: { name, message } });
  }
}

// "GMT-08:00" / "GMT+05:30" / "GMT" -> minutes east of UTC
function minutesFromOffsetName(name: string): number {
  const match = /^GMT([+-])(\d{1,2})(?::(\d\d))?(?::(\d\d))?$/.exec(name);
  if (match === null) {
    return 0;
  }
  const sign = match[1] === "-" ? -1 : 1;
  const hours = Number(match[2]);
  const minutes = match[3] ? Number(match[3]) : 0;
  const seconds = match[4] ? Number(match[4]) : 0;
  return sign * (hours * 60 + minutes + seconds / 60);
}

// __midasHostOffset: minutes east of UTC in timeZone at the instant utcMs
export function hostOffsetMinutes(timeZone: string, utcMs: number): number {
  if (!Number.isFinite(utcMs)) {
    return 0;
  }
  const cacheKey = timeZone + "\n" + utcMs;
  const known = offsetCache.get(cacheKey);
  if (known !== undefined) {
    return known;
  }
  let minutes = 0;
  try {
    const formatter = cachedFormatter("DateTimeFormat", "en-US", { timeZone, timeZoneName: "longOffset" });
    const formatParts = formatter.formatToParts as (date: number) => Array<{ type: string; value: string }>;
    for (const part of formatParts.call(formatter, utcMs)) {
      if (part.type === "timeZoneName") {
        minutes = minutesFromOffsetName(part.value);
      }
    }
  } catch {
    minutes = 0;
  }
  if (offsetCache.size >= MAX_CACHED_OFFSETS) {
    offsetCache.clear();
  }
  offsetCache.set(cacheKey, minutes);
  return minutes;
}
