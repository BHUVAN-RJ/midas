import { generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import app from "../src/index";
import { resetApnsTokenCache } from "../src/apns";
import { runAction } from "../src/connector-run";
import type { RunActionInput } from "../src/connector-run";
import { resetBackgroundSyncWindow } from "../src/push";
import { addUser, assign, makeConnectorEnv, opRows, realSidekickObjects, seedRecord, testSidekickObjects } from "./helpers/connector-fixtures";
import type { ConnectorTestEnv } from "./helpers/connector-fixtures";
import { TESTER_ID, TESTER_MANIFEST, TESTER_TOOLS } from "./helpers/connector-test-sidekick";
import { makeVmRunner } from "./helpers/connector-vm-runner";

// Sidekicks in Claude (founder, 2026-12-03; docs/PRODUCT.md "Plan additions, 2026-12-03"):
// run_action runs the Sidekick's own tools.js handler and appends its ops as a phone push would,
// so the phone pulls them. A refusal, a read, an op the schema refuses or a version that changed
// writes nothing; a retry with the same requestId writes once.

const USER = "u-founder";
const GRANT = "grant-1";
const NOW = new Date("2026-12-03T18:00:00.000Z");
const KEY_P8 = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

type ApnsCall = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

function makeEnv() {
  const seed = { ...realSidekickObjects("reminders"), ...realSidekickObjects("money"), ...testSidekickObjects(TESTER_ID, TESTER_MANIFEST, TESTER_TOOLS) };
  const env = makeConnectorEnv(seed);
  const token = addUser(env, USER);
  assign(env, USER, "reminders");
  assign(env, USER, "money");
  assign(env, USER, TESTER_ID);
  env.DB.execute("UPDATE users SET time_zone = 'America/Los_Angeles' WHERE id = ?", USER);
  return { env, token };
}

function runInput(env: ConnectorTestEnv, runner: RunActionInput["runner"], fields: Partial<RunActionInput>): RunActionInput {
  return {
    db: env.DB as unknown as D1Database,
    bucket: env.BUNDLES as unknown as R2Bucket,
    files: env.FILES as unknown as R2Bucket,
    userId: USER,
    grantId: GRANT,
    sidekickId: TESTER_ID,
    action: "tester.add",
    input: {},
    timeZone: null,
    locale: "en-US",
    requestId: null,
    runner,
    now: NOW,
    ...fields,
  };
}

function testerOpCount(env: ConnectorTestEnv): number {
  const rows = opRows(env, USER);
  const testerRows = rows.filter(isTesterRow);
  return testerRows.length;
}

function isTesterRow(row: Record<string, unknown>): boolean {
  return row.sidekick_id === TESTER_ID;
}

beforeEach(function resetPushState() {
  resetBackgroundSyncWindow();
  resetApnsTokenCache();
});

describe("run_action writes", () => {
  it("reminders.add runs the real handler, stores its ops with mcp- ids, and /sync/pull gives them to the phone", async () => {
    const { env, token } = makeEnv();
    const { runner, calls } = makeVmRunner();
    const input = { title: "Buy milk", notes: null, list: null, when: null, reminderType: null };
    const result = await runAction(runInput(env, runner, { sidekickId: "reminders", action: "reminders.add", input }));
    expect(result).toMatchObject({ changed: 1 });
    expect("text" in result && result.text).toContain("Buy milk");
    expect(calls[0]).toMatchObject({ kind: "run", verb: "add", now: "2026-12-03T18:00:00.000Z", timeZone: "America/Los_Angeles", locale: "en-US" });

    const stored = opRows(env, USER);
    expect(stored.length).toBe(1);
    expect(String(stored[0].op_id)).toMatch(/^mcp-[0-9a-f]{32}-0$/);
    const storedValue = JSON.parse(String(stored[0].value)) as Record<string, unknown>;
    expect(storedValue.$type).toBe("reminders.item");
    expect(storedValue.title).toBe("Buy milk");

    const response = await app.request("/sync/pull?after=0", { headers: { Authorization: `Bearer ${token}` } }, env);
    expect(response.status).toBe(200);
    const pulled = (await response.json()) as { ops: Array<{ opId: string; sidekickId: string; key: string; value: Record<string, unknown> }> };
    expect(pulled.ops.length).toBe(1);
    expect(pulled.ops[0].opId).toBe(stored[0].op_id);
    expect(pulled.ops[0].sidekickId).toBe("reminders");
    expect(pulled.ops[0].value.title).toBe("Buy milk");
  });

  it("the handler sees the records the phone holds, and a second add builds on the first", async () => {
    const { env } = makeEnv();
    seedRecord(env, USER, TESTER_ID, "item:old", { $type: "tester.item", title: "Old" });
    seedRecord(env, USER, TESTER_ID, "item:gone", { $type: "tester.item", title: "Gone" });
    env.DB.execute("INSERT INTO ops (op_id, user_id, sidekick_id, key, value, deleted, client_time, received_at) VALUES ('seed-gone-del', ?, ?, 'item:gone', NULL, 1, NULL, 'then')", USER, TESTER_ID);
    const { runner, calls } = makeVmRunner();
    const result = await runAction(runInput(env, runner, { action: "tester.read" }));
    expect(result).toEqual({ text: "1 items", changed: 0 });
    expect(calls[0].records).toEqual([{ key: "item:old", value: { $type: "tester.item", title: "Old" } }]);
  });

  it("a refused action writes nothing and says why", async () => {
    const { env } = makeEnv();
    const { runner } = makeVmRunner();
    const result = await runAction(runInput(env, runner, { action: "tester.refuse" }));
    expect(result).toEqual({ refused: "Not today", code: "not-today" });
    expect(testerOpCount(env)).toBe(0);
  });

  it("a read action returns its text and writes nothing", async () => {
    const { env } = makeEnv();
    const { runner } = makeVmRunner();
    const result = await runAction(runInput(env, runner, { action: "read" }));
    expect(result).toEqual({ text: "0 items", changed: 0 });
    expect(testerOpCount(env)).toBe(0);
  });

  it("an op the version's types refuse writes nothing, not even the ops that fit", async () => {
    const { env } = makeEnv();
    const { runner } = makeVmRunner();
    const result = await runAction(runInput(env, runner, { action: "tester.bad" }));
    expect("error" in result && result.error).toContain("item:bad");
    expect(testerOpCount(env)).toBe(0);
  });

  it("input that does not fit the tool's inputSchema never reaches the handler", async () => {
    const { env } = makeEnv();
    const { runner, calls } = makeVmRunner();
    const result = await runAction(runInput(env, runner, { action: "tester.add", input: { id: "a", title: "A", userId: "u-someone-else" } }));
    expect("error" in result).toBe(true);
    expect(calls.length).toBe(0);
    expect(testerOpCount(env)).toBe(0);
  });

  it("a handler that throws is an error and writes nothing", async () => {
    const { env } = makeEnv();
    const { runner } = makeVmRunner();
    const result = await runAction(runInput(env, runner, { action: "tester.throw" }));
    expect("error" in result && result.error).toContain("boom");
    expect(testerOpCount(env)).toBe(0);
  });

  it("deletes are appended as delete ops; nothing is erased", async () => {
    const { env } = makeEnv();
    seedRecord(env, USER, TESTER_ID, "item:a", { $type: "tester.item", title: "A" });
    const { runner } = makeVmRunner();
    const result = await runAction(runInput(env, runner, { action: "tester.delete_all" }));
    expect(result).toEqual({ text: "Deleted", changed: 1 });
    const rows = opRows(env, USER);
    expect(rows.length).toBe(2);
    expect(rows[1]).toMatchObject({ key: "item:a", deleted: 1, value: null });
  });

  it("a Sidekick changed while the handler ran writes nothing", async () => {
    const { env } = makeEnv();
    const { runner } = makeVmRunner();
    const realRun = runner.run;
    async function runThenRepair(...runArguments: Parameters<typeof realRun>) {
      const reply = await realRun(...runArguments);
      await env.BUNDLES.put(`sidekicks/${TESTER_ID}/current.json`, JSON.stringify({ version: "v2", scriptHashes: [], tools: "tools.js" }));
      await env.BUNDLES.put(`sidekicks/${TESTER_ID}/v2/manifest.json`, JSON.stringify(TESTER_MANIFEST));
      return reply;
    }
    runner.run = runThenRepair;
    const result = await runAction(runInput(env, runner, { input: { id: "a", title: "A" } }));
    expect("error" in result && result.error).toContain("just updated");
    expect(testerOpCount(env)).toBe(0);
  });

  it("a Sidekick not assigned to the person, and jess or Make, answer no such Sidekick", async () => {
    const { env } = makeEnv();
    const { runner, calls } = makeVmRunner();
    env.DB.execute("UPDATE assignments SET removed_at = 'then' WHERE user_id = ? AND sidekick_id = ?", USER, TESTER_ID);
    const removed = await runAction(runInput(env, runner, { input: { id: "a", title: "A" } }));
    expect(removed).toEqual({ error: "no such Sidekick" });
    assign(env, USER, "make");
    const make = await runAction(runInput(env, runner, { sidekickId: "make", action: "make.request", input: {} }));
    expect(make).toEqual({ error: "no such Sidekick" });
    expect(calls.length).toBe(0);
  });

  it("Money's add keeps its tool; a receipt field sent from outside is dropped before the handler", async () => {
    const { env } = makeEnv();
    const { runner, calls } = makeVmRunner();
    const input = { amount: 4.5, merchant: "Blue Bottle", date: null, daysAgo: null, category: "Dining", items: null, tax: null, tip: null, receipt: "file:someone-elses" };
    const result = await runAction(runInput(env, runner, { sidekickId: "money", action: "money.add_expense", input }));
    expect(calls.length).toBe(1);
    expect(calls[0].input).not.toHaveProperty("receipt");
    expect(result).toMatchObject({ changed: 1 });
  });
});

describe("run_action retries", () => {
  it("the same requestId twice runs the handler once and writes once; the answer comes back the same", async () => {
    const { env } = makeEnv();
    const { runner, calls } = makeVmRunner();
    const first = await runAction(runInput(env, runner, { action: "tester.random", requestId: "req-1" }));
    const second = await runAction(runInput(env, runner, { action: "tester.random", requestId: "req-1" }));
    expect(first).toEqual({ text: "Random", changed: 1 });
    expect(second).toEqual(first);
    expect(calls.length).toBe(1);
    expect(testerOpCount(env)).toBe(1);
    const third = await runAction(runInput(env, runner, { action: "tester.random", requestId: "req-2" }));
    expect(third).toEqual({ text: "Random", changed: 1 });
    expect(testerOpCount(env)).toBe(2);
  });

  it("op ids come from the grant and requestId, so two runs of one request store one set of ops", async () => {
    const { env } = makeEnv();
    const { runner } = makeVmRunner();
    await runAction(runInput(env, runner, { input: { id: "a", title: "A" }, requestId: "req-x" }));
    // The stored answer is lost (as if the first Worker stopped before keeping it): the next send runs again
    env.DB.execute("UPDATE connector_requests SET answer = '{\"state\":\"open\"}'");
    const again = await runAction(runInput(env, runner, { input: { id: "a", title: "A" }, requestId: "req-x" }));
    expect(again).toMatchObject({ text: "A" });
    expect(testerOpCount(env)).toBe(1);
  });

  it("an error leaves the request open, so the next send runs again", async () => {
    const { env } = makeEnv();
    const { runner, calls } = makeVmRunner();
    const failed = await runAction(runInput(env, runner, { action: "tester.throw", requestId: "req-e" }));
    expect("error" in failed).toBe(true);
    await runAction(runInput(env, runner, { action: "tester.throw", requestId: "req-e" }));
    expect(calls.length).toBe(2);
  });

  it("a request still running answers busy and runs nothing", async () => {
    const { env } = makeEnv();
    const { runner, calls } = makeVmRunner();
    const runningAnswer = JSON.stringify({ state: "running", since: NOW.toISOString() });
    env.DB.execute("INSERT INTO connector_requests (grant_id, request_id, user_id, answer, created_at) VALUES (?, 'req-b', ?, ?, 'then')", GRANT, USER, runningAnswer);
    const busy = await runAction(runInput(env, runner, { input: { id: "a", title: "A" }, requestId: "req-b" }));
    expect("error" in busy && busy.error).toContain("still running");
    expect(calls.length).toBe(0);
  });

  it("retry rows are never deleted", async () => {
    const { env } = makeEnv();
    const { runner } = makeVmRunner();
    await runAction(runInput(env, runner, { input: { id: "a", title: "A" }, requestId: "req-k" }));
    await runAction(runInput(env, runner, { input: { id: "b", title: "B" }, requestId: "req-l" }));
    const rows = env.DB.query("SELECT request_id FROM connector_requests ORDER BY request_id");
    expect(rows).toEqual([{ request_id: "req-k" }, { request_id: "req-l" }]);
  });
});

describe("the phone is told to sync", () => {
  function pushEnv(env: ConnectorTestEnv, apnsCalls: ApnsCall[]) {
    async function fakeApnsFetch(url: string, init: RequestInit): Promise<Response> {
      apnsCalls.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return new Response(null, { status: 200 });
    }
    env.DB.execute("INSERT INTO push_devices (token, user_id, env, bundle_id, created_at, updated_at) VALUES ('abcdef0123456789abcdef0123456789', ?, 'sandbox', 'com.bhuvanrj.midas.test', 'then', 'then')", USER);
    return { DB: env.DB as unknown as D1Database, BUNDLES: env.BUNDLES as unknown as R2Bucket, APNS_KEY_P8: KEY_P8, APNS_KEY_ID: "KEY1234567", APNS_TEAM_ID: "ZQ2JPFYL98", PUSH_FETCH: fakeApnsFetch };
  }

  it("a write sends one silent background push; a second write in the same minute sends none; a read sends none", async () => {
    const { env } = makeEnv();
    const apnsCalls: ApnsCall[] = [];
    const push = { env: pushEnv(env, apnsCalls) };
    const { runner } = makeVmRunner();
    await runAction(runInput(env, runner, { action: "tester.read", push }));
    expect(apnsCalls.length).toBe(0);
    await runAction(runInput(env, runner, { input: { id: "a", title: "A" }, push }));
    expect(apnsCalls.length).toBe(1);
    expect(apnsCalls[0].headers["apns-push-type"]).toBe("background");
    expect(apnsCalls[0].headers["apns-priority"]).toBe("5");
    expect(apnsCalls[0].body).toEqual({ aps: { "content-available": 1 }, midas: { sync: true } });
    await runAction(runInput(env, runner, { input: { id: "b", title: "B" }, push }));
    expect(apnsCalls.length).toBe(1);
  });

  it("a refused action sends no push", async () => {
    const { env } = makeEnv();
    const apnsCalls: ApnsCall[] = [];
    const push = { env: pushEnv(env, apnsCalls) };
    const { runner } = makeVmRunner();
    await runAction(runInput(env, runner, { action: "tester.refuse", push }));
    expect(apnsCalls.length).toBe(0);
  });
});
