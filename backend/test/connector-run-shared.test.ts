import { describe, expect, it } from "vitest";
import app from "../src/index";
import { currentRecords } from "../src/connector-records";
import { runAction } from "../src/connector-run";
import type { RunActionInput } from "../src/connector-run";
import { addUser, assign, makeConnectorEnv, realSidekickObjects } from "./helpers/connector-fixtures";
import type { ConnectorTestEnv } from "./helpers/connector-fixtures";
import { makeVmRunner } from "./helpers/connector-vm-runner";

// Sidekicks in Claude (founder, 2026-12-03; VERIFY FIXES major 5): Split Bills in a shared space.
// The handler finds "who am I here" in the shell's "space:<id>" record, which the phone writes from
// /spaces/pull with no op; the connector builds the same record, so a member who is not the owner
// writes as their own person (by, paidBy) and planSpaceOps accepts it. A non-member sees nothing.

const OWNER = "u-bhuvan";
const FRIEND = "u-aman";
const STRANGER = "u-sam";
const SPACE = "sp_AbCdEf123456";
const NOW = new Date("2026-12-03T18:00:00.000Z");
const TIME = "2026-12-01T18:00:00.000Z";

function sharedKey(innerKey: string): string {
  return `~${SPACE}/${innerKey}`;
}

async function pushAsOwner(env: ConnectorTestEnv, token: string) {
  const ops = [
    { opId: "own-op-0001", sidekickId: "split-bills", key: sharedKey("space:info"), value: { $type: "midas.space", name: "Tahoe Trip", owner: "me" }, deleted: false, clientTime: TIME },
    { opId: "own-op-0002", sidekickId: "split-bills", key: sharedKey("person:me"), value: { $type: "midas.person", name: "Bhuvan" }, deleted: false, clientTime: TIME },
    { opId: "own-op-0003", sidekickId: "split-bills", key: sharedKey("person:aman"), value: { $type: "midas.person", name: "Aman" }, deleted: false, clientTime: TIME },
  ];
  const response = await app.request("/sync/push", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ ops }) }, env);
  const reply = (await response.json()) as { accepted: string[]; rejected: unknown[] };
  expect(reply.rejected).toEqual([]);
}

async function makeEnv() {
  const env = makeConnectorEnv(realSidekickObjects("split-bills"));
  const ownerToken = addUser(env, OWNER);
  addUser(env, FRIEND);
  addUser(env, STRANGER);
  assign(env, OWNER, "split-bills");
  assign(env, FRIEND, "split-bills");
  assign(env, STRANGER, "split-bills");
  await pushAsOwner(env, ownerToken);
  // Aman claimed his invite: his person in the space is now his account
  env.DB.execute("UPDATE space_people SET user_id = ?, joined_at = ? WHERE space_id = ? AND person_id = 'aman'", FRIEND, TIME, SPACE);
  return env;
}

function runInput(env: ConnectorTestEnv, runner: RunActionInput["runner"], userId: string, input: Record<string, unknown>): RunActionInput {
  return {
    db: env.DB as unknown as D1Database,
    bucket: env.BUNDLES as unknown as R2Bucket,
    userId,
    grantId: `grant-${userId}`,
    sidekickId: "split-bills",
    action: "split-bills.add_expense",
    input,
    timeZone: "America/Los_Angeles",
    locale: "en-US",
    requestId: null,
    runner,
    now: NOW,
  };
}

const GAS_EXPENSE = { title: "Gas", amount: 24, paidBy: null, with: [], tab: "Tahoe Trip", ways: null, parts: null, partsAre: null, date: null };

describe("Split Bills in a shared space from Claude", () => {
  it("a member who is not the owner adds an expense as their own person", async () => {
    const env = await makeEnv();
    const { runner, calls } = makeVmRunner();
    const result = await runAction(runInput(env, runner, FRIEND, GAS_EXPENSE));
    expect("changed" in result && result.changed).toBeGreaterThan(0);
    expect(calls[0].records).toContainEqual({ key: `space:${SPACE}`, value: { me: "aman", role: "member", name: "Tahoe Trip" } });

    const rows = env.DB.query("SELECT key, value, person_id, user_id FROM space_ops WHERE space_id = ? AND key LIKE 'expense:%'", SPACE);
    expect(rows.length).toBe(1);
    expect(rows[0].person_id).toBe("aman");
    expect(rows[0].user_id).toBe(FRIEND);
    const expense = JSON.parse(String(rows[0].value)) as Record<string, unknown>;
    expect(expense.by).toBe("aman");
    expect(expense.paidBy).toBe("aman");
    expect(expense.$type).toBe("split-bills.expense");
    // Shared records never go into anyone's personal log
    const personal = env.DB.query("SELECT key FROM ops WHERE user_id = ? AND key LIKE '~%'", FRIEND);
    expect(personal).toEqual([]);
  });

  it("the owner adds as the owner's person", async () => {
    const env = await makeEnv();
    const { runner } = makeVmRunner();
    const result = await runAction(runInput(env, runner, OWNER, GAS_EXPENSE));
    expect("changed" in result && result.changed).toBeGreaterThan(0);
    const rows = env.DB.query("SELECT person_id, value FROM space_ops WHERE space_id = ? AND key LIKE 'expense:%'", SPACE);
    expect(rows[0].person_id).toBe("me");
    expect((JSON.parse(String(rows[0].value)) as Record<string, unknown>).by).toBe("me");
  });

  it("someone not in the space sees none of its records and cannot write to it", async () => {
    const env = await makeEnv();
    const strangerRecords = await currentRecords(env.DB as unknown as D1Database, STRANGER, "split-bills");
    expect(strangerRecords).toEqual({ records: [] });
    const { runner } = makeVmRunner();
    const result = await runAction(runInput(env, runner, STRANGER, GAS_EXPENSE));
    expect("changed" in result).toBe(false);
    const rows = env.DB.query("SELECT key FROM space_ops WHERE space_id = ? AND key LIKE 'expense:%'", SPACE);
    expect(rows).toEqual([]);
  });

  it("a member who left sees the space no more", async () => {
    const env = await makeEnv();
    env.DB.execute("UPDATE space_people SET left_at = ? WHERE space_id = ? AND person_id = 'aman'", TIME, SPACE);
    const records = await currentRecords(env.DB as unknown as D1Database, FRIEND, "split-bills");
    expect(records).toEqual({ records: [] });
  });
});
