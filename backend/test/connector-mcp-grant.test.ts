import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleMcp } from "../src/connector-mcp";
import { isGrantLive } from "../src/connector-grants";
import { describeSidekick, listSidekicks, runAction } from "../src/connector-run";
import { makeConnectorEnv, makeExecutionContext, toolAnswer, toolCallRequest } from "./helpers/mcp-client";

// Sidekicks in Claude (founder, 2026-12-03; plan 5.4): once the person turns the connection off,
// every tool answers with a plain error and nothing runs.

vi.mock("../src/connector-grants", () => ({ isGrantLive: vi.fn() }));
vi.mock("../src/connector-run", () => ({ listSidekicks: vi.fn(), describeSidekick: vi.fn(), runAction: vi.fn() }));
vi.mock("../src/tool-runner", () => ({ createToolRunner: vi.fn() }));

const grantMock = vi.mocked(isGrantLive);
const listMock = vi.mocked(listSidekicks);
const describeMock = vi.mocked(describeSidekick);
const runMock = vi.mocked(runAction);

const PROPS = { userId: "user-a", grantId: "grant-revoked" };

let testDb: ReturnType<typeof makeConnectorEnv>["db"];
let env: ReturnType<typeof makeConnectorEnv>["env"];

async function grantIsOff() {
  return false;
}

beforeEach(() => {
  const made = makeConnectorEnv();
  testDb = made.db;
  env = made.env;
  grantMock.mockReset();
  grantMock.mockImplementation(grantIsOff);
  listMock.mockReset();
  describeMock.mockReset();
  runMock.mockReset();
});

describe("a revoked grant", () => {
  it("refuses all three tools, runs nothing and audits each as revoked", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [
      ["list_sidekicks", {}],
      ["describe_sidekick", { sidekick: "reminders" }],
      ["run_action", { sidekick: "reminders", action: "reminders.add", input: { title: "Milk" } }],
    ];
    for (const [tool, args] of calls) {
      const response = await handleMcp(toolCallRequest(tool, args), env as never, makeExecutionContext(), PROPS);
      const answer = await toolAnswer(response);
      expect(answer.isError).toBe(true);
      expect(answer.text).toContain("Midas Disconnected");
    }

    expect(grantMock).toHaveBeenCalledTimes(3);
    expect(grantMock.mock.calls[0][1]).toBe("grant-revoked");
    expect(listMock).not.toHaveBeenCalled();
    expect(describeMock).not.toHaveBeenCalled();
    expect(runMock).not.toHaveBeenCalled();

    const rows = testDb.query("SELECT tool, outcome, reason, ops FROM connector_calls WHERE grant_id = ? ORDER BY created_at, tool", "grant-revoked");
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.outcome).toBe("revoked");
      expect(row.ops).toBe(0);
    }
  });

  it("a live grant on the same request shape does run", async () => {
    async function grantIsLive() {
      return true;
    }
    async function addedOne() {
      return { text: "Added", changed: 1 };
    }
    grantMock.mockImplementation(grantIsLive);
    runMock.mockImplementation(addedOne as never);
    const args = { sidekick: "reminders", action: "reminders.add", input: { title: "Milk" } };
    const response = await handleMcp(toolCallRequest("run_action", args), env as never, makeExecutionContext(), PROPS);
    const answer = await toolAnswer(response);
    expect(answer.isError).toBe(false);
    expect(runMock).toHaveBeenCalledTimes(1);
  });
});
