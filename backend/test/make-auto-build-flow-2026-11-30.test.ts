import { createHash, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import app from "../src/index";
import { MAKE_BUILD_FAILED_TEXT, cardIdFor, startMakeBuild } from "../src/make-build";
import { makeFakeR2 } from "../test/helpers/fake-r2";
import { makeMigratedD1 } from "../test/helpers/migrated-d1";

// Make builds the Sidekick itself (founder, 2026-11-30; docs/PRODUCT.md section 2, "Plan additions,
// 2026-11-30: Make builds the Sidekick itself"), on a server where MAKE_AUTO_BUILD is on (staging):
// the person's problem gets 2-3 question cards from a fast model (stubbed here), one at a time; the
// last answer queues a build job the runner claims with its token; built makes the request Built,
// assigns the Sidekick and pushes; failed tells the person in a plain line and the founder by push.

const FOUNDER = "u-founder";
const PERSON = "u-priya";
const REQ = "req00001";
const MSG = "msg00001";
const TIME = "2026-11-30T18:00:00.000Z";
const RUNNER_TOKEN = "runner-secret";
const KEY_P8 = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PROBLEM = "My plants keep dying. I forget to water them.";

const MODEL_ANSWER = {
  name: "Plant Water",
  questions: [
    { question: "How many plants?", options: ["1 to 3", "4 to 10", "More"] },
    { question: "When should it remind you?", options: ["Morning", "Evening"] },
  ],
};

type ModelCall = { url: string; body: Record<string, unknown> };

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function modelReply(answer: unknown): Response {
  const body = { choices: [{ message: { content: JSON.stringify(answer) } }], usage: { cost: 0.0004 } };
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function makeEnv(options: { model?: "answers" | "fails"; autoBuild?: string | undefined } = {}) {
  const modelCalls: ModelCall[] = [];
  const pushes: Array<Record<string, unknown>> = [];
  const mode = options.model ?? "answers";
  async function fakeModelFetch(url: string, init: RequestInit): Promise<Response> {
    modelCalls.push({ url, body: JSON.parse(String(init.body)) });
    if (mode === "fails") {
      return new Response("upstream down", { status: 500 });
    }
    return modelReply(MODEL_ANSWER);
  }
  async function fakeApnsFetch(_url: string, init: RequestInit): Promise<Response> {
    pushes.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 200 });
  }
  const env = {
    DB: makeMigratedD1(),
    BUNDLES: makeFakeR2(),
    FILES: makeFakeR2(),
    MAKE_FOUNDER_USER_ID: FOUNDER,
    REPAIR_RUNNER_TOKEN: RUNNER_TOKEN,
    OPENROUTER_API_KEY: "test-key",
    MAKE_AUTO_BUILD: "autoBuild" in options ? options.autoBuild : "on",
    MAKE_QUESTION_FETCH: fakeModelFetch,
    APNS_KEY_P8: KEY_P8,
    APNS_KEY_ID: "KEY1234567",
    APNS_TEAM_ID: "ZQ2JPFYL98",
    PUSH_FETCH: fakeApnsFetch,
  };
  return { env, modelCalls, pushes };
}

type TestEnv = ReturnType<typeof makeEnv>["env"];

function addUser(env: TestEnv, userId: string, name: string): string {
  const token = `token-${userId}`;
  const farFuture = Date.now() + 60 * 60 * 1000;
  env.DB.execute("INSERT OR IGNORE INTO users (id, name, created_at) VALUES (?, ?, 'then')", userId, name);
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'then', ?)", sha256Hex(token), userId, farFuture);
  env.DB.execute("INSERT INTO push_devices (token, user_id, env, bundle_id, created_at, updated_at) VALUES (?, ?, 'sandbox', 'com.bhuvanrj.midas.test', 'then', 'then')", `device-${userId}`, userId);
  return token;
}

function setUp(options: { model?: "answers" | "fails"; autoBuild?: string | undefined } = {}) {
  const made = makeEnv(options);
  addUser(made.env, FOUNDER, "Bhuvan");
  const personToken = addUser(made.env, PERSON, "Priya");
  return { ...made, personToken };
}

function makeExecutionContext() {
  const pending: Promise<unknown>[] = [];
  function waitUntil(promise: Promise<unknown>) {
    pending.push(promise);
  }
  function passThroughOnException() {}
  async function settle() {
    await Promise.all(pending);
  }
  return { context: { waitUntil, passThroughOnException, props: {} }, settle };
}

type Op = { opId: string; sidekickId: string; key: string; value: unknown };

async function push(env: TestEnv, token: string, ops: Op[]) {
  const execution = makeExecutionContext();
  const fullOps = [];
  for (const op of ops) {
    fullOps.push({ deleted: false, clientTime: TIME, ...op });
  }
  const requestInit = { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ ops: fullOps }) };
  const response = await app.request("/sync/push", requestInit, env, execution.context as unknown as ExecutionContext);
  expect(response.status).toBe(200);
  await execution.settle();
  const reply = (await response.json()) as { accepted: string[]; rejected: unknown[] };
  expect(reply.rejected).toEqual([]);
  return reply;
}

async function sendProblem(env: TestEnv, token: string) {
  const request = { $type: "make.request", title: "Plants keep dying", status: "sent", createdAt: TIME, updatedAt: TIME };
  const message = { $type: "make.message", from: "person", text: PROBLEM, sentAt: TIME };
  await push(env, token, [
    { opId: "op-req-0001", sidekickId: "make", key: `req:${REQ}`, value: request },
    { opId: "op-msg-0001", sidekickId: "make", key: `message:${REQ}:${MSG}`, value: message },
  ]);
}

async function answer(env: TestEnv, token: string, cardId: string, fields: Record<string, unknown>, opId: string) {
  const value = { $type: "make.answer", cardId, sentAt: TIME, ...fields };
  await push(env, token, [{ opId, sidekickId: "make", key: `answer:${REQ}:${cardId}`, value }]);
}

function latest(env: TestEnv, userId: string, sidekickId: string, key: string): Record<string, unknown> | null {
  const rows = env.DB.query("SELECT value FROM ops WHERE user_id = ? AND sidekick_id = ? AND key = ? ORDER BY seq DESC LIMIT 1", userId, sidekickId, key);
  return rows.length === 0 ? null : JSON.parse(String(rows[0].value));
}

function keysWithPrefix(env: TestEnv, userId: string, sidekickId: string, prefix: string): string[] {
  const rows = env.DB.query("SELECT DISTINCT key FROM ops WHERE user_id = ? AND sidekick_id = ? AND substr(key, 1, ?) = ? ORDER BY seq", userId, sidekickId, prefix.length, prefix);
  return rows.map(function keyOf(row) {
    return String(row.key);
  });
}

function buildRow(env: TestEnv): Record<string, unknown> {
  const rows = env.DB.query("SELECT * FROM make_builds WHERE user_id = ? AND request_id = ?", PERSON, REQ);
  expect(rows).toHaveLength(1);
  return rows[0];
}

function runnerHeaders() {
  return { Authorization: `Runner ${RUNNER_TOKEN}`, "Content-Type": "application/json" };
}

async function claim(env: TestEnv) {
  return app.request("/make/builds/claim", { method: "POST", headers: runnerHeaders(), body: "{}" }, env);
}

async function postStatus(env: TestEnv, buildId: string, body: Record<string, unknown>) {
  return app.request(`/make/builds/${buildId}/status`, { method: "POST", headers: runnerHeaders(), body: JSON.stringify(body) }, env);
}

// The person's problem, both cards answered (a pick, then their own words): the job is queued.
async function answeredBuild(options: { model?: "answers" | "fails" } = {}) {
  const made = setUp(options);
  await sendProblem(made.env, made.personToken);
  const buildId = String(buildRow(made.env).id);
  const firstCard = cardIdFor(buildId, 0);
  await answer(made.env, made.personToken, firstCard, { optionId: `${firstCard}o2` }, "op-ans-0001");
  const secondCard = cardIdFor(buildId, 1);
  await answer(made.env, made.personToken, secondCard, { text: "Before work, 7am" }, "op-ans-0002");
  return { ...made, buildId, firstCard, secondCard };
}

function putPersonalCopy(env: TestEnv, sidekickId: string) {
  const manifest = { id: sidekickId, name: "Plant Water", icon: { symbol: "leaf", background: "#2E7D32" }, reads: [], types: {} };
  env.BUNDLES.put(`sidekicks/${sidekickId}/users/${PERSON}/current.json`, JSON.stringify({ version: "m1", scriptHashes: [] }));
  env.BUNDLES.put(`sidekicks/${sidekickId}/users/${PERSON}/m1/manifest.json`, JSON.stringify(manifest));
}

describe("the questions: a fast model's 2-3 cards, one at a time", () => {
  it("sends the person's own words to the model and the first card to both stores, with a push", async () => {
    const { env, personToken, modelCalls, pushes } = setUp();
    await sendProblem(env, personToken);
    expect(modelCalls).toHaveLength(1);
    const content = JSON.stringify(modelCalls[0].body.messages);
    expect(content).toContain(PROBLEM);
    const row = buildRow(env);
    expect(row.status).toBe("asking");
    expect(row.name).toBe("Plant Water");
    expect(String(row.sidekick_id)).toMatch(/^plant-water-[a-f0-9]{6}$/);
    const firstCard = cardIdFor(String(row.id), 0);
    const card = latest(env, PERSON, "make", `card:${REQ}:${firstCard}`);
    expect(card).toMatchObject({ $type: "make.card", question: "How many plants?", kind: "choice", allowsOwnWords: true });
    expect((card?.options as Array<{ label: string }>).map(function labelOf(option) {
      return option.label;
    })).toEqual(["1 to 3", "4 to 10", "More"]);
    const inboxCard = latest(env, FOUNDER, "make-inbox", `card:${PERSON}:${REQ}:${firstCard}`);
    expect(inboxCard).toMatchObject({ question: "How many plants?", userId: PERSON });
    // Only the first card: the second waits for the answer
    expect(keysWithPrefix(env, PERSON, "make", `card:${REQ}:`)).toEqual([`card:${REQ}:${firstCard}`]);
    expect(latest(env, PERSON, "make", `req:${REQ}`)).toMatchObject({ status: "figuring_out", title: "Plants keep dying" });
    expect(latest(env, FOUNDER, "make-inbox", `req:${PERSON}:${REQ}`)).toMatchObject({ status: "figuring_out", userId: PERSON });
    const cardPush = pushes.find(function isCardPush(payload) {
      return (payload.make as { kind?: string }).kind === "card";
    });
    expect(cardPush).toBeDefined();
    const timings = JSON.parse(String(row.timings));
    expect(typeof timings.questionsMs).toBe("number");
  });

  it("an answer to the newest card sends the next; the last answer queues the job and the request turns Building", async () => {
    const { env, buildId, secondCard } = await answeredBuild();
    expect(keysWithPrefix(env, PERSON, "make", `card:${REQ}:`)).toEqual([`card:${REQ}:${cardIdFor(buildId, 0)}`, `card:${REQ}:${secondCard}`]);
    expect(latest(env, PERSON, "make", `card:${REQ}:${secondCard}`)).toMatchObject({ question: "When should it remind you?" });
    const row = buildRow(env);
    expect(row.status).toBe("queued");
    expect(row.questions).toBeNull();
    expect(latest(env, PERSON, "make", `req:${REQ}`)).toMatchObject({ status: "building" });
  });

  it("the same request started again starts no second build and asks the model once", async () => {
    const { env, personToken, modelCalls } = setUp();
    await sendProblem(env, personToken);
    await startMakeBuild(env, PERSON, REQ);
    expect(modelCalls).toHaveLength(1);
    expect(env.DB.query("SELECT COUNT(*) AS count FROM make_builds")[0].count).toBe(1);
  });

  it("a model that fails queues the build at once on the person's words, with no card", async () => {
    const { env, personToken } = setUp({ model: "fails" });
    await sendProblem(env, personToken);
    const row = buildRow(env);
    expect(row.status).toBe("queued");
    expect(row.question_error).toBe("HTTP 500");
    expect(keysWithPrefix(env, PERSON, "make", `card:${REQ}:`)).toEqual([]);
    expect(latest(env, PERSON, "make", `req:${REQ}`)).toMatchObject({ status: "building" });
  });
});

describe("the job queue: the runner's claim, heartbeat and long poll", () => {
  it("the long poll answers ready for a queued build, and the claim gives the brief with answers and timings", async () => {
    const { env, buildId } = await answeredBuild();
    const waiting = await app.request("/repairs/jobs/wait?seconds=1", { headers: runnerHeaders() }, env);
    expect(await waiting.json()).toEqual({ ready: true });
    const claimed = await claim(env);
    expect(claimed.status).toBe(200);
    const brief = (await claimed.json()) as Record<string, unknown>;
    expect(brief).toMatchObject({ id: buildId, requestId: REQ, userId: PERSON, name: "Plant Water", problem: PROBLEM, attempts: 1 });
    expect(String(brief.sidekickId)).toMatch(/^plant-water-[a-f0-9]{6}$/);
    expect(brief.answers).toEqual([
      { question: "How many plants?", answer: "4 to 10" },
      { question: "When should it remind you?", answer: "Before work, 7am" },
    ]);
    const timings = brief.timings as Record<string, number>;
    expect(typeof timings.questionsMs).toBe("number");
    expect(typeof timings.queueWaitMs).toBe("number");
    expect(buildRow(env).status).toBe("running");
    // Leased: nothing else to claim, and the long poll has nothing to wake for
    expect((await claim(env)).status).toBe(204);
    const idle = await app.request("/repairs/jobs/wait?seconds=0", { headers: runnerHeaders() }, env);
    expect(await idle.json()).toEqual({ ready: false });
  });

  it("the heartbeat renews the lease; a person's session cannot claim", async () => {
    const { env, buildId, personToken } = await answeredBuild();
    const asPerson = await app.request("/make/builds/claim", { method: "POST", headers: { Authorization: `Bearer ${personToken}` } }, env);
    expect(asPerson.status).toBe(401);
    await claim(env);
    env.DB.execute("UPDATE make_builds SET lease_until = 1 WHERE id = ?", buildId);
    const beat = await postStatus(env, buildId, { status: "running" });
    expect(beat.status).toBe(200);
    expect(Number(buildRow(env).lease_until)).toBeGreaterThan(Date.now());
  });

  it("an expired lease is claimed again; after 3 attempts the build fails and the founder hears of it", async () => {
    const { env, buildId, pushes } = await answeredBuild();
    await claim(env);
    env.DB.execute("UPDATE make_builds SET lease_until = 1 WHERE id = ?", buildId);
    expect((await claim(env)).status).toBe(200);
    expect(buildRow(env).attempts).toBe(2);
    env.DB.execute("UPDATE make_builds SET lease_until = 1, attempts = 3 WHERE id = ?", buildId);
    expect((await claim(env)).status).toBe(204);
    expect(buildRow(env).status).toBe("failed");
    expect(String(buildRow(env).fail_reason)).toContain("lease expired");
    const founderPush = pushes.find(function isFailurePush(payload) {
      return String((payload.aps as { alert: { body: string } }).alert.body).includes("build failed");
    });
    expect(founderPush).toBeDefined();
  });
});

describe("built: deployed privately, assigned, the thread shows Built", () => {
  it("refuses built while the person's copy is not in the bucket", async () => {
    const { env, buildId } = await answeredBuild();
    await claim(env);
    const refused = await postStatus(env, buildId, { status: "built", plan: "Waters reminders for 4 plants" });
    expect(refused.status).toBe(409);
    expect(buildRow(env).status).toBe("running");
    expect(env.DB.query("SELECT * FROM assignments WHERE user_id = ? AND sidekick_id = ?", PERSON, String(buildRow(env).sidekick_id))).toEqual([]);
  });

  it("writes Built with the Sidekick and its line to both stores, assigns it, pushes Built and keeps the timings", async () => {
    const { env, buildId, personToken, pushes } = await answeredBuild();
    await claim(env);
    const sidekickId = String(buildRow(env).sidekick_id);
    putPersonalCopy(env, sidekickId);
    const timings = { agentMs: 61000, checkMs: 9000, deployMs: 7000, runnerTotalMs: 80000 };
    const built = await postStatus(env, buildId, { status: "built", plan: "Waters reminders for 4 plants", version: "m1", timings });
    expect(built.status).toBe(200);
    const request = latest(env, PERSON, "make", `req:${REQ}`);
    expect(request).toMatchObject({ status: "built", sidekickId, plan: "Waters reminders for 4 plants", title: "Plants keep dying" });
    expect(typeof request?.builtAt).toBe("string");
    expect(latest(env, FOUNDER, "make-inbox", `req:${PERSON}:${REQ}`)).toMatchObject({ status: "built", sidekickId, userId: PERSON });
    expect(env.DB.query("SELECT sidekick_id FROM assignments WHERE user_id = ? AND sidekick_id = ? AND removed_at IS NULL", PERSON, sidekickId)).toHaveLength(1);
    const builtPush = pushes.find(function isBuiltPush(payload) {
      return (payload.make as { kind?: string }).kind === "built";
    });
    expect(builtPush).toBeDefined();
    const stored = JSON.parse(String(buildRow(env).timings));
    expect(stored).toMatchObject({ agentMs: 61000, checkMs: 9000, deployMs: 7000 });
    expect(typeof stored.questionsMs).toBe("number");
    expect(buildRow(env).status).toBe("built");
    // The person's Sidekick list now has it
    const listing = await app.request("/sidekicks", { headers: { Authorization: `Bearer ${personToken}` } }, env);
    const listed = (await listing.json()) as { sidekicks: Array<{ id: string }> };
    expect(listed.sidekicks.map(function idOf(entry) {
      return entry.id;
    })).toContain(sidekickId);
    // A build that is done takes no other status
    expect((await postStatus(env, buildId, { status: "failed", reason: "late" })).status).toBe(409);
  });
});

describe("failed: a plain line for the person, a push for the founder", () => {
  it("writes the line in the person's thread and the inbox, hands the request back (Looking) and pushes the founder", async () => {
    const { env, buildId, pushes } = await answeredBuild();
    await claim(env);
    const noReason = await postStatus(env, buildId, { status: "failed" });
    expect(noReason.status).toBe(400);
    const failed = await postStatus(env, buildId, { status: "failed", reason: "check failed", detail: "2 tests failed", timings: { agentMs: 50000 } });
    expect(failed.status).toBe(200);
    const row = buildRow(env);
    expect(row).toMatchObject({ status: "failed", fail_reason: "check failed", fail_detail: "2 tests failed" });
    const messageKeys = keysWithPrefix(env, PERSON, "make", `message:${REQ}:`);
    const lineKey = messageKeys[messageKeys.length - 1];
    expect(latest(env, PERSON, "make", lineKey)).toMatchObject({ from: "maker", text: MAKE_BUILD_FAILED_TEXT });
    const inboxKeys = keysWithPrefix(env, FOUNDER, "make-inbox", `message:${PERSON}:${REQ}:`);
    const inboxLine = latest(env, FOUNDER, "make-inbox", inboxKeys[inboxKeys.length - 1]);
    expect(inboxLine).toMatchObject({ from: "maker", text: MAKE_BUILD_FAILED_TEXT, userId: PERSON });
    expect(latest(env, PERSON, "make", `req:${REQ}`)).toMatchObject({ status: "looking" });
    const founderPushes = pushes.filter(function isFounderFailure(payload) {
      return String((payload.aps as { alert: { body: string } }).alert.body).includes("Plant Water build failed: check failed");
    });
    expect(founderPushes).toHaveLength(1);
    // Nothing was assigned
    expect(env.DB.query("SELECT * FROM assignments WHERE user_id = ? AND sidekick_id = ?", PERSON, String(row.sidekick_id))).toEqual([]);
  });
});
