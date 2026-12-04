import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALLS_PER_USER_PER_DAY, RUN_ACTION_PER_DAY, RUN_ACTION_PER_MINUTE, handleMcp } from "../src/connector-mcp";
import { isGrantLive } from "../src/connector-grants";
import { listSidekicks, runAction } from "../src/connector-run";
import { makeConnectorEnv, makeExecutionContext, toolAnswer, toolCallRequest } from "./helpers/mcp-client";

// Sidekicks in Claude (founder, 2026-12-03; plan 6.3, VERIFY major 6): 60 run_action a minute
// and 1,000 a day per grant, 2,000 calls a day per user; nothing is deleted to count them.

vi.mock("../src/connector-grants", () => ({ isGrantLive: vi.fn() }));
vi.mock("../src/connector-run", () => ({ listSidekicks: vi.fn(), describeSidekick: vi.fn(), runAction: vi.fn() }));
vi.mock("../src/tool-runner", () => ({ createToolRunner: vi.fn() }));

const grantMock = vi.mocked(isGrantLive);
const listMock = vi.mocked(listSidekicks);
const runMock = vi.mocked(runAction);

const PROPS = { userId: "user-a", grantId: "grant-a" };
const START = new Date("2026-12-03T18:00:05.000Z");

let testDb: ReturnType<typeof makeConnectorEnv>["db"];
let env: ReturnType<typeof makeConnectorEnv>["env"];

async function grantIsLive() {
  return true;
}

async function addedOne() {
  return { text: "Added", changed: 1 };
}

async function noSidekicks() {
  return [];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  const made = makeConnectorEnv();
  testDb = made.db;
  env = made.env;
  grantMock.mockReset();
  grantMock.mockImplementation(grantIsLive);
  runMock.mockReset();
  runMock.mockImplementation(addedOne as never);
  listMock.mockReset();
  listMock.mockImplementation(noSidekicks as never);
});

afterEach(() => {
  vi.useRealTimers();
});

async function runOnce() {
  const args = { sidekick: "reminders", action: "reminders.add", input: { title: "Milk" } };
  const response = await handleMcp(toolCallRequest("run_action", args), env as never, makeExecutionContext(), PROPS);
  return toolAnswer(response);
}

function seedCalls(count: number, tool: string, grantId: string, createdAt: string): void {
  for (let index = 0; index < count; index += 1) {
    testDb.execute(
      "INSERT INTO connector_calls (id, grant_id, user_id, tool, outcome, ops, created_at) VALUES (?, ?, ?, ?, 'ok', 0, ?)",
      `seed-${tool}-${grantId}-${index}`,
      grantId,
      PROPS.userId,
      tool,
      createdAt,
    );
  }
}

describe("rate limits", () => {
  it("the 61st run_action in a minute is turned away without running, the next minute works again", async () => {
    for (let index = 0; index < RUN_ACTION_PER_MINUTE; index += 1) {
      const answer = await runOnce();
      expect(answer.isError).toBe(false);
    }
    expect(runMock).toHaveBeenCalledTimes(RUN_ACTION_PER_MINUTE);

    const tooMany = await runOnce();
    expect(tooMany.isError).toBe(true);
    expect(tooMany.text).toContain("Too Many Changes");
    expect(runMock).toHaveBeenCalledTimes(RUN_ACTION_PER_MINUTE);

    const limitedRows = testDb.query("SELECT reason FROM connector_calls WHERE outcome = 'rate_limited'");
    expect(limitedRows).toEqual([{ reason: "per_minute" }]);

    vi.setSystemTime(new Date("2026-12-03T18:01:00.000Z"));
    const nextMinute = await runOnce();
    expect(nextMinute.isError).toBe(false);
    expect(runMock).toHaveBeenCalledTimes(RUN_ACTION_PER_MINUTE + 1);

    // Counting never removes a row.
    const allRows = testDb.query("SELECT COUNT(*) AS n FROM connector_calls");
    expect(allRows[0].n).toBe(RUN_ACTION_PER_MINUTE + 2);
  });

  it("reads do not use up the run_action minute", async () => {
    for (let index = 0; index < RUN_ACTION_PER_MINUTE + 5; index += 1) {
      const response = await handleMcp(toolCallRequest("list_sidekicks", {}), env as never, makeExecutionContext(), PROPS);
      const answer = await toolAnswer(response);
      expect(answer.isError).toBe(false);
    }
    const answer = await runOnce();
    expect(answer.isError).toBe(false);
  });

  it("the grant's daily run_action limit holds across minutes", async () => {
    seedCalls(RUN_ACTION_PER_DAY, "run_action", PROPS.grantId, "2026-12-03T09:00:00.000Z");
    const answer = await runOnce();
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("Daily Limit Reached");
    expect(runMock).not.toHaveBeenCalled();

    vi.setSystemTime(new Date("2026-12-04T00:00:01.000Z"));
    const tomorrow = await runOnce();
    expect(tomorrow.isError).toBe(false);
  });

  it("the user's daily limit counts every tool on every grant", async () => {
    seedCalls(CALLS_PER_USER_PER_DAY, "list_sidekicks", "grant-other", "2026-12-03T09:00:00.000Z");
    const response = await handleMcp(toolCallRequest("list_sidekicks", {}), env as never, makeExecutionContext(), PROPS);
    const answer = await toolAnswer(response);
    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("Daily Limit Reached");
    expect(listMock).not.toHaveBeenCalled();
  });
});
