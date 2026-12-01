import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import app from "../src/index";
import { makeAutoBuildOn } from "../src/make-build";
import { MAKE_BUILD_SWITCH_DEFAULTS, claimBuildsThenRepairs, makeBuildSwitchVariableName, makeBuildSwitchesFromEnv } from "../../runner/lib/make-build.mjs";
import { makeFakeR2 } from "../test/helpers/fake-r2";
import { makeMigratedD1 } from "../test/helpers/migrated-d1";

// Make builds the Sidekick itself on staging only (founder, 2026-11-30: "we'll get it onto staging
// only"; docs/PRODUCT.md section 2). The Worker's switch is MAKE_AUTO_BUILD=on (staging's vars);
// unset or anything else, as on live, Make stays the founder-by-hand flow: no model call, no card,
// no build row, the build routes have nothing. The runner's switch is MIDAS_<ENV>_RUNNER_MAKE:
// on for staging and off for live unless set.

const FOUNDER = "u-founder";
const PERSON = "u-priya";
const REQ = "req00001";
const TIME = "2026-11-30T18:00:00.000Z";
const RUNNER_TOKEN = "runner-secret";

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function makeEnv(autoBuild: string | undefined) {
  const modelCalls: string[] = [];
  async function fakeModelFetch(url: string): Promise<Response> {
    modelCalls.push(url);
    const answer = { name: "Plant Water", questions: [{ question: "How many plants?", options: ["1 to 3", "More"] }] };
    const body = { choices: [{ message: { content: JSON.stringify(answer) } }] };
    return new Response(JSON.stringify(body), { status: 200 });
  }
  const env = {
    DB: makeMigratedD1(),
    BUNDLES: makeFakeR2(),
    FILES: makeFakeR2(),
    MAKE_FOUNDER_USER_ID: FOUNDER,
    REPAIR_RUNNER_TOKEN: RUNNER_TOKEN,
    OPENROUTER_API_KEY: "test-key",
    MAKE_AUTO_BUILD: autoBuild,
    MAKE_QUESTION_FETCH: fakeModelFetch,
  };
  for (const [userId, name] of [[FOUNDER, "Bhuvan"], [PERSON, "Priya"]]) {
    env.DB.execute("INSERT INTO users (id, name, created_at) VALUES (?, ?, 'then')", userId, name);
    env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'then', ?)", sha256Hex(`token-${userId}`), userId, Date.now() + 3600000);
  }
  return { env, modelCalls };
}

type TestEnv = ReturnType<typeof makeEnv>["env"];

async function sendProblem(env: TestEnv) {
  const request = { $type: "make.request", title: "Plants keep dying", status: "sent", createdAt: TIME, updatedAt: TIME };
  const message = { $type: "make.message", from: "person", text: "My plants keep dying.", sentAt: TIME };
  const ops = [
    { opId: "op-req-0001", sidekickId: "make", key: `req:${REQ}`, value: request, deleted: false, clientTime: TIME },
    { opId: "op-msg-0001", sidekickId: "make", key: `message:${REQ}:msg00001`, value: message, deleted: false, clientTime: TIME },
  ];
  const init = { method: "POST", headers: { Authorization: `Bearer token-${PERSON}`, "Content-Type": "application/json" }, body: JSON.stringify({ ops }) };
  const response = await app.request("/sync/push", init, env);
  const reply = (await response.json()) as { accepted: string[] };
  expect(reply.accepted).toEqual(["op-req-0001", "op-msg-0001"]);
}

function runnerHeaders() {
  return { Authorization: `Runner ${RUNNER_TOKEN}`, "Content-Type": "application/json" };
}

function cardKeys(env: TestEnv): unknown[] {
  return env.DB.query("SELECT key FROM ops WHERE user_id = ? AND substr(key, 1, 5) = 'card:'", PERSON);
}

describe("the Worker's switch: on only where MAKE_AUTO_BUILD is on", () => {
  for (const liveValue of [undefined, "", "off", "true", "ON"]) {
    it(`MAKE_AUTO_BUILD=${JSON.stringify(liveValue)} (live): the founder-by-hand flow, nothing automatic`, async () => {
      const { env, modelCalls } = makeEnv(liveValue);
      expect(makeAutoBuildOn(env)).toBe(false);
      await sendProblem(env);
      expect(modelCalls).toEqual([]);
      expect(env.DB.query("SELECT COUNT(*) AS count FROM make_builds")[0].count).toBe(0);
      expect(cardKeys(env)).toEqual([]);
      // The request is still copied to the founder's inbox, as before
      const inbox = env.DB.query("SELECT key FROM ops WHERE user_id = ? AND sidekick_id = 'make-inbox' AND key = ?", FOUNDER, `req:${PERSON}:${REQ}`);
      expect(inbox).toHaveLength(1);
      const claimed = await app.request("/make/builds/claim", { method: "POST", headers: runnerHeaders(), body: "{}" }, env);
      expect(claimed.status).toBe(204);
      const status = await app.request("/make/builds/0123456789abcdef0123456789abcdef/status", { method: "POST", headers: runnerHeaders(), body: JSON.stringify({ status: "built" }) }, env);
      expect(status.status).toBe(404);
    });
  }

  it("a queued build row on a server with the switch off is never claimed nor wakes the long poll", async () => {
    const { env } = makeEnv(undefined);
    env.DB.execute("INSERT INTO make_builds (id, user_id, request_id, status, name, sidekick_id, created_at, updated_at, queued_at) VALUES ('0123456789abcdef0123456789abcdef', ?, ?, 'queued', 'Plant Water', 'plant-water-abcdef', ?, ?, ?)", PERSON, REQ, TIME, TIME, TIME);
    const waiting = await app.request("/repairs/jobs/wait?seconds=0", { headers: runnerHeaders() }, env);
    expect(await waiting.json()).toEqual({ ready: false });
    const claimed = await app.request("/make/builds/claim", { method: "POST", headers: runnerHeaders(), body: "{}" }, env);
    expect(claimed.status).toBe(204);
  });

  it("MAKE_AUTO_BUILD=on (staging): the same push asks the questions and sends the first card", async () => {
    const { env, modelCalls } = makeEnv("on");
    expect(makeAutoBuildOn(env)).toBe(true);
    await sendProblem(env);
    expect(modelCalls).toHaveLength(1);
    expect(env.DB.query("SELECT COUNT(*) AS count FROM make_builds")[0].count).toBe(1);
    expect(cardKeys(env)).toHaveLength(1);
  });

  it("on, but with no founder on the server: off (there is no inbox to copy to)", () => {
    expect(makeAutoBuildOn({ MAKE_AUTO_BUILD: "on" })).toBe(false);
    expect(makeAutoBuildOn({ MAKE_AUTO_BUILD: "on", MAKE_FOUNDER_USER_ID: "" })).toBe(false);
  });
});

describe("the runner's switch: MIDAS_<ENV>_RUNNER_MAKE, off for live unless set", () => {
  it("defaults: staging on, live off", () => {
    expect(MAKE_BUILD_SWITCH_DEFAULTS).toEqual({ live: false, staging: true });
    expect(makeBuildSwitchesFromEnv({})).toEqual({ live: false, staging: true });
    expect(makeBuildSwitchVariableName("live")).toBe("MIDAS_LIVE_RUNNER_MAKE");
  });

  it("each environment can be set on or off; anything else stops the runner", () => {
    expect(makeBuildSwitchesFromEnv({ MIDAS_STAGING_RUNNER_MAKE: "off" })).toEqual({ live: false, staging: false });
    expect(makeBuildSwitchesFromEnv({ MIDAS_LIVE_RUNNER_MAKE: "on" })).toEqual({ live: true, staging: true });
    expect(function readBadSwitch() {
      makeBuildSwitchesFromEnv({ MIDAS_LIVE_RUNNER_MAKE: "yes" });
    }).toThrow(/must be on or off/);
  });

  it("with no environment switched on, a claim asks no Worker for builds and goes straight to repairs", async () => {
    const repairClaims: string[] = [];
    async function claimRepair() {
      repairClaims.push("repair");
      return null;
    }
    const claimNext = claimBuildsThenRepairs({ buildClients: [], claimRepair });
    expect(await claimNext()).toBeNull();
    expect(repairClaims).toEqual(["repair"]);
  });

  it("a waiting build is claimed before a repair; a failing build claim still lets the repair through", async () => {
    const order: string[] = [];
    const stagingBuilds = {
      environment: "staging",
      async claimBuild() {
        order.push("staging build");
        return { id: "b1", userId: PERSON, sidekickId: "plant-water-abcdef", environment: "staging" };
      },
    };
    async function claimRepair() {
      order.push("repair");
      return { job: { id: "r1" } };
    }
    const claimed = await claimBuildsThenRepairs({ buildClients: [stagingBuilds], claimRepair })();
    expect(claimed).toMatchObject({ kind: "build", job: { id: "b1" } });
    expect(order).toEqual(["staging build"]);

    const errors: string[] = [];
    const brokenBuilds = {
      environment: "staging",
      async claimBuild(): Promise<null> {
        throw new Error("HTTP 500");
      },
    };
    const fallback = await claimBuildsThenRepairs({
      buildClients: [brokenBuilds],
      claimRepair,
      onError: function noteError(error: Error) {
        errors.push(error.message);
      },
    })();
    expect(fallback).toEqual({ job: { id: "r1" } });
    expect(errors).toEqual(["staging: HTTP 500"]);
  });
});
