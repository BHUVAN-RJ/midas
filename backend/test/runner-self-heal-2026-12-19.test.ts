import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBackendClient } from "../../runner/lib/backend.mjs";
import { jobPaths } from "../../runner/lib/forget.mjs";
import { attemptFolders, moveAsideOldFolder } from "../../runner/lib/job-folder.mjs";
import { COULDNT_FIX, OUR_FAULT, UNSUPPORTED, failKindFor } from "../../runner/lib/outcome.mjs";
import { runJob } from "../../runner/lib/run-job.mjs";
import { createSelfHeal, readCodeVersion, rerunOurFaultReports } from "../../runner/lib/self-heal.mjs";
import {
  AGENT_THAT_FIXES_TITLE,
  AGENT_THAT_SAYS_UNSUPPORTED,
  RUNNER_TOKEN,
  fakeDeployThatLands,
  fakeFetchWithoutStoredTests,
  makeScratch,
  standardAssets,
  startFakeBackend,
  writeStubAgent,
  type FakeBackend,
} from "./helpers/runner-fixture";

// A failed edit never sits on "Taking a Deeper Look" forever (founder, 2026-12-19; docs/PRODUCT.md
// "Plan additions, 2026-12-19"). The runner's side:
//   1. every failure is classified; our_fault (runner error, agent blocked or crashed, timed out, no
//      or bad outcome.json) is posted with failKind our_fault so the person keeps seeing "Editing"
//   2. at start and when the checkout's commit changes, the runner asks every environment to
//      re-queue its our_fault reports (POST /repairs/jobs/rerun)
//   3. a re-run of a report whose jobs/<id> or log/<id> folder exists works: the old folders move
//      aside as <id>.attempt-<n>, never deleted (job bd7de442 failed twice on its hand re-queue:
//      "job folder already exists", then EACCES on the read-only log/<id>/records.json)

const JOB_ROW = { id: "bd7de442-0000-4000-8000-000000000001", user_id: "user-77", sidekick_id: "reminders", bundle_version: "v1", kind: "change", transcript: "rename the page to My Reminders" };

// The 2026-12-03 agent: its edits were denied, so it ended without writing outcome.json
const AGENT_THAT_WAS_BLOCKED = `
process.stdout.write("Edit denied by permission rules\\n");
`;

let openBackends: FakeBackend[] = [];

afterEach(async () => {
  for (const backend of openBackends) {
    await backend.close();
  }
  openBackends = [];
});

type Notification = { title: string; body: string };

async function runOnce(settings: Record<string, unknown>, scratch: string, agentSource: string) {
  const backendServer = await startFakeBackend(JOB_ROW, standardAssets());
  openBackends.push(backendServer);
  const backend = createBackendClient({ baseUrl: backendServer.baseUrl, token: RUNNER_TOKEN });
  const job = await backend.claimJob();
  const notifications: Notification[] = [];
  const deploy = fakeDeployThatLands();
  const result = await runJob(job, {
    backend,
    settings,
    agentCommand: process.execPath,
    agentArgs: [writeStubAgent(scratch, agentSource)],
    runFetch: fakeFetchWithoutStoredTests().runFetch,
    runTests: async () => ({ ok: true, output: "81 passed" }),
    runDeploy: deploy.runDeploy,
    readPointer: deploy.readPointer,
    notify: async (notification: Notification) => {
      notifications.push(notification);
    },
  });
  return { result, backendServer, notifications };
}

describe("1. the runner classifies every failure", () => {
  it("our_fault: the runner or the agent broke; unsupported by itself; everything else couldnt_fix", () => {
    for (const reason of ["runner error", "agent timed out", "agent exited with an error", "bad outcome", "tests missing", "records unreadable", "question not sent"]) {
      expect(failKindFor(reason)).toBe(OUR_FAULT);
    }
    expect(failKindFor("unsupported")).toBe(UNSUPPORTED);
    for (const reason of ["check failed", "deploy failed", "no change", "agent wrote outside the Sidekick", "test changed", "schema not backward compatible", "copy has no schema"]) {
      expect(failKindFor(reason)).toBe(COULDNT_FIX);
    }
  });

  it("the blocked agent of job bd7de442 (no outcome.json) is posted as our_fault and the founder's Mac says it re-runs", async () => {
    const { scratch, settings } = makeScratch();

    const { result, backendServer, notifications } = await runOnce(settings, scratch, AGENT_THAT_WAS_BLOCKED);

    expect(result).toMatchObject({ status: "failed", reason: "bad outcome", detail: "agent wrote no outcome.json", failKind: OUR_FAULT });
    expect(backendServer.statuses[backendServer.statuses.length - 1]).toEqual({ status: "failed", reason: "bad outcome", detail: "agent wrote no outcome.json", failKind: "our_fault" });
    expect(notifications[notifications.length - 1].title).toBe("Repair broke on our side, re-runs on restart: reminders");
    const failureRecord = JSON.parse(readFileSync(join(result.logFolder, "failure.json"), "utf8"));
    expect(failureRecord).toEqual({ reason: "bad outcome", detail: "agent wrote no outcome.json", failKind: "our_fault" });
  });

  it("an unsupported outcome is posted as before (the backend tells it by its reason)", async () => {
    const { scratch, settings } = makeScratch();

    const { result, backendServer } = await runOnce(settings, scratch, AGENT_THAT_SAYS_UNSUPPORTED);

    expect(result.failKind).toBe(UNSUPPORTED);
    expect(backendServer.statuses[backendServer.statuses.length - 1]).toEqual({ status: "failed", reason: "unsupported", detail: "a notification that wiggles" });
  });
});

describe("3. a re-run over the old job and log folders", () => {
  it("the same report run again after the blocked run: old folders move aside, never deleted, and the run goes live", async () => {
    const { scratch, settings } = makeScratch();
    const first = await runOnce(settings, scratch, AGENT_THAT_WAS_BLOCKED);
    const jobFolder = join(String(settings.jobsRoot), JOB_ROW.id);
    const logFolder = join(String(settings.logsRoot), JOB_ROW.id);
    expect(existsSync(jobFolder)).toBe(true);
    // The first run left the read-only records the shield froze (the EACCES of the hand re-queue)
    const frozenRecords = join(logFolder, "records.json");
    expect(existsSync(frozenRecords)).toBe(true);
    expect(statSync(frozenRecords).mode & 0o222).toBe(0);
    expect(first.result.status).toBe("failed");

    const second = await runOnce(settings, scratch, AGENT_THAT_FIXES_TITLE);

    expect(second.result.status).toBe("deployed_live");
    expect(attemptFolders(jobFolder)).toEqual([`${jobFolder}.attempt-1`]);
    expect(attemptFolders(logFolder)).toEqual([`${logFolder}.attempt-1`]);
    // The earlier run is kept as it was, read-only records and failure.json included
    expect(JSON.parse(readFileSync(join(`${logFolder}.attempt-1`, "failure.json"), "utf8")).reason).toBe("bad outcome");
    expect(existsSync(join(`${logFolder}.attempt-1`, "records.json"))).toBe(true);
    expect(JSON.parse(readFileSync(join(logFolder, "earlier-attempts.json"), "utf8"))).toEqual({ log: `${logFolder}.attempt-1`, job: `${jobFolder}.attempt-1` });
    expect(existsSync(join(logFolder, "failure.json"))).toBe(false);
  });

  it("moves a read-only folder aside to the first free attempt number, and does nothing when there is none", () => {
    const root = mkdtempSync(join(tmpdir(), "midas-move-aside-"));
    const folder = join(root, "rep-1");
    expect(moveAsideOldFolder(folder)).toBeNull();
    mkdirSync(join(root, "rep-1.attempt-1"));
    mkdirSync(folder);
    writeFileSync(join(folder, "records.json"), "[]");
    chmodSync(join(folder, "records.json"), 0o444);
    chmodSync(folder, 0o555);

    const moved = moveAsideOldFolder(folder);

    expect(moved).toBe(join(root, "rep-1.attempt-2"));
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(join(root, "rep-1.attempt-2", "records.json"), "utf8")).toBe("[]");
    expect(attemptFolders(folder)).toEqual([join(root, "rep-1.attempt-1"), join(root, "rep-1.attempt-2")]);
    // Another report's folders are never taken for this one's
    mkdirSync(join(root, "rep-10.attempt-1"));
    expect(attemptFolders(folder)).toHaveLength(2);
  });

  it("account deletion removes the moved-aside folders too", () => {
    const root = mkdtempSync(join(tmpdir(), "midas-forget-attempts-"));
    const settings = { jobsRoot: join(root, "jobs"), logsRoot: join(root, "log"), claudeConfigDir: join(root, "claude") };
    const reportId = JOB_ROW.id;
    mkdirSync(join(settings.jobsRoot, `${reportId}.attempt-1`), { recursive: true });
    mkdirSync(join(settings.logsRoot, `${reportId}.attempt-1`), { recursive: true });
    mkdirSync(join(settings.logsRoot, `${reportId}.attempt-2`), { recursive: true });

    const paths = jobPaths(settings, reportId);

    expect(paths).toContain(join(settings.jobsRoot, `${reportId}.attempt-1`));
    expect(paths).toContain(join(settings.logsRoot, `${reportId}.attempt-1`));
    expect(paths).toContain(join(settings.logsRoot, `${reportId}.attempt-2`));
  });
});

type RerunAsk = { version: string | null; why: string | null };

// One environment's Worker as the runner's client sees it
function fakeEnvironment(environment: string, reply: { requeued: string[]; gaveUp: string[] } | null | Error) {
  const asks: RerunAsk[] = [];
  return {
    environment,
    asks,
    async rerunOurFault(ask: RerunAsk) {
      asks.push(ask);
      if (reply instanceof Error) {
        throw reply;
      }
      return reply;
    },
  };
}

describe("2. our_fault reports re-run when the runner starts and when its code changes", () => {
  it("asks every environment at start with the checkout's commit", async () => {
    const staging = fakeEnvironment("staging", { requeued: ["r1"], gaveUp: [] });
    const live = fakeEnvironment("live", { requeued: [], gaveUp: [] });
    const selfHeal = createSelfHeal({ backends: [live, staging], checkoutRoot: "/checkout", readVersion: () => "commit-a", notify: async () => true });

    await selfHeal.atStart();

    expect(staging.asks).toEqual([{ version: "commit-a", why: "start" }]);
    expect(live.asks).toEqual([{ version: "commit-a", why: "start" }]);
  });

  it("between jobs asks again only when the commit changed, at most once a minute", async () => {
    const staging = fakeEnvironment("staging", { requeued: [], gaveUp: [] });
    let version = "commit-a";
    let clock = 0;
    const selfHeal = createSelfHeal({
      backends: [staging],
      checkoutRoot: "/checkout",
      readVersion: () => version,
      now: () => clock,
      notify: async () => true,
    });
    await selfHeal.atStart();

    clock = 120_000;
    await selfHeal.whenIdle();
    expect(staging.asks).toHaveLength(1);

    version = "commit-b";
    clock = 130_000;
    await selfHeal.whenIdle();
    expect(staging.asks).toHaveLength(1);

    clock = 200_000;
    await selfHeal.whenIdle();
    expect(staging.asks).toEqual([{ version: "commit-a", why: "start" }, { version: "commit-b", why: "version" }]);

    clock = 400_000;
    await selfHeal.whenIdle();
    expect(staging.asks).toHaveLength(2);
  });

  it("a version that cannot be read is no change; one environment failing never stops the other; a Worker without the route is skipped", async () => {
    const broken = fakeEnvironment("live", new Error("rerun failed: 500"));
    const old = fakeEnvironment("staging", null);
    const errors: string[] = [];
    const outcomes = await rerunOurFaultReports({ backends: [broken, old], version: null, why: "start", notify: async () => true, onError: (error: Error) => errors.push(error.message) });
    expect(outcomes).toEqual([]);
    expect(errors).toEqual(["live: rerun failed: 500"]);
    expect(old.asks).toHaveLength(1);

    const staging = fakeEnvironment("staging", { requeued: [], gaveUp: [] });
    let clock = 0;
    const selfHeal = createSelfHeal({ backends: [staging], checkoutRoot: "/checkout", readVersion: () => null, now: () => clock, notify: async () => true });
    await selfHeal.atStart();
    clock = 600_000;
    await selfHeal.whenIdle();
    expect(staging.asks).toHaveLength(1);
  });

  it("tells the founder's Mac when a report stopped re-running (past the cap)", async () => {
    const staging = fakeEnvironment("staging", { requeued: ["r2"], gaveUp: ["r1"] });
    const notifications: Notification[] = [];
    await rerunOurFaultReports({
      backends: [staging],
      version: "commit-a",
      why: "start",
      notify: async (notification: Notification) => {
        notifications.push(notification);
        return true;
      },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0].title).toBe("Stopped re-running (staging)");
    expect(notifications[0].body).toContain("r1");
  });

  it("reads the commit with git, and null outside a git folder", () => {
    const calls: string[][] = [];
    function fakeGit(command: string, args: string[]) {
      calls.push([command, ...args]);
      return "0ec384c1234\n";
    }
    expect(readCodeVersion({ checkoutRoot: "/checkout", runCommand: fakeGit })).toBe("0ec384c1234");
    expect(calls).toEqual([["git", "-C", "/checkout", "rev-parse", "HEAD"]]);
    const notGit = mkdtempSync(join(tmpdir(), "midas-not-git-"));
    expect(readCodeVersion({ checkoutRoot: notGit })).toBeNull();
  });

  it("the runner asks at start and between jobs", () => {
    const source = readFileSync(join(__dirname, "..", "..", "runner", "bin", "runner.mjs"), "utf8");
    expect(source).toContain("await selfHeal.atStart();");
    expect(source).toContain("await selfHeal.whenIdle();");
  });
});
