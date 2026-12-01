import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { EXPECTED_ORIGIN, RELYING_PARTY_ID } from "../src/auth";
import {
  GUEST_REMINDERS_ONLY_TEXT,
  GUEST_REPAIR_LIMIT_TEXT,
  GUEST_SIGNUP_LIMIT_TEXT,
  removeStaleGuests,
} from "../src/guest-accounts";
import type { DeletionBindings } from "../src/account-deletion";
import { makeFakeR2 } from "./helpers/fake-r2";
import { makeMigratedD1 } from "./helpers/migrated-d1";
import { makeSoftAuthenticator } from "./helpers/soft-authenticator";

// Guest limits (founder, 2026-11-28, docs/PRODUCT.md "Guest accounts before the passkey"): a guest
// repairs only Reminders, at most 5 repairs before the account is saved; guest creation is rate
// limited per client IP (10 in 24 hours); a guest never saved is removed after 7 days by the daily
// cron. A saved account is never limited or removed.

const app = worker;
const DAY_MS = 24 * 60 * 60 * 1000;
const REPO_ROOT = join(__dirname, "..", "..");
const REMINDERS_MANIFEST = readFileSync(join(REPO_ROOT, "sidekicks", "reminders", "manifest.json"), "utf8");
const HYDRATION_MANIFEST = readFileSync(join(REPO_ROOT, "sidekicks", "hydration", "manifest.json"), "utf8");

type GuestReply = { token: string; user: { id: string; name: string; guest?: boolean } };
type OptionsReply = { challengeId: string; options: Parameters<Awaited<ReturnType<typeof makeSoftAuthenticator>>["register"]>[0] };
type Refusal = { error: string; reason: string };

/* ---------- Fakes ---------- */

// R2 in memory with what the repair routes (get, put, list) and the guest discard (list with a
// delimiter, delete of one key or a list) use, seeded with the two Sidekicks' current manifests
// so jess offers both.
function makeBucket() {
  const base = makeFakeR2({
    "sidekicks/reminders/current.json": JSON.stringify({ version: "b5", scriptHashes: [], tools: "tools.js" }),
    "sidekicks/reminders/b5/manifest.json": REMINDERS_MANIFEST,
    "sidekicks/hydration/current.json": JSON.stringify({ version: "h3", scriptHashes: [], tools: "tools.js" }),
    "sidekicks/hydration/h3/manifest.json": HYDRATION_MANIFEST,
  });

  async function listObjects(options?: { prefix?: string; delimiter?: string }) {
    const prefix = options?.prefix ?? "";
    const delimiter = options?.delimiter;
    const objects: { key: string }[] = [];
    const delimitedPrefixes: string[] = [];
    for (const key of base.keys()) {
      if (!key.startsWith(prefix)) {
        continue;
      }
      const rest = key.slice(prefix.length);
      const cut = delimiter === undefined ? -1 : rest.indexOf(delimiter);
      if (cut === -1) {
        objects.push({ key });
        continue;
      }
      const folder = prefix + rest.slice(0, cut + 1);
      if (!delimitedPrefixes.includes(folder)) {
        delimitedPrefixes.push(folder);
      }
    }
    return { objects, delimitedPrefixes, truncated: false };
  }

  async function deleteKeys(keys: string | string[]) {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const key of list) {
      await base.delete(key);
    }
  }

  return { ...base, list: listObjects, delete: deleteKeys };
}

function makeEnv() {
  return { DB: makeMigratedD1(), BUNDLES: makeBucket(), FILES: makeBucket() };
}

type TestEnv = ReturnType<typeof makeEnv>;

function fakeExecutionContext() {
  const pending: Promise<unknown>[] = [];
  function waitUntil(promise: Promise<unknown>) {
    pending.push(promise);
  }
  function passThroughOnException() {}
  return { context: { waitUntil, passThroughOnException, props: {} } as unknown as ExecutionContext, pending };
}

/* ---------- Calls ---------- */

async function createGuestFrom(env: TestEnv, clientIp: string | null) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (clientIp !== null) {
    headers["CF-Connecting-IP"] = clientIp;
  }
  return app.request("/auth/guest", { method: "POST", headers, body: "{}" }, env);
}

async function createGuest(env: TestEnv, clientIp: string | null = null): Promise<GuestReply> {
  const response = await createGuestFrom(env, clientIp);
  expect(response.status).toBe(200);
  return (await response.json()) as GuestReply;
}

async function postJson(env: TestEnv, path: string, body: unknown, token: string) {
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  return app.request(path, { method: "POST", headers, body: JSON.stringify(body) }, env);
}

// The guest's passkey goes on the same account (auth.ts /auth/guest/register)
async function saveGuest(env: TestEnv, guest: GuestReply, name: string) {
  const authenticator = await makeSoftAuthenticator({ rpId: RELYING_PARTY_ID, origin: EXPECTED_ORIGIN });
  const optionsResponse = await postJson(env, "/auth/guest/register/options", { name }, guest.token);
  expect(optionsResponse.status).toBe(200);
  const optionsReply = (await optionsResponse.json()) as OptionsReply;
  const credential = await authenticator.register(optionsReply.options);
  const verifyResponse = await postJson(env, "/auth/guest/register/verify", { challengeId: optionsReply.challengeId, credential }, guest.token);
  expect(verifyResponse.status).toBe(200);
}

function repairForm(sidekickId: string, transcript: string, clientReportId?: string): FormData {
  const form = new FormData();
  form.set("sidekickId", sidekickId);
  form.set("kind", "change");
  form.set("transcript", transcript);
  if (clientReportId !== undefined) {
    form.set("clientReportId", clientReportId);
  }
  return form;
}

async function postRepair(env: TestEnv, token: string, sidekickId: string, transcript: string, clientReportId?: string) {
  const body = repairForm(sidekickId, transcript, clientReportId);
  return app.request("/repairs", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body }, env);
}

async function fileRepairs(env: TestEnv, token: string, count: number) {
  for (let index = 0; index < count; index += 1) {
    const response = await postRepair(env, token, "reminders", `make the title bigger ${index}`);
    expect(response.status).toBe(201);
  }
}

function countRows(env: TestEnv, sql: string, ...params: Array<string | number>): number {
  const rows = env.DB.query(sql, ...params);
  return Number(rows[0].count);
}

function repairCount(env: TestEnv, userId: string): number {
  return countRows(env, "SELECT COUNT(*) AS count FROM repair_reports WHERE user_id = ?", userId);
}

function userExists(env: TestEnv, userId: string): boolean {
  return countRows(env, "SELECT COUNT(*) AS count FROM users WHERE id = ?", userId) === 1;
}

function ageAccount(env: TestEnv, userId: string, ageMs: number) {
  env.DB.execute("UPDATE users SET created_at = ? WHERE id = ?", new Date(Date.now() - ageMs).toISOString(), userId);
}

/* ---------- 1. Repairs ---------- */

describe("a guest repairs only Reminders, at most 5 times", () => {
  it("takes 5 repairs on Reminders and refuses the 6th with 403 and the save text", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);
    await fileRepairs(env, guest.token, 5);
    const sixth = await postRepair(env, guest.token, "reminders", "and the font");
    expect(sixth.status).toBe(403);
    const refusal = (await sixth.json()) as Refusal;
    expect(refusal).toEqual({ error: GUEST_REPAIR_LIMIT_TEXT, reason: "guest-repair-limit" });
    expect(GUEST_REPAIR_LIMIT_TEXT).toBe("Save your account to keep editing.");
    expect(repairCount(env, guest.user.id)).toBe(5);
  });

  it("refuses any other Sidekick, even the first repair", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);
    const response = await postRepair(env, guest.token, "hydration", "make the glass blue");
    expect(response.status).toBe(403);
    const refusal = (await response.json()) as Refusal;
    expect(refusal).toEqual({ error: GUEST_REMINDERS_ONLY_TEXT, reason: "guest-reminders-only" });
    expect(GUEST_REMINDERS_ONLY_TEXT).toBe("Only Reminders while you try Midas.");
    expect(repairCount(env, guest.user.id)).toBe(0);
  });

  it("answers a retry of a stored report as before, without counting it again", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);
    await fileRepairs(env, guest.token, 4);
    const fifth = await postRepair(env, guest.token, "reminders", "fifth", "client-report-5");
    expect(fifth.status).toBe(201);
    const retry = await postRepair(env, guest.token, "reminders", "fifth", "client-report-5");
    expect(retry.status).toBe(200);
    expect(repairCount(env, guest.user.id)).toBe(5);
  });

  it("a saved account is unrestricted: a 6th repair and another Sidekick both go through", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);
    await fileRepairs(env, guest.token, 5);
    await saveGuest(env, guest, "Sam");
    const sixth = await postRepair(env, guest.token, "reminders", "and the font");
    expect(sixth.status).toBe(201);
    const water = await postRepair(env, guest.token, "hydration", "make the glass blue");
    expect(water.status).toBe(201);
    expect(repairCount(env, guest.user.id)).toBe(7);
  });

  it("an answer to a question card or an undo on an existing report creates no new report", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);
    await fileRepairs(env, guest.token, 5);
    const rows = env.DB.query("SELECT id FROM repair_reports WHERE user_id = ? LIMIT 1", guest.user.id);
    const reportId = String(rows[0].id);
    // Neither route files a report: no card is waiting (409), nothing to undo (409)
    const answer = await postJson(env, `/repairs/${reportId}/answer`, { text: "bigger" }, guest.token);
    expect(answer.status).toBe(409);
    const undo = await postJson(env, `/repairs/${reportId}/undo`, {}, guest.token);
    expect(undo.status).toBe(409);
    expect(repairCount(env, guest.user.id)).toBe(5);
  });
});

/* ---------- 1b. The same limits through jess ---------- */

function repairToolCall(sidekick: string) {
  const message = {
    role: "assistant",
    content: null,
    tool_calls: [{ id: "c1", type: "function", function: { name: "midas__repair_request", arguments: JSON.stringify({ sidekick, kind: "change", request: "make it blue" }) } }],
  };
  return new Response(JSON.stringify({ choices: [{ message }] }), { status: 200, headers: { "content-type": "application/json" } });
}

async function askJess(env: TestEnv, token: string, sidekick: string) {
  const { context, pending } = fakeExecutionContext();
  const body = {
    transcript: "make it blue",
    now: "2026-11-28T17:00:00.000Z",
    timeZone: "America/Los_Angeles",
    locale: "en-US",
    sidekicks: [
      { id: "reminders", context: { lists: [], items: [] } },
      { id: "hydration", context: {} },
    ],
  };
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const response = await app.request("/voice/jess", { method: "POST", headers, body: JSON.stringify(body) }, { ...env, OPENROUTER_API_KEY: "sk-or-test" }, context);
  await Promise.all(pending);
  expect(response.status).toBe(200);
  const reply = (await response.json()) as { status: string; reason?: string; sidekickId?: string };
  return { reply, sidekick };
}

describe("jess files no repair a guest may not file", () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchMock = vi.spyOn(globalThis, "fetch");
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it("refuses a guest's jess repair on another Sidekick, and a 6th on Reminders", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);

    async function answerHydration() {
      return repairToolCall("hydration");
    }
    fetchMock.mockImplementation(answerHydration);
    const water = await askJess(env, guest.token, "hydration");
    expect(water.reply).toMatchObject({ status: "not-done", reason: "guest-reminders-only" });
    expect(repairCount(env, guest.user.id)).toBe(0);

    async function answerReminders() {
      return repairToolCall("reminders");
    }
    fetchMock.mockImplementation(answerReminders);
    const first = await askJess(env, guest.token, "reminders");
    expect(first.reply.status).toBe("repair");
    expect(repairCount(env, guest.user.id)).toBe(1);

    await fileRepairs(env, guest.token, 4);
    const sixth = await askJess(env, guest.token, "reminders");
    expect(sixth.reply).toMatchObject({ status: "not-done", reason: "guest-repair-limit" });
    expect(repairCount(env, guest.user.id)).toBe(5);
  });

  it("a saved account's jess repair on another Sidekick goes through", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);
    await saveGuest(env, guest, "Sam");
    async function answerHydration() {
      return repairToolCall("hydration");
    }
    fetchMock.mockImplementation(answerHydration);
    const water = await askJess(env, guest.token, "hydration");
    expect(water.reply.status).toBe("repair");
    expect(repairCount(env, guest.user.id)).toBe(1);
  });
});

/* ---------- 2. Guest creation per IP ---------- */

describe("POST /auth/guest: at most 10 guests per client IP in 24 hours", () => {
  it("refuses the 11th from one IP with 429 and short text; another IP still gets one", async () => {
    const env = makeEnv();
    for (let index = 0; index < 10; index += 1) {
      await createGuest(env, "203.0.113.7");
    }
    const eleventh = await createGuestFrom(env, "203.0.113.7");
    expect(eleventh.status).toBe(429);
    const refusal = (await eleventh.json()) as Refusal;
    expect(refusal).toEqual({ error: GUEST_SIGNUP_LIMIT_TEXT, reason: "guest-signup-limit" });
    expect(countRows(env, "SELECT COUNT(*) AS count FROM users WHERE substr(name, 1, 7) = '~guest-'")).toBe(10);

    const otherIp = await createGuestFrom(env, "198.51.100.2");
    expect(otherIp.status).toBe(200);
  });

  it("counts only the last 24 hours", async () => {
    const env = makeEnv();
    for (let index = 0; index < 10; index += 1) {
      await createGuest(env, "203.0.113.7");
    }
    env.DB.execute("UPDATE guest_signups SET created_at = ?", new Date(Date.now() - DAY_MS - 60_000).toISOString());
    const nextDay = await createGuestFrom(env, "203.0.113.7");
    expect(nextDay.status).toBe(200);
  });

  it("keeps only a hash of the IP, and the cron forgets it after the window", async () => {
    const env = makeEnv();
    await createGuest(env, "203.0.113.7");
    const stored = env.DB.query("SELECT ip_hash FROM guest_signups");
    expect(stored.length).toBe(1);
    const ipHash = String(stored[0].ip_hash);
    expect(ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(ipHash).not.toContain("203.0.113.7");

    env.DB.execute("UPDATE guest_signups SET created_at = ?", new Date(Date.now() - DAY_MS - 60_000).toISOString());
    const result = await removeStaleGuests(env as unknown as DeletionBindings, Date.now());
    expect(result.forgottenIps).toBe(1);
    const after = env.DB.query("SELECT ip_hash FROM guest_signups");
    expect(after[0].ip_hash).toBeNull();
  });
});

/* ---------- 3. Cleanup ---------- */

describe("the daily cron removes guests never saved after 7 days", () => {
  it("removes an 8-day-old guest with its repaired copy; keeps a 6-day-old guest and a saved account", async () => {
    const env = makeEnv();
    const old = await createGuest(env);
    const recent = await createGuest(env);
    const saved = await createGuest(env);
    await saveGuest(env, saved, "Sam");
    ageAccount(env, old.user.id, 8 * DAY_MS);
    ageAccount(env, recent.user.id, 6 * DAY_MS);
    ageAccount(env, saved.user.id, 30 * DAY_MS);
    await fileRepairs(env, old.token, 2);
    await env.BUNDLES.put(`sidekicks/reminders/users/${old.user.id}/v9/index.html`, "<p>old</p>");
    await env.BUNDLES.put(`sidekicks/reminders/users/${saved.user.id}/v9/index.html`, "<p>saved</p>");

    // Through the Worker's real scheduled() handler, so the cron wiring is checked too
    const { context, pending } = fakeExecutionContext();
    await worker.scheduled({} as ScheduledController, env as never, context);
    await Promise.all(pending);

    expect(userExists(env, old.user.id)).toBe(false);
    expect(repairCount(env, old.user.id)).toBe(0);
    expect(env.BUNDLES.keys()).not.toContain(`sidekicks/reminders/users/${old.user.id}/v9/index.html`);
    expect(userExists(env, recent.user.id)).toBe(true);
    expect(userExists(env, saved.user.id)).toBe(true);
    expect(env.BUNDLES.keys()).toContain(`sidekicks/reminders/users/${saved.user.id}/v9/index.html`);
  });

  it("never removes a saved account, however old, and logs the count", async () => {
    const env = makeEnv();
    const saved = await createGuest(env);
    await saveGuest(env, saved, "Priya");
    ageAccount(env, saved.user.id, 400 * DAY_MS);
    const stale = await createGuest(env);
    ageAccount(env, stale.user.id, 9 * DAY_MS);
    const logSpy = vi.spyOn(console, "log");
    const result = await removeStaleGuests(env as unknown as DeletionBindings, Date.now());
    const logged = logSpy.mock.calls.map(firstArgumentText);
    logSpy.mockRestore();
    expect(result).toMatchObject({ removed: 1, failed: 0 });
    expect(userExists(env, saved.user.id)).toBe(true);
    expect(userExists(env, stale.user.id)).toBe(false);
    expect(logged).toContain(JSON.stringify({ event: "guest-cleanup", removed: 1, failed: 0, forgottenIps: 0 }));
  });

  it("takes at most the batch limit a run, oldest first; the next run takes the rest", async () => {
    const env = makeEnv();
    const guests: GuestReply[] = [];
    for (let index = 0; index < 3; index += 1) {
      const guest = await createGuest(env);
      ageAccount(env, guest.user.id, (10 + index) * DAY_MS);
      guests.push(guest);
    }
    const firstRun = await removeStaleGuests(env as unknown as DeletionBindings, Date.now(), 2);
    expect(firstRun.removed).toBe(2);
    // The oldest two (12 and 11 days) went; the 10-day-old one waits for the next run
    expect(userExists(env, guests[2].user.id)).toBe(false);
    expect(userExists(env, guests[1].user.id)).toBe(false);
    expect(userExists(env, guests[0].user.id)).toBe(true);
    const secondRun = await removeStaleGuests(env as unknown as DeletionBindings, Date.now(), 2);
    expect(secondRun.removed).toBe(1);
    expect(userExists(env, guests[0].user.id)).toBe(false);
  });
});

function firstArgumentText(call: unknown[]): string {
  return String(call[0]);
}
