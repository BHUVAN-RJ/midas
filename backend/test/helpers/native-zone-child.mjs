// The reference side of the time-zone golden tests (Sidekicks in Claude, founder 2026-12-03; plan
// VERIFY FIXES blocker 2(c)). Run as a child `node` with the real TZ and LANG of the zone being
// checked and NO time-zone shim: Date and Intl are the engine's own, as on a phone in that zone.
// Only the clock is frozen at `now` and Math.random seeded, the same way the harness does, so the
// two sides can be compared exactly.
//
// stdin:  { mode: "steps", cases: [{ id, toolsPath, steps }], now, seed }
//      or { mode: "expressions", expressions: [code], now }
// stdout: { results: [...] }   (steps: per case, per step the raw bridge JSON text)
import vm from "node:vm";
import { readFileSync } from "node:fs";

const BRIDGE = `
function midasRunHandler(verb, inputText, recordsText, now) {
  var handler = Object.prototype.hasOwnProperty.call(MidasSidekickTools.handlers, verb) ? MidasSidekickTools.handlers[verb] : undefined;
  if (typeof handler !== 'function') { return JSON.stringify({ midasNoHandler: verb }); }
  try { return JSON.stringify(handler(JSON.parse(inputText), JSON.parse(recordsText), now)); }
  catch (error) { return JSON.stringify({ midasError: String(error && error.message ? error.message : error) }); }
}
function midasContext(recordsText, now) {
  try { return JSON.stringify(MidasSidekickTools.context(JSON.parse(recordsText), now)); }
  catch (error) { return JSON.stringify({ midasError: String(error && error.message ? error.message : error) }); }
}
`;

function clockSource(nowMs, seed) {
  return `
(function freezeClockOnly(global) {
  var NativeDate = global.Date;
  var nowMs = ${nowMs};
  function FrozenDate() {
    if (!new.target) { return new NativeDate(nowMs).toString(); }
    if (arguments.length === 0) { return Reflect.construct(NativeDate, [nowMs], new.target); }
    return Reflect.construct(NativeDate, Array.prototype.slice.call(arguments), new.target);
  }
  FrozenDate.prototype = NativeDate.prototype;
  Object.defineProperty(NativeDate.prototype, 'constructor', { value: FrozenDate, writable: true, configurable: true });
  FrozenDate.now = function now() { return nowMs; };
  FrozenDate.UTC = NativeDate.UTC;
  FrozenDate.parse = NativeDate.parse;
  global.Date = FrozenDate;
  var seed = ${seed === undefined ? "undefined" : Number(seed)};
  if (typeof seed === 'number') {
    var state = seed >>> 0;
    Math.random = function nextSeededRandom() {
      state = (state + 0x6D2B79F5) >>> 0;
      var mixed = state;
      mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
  }
})(globalThis);
`;
}

function freshContext(nowMs, seed) {
  const sandbox = { console: { log() {}, warn() {}, error() {} } };
  vm.createContext(sandbox);
  vm.runInContext(clockSource(nowMs, seed), sandbox);
  return sandbox;
}

function applyOps(records, replyText) {
  const reply = JSON.parse(replyText);
  if (!reply || !Array.isArray(reply.ops)) {
    return records;
  }
  const byKey = new Map();
  for (const record of records) {
    byKey.set(record.key, record.value);
  }
  for (const op of reply.ops) {
    if (op.op === "set") {
      byKey.set(op.key, op.value);
    } else if (op.op === "delete") {
      byKey.delete(op.key);
    }
  }
  const next = [];
  for (const [key, value] of byKey) {
    next.push({ key, value });
  }
  return next;
}

function runCase(testCase, now, seed) {
  const nowMs = Date.parse(now);
  const toolsText = readFileSync(testCase.toolsPath, "utf8");
  let records = testCase.records || [];
  const replies = [];
  // A fresh context and the same seed for every step, as each runner call gets
  for (const step of testCase.steps) {
    const sandbox = freshContext(nowMs, seed);
    vm.runInContext(toolsText, sandbox, { timeout: 5000 });
    vm.runInContext(BRIDGE, sandbox);
    sandbox.__args = step.kind === "context"
      ? [JSON.stringify(records), now]
      : [step.verb, JSON.stringify(step.input), JSON.stringify(records), now];
    const entry = step.kind === "context" ? "midasContext" : "midasRunHandler";
    const replyText = String(vm.runInContext(`${entry}.apply(null, __args)`, sandbox, { timeout: 5000 }));
    replies.push(replyText);
    if (step.kind === "run") {
      records = applyOps(records, replyText);
    }
  }
  return replies;
}

function runExpression(code, now) {
  const sandbox = freshContext(Date.parse(now), undefined);
  try {
    return { value: JSON.stringify(vm.runInContext(code, sandbox)) };
  } catch (error) {
    return { error: String(error && error.name) };
  }
}

const request = JSON.parse(readFileSync(0, "utf8"));
const results = [];
if (request.mode === "steps") {
  for (const testCase of request.cases) {
    results.push(runCase(testCase, request.now, request.seed));
  }
} else {
  for (const code of request.expressions) {
    results.push(runExpression(code, request.now));
  }
}
process.stdout.write(JSON.stringify({ results }));
