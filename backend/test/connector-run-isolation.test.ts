import { describe, expect, it } from "vitest";
import { currentRecords } from "../src/connector-records";
import { describeSidekick, listSidekicks, runAction } from "../src/connector-run";
import type { RunActionInput } from "../src/connector-run";
import { addUser, assign, makeConnectorEnv, opRows, realSidekickObjects, seedRecord, testSidekickObjects } from "./helpers/connector-fixtures";
import type { ConnectorTestEnv } from "./helpers/connector-fixtures";
import { TESTER_ID, TESTER_MANIFEST, TESTER_TOOLS } from "./helpers/connector-test-sidekick";
import { makeVmRunner } from "./helpers/connector-vm-runner";

// Sidekicks in Claude (founder, 2026-12-03; connector plan 6.1): one person only ever reaches
// their own Sidekicks and records. The user id comes from the token, never from tool input.

const ALICE = "u-alice";
const BOB = "u-bob";
const NOW = new Date("2026-12-03T18:00:00.000Z");

function makeEnv() {
  const seed = { ...realSidekickObjects("reminders"), ...testSidekickObjects(TESTER_ID, TESTER_MANIFEST, TESTER_TOOLS) };
  const env = makeConnectorEnv(seed);
  addUser(env, ALICE);
  addUser(env, BOB);
  assign(env, ALICE, TESTER_ID);
  assign(env, ALICE, "reminders");
  assign(env, BOB, TESTER_ID);
  seedRecord(env, ALICE, TESTER_ID, "item:secret", { $type: "tester.item", title: "Alice's secret" });
  seedRecord(env, ALICE, "reminders", "reminder:r1", { $type: "reminders.item", title: "Alice's reminder" });
  return env;
}

function dbOf(env: ConnectorTestEnv): D1Database {
  return env.DB as unknown as D1Database;
}

function bucketOf(env: ConnectorTestEnv): R2Bucket {
  return env.BUNDLES as unknown as R2Bucket;
}

function runInput(env: ConnectorTestEnv, runner: RunActionInput["runner"], userId: string, fields: Partial<RunActionInput>): RunActionInput {
  return {
    db: dbOf(env),
    bucket: bucketOf(env),
    userId,
    grantId: `grant-${userId}`,
    sidekickId: TESTER_ID,
    action: "tester.read",
    input: {},
    timeZone: "America/Los_Angeles",
    locale: "en-US",
    requestId: null,
    runner,
    now: NOW,
    ...fields,
  };
}

function keysOf(records: Array<{ key: string }>): string[] {
  const keys: string[] = [];
  for (const record of records) {
    keys.push(record.key);
  }
  return keys;
}

describe("per-user isolation", () => {
  it("Bob's handler and context never see Alice's records", async () => {
    const env = makeEnv();
    const { runner, calls } = makeVmRunner();
    const read = await runAction(runInput(env, runner, BOB, {}));
    expect(read).toEqual({ text: "0 items", changed: 0 });
    expect(calls[0].records).toEqual([]);
    const described = await describeSidekick({ db: dbOf(env), bucket: bucketOf(env), userId: BOB, sidekickId: TESTER_ID, timeZone: null, locale: null, runner, now: NOW });
    expect(described).toMatchObject({ id: TESTER_ID, context: { keys: [] } });
    const aliceDescribed = await describeSidekick({ db: dbOf(env), bucket: bucketOf(env), userId: ALICE, sidekickId: TESTER_ID, timeZone: null, locale: null, runner, now: NOW });
    expect(aliceDescribed).toMatchObject({ context: { keys: ["item:secret"] } });
  });

  it("a Sidekick only Alice has answers Bob exactly like one that does not exist", async () => {
    const env = makeEnv();
    const { runner, calls } = makeVmRunner();
    const input = { title: "Steal", notes: null, list: null, when: null, reminderType: null };
    const ran = await runAction(runInput(env, runner, BOB, { sidekickId: "reminders", action: "reminders.add", input }));
    const missing = await runAction(runInput(env, runner, BOB, { sidekickId: "nothing-here", action: "nothing-here.add", input }));
    expect(ran).toEqual({ error: "no such Sidekick" });
    expect(missing).toEqual(ran);
    const described = await describeSidekick({ db: dbOf(env), bucket: bucketOf(env), userId: BOB, sidekickId: "reminders", runner, now: NOW });
    expect(described).toEqual({ error: "no such Sidekick" });
    expect(calls.length).toBe(0);
    expect(opRows(env, ALICE).length).toBe(2);
    expect(opRows(env, BOB).length).toBe(0);
  });

  it("Bob's writes land in Bob's records only, even with a userId in the input", async () => {
    const env = makeEnv();
    const { runner } = makeVmRunner();
    const result = await runAction(runInput(env, runner, BOB, { action: "tester.add", input: { id: "mine", title: "Bob's" } }));
    expect(result).toMatchObject({ changed: 1 });
    const sneaky = await runAction(runInput(env, runner, BOB, { action: "tester.add", input: { id: "x", title: "X", userId: ALICE } }));
    expect("error" in sneaky).toBe(true);
    expect(opRows(env, BOB).length).toBe(1);
    expect(opRows(env, ALICE).length).toBe(2);
    const aliceRecords = await currentRecords(dbOf(env), ALICE, TESTER_ID);
    expect("records" in aliceRecords && keysOf(aliceRecords.records)).toEqual(["item:secret"]);
  });

  it("list_sidekicks gives only the person's own assigned Sidekicks with tools", async () => {
    const env = makeEnv();
    assign(env, BOB, "jess");
    const bobList = await listSidekicks({ db: dbOf(env), bucket: bucketOf(env), userId: BOB });
    const aliceList = await listSidekicks({ db: dbOf(env), bucket: bucketOf(env), userId: ALICE });
    expect(keysOfIds(bobList)).toEqual([TESTER_ID]);
    // Same assigned_at: then by id, as /sidekicks lists them
    expect(keysOfIds(aliceList)).toEqual(["reminders", TESTER_ID]);
    expect(aliceList[0].tools.length).toBe(10);
    expect(aliceList[0].tools[0]).toEqual({ name: "reminders.add", description: expect.any(String) });
  });

  it("describe_sidekick gives the tools with their schemas, marks removals and leaves _meta out", async () => {
    const env = makeEnv();
    const { runner } = makeVmRunner();
    const described = await describeSidekick({ db: dbOf(env), bucket: bucketOf(env), userId: ALICE, sidekickId: "reminders", timeZone: "Asia/Kolkata", runner, now: NOW });
    if ("error" in described) {
      throw new Error(described.error);
    }
    const add = described.tools[0];
    expect(add.name).toBe("reminders.add");
    expect(add.hasWhen).toBe(true);
    expect(add.asksFirst).toBe(false);
    expect(add).not.toHaveProperty("_meta");
    const deleteTool = described.tools.find(isDeleteTool);
    expect(deleteTool?.asksFirst).toBe(true);
    expect(described.when?.timeZone).toBe("Asia/Kolkata");
    expect(described.when?.today).toBe("2026-12-03");
    expect(described.when?.dayTable[1]).toMatchObject({ date: "2026-12-04" });
    expect(described.when?.rules).toContain("whenKind");
  });
});

function keysOfIds(list: Array<{ id: string }>): string[] {
  const ids: string[] = [];
  for (const entry of list) {
    ids.push(entry.id);
  }
  return ids;
}

function isDeleteTool(tool: { name: string }): boolean {
  return tool.name === "reminders.delete";
}
