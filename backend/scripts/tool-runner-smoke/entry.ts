// A tiny Worker for scripts/tool-runner-smoke/run.mjs: runs the production tool runner (QuickJS
// from the bundled wasm) inside local workerd, the place where wasm loading can differ from Node.
import { createToolRunner, ToolRunnerError } from "../../src/tool-runner";

const TOOLS = `
var MidasSidekickTools = {
  context: function (records, now) {
    return {
      wall: new Date(2026, 11, 3, 7, 0).toString(),
      hourAtNow: new Date(now).getHours(),
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      timeText: new Date(now).toLocaleTimeString(),
      number: (1234567.5).toLocaleString(),
      fetchType: typeof fetch
    };
  },
  handlers: {
    spin: function () { while (true) {} },
    grab: function () { fetch('https://example.com/'); return { ops: [], result: { text: 'sent' } }; }
  }
};
`;

async function answer(work: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json({ value: await work() });
  } catch (error) {
    const problem = error instanceof ToolRunnerError ? error.problem : "other";
    return Response.json({ problem, message: error instanceof Error ? error.message : String(error) });
  }
}

export default {
  async fetch(request: Request, env: { TOOL_RUNNER?: string }): Promise<Response> {
    const runner = createToolRunner(env);
    const path = new URL(request.url).pathname;
    if (path === "/spin") {
      return answer(function spin() {
        return runner.run(TOOLS, "spin", {}, [], new Date(), "UTC", "en-US");
      });
    }
    if (path === "/grab") {
      return answer(function grab() {
        return runner.run(TOOLS, "grab", {}, [], new Date(), "UTC", "en-US");
      });
    }
    return answer(function context() {
      return runner.context(TOOLS, [], "2026-12-03T17:00:00.000Z", "Asia/Kolkata", "en-IN", { scope: "smoke" });
    });
  },
};
