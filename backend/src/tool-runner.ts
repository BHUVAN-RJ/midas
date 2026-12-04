// Runs a Sidekick's tools.js on the server for Sidekicks in Claude (founder 2026-12-03,
// docs/PRODUCT.md "Plan additions, 2026-12-03"; plan sections 4.2, 6.2 and VERIFY FIXES 2, 16, 17).
//
// The phone runs tools.js in JavaScriptCore (shell/Midas/SidekickToolsEngine.swift). Here the same
// file runs in QuickJS compiled to WebAssembly, inside the Worker: the Cloudflare account is on the
// free plan, so Dynamic Worker Loader is not available. Every call gets the person's time zone
// and locale (tool-runner-harness.ts replaces Date and Intl), a frozen clock at `now`, no network,
// no store, a memory limit, an interrupt budget, and capped output.
//
// ToolRunner implementations:
//   QuickJsRunner      production (TOOL_RUNNER "quickjs", the default)
//   VmRunner           tests only, test/helpers/vm-tool-runner.ts (node:vm must not be bundled)
//   "dynamic"          TODO stub: Dynamic Worker Loader, if the account moves to Workers Paid
//
// ---------------------------------------------------------------------------------------------
// CPU cost (measured 2026-12-03, Node 22.18 / V8 12.4, Apple Silicon Mac, process TZ=UTC; main-
// thread ms; test/tool-runner-cpu.test.ts prints the table again on every run with --silent=false).
// Workers run V8 too, so this is the right order of magnitude, not a Cloudflare figure. Free plan
// limit: 10 ms CPU per request.
//
//   once per isolate: wasm compile ~1-4 ms (at upload in a Worker), first call on a new runner
//   19-48 ms (instantiate + V8 compiling the wasm functions lazily as they first run + harness)
//   harness alone on a new context (QuickJS parse + setup): ~1 ms of the ~2.5 ms tiny-tools call
//
//   Sidekick        tools.js KB  first cold ms  cold ms  warm context ms  warm run ms
//   alarm                    69           10.6      6.8             0.20         0.13
//   care-reminders          106            8.3      7.0             0.45         0.28
//   grocery                  90            8.4      6.1             0.14         0.21
//   hydration                73            5.7      5.3             0.22         0.14
//   money                    59            4.4      4.5             0.09         0.11
//   progress                 84            5.5      5.5             0.09         0.10
//   recipes                  74            5.2      5.4             0.08         0.17
//   reminder-test           110            7.1      6.8             0.12         0.18
//   reminders               111            7.0      7.7             0.09         0.14
//   soundboard               59            4.2      4.0             0.05         0.07
//   split-bills             108            7.3      7.1             0.29         0.18
//   timer                    97            6.3      6.1             0.12         0.22
//   todo                    110            7.1      6.9             0.12         0.13
//   voice-notes              56            4.3      4.1             0.06         0.07
//   (first cold: a Sidekick's first context in the isolate; cold: a new person once warm;
//    warm: the cached context. Records: those after each golden case's writes.)
//
//   Many records (copies of each golden case's records; context ms / handler ms, quiet machine):
//   300 records: most under 15 ms; alarm ~30-90, care-reminders ~110, split-bills ~330 (context)
//   2,000 records: split-bills context 1.8 s (5,858 ticks), alarm 340 ms, care-reminders 120 ms,
//   recipes 67 ms, timer 52 ms; the rest 7-32 ms. Real staging data is far smaller.
//
// Reading: a cold call is 4-8 ms, almost all of it QuickJS parsing tools.js (~45 us per KB);
// warm calls are under 0.5 ms. The first call in a new isolate is 2-5x the 10 ms limit, and a
// person with hundreds of records in alarm, care-reminders or split-bills is over it even warm. So:
//   - done: the QuickJS module is made once per isolate (createToolRunner keeps one runner)
//   - done: evaluated contexts are cached per isolate, keyed by (scope, time zone, locale,
//     tools.js text), LRU of CONTEXT_CACHE_SIZE; the scope (the caller passes the user id) keeps one
//     person's leftovers in tools.js globals away from another person
//   - done: one Intl formatter per (class, locales, options) on the host; offsets memoised
//   - idea: a minified tools.js stored next to tools.js at publish time (bundle step): measured
//     -25% parse time (reminders 5.3 -> 4.0 ms, todo 5.5 -> 4.4 ms); QuickJS's strip flag gains ~0
//   - idea: start the QuickJS module (and run the harness once) at global scope, so the lazy wasm
//     compile lands in the Worker's startup budget instead of the first request; needs checking
//     that the instantiate promise settles during startup on workerd
//   - not possible: QuickJS bytecode or heap snapshots (quickjs-emscripten 0.32 compiles to
//     bytecode but cannot serialise or run it)
// ---------------------------------------------------------------------------------------------

import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSWASMModule,
} from "quickjs-emscripten-core";
import releaseVariant from "@jitl/quickjs-wasmfile-release-sync";
import { answerIntlRequest, BRIDGE_SOURCE, HARNESS_SOURCE, hostOffsetMinutes } from "./tool-runner-harness";

export { answerIntlRequest, BRIDGE_SOURCE, HARNESS_SOURCE, hostOffsetMinutes };

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type ToolRecord = { key: string; value: Json };

export type ToolOp = { op: "set"; key: string; value: Json } | { op: "delete"; key: string };

// What a handler gave back, read with the rules of SidekickToolsEngine.result(from:)
export type HandlerReply =
  | { outcome: "changes"; ops: ToolOp[]; text: string; at?: string; allDay?: boolean }
  | { outcome: "refused"; reason: string; text: string; at?: string; allDay?: boolean };

// scope: who the call is for (the user id). Evaluated tools.js contexts are reused only within
// one scope; without a scope every call gets a fresh context.
// randomSeed: tests only, makes Math.random repeatable so two runners can be compared.
export type RunOptions = { scope?: string; randomSeed?: number };

export interface ToolRunner {
  context(toolsText: string, records: ToolRecord[], now: Date | string, timeZone: string, locale: string, options?: RunOptions): Promise<Json>;
  run(toolsText: string, verb: string, input: Json, records: ToolRecord[], now: Date | string, timeZone: string, locale: string, options?: RunOptions): Promise<HandlerReply>;
}

export type ToolRunnerProblem =
  | "script-failed"
  | "no-tools"
  | "no-handler"
  | "handler-failed"
  | "bad-result"
  | "too-big"
  | "timeout"
  | "out-of-memory"
  | "bad-time-zone"
  | "bad-locale"
  | "not-available";

export class ToolRunnerError extends Error {
  readonly problem: ToolRunnerProblem;

  constructor(problem: ToolRunnerProblem, message: string) {
    super(message);
    this.name = "ToolRunnerError";
    this.problem = problem;
  }
}

/* ---------- Limits ---------- */

export const MAX_REPLY_BYTES = 1024 * 1024;
export const MAX_OPS = 100;
export const MAX_VALUE_BYTES = 64 * 1024;
const MEMORY_LIMIT_BYTES = 64 * 1024 * 1024;
// Small enough that QuickJS reports deep recursion itself before the Worker's own stack runs out
const STACK_LIMIT_BYTES = 64 * 1024;
// Wall budget per evaluation (plan 4.2: 2 s). In a Worker the clock does not move while code runs,
// so there the tick budget is what stops a loop; in Node (tests) both apply.
const WALL_BUDGET_MS = 2000;
// QuickJS calls the interrupt handler every so many interpreter steps ("ticks"). Measured warm:
// 0.02 ms per tick for an empty loop, 0.2 ms for a counting or calling loop, ~5 ms for a loop
// building objects (native work does not tick); real tools.js runs at 0.3-1 ms per tick. 2,500
// ticks stops an empty loop at ~50 ms (plan 6.2: CPU 50 ms) and lets real work run 0.75-2.5 s,
// past the free plan's 10 ms anyway, where Cloudflare's own limit ends the request first.
// test/tool-runner-cpu.test.ts checks real Sidekicks with 300 records use under a quarter of it.
export const TICK_BUDGET = 2500;
const CONTEXT_CACHE_SIZE = 6;

/* ---------- Shared steps ---------- */

const textEncoder = new TextEncoder();

function utf8Length(text: string): number {
  return textEncoder.encode(text).length;
}

export function formatNow(now: Date | string): string {
  const date = typeof now === "string" ? new Date(now) : now;
  if (Number.isNaN(date.getTime())) {
    throw new ToolRunnerError("bad-result", "now is not a date");
  }
  return date.toISOString();
}

// The zone and locale must be ones the host's Intl knows; checked before any code runs
export function checkZoneAndLocale(timeZone: string, locale: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    throw new ToolRunnerError("bad-time-zone", `unknown time zone ${JSON.stringify(timeZone)}`);
  }
  try {
    const canonical = Intl.getCanonicalLocales(locale);
    if (canonical.length !== 1) {
      throw new RangeError("one locale");
    }
  } catch {
    throw new ToolRunnerError("bad-locale", `unknown locale ${JSON.stringify(locale)}`);
  }
}

function parseReplyText(replyText: string, what: string): Record<string, Json> {
  if (utf8Length(replyText) > MAX_REPLY_BYTES) {
    throw new ToolRunnerError("too-big", `${what} gave more than ${MAX_REPLY_BYTES} bytes`);
  }
  let reply: Json;
  try {
    reply = JSON.parse(replyText) as Json;
  } catch {
    throw new ToolRunnerError("bad-result", `${what} gave no JSON`);
  }
  if (reply === null || typeof reply !== "object" || Array.isArray(reply)) {
    throw new ToolRunnerError("bad-result", `${what} gave no JSON object`);
  }
  return reply;
}

function throwBridgeProblems(reply: Record<string, Json>): void {
  if (typeof reply.midasNoHandler === "string") {
    throw new ToolRunnerError("no-handler", `no handler ${reply.midasNoHandler}`);
  }
  if (typeof reply.midasError === "string") {
    // QuickJS's out-of-memory error can be caught by the bridge's try; it is still a memory stop
    if (/out of memory/i.test(reply.midasError)) {
      throw new ToolRunnerError("out-of-memory", "tools.js ran out of memory");
    }
    throw new ToolRunnerError("handler-failed", reply.midasError);
  }
}

// context(): the summary the model sees
export function readContextReply(replyText: string): Json {
  const reply = parseReplyText(replyText, "context");
  throwBridgeProblems(reply);
  return reply;
}

function readOp(opValue: Json, verb: string): ToolOp {
  if (opValue === null || typeof opValue !== "object" || Array.isArray(opValue)) {
    throw new ToolRunnerError("bad-result", `${verb} gave an op that is not an object`);
  }
  const key = opValue.key;
  if (typeof key !== "string" || key.length === 0) {
    throw new ToolRunnerError("bad-result", `${verb} gave an op without a key`);
  }
  if (opValue.op === "delete") {
    return { op: "delete", key };
  }
  if (opValue.op !== "set") {
    throw new ToolRunnerError("bad-result", `${verb} gave an op that is neither set nor delete`);
  }
  const value = opValue.value;
  if (value === undefined || value === null) {
    throw new ToolRunnerError("bad-result", `${verb} set ${key} without a value`);
  }
  if (utf8Length(JSON.stringify(value)) > MAX_VALUE_BYTES) {
    throw new ToolRunnerError("too-big", `${verb} set ${key} to more than ${MAX_VALUE_BYTES} bytes`);
  }
  return { op: "set", key, value };
}

// A handler's reply, read as SidekickToolsEngine.result(from:) reads it, plus the output caps
export function readHandlerReply(replyText: string, verb: string): HandlerReply {
  const reply = parseReplyText(replyText, verb);
  throwBridgeProblems(reply);
  const resultPart = reply.result;
  const resultObject = resultPart !== null && typeof resultPart === "object" && !Array.isArray(resultPart) ? resultPart : null;
  if (resultObject === null || typeof resultObject.text !== "string") {
    throw new ToolRunnerError("bad-result", `${verb} gave no result.text`);
  }
  const text = resultObject.text;
  const at = typeof resultObject.at === "string" ? resultObject.at : undefined;
  const allDay = typeof resultObject.allDay === "boolean" ? resultObject.allDay : undefined;
  const timing: { at?: string; allDay?: boolean } = {};
  if (at !== undefined) {
    timing.at = at;
  }
  if (allDay !== undefined) {
    timing.allDay = allDay;
  }
  if (typeof reply.refused === "string") {
    return { outcome: "refused", reason: reply.refused, text, ...timing };
  }
  const opValues = reply.ops;
  if (!Array.isArray(opValues)) {
    throw new ToolRunnerError("bad-result", `${verb} gave neither ops nor refused`);
  }
  if (opValues.length > MAX_OPS) {
    throw new ToolRunnerError("too-big", `${verb} gave more than ${MAX_OPS} ops`);
  }
  const ops: ToolOp[] = [];
  for (const opValue of opValues) {
    ops.push(readOp(opValue, verb));
  }
  return { outcome: "changes", ops, text, ...timing };
}

/* ---------- QuickJS ---------- */

type Budget = { deadline: number; ticks: number; interrupted: boolean };

type LoadedTools = {
  cacheKey: string;
  runtime: QuickJSRuntime;
  context: QuickJSContext;
  budget: Budget;
};

export type QuickJsRunnerOptions = {
  // The QuickJS wasm, compiled. In the Worker it is the bundled module (tool-runner-wasm.ts);
  // in tests it is compiled from the file in node_modules.
  loadWasmModule: () => Promise<WebAssembly.Module>;
  cacheSize?: number;
  tickBudget?: number;
  wallBudgetMs?: number;
};

function startBudget(budget: Budget, wallBudgetMs: number): void {
  budget.deadline = Date.now() + wallBudgetMs;
  budget.ticks = 0;
  budget.interrupted = false;
}

function describeQuickJsError(context: QuickJSContext, errorHandle: QuickJSHandle): string {
  const dumped = context.dump(errorHandle) as unknown;
  if (dumped !== null && typeof dumped === "object") {
    const errorObject = dumped as { name?: unknown; message?: unknown };
    return `${String(errorObject.name ?? "Error")}: ${String(errorObject.message ?? "")}`;
  }
  return String(dumped);
}

export class QuickJsRunner implements ToolRunner {
  private readonly options: QuickJsRunnerOptions;
  private modulePromise: Promise<QuickJSWASMModule> | null = null;
  // Most recently used last
  private readonly cache: LoadedTools[] = [];
  // Interrupt ticks the last bridge call used (for the CPU report and tests)
  lastCallTicks = 0;

  constructor(options: QuickJsRunnerOptions) {
    this.options = options;
  }

  async context(toolsText: string, records: ToolRecord[], now: Date | string, timeZone: string, locale: string, options: RunOptions = {}): Promise<Json> {
    return this.callBridge(toolsText, "midasContext", [JSON.stringify(records), formatNow(now)], now, timeZone, locale, options, readContextReply);
  }

  async run(toolsText: string, verb: string, input: Json, records: ToolRecord[], now: Date | string, timeZone: string, locale: string, options: RunOptions = {}): Promise<HandlerReply> {
    const bridgeArguments = [verb, JSON.stringify(input), JSON.stringify(records), formatNow(now)];
    function readReplyOfVerb(replyText: string): HandlerReply {
      return readHandlerReply(replyText, verb);
    }
    return this.callBridge(toolsText, "midasRunHandler", bridgeArguments, now, timeZone, locale, options, readReplyOfVerb);
  }

  // The QuickJS module, made once per isolate. A wasm trap (the Worker's own stack ran out inside
  // QuickJS) leaves it unusable, so then it is dropped and made again on the next call.
  private quickJs(): Promise<QuickJSWASMModule> {
    if (this.modulePromise === null) {
      this.modulePromise = this.makeQuickJs();
    }
    return this.modulePromise;
  }

  private async makeQuickJs(): Promise<QuickJSWASMModule> {
    const wasmModule = await this.options.loadWasmModule();
    const variant = newVariant(releaseVariant, { wasmModule });
    return newQuickJSWASMModuleFromVariant(variant);
  }

  private dropEverything(): void {
    // The wasm memory may be in any state after a trap: nothing in it is disposed, all is dropped
    this.cache.length = 0;
    this.modulePromise = null;
  }

  // Loads (or reuses) the context, calls one bridge entry and reads its reply. A context that
  // failed in any way, out of memory included, is never reused.
  private async callBridge<T>(toolsText: string, entryName: string, bridgeArguments: string[], now: Date | string, timeZone: string, locale: string, options: RunOptions, readReply: (replyText: string) => T): Promise<T> {
    checkZoneAndLocale(timeZone, locale);
    const nowText = formatNow(now);
    const quickJs = await this.quickJs();
    const loaded = this.loadedTools(quickJs, toolsText, timeZone, locale, nowText, options);
    try {
      this.configure(loaded, timeZone, locale, nowText, options);
      const reply = readReply(this.callGlobal(loaded, entryName, bridgeArguments));
      if (options.scope === undefined) {
        this.dispose(loaded);
      }
      return reply;
    } catch (error) {
      this.forget(loaded);
      throw error;
    }
  }

  private cacheKeyFor(toolsText: string, timeZone: string, locale: string, options: RunOptions): string | null {
    if (options.scope === undefined) {
      return null;
    }
    return [options.scope, timeZone, locale, toolsText].join("\n");
  }

  private loadedTools(quickJs: QuickJSWASMModule, toolsText: string, timeZone: string, locale: string, nowText: string, options: RunOptions): LoadedTools {
    const cacheKey = this.cacheKeyFor(toolsText, timeZone, locale, options);
    if (cacheKey !== null) {
      const index = this.cache.findIndex(function matchesKey(entry) {
        return entry.cacheKey === cacheKey;
      });
      if (index >= 0) {
        const [hit] = this.cache.splice(index, 1);
        this.cache.push(hit);
        return hit;
      }
    }
    const loaded = this.loadTools(quickJs, toolsText, timeZone, locale, nowText, options, cacheKey ?? "");
    if (cacheKey !== null) {
      this.cache.push(loaded);
      const limit = this.options.cacheSize ?? CONTEXT_CACHE_SIZE;
      while (this.cache.length > limit) {
        const oldest = this.cache.shift();
        if (oldest !== undefined) {
          this.dispose(oldest);
        }
      }
    }
    return loaded;
  }

  private loadTools(quickJs: QuickJSWASMModule, toolsText: string, timeZone: string, locale: string, nowText: string, options: RunOptions, cacheKey: string): LoadedTools {
    const runtime = quickJs.newRuntime();
    runtime.setMemoryLimit(MEMORY_LIMIT_BYTES);
    runtime.setMaxStackSize(STACK_LIMIT_BYTES);
    const budget: Budget = { deadline: 0, ticks: 0, interrupted: false };
    const tickBudget = this.options.tickBudget ?? TICK_BUDGET;
    runtime.setInterruptHandler(function stopWhenOverBudget() {
      budget.ticks += 1;
      if (budget.ticks > tickBudget || Date.now() > budget.deadline) {
        budget.interrupted = true;
        return true;
      }
      return false;
    });
    const context = runtime.newContext();
    const loaded: LoadedTools = { cacheKey, runtime, context, budget };
    try {
      this.installHostFunctions(context);
      this.evaluate(loaded, HARNESS_SOURCE, "midas-harness.js", "script-failed");
      this.configure(loaded, timeZone, locale, nowText, options);
      this.evaluate(loaded, toolsText, "tools.js", "script-failed");
      this.evaluate(loaded, BRIDGE_SOURCE, "midas-bridge.js", "script-failed");
      const hasTools = this.callGlobal(loaded, "midasHasTools", []);
      if (hasTools !== "true") {
        throw new ToolRunnerError("no-tools", "tools.js sets no MidasSidekickTools with context and handlers");
      }
    } catch (error) {
      this.forget(loaded);
      throw error;
    }
    return loaded;
  }

  private installHostFunctions(context: QuickJSContext): void {
    const offsetFunction = context.newFunction("__midasHostOffset", function answerOffset(zoneHandle, timeHandle) {
      const minutes = hostOffsetMinutes(context.getString(zoneHandle), context.getNumber(timeHandle));
      return context.newNumber(minutes);
    });
    context.setProp(context.global, "__midasHostOffset", offsetFunction);
    offsetFunction.dispose();
    const intlFunction = context.newFunction("__midasHostIntl", function answerIntl(requestHandle) {
      return context.newString(answerIntlRequest(context.getString(requestHandle)));
    });
    context.setProp(context.global, "__midasHostIntl", intlFunction);
    intlFunction.dispose();
  }

  private configure(loaded: LoadedTools, timeZone: string, locale: string, nowText: string, options: RunOptions): void {
    const seedText = options.randomSeed === undefined ? "undefined" : String(Math.trunc(options.randomSeed));
    const call = `midasConfigure(${JSON.stringify(timeZone)}, ${JSON.stringify(locale)}, ${JSON.stringify(nowText)}, ${seedText})`;
    this.evaluate(loaded, call, "midas-configure.js", "script-failed");
  }

  // Runs code with the budget; turns QuickJS failures into ToolRunnerErrors
  private evaluate(loaded: LoadedTools, code: string, fileName: string, problem: ToolRunnerProblem): void {
    const { context, budget } = loaded;
    startBudget(budget, this.options.wallBudgetMs ?? WALL_BUDGET_MS);
    const result = this.guardWasm(function evaluateCode() {
      return context.evalCode(code, fileName);
    });
    if (result.error) {
      const message = describeQuickJsError(context, result.error);
      result.error.dispose();
      throw this.problemFor(loaded, message, problem);
    }
    result.value.dispose();
  }

  // Calls a bridge function with string arguments; its result is JSON text
  private callGlobal(loaded: LoadedTools, functionName: string, stringArguments: string[]): string {
    const { context, budget } = loaded;
    const functionHandle = context.getProp(context.global, functionName);
    const argumentHandles: QuickJSHandle[] = [];
    for (const text of stringArguments) {
      argumentHandles.push(context.newString(text));
    }
    startBudget(budget, this.options.wallBudgetMs ?? WALL_BUDGET_MS);
    try {
      const result = this.guardWasm(function callBridgeFunction() {
        return context.callFunction(functionHandle, context.undefined, ...argumentHandles);
      });
      if (result.error) {
        const message = describeQuickJsError(context, result.error);
        result.error.dispose();
        throw this.problemFor(loaded, message, "handler-failed");
      }
      this.lastCallTicks = budget.ticks;
      const replyHandle = result.value;
      const replyType = context.typeof(replyHandle);
      const replyText = replyType === "string" ? context.getString(replyHandle) : String(context.dump(replyHandle));
      replyHandle.dispose();
      return replyText;
    } finally {
      for (const handle of argumentHandles) {
        handle.dispose();
      }
      functionHandle.dispose();
    }
  }

  // A host-side exception from inside the wasm (stack overflow in V8) means QuickJS's state is
  // unknown: everything made from this module is dropped.
  private guardWasm<T>(step: () => T): T {
    try {
      return step();
    } catch (error) {
      this.dropEverything();
      const message = error instanceof Error ? error.message : String(error);
      throw new ToolRunnerError("script-failed", `the sandbox stopped: ${message}`);
    }
  }

  private problemFor(loaded: LoadedTools, message: string, problem: ToolRunnerProblem): ToolRunnerError {
    if (loaded.budget.interrupted) {
      return new ToolRunnerError("timeout", "tools.js ran past its time budget");
    }
    if (/out of memory/i.test(message)) {
      return new ToolRunnerError("out-of-memory", "tools.js ran out of memory");
    }
    return new ToolRunnerError(problem, message);
  }

  // After any failure the context is not reused
  private forget(loaded: LoadedTools): void {
    const index = this.cache.indexOf(loaded);
    if (index >= 0) {
      this.cache.splice(index, 1);
    }
    this.dispose(loaded);
  }

  private dispose(loaded: LoadedTools): void {
    if (this.modulePromise === null) {
      // dropped after a trap: freeing into that wasm memory is not safe
      return;
    }
    try {
      if (loaded.context.alive) {
        loaded.context.dispose();
      }
      if (loaded.runtime.alive) {
        loaded.runtime.dispose();
      }
    } catch {
      this.dropEverything();
    }
  }
}

/* ---------- Choosing a runner ---------- */

// TODO(dynamic): Dynamic Worker Loader runner, for when the account is on Workers Paid (plan
// section 6.2 and VERIFY FIXES 16): env.LOADER.get(sha256(tools.js + harness version), () => ({
// compatibilityDate, mainModule: "harness.js", modules: { "harness.js": HARNESS + BRIDGE,
// "tools.js": { cjs: toolsText } }, env: {}, globalOutbound: null, limits: { cpuMs: 50,
// subRequests: 0 } })), 2 s wall limit with Promise.race. Until then it refuses every call.
export class DynamicWorkerRunner implements ToolRunner {
  async context(): Promise<Json> {
    throw new ToolRunnerError("not-available", "TOOL_RUNNER dynamic is not built yet (needs Workers Paid)");
  }

  async run(): Promise<HandlerReply> {
    throw new ToolRunnerError("not-available", "TOOL_RUNNER dynamic is not built yet (needs Workers Paid)");
  }
}

async function loadBundledQuickJsWasm(): Promise<WebAssembly.Module> {
  // Imported only when first needed, so tests that never run QuickJS from the bundle never load
  // the .wasm import (Node cannot import it; wrangler bundles it as a compiled module).
  const bundled = await import("./tool-runner-wasm");
  return bundled.default;
}

let isolateQuickJsRunner: QuickJsRunner | null = null;

// One runner per isolate, so its QuickJS module and cached contexts outlive a request
function sharedQuickJsRunner(): QuickJsRunner {
  if (isolateQuickJsRunner === null) {
    isolateQuickJsRunner = new QuickJsRunner({ loadWasmModule: loadBundledQuickJsWasm });
  }
  return isolateQuickJsRunner;
}

export function createToolRunner(env: { TOOL_RUNNER?: string }): ToolRunner {
  const choice = env.TOOL_RUNNER ?? "quickjs";
  if (choice === "quickjs") {
    return sharedQuickJsRunner();
  }
  if (choice === "dynamic") {
    return new DynamicWorkerRunner();
  }
  throw new ToolRunnerError("not-available", `unknown TOOL_RUNNER ${JSON.stringify(choice)}`);
}
