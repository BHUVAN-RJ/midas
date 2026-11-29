import { describe, expect, it } from "vitest";
import app from "../src/index";
import { EXPECTED_ORIGIN, RELYING_PARTY_ID } from "../src/auth";
import { discardGuestAccount, GUEST_NAME_PREFIX, isGuestAccount } from "../src/guest-accounts";
import type { DeletionBindings } from "../src/account-deletion";
import { makeMigratedD1 } from "./helpers/migrated-d1";
import { makeSoftAuthenticator } from "./helpers/soft-authenticator";

// Guest accounts (first run, edit first; founder, 2026-11-28, docs/briefs/first-run-edit-first.md
// section 3 and 6): a new install gets an account with no passkey, step 6 attaches the passkey and
// the name to that same account, and Sign In with an existing passkey discards the guest.

type OptionsReply = { challengeId: string; options: { challenge: string; user: { id: string; name: string } } };
type GuestReply = { token: string; user: { id: string; name: string; guest?: boolean } };
type SessionReply = { token: string; user: { id: string; name: string } };

// An R2 bucket in memory with what the guest discard uses: list (prefix, delimiter), delete of
// one key or a list of keys.
function makeBucket(seedKeys: string[] = []) {
  const stored = new Set<string>(seedKeys);

  async function listObjects(options?: { prefix?: string; delimiter?: string }) {
    const prefix = options?.prefix ?? "";
    const delimiter = options?.delimiter;
    const objects: { key: string }[] = [];
    const delimitedPrefixes: string[] = [];
    const sortedKeys = Array.from(stored).sort();
    for (const key of sortedKeys) {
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
      stored.delete(key);
    }
  }

  function keys(): string[] {
    return Array.from(stored).sort();
  }

  return { list: listObjects, delete: deleteKeys, keys };
}

function makeEnv(bundleKeys: string[] = []) {
  return { DB: makeMigratedD1(), BUNDLES: makeBucket(bundleKeys), FILES: makeBucket() };
}

type TestEnv = ReturnType<typeof makeEnv>;

async function postJson(env: TestEnv, path: string, body: unknown, token: string | null = null) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`;
  }
  return app.request(path, { method: "POST", headers, body: JSON.stringify(body) }, env);
}

async function getMe(env: TestEnv, token: string) {
  return app.request("/auth/me", { headers: { Authorization: `Bearer ${token}` } }, env);
}

async function createGuest(env: TestEnv): Promise<GuestReply> {
  const response = await postJson(env, "/auth/guest", {});
  expect(response.status).toBe(200);
  return (await response.json()) as GuestReply;
}

function newAuthenticator() {
  return makeSoftAuthenticator({ rpId: RELYING_PARTY_ID, origin: EXPECTED_ORIGIN });
}

async function saveGuest(env: TestEnv, guest: GuestReply, name: string, authenticator: Awaited<ReturnType<typeof newAuthenticator>>) {
  const optionsResponse = await postJson(env, "/auth/guest/register/options", { name }, guest.token);
  const optionsReply = (await optionsResponse.json()) as OptionsReply;
  const credential = await authenticator.register(optionsReply.options);
  const verifyResponse = await postJson(env, "/auth/guest/register/verify", { challengeId: optionsReply.challengeId, credential }, guest.token);
  return { optionsResponse, optionsReply, verifyResponse };
}

async function registerUser(env: TestEnv, name: string, authenticator: Awaited<ReturnType<typeof newAuthenticator>>): Promise<SessionReply> {
  const optionsResponse = await postJson(env, "/auth/register/options", { name });
  const optionsReply = (await optionsResponse.json()) as OptionsReply;
  const credential = await authenticator.register(optionsReply.options);
  const verifyResponse = await postJson(env, "/auth/register/verify", { challengeId: optionsReply.challengeId, credential });
  return (await verifyResponse.json()) as SessionReply;
}

async function signInPresenting(env: TestEnv, authenticator: Awaited<ReturnType<typeof newAuthenticator>>, presentedToken: string | null) {
  const optionsResponse = await postJson(env, "/auth/login/options", {});
  const optionsReply = (await optionsResponse.json()) as OptionsReply;
  const credential = await authenticator.assert(optionsReply.options);
  return postJson(env, "/auth/login/verify", { challengeId: optionsReply.challengeId, credential }, presentedToken);
}

function assignedSidekicks(env: TestEnv, userId: string): string[] {
  const rows = env.DB.query("SELECT sidekick_id FROM assignments WHERE user_id = ? ORDER BY assigned_at, sidekick_id", userId);
  return rows.map(function sidekickOf(row) {
    return String(row.sidekick_id);
  });
}

function addOp(env: TestEnv, userId: string, key: string) {
  env.DB.execute("INSERT INTO ops (op_id, user_id, sidekick_id, key, value, deleted, client_time, received_at) VALUES (?, ?, 'reminders', ?, '{}', 0, NULL, '2026-11-28T00:00:00.000Z')", `${userId}-${key}`, userId, key);
}

function countRows(env: TestEnv, table: string, userId: string): number {
  const rows = env.DB.query(`SELECT COUNT(*) AS count FROM ${table} WHERE ${table === "users" ? "id" : "user_id"} = ?`, userId);
  return Number(rows[0].count);
}

describe("POST /auth/guest: an account from the first second", () => {
  it("gives a session, the starter Sidekicks and no passkey; /auth/me says guest", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);
    expect(guest.user.guest).toBe(true);
    expect(guest.user.name.startsWith(GUEST_NAME_PREFIX)).toBe(true);
    expect(assignedSidekicks(env, guest.user.id)).toEqual(["jess", "make", "reminders", "hydration", "todo"]);
    expect(countRows(env, "passkeys", guest.user.id)).toBe(0);

    const meResponse = await getMe(env, guest.token);
    expect(meResponse.status).toBe(200);
    const me = (await meResponse.json()) as { user: { id: string; guest?: boolean } };
    expect(me.user.id).toBe(guest.user.id);
    expect(me.user.guest).toBe(true);
  });

  it("gives every install its own account", async () => {
    const env = makeEnv();
    const first = await createGuest(env);
    const second = await createGuest(env);
    expect(first.user.id).not.toBe(second.user.id);
    expect(first.token).not.toBe(second.token);
  });

  it("never lets a person pick a guest name", async () => {
    const env = makeEnv();
    const plain = await postJson(env, "/auth/register/options", { name: `${GUEST_NAME_PREFIX}abc` });
    expect(plain.status).toBe(400);
    const guest = await createGuest(env);
    const attach = await postJson(env, "/auth/guest/register/options", { name: `${GUEST_NAME_PREFIX}abc` }, guest.token);
    expect(attach.status).toBe(400);
  });
});

describe("POST /auth/guest/register: the passkey goes on the same account", () => {
  it("keeps the id, the session and the Sidekicks; sets the name; no longer a guest", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);
    addOp(env, guest.user.id, "reminder:sample0");
    const authenticator = await newAuthenticator();
    const { optionsReply, verifyResponse } = await saveGuest(env, guest, "  Sam  ", authenticator);

    // The passkey's user handle is the guest's own id
    expect(optionsReply.options.user.id).toBe(guest.user.id);
    expect(optionsReply.options.user.name).toBe("Sam");
    expect(verifyResponse.status).toBe(200);
    const saved = (await verifyResponse.json()) as { user: { id: string; name: string } };
    expect(saved.user).toEqual({ id: guest.user.id, name: "Sam" });

    const meResponse = await getMe(env, guest.token);
    expect(meResponse.status).toBe(200);
    const me = (await meResponse.json()) as { user: { id: string; name: string; guest?: boolean } };
    expect(me.user).toEqual({ id: guest.user.id, name: "Sam" });
    expect(countRows(env, "passkeys", guest.user.id)).toBe(1);
    expect(countRows(env, "ops", guest.user.id)).toBe(1);
    expect(assignedSidekicks(env, guest.user.id)).toEqual(["jess", "make", "reminders", "hydration", "todo"]);
    expect(await isGuestAccount(env.DB as unknown as D1Database, guest.user.id)).toBe(false);
  });

  it("then signs in with that passkey like any account", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);
    const authenticator = await newAuthenticator();
    await saveGuest(env, guest, "Sam", authenticator);
    const response = await signInPresenting(env, authenticator, null);
    expect(response.status).toBe(200);
    const session = (await response.json()) as SessionReply;
    expect(session.user).toEqual({ id: guest.user.id, name: "Sam" });
  });

  it("refuses a taken name, and a second save", async () => {
    const env = makeEnv();
    await registerUser(env, "Priya", await newAuthenticator());
    const guest = await createGuest(env);
    const taken = await postJson(env, "/auth/guest/register/options", { name: "priya" }, guest.token);
    expect(taken.status).toBe(409);

    await saveGuest(env, guest, "Sam", await newAuthenticator());
    const again = await postJson(env, "/auth/guest/register/options", { name: "Other" }, guest.token);
    expect(again.status).toBe(409);
  });

  it("needs the guest's own session and its own challenge", async () => {
    const env = makeEnv();
    const noSession = await postJson(env, "/auth/guest/register/options", { name: "Sam" });
    expect(noSession.status).toBe(401);

    const first = await createGuest(env);
    const second = await createGuest(env);
    const authenticator = await newAuthenticator();
    const optionsResponse = await postJson(env, "/auth/guest/register/options", { name: "Sam" }, first.token);
    const optionsReply = (await optionsResponse.json()) as OptionsReply;
    const credential = await authenticator.register(optionsReply.options);
    const wrongAccount = await postJson(env, "/auth/guest/register/verify", { challengeId: optionsReply.challengeId, credential }, second.token);
    expect(wrongAccount.status).toBe(400);
    expect(countRows(env, "passkeys", first.user.id)).toBe(0);
    expect(countRows(env, "passkeys", second.user.id)).toBe(0);
  });

  it("refuses a saved account (it has a passkey)", async () => {
    const env = makeEnv();
    const person = await registerUser(env, "Priya", await newAuthenticator());
    const response = await postJson(env, "/auth/guest/register/options", { name: "Sam" }, person.token);
    expect(response.status).toBe(409);
  });
});

describe("Sign In discards the guest the phone had", () => {
  it("removes the guest's rows, sessions and repaired copies; keeps the signed-in account", async () => {
    const env = makeEnv();
    const authenticator = await newAuthenticator();
    const person = await registerUser(env, "Priya", authenticator);
    addOp(env, person.user.id, "reminder:mine");
    const guest = await createGuest(env);
    addOp(env, guest.user.id, "reminder:sample0");
    env.BUNDLES = makeBucket([
      "sidekicks/reminders/1/index.html",
      `sidekicks/reminders/users/${guest.user.id}/2/index.html`,
      `sidekicks/reminders/users/${person.user.id}/3/index.html`,
    ]);

    const response = await signInPresenting(env, authenticator, guest.token);
    expect(response.status).toBe(200);
    const session = (await response.json()) as SessionReply;
    expect(session.user.id).toBe(person.user.id);

    expect(countRows(env, "users", guest.user.id)).toBe(0);
    expect(countRows(env, "sessions", guest.user.id)).toBe(0);
    expect(countRows(env, "ops", guest.user.id)).toBe(0);
    expect(countRows(env, "assignments", guest.user.id)).toBe(0);
    expect(env.BUNDLES.keys()).toEqual(["sidekicks/reminders/1/index.html", `sidekicks/reminders/users/${person.user.id}/3/index.html`]);
    expect((await getMe(env, guest.token)).status).toBe(401);

    expect(countRows(env, "ops", person.user.id)).toBe(1);
    expect(assignedSidekicks(env, person.user.id)).toEqual(["jess", "make", "reminders", "hydration", "todo"]);
  });

  it("never removes an account that has a passkey, whatever token comes with the sign in", async () => {
    const env = makeEnv();
    const priyaKey = await newAuthenticator();
    const samKey = await newAuthenticator();
    const priya = await registerUser(env, "Priya", priyaKey);
    await registerUser(env, "Sam", samKey);
    const response = await signInPresenting(env, samKey, priya.token);
    expect(response.status).toBe(200);
    expect(countRows(env, "users", priya.user.id)).toBe(1);
    expect((await getMe(env, priya.token)).status).toBe(200);
  });

  it("a saved guest is no longer a guest and is never discarded", async () => {
    const env = makeEnv();
    const guest = await createGuest(env);
    await saveGuest(env, guest, "Sam", await newAuthenticator());
    const removed = await discardGuestAccount(env as unknown as DeletionBindings, guest.user.id);
    expect(removed).toBe(false);
    expect(countRows(env, "users", guest.user.id)).toBe(1);
  });
});
