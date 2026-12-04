import vm from "node:vm";
import type { HandlerReply, Json, ToolRecord, ToolRunner } from "../../src/connector-types";

// A test stand-in for the connector's sandbox runner (Sidekicks in Claude, founder 2026-12-03):
// runs a Sidekick's tools.js in a fresh node:vm context with no network and no store, as the
// deploy gate's loadToolsScript does, and crosses everything as JSON text like the phone's bridge
// (SidekickToolsEngine.bridgeSource). It does not shift the clock into the person's time zone
// (that is the real runner's job, task B); it records each call so tests can see what was passed.

const BRIDGE_SOURCE = `
function midasRunHandler(verb, inputText, recordsText, now) {
  var handler = MidasSidekickTools.handlers[verb];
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

const RUN_TIMEOUT_MS = 1000;

export type RunnerCall = { kind: "run" | "context"; verb: string | null; records: ToolRecord[]; now: string; timeZone: string; locale: string; input: Record<string, unknown> | null };

type BridgeFunction = (...bridgeArguments: string[]) => string;

function loadContext(toolsText: string): vm.Context {
  const sandbox = { console: { log() {}, warn() {}, error() {} } };
  vm.createContext(sandbox);
  vm.runInContext(`${toolsText}\n;${BRIDGE_SOURCE}`, sandbox, { timeout: RUN_TIMEOUT_MS });
  return sandbox;
}

function bridgeFunction(context: vm.Context, name: string): BridgeFunction {
  return (context as Record<string, unknown>)[name] as BridgeFunction;
}

export function makeVmRunner() {
  const calls: RunnerCall[] = [];
  const contextsByText = new Map<string, vm.Context>();

  function contextFor(toolsText: string): vm.Context {
    const cached = contextsByText.get(toolsText);
    if (cached !== undefined) {
      return cached;
    }
    const loaded = loadContext(toolsText);
    contextsByText.set(toolsText, loaded);
    return loaded;
  }

  async function runContext(toolsText: string, records: ToolRecord[], now: string, timeZone: string, locale: string): Promise<Json> {
    calls.push({ kind: "context", verb: null, records, now, timeZone, locale, input: null });
    const midasContext = bridgeFunction(contextFor(toolsText), "midasContext");
    const replyText = midasContext(JSON.stringify(records), now);
    return JSON.parse(replyText) as Json;
  }

  async function runHandler(toolsText: string, verb: string, input: Record<string, unknown>, records: ToolRecord[], now: string, timeZone: string, locale: string): Promise<HandlerReply> {
    calls.push({ kind: "run", verb, records, now, timeZone, locale, input });
    const midasRunHandler = bridgeFunction(contextFor(toolsText), "midasRunHandler");
    const replyText = midasRunHandler(verb, JSON.stringify(input), JSON.stringify(records), now);
    return JSON.parse(replyText) as HandlerReply;
  }

  const runner: ToolRunner = { context: runContext, run: runHandler };
  return { runner, calls };
}
