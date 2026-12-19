import { generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import app from "../src/index";
import { resetApnsTokenCache } from "../src/apns";
import { describeSidekick, runAction } from "../src/connector-run";
import type { RunActionInput } from "../src/connector-run";
import { resetBackgroundSyncWindow } from "../src/push";
import { bookingIdentifier, runReminderQueue } from "../src/reminder-queue";
import { SIDEKICK_LOCKED } from "../src/sidekick-locks";
import { LOCKED_NOTICE_TEXT, sendSpaceNotices } from "../src/spaces";
import { addUser, assign, makeConnectorEnv, testSidekickObjects } from "../test/helpers/connector-fixtures";
import type { ConnectorTestEnv } from "../test/helpers/connector-fixtures";
import { TESTER_ID, TESTER_MANIFEST, TESTER_TOOLS } from "../test/helpers/connector-test-sidekick";
import { makeVmRunner } from "../test/helpers/connector-vm-runner";

// Face ID lock per Sidekick, the server's side (founder, 2026-12-18: "Face ID lock per Sidekick";
// staging round brief section 3; shape agreed between platform-shell and reminder-queue on
// 2026-12-19). PUT /me/sidekick-locks takes the full set of locked Sidekicks. For a locked one the
// server's pushes (reminder queue, space notices) drop their body text, and connector calls into it
// (describe, run) are refused with "sidekick is locked": a connector cannot pass Face ID.

const USER = "u-founder";
const OTHER = "u-friend";
const NOW = new Date("2026-12-20T17:00:30.000Z");
const DUE_ISO = "2026-12-20T17:00:00.000Z";
const KEY_P8 = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

type ApnsCall = { body: Record<string, unknown> };

function makeEnv() {
  const calls: ApnsCall[] = [];
  async function fakeApnsFetch(_url: string, init: RequestInit): Promise<Response> {
    calls.push({ body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return new Response(null, { status: 200 });
  }
  const seed = testSidekickObjects(TESTER_ID, TESTER_MANIFEST, TESTER_TOOLS);
  const baseEnv = makeConnectorEnv(seed);
  const env = { ...baseEnv, APNS_KEY_P8: KEY_P8, APNS_KEY_ID: "KEY1234567", APNS_TEAM_ID: "ZQ2JPFYL98", PUSH_FETCH: fakeApnsFetch };
  const token = addUser(env, USER);
  assign(env, USER, TESTER_ID);
  assign(env, USER, "journal");
  env.DB.execute("UPDATE users SET time_zone = 'America/Los_Angeles' WHERE id = ?", USER);
  return { env, token, calls };
}

type LockTestEnv = ReturnType<typeof makeEnv>["env"];

async function putLocks(env: LockTestEnv, token: string | null, body: unknown) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`;
  }
  return app.request("/me/sidekick-locks", { method: "PUT", headers, body: JSON.stringify(body) }, env);
}

async function getLocks(env: LockTestEnv, token: string) {
  const response = await app.request("/me/sidekick-locks", { headers: { Authorization: `Bearer ${token}` } }, env);
  return (await response.json()) as { locked: string[] };
}

function runInput(env: ConnectorTestEnv, runner: RunActionInput["runner"]): RunActionInput {
  return {
    db: env.DB as unknown as D1Database,
    bucket: env.BUNDLES as unknown as R2Bucket,
    files: env.FILES as unknown as R2Bucket,
    userId: USER,
    grantId: "grant-1",
    sidekickId: TESTER_ID,
    action: "tester.add",
    input: {},
    timeZone: null,
    locale: "en-US",
    requestId: null,
    runner,
    now: NOW,
  };
}

function addDevice(env: LockTestEnv, userId: string, token: string) {
  env.DB.execute("INSERT INTO push_devices (token, user_id, env, bundle_id, created_at, updated_at) VALUES (?, ?, 'sandbox', 'com.bhuvanrj.midas.test', 'then', 'then')", token, userId);
}

function alertOf(call: ApnsCall): Record<string, unknown> {
  const aps = call.body.aps as Record<string, unknown>;
  return aps.alert as Record<string, unknown>;
}

beforeEach(function resetPushState() {
  resetBackgroundSyncWindow();
  resetApnsTokenCache();
});

describe("PUT and GET /me/sidekick-locks", () => {
  it("needs a session and a list of ids", async () => {
    const { env, token } = makeEnv();
    const unsigned = await putLocks(env, null, { locked: [] });
    expect(unsigned.status).toBe(401);
    const notList = await putLocks(env, token, { locked: "journal" });
    expect(notList.status).toBe(400);
    const notStrings = await putLocks(env, token, { locked: [1] });
    expect(notStrings.status).toBe(400);
  });

  it("stores the full set: sorted, deduped, only the person's Sidekicks; a later set replaces it", async () => {
    const { env, token } = makeEnv();
    const first = await putLocks(env, token, { locked: ["journal", TESTER_ID, "journal", "not-mine"] });
    expect(first.status).toBe(200);
    const expected = ["journal", TESTER_ID];
    expected.sort();
    expect(await first.json()).toEqual({ locked: expected });
    expect(await getLocks(env, token)).toEqual({ locked: expected });

    const second = await putLocks(env, token, { locked: [TESTER_ID] });
    expect(await second.json()).toEqual({ locked: [TESTER_ID] });
    expect(await getLocks(env, token)).toEqual({ locked: [TESTER_ID] });
    const cleared = await putLocks(env, token, { locked: [] });
    expect(await cleared.json()).toEqual({ locked: [] });
  });
});

describe("connector calls into a locked Sidekick", () => {
  it("run and describe are refused while locked and work again once unlocked", async () => {
    const { env, token } = makeEnv();
    const { runner } = makeVmRunner();
    await putLocks(env, token, { locked: [TESTER_ID] });
    const refusedRun = await runAction(runInput(env, runner));
    expect(refusedRun).toEqual({ error: SIDEKICK_LOCKED });
    const describeInput = { db: env.DB as unknown as D1Database, bucket: env.BUNDLES as unknown as R2Bucket, userId: USER, sidekickId: TESTER_ID, runner, now: NOW };
    const refusedDescribe = await describeSidekick(describeInput);
    expect(refusedDescribe).toEqual({ error: SIDEKICK_LOCKED });

    await putLocks(env, token, { locked: [] });
    const described = await describeSidekick(describeInput);
    expect("error" in described).toBe(false);
  });
});

describe("server pushes for a locked Sidekick drop their body", () => {
  it("a reminder push keeps title and Sidekick name, no body", async () => {
    const { env, token, calls } = makeEnv();
    addDevice(env, USER, "a".repeat(64));
    env.DB.execute(
      "INSERT INTO reminder_phone_reports (user_id, time_zone, locale, names, bookings, reported_at) VALUES (?, 'America/Los_Angeles', 'en-US', ?, '[]', 'then')",
      USER,
      JSON.stringify({ journal: "Journal" }),
    );
    const value = { $type: "journal.reminder", at: DUE_ISO, title: "Write tonight", notes: "About the fight with Sam" };
    env.DB.execute(
      "INSERT INTO ops (op_id, user_id, sidekick_id, key, value, deleted, received_at) VALUES ('op-lock-0001', ?, 'journal', 'reminder:evening', ?, 0, '2026-12-19T17:00:00.000Z')",
      USER,
      JSON.stringify(value),
    );
    await putLocks(env, token, { locked: ["journal"] });
    await runReminderQueue(env, NOW.getTime());
    expect(calls).toHaveLength(1);
    const alert = alertOf(calls[0]);
    expect(alert).toEqual({ title: "Write tonight", subtitle: "Journal" });
    expect(calls[0].body.midasBookingId).toBe(bookingIdentifier("journal", "evening", "occurrence", Date.parse(DUE_ISO)));
  });

  it("a space notice to a member who locked that Sidekick hides its text; others see it", async () => {
    const { env, token, calls } = makeEnv();
    addUser(env, OTHER);
    addDevice(env, USER, "b".repeat(64));
    addDevice(env, OTHER, "c".repeat(64));
    env.DB.execute("INSERT INTO spaces (id, sidekick_id, owner_user_id, created_at) VALUES ('sp1', 'journal', ?, 'then')", USER);
    env.DB.execute("INSERT INTO space_people (space_id, person_id, user_id, role, created_at, joined_at) VALUES ('sp1', 'p-owner', ?, 'owner', 'then', 'then')", USER);
    env.DB.execute("INSERT INTO space_people (space_id, person_id, user_id, role, created_at, joined_at) VALUES ('sp1', 'p-friend', ?, 'member', 'then', 'then')", OTHER);
    env.DB.execute("INSERT INTO space_people (space_id, person_id, user_id, role, created_at, joined_at) VALUES ('sp1', 'p-sender', NULL, 'member', 'then', 'then')");
    await putLocks(env, token, { locked: ["journal"] });
    const notice = { spaceId: "sp1", personId: "p-sender", userId: "u-guest", text: "Ana wrote: the fight with Sam" };
    const sent = await sendSpaceNotices(env.DB as unknown as D1Database, env as never, [notice], NOW.getTime());
    expect(sent).toBe(2);
    const bodies: unknown[] = [];
    for (const call of calls) {
      bodies.push(alertOf(call).body);
    }
    bodies.sort();
    expect(bodies).toEqual([notice.text, LOCKED_NOTICE_TEXT]);
  });
});
