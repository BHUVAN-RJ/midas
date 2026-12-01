import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildUserMessage, createBuildClient, runBuildJob } from "../../runner/lib/make-build.mjs";
import { fakeDeployThatLands, makeScratch } from "../test/helpers/runner-fixture";

// The runner's half of Make's automatic build (founder, 2026-11-30; docs/PRODUCT.md section 2,
// "Plan additions, 2026-11-30: Make builds the Sidekick itself"): brief.json in a fresh job folder,
// Claude Code with the create-sidekick skill (a stub here), the runner's own check (a stub of
// backend/scripts/check-sidekick.mjs), then the deploy to this person only, with the Sidekick's own
// repair agent stored beside its tests. The deploy runs only when the agent said built, the files
// are there and the check passed; every other way ends in failed, posted to the Worker.

const SIDEKICK_ID = "plant-water-3f9a1c";
const PERSON = "u-priya";
const AGENT_TEXT = "# Plant Water repair agent\n\nYou repair Plant Water. MARKER-PLANT-AGENT\n";

const JOB = {
  id: "0123456789abcdef0123456789abcdef",
  requestId: "req00001",
  userId: PERSON,
  sidekickId: SIDEKICK_ID,
  name: "Plant Water",
  problem: "My plants keep dying. I forget to water them.",
  answers: [{ question: "How many plants?", answer: "4 to 10" }],
  createdAt: "2026-11-30T18:00:00.000Z",
  queuedAt: "2026-11-30T18:01:00.000Z",
  attempts: 1,
  timings: { questionsMs: 2100, queueWaitMs: 400 },
  environment: "staging",
};

type AgentPlan = { outcome?: Record<string, unknown>; skipTests?: boolean; skipAgentFile?: boolean; exitCode?: number; manifestId?: string };

// The skill's work, as files in the job folder.
function writeBuiltFiles(jobFolder: string, plan: AgentPlan) {
  writeFileSync(join(jobFolder, "sidekick", "index.html"), "<!doctype html><title>Plant Water</title><p>Water</p>");
  writeFileSync(join(jobFolder, "sidekick", "manifest.json"), JSON.stringify({ id: plan.manifestId ?? SIDEKICK_ID, name: "Plant Water", types: {} }));
  writeFileSync(join(jobFolder, "sidekick", "tools.js"), "export const tools = {};\n");
  if (!plan.skipTests) {
    writeFileSync(join(jobFolder, "tests", "plant-water-logic.test.ts"), "// plant water logic\n");
  }
  if (!plan.skipAgentFile) {
    writeFileSync(join(jobFolder, "agent.md"), AGENT_TEXT);
  }
  const outcome = plan.outcome ?? { status: "built", name: "Plant Water", line: "Reminds you to water 4 plants each morning" };
  writeFileSync(join(jobFolder, "outcome.json"), JSON.stringify(outcome));
}

type AgentCall = { args: string[]; jobFolder: string; briefText: string };
type CheckCall = { checkoutRoot: string; jobFolder: string };

function stubClient() {
  const posts: Array<{ buildId: string; status: string; extra: Record<string, unknown> }> = [];
  let refuseBuilt = false;
  async function postBuildStatus(buildId: string, status: string, extra: Record<string, unknown> = {}) {
    posts.push({ buildId, status, extra });
    if (status === "built" && refuseBuilt) {
      throw new Error("build status built failed: 409");
    }
    return { id: buildId, status, timings: { questionsMs: 2100, queueWaitMs: 400 } };
  }
  function refuseBuiltPost() {
    refuseBuilt = true;
  }
  return { client: { environment: "staging", postBuildStatus }, posts, refuseBuiltPost };
}

async function runBuild(plan: AgentPlan = {}, check: { exitCode: number; stdout: string } = { exitCode: 0, stdout: '{"ok":true,"gate":[],"tests":{"passed":3,"failed":0},"ms":8000}' }, deployOk = true) {
  const { scratch, settings } = makeScratch();
  const agentCalls: AgentCall[] = [];
  const checkCalls: CheckCall[] = [];
  const deployedTests: Record<string, string>[] = [];
  const stub = stubClient();
  const deploy = fakeDeployThatLands();
  async function fakeAgent({ args, jobFolder }: { args: string[]; jobFolder: string }) {
    agentCalls.push({ args, jobFolder, briefText: readFileSync(join(jobFolder, "brief.json"), "utf8") });
    writeBuiltFiles(jobFolder, plan);
    return { exitCode: plan.exitCode ?? 0, timedOut: false, signal: null, aborted: false };
  }
  async function fakeCheck(call: CheckCall) {
    checkCalls.push(call);
    return { exitCode: check.exitCode, stdout: `checking\n${check.stdout}\n`, stderr: "" };
  }
  async function deployAndRead(call: { checkoutRoot: string; args: string[] }) {
    const stagedFolder = call.args[call.args.indexOf("--dir") + 1];
    const testsFolder = join(stagedFolder, "tests");
    const files: Record<string, string> = {};
    for (const name of readdirSync(testsFolder)) {
      files[name] = readFileSync(join(testsFolder, name), "utf8");
    }
    deployedTests.push(files);
    if (!deployOk) {
      return { ok: false, output: "wrangler: not logged in", exitCode: 1 };
    }
    return deploy.runDeploy(call);
  }
  const jobSettings = { ...settings, deployEnvironment: "staging", toolLinkRoot: scratch };
  const result = await runBuildJob(JOB, {
    buildClient: stub.client,
    settings: jobSettings,
    runAgent: fakeAgent,
    runCheck: fakeCheck,
    runDeploy: deployAndRead,
    readPointer: deploy.readPointer,
    notify: async () => {},
    setInterval: function noHeartbeat() {
      return { unref() {} };
    },
  });
  return { result, scratch, agentCalls, checkCalls, deployCalls: deploy.deployCalls, deployedTests, posts: stub.posts };
}

describe("a build that passes: deployed to the person only, then built", () => {
  it("gives the agent the contract's brief and message, checks, deploys with its own repair agent and posts built", async () => {
    const run = await runBuild();
    expect(run.result.status).toBe("built");
    expect(run.agentCalls).toHaveLength(1);
    expect(JSON.parse(run.agentCalls[0].briefText)).toEqual({
      requestId: "req00001",
      environment: "staging",
      userId: PERSON,
      sidekickId: SIDEKICK_ID,
      name: "Plant Water",
      problem: "My plants keep dying. I forget to water them.",
      answers: [{ question: "How many plants?", answer: "4 to 10" }],
      createdAt: "2026-11-30T18:00:00.000Z",
    });
    const args = run.agentCalls[0].args;
    const checkoutLink = join(run.scratch, "midas-checkout");
    expect(args[args.indexOf("-p") + 1]).toBe(buildUserMessage(checkoutLink));
    expect(buildUserMessage(checkoutLink)).toBe(`Build the Sidekick described in brief.json using the create-sidekick skill at ${checkoutLink}/.claude/skills/create-sidekick/SKILL.md.`);
    // The repair agent's limits: no web, no founder folders, the checkout read-only
    expect(args).toContain("WebFetch");
    expect(args).toContain("Read(~/Desktop/**)");
    expect(args).toContain(`Bash(node ${checkoutLink}/backend/scripts/check-sidekick.mjs:*)`);
    expect(args).toContain("--permission-mode");

    expect(run.checkCalls).toHaveLength(1);
    expect(run.checkCalls[0].jobFolder).toBe(run.agentCalls[0].jobFolder);
    expect(run.deployCalls).toHaveLength(1);
    const deployArgs = run.deployCalls[0].args;
    expect(deployArgs.slice(0, 7)).toEqual(["scripts/deploy-sidekick.mjs", SIDEKICK_ID, "--env", "staging", "--user", PERSON, "--dir"]);
    expect(run.deployedTests[0]["REPAIR_AGENT.md"]).toBe(AGENT_TEXT);
    expect(run.deployedTests[0]["plant-water-logic.test.ts"]).toBe("// plant water logic\n");

    expect(run.posts.map(function statusOf(post) {
      return post.status;
    })).toEqual(["built"]);
    const built = run.posts[0].extra;
    expect(built.plan).toBe("Reminds you to water 4 plants each morning");
    expect(built.version).toBe("v-test");
    const timings = built.timings as Record<string, number>;
    for (const stage of ["setupMs", "agentMs", "checkMs", "deployMs", "runnerTotalMs"]) {
      expect(typeof timings[stage]).toBe("number");
    }
    const table = readFileSync(join(run.result.logFolder, "timings.md"), "utf8");
    expect(table).toContain("questionsMs");
    expect(table).toContain("deployMs");
  });
});

describe("a build that does not pass is never deployed", () => {
  it("a check that fails: failed, no deploy", async () => {
    const run = await runBuild({}, { exitCode: 1, stdout: '{"ok":false,"gate":["external script"],"tests":{"passed":2,"failed":1},"ms":7000}' });
    expect(run.result.status).toBe("failed");
    expect(run.result.reason).toBe("check failed");
    expect(run.deployCalls).toEqual([]);
    expect(run.posts.map(function statusOf(post) {
      return post.status;
    })).toEqual(["failed"]);
    expect(run.posts[0].extra.reason).toBe("check failed");
    expect(typeof (run.posts[0].extra.timings as Record<string, number>).checkMs).toBe("number");
  });

  it("a check that exits 0 without saying ok, or says ok but exits 1: failed, no deploy", async () => {
    const silent = await runBuild({}, { exitCode: 0, stdout: "all good" });
    expect(silent.result.reason).toBe("check failed");
    expect(silent.deployCalls).toEqual([]);
    const contradicts = await runBuild({}, { exitCode: 1, stdout: '{"ok":true}' });
    expect(contradicts.result.reason).toBe("check failed");
    expect(contradicts.deployCalls).toEqual([]);
  });

  it("an agent that says failed: no check, no deploy, its reason goes to the Worker", async () => {
    const run = await runBuild({ outcome: { status: "failed", name: "Plant Water", reason: "needs a camera" } });
    expect(run.result.status).toBe("failed");
    expect(run.checkCalls).toEqual([]);
    expect(run.deployCalls).toEqual([]);
    expect(run.posts[0]).toMatchObject({ status: "failed", extra: { reason: "agent could not build it", detail: "needs a camera" } });
  });

  it("no tests, no agent.md or a manifest for another id: failed before the check", async () => {
    const noTests = await runBuild({ skipTests: true });
    expect(noTests.result.reason).toBe("files missing");
    expect(String(noTests.result.detail)).toContain("no .test.ts");
    expect(noTests.checkCalls).toEqual([]);
    const noAgent = await runBuild({ skipAgentFile: true });
    expect(String(noAgent.result.detail)).toContain("agent.md is missing");
    expect(noAgent.deployCalls).toEqual([]);
    const otherId = await runBuild({ manifestId: "reminders" });
    expect(String(otherId.result.detail)).toContain("not plant-water-3f9a1c");
    expect(otherId.deployCalls).toEqual([]);
  });

  it("an agent that exits with an error: failed", async () => {
    const run = await runBuild({ exitCode: 2 });
    expect(run.result.reason).toBe("agent exited with an error");
    expect(run.deployCalls).toEqual([]);
  });

  it("a deploy that fails: failed, never built", async () => {
    const run = await runBuild({}, undefined, false);
    expect(run.result.status).toBe("failed");
    expect(run.result.reason).toBe("deploy failed");
    expect(run.posts.map(function statusOf(post) {
      return post.status;
    })).toEqual(["failed"]);
    expect(existsSync(join(run.result.logFolder, "failure.json"))).toBe(true);
  });
});

describe("the runner's client for the build routes", () => {
  it("claims with the runner token; 204 and 404 mean no job; a brief carries its environment", async () => {
    const replies = [new Response(null, { status: 204 }), new Response("no", { status: 404 }), new Response(JSON.stringify({ id: "b1", userId: PERSON, sidekickId: SIDEKICK_ID }), { status: 200 })];
    const seen: Array<{ url: string; init: RequestInit }> = [];
    async function fakeFetch(url: string, init: RequestInit) {
      seen.push({ url, init });
      return replies.shift() as Response;
    }
    const client = createBuildClient({ baseUrl: "https://staging.example", token: "tok", environment: "staging", fetchImplementation: fakeFetch });
    expect(await client.claimBuild()).toBeNull();
    expect(await client.claimBuild()).toBeNull();
    expect(await client.claimBuild()).toEqual({ id: "b1", userId: PERSON, sidekickId: SIDEKICK_ID, environment: "staging" });
    expect(seen[0].url).toBe("https://staging.example/make/builds/claim");
    expect((seen[0].init.headers as Record<string, string>).Authorization).toBe("Runner tok");
  });

  it("posts a status as JSON and refuses an unknown one", async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    async function fakeFetch(url: string, init: RequestInit) {
      seen.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    const client = createBuildClient({ baseUrl: "https://staging.example", token: "tok", environment: "staging", fetchImplementation: fakeFetch });
    await client.postBuildStatus("b1", "failed", { reason: "check failed" });
    expect(seen).toEqual([{ url: "https://staging.example/make/builds/b1/status", body: { status: "failed", reason: "check failed" } }]);
    await expect(client.postBuildStatus("b1", "deployed_live")).rejects.toThrow(/unknown build status/);
  });
});

it("a built post the Worker refuses ends the job failed (posted after it)", async () => {
  const { scratch, settings } = makeScratch();
  const stub = stubClient();
  stub.refuseBuiltPost();
  const deploy = fakeDeployThatLands();
  const result = await runBuildJob(JOB, {
    buildClient: stub.client,
    settings: { ...settings, deployEnvironment: "staging", toolLinkRoot: scratch },
    runAgent: async function fakeAgent({ jobFolder }: { jobFolder: string }) {
      writeBuiltFiles(jobFolder, {});
      return { exitCode: 0, timedOut: false };
    },
    runCheck: async function passingCheck() {
      return { exitCode: 0, stdout: '{"ok":true}', stderr: "" };
    },
    runDeploy: deploy.runDeploy,
    readPointer: deploy.readPointer,
    notify: async () => {},
    setInterval: function noHeartbeat() {
      return { unref() {} };
    },
  });
  expect(result.status).toBe("failed");
  expect(stub.posts.map(function statusOf(post) {
    return post.status;
  })).toEqual(["built", "failed"]);
});
