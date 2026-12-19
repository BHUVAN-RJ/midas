import { createHash, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import app from "../src/index";
import { resetApnsTokenCache } from "../src/apns";
import { splitSpaceKey } from "../src/spaces";
import { makeFakeR2 } from "../test/helpers/fake-r2";
import { makeMigratedD1 } from "../test/helpers/migrated-d1";

// Sharing (founder, 2026-11-28; docs/SHARING.md). One protocol for every Sidekick: shared records
// are keys "~<spaceId>/<key>" pushed through /sync/push into the space's log; people join by a
// personal invite (Midas user: /invites/claim; no Midas: /i/<token> makes a web guest who uses
// the Sidekick's own page through /_midas/store). Split Bills: only the person paid confirms.

const OWNER = "u-bhuvan";
const FRIEND = "u-aman";
const STRANGER = "u-sam";
const SPACE = "sp_AbCdEf123456";
const OTHER_SPACE = "sp_ZyXwVu987654";
const TIME = "2026-11-28T18:00:00.000Z";
const KEY_P8 = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();

const SPLIT_TYPES = {
  "expense:": {
    $type: "split.expense",
    schema: {
      type: "object",
      required: ["title", "amount", "paidBy"],
      properties: {
        $type: { type: "string" },
        title: { type: "string", minLength: 1 },
        amount: { type: "integer", minimum: 1 },
        paidBy: { type: "string" },
        by: { type: "string" },
        notify: { type: "string" },
      },
    },
  },
  "payment:": { $type: "split.payment", schema: { type: "object", required: ["from", "to", "amount"], properties: { $type: { type: "string" }, from: { type: "string" }, to: { type: "string" }, amount: { type: "integer", minimum: 1 }, by: { type: "string" } } } },
  "confirm:": { $type: "split.confirm", schema: { type: "object", properties: { $type: { type: "string" }, by: { type: "string" }, at: { type: "string" } } } },
  "settings:": { $type: "split.settings", schema: { type: "object", properties: { $type: { type: "string" }, theme: { type: "string" } } } },
};

const GUEST_PAGE_HTML = "<!doctype html><title>Split</title><p>split page</p>";

type FetchCall = { url: string; body: Record<string, unknown> };

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function makeEnv() {
  resetApnsTokenCache();
  const calls: FetchCall[] = [];
  async function fakeApnsFetch(url: string, init: RequestInit): Promise<Response> {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(null, { status: 200 });
  }
  const bundles = makeFakeR2({
    "sidekicks/split-bills/current.json": JSON.stringify({ version: "v1", scriptHashes: [] }),
    "sidekicks/split-bills/v1/manifest.json": JSON.stringify({ id: "split-bills", name: "Split", icon: { symbol: "dollarsign", background: "#30D5C8" }, reads: [], types: SPLIT_TYPES }),
    "sidekicks/split-bills/v1/index.html": GUEST_PAGE_HTML,
  });
  const env = {
    DB: makeMigratedD1(),
    BUNDLES: bundles,
    FILES: makeFakeR2(),
    APNS_KEY_P8: KEY_P8,
    APNS_KEY_ID: "KEY1234567",
    APNS_TEAM_ID: "ZQ2JPFYL98",
    PUSH_FETCH: fakeApnsFetch,
  };
  return { env, calls };
}

type TestEnv = ReturnType<typeof makeEnv>["env"];

function addUser(env: TestEnv, userId: string): string {
  const token = `token-${userId}`;
  env.DB.execute("INSERT OR IGNORE INTO users (id, name, created_at) VALUES (?, ?, 'then')", userId, userId.slice(2));
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'then', ?)", sha256Hex(token), userId, Date.now() + 3600000);
  return token;
}

function addDevice(env: TestEnv, userId: string, deviceToken: string) {
  env.DB.execute("INSERT INTO push_devices (token, user_id, env, bundle_id, created_at, updated_at) VALUES (?, ?, 'sandbox', 'com.bhuvanrj.midas.test', 'then', 'then')", deviceToken, userId);
}

let opCounter = 0;
function nextOpId(): string {
  opCounter += 1;
  return `op-${String(opCounter).padStart(6, "0")}`;
}

type Op = { key: string; value?: unknown; deleted?: boolean; sidekickId?: string };
type PushReply = { accepted: string[]; rejected: Array<{ opId: string; error: string }> };

async function push(env: TestEnv, token: string, ops: Op[]): Promise<PushReply & { opIds: string[] }> {
  const fullOps = [];
  const opIds = [];
  for (const op of ops) {
    const opId = nextOpId();
    opIds.push(opId);
    fullOps.push({ opId, sidekickId: op.sidekickId ?? "split-bills", key: op.key, value: op.value, deleted: op.deleted ?? false, clientTime: TIME });
  }
  const response = await app.request("/sync/push", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ ops: fullOps }) }, env);
  expect(response.status).toBe(200);
  const reply = (await response.json()) as PushReply;
  return { ...reply, opIds };
}

async function postJson(env: TestEnv, path: string, token: string | null, body: unknown, headers: Record<string, string> = {}) {
  const allHeaders: Record<string, string> = { "Content-Type": "application/json", ...headers };
  if (token !== null) {
    allHeaders.Authorization = `Bearer ${token}`;
  }
  return app.request(path, { method: "POST", headers: allHeaders, body: JSON.stringify(body) }, env);
}

type PullReply = { spaces: Array<{ id: string; sidekickId: string; me: string; role: string; name: string | null }>; ops: Array<{ key: string; value: Record<string, unknown> | null; deleted: boolean; by: string; seq: number }>; cursors: Record<string, number>; more: boolean };

async function pull(env: TestEnv, token: string, cursors: Record<string, number> = {}): Promise<PullReply> {
  const response = await postJson(env, "/spaces/pull", token, { cursors });
  expect(response.status).toBe(200);
  return (await response.json()) as PullReply;
}

function expense(fields: Record<string, unknown>) {
  return { $type: "split.expense", title: "Dinner", amount: 6000, paidBy: "me", ...fields };
}

function k(innerKey: string, spaceId = SPACE): string {
  return `~${spaceId}/${innerKey}`;
}

// The owner makes a space with themself ("me") and Aman as a name only.
async function makeSpace(env: TestEnv, ownerToken: string) {
  const reply = await push(env, ownerToken, [
    { key: k("space:info"), value: { $type: "midas.space", name: "Tahoe Trip", owner: "me" } },
    { key: k("person:me"), value: { $type: "midas.person", name: "Bhuvan" } },
    { key: k("person:aman"), value: { $type: "midas.person", name: "Aman" } },
    { key: k("expense:e1"), value: expense({ by: "me" }) },
  ]);
  expect(reply.rejected).toEqual([]);
  return reply;
}

async function invite(env: TestEnv, token: string, personId: string, spaceId = SPACE): Promise<string> {
  const response = await postJson(env, `/spaces/${spaceId}/invites`, token, { personId });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { url: string; text: string };
  expect(body.url).toMatch(/\/i\/[A-Za-z0-9_-]{40,}$/);
  return body.url.slice(body.url.lastIndexOf("/") + 1);
}

async function joinedFriend(env: TestEnv) {
  const ownerToken = addUser(env, OWNER);
  const friendToken = addUser(env, FRIEND);
  await makeSpace(env, ownerToken);
  const inviteToken = await invite(env, ownerToken, "aman");
  const claim = await postJson(env, "/invites/claim", friendToken, { token: inviteToken });
  expect(claim.status).toBe(200);
  return { ownerToken, friendToken, inviteToken };
}

async function openAsGuest(env: TestEnv, inviteToken: string): Promise<string> {
  const response = await app.request(`/i/${inviteToken}`, { method: "GET" }, env);
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe("/g");
  const cookie = response.headers.get("Set-Cookie") ?? "";
  expect(cookie).toContain("HttpOnly");
  return cookie.split(";")[0];
}

async function guestStore(env: TestEnv, cookie: string, body: Record<string, unknown>) {
  const response = await postJson(env, "/_midas/store", null, body, { Cookie: cookie });
  return (await response.json()) as Record<string, unknown>;
}

describe("shared keys", () => {
  it("splits a shared key and leaves a personal key alone", () => {
    expect(splitSpaceKey(`~${SPACE}/expense:e1`)).toEqual({ spaceId: SPACE, innerKey: "expense:e1" });
    expect(splitSpaceKey("expense:e1")).toBeNull();
    expect(splitSpaceKey("~short/expense:e1")).toBeNull();
  });
});

describe("making a space through /sync/push", () => {
  it("stores shared ops in the space log, not in the user's own log, and personal ops as before", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    await push(env, ownerToken, [{ key: "settings:self", value: { $type: "split.settings", theme: "dark" } }]);
    const spaceRows = env.DB.query("SELECT key FROM space_ops WHERE space_id = ? ORDER BY seq", SPACE);
    expect(spaceRows.map(rowKey)).toEqual(["space:info", "person:me", "person:aman", "expense:e1"]);
    const ownRows = env.DB.query("SELECT key FROM ops WHERE user_id = ?", OWNER);
    expect(ownRows.map(rowKey)).toEqual(["settings:self"]);
    const people = env.DB.query("SELECT person_id, user_id, role FROM space_people WHERE space_id = ? ORDER BY person_id", SPACE);
    expect(people).toEqual([{ person_id: "aman", user_id: null, role: "member" }, { person_id: "me", user_id: OWNER, role: "owner" }]);
  });

  it("refuses a new space that does not start with its space record", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    const reply = await push(env, ownerToken, [{ key: k("expense:e1"), value: expense({}) }]);
    expect(reply.accepted).toEqual([]);
    expect(reply.rejected[0].error).toContain("space record");
  });

  it("refuses writes from someone not in the space", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    const strangerToken = addUser(env, STRANGER);
    await makeSpace(env, ownerToken);
    const reply = await push(env, strangerToken, [{ key: k("expense:e2"), value: expense({}) }]);
    expect(reply.rejected[0].error).toBe("not in this space");
  });

  it("refuses a shared value that does not fit the Sidekick's schema", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    const reply = await push(env, ownerToken, [{ key: k("expense:bad"), value: expense({ amount: -5 }) }]);
    expect(reply.rejected).toHaveLength(1);
  });

  it("refuses a write whose by is not the writer", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    const reply = await push(env, ownerToken, [{ key: k("expense:e2"), value: expense({ by: "aman" }) }]);
    expect(reply.rejected[0].error).toBe("by must be the writer");
  });

  it("refuses a write from another Sidekick into this space", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    const reply = await push(env, ownerToken, [{ key: k("item:milk"), value: { name: "Milk" }, sidekickId: "grocery" }]);
    expect(reply.rejected[0].error).toBe("this space belongs to another Sidekick");
  });

  it("keeps server-owned person fields: a page cannot mark someone joined", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    await push(env, ownerToken, [{ key: k("person:aman"), value: { $type: "midas.person", name: "Aman K", joinedAt: TIME, via: "midas" } }]);
    const reply = await pull(env, ownerToken);
    const aman = lastValue(reply, k("person:aman"));
    expect(aman?.name).toBe("Aman K");
    expect(aman?.joinedAt).toBeUndefined();
  });
});

describe("invites and joining with Midas", () => {
  it("lets the invited Midas user join as that person, see the whole history and write", async () => {
    const { env } = makeEnv();
    const { friendToken } = await joinedFriend(env);
    const reply = await pull(env, friendToken);
    expect(reply.spaces).toEqual([{ id: SPACE, sidekickId: "split-bills", me: "aman", role: "member", name: "Tahoe Trip" }]);
    expect(lastValue(reply, k("expense:e1"))?.title).toBe("Dinner");
    const aman = lastValue(reply, k("person:aman"));
    expect(aman?.via).toBe("midas");
    expect(typeof aman?.joinedAt).toBe("string");
    const assigned = env.DB.query("SELECT sidekick_id FROM assignments WHERE user_id = ?", FRIEND);
    expect(assigned).toEqual([{ sidekick_id: "split-bills" }]);
    const write = await push(env, friendToken, [{ key: k("expense:e2"), value: expense({ title: "Gas", paidBy: "aman", by: "aman" }) }]);
    expect(write.rejected).toEqual([]);
  });

  it("uses an invite once, and a new invite replaces the old one", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    const friendToken = addUser(env, FRIEND);
    const strangerToken = addUser(env, STRANGER);
    await makeSpace(env, ownerToken);
    const first = await invite(env, ownerToken, "aman");
    const second = await invite(env, ownerToken, "aman");
    const old = await postJson(env, "/invites/claim", friendToken, { token: first });
    expect(old.status).toBe(410);
    const ok = await postJson(env, "/invites/claim", friendToken, { token: second });
    expect(ok.status).toBe(200);
    const again = await postJson(env, "/invites/claim", strangerToken, { token: second });
    expect(again.status).toBe(410);
  });

  it("stores only the hash of an invite token", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    const token = await invite(env, ownerToken, "aman");
    const rows = env.DB.query("SELECT token_hash FROM space_invites");
    expect(rows).toEqual([{ token_hash: sha256Hex(token) }]);
  });

  it("does not invite someone who already joined, or a person not in the space", async () => {
    const { env } = makeEnv();
    const { ownerToken } = await joinedFriend(env);
    const joined = await postJson(env, `/spaces/${SPACE}/invites`, ownerToken, { personId: "aman" });
    expect(joined.status).toBe(409);
    const nobody = await postJson(env, `/spaces/${SPACE}/invites`, ownerToken, { personId: "ghost" });
    expect(nobody.status).toBe(404);
  });

  it("pulls only what is new after the cursors", async () => {
    const { env } = makeEnv();
    const { ownerToken, friendToken } = await joinedFriend(env);
    const first = await pull(env, friendToken);
    const second = await pull(env, friendToken, first.cursors);
    expect(second.ops).toEqual([]);
    await push(env, ownerToken, [{ key: k("expense:e3"), value: expense({ title: "Snacks", by: "me" }) }]);
    const third = await pull(env, friendToken, first.cursors);
    expect(third.ops.map(opKey)).toEqual([k("expense:e3")]);
  });
});

describe("Split Bills settle confirmation", () => {
  it("lets only the person paid confirm a payment, and only payer or payee write it", async () => {
    const { env } = makeEnv();
    const { ownerToken, friendToken } = await joinedFriend(env);
    const strangerToken = addUser(env, STRANGER);
    const payment = { $type: "split.payment", from: "aman", to: "me", amount: 3000, by: "aman" };
    const paid = await push(env, friendToken, [{ key: k("payment:p1"), value: payment }]);
    expect(paid.rejected).toEqual([]);
    const payerConfirms = await push(env, friendToken, [{ key: k("confirm:p1"), value: { $type: "split.confirm", by: "aman", at: TIME } }]);
    expect(payerConfirms.rejected[0].error).toBe("only the person paid can confirm a payment");
    const payeeConfirms = await push(env, ownerToken, [{ key: k("confirm:p1"), value: { $type: "split.confirm", by: "me", at: TIME } }]);
    expect(payeeConfirms.rejected).toEqual([]);
    const strangerPays = await push(env, strangerToken, [{ key: k("payment:p2"), value: payment }]);
    expect(strangerPays.rejected[0].error).toBe("not in this space");
  });

  it("refuses a payment between two other people", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    await push(env, ownerToken, [{ key: k("person:sam"), value: { $type: "midas.person", name: "Sam" } }]);
    const reply = await push(env, ownerToken, [{ key: k("payment:p3"), value: { $type: "split.payment", from: "aman", to: "sam", amount: 100 } }]);
    expect(reply.rejected[0].error).toBe("only the payer or the person paid can change a payment");
  });

  it("refuses a confirm for a payment that does not exist", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    const reply = await push(env, ownerToken, [{ key: k("confirm:nope"), value: { $type: "split.confirm", by: "me" } }]);
    expect(reply.rejected[0].error).toBe("no such payment");
  });
});

describe("web guests (no Midas)", () => {
  it("turns an invite into a guest who gets the Sidekick's own page and uses its store", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    const inviteToken = await invite(env, ownerToken, "aman");
    const cookie = await openAsGuest(env, inviteToken);

    const page = await app.request("/g", { method: "GET", headers: { Cookie: cookie } }, env);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("<p>split page</p>");
    expect(html).toContain("<title>Split</title>");
    expect(html).toContain('<link rel="manifest" href="/g/manifest.webmanifest">');
    expect(page.headers.get("Content-Security-Policy")).toContain("connect-src 'self'");

    const me = await guestStore(env, cookie, { op: "get", key: `space:${SPACE}` });
    expect(me.value).toEqual({ me: "aman", role: "member", name: "Tahoe Trip", guest: true });

    const listed = await guestStore(env, cookie, { op: "query", prefix: `~${SPACE}/expense:` });
    expect((listed.records as Array<{ key: string }>).map(opKey)).toEqual([k("expense:e1")]);

    const added = await guestStore(env, cookie, { op: "set", key: k("expense:g1"), value: { title: "Ice", amount: 500, paidBy: "aman", by: "aman" } });
    expect(added.ok).toBe(true);
    expect((added.value as Record<string, unknown>).$type).toBe("split.expense");

    const forged = await guestStore(env, cookie, { op: "set", key: k("expense:g2"), value: { title: "Ice", amount: 500, paidBy: "me", by: "me" } });
    expect(forged).toEqual({ ok: false, error: "by must be the writer" });

    const ownerView = await pull(env, ownerToken);
    expect(lastValue(ownerView, k("expense:g1"))?.title).toBe("Ice");
    expect(lastValue(ownerView, k("person:aman"))?.via).toBe("web");
  });

  it("keeps a guest's personal records to the guest and refuses other spaces", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    const cookie = await openAsGuest(env, await invite(env, ownerToken, "aman"));
    await guestStore(env, cookie, { op: "set", key: "settings:self", value: { theme: "dark" } });
    const mine = await guestStore(env, cookie, { op: "get", key: "settings:self" });
    expect((mine.value as Record<string, unknown>).theme).toBe("dark");
    const ownRows = env.DB.query("SELECT COUNT(*) AS n FROM ops");
    expect(ownRows[0].n).toBe(0);
    const elsewhere = await guestStore(env, cookie, { op: "set", key: k("expense:x", OTHER_SPACE), value: { title: "X", amount: 1, paidBy: "aman" } });
    expect(elsewhere.ok).toBe(false);
  });

  it("shows Invite Expired for a used invite without a guest cookie, and refuses the store without one", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    await makeSpace(env, ownerToken);
    const inviteToken = await invite(env, ownerToken, "aman");
    await openAsGuest(env, inviteToken);
    const reused = await app.request(`/i/${inviteToken}`, { method: "GET" }, env);
    expect(reused.status).toBe(410);
    expect(await reused.text()).toContain("Invite Expired");
    const noCookie = await postJson(env, "/_midas/store", null, { op: "query", prefix: "" });
    expect(noCookie.status).toBe(401);
  });
});

describe("leaving, removing, reporting", () => {
  it("drops a person who leaves from pulls and refuses their writes", async () => {
    const { env } = makeEnv();
    const { ownerToken, friendToken } = await joinedFriend(env);
    const left = await postJson(env, `/spaces/${SPACE}/leave`, friendToken, {});
    expect(left.status).toBe(200);
    const reply = await pull(env, friendToken);
    expect(reply.spaces).toEqual([]);
    const write = await push(env, friendToken, [{ key: k("expense:late"), value: expense({ by: "aman" }) }]);
    expect(write.rejected[0].error).toBe("not in this space");
    const ownerView = await pull(env, ownerToken);
    expect(typeof lastValue(ownerView, k("person:aman"))?.leftAt).toBe("string");
  });

  it("lets only the owner remove someone else, and ends a removed guest's session", async () => {
    const { env } = makeEnv();
    const ownerToken = addUser(env, OWNER);
    const friendToken = addUser(env, FRIEND);
    await makeSpace(env, ownerToken);
    await push(env, ownerToken, [{ key: k("person:riya"), value: { $type: "midas.person", name: "Riya" } }]);
    await postJson(env, "/invites/claim", friendToken, { token: await invite(env, ownerToken, "aman") });
    const notOwner = await postJson(env, `/spaces/${SPACE}/people/riya/remove`, friendToken, {});
    expect(notOwner.status).toBe(403);
    const cookie = await openAsGuest(env, await invite(env, ownerToken, "riya"));
    const removed = await postJson(env, `/spaces/${SPACE}/people/riya/remove`, ownerToken, {});
    expect(removed.status).toBe(200);
    const after = await postJson(env, "/_midas/store", null, { op: "query", prefix: "" }, { Cookie: cookie });
    expect(after.status).toBe(401);
  });

  it("stores a report and takes the reporter out", async () => {
    const { env } = makeEnv();
    const { friendToken } = await joinedFriend(env);
    const reported = await postJson(env, `/spaces/${SPACE}/report`, friendToken, { reason: "spam" });
    expect(reported.status).toBe(200);
    const reports = env.DB.query("SELECT reporter_user_id, reason FROM space_reports");
    expect(reports).toEqual([{ reporter_user_id: FRIEND, reason: "spam" }]);
    expect((await pull(env, friendToken)).spaces).toEqual([]);
  });
});

describe("pushes to the other members", () => {
  it("sends a shared write's notice to the other members with Midas, once per window", async () => {
    const { env, calls } = makeEnv();
    const { ownerToken } = await joinedFriend(env);
    addDevice(env, FRIEND, "ab".repeat(32));
    addDevice(env, OWNER, "cd".repeat(32));
    await push(env, ownerToken, [{ key: k("expense:n1"), value: expense({ by: "me", notify: "Bhuvan added Dinner" }) }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("ab".repeat(32));
    expect((calls[0].body.aps as { alert: { body: string } }).alert.body).toBe("Bhuvan added Dinner");
    await push(env, ownerToken, [{ key: k("expense:n2"), value: expense({ by: "me", notify: "Bhuvan added Gas" }) }]);
    expect(calls).toHaveLength(1);
  });
});

function rowKey(row: Record<string, unknown>): unknown {
  return row.key;
}

function opKey(op: { key: string }): string {
  return op.key;
}

function lastValue(reply: PullReply, key: string): Record<string, unknown> | null {
  let found: Record<string, unknown> | null = null;
  for (const op of reply.ops) {
    if (op.key === key) {
      found = op.value;
    }
  }
  return found;
}
