// The Worker's half of the fill-in after a Make build (founder, 2026-12-01; docs/PRODUCT.md section 2,
// "Plan additions, 2026-12-01: Make fills a made Sidekick in after it ships; settings are checked;
// behaviour settings"), migration 0023: Built with fill: true queues it on the build's row; the
// runner (token only) claims it, reads the person's copy as it is now and its version, and reports
// published, stopped or failed. Nothing is pushed and the person's records are not touched: the
// thread already says Built. Without the switch's fill: true, nothing is queued. Account deletion
// removes the row, fill-in and all.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import app from "../src/index";
import { personRowStatements } from "../src/account-deletion";
import { FILL_LEASE_MS, MAX_FILL_ATTEMPTS } from "../src/make-fill";
import { makeFakeR2 } from "./helpers/fake-r2";
import { makeMigratedD1 } from "./helpers/migrated-d1";

const FOUNDER = "u-founder";
const PERSON = "u-priya";
const OTHER = "u-omar";
const REQ = "req00001";
const BUILD_ID = "0123456789abcdef0123456789abcdef";
const OTHER_BUILD_ID = "fedcba9876543210fedcba9876543210";
const SIDEKICK_ID = "plant-water-3f9a1c";
const RUNNER_TOKEN = "runner-secret";
const TIME = "2026-12-01T18:00:00.000Z";

function makeEnv(autoBuild: string | undefined = "on") {
  const env = {
    DB: makeMigratedD1(),
    BUNDLES: makeFakeR2(),
    FILES: makeFakeR2(),
    MAKE_FOUNDER_USER_ID: FOUNDER,
    REPAIR_RUNNER_TOKEN: RUNNER_TOKEN,
    MAKE_AUTO_BUILD: autoBuild,
  };
  return env;
}

type TestEnv = ReturnType<typeof makeEnv>;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function addUser(env: TestEnv, userId: string) {
  env.DB.execute("INSERT OR IGNORE INTO users (id, name, created_at) VALUES (?, ?, 'then')", userId, userId);
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'then', ?)", sha256Hex(`token-${userId}`), userId, Date.now() + 3_600_000);
}

// A running build of the person's, their request record, and their deployed copy v1 with tests
async function seedRunningBuild(env: TestEnv, buildId = BUILD_ID, userId = PERSON) {
  // Built writes the founder's inbox copy of the request: the founder is a user
  env.DB.execute("INSERT OR IGNORE INTO users (id, name, created_at) VALUES (?, 'Bhuvan', 'then')", FOUNDER);
  env.DB.execute(
    "INSERT INTO make_builds (id, user_id, request_id, status, name, sidekick_id, attempts, lease_until, created_at, updated_at) VALUES (?, ?, ?, 'running', 'Plant Water', ?, 1, ?, ?, ?)",
    buildId,
    userId,
    REQ,
    SIDEKICK_ID,
    Date.now() + 60_000,
    TIME,
    TIME,
  );
  const request = { $type: "make.request", title: "Plants keep dying", status: "building", createdAt: TIME, updatedAt: TIME };
  env.DB.execute(
    "INSERT INTO ops (op_id, user_id, sidekick_id, key, value, deleted, client_time, received_at) VALUES (?, ?, 'make', ?, ?, 0, ?, ?)",
    `op-req-${buildId.slice(0, 8)}`,
    userId,
    `req:${REQ}`,
    JSON.stringify(request),
    TIME,
    TIME,
  );
  const prefix = `sidekicks/${SIDEKICK_ID}/users/${userId}`;
  await env.BUNDLES.put(`${prefix}/current.json`, JSON.stringify({ version: "v1", scriptHashes: [] }));
  await env.BUNDLES.put(`${prefix}/v1/index.html`, "<p>v1 page</p>");
  await env.BUNDLES.put(`${prefix}/v1/manifest.json`, JSON.stringify({ id: SIDEKICK_ID }));
  await env.BUNDLES.put(`${prefix}/v1/tools.js`, "var MidasSidekickTools = {};");
  await env.BUNDLES.put(`${prefix}/v1/tests/index.json`, JSON.stringify({ files: [`${SIDEKICK_ID}-core.test.ts`, "REPAIR_AGENT.md"] }));
  await env.BUNDLES.put(`${prefix}/v1/tests/${SIDEKICK_ID}-core.test.ts`, "// core");
  await env.BUNDLES.put(`${prefix}/v1/tests/REPAIR_AGENT.md`, "# agent");
}

function runnerHeaders(): Record<string, string> {
  return { Authorization: `Runner ${RUNNER_TOKEN}`, "Content-Type": "application/json" };
}

async function call(env: TestEnv, method: string, path: string, body: unknown = null, headers = runnerHeaders()) {
  const init: RequestInit = { method, headers };
  if (body !== null) {
    init.body = JSON.stringify(body);
  }
  const response = await app.request(path, init, env);
  const text = await response.text();
  return { status: response.status, json: text.length === 0 ? null : (JSON.parse(text) as Record<string, unknown>) };
}

function buildRow(env: TestEnv, buildId = BUILD_ID): Record<string, unknown> {
  return env.DB.query("SELECT * FROM make_builds WHERE id = ?", buildId)[0];
}

function opCount(env: TestEnv): number {
  return env.DB.query("SELECT seq FROM ops").length;
}

function eventCount(env: TestEnv): number {
  return env.DB.query("SELECT id FROM make_events").length;
}

async function builtWithFill(env: TestEnv, fill: boolean | undefined, buildId = BUILD_ID) {
  const body: Record<string, unknown> = { status: "built", plan: "Reminds you to water", version: "v1", timings: { agentMs: 60_000 } };
  if (fill !== undefined) {
    body.fill = fill;
  }
  return call(env, "POST", `/make/builds/${buildId}/status`, body);
}

describe("Built with fill: true queues the fill-in on the build's row", () => {
  it("queues with the version just deployed; without fill: true nothing is queued", async () => {
    const env = makeEnv();
    addUser(env, PERSON);
    await seedRunningBuild(env);
    const built = await builtWithFill(env, true);
    expect(built.status).toBe(200);
    expect(built.json?.status).toBe("built");
    expect(built.json?.fill).toBe("queued");
    const row = buildRow(env);
    expect(row.status).toBe("built");
    expect(row.fill_status).toBe("queued");
    expect(row.fill_from_version).toBe("v1");
    expect(row.fill_queued_at).not.toBeNull();

    const plain = makeEnv();
    addUser(plain, PERSON);
    await seedRunningBuild(plain);
    const notAsked = await builtWithFill(plain, undefined);
    expect(notAsked.status).toBe(200);
    expect(notAsked.json?.fill).toBeUndefined();
    expect(buildRow(plain).fill_status).toBeNull();
    expect((await call(plain, "POST", "/make/fills/claim", {})).status).toBe(204);
  });
});

describe("the runner's fill routes", () => {
  it("claims and leases it, reads the copy and its version, publishes; no push, no record written", async () => {
    const env = makeEnv();
    addUser(env, PERSON);
    await seedRunningBuild(env);
    await builtWithFill(env, true);
    const opsAfterBuilt = opCount(env);
    const eventsAfterBuilt = eventCount(env);

    const claimed = await call(env, "POST", "/make/fills/claim", { runnerId: "mac-mini" });
    expect(claimed.status).toBe(200);
    expect(claimed.json?.id).toBe(BUILD_ID);
    expect(claimed.json?.sidekickId).toBe(SIDEKICK_ID);
    expect(claimed.json?.userId).toBe(PERSON);
    expect(claimed.json?.fromVersion).toBe("v1");
    expect(claimed.json?.fillAttempts).toBe(1);
    const leased = buildRow(env);
    expect(leased.fill_status).toBe("running");
    expect(leased.fill_runner_id).toBe("mac-mini");
    expect(Number(leased.fill_lease_until)).toBeGreaterThan(Date.now() + FILL_LEASE_MS - 60_000);
    // One at a time: nothing else waits
    expect((await call(env, "POST", "/make/fills/claim", {})).status).toBe(204);

    const copy = await call(env, "GET", `/make/fills/${BUILD_ID}/copy`);
    expect(copy.status).toBe(200);
    expect(copy.json?.version).toBe("v1");
    expect(copy.json?.files).toEqual({ "index.html": "<p>v1 page</p>", "manifest.json": JSON.stringify({ id: SIDEKICK_ID }), "tools.js": "var MidasSidekickTools = {};" });
    expect(copy.json?.tests).toEqual({ [`${SIDEKICK_ID}-core.test.ts`]: "// core", "REPAIR_AGENT.md": "# agent" });
    // A repair lands meanwhile: the version the race check reads moves
    await env.BUNDLES.put(`sidekicks/${SIDEKICK_ID}/users/${PERSON}/current.json`, JSON.stringify({ version: "v2", scriptHashes: [] }));
    const version = await call(env, "GET", `/make/fills/${BUILD_ID}/copy?versionOnly=1`);
    expect(version.json).toEqual({ version: "v2" });

    const heartbeat = await call(env, "POST", `/make/fills/${BUILD_ID}/status`, { status: "running" });
    expect(heartbeat.json?.fill).toBe("running");
    const published = await call(env, "POST", `/make/fills/${BUILD_ID}/status`, { status: "published", version: "v3", detail: "Primitives: 12 options", timings: { agentMs: 400_000, fillTotalMs: 480_000, "bad key!": 5 } });
    expect(published.status).toBe(200);
    const row = buildRow(env);
    expect(row.fill_status).toBe("published");
    expect(row.fill_version).toBe("v3");
    expect(row.fill_detail).toBe("Primitives: 12 options");
    expect(JSON.parse(String(row.fill_timings))).toEqual({ agentMs: 400_000, fillTotalMs: 480_000 });
    expect(row.fill_lease_until).toBeNull();
    expect(row.fill_finished_at).not.toBeNull();
    // The build itself stays Built with its own version and timings
    expect(row.status).toBe("built");
    expect(row.version).toBe("v1");
    expect(opCount(env)).toBe(opsAfterBuilt);
    expect(eventCount(env)).toBe(eventsAfterBuilt);
    // Done: no more status, no more reads
    expect((await call(env, "POST", `/make/fills/${BUILD_ID}/status`, { status: "running" })).status).toBe(409);
    expect((await call(env, "GET", `/make/fills/${BUILD_ID}/copy`)).status).toBe(409);
  });

  it("stopped and failed need a detail; published needs a version; unknown statuses are refused", async () => {
    const env = makeEnv();
    addUser(env, PERSON);
    await seedRunningBuild(env);
    await builtWithFill(env, true);
    await call(env, "POST", "/make/fills/claim", {});
    expect((await call(env, "POST", `/make/fills/${BUILD_ID}/status`, { status: "stopped" })).status).toBe(400);
    expect((await call(env, "POST", `/make/fills/${BUILD_ID}/status`, { status: "published" })).status).toBe(400);
    expect((await call(env, "POST", `/make/fills/${BUILD_ID}/status`, { status: "done" })).status).toBe(400);
    const stopped = await call(env, "POST", `/make/fills/${BUILD_ID}/status`, { status: "stopped", detail: "the copy moved while filling in, 2 times" });
    expect(stopped.status).toBe(200);
    expect(buildRow(env).fill_status).toBe("stopped");
    expect(buildRow(env).fill_detail).toBe("the copy moved while filling in, 2 times");
  });

  it("a lease that ran out is claimed again, and fails after the last attempt", async () => {
    const env = makeEnv();
    addUser(env, PERSON);
    await seedRunningBuild(env);
    await builtWithFill(env, true);
    for (let attempt = 1; attempt <= MAX_FILL_ATTEMPTS; attempt += 1) {
      const claimed = await call(env, "POST", "/make/fills/claim", {});
      expect(claimed.json?.fillAttempts).toBe(attempt);
      env.DB.execute("UPDATE make_builds SET fill_lease_until = 1 WHERE id = ?", BUILD_ID);
    }
    expect((await call(env, "POST", "/make/fills/claim", {})).status).toBe(204);
    expect(buildRow(env).fill_status).toBe("failed");
    expect(String(buildRow(env).fill_detail)).toContain("lease expired");
  });

  it("only the runner's token; nothing where Make's automatic build is off; a bad id is refused", async () => {
    const env = makeEnv();
    addUser(env, PERSON);
    await seedRunningBuild(env);
    await builtWithFill(env, true);
    const personHeaders = { Authorization: `Bearer token-${PERSON}`, "Content-Type": "application/json" };
    expect((await call(env, "POST", "/make/fills/claim", {}, personHeaders)).status).toBe(401);
    expect((await call(env, "GET", `/make/fills/${BUILD_ID}/copy`, null, personHeaders)).status).toBe(401);
    expect((await call(env, "GET", "/make/fills/not-an-id/copy")).status).toBe(400);
    expect(buildRow(env).fill_status).toBe("queued");

    const off = makeEnv("off");
    addUser(off, PERSON);
    await seedRunningBuild(off);
    off.DB.execute("UPDATE make_builds SET status = 'built', fill_status = 'queued', fill_queued_at = ? WHERE id = ?", TIME, BUILD_ID);
    expect((await call(off, "POST", "/make/fills/claim", {})).status).toBe(204);
    expect(buildRow(off).fill_status).toBe("queued");
  });
});

describe("Delete Account still covers the fill-in", () => {
  it("the person's build row goes, fill-in and all; another person's stays", async () => {
    const env = makeEnv();
    addUser(env, PERSON);
    addUser(env, OTHER);
    await seedRunningBuild(env);
    await seedRunningBuild(env, OTHER_BUILD_ID, OTHER);
    await builtWithFill(env, true);
    await builtWithFill(env, true, OTHER_BUILD_ID);
    await call(env, "POST", "/make/fills/claim", {});
    const statements = personRowStatements(env.DB as unknown as D1Database, PERSON);
    const buildDeletes = statements.filter(function isMakeBuilds(labelled) {
      return labelled.name === "make_builds";
    });
    expect(buildDeletes).toHaveLength(1);
    await buildDeletes[0].statement.run();
    expect(env.DB.query("SELECT id FROM make_builds WHERE user_id = ?", PERSON)).toHaveLength(0);
    expect(buildRow(env, OTHER_BUILD_ID).fill_status).not.toBeNull();
  });
});
