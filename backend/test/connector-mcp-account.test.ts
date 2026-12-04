import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleMcp } from "../src/connector-mcp";
import { isGrantLive } from "../src/connector-grants";
import { describeSidekick, listSidekicks, runAction } from "../src/connector-run";
import { createToolRunner } from "../src/tool-runner";
import { guestNameFor } from "../src/guest-accounts";
import { makeConnectorEnv, toolAnswer, toolCallRequest } from "./helpers/mcp-client";

// Sidekicks in Claude (founder, 2026-12-03): an account with Delete Account asked for, or a
// guest, gets nothing (VERIFY major 8); a live account's calls reach connector-run.ts with the
// shapes agent C built (lead, 2026-12-03): now as a Date, the sync push wired to waitUntil, the
// handler's refusal shown as-is.

vi.mock("../src/connector-grants", () => ({ isGrantLive: vi.fn() }));
vi.mock("../src/connector-run", () => ({ listSidekicks: vi.fn(), describeSidekick: vi.fn(), runAction: vi.fn() }));
vi.mock("../src/tool-runner", () => ({ createToolRunner: vi.fn() }));

const grantMock = vi.mocked(isGrantLive);
const listMock = vi.mocked(listSidekicks);
const describeMock = vi.mocked(describeSidekick);
const runMock = vi.mocked(runAction);
const runnerMock = vi.mocked(createToolRunner);

const PROPS = { userId: "user-a", grantId: "grant-a" };
// The shared runner createToolRunner returns; records what reaches it.
let reachedRunner: unknown[][] = [];

async function fakeRunnerContext(...args: unknown[]) {
  reachedRunner.push(["context", ...args]);
  return {};
}

async function fakeRunnerRun(...args: unknown[]) {
  reachedRunner.push(["run", ...args]);
  return { ops: [] };
}

const FAKE_RUNNER = { context: fakeRunnerContext, run: fakeRunnerRun };

let testDb: ReturnType<typeof makeConnectorEnv>["db"];
let env: ReturnType<typeof makeConnectorEnv>["env"];
let waitedOn: Array<Promise<unknown>>;
let executionContext: ExecutionContext;

async function grantIsLive() {
  return true;
}

async function addedOne() {
  return { text: "Added", changed: 1 };
}

async function noSidekicks() {
  return [];
}

async function describedEmpty() {
  return { id: "reminders", tools: [], context: {} };
}

function fakeRunner() {
  return FAKE_RUNNER;
}

// A context whose waitUntil only works when called on the context itself, like the Workers one.
function makeStrictContext(): ExecutionContext {
  const context = {
    waitUntil(this: unknown, work: Promise<unknown>) {
      if (this !== context) {
        throw new Error("waitUntil called unbound");
      }
      waitedOn.push(work);
    },
    passThroughOnException() {},
    props: {},
  };
  return context as unknown as ExecutionContext;
}

function seedUser(userId: string, name: string): void {
  testDb.execute("INSERT INTO users (id, name, created_at) VALUES (?, ?, ?)", userId, name, "2026-12-01T00:00:00.000Z");
}

beforeEach(() => {
  const made = makeConnectorEnv();
  testDb = made.db;
  env = made.env;
  waitedOn = [];
  reachedRunner = [];
  executionContext = makeStrictContext();
  grantMock.mockReset();
  grantMock.mockImplementation(grantIsLive);
  listMock.mockReset();
  listMock.mockImplementation(noSidekicks as never);
  describeMock.mockReset();
  describeMock.mockImplementation(describedEmpty as never);
  runMock.mockReset();
  runMock.mockImplementation(addedOne as never);
  runnerMock.mockReset();
  runnerMock.mockImplementation(fakeRunner as never);
});

async function callRun() {
  const args = { sidekick: "reminders", action: "add", input: { title: "Milk" }, timeZone: "Asia/Kolkata" };
  const response = await handleMcp(toolCallRequest("run_action", args), env as never, executionContext, PROPS);
  return toolAnswer(response);
}

describe("accounts that may not use the connector", () => {
  it("Delete Account asked for: every tool refuses at once and nothing runs", async () => {
    seedUser(PROPS.userId, "Ana");
    testDb.execute("INSERT INTO account_deletion_requests (user_id, user_name, requested_at) VALUES (?, ?, ?)", PROPS.userId, "Ana", "2026-12-03T10:00:00.000Z");

    const run = await callRun();
    expect(run.isError).toBe(true);
    expect(run.text).toContain("Account Being Deleted");
    const listResponse = await handleMcp(toolCallRequest("list_sidekicks", {}), env as never, executionContext, PROPS);
    const list = await toolAnswer(listResponse);
    expect(list.isError).toBe(true);

    expect(runMock).not.toHaveBeenCalled();
    expect(listMock).not.toHaveBeenCalled();
    const rows = testDb.query("SELECT outcome, reason FROM connector_calls");
    expect(rows).toEqual([
      { outcome: "revoked", reason: "account_deleting" },
      { outcome: "revoked", reason: "account_deleting" },
    ]);
  });

  it("a guest account (reserved name, no passkey) is refused", async () => {
    seedUser(PROPS.userId, guestNameFor(PROPS.userId));
    const run = await callRun();
    expect(run.isError).toBe(true);
    expect(run.text).toContain("Save Your Account First");
    expect(runMock).not.toHaveBeenCalled();
  });

  it("a saved account runs", async () => {
    seedUser(PROPS.userId, "Ana");
    const run = await callRun();
    expect(run.isError).toBe(false);
    expect(runMock).toHaveBeenCalledTimes(1);
  });
});

describe("the shapes connector-run.ts takes (agent C, 2026-12-03)", () => {
  it("run_action passes now as a Date, the runner, and a push bound to the request's waitUntil", async () => {
    const before = Date.now();
    await callRun();
    const runArgs = runMock.mock.calls[0][0] as Record<string, any>;
    expect(runArgs.now).toBeInstanceOf(Date);
    expect(runArgs.now.getTime()).toBeGreaterThanOrEqual(before);
    // The runner handed over is the shared one from createToolRunner, called with the caller's scope.
    await runArgs.runner.run("tools", "add", { title: "Milk" }, [], "2026-12-03T18:00:00.000Z", "Asia/Kolkata", "en-IN");
    expect(reachedRunner).toEqual([["run", "tools", "add", { title: "Milk" }, [], "2026-12-03T18:00:00.000Z", "Asia/Kolkata", "en-IN", { scope: PROPS.userId }]]);
    expect(runnerMock.mock.calls[0][0]).toBe(env);
    expect(runArgs.action).toBe("add");
    expect(runArgs.timeZone).toBe("Asia/Kolkata");
    expect(runArgs.push.env).toBe(env);

    const work = Promise.resolve("synced");
    runArgs.push.waitUntil(work);
    expect(waitedOn).toEqual([work]);
  });

  it("list_sidekicks and describe_sidekick get the stores, the user and a Date", async () => {
    const listResponse = await handleMcp(toolCallRequest("list_sidekicks", {}), env as never, executionContext, PROPS);
    await toolAnswer(listResponse);
    expect(listMock.mock.calls[0][0]).toEqual({ db: env.DB, bucket: env.BUNDLES, userId: PROPS.userId });

    const describeResponse = await handleMcp(toolCallRequest("describe_sidekick", { sidekick: "reminders", timeZone: "Asia/Kolkata" }), env as never, executionContext, PROPS);
    await toolAnswer(describeResponse);
    const describeArgs = describeMock.mock.calls[0][0] as Record<string, any>;
    expect(describeArgs).toMatchObject({ db: env.DB, bucket: env.BUNDLES, userId: PROPS.userId, sidekickId: "reminders", timeZone: "Asia/Kolkata" });
    expect(describeArgs.now).toBeInstanceOf(Date);
    await describeArgs.runner.context("tools", [], "2026-12-03T18:00:00.000Z", "Asia/Kolkata", "en-IN");
    expect(reachedRunner).toEqual([["context", "tools", [], "2026-12-03T18:00:00.000Z", "Asia/Kolkata", "en-IN", { scope: PROPS.userId }]]);
  });

  it("a handler's refusal reaches Claude in its own words, marked as not done", async () => {
    async function asksWho() {
      return { refused: "Who was it with?", code: "Who was it with?" };
    }
    runMock.mockImplementation(asksWho as never);
    const run = await callRun();
    expect(run.isError).toBe(true);
    expect(run.text).toBe("Who was it with?");
    const rows = testDb.query("SELECT outcome, reason FROM connector_calls");
    expect(rows).toEqual([{ outcome: "refused", reason: "handler_refused" }]);
  });
});
