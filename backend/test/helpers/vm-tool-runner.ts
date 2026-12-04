// VmRunner: the test-only ToolRunner (Sidekicks in Claude, founder 2026-12-03; plan VERIFY FIXES
// 17: node:vm must not be bundled into the Worker, so it lives here, not in src/). It loads
// tools.js the way backend/scripts/bundle-tools.mjs loadToolsScript does (a fresh vm context with
// a silent console, a timeout) and runs the same harness and bridge as QuickJsRunner, so the two
// can be compared. node:vm is not a security boundary; the escape tests use QuickJsRunner.
import vm from "node:vm";
import { readFileSync } from "node:fs";
import {
  answerIntlRequest,
  BRIDGE_SOURCE,
  checkZoneAndLocale,
  formatNow,
  HARNESS_SOURCE,
  hostOffsetMinutes,
  QuickJsRunner,
  readContextReply,
  readHandlerReply,
  ToolRunnerError,
  type HandlerReply,
  type Json,
  type RunOptions,
  type ToolRecord,
  type ToolRunner,
} from "../../src/tool-runner";

const VM_TIMEOUT_MS = 2000;

type BridgeCall = { entryName: string; bridgeArguments: string[] };

export class VmRunner implements ToolRunner {
  async context(toolsText: string, records: ToolRecord[], now: Date | string, timeZone: string, locale: string, options: RunOptions = {}): Promise<Json> {
    const call = { entryName: "midasContext", bridgeArguments: [JSON.stringify(records), formatNow(now)] };
    return readContextReply(runInFreshContext(toolsText, call, now, timeZone, locale, options));
  }

  async run(toolsText: string, verb: string, input: Json, records: ToolRecord[], now: Date | string, timeZone: string, locale: string, options: RunOptions = {}): Promise<HandlerReply> {
    const call = { entryName: "midasRunHandler", bridgeArguments: [verb, JSON.stringify(input), JSON.stringify(records), formatNow(now)] };
    return readHandlerReply(runInFreshContext(toolsText, call, now, timeZone, locale, options), verb);
  }
}

function runScript(code: string, sandbox: vm.Context, fileName: string): unknown {
  try {
    return vm.runInContext(code, sandbox, { timeout: VM_TIMEOUT_MS, filename: fileName });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/timed out/i.test(message)) {
      throw new ToolRunnerError("timeout", "tools.js ran past its time budget");
    }
    throw new ToolRunnerError(fileName === "midas-bridge-call.js" ? "handler-failed" : "script-failed", message);
  }
}

function runInFreshContext(toolsText: string, call: BridgeCall, now: Date | string, timeZone: string, locale: string, options: RunOptions): string {
  checkZoneAndLocale(timeZone, locale);
  const nowText = formatNow(now);
  const sandbox: Record<string, unknown> = {
    console: { log() {}, warn() {}, error() {} },
    __midasHostOffset: hostOffsetMinutes,
    __midasHostIntl: answerIntlRequest,
  };
  vm.createContext(sandbox);
  const seedText = options.randomSeed === undefined ? "undefined" : String(Math.trunc(options.randomSeed));
  const configureCall = `midasConfigure(${JSON.stringify(timeZone)}, ${JSON.stringify(locale)}, ${JSON.stringify(nowText)}, ${seedText})`;
  runScript(HARNESS_SOURCE, sandbox, "midas-harness.js");
  runScript(configureCall, sandbox, "midas-configure.js");
  runScript(toolsText, sandbox, "tools.js");
  runScript(BRIDGE_SOURCE, sandbox, "midas-bridge.js");
  if (runScript("midasHasTools()", sandbox, "midas-has-tools.js") !== true) {
    throw new ToolRunnerError("no-tools", "tools.js sets no MidasSidekickTools with context and handlers");
  }
  sandbox.__midasCallArguments = call.bridgeArguments;
  const reply = runScript(`${call.entryName}.apply(null, __midasCallArguments)`, sandbox, "midas-bridge-call.js");
  return String(reply);
}

const QUICKJS_WASM_URL = new URL("../../node_modules/@jitl/quickjs-wasmfile-release-sync/dist/emscripten-module.wasm", import.meta.url);

// The wasm compiled from node_modules, as the Worker gets it from the bundle
export async function loadQuickJsWasmFromDisk(): Promise<WebAssembly.Module> {
  return new WebAssembly.Module(readFileSync(QUICKJS_WASM_URL));
}

export function newTestQuickJsRunner(overrides: { tickBudget?: number; wallBudgetMs?: number; cacheSize?: number } = {}): QuickJsRunner {
  return new QuickJsRunner({ loadWasmModule: loadQuickJsWasmFromDisk, ...overrides });
}
