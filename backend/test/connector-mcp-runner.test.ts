import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleMcp } from "../src/connector-mcp";
import { isGrantLive } from "../src/connector-grants";
import { runAction } from "../src/connector-run";
import { createToolRunner } from "../src/tool-runner";
import { makeConnectorEnv, makeExecutionContext, toolAnswer, toolCallRequest } from "./helpers/mcp-client";

// Sidekicks in Claude (founder, 2026-12-03; lead note on agent B's runner, 2026-12-03): the shared
// runner gets { scope: userId } on every call, and a ToolRunnerError reaches Claude in plain words
// with only a short code in the audit row.

vi.mock("../src/connector-grants", () => ({ isGrantLive: vi.fn() }));
vi.mock("../src/connector-run", () => ({ listSidekicks: vi.fn(), describeSidekick: vi.fn(), runAction: vi.fn() }));
vi.mock("../src/tool-runner", () => ({ createToolRunner: vi.fn() }));

const grantMock = vi.mocked(isGrantLive);
const runMock = vi.mocked(runAction);
const runnerMock = vi.mocked(createToolRunner);

let testDb: ReturnType<typeof makeConnectorEnv>["db"];
let env: ReturnType<typeof makeConnectorEnv>["env"];
let runnerCalls: unknown[][];

class FakeToolRunnerError extends Error {
  readonly problem: string;
  constructor(problem: string, message: string) {
    super(message);
    this.name = "ToolRunnerError";
    this.problem = problem;
  }
}

async function grantIsLive() {
  return true;
}

async function recordContext(...args: unknown[]) {
  runnerCalls.push(["context", ...args]);
  return {};
}

async function recordRun(...args: unknown[]) {
  runnerCalls.push(["run", ...args]);
  return { ops: [] };
}

function sharedRunner() {
  return { context: recordContext, run: recordRun };
}

// Calls the runner exactly as connector-run.ts does: context with 5 arguments, run with 7.
async function runLikeAgentC(input: { runner: { context: Function; run: Function } }) {
  await input.runner.context("tools", [], "2026-12-03T18:00:00.000Z", "Asia/Kolkata", "en-IN");
  await input.runner.run("tools", "add", { title: "Milk" }, [], "2026-12-03T18:00:00.000Z", "Asia/Kolkata", "en-IN");
  return { text: "Added", changed: 1 };
}

beforeEach(() => {
  const made = makeConnectorEnv();
  testDb = made.db;
  env = made.env;
  runnerCalls = [];
  grantMock.mockReset();
  grantMock.mockImplementation(grantIsLive);
  runMock.mockReset();
  runnerMock.mockReset();
  runnerMock.mockImplementation(sharedRunner as never);
});

async function callRun(userId: string) {
  const args = { sidekick: "reminders", action: "reminders.add", input: { title: "Milk" } };
  const response = await handleMcp(toolCallRequest("run_action", args), env as never, makeExecutionContext(), { userId, grantId: "grant-" + userId });
  return toolAnswer(response);
}

describe("the shared tool runner", () => {
  it("every context and run call carries the caller's user id as scope", async () => {
    runMock.mockImplementation(runLikeAgentC as never);
    await callRun("user-a");
    await callRun("user-b");

    expect(runnerCalls).toHaveLength(4);
    expect(runnerCalls[0]).toEqual(["context", "tools", [], "2026-12-03T18:00:00.000Z", "Asia/Kolkata", "en-IN", { scope: "user-a" }]);
    expect(runnerCalls[1]).toEqual(["run", "tools", "add", { title: "Milk" }, [], "2026-12-03T18:00:00.000Z", "Asia/Kolkata", "en-IN", { scope: "user-a" }]);
    expect(runnerCalls[2][6]).toEqual({ scope: "user-b" });
    expect(runnerCalls[3][8]).toEqual({ scope: "user-b" });
  });

  it("a runner timeout becomes plain words and a runner_ code in the audit row", async () => {
    async function timesOut(): Promise<never> {
      throw new FakeToolRunnerError("timeout", "ran over 2000 ms in tools.js line 40 with Pick up insulin");
    }
    runMock.mockImplementation(timesOut as never);
    const answer = await callRun("user-a");
    expect(answer.isError).toBe(true);
    expect(answer.text).toBe("Sidekick Took Too Long: try again, or ask for less at once.");
    const rows = testDb.query("SELECT outcome, reason FROM connector_calls");
    expect(rows).toEqual([{ outcome: "error", reason: "runner_timeout" }]);
    expect(JSON.stringify(testDb.query("SELECT * FROM connector_calls"))).not.toContain("insulin");
  });

  it("the runner not being available says so; any other error stays generic", async () => {
    async function notAvailable(): Promise<never> {
      throw new FakeToolRunnerError("not-available", "loader binding missing");
    }
    runMock.mockImplementation(notAvailable as never);
    const unavailable = await callRun("user-a");
    expect(unavailable.text).toBe("Sidekicks Unavailable: try again in a few minutes.");

    async function plainError(): Promise<never> {
      throw new Error("boom");
    }
    runMock.mockImplementation(plainError as never);
    const generic = await callRun("user-a");
    expect(generic.text).toBe("Midas Can't Do That Now: try again in a minute.");
    const reasons = testDb.query("SELECT reason FROM connector_calls ORDER BY created_at, reason");
    const reasonList = reasons.map(reasonOfRow);
    reasonList.sort();
    expect(reasonList).toEqual(["exception", "runner_not-available"]);
  });
});

function reasonOfRow(row: Record<string, unknown>): unknown {
  return row.reason;
}
