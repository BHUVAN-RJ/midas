// The repair tag follows the real stage (founder, 2026-11-29; docs/PRODUCT.md "The repair tag
// follows the real stage"). The runner reads the agent's stream-json stdout: an Edit, Write or
// MultiEdit under sidekick/ or tests/ is editing, a run of the check tool (after the first edit) is
// checking; runJob posts finishing once the agent is done with a fix. Editing and checking may
// alternate. Posting is best effort: it never fails or slows the job.
// Imports only the runner and the runner fixtures (no backend/src), so it runs on the runner line.
import { cpSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RepairCancelled, createBackendClient } from "../../runner/lib/backend.mjs";
import { runAgent } from "../../runner/lib/agent.mjs";
import { runJob } from "../../runner/lib/run-job.mjs";
import { plannedSteps } from "../../runner/core-checks/page-open.mjs";
import { STAGE_CHECKING, STAGE_EDITING, STAGE_FINISHING, createAgentStreamWatcher, createStageReporter, stageOfAgentEvent } from "../../runner/lib/stage.mjs";
import {
  REPO_ROOT,
  RUNNER_TOKEN,
  fakeDeployThatLands,
  fakeFetchWithoutStoredTests,
  makeScratch,
  standardAssets,
  startFakeBackend,
  writeStubAgent,
  type FakeBackend,
} from "./helpers/runner-fixture";

// A job folder under "Application Support", as on the Mac mini
const JOB_FOLDER = "/Users/someone/Library/Application Support/midas-runner/jobs/rep-1";
const CHECK_TOOL = "/Users/someone/.midas-runner/runner-tools/check.mjs";
const PATHS = { jobFolder: JOB_FOLDER, checkToolPath: CHECK_TOOL };

type ToolUse = { name: string; input: Record<string, unknown> };

// One assistant event as `claude -p --output-format stream-json` prints it
function assistantEvent(toolUses: ToolUse[], parentToolUseId: string | null = null): Record<string, unknown> {
  const content: Array<Record<string, unknown>> = [];
  let count = 0;
  for (const toolUse of toolUses) {
    count += 1;
    content.push({ type: "tool_use", id: `toolu_${count}`, name: toolUse.name, input: toolUse.input });
  }
  return { type: "assistant", message: { role: "assistant", content }, parent_tool_use_id: parentToolUseId, session_id: "s" };
}

function toolResultEvent(text: string): Record<string, unknown> {
  return { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: text }] }, parent_tool_use_id: null };
}

function editOf(filePath: string, name = "Edit"): ToolUse {
  return { name, input: { file_path: filePath, old_string: "a", new_string: "b" } };
}

function bashOf(command: string): ToolUse {
  return { name: "Bash", input: { command } };
}

function lineOf(event: Record<string, unknown>): string {
  return `${JSON.stringify(event)}\n`;
}

describe("stageOfAgentEvent", () => {
  it("an edit under sidekick/ is editing, by absolute path (with a space) or relative path", () => {
    expect(stageOfAgentEvent(assistantEvent([editOf(`${JOB_FOLDER}/sidekick/index.html`)]), PATHS)).toBe(STAGE_EDITING);
    expect(stageOfAgentEvent(assistantEvent([editOf("sidekick/index.html")]), PATHS)).toBe(STAGE_EDITING);
  });

  it("an edit under tests/ is editing; MultiEdit and Write count", () => {
    expect(stageOfAgentEvent(assistantEvent([editOf(`${JOB_FOLDER}/tests/reminders-logic.test.ts`)]), PATHS)).toBe(STAGE_EDITING);
    expect(stageOfAgentEvent(assistantEvent([editOf(`${JOB_FOLDER}/sidekick/tools.js`, "MultiEdit")]), PATHS)).toBe(STAGE_EDITING);
    expect(stageOfAgentEvent(assistantEvent([editOf(`${JOB_FOLDER}/sidekick/new.js`, "Write")]), PATHS)).toBe(STAGE_EDITING);
  });

  it("outcome.json, report/, a Read and a file outside the job folder are nothing", () => {
    expect(stageOfAgentEvent(assistantEvent([editOf(`${JOB_FOLDER}/outcome.json`, "Write")]), PATHS)).toBeNull();
    expect(stageOfAgentEvent(assistantEvent([editOf(`${JOB_FOLDER}/report/transcript.txt`)]), PATHS)).toBeNull();
    expect(stageOfAgentEvent(assistantEvent([{ name: "Read", input: { file_path: `${JOB_FOLDER}/sidekick/index.html` } }]), PATHS)).toBeNull();
    expect(stageOfAgentEvent(assistantEvent([editOf("/Users/someone/other/sidekick/index.html")]), PATHS)).toBeNull();
    expect(stageOfAgentEvent(assistantEvent([editOf(`${JOB_FOLDER}/../rep-2/sidekick/index.html`)]), PATHS)).toBeNull();
  });

  it("a run of the check tool is checking; any other command is nothing", () => {
    expect(stageOfAgentEvent(assistantEvent([bashOf(`node ${CHECK_TOOL}`)]), PATHS)).toBe(STAGE_CHECKING);
    expect(stageOfAgentEvent(assistantEvent([bashOf(`node ${CHECK_TOOL} --only tests`)]), PATHS)).toBe(STAGE_CHECKING);
    expect(stageOfAgentEvent(assistantEvent([bashOf("ls sidekick")]), PATHS)).toBeNull();
  });

  it("the test guardian's edits (a subagent event) count as editing", () => {
    const guardianEdit = assistantEvent([editOf(`${JOB_FOLDER}/tests/reminders-logic.test.ts`)], "toolu_parent");
    expect(stageOfAgentEvent(guardianEdit, PATHS)).toBe(STAGE_EDITING);
  });

  it("the last matching tool call in one message wins; tool results and other events are nothing", () => {
    expect(stageOfAgentEvent(assistantEvent([editOf("sidekick/index.html"), bashOf(`node ${CHECK_TOOL}`)]), PATHS)).toBe(STAGE_CHECKING);
    expect(stageOfAgentEvent(toolResultEvent(`node ${CHECK_TOOL}`), PATHS)).toBeNull();
    expect(stageOfAgentEvent({ type: "result", subtype: "success" }, PATHS)).toBeNull();
  });
});

describe("createAgentStreamWatcher", () => {
  function watch() {
    const stages: string[] = [];
    function recordStage(stage: string) {
      stages.push(stage);
    }
    const watcher = createAgentStreamWatcher({ jobFolder: JOB_FOLDER, checkToolPath: CHECK_TOOL, onStage: recordStage });
    return { watcher, stages };
  }

  // A made-up job shaped like the 2026-11-29 sample (no person's data): read, edit, check, the
  // guardian edits a test, check, edit, check, write outcome.json
  it("replays a whole job: editing and checking alternate, reads and the outcome change nothing", () => {
    const { watcher, stages } = watch();
    const events = [
      { type: "system", subtype: "init", session_id: "s" },
      assistantEvent([{ name: "Read", input: { file_path: `${JOB_FOLDER}/report/transcript.txt` } }]),
      toolResultEvent("make the button blue"),
      assistantEvent([bashOf(`node ${CHECK_TOOL}`)]),
      toolResultEvent("all checks pass"),
      assistantEvent([editOf(`${JOB_FOLDER}/sidekick/index.html`)]),
      toolResultEvent("edited"),
      assistantEvent([bashOf(`node ${CHECK_TOOL}`)]),
      toolResultEvent("1 test failed"),
      assistantEvent([{ name: "Task", input: { subagent_type: "test-guardian", prompt: "update the test" } }]),
      assistantEvent([editOf(`${JOB_FOLDER}/tests/reminders-logic.test.ts`)], "toolu_task"),
      assistantEvent([editOf(`${JOB_FOLDER}/tests/TEST_CHANGES.md`)], "toolu_task"),
      assistantEvent([bashOf(`node ${CHECK_TOOL}`)]),
      assistantEvent([bashOf(`node ${CHECK_TOOL}`)]),
      assistantEvent([editOf(`${JOB_FOLDER}/sidekick/index.html`)]),
      assistantEvent([bashOf(`node ${CHECK_TOOL}`)]),
      assistantEvent([editOf(`${JOB_FOLDER}/outcome.json`, "Write")]),
      { type: "result", subtype: "success", result: "done" },
    ];
    for (const event of events) {
      watcher.write(Buffer.from(lineOf(event)));
    }
    expect(stages).toEqual([STAGE_EDITING, STAGE_CHECKING, STAGE_EDITING, STAGE_CHECKING, STAGE_EDITING, STAGE_CHECKING]);
  });

  it("a line split across chunks, and a character split across bytes, are read whole", () => {
    const { watcher, stages } = watch();
    const text = lineOf(assistantEvent([editOf(`${JOB_FOLDER}/sidekick/index.html`), { name: "Write", input: { file_path: "notes/é.txt", content: "—" } }]));
    const bytes = Buffer.from(text);
    const accentAt = bytes.indexOf(Buffer.from("é"));
    watcher.write(bytes.subarray(0, accentAt + 1));
    expect(stages).toEqual([]);
    watcher.write(bytes.subarray(accentAt + 1));
    expect(stages).toEqual([STAGE_EDITING]);
  });

  it("bad JSON and a huge tool result give no stage and never throw", () => {
    const { watcher, stages } = watch();
    watcher.write(Buffer.from('{"type":"assistant","message":{"content":[{"type":"tool_use",\n'));
    const huge = "x".repeat(1024 * 1024);
    watcher.write(Buffer.from(lineOf(toolResultEvent(`${huge} node ${CHECK_TOOL}`))));
    watcher.write(Buffer.from("not json at all\n"));
    expect(stages).toEqual([]);
    watcher.write(Buffer.from(lineOf(assistantEvent([editOf("sidekick/index.html")]))));
    expect(stages).toEqual([STAGE_EDITING]);
  });

  it("repeats call onStage once", () => {
    const { watcher, stages } = watch();
    watcher.write(Buffer.from(lineOf(assistantEvent([editOf("sidekick/index.html")]))));
    watcher.write(Buffer.from(lineOf(assistantEvent([editOf("sidekick/tools.js")]))));
    expect(stages).toEqual([STAGE_EDITING]);
  });

  it("an onStage that throws does not break the watcher", () => {
    function throwingStage(): void {
      throw new Error("boom");
    }
    const watcher = createAgentStreamWatcher({ jobFolder: JOB_FOLDER, checkToolPath: CHECK_TOOL, onStage: throwingStage });
    expect(function writeLine() {
      watcher.write(Buffer.from(lineOf(assistantEvent([editOf("sidekick/index.html")]))));
    }).not.toThrow();
  });

  it("a job folder spelled through a link (/var vs /private/var) still matches", () => {
    const scratch = mkdtempSync(join(tmpdir(), "midas-stage-"));
    const realScratch = realpathSync(scratch);
    const stages: string[] = [];
    function recordStage(stage: string) {
      stages.push(stage);
    }
    const watcher = createAgentStreamWatcher({ jobFolder: scratch, checkToolPath: CHECK_TOOL, onStage: recordStage });
    watcher.write(Buffer.from(lineOf(assistantEvent([editOf(join(realScratch, "sidekick", "index.html"))]))));
    expect(stages).toEqual([STAGE_EDITING]);
  });
});

type PostCall = { reportId: string; stage: string };

// A backend whose postStage answers from a script
function fakeStageBackend(answer: (stage: string) => Promise<string>) {
  const calls: PostCall[] = [];
  async function postStage(reportId: string, stage: string) {
    calls.push({ reportId, stage });
    return answer(stage);
  }
  return { calls, postStage };
}

function stagesOf(calls: PostCall[]): string[] {
  const stages: string[] = [];
  for (const call of calls) {
    stages.push(call.stage);
  }
  return stages;
}

async function storedAnswer(): Promise<string> {
  return "stored";
}

const JOB = { id: "rep-stage-1" };

describe("createStageReporter", () => {
  it("drops repeats and sends nothing after finishing", async () => {
    const backend = fakeStageBackend(storedAnswer);
    const reporter = createStageReporter({ backend, job: JOB });
    await reporter.report(STAGE_EDITING);
    await reporter.report(STAGE_EDITING);
    await reporter.report(STAGE_CHECKING);
    await reporter.report(STAGE_FINISHING);
    await reporter.report(STAGE_EDITING);
    await reporter.settled();
    expect(stagesOf(backend.calls)).toEqual([STAGE_EDITING, STAGE_CHECKING, STAGE_FINISHING]);
    expect(backend.calls[0].reportId).toBe("rep-stage-1");
  });

  it("never posts reading or an unknown word", async () => {
    const backend = fakeStageBackend(storedAnswer);
    const reporter = createStageReporter({ backend, job: JOB });
    await reporter.report("reading");
    await reporter.report("dancing");
    expect(backend.calls).toEqual([]);
  });

  it("coalesces: one post in flight, only the newest wanted stage follows it", async () => {
    let releaseFirst: () => void = function notYet() {};
    let firstCall = true;
    function holdFirstPost(): Promise<string> {
      if (!firstCall) {
        return storedAnswer();
      }
      firstCall = false;
      return new Promise(function waitForRelease(resolve) {
        releaseFirst = function release() {
          resolve("stored");
        };
      });
    }
    const backend = fakeStageBackend(holdFirstPost);
    const reporter = createStageReporter({ backend, job: JOB });
    reporter.report(STAGE_EDITING);
    reporter.report(STAGE_CHECKING);
    reporter.report(STAGE_EDITING);
    reporter.report(STAGE_CHECKING);
    expect(stagesOf(backend.calls)).toEqual([STAGE_EDITING]);
    releaseFirst();
    await reporter.settled();
    expect(stagesOf(backend.calls)).toEqual([STAGE_EDITING, STAGE_CHECKING]);
  });

  it("a post that throws or is refused never rejects, and the next stage still goes", async () => {
    async function failingAnswer(stage: string): Promise<string> {
      if (stage === STAGE_EDITING) {
        throw new Error("network down");
      }
      return "refused";
    }
    const backend = fakeStageBackend(failingAnswer);
    const reporter = createStageReporter({ backend, job: JOB });
    await expect(reporter.report(STAGE_EDITING)).resolves.toBeUndefined();
    await expect(reporter.report(STAGE_CHECKING)).resolves.toBeUndefined();
    expect(stagesOf(backend.calls)).toEqual([STAGE_EDITING, STAGE_CHECKING]);
  });

  it("a Worker without the route (missing) turns it off for the job", async () => {
    async function missingAnswer(): Promise<string> {
      return "missing";
    }
    const backend = fakeStageBackend(missingAnswer);
    const reporter = createStageReporter({ backend, job: JOB });
    await reporter.report(STAGE_EDITING);
    await reporter.report(STAGE_CHECKING);
    await reporter.report(STAGE_FINISHING);
    expect(stagesOf(backend.calls)).toEqual([STAGE_EDITING]);
  });

  it("a cancelled reply calls onCancelled", async () => {
    async function cancelledAnswer(): Promise<string> {
      throw new RepairCancelled("rep-stage-1");
    }
    const backend = fakeStageBackend(cancelledAnswer);
    let cancelledCalls = 0;
    function markCancelled() {
      cancelledCalls += 1;
    }
    const reporter = createStageReporter({ backend, job: JOB, onCancelled: markCancelled });
    await reporter.report(STAGE_EDITING);
    await reporter.report(STAGE_CHECKING);
    expect(cancelledCalls).toBe(1);
    expect(stagesOf(backend.calls)).toEqual([STAGE_EDITING]);
  });

  it("a backend without postStage is a no-op", async () => {
    const reporter = createStageReporter({ backend: { postStatus: storedAnswer }, job: JOB });
    await expect(reporter.report(STAGE_EDITING)).resolves.toBeUndefined();
  });

  it("stop() blocks every later post", async () => {
    const backend = fakeStageBackend(storedAnswer);
    const reporter = createStageReporter({ backend, job: JOB });
    await reporter.report(STAGE_EDITING);
    reporter.stop();
    await reporter.report(STAGE_CHECKING);
    await reporter.report(STAGE_FINISHING);
    expect(stagesOf(backend.calls)).toEqual([STAGE_EDITING]);
  });
});

describe("createBackendClient.postStage", () => {
  type FetchCall = { url: string; init: { method: string; headers: Record<string, string>; body: string } };

  function fetchAnswering(status: number, body: unknown) {
    const calls: FetchCall[] = [];
    async function fakeFetch(url: string, init: FetchCall["init"]) {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }
    return { calls, fakeFetch };
  }

  it("posts the stage with the runner token and says stored", async () => {
    const { calls, fakeFetch } = fetchAnswering(200, { id: "rep-1", stage: "editing" });
    const client = createBackendClient({ baseUrl: "https://worker.test", token: "tok", fetchImplementation: fakeFetch });
    expect(await client.postStage("rep-1", "editing")).toBe("stored");
    expect(calls[0].url).toBe("https://worker.test/repairs/rep-1/stage");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers.Authorization).toBe("Runner tok");
    expect(JSON.parse(calls[0].init.body)).toEqual({ stage: "editing" });
  });

  it("404 is missing, another refusal is refused, cancelled throws RepairCancelled", async () => {
    const missing = fetchAnswering(404, { error: "not found" });
    const missingClient = createBackendClient({ baseUrl: "https://worker.test", token: "tok", fetchImplementation: missing.fakeFetch });
    expect(await missingClient.postStage("rep-1", "checking")).toBe("missing");
    const refused = fetchAnswering(409, { error: "not running" });
    const refusedClient = createBackendClient({ baseUrl: "https://worker.test", token: "tok", fetchImplementation: refused.fakeFetch });
    expect(await refusedClient.postStage("rep-1", "checking")).toBe("refused");
    const cancelled = fetchAnswering(409, { error: "cancelled", cancelled: true });
    const cancelledClient = createBackendClient({ baseUrl: "https://worker.test", token: "tok", fetchImplementation: cancelled.fakeFetch });
    await expect(cancelledClient.postStage("rep-1", "checking")).rejects.toBeInstanceOf(RepairCancelled);
  });

  it("refuses reading and unknown words before any request", async () => {
    const { calls, fakeFetch } = fetchAnswering(200, {});
    const client = createBackendClient({ baseUrl: "https://worker.test", token: "tok", fetchImplementation: fakeFetch });
    await expect(client.postStage("rep-1", "reading")).rejects.toThrow(/unknown stage/);
    expect(calls).toEqual([]);
  });
});

describe("runAgent onOutput", () => {
  it("gets every stdout chunk, and one that throws does not fail the agent", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "midas-stage-agent-"));
    const agentPath = writeStubAgent(scratch, 'process.stdout.write("one\\n"); process.stdout.write("two\\n");');
    const seen: string[] = [];
    let throwCount = 0;
    function onOutputThatThrows(chunk: Buffer) {
      seen.push(chunk.toString("utf8"));
      throwCount += 1;
      throw new Error("stage fault");
    }
    const result = await runAgent({
      command: process.execPath,
      args: [agentPath],
      jobFolder: scratch,
      logPath: join(scratch, "agent-stream.jsonl"),
      environment: process.env,
      timeoutMs: 30_000,
      onOutput: onOutputThatThrows,
    });
    expect(result.exitCode).toBe(0);
    expect(throwCount).toBeGreaterThan(0);
    expect(seen.join("")).toBe("one\ntwo\n");
  });
});

// ---- runJob end to end -----------------------------------------------------------------------

const JOB_ROW = {
  id: "rep-stage-job",
  user_id: "user-88",
  sidekick_id: "reminders",
  bundle_version: "20261011T065908559Z-1064a312",
  kind: "change",
  transcript: "call it My Reminders",
};

// Prints stream-json tool calls the way claude does (an edit, a check run, an edit, a check run),
// then makes the fix and writes the outcome
function agentThatPrintsStages(checkToolPath: string): string {
  return `
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
function say(toolUse) {
  const event = { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "t", name: toolUse.name, input: toolUse.input }] }, parent_tool_use_id: null };
  process.stdout.write(JSON.stringify(event) + "\\n");
}
const pagePath = join(process.cwd(), "sidekick", "index.html");
say({ name: "Read", input: { file_path: pagePath } });
say({ name: "Edit", input: { file_path: pagePath, old_string: "a", new_string: "b" } });
say({ name: "Bash", input: { command: "node ${checkToolPath}" } });
say({ name: "Edit", input: { file_path: "sidekick/index.html", old_string: "b", new_string: "c" } });
say({ name: "Bash", input: { command: "node ${checkToolPath}" } });
const page = readFileSync("sidekick/index.html", "utf8");
writeFileSync("sidekick/index.html", page.replace("<title>Reminders</title>", "<title>My Reminders</title>"));
say({ name: "Write", input: { file_path: join(process.cwd(), "outcome.json"), content: "{}" } });
writeFileSync("outcome.json", JSON.stringify({ result: "fixed", summary: "The title says My Reminders." }));
`;
}

function pagesThatOpen() {
  async function openPageStandIn({ actions, kinds, records }: { actions: string[]; kinds: string[]; records: unknown[] }) {
    const steps = plannedSteps({ records, actions, kinds });
    return steps.map(function stepReport(step: { name: string; action: string | null }) {
      const report = { errors: [], writes: [], written: {}, visibleElements: 5, textLength: 5, action: step.action === null ? null : { found: true } };
      return { name: step.name, action: step.action, report };
    });
  }
  return openPageStandIn;
}

let openBackend: FakeBackend | null = null;

afterEach(async () => {
  if (openBackend !== null) {
    await openBackend.close();
    openBackend = null;
  }
});

async function runStageJob(postStage: (reportId: string, stage: string) => Promise<string>) {
  const { scratch, checkout, settings } = makeScratch();
  cpSync(join(REPO_ROOT, "runner", "core-checks"), join(checkout, "runner", "core-checks"), { recursive: true, force: true });
  cpSync(join(REPO_ROOT, "runner", "lib"), join(checkout, "runner", "lib"), { recursive: true, force: true });
  const backendServer = await startFakeBackend(JOB_ROW, standardAssets());
  openBackend = backendServer;
  const client = createBackendClient({ baseUrl: backendServer.baseUrl, token: RUNNER_TOKEN });
  const pointer = { version: "previous-version" };
  async function notCancelled() {
    return false;
  }
  async function publishFiles(_reportId: string, { version, files }: { version: string; files: unknown[] }) {
    return { version, stored: files.length };
  }
  async function flipPointer(_reportId: string, { version }: { version: string }) {
    pointer.version = version;
    return { version, previousVersion: "previous-version" };
  }
  async function rollBackPointer() {
    pointer.version = "previous-version";
    return { rolledBack: true, version: "previous-version" };
  }
  const backend = { ...client, isCancelled: notCancelled, publishFiles, flipPointer, rollBackPointer, postStage };
  const job = await backend.claimJob();
  const deploy = fakeDeployThatLands();
  async function quietNotification() {}
  async function testsPass() {
    return { ok: true, output: "1 passed" };
  }
  // The runner links its tools at <dirname(jobsRoot)>/runner-tools (agent.mjs linkAgentTools)
  const checkToolPath = join(scratch, "runner-tools", "check.mjs");
  const result = await runJob(job, {
    backend,
    settings: { ...settings, publishMode: "first" },
    agentCommand: process.execPath,
    agentArgs: [writeStubAgent(scratch, agentThatPrintsStages(checkToolPath))],
    runFetch: fakeFetchWithoutStoredTests().runFetch,
    runTests: testsPass,
    runDeploy: deploy.runDeploy,
    readPointer: deploy.readPointer,
    notify: quietNotification,
    openPageImplementation: pagesThatOpen(),
  });
  const statuses: string[] = [];
  for (const entry of backendServer.statuses) {
    statuses.push(String(entry.status));
  }
  return { result, statuses };
}

describe("runJob posts the real stage", () => {
  it("editing, then checking (alternating), then finishing, and the job ends deployed_live", async () => {
    const posted: string[] = [];
    async function recordStage(_reportId: string, stage: string) {
      posted.push(stage);
      return "stored";
    }
    const { result, statuses } = await runStageJob(recordStage);
    expect(result.status).toBe("deployed_live");
    expect(statuses[statuses.length - 1]).toBe("deployed_live");
    // Posts coalesce (only the newest wanted stage waits behind one in flight), so the middle may
    // be shorter than the stream; the order and the ends are fixed
    expect(posted[0]).toBe(STAGE_EDITING);
    expect(posted).toContain(STAGE_CHECKING);
    expect(posted[posted.length - 1]).toBe(STAGE_FINISHING);
    expect(posted.indexOf(STAGE_FINISHING)).toBe(posted.length - 1);
    for (let index = 1; index < posted.length; index += 1) {
      expect(posted[index]).not.toBe(posted[index - 1]);
    }
  }, 60_000);

  it("a postStage that always throws still ends deployed_live", async () => {
    let attempts = 0;
    async function alwaysThrows(): Promise<string> {
      attempts += 1;
      throw new Error("Worker unreachable");
    }
    const { result, statuses } = await runStageJob(alwaysThrows);
    expect(result.status).toBe("deployed_live");
    expect(statuses[statuses.length - 1]).toBe("deployed_live");
    expect(attempts).toBeGreaterThan(0);
  }, 60_000);
});
