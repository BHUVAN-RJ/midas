import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import app from "../src/index";
import { makeFakeR2 } from "../test/helpers/fake-r2";
import { makeMigratedD1 } from "../test/helpers/migrated-d1";

// Habits sharing (founder, 2026-12-19, staging round brief section 5): a person's Habits space holds
// the habits they chose to share, read only for their friends. The server enforces it (lead,
// 2026-12-19): only the space owner writes or deletes a "habit:" record; a friend, with Midas or as
// a web guest, is refused even with a correct "by".

const OWNER = "u-bhuvan";
const FRIEND = "u-aman";
const SPACE = "sp_HaBiTs123456";
const TIME = "2026-12-19T18:00:00.000Z";
const RULE_ERROR = "only the owner changes their habits";

const manifest = JSON.parse(readFileSync(new URL("../../sidekicks/habits/manifest.json", import.meta.url), "utf8"));

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function makeEnv() {
  const bundles = makeFakeR2({
    "sidekicks/habits/current.json": JSON.stringify({ version: "v1", scriptHashes: [] }),
    "sidekicks/habits/v1/manifest.json": JSON.stringify({ ...manifest, id: "habits" }),
    "sidekicks/habits/v1/index.html": "<!doctype html><title>Habits</title>",
  });
  return { DB: makeMigratedD1(), BUNDLES: bundles, FILES: makeFakeR2() };
}

type TestEnv = ReturnType<typeof makeEnv>;
type Op = { key: string; value?: unknown; deleted?: boolean };
type PushReply = { accepted: string[]; rejected: Array<{ opId: string; error: string }> };

function addUser(env: TestEnv, userId: string): string {
  const token = `token-${userId}`;
  env.DB.execute("INSERT OR IGNORE INTO users (id, name, created_at) VALUES (?, ?, 'then')", userId, userId.slice(2));
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'then', ?)", sha256Hex(token), userId, Date.now() + 3600000);
  return token;
}

let opCounter = 0;

async function push(env: TestEnv, token: string, ops: Op[]): Promise<PushReply> {
  const fullOps = [];
  for (const op of ops) {
    opCounter += 1;
    fullOps.push({ opId: `hop-${String(opCounter).padStart(6, "0")}`, sidekickId: "habits", key: op.key, value: op.value, deleted: op.deleted ?? false, clientTime: TIME });
  }
  const response = await app.request("/sync/push", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ ops: fullOps }) }, env);
  expect(response.status).toBe(200);
  return (await response.json()) as PushReply;
}

async function postJson(env: TestEnv, path: string, token: string | null, body: unknown, headers: Record<string, string> = {}) {
  const allHeaders: Record<string, string> = { "Content-Type": "application/json", ...headers };
  if (token !== null) {
    allHeaders.Authorization = `Bearer ${token}`;
  }
  return app.request(path, { method: "POST", headers: allHeaders, body: JSON.stringify(body) }, env);
}

function k(innerKey: string): string {
  return `~${SPACE}/${innerKey}`;
}

function sharedHabit(by: string, days: string[]) {
  return { $type: "habits.habit", name: "Read 10 pages", schedule: { every: "day" }, startDay: "2026-12-07", days, by };
}

// Bhuvan's Habits space with one shared habit; Aman is a person in it, not yet joined.
async function makeSpace(env: TestEnv, ownerToken: string) {
  const reply = await push(env, ownerToken, [
    { key: k("space:info"), value: { $type: "midas.space", name: "Bhuvan's Habits", owner: "me" } },
    { key: k("person:me"), value: { $type: "midas.person", name: "Bhuvan" } },
    { key: k("person:aman"), value: { $type: "midas.person", name: "Aman" } },
    { key: k("habit:read"), value: sharedHabit("me", ["2026-12-18"]) },
  ]);
  expect(reply.rejected).toEqual([]);
}

async function inviteToken(env: TestEnv, ownerToken: string): Promise<string> {
  const response = await postJson(env, `/spaces/${SPACE}/invites`, ownerToken, { personId: "aman" });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { url: string };
  return body.url.slice(body.url.lastIndexOf("/") + 1);
}

function storedDays(env: TestEnv): unknown {
  const rows = env.DB.query("SELECT value FROM space_ops WHERE space_id = ? AND key = 'habit:read' ORDER BY seq DESC LIMIT 1", SPACE);
  const value = JSON.parse(String(rows[0].value)) as { days: string[] };
  return value.days;
}

describe("Habits: friends read shared habits, only the owner changes them (lead, 2026-12-19)", () => {
  it("lets the owner update and delete a shared habit", async () => {
    const env = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    const updated = await push(env, ownerToken, [{ key: k("habit:read"), value: sharedHabit("me", ["2026-12-18", "2026-12-19"]) }]);
    expect(updated.rejected).toEqual([]);
    expect(storedDays(env)).toEqual(["2026-12-18", "2026-12-19"]);
    const removed = await push(env, ownerToken, [{ key: k("habit:read"), deleted: true }]);
    expect(removed.rejected).toEqual([]);
  });

  it("refuses a joined Midas friend who writes, adds or deletes a habit in the owner's space", async () => {
    const env = makeEnv();
    const ownerToken = addUser(env, OWNER);
    const friendToken = addUser(env, FRIEND);
    await makeSpace(env, ownerToken);
    const claim = await postJson(env, "/invites/claim", friendToken, { token: await inviteToken(env, ownerToken) });
    expect(claim.status).toBe(200);

    const edited = await push(env, friendToken, [{ key: k("habit:read"), value: sharedHabit("aman", ["2026-12-01"]) }]);
    expect(edited.rejected.map(errorOf)).toEqual([RULE_ERROR]);
    const added = await push(env, friendToken, [{ key: k("habit:fake"), value: sharedHabit("aman", []) }]);
    expect(added.rejected.map(errorOf)).toEqual([RULE_ERROR]);
    const deleted = await push(env, friendToken, [{ key: k("habit:read"), deleted: true }]);
    expect(deleted.rejected.map(errorOf)).toEqual([RULE_ERROR]);
    expect(storedDays(env)).toEqual(["2026-12-18"]);

    // Their own person record is not a habit: the shared rules for it still apply as before
    const named = await push(env, friendToken, [{ key: k("person:aman"), value: { $type: "midas.person", name: "Aman K" } }]);
    expect(named.rejected).toEqual([]);
  });

  it("refuses a web guest who writes a habit through the store", async () => {
    const env = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    const opened = await app.request(`/i/${await inviteToken(env, ownerToken)}`, { method: "GET" }, env);
    expect(opened.status).toBe(302);
    const cookie = (opened.headers.get("Set-Cookie") ?? "").split(";")[0];
    const response = await postJson(env, "/_midas/store", null, { op: "set", key: k("habit:read"), value: sharedHabit("aman", []) }, { Cookie: cookie });
    const reply = (await response.json()) as { ok: boolean; error?: string };
    expect(reply).toEqual({ ok: false, error: RULE_ERROR });
    expect(storedDays(env)).toEqual(["2026-12-18"]);
  });
});

function errorOf(rejection: { error: string }): string {
  return rejection.error;
}
