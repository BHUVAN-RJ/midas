// The runner's fill-in after a Make build (founder, 2026-12-01; docs/PRODUCT.md section 2, "Plan
// additions, 2026-12-01: Make fills a made Sidekick in after it ships; settings are checked;
// behaviour settings"): the copy as it is now in a fresh folder, Claude Code with the fill-in skill
// (a stub here, with web search allowed and nothing else new), the runner's own checks (the
// primitives written, the repair agent sent to them, no old test changed, check-sidekick), then the
// version again: published only on top of the copy it started from; a moved copy is redone once,
// a second move stops it. Builds report Built with fill: true only where the fill switch is on; the
// fill worker claims beside the job loop.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildClaudeArgs } from "../../runner/lib/agent.mjs";
import { runBuildJob } from "../../runner/lib/make-build.mjs";
import {
  MAKE_FILL_SWITCH_DEFAULTS,
  createFillClient,
  fillUserMessage,
  makeFillSwitchVariableName,
  makeFillSwitchesFromEnv,
  runFillJob,
  runFillWorker,
} from "../../runner/lib/make-fill.mjs";
import { fakeDeployThatLands, makeScratch } from "../test/helpers/runner-fixture";

const SIDEKICK_ID = "plant-water-3f9a1c";
const PERSON = "u-priya";
const OLD_AGENT = "# Plant Water repair agent\n\nYou repair Plant Water. {{TRANSCRIPT}}\n";
const CORE_TEST = "// plant water core test, never changed\n";
const LOGIC_TEST = "// plant water logic test\n";

const JOB = {
  id: "0123456789abcdef0123456789abcdef",
  requestId: "req00001",
  userId: PERSON,
  sidekickId: SIDEKICK_ID,
  name: "Plant Water",
  problem: "My plants keep dying. I forget to water them.",
  answers: [{ question: "How many plants?", answer: "4 to 10" }],
  createdAt: "2026-12-01T18:00:00.000Z",
  queuedAt: "2026-12-01T18:01:00.000Z",
  attempts: 1,
  fromVersion: "v1",
  fillAttempts: 1,
  timings: {},
  environment: "staging",
};

function copyAt(version: string) {
  return {
    version,
    files: {
      "index.html": `<!doctype html><title>Plant Water</title><p>${version}</p>`,
      "manifest.json": JSON.stringify({ id: SIDEKICK_ID, name: "Plant Water", types: {} }),
      "tools.js": "var MidasSidekickTools = {};\n",
    },
    tests: { [`${SIDEKICK_ID}-core.test.ts`]: CORE_TEST, [`${SIDEKICK_ID}-logic.test.ts`]: LOGIC_TEST, "REPAIR_AGENT.md": OLD_AGENT },
  };
}

type AgentPlan = { changeOldTest?: boolean; skipPrimitives?: boolean; agentWithoutPrimitives?: boolean; outcome?: Record<string, unknown> };

// The fill-in skill's work, as files in the job folder
function writeFilledFiles(jobFolder: string, plan: AgentPlan) {
  writeFileSync(join(jobFolder, "sidekick", "index.html"), "<!doctype html><title>Plant Water</title><p>filled</p>");
  if (!plan.skipPrimitives) {
    writeFileSync(join(jobFolder, "tests", "PRIMITIVES.md"), "# Plant Water: primitives\n\n| Option | Built |\n|---|---|\n| Water every N days | yes |\n");
  }
  writeFileSync(join(jobFolder, "tests", `${SIDEKICK_ID}-fill-in.test.ts`), "// the behaviour settings\n");
  if (plan.changeOldTest) {
    writeFileSync(join(jobFolder, "tests", `${SIDEKICK_ID}-logic.test.ts`), "// loosened\n");
  }
  const agentText = plan.agentWithoutPrimitives ? OLD_AGENT : `${OLD_AGENT}\n## Read first: this copy's primitives\n\nRead tests/PRIMITIVES.md first. MARKER-FILLED-AGENT\n`;
  writeFileSync(join(jobFolder, "agent.md"), agentText);
  writeFileSync(join(jobFolder, "outcome.json"), JSON.stringify(plan.outcome ?? { status: "filled", summary: "Primitives: 12 options. Behaviour: rows.order." }));
}

// The Worker's fill routes, in memory: the copy's version moves after the reads listed in moveAfter
function stubFillClient(versions: string[]) {
  const posts: Array<{ buildId: string; status: string; extra: Record<string, unknown> }> = [];
  const reads: string[] = [];
  let versionIndex = 0;
  async function readCopy() {
    reads.push("copy");
    return copyAt(versions[versionIndex]);
  }
  // Each race check reads the next planned version (a repair landing moves it)
  async function readCopyVersion() {
    reads.push("version");
    versionIndex = Math.min(versionIndex + 1, versions.length - 1);
    return versions[versionIndex];
  }
  async function postFillStatus(buildId: string, status: string, extra: Record<string, unknown> = {}) {
    posts.push({ buildId, status, extra });
    return { id: buildId, fill: status };
  }
  return { client: { environment: "staging", readCopy, readCopyVersion, postFillStatus, claimFill: async () => null }, posts, reads };
}

type AgentCall = { args: string[]; jobFolder: string; brief: Record<string, unknown>; testsSeen: string[]; agentSeen: string };

async function runFill(options: { versions?: string[]; plan?: AgentPlan; checkOk?: boolean } = {}) {
  const { scratch, settings } = makeScratch();
  const agentCalls: AgentCall[] = [];
  const checkCalls: string[] = [];
  const deployedTests: Record<string, string>[] = [];
  const stub = stubFillClient(options.versions ?? ["v1", "v1"]);
  const deploy = fakeDeployThatLands();
  async function fakeAgent({ args, jobFolder }: { args: string[]; jobFolder: string }) {
    const testsSeen = readdirSync(join(jobFolder, "tests")).sort();
    agentCalls.push({ args, jobFolder, brief: JSON.parse(readFileSync(join(jobFolder, "brief.json"), "utf8")), testsSeen, agentSeen: readFileSync(join(jobFolder, "agent.md"), "utf8") });
    writeFilledFiles(jobFolder, options.plan ?? {});
    return { exitCode: 0, timedOut: false, signal: null, aborted: false };
  }
  async function fakeCheck({ jobFolder }: { jobFolder: string }) {
    checkCalls.push(jobFolder);
    const ok = options.checkOk ?? true;
    const line = ok ? '{"ok":true,"gate":[],"settings":[],"tests":{"passed":15,"failed":0},"ms":1200}' : '{"ok":false,"gate":[],"settings":["settings: no behaviour setting"],"tests":{"passed":15,"failed":0},"ms":1200}';
    return { exitCode: ok ? 0 : 1, stdout: `${line}\n`, stderr: "" };
  }
  async function deployAndRead(call: { checkoutRoot: string; args: string[] }) {
    const stagedFolder = call.args[call.args.indexOf("--dir") + 1];
    const files: Record<string, string> = {};
    for (const name of readdirSync(join(stagedFolder, "tests"))) {
      files[name] = readFileSync(join(stagedFolder, "tests", name), "utf8");
    }
    deployedTests.push(files);
    return deploy.runDeploy(call);
  }
  const result = await runFillJob(JOB, {
    fillClient: stub.client,
    settings: { ...settings, deployEnvironment: "staging", toolLinkRoot: scratch },
    runAgent: fakeAgent,
    runCheck: fakeCheck,
    runDeploy: deployAndRead,
    readPointer: deploy.readPointer,
    notify: async () => {},
    setInterval: function noHeartbeat() {
      return { unref() {} };
    },
  });
  return { result, scratch, agentCalls, checkCalls, deployCalls: deploy.deployCalls, deployedTests, posts: stub.posts, reads: stub.reads };
}

describe("a fill-in on an unmoved copy: published on top of it", () => {
  it("gives the agent the copy, its tests and repair agent, web search and the skill; checks; publishes with the primitives and the new agent", async () => {
    const run = await runFill();
    expect(run.result.status).toBe("published");
    expect(run.agentCalls).toHaveLength(1);
    const call = run.agentCalls[0];
    expect(call.brief.fromVersion).toBe("v1");
    expect(call.brief.sidekickId).toBe(SIDEKICK_ID);
    expect(call.brief.problem).toBe(JOB.problem);
    expect(call.testsSeen).toEqual(["REPAIR_AGENT.md", `${SIDEKICK_ID}-core.test.ts`, `${SIDEKICK_ID}-logic.test.ts`]);
    expect(call.agentSeen).toBe(OLD_AGENT);
    const checkoutLink = join(run.scratch, "midas-checkout");
    expect(call.args[call.args.indexOf("-p") + 1]).toBe(fillUserMessage(checkoutLink));
    expect(fillUserMessage(checkoutLink)).toContain("/.claude/skills/create-sidekick/FILL-IN.md");
    // Web search only: allowed and offered; WebFetch still denied; the founder's folders still denied
    expect(call.args[call.args.indexOf("--tools") + 1].split(",")).toContain("WebSearch");
    const denied = call.args.slice(call.args.indexOf("--disallowedTools") + 1);
    expect(denied).toContain("WebFetch");
    expect(denied).not.toContain("WebSearch");
    expect(call.args).toContain("Read(~/Desktop/**)");

    expect(run.checkCalls).toEqual([call.jobFolder]);
    expect(run.deployCalls).toHaveLength(1);
    const deployArgs = run.deployCalls[0].args;
    expect(deployArgs[deployArgs.indexOf("--user") + 1]).toBe(PERSON);
    expect(deployArgs[deployArgs.indexOf("--env") + 1]).toBe("staging");
    const stored = run.deployedTests[0];
    expect(stored["PRIMITIVES.md"]).toContain("Water every N days");
    expect(stored["REPAIR_AGENT.md"]).toContain("MARKER-FILLED-AGENT");
    expect(stored[`${SIDEKICK_ID}-core.test.ts`]).toBe(CORE_TEST);
    expect(stored[`${SIDEKICK_ID}-fill-in.test.ts`]).toBeDefined();

    expect(run.reads).toEqual(["copy", "version"]);
    expect(run.posts).toHaveLength(1);
    expect(run.posts[0].status).toBe("published");
    expect(run.posts[0].extra.version).toBe("v-test");
    expect(run.posts[0].extra.detail).toBe("Primitives: 12 options. Behaviour: rows.order.");
    const timings = run.posts[0].extra.timings as Record<string, number>;
    for (const stage of ["readCopyMs", "agentMs", "checkMs", "raceCheckMs", "deployMs", "fillTotalMs"]) {
      expect(typeof timings[stage], stage).toBe("number");
    }
    expect(readFileSync(join(run.scratch, "log", `fill-${JOB.id}`, "timings.md"), "utf8")).toContain("fillTotalMs");
  });
});

describe("the race rule: never publish over a repair that landed meanwhile", () => {
  it("the copy moved once: the fill-in is redone on the new copy, then published", async () => {
    const run = await runFill({ versions: ["v1", "v2", "v2"] });
    expect(run.result.status).toBe("published");
    expect(run.agentCalls).toHaveLength(2);
    expect(run.agentCalls[0].brief.fromVersion).toBe("v1");
    expect(run.agentCalls[1].brief.fromVersion).toBe("v2");
    expect(run.reads).toEqual(["copy", "version", "copy", "version"]);
    expect(run.deployCalls).toHaveLength(1);
    expect(run.posts.map(function statusOf(post) { return post.status; })).toEqual(["published"]);
  });

  it("the copy moved twice: stopped and logged, nothing published", async () => {
    const run = await runFill({ versions: ["v1", "v2", "v3"] });
    expect(run.result.status).toBe("stopped");
    expect(run.agentCalls).toHaveLength(2);
    expect(run.deployCalls).toHaveLength(0);
    expect(run.posts).toHaveLength(1);
    expect(run.posts[0].status).toBe("stopped");
    expect(String(run.posts[0].extra.detail)).toContain("moved");
    const logged = JSON.parse(readFileSync(join(run.scratch, "log", `fill-${JOB.id}`, "result.json"), "utf8"));
    expect(logged.moves).toEqual([{ round: 1, from: "v1", to: "v2" }, { round: 2, from: "v2", to: "v3" }]);
  });
});

describe("the runner's checks fail a fill-in before anything is published", () => {
  it("a changed old test, missing primitives, a repair agent that does not read them, a failed check, a failed outcome", async () => {
    const changed = await runFill({ plan: { changeOldTest: true } });
    const noPrimitives = await runFill({ plan: { skipPrimitives: true } });
    const agentNotSent = await runFill({ plan: { agentWithoutPrimitives: true } });
    const checkFails = await runFill({ checkOk: false });
    const gaveUp = await runFill({ plan: { outcome: { status: "failed", reason: "nothing to add" } } });

    expect(changed.result.status).toBe("failed");
    expect(String(changed.result.detail)).toContain(`tests/${SIDEKICK_ID}-logic.test.ts was changed`);
    expect(noPrimitives.result.status).toBe("failed");
    expect(String(noPrimitives.result.detail)).toContain("PRIMITIVES.md is missing");
    expect(agentNotSent.result.status).toBe("failed");
    expect(String(agentNotSent.result.detail)).toContain("does not send repair to PRIMITIVES.md");
    expect(checkFails.result.status).toBe("failed");
    expect(checkFails.result.reason).toBe("check failed");
    expect(gaveUp.result.status).toBe("failed");
    expect(gaveUp.result.reason).toBe("agent could not fill it in");
    for (const run of [changed, noPrimitives, agentNotSent, checkFails, gaveUp]) {
      expect(run.deployCalls).toHaveLength(0);
      expect(run.posts.map(function statusOf(post) { return post.status; })).toEqual(["failed"]);
    }
  });
});

describe("switches, the build's Built and the fill worker", () => {
  it("MIDAS_<ENV>_RUNNER_MAKE_FILL: on for staging, off for live, on or off only", () => {
    expect(MAKE_FILL_SWITCH_DEFAULTS).toEqual({ live: false, staging: true });
    expect(makeFillSwitchesFromEnv({})).toEqual({ live: false, staging: true });
    expect(makeFillSwitchVariableName("staging")).toBe("MIDAS_STAGING_RUNNER_MAKE_FILL");
    expect(makeFillSwitchesFromEnv({ MIDAS_STAGING_RUNNER_MAKE_FILL: "off" })).toEqual({ live: false, staging: false });
    expect(makeFillSwitchesFromEnv({ MIDAS_LIVE_RUNNER_MAKE_FILL: "on" })).toEqual({ live: true, staging: true });
    function badValue() {
      makeFillSwitchesFromEnv({ MIDAS_LIVE_RUNNER_MAKE_FILL: "yes" });
    }
    expect(badValue).toThrow(/on or off/);
  });

  it("a build reports Built with fill: true only when the fill-in is on", async () => {
    async function builtBody(fillIn: boolean | undefined) {
      const { scratch, settings } = makeScratch();
      const posts: Array<Record<string, unknown>> = [];
      const deploy = fakeDeployThatLands();
      async function fakeAgent({ jobFolder }: { jobFolder: string }) {
        writeFileSync(join(jobFolder, "sidekick", "index.html"), "<!doctype html><title>x</title>");
        writeFileSync(join(jobFolder, "sidekick", "manifest.json"), JSON.stringify({ id: SIDEKICK_ID, name: "Plant Water", types: {} }));
        writeFileSync(join(jobFolder, "sidekick", "tools.js"), "var MidasSidekickTools = {};\n");
        writeFileSync(join(jobFolder, "tests", "x-logic.test.ts"), "// x\n");
        writeFileSync(join(jobFolder, "agent.md"), "# agent\n");
        writeFileSync(join(jobFolder, "outcome.json"), JSON.stringify({ status: "built", name: "Plant Water", line: "Waters" }));
        return { exitCode: 0, timedOut: false, signal: null, aborted: false };
      }
      async function postBuildStatus(_buildId: string, status: string, extra: Record<string, unknown> = {}) {
        posts.push({ status, ...extra });
        return { status };
      }
      const deps: Record<string, unknown> = {
        buildClient: { environment: "staging", postBuildStatus },
        settings: { ...settings, deployEnvironment: "staging", toolLinkRoot: scratch },
        runAgent: fakeAgent,
        runCheck: async () => ({ exitCode: 0, stdout: '{"ok":true,"gate":[],"settings":[],"tests":{"passed":3,"failed":0},"ms":10}\n', stderr: "" }),
        runDeploy: deploy.runDeploy,
        readPointer: deploy.readPointer,
        notify: async () => {},
        setInterval: function noHeartbeat() {
          return { unref() {} };
        },
      };
      if (fillIn !== undefined) {
        deps.fillIn = fillIn;
      }
      const { posts: _unused, ...jobWithoutPosts } = { ...JOB, posts: null };
      await runBuildJob(jobWithoutPosts, deps);
      return posts.find(function isBuilt(post) { return post.status === "built"; });
    }
    expect((await builtBody(true))?.fill).toBe(true);
    expect((await builtBody(false))?.fill).toBeUndefined();
    expect((await builtBody(undefined))?.fill).toBeUndefined();
  });

  it("the fill worker claims from each environment in turn, runs one at a time, and sleeps when none waits", async () => {
    const ran: string[] = [];
    const sleeps: number[] = [];
    let stopAfter = 3;
    const waiting = [{ id: "a" }, null, { id: "b" }];
    const stagingClient = {
      environment: "staging",
      claimFill: async function claimNext() {
        return waiting.shift() ?? null;
      },
    };
    const brokenClient = {
      environment: "live",
      claimFill: async function failClaim(): Promise<null> {
        throw new Error("fill claim failed: 500");
      },
    };
    const errors: string[] = [];
    await runFillWorker({
      fillClients: [brokenClient, stagingClient],
      runFill: async function recordRun(job: { id: string }) {
        ran.push(job.id);
      },
      pollIntervalMs: 30_000,
      sleep: async function recordSleep(milliseconds: number) {
        sleeps.push(milliseconds);
      },
      shouldStop: function stopAfterThree() {
        stopAfter -= 1;
        return stopAfter < 0;
      },
      onError: function recordError(error: Error) {
        errors.push(error.message);
      },
    });
    expect(ran).toEqual(["a", "b"]);
    expect(sleeps).toEqual([30_000]);
    expect(errors[0]).toBe("live: fill claim failed: 500");
    // No environment with fill-ins on: the worker returns at once
    await runFillWorker({ fillClients: [], runFill: async () => {}, pollIntervalMs: 1, sleep: async () => {} });
  });

  it("the fill client talks to the Worker's routes with the runner token", async () => {
    const calls: Array<{ url: string; method: string; authorization: string; body: string | null }> = [];
    async function fakeFetch(url: string, init: { method?: string; headers: Record<string, string>; body?: string }) {
      calls.push({ url, method: init.method ?? "GET", authorization: init.headers.Authorization, body: init.body ?? null });
      if (url.endsWith("/make/fills/claim")) {
        return new Response(JSON.stringify({ id: JOB.id, userId: PERSON, sidekickId: SIDEKICK_ID }), { status: 200 });
      }
      if (url.includes("versionOnly=1")) {
        return new Response(JSON.stringify({ version: "v7" }), { status: 200 });
      }
      return new Response(JSON.stringify(copyAt("v7")), { status: 200 });
    }
    const client = createFillClient({ baseUrl: "https://staging.example", token: "secret", environment: "staging", fetchImplementation: fakeFetch });
    const claimed = await client.claimFill();
    expect(claimed?.environment).toBe("staging");
    expect(await client.readCopyVersion(JOB.id)).toBe("v7");
    expect((await client.readCopy(JOB.id)).version).toBe("v7");
    await client.postFillStatus(JOB.id, "published", { version: "v8" });
    expect(calls.map(function urlOf(call) { return `${call.method} ${call.url}`; })).toEqual([
      "POST https://staging.example/make/fills/claim",
      `GET https://staging.example/make/fills/${JOB.id}/copy?versionOnly=1`,
      `GET https://staging.example/make/fills/${JOB.id}/copy`,
      `POST https://staging.example/make/fills/${JOB.id}/status`,
    ]);
    for (const call of calls) {
      expect(call.authorization).toBe("Runner secret");
    }
    expect(JSON.parse(String(calls[3].body))).toEqual({ status: "published", version: "v8" });
  });

  it("repair agents keep web search denied", () => {
    const args = buildClaudeArgs({ systemPromptPath: "/p.md", model: "opus", maxTurns: 5, intelToolPath: "/t/intel.mjs", checkToolPath: "/t/check.mjs" });
    expect(args[args.indexOf("--tools") + 1].split(",")).not.toContain("WebSearch");
    expect(args.slice(args.indexOf("--disallowedTools") + 1)).toContain("WebSearch");
  });
});
