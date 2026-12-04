import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import app from "../src/index";
import { EXPECTED_ORIGIN, RELYING_PARTY_ID } from "../src/auth";
import { GUEST_NAME_PREFIX } from "../src/guest-accounts";
import { STAGING_EXTRA_SIDEKICK_IDS, STARTER_SIDEKICK_IDS } from "../src/starter-sidekicks";
import { GUEST_NAME_LIKE, assignToEveryoneButGuestsSql, assignmentCountsButGuestsSql } from "../scripts/db-tools.mjs";
import { makeMigratedD1 } from "./helpers/migrated-d1";
import { makeSoftAuthenticator } from "./helpers/soft-authenticator";

// Every Sidekick moves to the new repair line, staging first (founder, 2026-11-29, answer 4):
// on staging every account but guests gets every Sidekick, and one a person deleted comes back.
// - scripts/assign-sidekicks-to-everyone.mjs does it for existing accounts (SQL below) and refuses live;
// - a new full account on staging gets the same extras at sign-up and when a guest saves its passkey,
//   never at guest creation; live (SERVE_TEST_APP unset) is unchanged.

// Every built Sidekick: each folder under sidekicks/ with a manifest.json. Read from disk, not kept by
// hand, so a Sidekick built but not assigned fails here ("assign all means all", founder, 2026-12-03).
const SIDEKICKS_FOLDER = join(__dirname, "..", "..", "sidekicks");

function builtSidekickIds(): string[] {
  const entries = readdirSync(SIDEKICKS_FOLDER, { withFileTypes: true });
  const ids: string[] = [];
  for (const entry of entries) {
    const hasManifest = entry.isDirectory() && existsSync(join(SIDEKICKS_FOLDER, entry.name, "manifest.json"));
    if (hasManifest) {
      ids.push(entry.name);
    }
  }
  return ids.sort();
}

const ALL_SIDEKICKS = builtSidekickIds();
const TIME = new Date("2026-11-29T20:00:00.000Z");

type TestDb = ReturnType<typeof makeMigratedD1>;
type OptionsReply = { challengeId: string; options: { challenge: string; user: { id: string; name: string } } };
type SessionReply = { token: string; user: { id: string; name: string } };

function addUser(db: TestDb, userId: string, name: string) {
  db.execute("INSERT INTO users (id, name, created_at) VALUES (?, ?, 'then')", userId, name);
}

function activeSidekicks(db: TestDb, userId: string): string[] {
  const rows = db.query("SELECT sidekick_id FROM assignments WHERE user_id = ? AND removed_at IS NULL ORDER BY assigned_at, sidekick_id", userId);
  return rows.map(function sidekickOf(row) {
    return String(row.sidekick_id);
  });
}

describe("the assign SQL: every account but guests", () => {
  function seeded() {
    const db = makeMigratedD1();
    addUser(db, "u-priya", "Priya");
    addUser(db, "u-sam", "Sam");
    addUser(db, "u-guest", `${GUEST_NAME_PREFIX}u-guest`);
    // Priya deleted Money on 2026-11-20; Sam has it on his home since then
    db.execute("INSERT INTO assignments (user_id, sidekick_id, assigned_at, removed_at) VALUES ('u-priya', 'money', '2026-11-01T00:00:00.000Z', '2026-11-20T00:00:00.000Z')");
    db.execute("INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES ('u-sam', 'money', '2026-11-01T00:00:00.000Z')");
    return db;
  }

  it("the guest pattern is the guest name prefix", () => {
    expect(GUEST_NAME_LIKE).toBe(`${GUEST_NAME_PREFIX}%`);
  });

  it("gives it to every account but guests, brings back a deleted one at the end, keeps one on the home in place", () => {
    const db = seeded();
    db.execute(assignToEveryoneButGuestsSql("money", TIME));
    const rows = db.query("SELECT user_id, assigned_at, removed_at FROM assignments WHERE sidekick_id = 'money' ORDER BY user_id");
    expect(rows).toEqual([
      { user_id: "u-priya", assigned_at: TIME.toISOString(), removed_at: null },
      { user_id: "u-sam", assigned_at: "2026-11-01T00:00:00.000Z", removed_at: null },
    ]);
    expect(activeSidekicks(db, "u-guest")).toEqual([]);
  });

  it("a second run changes nothing", () => {
    const db = seeded();
    db.execute(assignToEveryoneButGuestsSql("alarm", TIME));
    const firstRun = db.query("SELECT * FROM assignments ORDER BY user_id, sidekick_id");
    db.execute(assignToEveryoneButGuestsSql("alarm", new Date("2026-11-30T00:00:00.000Z")));
    expect(db.query("SELECT * FROM assignments ORDER BY user_id, sidekick_id")).toEqual(firstRun);
  });

  it("counts accounts, accounts that have it, and guests that have it", () => {
    const db = seeded();
    db.execute(assignToEveryoneButGuestsSql("money", TIME));
    expect(db.query(assignmentCountsButGuestsSql("money"))).toEqual([{ accounts: 2, active: 2, guests: 0 }]);
    db.execute("INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES ('u-guest', 'money', 'then')");
    expect(db.query(assignmentCountsButGuestsSql("money"))).toEqual([{ accounts: 2, active: 2, guests: 1 }]);
  });

  it("the script refuses live and runs only the SQL above", () => {
    const script = readFileSync(new URL("../scripts/assign-sidekicks-to-everyone.mjs", import.meta.url), "utf8");
    expect(script).toContain('if (environment.name !== "staging") {');
    expect(script).toContain("assignToEveryoneButGuestsSql(sidekickId, assignedAt)");
    expect(script).not.toContain("INSERT");
  });
});

describe("new accounts on staging get every Sidekick, guests stay as they are", () => {
  function makeEnv(serveTestApp: string | undefined) {
    const env: Record<string, unknown> = { DB: makeMigratedD1() };
    if (serveTestApp !== undefined) {
      env.SERVE_TEST_APP = serveTestApp;
    }
    return env as { DB: TestDb; SERVE_TEST_APP?: string };
  }

  async function postJson(env: object, path: string, body: unknown, token: string | null = null) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token !== null) {
      headers.Authorization = `Bearer ${token}`;
    }
    return app.request(path, { method: "POST", headers, body: JSON.stringify(body) }, env);
  }

  async function signUp(env: object, name: string): Promise<SessionReply> {
    const authenticator = await makeSoftAuthenticator({ rpId: RELYING_PARTY_ID, origin: EXPECTED_ORIGIN });
    const optionsReply = (await (await postJson(env, "/auth/register/options", { name })).json()) as OptionsReply;
    const credential = await authenticator.register(optionsReply.options);
    const verifyResponse = await postJson(env, "/auth/register/verify", { challengeId: optionsReply.challengeId, credential });
    expect(verifyResponse.status).toBe(200);
    return (await verifyResponse.json()) as SessionReply;
  }

  async function createGuest(env: object): Promise<SessionReply> {
    const response = await postJson(env, "/auth/guest", {});
    expect(response.status).toBe(200);
    return (await response.json()) as SessionReply;
  }

  async function saveGuest(env: object, guest: SessionReply, name: string) {
    const authenticator = await makeSoftAuthenticator({ rpId: RELYING_PARTY_ID, origin: EXPECTED_ORIGIN });
    const optionsReply = (await (await postJson(env, "/auth/guest/register/options", { name }, guest.token)).json()) as OptionsReply;
    const credential = await authenticator.register(optionsReply.options);
    const verifyResponse = await postJson(env, "/auth/guest/register/verify", { challengeId: optionsReply.challengeId, credential }, guest.token);
    expect(verifyResponse.status).toBe(200);
  }

  const BASE = ["jess", "make", ...STARTER_SIDEKICK_IDS];

  it("the folder read finds the built Sidekicks (cannot pass empty)", () => {
    expect(ALL_SIDEKICKS).toEqual(expect.arrayContaining(["reminders", "todo", "planner", "progress"]));
  });

  it("the extras are every Sidekick that is not a starter", () => {
    expect([...STARTER_SIDEKICK_IDS, ...STAGING_EXTRA_SIDEKICK_IDS].sort()).toEqual(ALL_SIDEKICKS);
  });

  it("staging: a passkey sign-up gets the starters, then every extra in order", async () => {
    const env = makeEnv("true");
    const reply = await signUp(env, "Priya");
    expect(activeSidekicks(env.DB, reply.user.id)).toEqual([...BASE.slice(0, 2).sort(), ...STARTER_SIDEKICK_IDS, ...STAGING_EXTRA_SIDEKICK_IDS]);
  });

  it("live (no SERVE_TEST_APP, or not \"true\"): a sign-up gets only jess, Make and the starters", async () => {
    for (const serveTestApp of [undefined, "false"]) {
      const env = makeEnv(serveTestApp);
      const reply = await signUp(env, "Sam");
      expect(activeSidekicks(env.DB, reply.user.id).sort()).toEqual([...BASE].sort());
    }
  });

  it("staging: a guest gets nothing extra; once it saves its passkey it gets the extras", async () => {
    const env = makeEnv("true");
    const guest = await createGuest(env);
    expect(activeSidekicks(env.DB, guest.user.id).sort()).toEqual([...BASE].sort());
    await saveGuest(env, guest, "Lena");
    expect(activeSidekicks(env.DB, guest.user.id).sort()).toEqual([...BASE, ...STAGING_EXTRA_SIDEKICK_IDS].sort());
  });

  it("live: a guest that saves its passkey gets nothing extra", async () => {
    const env = makeEnv(undefined);
    const guest = await createGuest(env);
    await saveGuest(env, guest, "Maya");
    expect(activeSidekicks(env.DB, guest.user.id).sort()).toEqual([...BASE].sort());
  });
});
