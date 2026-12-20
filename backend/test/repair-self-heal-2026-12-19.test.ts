import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import app from "../src/index";
import { resetApnsTokenCache } from "../src/apns";
import { MAX_OUR_FAULT_RERUNS, OUR_FAULT_PUSH_TITLE, USER_RESULT_TEXT, failKindFrom } from "../src/repairs";
import { SHELL_CANT_PUSH_TITLE } from "../src/repair-sort";
import { listPending } from "../src/jess-pending";
import { createBackendClient } from "../../runner/lib/backend.mjs";
import { addSignedInUser, claimJob, createReport, eventKinds, reportRow, runnerHeaders, sessionHeaders, type RepairTestEnv } from "./helpers/repair-fixtures";
import { makeFakeR2 } from "./helpers/fake-r2";
import { makeMigratedD1 } from "./helpers/migrated-d1";

// A failed edit never sits on "Taking a Deeper Look" forever (founder, 2026-12-19; docs/PRODUCT.md
// "Plan additions, 2026-12-19"). Incident: repair bd7de442 (Alarm, staging, 2026-12-03) failed with
// "bad outcome: agent wrote no outcome.json" because the agent's edits were denied; nothing re-ran it
// and the iPhone said "Taking a Deeper Look" for 16 days. Now every failure is one of three kinds:
//   our_fault    no notice for the person (the tag stays "Editing"), the founder is pushed at once,
//                and POST /repairs/jobs/rerun puts it back in the queue (capped; past the cap it
//                becomes couldnt_fix with the founder's edit-failed alert)
//   unsupported  the shell_cant line once through the lane, and the tag closes
//   couldnt_fix  unchanged: "Taking a Deeper Look" and the edit-failed alert

const FOUNDER = "u-founder";
const KEY_P8 = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const ALARM_MANIFEST = JSON.stringify({ id: "alarm", name: "Alarm", icon: { symbol: "alarm", background: "#FF9500" }, reads: [], types: {} });

type PushCall = { url: string; body: Record<string, unknown> };
type Notice = { id: string; reportId: string; clientReportId: string | null; kind: string; summary: string | null; text: string; unsupported?: boolean };
type LaneReply = { id: string; status: string; lane: string; message?: string; stage: string | null };

// A staging Worker with a founder who has a phone, and an Alarm Sidekick named "Alarm".
function makeEnv() {
  resetApnsTokenCache();
  const pushCalls: PushCall[] = [];
  async function fakeApnsFetch(url: string, init: RequestInit): Promise<Response> {
    pushCalls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(null, { status: 200 });
  }
  const env = {
    DB: makeMigratedD1(),
    BUNDLES: makeFakeR2({
      "sidekicks/alarm/current.json": JSON.stringify({ version: "v1", scriptHashes: [] }),
      "sidekicks/alarm/v1/manifest.json": ALARM_MANIFEST,
    }),
    FILES: makeFakeR2(),
    REPAIR_RUNNER_TOKEN: "runner-secret-for-tests",
    MAKE_FOUNDER_USER_ID: FOUNDER,
    APNS_KEY_P8: KEY_P8,
    APNS_KEY_ID: "KEY1234567",
    APNS_TEAM_ID: "ZQ2JPFYL98",
    PUSH_FETCH: fakeApnsFetch,
  };
  const founderToken = addSignedInUser(env as unknown as RepairTestEnv, FOUNDER, []);
  env.DB.execute("INSERT INTO push_devices (token, user_id, env, bundle_id, created_at, updated_at) VALUES (?, ?, 'sandbox', 'com.bhuvanrj.midas.test', 'then', 'then')", "f".repeat(64), FOUNDER);
  const personToken = addSignedInUser(env as unknown as RepairTestEnv, "u-priya", ["alarm"]);
  return { env, pushCalls, founderToken, personToken };
}

type TestEnv = ReturnType<typeof makeEnv>["env"];

function asRepairEnv(env: TestEnv): RepairTestEnv {
  return env as unknown as RepairTestEnv;
}

// A report the phone sent (with its own report id), claimed by the runner: the tag says "Editing".
async function runningPhoneReport(env: TestEnv, token: string, clientReportId: string): Promise<string> {
  const reportId = await createReport(asRepairEnv(env), token, { sidekickId: "alarm", clientReportId, transcript: "let me snooze for 7 minutes" });
  const claimed = await claimJob(asRepairEnv(env));
  expect(claimed.status).toBe(200);
  return reportId;
}

async function postStatus(env: TestEnv, reportId: string, body: Record<string, unknown>) {
  return app.request(`/repairs/${reportId}/status`, { method: "POST", headers: runnerHeaders(), body: JSON.stringify(body) }, env);
}

async function noticesFor(env: TestEnv, token: string): Promise<Notice[]> {
  const response = await app.request("/repairs/notices", { headers: sessionHeaders(token) }, env);
  expect(response.status).toBe(200);
  const reply = (await response.json()) as { notices: Notice[] };
  return reply.notices;
}

async function laneFor(env: TestEnv, token: string, clientReportId: string): Promise<LaneReply> {
  const response = await app.request(`/repairs/lanes/${clientReportId}`, { headers: sessionHeaders(token) }, env);
  expect(response.status).toBe(200);
  return (await response.json()) as LaneReply;
}

async function rerun(env: TestEnv, headers: Record<string, string> = runnerHeaders()) {
  return app.request("/repairs/jobs/rerun", { method: "POST", headers, body: JSON.stringify({ version: "abc123", why: "start" }) }, env);
}

async function rerunReply(env: TestEnv): Promise<{ requeued: string[]; gaveUp: string[] }> {
  const response = await rerun(env);
  expect(response.status).toBe(200);
  return (await response.json()) as { requeued: string[]; gaveUp: string[] };
}

function founderInboxMessages(env: TestEnv): string[] {
  const rows = env.DB.query("SELECT value FROM ops WHERE user_id = ? AND key LIKE 'message:%'", FOUNDER);
  const texts: string[] = [];
  for (const row of rows) {
    const value = JSON.parse(String(row.value)) as { text?: string };
    texts.push(String(value.text ?? ""));
  }
  return texts;
}

function pushTitles(pushCalls: PushCall[]): string[] {
  const titles: string[] = [];
  for (const call of pushCalls) {
    const aps = call.body.aps as { alert?: { title?: string } } | undefined;
    titles.push(String(aps?.alert?.title ?? ""));
  }
  return titles;
}

// The runner's own post for the 2026-12-03 Alarm job, as runner/lib/run-job.mjs now sends it
const OUR_FAULT_BODY = { status: "failed", reason: "bad outcome", detail: "agent wrote no outcome.json", failKind: "our_fault" };

describe("which kind a failed status is", () => {
  it("our_fault only when the runner says so; unsupported by its reason; a roll back and anything else is couldnt_fix", () => {
    expect(failKindFrom({ failKind: "our_fault" }, "bad outcome")).toBe("our_fault");
    expect(failKindFrom({}, "bad outcome")).toBe("couldnt_fix");
    expect(failKindFrom({}, "unsupported")).toBe("unsupported");
    expect(failKindFrom({}, "check failed")).toBe("couldnt_fix");
    expect(failKindFrom({ failKind: "our_fault", rolledBack: true }, "rolled back")).toBe("couldnt_fix");
    expect(failKindFrom({ failKind: "something new" }, "check failed")).toBe("couldnt_fix");
  });
});

describe("our fault: the person keeps seeing Editing, the founder is told at once", () => {
  it("stores our_fault with no user notice and no result, so the phone's tag never says Taking a Deeper Look", async () => {
    const { env, personToken } = makeEnv();
    const reportId = await runningPhoneReport(env, personToken, "phone-our-fault-1");

    const response = await postStatus(env, reportId, OUR_FAULT_BODY);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: reportId, status: "failed", result: null, failKind: "our_fault" });
    expect(reportRow(asRepairEnv(env), reportId)).toMatchObject({ status: "failed", fail_reason: "bad outcome", fail_kind: "our_fault", result_kind: null, reruns: 0 });
    expect(eventKinds(asRepairEnv(env), "user")).toEqual([]);
    expect(await noticesFor(env, personToken)).toEqual([]);
    // The lane still says code with no stage: the phone's tag stays "Editing"
    const lane = await laneFor(env, personToken, "phone-our-fault-1");
    expect(lane).toMatchObject({ lane: "code", stage: null });
    expect(lane.message).toBeUndefined();
  });

  it("pushes the founder at once and writes his failed event, but opens no edit-failed thread", async () => {
    const { env, pushCalls, personToken } = makeEnv();
    const reportId = await runningPhoneReport(env, personToken, "phone-our-fault-2");

    await postStatus(env, reportId, OUR_FAULT_BODY);

    expect(eventKinds(asRepairEnv(env), "founder")).toEqual(["request_received", "failed"]);
    expect(pushTitles(pushCalls)).toEqual([OUR_FAULT_PUSH_TITLE]);
    const alert = (pushCalls[0].body.aps as { alert: { body: string } }).alert.body;
    expect(alert).toContain("alarm: bad outcome");
    expect(founderInboxMessages(env)).toEqual([]);
  });

  it("the old runner's post (no failKind) is still Couldn't Fix, as before", async () => {
    const { env, personToken } = makeEnv();
    const reportId = await runningPhoneReport(env, personToken, "phone-old-runner");

    await postStatus(env, reportId, { status: "failed", reason: "bad outcome", detail: "agent wrote no outcome.json" });

    expect(reportRow(asRepairEnv(env), reportId)).toMatchObject({ fail_kind: "couldnt_fix", result_kind: "couldnt_fix" });
    const notices = await noticesFor(env, personToken);
    expect(notices.map((notice) => notice.kind)).toEqual(["couldnt_fix"]);
  });

  it("an X on the tag cancels an our_fault edit, and it is never re-run after", async () => {
    const { env, personToken } = makeEnv();
    const reportId = await runningPhoneReport(env, personToken, "phone-our-fault-x");
    await postStatus(env, reportId, OUR_FAULT_BODY);

    const cancel = await app.request("/repairs/phone-our-fault-x/cancel", { method: "POST", headers: sessionHeaders(personToken) }, env);

    expect(cancel.status).toBe(200);
    expect(await cancel.json()).toMatchObject({ id: reportId, cancelled: true });
    expect(reportRow(asRepairEnv(env), reportId)).toMatchObject({ status: "failed", fail_kind: null });
    expect(await rerunReply(env)).toEqual({ requeued: [], gaveUp: [] });
    expect(reportRow(asRepairEnv(env), reportId).status).toBe("failed");
  });

  it("a jess request whose edit failed on our side keeps waiting for the re-run", async () => {
    const { env, personToken } = makeEnv();
    const reportId = await runningPhoneReport(env, personToken, "phone-our-fault-jess");
    const at = new Date().toISOString();
    env.DB.execute(
      `INSERT INTO jess_pending_requests (id, user_id, sidekick_id, report_id, log_id, transcript, feature, request_now, time_zone, status, steps, created_at, updated_at)
       VALUES ('p1', 'u-priya', 'alarm', ?, 'log1', 'snooze for 7 minutes', 'a 7 minute snooze', ?, 'UTC', 'waiting', '[]', ?, ?)`,
      reportId,
      at,
      at,
      at,
    );
    await postStatus(env, reportId, OUR_FAULT_BODY);

    // What GET /voice/jess/pending runs first: a request whose repair failed is failed with it
    const listed = await listPending(env.DB as unknown as D1Database, "u-priya", Date.now());

    expect(listed).toEqual([]);
    expect(env.DB.query("SELECT status FROM jess_pending_requests")).toEqual([{ status: "waiting" }]);
  });
});

describe("POST /repairs/jobs/rerun puts our_fault reports back in the queue", () => {
  it("is for the runner only", async () => {
    const { env, personToken } = makeEnv();
    const asPerson = await rerun(env, { ...sessionHeaders(personToken), "Content-Type": "application/json" });
    const noToken = await rerun(env, { "Content-Type": "application/json" });
    expect([401, 403]).toContain(asPerson.status);
    expect([401, 403]).toContain(noToken.status);
  });

  it("re-queues our_fault only (not couldnt_fix, not unsupported, not cancelled), fresh: attempts and stage start over", async () => {
    const { env, personToken } = makeEnv();
    const ourFault = await runningPhoneReport(env, personToken, "phone-rerun-1");
    env.DB.execute("UPDATE repair_reports SET stage = 'editing', stage_attempt = attempts WHERE id = ?", ourFault);
    await postStatus(env, ourFault, OUR_FAULT_BODY);
    const couldntFix = await runningPhoneReport(env, personToken, "phone-rerun-2");
    await postStatus(env, couldntFix, { status: "failed", reason: "check failed" });
    const unsupported = await runningPhoneReport(env, personToken, "phone-rerun-3");
    await postStatus(env, unsupported, { status: "failed", reason: "unsupported", detail: "a 7 minute snooze" });

    const reply = await rerunReply(env);

    expect(reply).toEqual({ requeued: [ourFault], gaveUp: [] });
    expect(reportRow(asRepairEnv(env), ourFault)).toMatchObject({ status: "queued", fail_kind: null, reruns: 1, attempts: 0, stage: null, lease_until: null });
    expect(reportRow(asRepairEnv(env), couldntFix).status).toBe("failed");
    expect(reportRow(asRepairEnv(env), unsupported).status).toBe("failed");
    // The phone's lane still says code, no stage: "Editing" all along
    expect(await laneFor(env, personToken, "phone-rerun-1")).toMatchObject({ lane: "code", stage: null });
    // And the runner claims it again
    const claimed = await claimJob(asRepairEnv(env));
    expect(claimed.status).toBe(200);
    expect(((await claimed.json()) as { id: string }).id).toBe(ourFault);
    expect(await rerunReply(env)).toEqual({ requeued: [], gaveUp: [] });
  });

  it("a re-run that works ends Fixed for the person, as any edit", async () => {
    const { env, personToken } = makeEnv();
    const reportId = await runningPhoneReport(env, personToken, "phone-rerun-fixed");
    await postStatus(env, reportId, OUR_FAULT_BODY);
    await rerunReply(env);
    await claimJob(asRepairEnv(env));

    await postStatus(env, reportId, { status: "fix_ready", summary: "Snooze can be 7 minutes." });
    await postStatus(env, reportId, { status: "deployed_live", summary: "Snooze can be 7 minutes.", version: "v2" });

    const notices = await noticesFor(env, personToken);
    expect(notices.map((notice) => notice.kind)).toEqual(["fixed"]);
  });

  it(`after ${MAX_OUR_FAULT_RERUNS} re-runs it stops: couldnt_fix, the person sees Taking a Deeper Look, the founder finishes it by hand`, async () => {
    const { env, personToken } = makeEnv();
    const reportId = await runningPhoneReport(env, personToken, "phone-rerun-cap");
    await postStatus(env, reportId, OUR_FAULT_BODY);
    for (let rerunNumber = 1; rerunNumber <= MAX_OUR_FAULT_RERUNS; rerunNumber += 1) {
      expect(await rerunReply(env)).toEqual({ requeued: [reportId], gaveUp: [] });
      await claimJob(asRepairEnv(env));
      await postStatus(env, reportId, OUR_FAULT_BODY);
      expect(await noticesFor(env, personToken)).toEqual([]);
    }

    const lastAsk = await rerunReply(env);

    expect(lastAsk).toEqual({ requeued: [], gaveUp: [reportId] });
    expect(reportRow(asRepairEnv(env), reportId)).toMatchObject({ status: "failed", fail_kind: "couldnt_fix", result_kind: "couldnt_fix", reruns: MAX_OUR_FAULT_RERUNS });
    const notices = await noticesFor(env, personToken);
    expect(notices).toEqual([expect.objectContaining({ reportId, kind: "couldnt_fix", text: USER_RESULT_TEXT.couldnt_fix })]);
    const inbox = founderInboxMessages(env);
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toContain(`ran ${MAX_OUR_FAULT_RERUNS + 1} times`);
    // Never again
    expect(await rerunReply(env)).toEqual({ requeued: [], gaveUp: [] });
  });

  it("the runner's client asks it and reads the reply; a Worker without the route reads as null", async () => {
    const { env, personToken } = makeEnv();
    const reportId = await runningPhoneReport(env, personToken, "phone-client");
    await postStatus(env, reportId, OUR_FAULT_BODY);
    async function workerFetch(url: string, init?: RequestInit): Promise<Response> {
      return app.request(url.replace("https://staging.example", ""), init, env);
    }
    const client = createBackendClient({ baseUrl: "https://staging.example", token: "runner-secret-for-tests", environment: "staging", fetchImplementation: workerFetch });

    expect(await client.rerunOurFault({ version: "abc", why: "start" })).toEqual({ requeued: [reportId], gaveUp: [] });

    async function oldWorkerFetch(): Promise<Response> {
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }
    const oldClient = createBackendClient({ baseUrl: "https://staging.example", token: "t", environment: "staging", fetchImplementation: oldWorkerFetch });
    expect(await oldClient.rerunOurFault({ version: "abc", why: "start" })).toBeNull();
  });
});

describe("unsupported: one line once, then the tag closes", () => {
  it("a phone report turns into the shell_cant lane with the Sidekick's own line, and no notice", async () => {
    const { env, pushCalls, personToken } = makeEnv();
    const reportId = await runningPhoneReport(env, personToken, "phone-unsupported");

    const response = await postStatus(env, reportId, { status: "failed", reason: "unsupported", detail: "a 7 minute snooze" });

    expect(response.status).toBe(200);
    expect(reportRow(asRepairEnv(env), reportId)).toMatchObject({ status: "failed", fail_kind: "unsupported", result_kind: null, lane: "shell_cant" });
    const lane = await laneFor(env, personToken, "phone-unsupported");
    expect(lane).toMatchObject({ lane: "shell_cant", message: "Alarm can't do that yet. Sent to Midas.", stage: null });
    // No notice: build 48 would read any notice kind as a result on the tag
    expect(await noticesFor(env, personToken)).toEqual([]);
    expect(eventKinds(asRepairEnv(env), "user")).toEqual([]);
    // The founder hears it as he hears every shell_cant, not as an edit to finish by hand
    expect(pushTitles(pushCalls)).toEqual([SHELL_CANT_PUSH_TITLE]);
    expect(founderInboxMessages(env)).toEqual([]);
    expect(await rerunReply(env)).toEqual({ requeued: [], gaveUp: [] });
  });

  it("a request jess sent (no phone report id) gets the line as a settled answer, never Couldn't Fix", async () => {
    const { env, personToken } = makeEnv();
    const reportId = await createReport(asRepairEnv(env), personToken, { sidekickId: "alarm", transcript: "let me snooze for 7 minutes" });
    await claimJob(asRepairEnv(env));

    await postStatus(env, reportId, { status: "failed", reason: "unsupported", detail: "a 7 minute snooze" });

    const notices = await noticesFor(env, personToken);
    expect(notices).toEqual([expect.objectContaining({ reportId, clientReportId: null, kind: "already_there", text: "Alarm can't do that yet. Sent to Midas.", summary: "Alarm can't do that yet. Sent to Midas.", unsupported: true })]);
  });
});

describe("couldn't fix: unchanged", () => {
  it("checks that failed after edits: Taking a Deeper Look for the person, the edit-failed thread for the founder", async () => {
    const { env, personToken } = makeEnv();
    const reportId = await runningPhoneReport(env, personToken, "phone-couldnt");

    await postStatus(env, reportId, { status: "failed", reason: "check failed", detail: "alarm-logic.test.ts" });

    expect(reportRow(asRepairEnv(env), reportId)).toMatchObject({ fail_kind: "couldnt_fix", result_kind: "couldnt_fix", lane: "code" });
    const notices = await noticesFor(env, personToken);
    expect(notices).toEqual([expect.objectContaining({ reportId, kind: "couldnt_fix", text: USER_RESULT_TEXT.couldnt_fix })]);
    expect(founderInboxMessages(env)).toHaveLength(1);
    expect(await rerunReply(env)).toEqual({ requeued: [], gaveUp: [] });
  });
});
