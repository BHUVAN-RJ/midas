import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import app from "../src/index";
import { stageForLane } from "../src/repair-stage";
import { makeFakeR2 } from "./helpers/fake-r2";
import { makeMigratedD1 } from "./helpers/migrated-d1";

// The repair tag follows the real stage (founder, 2026-11-29; docs/PRODUCT.md "The repair tag
// follows the real stage"). The runner posts POST /repairs/:id/stage (editing, checking,
// finishing); the phone reads `stage` from GET /repairs/lanes/:clientReportId. A running job with no
// stage for its current attempt is reading; finishing is final for the attempt; editing and
// checking may alternate (the latest wins); fix_ready and deployed_live say finishing.

const RUNNER_TOKEN = "runner-secret-for-stage-tests";

function makeEnv() {
  return { DB: makeMigratedD1(), BUNDLES: makeFakeR2(), REPAIR_RUNNER_TOKEN: RUNNER_TOKEN };
}

type TestEnv = ReturnType<typeof makeEnv>;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function addSignedInUser(env: TestEnv, userId: string): string {
  const token = `token-${userId}`;
  const farFuture = Date.now() + 60 * 60 * 1000;
  env.DB.execute("INSERT INTO users (id, name, created_at) VALUES (?, ?, 'now')", userId, userId);
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'now', ?)", sha256Hex(token), userId, farFuture);
  env.DB.execute("INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, 'hydration', 'now')", userId);
  return token;
}

let seedCount = 0;

// A code-lane report as the sort leaves it; returns the server id
function seedReport(env: TestEnv, userId: string, clientReportId: string, status: string): string {
  seedCount += 1;
  const reportId = `00000000-0000-4000-9000-${String(seedCount).padStart(12, "0")}`;
  const createdAt = `2026-11-29T10:00:${String(seedCount % 60).padStart(2, "0")}.000Z`;
  env.DB.execute(
    `INSERT INTO repair_reports (id, user_id, sidekick_id, kind, transcript, client_report_id, status, sort_status, lane, attempts, created_at, updated_at)
     VALUES (?, ?, 'hydration', 'change', 'make it blue', ?, ?, 'sorted', 'code', 0, ?, ?)`,
    reportId,
    userId,
    clientReportId,
    status,
    createdAt,
    createdAt,
  );
  return reportId;
}

function runnerHeaders(): Record<string, string> {
  return { Authorization: `Runner ${RUNNER_TOKEN}`, "Content-Type": "application/json" };
}

async function claim(env: TestEnv): Promise<Record<string, unknown> | null> {
  const response = await app.request("/repairs/jobs/claim", { method: "POST", headers: runnerHeaders(), body: "{}" }, env);
  if (response.status === 204) {
    return null;
  }
  return (await response.json()) as Record<string, unknown>;
}

async function postStage(env: TestEnv, reportId: string, stage: unknown, headers: Record<string, string> = runnerHeaders()) {
  const init = { method: "POST", headers, body: JSON.stringify({ stage }) };
  const response = await app.request(`/repairs/${reportId}/stage`, init, env);
  const body = (await response.json()) as Record<string, unknown>;
  return { response, body };
}

async function laneStage(env: TestEnv, token: string, clientReportId: string): Promise<unknown> {
  const response = await app.request(`/repairs/lanes/${clientReportId}`, { headers: { Authorization: `Bearer ${token}` } }, env);
  expect(response.status).toBe(200);
  const body = (await response.json()) as Record<string, unknown>;
  // The key is always there, null or not: that is how the phone tells this Worker from an old one
  expect(Object.keys(body)).toContain("stage");
  return body.stage;
}

function setStatusInPlace(env: TestEnv, reportId: string, status: string) {
  env.DB.execute("UPDATE repair_reports SET status = ? WHERE id = ?", status, reportId);
}

describe("POST /repairs/:id/stage", () => {
  it("is runner only: no token or a person's session gets 401", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "user-a");
    const reportId = seedReport(env, "user-a", "phone-1", "queued");
    await claim(env);
    const unsigned = await postStage(env, reportId, "editing", { "Content-Type": "application/json" });
    expect(unsigned.response.status).toBe(401);
    const session = await postStage(env, reportId, "editing", { Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
    expect(session.response.status).toBe(401);
    expect(await laneStage(env, token, "phone-1")).toBe("reading");
  });

  it("answers 400 for a bad id or a bad stage (reading included) and 404 for an unknown report", async () => {
    const env = makeEnv();
    addSignedInUser(env, "user-a");
    const reportId = seedReport(env, "user-a", "phone-1", "queued");
    await claim(env);
    expect((await postStage(env, "not-an-id", "editing")).response.status).toBe(400);
    expect((await postStage(env, reportId, "reading")).response.status).toBe(400);
    expect((await postStage(env, reportId, "dancing")).response.status).toBe(400);
    expect((await postStage(env, reportId, 7)).response.status).toBe(400);
    const unknown = await postStage(env, "00000000-0000-4000-9000-999999999999", "editing");
    expect(unknown.response.status).toBe(404);
  });

  it("a claimed job reads, then the lane follows editing, checking and editing again", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "user-a");
    const reportId = seedReport(env, "user-a", "phone-1", "queued");
    const claimed = await claim(env);
    expect(claimed?.id).toBe(reportId);
    expect(await laneStage(env, token, "phone-1")).toBe("reading");

    const editing = await postStage(env, reportId, "editing");
    expect(editing.response.status).toBe(200);
    expect(editing.body).toEqual({ id: reportId, stage: "editing" });
    expect(await laneStage(env, token, "phone-1")).toBe("editing");

    expect((await postStage(env, reportId, "checking")).body.stage).toBe("checking");
    expect(await laneStage(env, token, "phone-1")).toBe("checking");

    expect((await postStage(env, reportId, "editing")).body.stage).toBe("editing");
    expect(await laneStage(env, token, "phone-1")).toBe("editing");
  });

  it("finishing is final: a later editing is not stored", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "user-a");
    const reportId = seedReport(env, "user-a", "phone-1", "queued");
    await claim(env);
    await postStage(env, reportId, "checking");
    expect((await postStage(env, reportId, "finishing")).body.stage).toBe("finishing");
    const late = await postStage(env, reportId, "editing");
    expect(late.response.status).toBe(200);
    expect(late.body).toEqual({ id: reportId, stage: "finishing" });
    expect(await laneStage(env, token, "phone-1")).toBe("finishing");
  });

  it("does not touch the status, the lease or updated_at", async () => {
    const env = makeEnv();
    addSignedInUser(env, "user-a");
    const reportId = seedReport(env, "user-a", "phone-1", "queued");
    await claim(env);
    const before = env.DB.query("SELECT status, lease_until, updated_at FROM repair_reports WHERE id = ?", reportId)[0];
    await postStage(env, reportId, "editing");
    const after = env.DB.query("SELECT status, lease_until, updated_at, stage, stage_at, stage_attempt FROM repair_reports WHERE id = ?", reportId)[0];
    expect(after.status).toBe(before.status);
    expect(after.lease_until).toBe(before.lease_until);
    expect(after.updated_at).toBe(before.updated_at);
    expect(after.stage).toBe("editing");
    expect(typeof after.stage_at).toBe("string");
    expect(after.stage_attempt).toBe(1);
  });

  it("a queued report has no stage and refuses a post with 409", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "user-a");
    const reportId = seedReport(env, "user-a", "phone-1", "queued");
    expect(await laneStage(env, token, "phone-1")).toBeNull();
    const refused = await postStage(env, reportId, "editing");
    expect(refused.response.status).toBe(409);
    expect(refused.body.error).toBe("not running");
    expect(refused.body.cancelled).toBeUndefined();
  });

  it("fix_ready and deployed_live say finishing; failed says nothing", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "user-a");
    const readyId = seedReport(env, "user-a", "phone-ready", "queued");
    await claim(env);
    await postStage(env, readyId, "editing");
    setStatusInPlace(env, readyId, "fix_ready");
    expect(await laneStage(env, token, "phone-ready")).toBe("finishing");
    setStatusInPlace(env, readyId, "deployed_live");
    expect(await laneStage(env, token, "phone-ready")).toBe("finishing");
    setStatusInPlace(env, readyId, "failed");
    expect(await laneStage(env, token, "phone-ready")).toBeNull();
    const late = await postStage(env, readyId, "checking");
    expect(late.response.status).toBe(409);
  });

  it("a cancelled job gets 409 cancelled: true, and its lane says nothing", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "user-a");
    const reportId = seedReport(env, "user-a", "phone-1", "queued");
    await claim(env);
    await postStage(env, reportId, "editing");
    const cancelled = await app.request("/repairs/phone-1/cancel", { method: "POST", headers: { Authorization: `Bearer ${token}` } }, env);
    expect(cancelled.status).toBe(200);
    const refused = await postStage(env, reportId, "checking");
    expect(refused.response.status).toBe(409);
    expect(refused.body).toEqual({ error: "cancelled", cancelled: true });
    expect(await laneStage(env, token, "phone-1")).toBeNull();
  });

  it("a re-claimed job starts again at reading, even after finishing", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "user-a");
    const reportId = seedReport(env, "user-a", "phone-1", "queued");
    await claim(env);
    await postStage(env, reportId, "finishing");
    expect(await laneStage(env, token, "phone-1")).toBe("finishing");
    // The lease runs out: the next claim takes the job again
    env.DB.execute("UPDATE repair_reports SET lease_until = 0 WHERE id = ?", reportId);
    const again = await claim(env);
    expect(again?.id).toBe(reportId);
    expect(await laneStage(env, token, "phone-1")).toBe("reading");
    const editing = await postStage(env, reportId, "editing");
    expect(editing.body.stage).toBe("editing");
    expect(await laneStage(env, token, "phone-1")).toBe("editing");
  });
});

describe("stageForLane", () => {
  it("running reads the stage of the current attempt, else reading", () => {
    expect(stageForLane({ status: "running", attempts: 2, stage: "checking", stage_attempt: 2 })).toBe("checking");
    expect(stageForLane({ status: "running", attempts: 2, stage: "checking", stage_attempt: 1 })).toBe("reading");
    expect(stageForLane({ status: "running", attempts: 1, stage: null, stage_attempt: null })).toBe("reading");
    expect(stageForLane({ status: "running", attempts: 1, stage: "dancing", stage_attempt: 1 })).toBe("reading");
  });

  it("a row from a database without migration 0020 says reading while running", () => {
    expect(stageForLane({ status: "running", attempts: 1 })).toBe("reading");
    expect(stageForLane({ status: "queued", attempts: 0 })).toBeNull();
  });

  it("fix_ready and deployed_live say finishing; received, queued and failed say nothing", () => {
    expect(stageForLane({ status: "fix_ready", attempts: 1 })).toBe("finishing");
    expect(stageForLane({ status: "deployed_live", attempts: 1 })).toBe("finishing");
    expect(stageForLane({ status: "received", attempts: 0 })).toBeNull();
    expect(stageForLane({ status: "queued", attempts: 0 })).toBeNull();
    expect(stageForLane({ status: "failed", attempts: 1, stage: "editing", stage_attempt: 1 })).toBeNull();
  });
});
