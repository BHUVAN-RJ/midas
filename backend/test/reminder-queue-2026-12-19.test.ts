import { createHash, generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { resetApnsTokenCache } from "../src/apns";
import {
  REMINDER_QUEUE_CRON,
  STALE_DUE_MS,
  bookingIdentifier,
  mergeBookings,
  parsePhoneReport,
  runReminderQueue,
} from "../src/reminder-queue";
import { epochSuffix, instantOfWall, occurrencesAfter, parseQueueReminder } from "../src/reminder-schedule";
import { makeMigratedD1 } from "../test/helpers/migrated-d1";

// Server reminder queue (founder, 2026-12-19: "there's a reminder queue in the backend of the server
// ... Do that."; docs/NOTIFICATIONS.md 6.7). The phone books the soonest 48 reminders; the server
// sends an APNs alert at due time for one the phone did not book, never one it did, never twice,
// with the reminder category and ids so Done and Snooze work. The occurrence math is a port of
// ReminderSchedule.swift and must land on the phone's moments, since the identifiers carry them.

const LA = "America/Los_Angeles";
const NY = "America/New_York";
const KEY_PAIR = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const KEY_P8 = KEY_PAIR.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PERSON = "u-priya";
const SIDEKICK = "reminders";
// 9:00 AM in Los Angeles on Sunday 2026-12-20.
const DUE_ISO = "2026-12-20T17:00:00.000Z";
const DUE_MS = Date.parse(DUE_ISO);
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

type ApnsCall = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function makeEnv() {
  const calls: ApnsCall[] = [];
  async function fakeApnsFetch(url: string, init: RequestInit): Promise<Response> {
    const headers = init.headers as Record<string, string>;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({ url, headers, body });
    return new Response(null, { status: 200 });
  }
  const env = {
    DB: makeMigratedD1(),
    APNS_KEY_P8: KEY_P8,
    APNS_KEY_ID: "KEY1234567",
    APNS_TEAM_ID: "ZQ2JPFYL98",
    PUSH_FETCH: fakeApnsFetch,
  };
  return { env, calls };
}

type TestEnv = ReturnType<typeof makeEnv>["env"];

function addPerson(env: TestEnv): string {
  const token = `token-${PERSON}`;
  const farFuture = Date.now() + 60 * 60 * 1000;
  env.DB.execute("INSERT INTO users (id, name, created_at) VALUES (?, 'Priya', 'then')", PERSON);
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'then', ?)", sha256Hex(token), PERSON, farFuture);
  env.DB.execute("INSERT INTO push_devices (token, user_id, env, bundle_id, created_at, updated_at) VALUES (?, ?, 'sandbox', 'com.bhuvanrj.midas.test', 'then', 'then')", "a".repeat(64), PERSON);
  return token;
}

let opCounter = 0;

// A reminder record as /sync/push stores it, arriving at receivedMs.
function writeReminder(env: TestEnv, reminderId: string, value: Record<string, unknown> | null, receivedMs: number) {
  opCounter += 1;
  const opId = `op-${String(opCounter).padStart(8, "0")}`;
  const valueText = value === null ? null : JSON.stringify({ $type: "reminders.item", ...value });
  const deleted = value === null ? 1 : 0;
  env.DB.execute(
    "INSERT INTO ops (op_id, user_id, sidekick_id, key, value, deleted, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    opId,
    PERSON,
    SIDEKICK,
    `reminder:${reminderId}`,
    valueText,
    deleted,
    new Date(receivedMs).toISOString(),
  );
}

function storeReport(env: TestEnv, bookings: Array<{ id: string; at: string | null }>, zone = LA) {
  env.DB.execute(
    "INSERT INTO reminder_phone_reports (user_id, time_zone, locale, names, bookings, reported_at) VALUES (?, ?, 'en-US', ?, ?, 'then')",
    PERSON,
    zone,
    JSON.stringify({ reminders: "Reminders" }),
    JSON.stringify(bookings),
  );
}

async function postReport(env: TestEnv, token: string | null, body: unknown) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`;
  }
  const requestInit = { method: "POST", headers, body: JSON.stringify(body) };
  return worker.request("/push/reminders/booked", requestInit, env);
}

function apsOf(call: ApnsCall): Record<string, unknown> {
  return call.body.aps as Record<string, unknown>;
}

function reminder(fields: Record<string, unknown>) {
  const parsed = parseQueueReminder(JSON.stringify(fields));
  if (parsed === null) {
    throw new Error("test reminder did not parse");
  }
  return parsed;
}

function isoTimes(instants: number[]): string[] {
  const times: string[] = [];
  for (const instant of instants) {
    times.push(new Date(instant).toISOString());
  }
  return times;
}

function isoDays(instants: number[]): string[] {
  const days: string[] = [];
  for (const time of isoTimes(instants)) {
    days.push(time.slice(0, 10));
  }
  return days;
}

function idsOf(entries: Array<{ id: string }>): string[] {
  const ids: string[] = [];
  for (const entry of entries) {
    ids.push(entry.id);
  }
  ids.sort();
  return ids;
}

function waitMs(durationMs: number): Promise<void> {
  return new Promise(function resolveLater(resolve) {
    setTimeout(resolve, durationMs);
  });
}

const executionContext = {
  waitUntil() {},
  passThroughOnException() {},
};

beforeEach(() => {
  resetApnsTokenCache();
});

describe("occurrences match the phone's ReminderSchedule", () => {
  it("one-time: the single instant at, only when after the bound", () => {
    const oneTime = reminder({ at: DUE_ISO, title: "Dentist" });
    expect(occurrencesAfter(oneTime, DUE_MS - 1, 5, LA)).toEqual([DUE_MS]);
    expect(occurrencesAfter(oneTime, DUE_MS, 5, LA)).toEqual([]);
  });

  it("daily keeps 9:00 wall clock across the spring-forward night", () => {
    const daily = reminder({ at: "2026-03-07T17:00:00.000Z", title: "Pills", repeat: { every: "day" }, timeZone: LA });
    const found = occurrencesAfter(daily, Date.parse("2026-03-07T00:00:00.000Z"), 3, LA);
    expect(isoTimes(found)).toEqual([
      "2026-03-07T17:00:00.000Z",
      "2026-03-08T16:00:00.000Z",
      "2026-03-09T16:00:00.000Z",
    ]);
  });

  it("a time the clocks skip moves forward by the jump (2:30 becomes 3:30 PDT)", () => {
    const skipped = instantOfWall({ year: 2026, month: 3, day: 8, hour: 2, minute: 30, second: 0 }, LA);
    expect(new Date(skipped).toISOString()).toBe("2026-03-08T10:30:00.000Z");
    const twice = instantOfWall({ year: 2026, month: 11, day: 1, hour: 1, minute: 30, second: 0 }, LA);
    expect(new Date(twice).toISOString()).toBe("2026-11-01T08:30:00.000Z");
  });

  it("a repeat's wall time is read in its own zone and fires at that time in the phone's zone", () => {
    const fromNewYork = reminder({ at: "2026-12-20T14:00:00.000Z", title: "Call", repeat: { every: "day" }, timeZone: NY });
    const found = occurrencesAfter(fromNewYork, Date.parse("2026-12-20T00:00:00.000Z"), 1, LA);
    expect(new Date(found[0]).toISOString()).toBe("2026-12-20T17:00:00.000Z");
  });

  it("every 2 weeks on Monday and Wednesday counts weeks from the week of at", () => {
    const biweekly = reminder({ at: "2026-12-07T17:00:00.000Z", title: "Bins", repeat: { every: "week", interval: 2, weekdays: [3, 1] }, timeZone: LA });
    const found = occurrencesAfter(biweekly, Date.parse("2026-12-01T00:00:00.000Z"), 4, LA);
    expect(isoDays(found)).toEqual(["2026-12-07", "2026-12-09", "2026-12-21", "2026-12-23"]);
  });

  it("monthly on the 31st skips short months; yearly on Feb 29 waits for a leap year", () => {
    const monthly = reminder({ at: "2027-01-31T17:00:00.000Z", title: "Rent", repeat: { every: "month" }, timeZone: LA });
    const months = occurrencesAfter(monthly, Date.parse("2027-01-01T00:00:00.000Z"), 3, LA);
    expect(isoDays(months)).toEqual(["2027-01-31", "2027-03-31", "2027-05-31"]);
    const leap = reminder({ at: "2024-02-29T17:00:00.000Z", title: "Leap", repeat: { every: "year" }, timeZone: LA });
    const years = occurrencesAfter(leap, Date.parse("2025-01-01T00:00:00.000Z"), 1, LA);
    expect(new Date(years[0]).toISOString().slice(0, 10)).toBe("2028-02-29");
  });

  it("until ends the repeat, inclusive", () => {
    const ending = reminder({ at: "2026-12-20T17:00:00.000Z", title: "Course", repeat: { every: "day", until: "2026-12-22T17:00:00.000Z" }, timeZone: LA });
    expect(occurrencesAfter(ending, 0, 10, LA)).toHaveLength(3);
  });

  it("identifiers carry whole epoch seconds, truncated like the shell's Int(timeIntervalSince1970)", () => {
    expect(epochSuffix(Date.parse("2026-12-20T17:00:00.999Z"))).toBe(String(DUE_MS / 1000));
    expect(bookingIdentifier(SIDEKICK, "dentist", "occurrence", DUE_MS)).toBe(`reminder|reminders|dentist|occurrence|${DUE_MS / 1000}`);
  });
});

describe("the phone's report", () => {
  it("is refused with a bad zone or a booking that is not a reminder identifier", () => {
    expect(parsePhoneReport({ timeZone: "Mars/Base", bookings: [] })).toBe("timeZone must be an IANA zone");
    expect(parsePhoneReport({ timeZone: LA, bookings: [{ id: "make|x", at: null }] })).toBe("booking id must be a reminder identifier");
    expect(parsePhoneReport({ timeZone: LA, bookings: "none" })).toBe("bookings must be a list");
  });

  it("keeps bookings that already fired for 2 days, drops older ones and future ones no longer reported", () => {
    const fired = { id: "reminder|a|1|occurrence|1", at: new Date(DUE_MS - MINUTE_MS).toISOString() };
    const old = { id: "reminder|a|2|occurrence|2", at: new Date(DUE_MS - 3 * DAY_MS).toISOString() };
    const cancelled = { id: "reminder|a|3|occurrence|3", at: new Date(DUE_MS + DAY_MS).toISOString() };
    const fresh = { id: "reminder|a|4|occurrence|4", at: new Date(DUE_MS + 2 * DAY_MS).toISOString() };
    const merged = mergeBookings([fired, old, cancelled], [fresh], DUE_MS);
    expect(idsOf(merged)).toEqual([fired.id, fresh.id]);
  });

  it("POST /push/reminders/booked needs a session, checks the body, and lists the server's deliveries", async () => {
    const { env } = makeEnv();
    const token = addPerson(env);
    const unsigned = await postReport(env, null, { timeZone: LA, bookings: [] });
    expect(unsigned.status).toBe(401);
    const badZone = await postReport(env, token, { timeZone: "Nowhere", bookings: [] });
    expect(badZone.status).toBe(400);

    const first = await postReport(env, token, { timeZone: LA, locale: "en-US", names: { reminders: "Reminders" }, bookings: [] });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true, sent: [] });
    const stored = env.DB.query("SELECT time_zone, names FROM reminder_phone_reports WHERE user_id = ?", PERSON);
    expect(stored).toEqual([{ time_zone: LA, names: JSON.stringify({ reminders: "Reminders" }) }]);

    const sentId = bookingIdentifier(SIDEKICK, "dentist", "occurrence", DUE_MS);
    env.DB.execute(
      "INSERT INTO reminder_pushes (user_id, booking_id, sidekick_id, reminder_id, kind, due_at, created_at, result, delivered) VALUES (?, ?, ?, 'dentist', 'occurrence', ?, 'then', 'sent 1 of 1', 1)",
      PERSON,
      sentId,
      SIDEKICK,
      new Date(Date.now() - MINUTE_MS).toISOString(),
    );
    env.DB.execute(
      "INSERT INTO reminder_pushes (user_id, booking_id, sidekick_id, reminder_id, kind, due_at, created_at, result, delivered) VALUES (?, 'reminder|reminders|x|occurrence|1', ?, 'x', 'occurrence', ?, 'then', 'no devices', 0)",
      PERSON,
      SIDEKICK,
      new Date(Date.now() - MINUTE_MS).toISOString(),
    );
    const second = await postReport(env, token, { timeZone: LA, bookings: [] });
    const secondBody = (await second.json()) as { sent: Array<{ id: string }> };
    expect(idsOf(secondBody.sent)).toEqual([sentId]);
  });

  it("a first report, or a new zone, sends the person's queued reminders back through the cron", async () => {
    const { env } = makeEnv();
    const token = addPerson(env);
    env.DB.execute(
      "INSERT INTO reminder_queue (user_id, sidekick_id, key, next_due_at, checked_through, source_seq, updated_at) VALUES (?, ?, 'reminder:a', NULL, 'then', 1, 'then')",
      PERSON,
      SIDEKICK,
    );
    await postReport(env, token, { timeZone: LA, bookings: [] });
    const rows = env.DB.query("SELECT next_due_at FROM reminder_queue WHERE user_id = ?", PERSON);
    expect(rows[0].next_due_at).not.toBeNull();
  });
});

describe("the minute cron", () => {
  it("sends a reminder the phone did not book, at its time, once, with Done and Snooze", async () => {
    const { env, calls } = makeEnv();
    addPerson(env);
    storeReport(env, []);
    writeReminder(env, "dentist", { at: DUE_ISO, title: "Dentist", notes: "Bring the card" }, DUE_MS - DAY_MS);

    const early = await runReminderQueue(env, DUE_MS - MINUTE_MS);
    expect(early.sent).toBe(0);
    expect(calls).toHaveLength(0);

    const onTime = await runReminderQueue(env, DUE_MS + 30 * 1000);
    expect(onTime.sent).toBe(1);
    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call.headers["apns-push-type"]).toBe("alert");
    const aps = apsOf(call);
    const alert = aps.alert as Record<string, string>;
    expect(alert.title).toBe("Dentist");
    expect(alert.subtitle).toBe("Reminders");
    expect(alert.body).toMatch(/^9:00\sAM · Bring the card$/u);
    expect(aps.category).toBe("midas.reminder");
    expect(aps["thread-id"]).toBe(SIDEKICK);
    expect(aps["interruption-level"]).toBe("time-sensitive");
    expect(call.body.midasSidekickId).toBe(SIDEKICK);
    expect(call.body.midasReminderId).toBe("dentist");
    expect(call.body.midasBookingId).toBe(bookingIdentifier(SIDEKICK, "dentist", "occurrence", DUE_MS));

    const later = await runReminderQueue(env, DUE_MS + 90 * 1000);
    expect(later.sent).toBe(0);
    expect(calls).toHaveLength(1);
    const logged = env.DB.query("SELECT kind, delivered FROM reminder_pushes WHERE user_id = ?", PERSON);
    expect(logged).toEqual([{ kind: "occurrence", delivered: 1 }]);
  });

  it("never sends twice, even when a row is processed again for the same moment", async () => {
    const { env, calls } = makeEnv();
    addPerson(env);
    storeReport(env, []);
    writeReminder(env, "dentist", { at: DUE_ISO, title: "Dentist" }, DUE_MS - DAY_MS);
    await runReminderQueue(env, DUE_MS + 30 * 1000);
    env.DB.execute("UPDATE reminder_queue SET next_due_at = ?, checked_through = ? WHERE user_id = ?", DUE_ISO, new Date(DUE_MS - MINUTE_MS).toISOString(), PERSON);
    await runReminderQueue(env, DUE_MS + 40 * 1000);
    expect(calls).toHaveLength(1);
  });

  it("sends nothing the phone booked: the occurrence's identifier, or a repeating trigger", async () => {
    const { env, calls } = makeEnv();
    addPerson(env);
    const bookedId = bookingIdentifier(SIDEKICK, "dentist", "occurrence", DUE_MS);
    storeReport(env, [
      { id: bookedId, at: DUE_ISO },
      { id: "reminder|reminders|pills|repeating|0", at: null },
    ]);
    writeReminder(env, "dentist", { at: DUE_ISO, title: "Dentist" }, DUE_MS - DAY_MS);
    writeReminder(env, "pills", { at: "2026-12-01T17:00:00.000Z", title: "Pills", repeat: { every: "day" }, timeZone: LA }, DUE_MS - DAY_MS);
    await runReminderQueue(env, DUE_MS - 2 * MINUTE_MS);
    const result = await runReminderQueue(env, DUE_MS + 30 * 1000);
    expect(result.sent).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("sends a repeat's occurrence past the phone's batch, with the phone's identifier", async () => {
    const { env, calls } = makeEnv();
    addPerson(env);
    storeReport(env, [{ id: "reminder|reminders|walk|occurrence|1", at: "2026-12-19T17:00:00.000Z" }]);
    writeReminder(env, "walk", { at: "2026-12-01T17:00:00.000Z", title: "Walk", repeat: { every: "day", interval: 2 }, timeZone: LA, reminderType: "normal" }, DUE_MS - 3 * DAY_MS);
    await runReminderQueue(env, DUE_MS - MINUTE_MS);
    // 2026-12-01 + every 2 days: the 21st, not the 20th.
    await runReminderQueue(env, DUE_MS + 30 * 1000);
    expect(calls).toHaveLength(0);
    const nextMs = DUE_MS + DAY_MS;
    await runReminderQueue(env, nextMs + 30 * 1000);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.midasBookingId).toBe(bookingIdentifier(SIDEKICK, "walk", "occurrence", nextMs));
    expect(apsOf(calls[0])["interruption-level"]).toBe("active");
  });

  it("sends nothing to a person whose phone never reported (an older shell books everything itself)", async () => {
    const { env, calls } = makeEnv();
    addPerson(env);
    writeReminder(env, "dentist", { at: DUE_ISO, title: "Dentist" }, DUE_MS - DAY_MS);
    const result = await runReminderQueue(env, DUE_MS + 30 * 1000);
    expect(result).toEqual({ ingested: 1, due: 1, sent: 0, failed: 0 });
    expect(calls).toHaveLength(0);
  });

  it("sends nothing for a done, deleted, alarm, hourly or listening reminder", async () => {
    const { env, calls } = makeEnv();
    addPerson(env);
    storeReport(env, []);
    writeReminder(env, "done", { at: DUE_ISO, title: "Done", done: true }, DUE_MS - DAY_MS);
    writeReminder(env, "gone", { at: DUE_ISO, title: "Gone" }, DUE_MS - DAY_MS);
    writeReminder(env, "gone", null, DUE_MS - 2 * MINUTE_MS);
    writeReminder(env, "alarm", { at: DUE_ISO, title: "Wake", reminderType: "alarm" }, DUE_MS - DAY_MS);
    writeReminder(env, "water", { at: DUE_ISO, title: "Water", repeat: { every: "day" }, everyHours: 2, timeZone: LA }, DUE_MS - DAY_MS);
    writeReminder(env, "listen", { at: DUE_ISO, title: "Drink", repeat: { every: "day" }, listen: { key: "water:{today}", field: "ml", goal: 2000 }, timeZone: LA }, DUE_MS - DAY_MS);
    await runReminderQueue(env, DUE_MS + 30 * 1000);
    expect(calls).toHaveLength(0);
  });

  it("skips a repeat's occurrence through doneThrough", async () => {
    const { env, calls } = makeEnv();
    addPerson(env);
    storeReport(env, []);
    // Daily from Dec 1: the 20th is an occurrence, already done (Done tapped on its early alert).
    writeReminder(env, "pills", { at: "2026-12-01T17:00:00.000Z", title: "Pills", repeat: { every: "day" }, timeZone: LA, doneThrough: DUE_ISO }, DUE_MS - 2 * MINUTE_MS);
    await runReminderQueue(env, DUE_MS + 30 * 1000);
    expect(calls).toHaveLength(0);
    await runReminderQueue(env, DUE_MS + DAY_MS + 30 * 1000);
    expect(calls).toHaveLength(1);
  });

  it("leaves a due moment more than 10 minutes old to the phone's missed notice", async () => {
    const { env, calls } = makeEnv();
    addPerson(env);
    storeReport(env, []);
    writeReminder(env, "dentist", { at: DUE_ISO, title: "Dentist" }, DUE_MS - DAY_MS);
    await runReminderQueue(env, DUE_MS + STALE_DUE_MS + MINUTE_MS);
    expect(calls).toHaveLength(0);
  });

  it("sends a snooze the phone did not book, showing the time the reminder was for", async () => {
    const { env, calls } = makeEnv();
    addPerson(env);
    const snoozeMs = DUE_MS + 10 * MINUTE_MS;
    storeReport(env, [{ id: bookingIdentifier(SIDEKICK, "dentist", "occurrence", DUE_MS), at: DUE_ISO }]);
    writeReminder(env, "dentist", { at: DUE_ISO, title: "Dentist", snoozedUntil: new Date(snoozeMs).toISOString() }, DUE_MS + MINUTE_MS);
    await runReminderQueue(env, DUE_MS + 2 * MINUTE_MS);
    await runReminderQueue(env, snoozeMs + 20 * 1000);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.midasBookingId).toBe(bookingIdentifier(SIDEKICK, "dentist", "snooze", snoozeMs));
    const alert = apsOf(calls[0]).alert as Record<string, string>;
    expect(alert.body).toMatch(/^9:00\sAM$/u);
  });

  it("runs from the Worker's scheduled() on the minute cron only; the daily cron sends no reminders", async () => {
    const { env, calls } = makeEnv();
    addPerson(env);
    storeReport(env, []);
    const soonMs = Date.now() + 2000;
    writeReminder(env, "soon", { at: new Date(soonMs).toISOString(), title: "Soon" }, Date.now() - MINUTE_MS);
    await waitMs(2100);
    const daily = { cron: "0 15 * * *", scheduledTime: Date.now(), noRetry() {} } as unknown as ScheduledController;
    await worker.scheduled(daily, env as never, executionContext as unknown as ExecutionContext);
    expect(calls).toHaveLength(0);
    const minute = { cron: REMINDER_QUEUE_CRON, scheduledTime: Date.now(), noRetry() {} } as unknown as ScheduledController;
    await worker.scheduled(minute, env as never, executionContext as unknown as ExecutionContext);
    expect(calls).toHaveLength(1);
    expect(REMINDER_QUEUE_CRON).toBe("* * * * *");
  });
});
