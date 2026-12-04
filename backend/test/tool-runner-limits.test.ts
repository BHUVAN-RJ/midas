// The production sandbox's walls (Sidekicks in Claude, founder 2026-12-03; plan section 6.2):
// tools.js gets no network and no host beyond formatting, cannot build code from strings, is
// stopped when it loops or eats memory, cannot pass more than the output caps, and one person's
// leftovers in tools.js globals never reach another person's call.
process.env.TZ = "UTC";

import { describe, expect, it } from "vitest";
import { newTestQuickJsRunner } from "./helpers/vm-tool-runner";
import {
  answerIntlRequest,
  createToolRunner,
  DynamicWorkerRunner,
  MAX_OPS,
  QuickJsRunner,
  ToolRunnerError,
  type ToolRunnerProblem,
} from "../src/tool-runner";

const NOW = "2026-12-03T17:00:00.000Z";
const LA = "America/Los_Angeles";

// A tools.js whose handlers are the given source text, keyed by verb
function toolsWith(handlerSources: Record<string, string>, topLevel = ""): string {
  const entries: string[] = [];
  for (const [verb, source] of Object.entries(handlerSources)) {
    entries.push(`${JSON.stringify(verb)}: ${source}`);
  }
  return `${topLevel}\nvar MidasSidekickTools = { context: function (records, now) { return { count: records.length, now: now }; }, handlers: { ${entries.join(",\n")} } };`;
}

function reply(text: string): string {
  return `{ ops: [], result: { text: ${text} } }`;
}

async function problemOf(attempt: Promise<unknown>): Promise<ToolRunnerProblem | "no error"> {
  try {
    await attempt;
    return "no error";
  } catch (error) {
    if (error instanceof ToolRunnerError) {
      return error.problem;
    }
    throw error;
  }
}

async function messageOf(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
    return "no error";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const runner = newTestQuickJsRunner();

describe("no network and nothing of the host", () => {
  const probeNames = ["fetch", "XMLHttpRequest", "WebSocket", "Request", "process", "require", "module", "importScripts",
    "WebAssembly", "navigator", "caches", "crypto", "setTimeout", "Deno", "Bun", "__midasHostIntl", "__midasHostOffset", "scriptArgs", "std", "os"];

  it("none of the host's globals exist in tools.js", async () => {
    const tools = toolsWith({
      probe: `function () { var found = []; var names = ${JSON.stringify(probeNames)}; for (var i = 0; i < names.length; i++) { if (typeof globalThis[names[i]] !== 'undefined') { found.push(names[i]); } } return { ops: [], result: { text: found.join(',') } }; }`,
    });
    const outcome = await runner.run(tools, "probe", {}, [], NOW, LA, "en-US");
    expect(outcome).toEqual({ outcome: "changes", ops: [], text: "" });
  });

  it("calling fetch fails inside the handler", async () => {
    const tools = toolsWith({ grab: `function () { fetch('https://example.com/'); return ${reply("'sent'")}; }` });
    const message = await messageOf(runner.run(tools, "grab", {}, [], NOW, LA, "en-US"));
    expect(message).toMatch(/fetch/);
    expect(await problemOf(runner.run(tools, "grab", {}, [], NOW, LA, "en-US"))).toBe("handler-failed");
  });

  it("a fetch hidden behind string building or the global object still finds nothing", async () => {
    const tools = toolsWith({
      sneak: `function () { var name = ['fe', 'tch'].join(''); var holder = (function () { return this; })() || globalThis; return ${reply("typeof holder[name] + '/' + typeof globalThis.constructor + '/' + Object.getOwnPropertyNames(globalThis).filter(function (n) { return /fetch|process|require|host/i.test(n); }).join(',')")}; }`,
    });
    const outcome = await runner.run(tools, "sneak", {}, [], NOW, LA, "en-US");
    expect(outcome.text).toBe("undefined/function/");
  });

  it("code from strings is refused: eval, Function and every function constructor", async () => {
    const attempts: Record<string, string> = {
      evalCall: "eval('1 + 1')",
      functionCall: "Function('return this')()",
      newFunction: "new Function('return 1')()",
      viaPrototype: "(function () {}).constructor('return globalThis')()",
      viaArray: "[].constructor.constructor('return 1')()",
      viaGenerator: "(function* () {}).constructor('yield 1')().next()",
      viaAsync: "(async function () {}).constructor('return 1')()",
    };
    for (const [verb, expression] of Object.entries(attempts)) {
      const tools = toolsWith({ [verb]: `function () { ${expression}; return ${reply("'ran'")}; }` });
      const message = await messageOf(runner.run(tools, verb, {}, [], NOW, LA, "en-US"));
      expect(message, verb).toMatch(/code from strings is not allowed/);
    }
  });

  it("an async handler gives no reply (no promise or import gets through)", async () => {
    const tools = toolsWith({ later: `async function () { await import('data:text/javascript,globalThis.x=1'); return ${reply("'later'")}; }` });
    expect(await problemOf(runner.run(tools, "later", {}, [], NOW, LA, "en-US"))).toBe("bad-result");
  });

  it("the formatting host answers only Intl and Date formatting", () => {
    const refused = [
      { kind: "constructor", method: "call", args: [] },
      { kind: "DateTimeFormat", method: "constructor", args: [] },
      { kind: "DateTimeFormat", method: "__proto__", args: [] },
      { kind: "Date", method: "setTime", args: [{ n: "0" }] },
      { kind: "Segmenter", method: "segment", args: [{ s: "a" }] },
    ];
    for (const request of refused) {
      const answer = JSON.parse(answerIntlRequest(JSON.stringify(request))) as { error?: { name: string } };
      expect(answer.error, JSON.stringify(request)).toBeDefined();
    }
    const tooBig = JSON.parse(answerIntlRequest("x".repeat(70 * 1024))) as { error?: { message: string } };
    expect(tooBig.error?.message).toMatch(/too big/);
    const allowed = JSON.parse(answerIntlRequest(JSON.stringify({ kind: "NumberFormat", method: "format", locales: "en-US", options: {}, args: [{ n: "1234.5" }] }))) as { value: string };
    expect(allowed.value).toBe("1,234.5");
  });
});

describe("time and memory budgets", () => {
  it("an endless loop in a handler is stopped, and the runner works after it", async () => {
    const tools = toolsWith({ spin: `function () { while (true) {} }`, ok: `function () { return ${reply("'fine'")}; }` });
    const started = Date.now();
    expect(await problemOf(runner.run(tools, "spin", {}, [], NOW, LA, "en-US"))).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(15000);
    const after = await runner.run(tools, "ok", {}, [], NOW, LA, "en-US");
    expect(after.text).toBe("fine");
  }, 30000);

  it("the tick budget alone stops a loop (in a Worker the clock does not move while code runs)", async () => {
    const ticksOnly = newTestQuickJsRunner({ wallBudgetMs: 1e9 });
    const tools = toolsWith({ spin: `function () { var n = 0; for (;;) { n += 1; } }` });
    const started = Date.now();
    expect(await problemOf(ticksOnly.run(tools, "spin", {}, [], NOW, LA, "en-US"))).toBe("timeout");
    expect(Date.now() - started).toBeLessThan(15000);
  }, 30000);

  it("an endless loop at the top of tools.js or in context() is stopped", async () => {
    const atLoad = toolsWith({}, "while (true) {}");
    expect(await problemOf(runner.context(atLoad, [], NOW, LA, "en-US"))).toBe("timeout");
    const inContext = "var MidasSidekickTools = { context: function () { for (;;) {} }, handlers: {} };";
    expect(await problemOf(runner.context(inContext, [], NOW, LA, "en-US"))).toBe("timeout");
  });

  it("eating memory stops at the limit", async () => {
    const tools = toolsWith({ hog: `function () { var kept = []; for (;;) { kept.push(new ArrayBuffer(1048576)); } }`, ok: `function () { return ${reply("'fine'")}; }` });
    expect(await problemOf(runner.run(tools, "hog", {}, [], NOW, LA, "en-US"))).toBe("out-of-memory");
    expect((await runner.run(tools, "ok", {}, [], NOW, LA, "en-US")).text).toBe("fine");
  }, 30000);

  it("deep recursion fails the call, not the runner", async () => {
    const tools = toolsWith({ deep: `function () { function down(n) { return down(n + 1) + 1; } down(0); return ${reply("'bottom'")}; }`, ok: `function () { return ${reply("'fine'")}; }` });
    expect(await problemOf(runner.run(tools, "deep", {}, [], NOW, LA, "en-US"))).toBe("handler-failed");
    expect((await runner.run(tools, "ok", {}, [], NOW, LA, "en-US")).text).toBe("fine");
  });

  it("a tools.js nested too deep to parse fails to load, and the runner recovers", async () => {
    const nested = `var deep = ${"[".repeat(60000)}${"]".repeat(60000)};\n` + toolsWith({ ok: `function () { return ${reply("'fine'")}; }` });
    expect(await problemOf(runner.context(nested, [], NOW, LA, "en-US"))).toBe("script-failed");
    const plain = toolsWith({ ok: `function () { return ${reply("'fine'")}; }` });
    expect((await runner.run(plain, "ok", {}, [], NOW, LA, "en-US")).text).toBe("fine");
  });
});

describe("output caps", () => {
  it(`more than ${MAX_OPS} ops is refused`, async () => {
    const tools = toolsWith({ many: `function (input) { var ops = []; for (var i = 0; i < input.count; i++) { ops.push({ op: 'set', key: 'item:' + i, value: { n: i } }); } return { ops: ops, result: { text: 'many' } }; }` });
    expect((await runner.run(tools, "many", { count: MAX_OPS }, [], NOW, LA, "en-US")).outcome).toBe("changes");
    expect(await problemOf(runner.run(tools, "many", { count: MAX_OPS + 1 }, [], NOW, LA, "en-US"))).toBe("too-big");
  });

  it("a value over 64 KB is refused", async () => {
    const tools = toolsWith({ fat: `function (input) { return { ops: [{ op: 'set', key: 'note:1', value: { text: 'x'.repeat(input.size) } }], result: { text: 'fat' } }; }` });
    expect((await runner.run(tools, "fat", { size: 60 * 1024 }, [], NOW, LA, "en-US")).outcome).toBe("changes");
    expect(await problemOf(runner.run(tools, "fat", { size: 65 * 1024 }, [], NOW, LA, "en-US"))).toBe("too-big");
  });

  it("a reply over 1 MB is refused, from a handler or from context()", async () => {
    const tools = toolsWith({ huge: `function () { return { ops: [], result: { text: 'y'.repeat(1100 * 1024) } }; }` });
    expect(await problemOf(runner.run(tools, "huge", {}, [], NOW, LA, "en-US"))).toBe("too-big");
    const bigContext = "var MidasSidekickTools = { context: function () { return { text: 'z'.repeat(1100 * 1024) }; }, handlers: {} };";
    expect(await problemOf(runner.context(bigContext, [], NOW, LA, "en-US"))).toBe("too-big");
  });
});

describe("reply rules (as SidekickToolsEngine.result(from:))", () => {
  const tools = toolsWith({
    refuse: `function () { return { refused: 'no-such-item', result: { text: 'Milk' } }; }`,
    timed: `function () { return { ops: [{ op: 'delete', key: 'item:1' }], result: { text: 'Call', at: '2026-12-04T01:00:00.000Z', allDay: false } }; }`,
    noText: `function () { return { ops: [] }; }`,
    noValue: `function () { return { ops: [{ op: 'set', key: 'item:1' }], result: { text: 'x' } }; }`,
    badOp: `function () { return { ops: [{ op: 'merge', key: 'item:1', value: {} }], result: { text: 'x' } }; }`,
    neither: `function () { return { result: { text: 'x' } }; }`,
    throws: `function () { throw new Error('broken handler'); }`,
  });

  it("reads refusals, ops, at and allDay", async () => {
    expect(await runner.run(tools, "refuse", {}, [], NOW, LA, "en-US")).toEqual({ outcome: "refused", reason: "no-such-item", text: "Milk" });
    expect(await runner.run(tools, "timed", {}, [], NOW, LA, "en-US")).toEqual({
      outcome: "changes", ops: [{ op: "delete", key: "item:1" }], text: "Call", at: "2026-12-04T01:00:00.000Z", allDay: false,
    });
  });

  it("refuses malformed replies and names the failure", async () => {
    expect(await problemOf(runner.run(tools, "noText", {}, [], NOW, LA, "en-US"))).toBe("bad-result");
    expect(await problemOf(runner.run(tools, "noValue", {}, [], NOW, LA, "en-US"))).toBe("bad-result");
    expect(await problemOf(runner.run(tools, "badOp", {}, [], NOW, LA, "en-US"))).toBe("bad-result");
    expect(await problemOf(runner.run(tools, "neither", {}, [], NOW, LA, "en-US"))).toBe("bad-result");
    expect(await problemOf(runner.run(tools, "throws", {}, [], NOW, LA, "en-US"))).toBe("handler-failed");
    expect(await problemOf(runner.run(tools, "missing", {}, [], NOW, LA, "en-US"))).toBe("no-handler");
    expect(await problemOf(runner.run(tools, "toString", {}, [], NOW, LA, "en-US"))).toBe("no-handler");
  });

  it("refuses a tools.js that does not load or sets no tools", async () => {
    expect(await problemOf(runner.context("var x = ;", [], NOW, LA, "en-US"))).toBe("script-failed");
    expect(await problemOf(runner.context("var Other = {};", [], NOW, LA, "en-US"))).toBe("no-tools");
  });

  it("refuses an unknown time zone or locale before running anything", async () => {
    expect(await problemOf(runner.context(tools, [], NOW, "Mars/Olympus", "en-US"))).toBe("bad-time-zone");
    expect(await problemOf(runner.context(tools, [], NOW, LA, "not a locale!"))).toBe("bad-locale");
  });

  it("gives handlers the records and now, and freezes the clock at now", async () => {
    const clockTools = toolsWith({ clock: `function (input, records, now) { return ${reply("now + '|' + new Date().toISOString() + '|' + Date.now() + '|' + records.length")}; }` });
    const outcome = await runner.run(clockTools, "clock", {}, [{ key: "a", value: 1 }, { key: "b", value: 2 }], new Date(NOW), LA, "en-US");
    expect(outcome.text).toBe(`${NOW}|${NOW}|${Date.parse(NOW)}|2`);
  });
});

describe("cached contexts stay with one person", () => {
  const tools = toolsWith({
    remember: `function (input) { globalThis.leftover = input.secret; return ${reply("'kept'")}; }`,
    recall: `function () { return ${reply("String(globalThis.leftover)")}; }`,
  });

  it("a global set in one scope is not seen in another, nor without a scope", async () => {
    const cached = newTestQuickJsRunner();
    await cached.run(tools, "remember", { secret: "alice's list" }, [], NOW, LA, "en-US", { scope: "user-alice" });
    expect((await cached.run(tools, "recall", {}, [], NOW, LA, "en-US", { scope: "user-bob" })).text).toBe("undefined");
    expect((await cached.run(tools, "recall", {}, [], NOW, LA, "en-US")).text).toBe("undefined");
    // the same person's context is reused (that is the cache working)
    expect((await cached.run(tools, "recall", {}, [], NOW, LA, "en-US", { scope: "user-alice" })).text).toBe("alice's list");
  });

  it("a different zone for the same person gets its own context", async () => {
    const cached = newTestQuickJsRunner();
    await cached.run(tools, "remember", { secret: "la" }, [], NOW, LA, "en-US", { scope: "user-alice" });
    expect((await cached.run(tools, "recall", {}, [], NOW, "Asia/Kolkata", "en-US", { scope: "user-alice" })).text).toBe("undefined");
  });

  it("the cache keeps at most its size and drops the oldest", async () => {
    const cached = newTestQuickJsRunner({ cacheSize: 2 });
    await cached.run(tools, "remember", { secret: "one" }, [], NOW, LA, "en-US", { scope: "u1" });
    await cached.run(tools, "remember", { secret: "two" }, [], NOW, LA, "en-US", { scope: "u2" });
    await cached.run(tools, "remember", { secret: "three" }, [], NOW, LA, "en-US", { scope: "u3" });
    expect((await cached.run(tools, "recall", {}, [], NOW, LA, "en-US", { scope: "u1" })).text).toBe("undefined");
    expect((await cached.run(tools, "recall", {}, [], NOW, LA, "en-US", { scope: "u3" })).text).toBe("three");
  });
});

describe("createToolRunner", () => {
  it("gives the QuickJS runner by default and for quickjs, one per isolate", () => {
    const byDefault = createToolRunner({});
    expect(byDefault).toBeInstanceOf(QuickJsRunner);
    expect(createToolRunner({ TOOL_RUNNER: "quickjs" })).toBe(byDefault);
  });

  it("the dynamic runner is a stub that refuses every call", async () => {
    const dynamic = createToolRunner({ TOOL_RUNNER: "dynamic" });
    expect(dynamic).toBeInstanceOf(DynamicWorkerRunner);
    expect(await problemOf(dynamic.context("", [], NOW, LA, "en-US"))).toBe("not-available");
    expect(await problemOf(dynamic.run("", "add", {}, [], NOW, LA, "en-US"))).toBe("not-available");
  });

  it("an unknown runner name is an error", () => {
    expect(function makeUnknown() {
      return createToolRunner({ TOOL_RUNNER: "v8" });
    }).toThrow(/unknown TOOL_RUNNER/);
  });
});
