import { describe, expect, it } from "vitest";
import app from "../src/index";
import { resolveTimeZone, runAction } from "../src/connector-run";
import type { RunActionInput } from "../src/connector-run";
import { resolveWhen } from "../src/jess";
import { storeTimeZone } from "../src/sync";
import { addUser, assign, makeConnectorEnv, opRows, realSidekickObjects } from "./helpers/connector-fixtures";
import type { ConnectorTestEnv } from "./helpers/connector-fixtures";
import { makeVmRunner } from "./helpers/connector-vm-runner";

// Sidekicks in Claude (founder, 2026-12-03; connector plan 4.3 and VERIFY FIXES blocker 2, major
// 10): the person's time zone comes from run_action's own argument, else the one the phone sent on
// its last sync (X-Midas-Time-Zone into users.time_zone), else their latest voice request; with
// none a "when" is refused and nothing is written. A when is worked out by jess's resolveWhen in
// that zone, so "tomorrow at 9" in Asia/Kolkata is 9 AM there.

const USER = "u-founder";
// 23:30 in Kolkata, 10:00 in Los Angeles
const NOW = new Date("2026-12-03T18:00:00.000Z");

function makeEnv() {
  const env = makeConnectorEnv(realSidekickObjects("reminders"));
  const token = addUser(env, USER);
  assign(env, USER, "reminders");
  return { env, token };
}

function dbOf(env: ConnectorTestEnv): D1Database {
  return env.DB as unknown as D1Database;
}

function storedTimeZone(env: ConnectorTestEnv): unknown {
  const rows = env.DB.query("SELECT time_zone FROM users WHERE id = ?", USER);
  return rows[0].time_zone;
}

function addVoiceLog(env: ConnectorTestEnv, id: string, createdAt: string, timeZone: string) {
  env.DB.execute("INSERT INTO voice_logs (id, user_id, created_at, transcript, time_zone, model, status) VALUES (?, ?, ?, 'x', ?, 'm', 'done')", id, USER, createdAt, timeZone);
}

function whenSaid(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    whenKind: "absolute",
    minutesFromNow: null,
    daysFromNow: null,
    date: null,
    yearMissing: false,
    weekday: null,
    weekdayNext: false,
    time: null,
    ampmStated: false,
    partOfDay: null,
    repeat: null,
    whenText: "",
    ...fields,
  };
}

function addInput(title: string, when: Record<string, unknown> | null): Record<string, unknown> {
  return { title, notes: null, list: null, when, reminderType: null };
}

function runInput(env: ConnectorTestEnv, runner: RunActionInput["runner"], fields: Partial<RunActionInput>): RunActionInput {
  return {
    db: dbOf(env),
    bucket: env.BUNDLES as unknown as R2Bucket,
    userId: USER,
    grantId: "grant-1",
    sidekickId: "reminders",
    action: "reminders.add",
    input: {},
    timeZone: null,
    locale: "en-US",
    requestId: null,
    runner,
    now: NOW,
    ...fields,
  };
}

describe("time zone from the phone's sync", () => {
  it("X-Midas-Time-Zone on a sync is stored once; an unknown zone is ignored", async () => {
    const { env, token } = makeEnv();
    const headers = { Authorization: `Bearer ${token}`, "X-Midas-Time-Zone": "Asia/Kolkata" };
    const response = await app.request("/sync/pull?after=0", { headers }, env);
    expect(response.status).toBe(200);
    expect(storedTimeZone(env)).toBe("Asia/Kolkata");
    // The same zone again changes no row; a new one does
    expect(await storeTimeZone(dbOf(env), USER, "Asia/Kolkata")).toBe(false);
    expect(await storeTimeZone(dbOf(env), USER, "Europe/London")).toBe(true);
    const bogus = await app.request("/sync/pull?after=0", { headers: { Authorization: `Bearer ${token}`, "X-Midas-Time-Zone": "Mars/Olympus" } }, env);
    expect(bogus.status).toBe(200);
    expect(storedTimeZone(env)).toBe("Europe/London");
  });

  it("a push stores it too", async () => {
    const { env, token } = makeEnv();
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Midas-Time-Zone": "America/New_York" };
    const response = await app.request("/sync/push", { method: "POST", headers, body: JSON.stringify({ ops: [] }) }, env);
    expect(response.status).toBe(200);
    expect(storedTimeZone(env)).toBe("America/New_York");
  });
});

describe("time zone resolution order", () => {
  it("argument, then the synced zone, then the latest voice request, then none", async () => {
    const { env } = makeEnv();
    expect(await resolveTimeZone(dbOf(env), USER, null)).toBeNull();
    addVoiceLog(env, "log-old", "2026-11-01T00:00:00.000Z", "Europe/Paris");
    addVoiceLog(env, "log-new", "2026-12-01T00:00:00.000Z", "Asia/Tokyo");
    expect(await resolveTimeZone(dbOf(env), USER, null)).toEqual({ timeZone: "Asia/Tokyo", source: "voice" });
    env.DB.execute("UPDATE users SET time_zone = 'Asia/Kolkata' WHERE id = ?", USER);
    expect(await resolveTimeZone(dbOf(env), USER, null)).toEqual({ timeZone: "Asia/Kolkata", source: "sync" });
    expect(await resolveTimeZone(dbOf(env), USER, "Not/AZone")).toEqual({ timeZone: "Asia/Kolkata", source: "sync" });
    expect(await resolveTimeZone(dbOf(env), USER, "America/Los_Angeles")).toEqual({ timeZone: "America/Los_Angeles", source: "argument" });
  });
});

describe("a when from Claude", () => {
  it('"tomorrow at 9" in Asia/Kolkata (from the phone\'s sync) is 9 AM Kolkata on Dec 4, as jess works it out', async () => {
    const { env, token } = makeEnv();
    await app.request("/sync/pull?after=0", { headers: { Authorization: `Bearer ${token}`, "X-Midas-Time-Zone": "Asia/Kolkata" } }, env);
    const { runner, calls } = makeVmRunner();
    const when = whenSaid({ date: "2026-12-04", time: "09:00", whenText: "tomorrow at 9" });
    const result = await runAction(runInput(env, runner, { input: addInput("Call mom", when) }));
    expect(result).toMatchObject({ at: "2026-12-04T03:30:00.000Z", changed: 1 });
    expect(calls[0].timeZone).toBe("Asia/Kolkata");
    expect(calls[0].input?.when).toMatchObject({ date: "2026-12-04", time: "09:00", allDay: false, at: "2026-12-04T03:30:00.000Z", timeZone: "Asia/Kolkata" });

    const jessContext = { transcript: "tomorrow at 9", now: NOW.toISOString(), timeZone: "Asia/Kolkata", sidekicks: [] };
    const jessResolved = resolveWhen(when, jessContext);
    expect(jessResolved).toEqual({ when: calls[0].input?.when });

    const stored = JSON.parse(String(opRows(env, USER)[0].value)) as Record<string, unknown>;
    expect(stored.title).toBe("Call mom");
    expect(JSON.stringify(stored)).toContain("2026-12-04T03:30:00.000Z");
  });

  it("the same words in Los Angeles land 13.5 hours later", async () => {
    const { env } = makeEnv();
    const { runner } = makeVmRunner();
    const when = whenSaid({ date: "2026-12-04", time: "09:00", whenText: "tomorrow at 9" });
    const result = await runAction(runInput(env, runner, { input: addInput("Call mom", when), timeZone: "America/Los_Angeles" }));
    expect(result).toMatchObject({ at: "2026-12-04T17:00:00.000Z" });
  });

  it('"every morning at 8" reads the when words as the sentence', async () => {
    const { env } = makeEnv();
    const { runner, calls } = makeVmRunner();
    const when = whenSaid({ time: "08:00", repeat: { every: "day", interval: 1, weekdays: [] }, whenText: "every morning at 8" });
    const result = await runAction(runInput(env, runner, { input: addInput("Stretch", when), timeZone: "Asia/Kolkata" }));
    expect(result).toMatchObject({ at: "2026-12-04T02:30:00.000Z", changed: 1 });
    const jessResolved = resolveWhen(when, { transcript: "every morning at 8", now: NOW.toISOString(), timeZone: "Asia/Kolkata", sidekicks: [] });
    expect(jessResolved).toEqual({ when: calls[0].input?.when });
  });

  it("with no time zone anywhere a when is refused and nothing is written; an action without one still runs", async () => {
    const { env } = makeEnv();
    const { runner, calls } = makeVmRunner();
    const when = whenSaid({ date: "2026-12-04", time: "09:00", whenText: "tomorrow at 9" });
    const refused = await runAction(runInput(env, runner, { input: addInput("Call mom", when) }));
    expect("error" in refused && refused.error).toContain("time zone unknown");
    expect(calls.length).toBe(0);
    expect(opRows(env, USER)).toEqual([]);
    const noWhen = whenSaid({ whenKind: "none" });
    const ran = await runAction(runInput(env, runner, { input: addInput("Someday", noWhen) }));
    expect(ran).toMatchObject({ changed: 1 });
    expect(calls[0].input?.when).toBeNull();
  });
});
