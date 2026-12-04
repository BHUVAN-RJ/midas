import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleMcp } from "../src/connector-mcp";
import { isGrantLive } from "../src/connector-grants";
import { listSidekicks, runAction } from "../src/connector-run";
import { makeConnectorEnv, makeExecutionContext, toolAnswer, toolCallRequest } from "./helpers/mcp-client";

// Sidekicks in Claude (founder, 2026-12-03; plan 6.1, VERIFY major 4): a tool acts for the
// user of the token used, and a userId in tool input changes nothing.

vi.mock("../src/connector-grants", () => ({ isGrantLive: vi.fn() }));
vi.mock("../src/connector-run", () => ({ listSidekicks: vi.fn(), describeSidekick: vi.fn(), runAction: vi.fn() }));
vi.mock("../src/tool-runner", () => ({ createToolRunner: vi.fn() }));

const listMock = vi.mocked(listSidekicks);
const runMock = vi.mocked(runAction);
const grantMock = vi.mocked(isGrantLive);

let env: ReturnType<typeof makeConnectorEnv>["env"];

async function sidekicksOfCaller(args: { userId: string }) {
  return [{ id: "reminders", name: "Reminders of " + args.userId }];
}

async function addedOne() {
  return { text: "Added", changed: 1 };
}

async function grantIsLive() {
  return true;
}

beforeEach(() => {
  env = makeConnectorEnv().env;
  listMock.mockReset();
  runMock.mockReset();
  grantMock.mockReset();
  grantMock.mockImplementation(grantIsLive);
  listMock.mockImplementation(sidekicksOfCaller as never);
  runMock.mockImplementation(addedOne as never);
});

describe("the caller is the token's user", () => {
  it("list_sidekicks runs for whichever token made the request", async () => {
    const forA = await handleMcp(toolCallRequest("list_sidekicks", {}), env as never, makeExecutionContext(), { userId: "user-a", grantId: "grant-a" });
    const answerA = await toolAnswer(forA);
    const forB = await handleMcp(toolCallRequest("list_sidekicks", {}), env as never, makeExecutionContext(), { userId: "user-b", grantId: "grant-b" });
    const answerB = await toolAnswer(forB);

    expect(answerA.isError).toBe(false);
    expect(answerA.text).toContain("Reminders of user-a");
    expect(answerB.text).toContain("Reminders of user-b");
    expect(answerB.text).not.toContain("user-a");
    expect(listMock.mock.calls[0][0]).toMatchObject({ userId: "user-a" });
    expect(listMock.mock.calls[1][0]).toMatchObject({ userId: "user-b" });
    expect(grantMock.mock.calls[0][1]).toBe("grant-a");
    expect(grantMock.mock.calls[1][1]).toBe("grant-b");
  });

  it("run_action ignores a userId inside the tool input", async () => {
    const args = { sidekick: "reminders", action: "reminders.add", input: { title: "Milk", userId: "user-b" }, timeZone: "America/Los_Angeles", requestId: "r1" };
    const response = await handleMcp(toolCallRequest("run_action", args), env as never, makeExecutionContext(), { userId: "user-a", grantId: "grant-a" });
    const answer = await toolAnswer(response);

    expect(answer.isError).toBe(false);
    expect(JSON.parse(answer.text)).toMatchObject({ done: true, text: "Added", changed: 1 });
    expect(runMock).toHaveBeenCalledTimes(1);
    const runArgs = runMock.mock.calls[0][0] as Record<string, unknown>;
    expect(runArgs).toMatchObject({
      userId: "user-a",
      grantId: "grant-a",
      sidekickId: "reminders",
      action: "reminders.add",
      timeZone: "America/Los_Angeles",
      requestId: "r1",
    });
    expect(runArgs.db).toBe(env.DB);
    expect(runArgs.bucket).toBe(env.BUNDLES);
    expect(runArgs.files).toBe(env.FILES);
  });

  it("a refused action comes back as a tool error that says it was not done", async () => {
    async function refusedNoList() {
      return { refused: "No list named Work" };
    }
    runMock.mockImplementation(refusedNoList as never);
    const args = { sidekick: "reminders", action: "reminders.add", input: { title: "Milk" } };
    const response = await handleMcp(toolCallRequest("run_action", args), env as never, makeExecutionContext(), { userId: "user-a", grantId: "grant-a" });
    const answer = await toolAnswer(response);

    expect(answer.isError).toBe(true);
    expect(answer.text).toBe("Not done: No list named Work");
  });
});
