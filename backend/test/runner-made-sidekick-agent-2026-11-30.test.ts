import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createBackendClient } from "../../runner/lib/backend.mjs";
import { MADE_AGENT_FILE, buildSystemPrompt, readMadeAgent } from "../../runner/lib/prompt.mjs";
import { runJob } from "../../runner/lib/run-job.mjs";
import {
  AGENT_THAT_SAYS_UNSUPPORTED,
  REPO_ROOT,
  RUNNER_TOKEN,
  fakeDeployThatLands,
  fakeFetchWithStoredTests,
  makeScratch,
  standardAssets,
  startFakeBackend,
  writeStubAgent,
  type FakeBackend,
} from "../test/helpers/runner-fixture";

// Each Sidekick Make builds has its own repair agent (founder, 2026-11-30; docs/PRODUCT.md section
// 2, "Plan additions, 2026-11-30: Make builds the Sidekick itself"): the build's agent.md travels
// with the person's copy as tests/REPAIR_AGENT.md, and every repair of that Sidekick uses it. The
// built-in Sidekicks keep their own runner/agents/<id>.md (TEMPLATE_BY_SIDEKICK).

const MADE_ID = "plant-water-3f9a1c";
const MADE_AGENT = "# You repair Plant Water for one person\n\nMARKER-PLANT-WATER-AGENT\n\nThe person said: {{TRANSCRIPT}}\nTypes: {{TYPES}}\n";
const MADE_AGENT_WITHOUT_REQUEST = "# You repair Plant Water\n\nMARKER-NO-REQUEST-PLACE\n";

function madeManifestText(): string {
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, "sidekicks", "reminders", "manifest.json"), "utf8"));
  return JSON.stringify({ ...manifest, id: MADE_ID, name: "Plant Water" });
}

function job(sidekickId: string) {
  return { id: "rep-made-1", userId: "user-77", sidekickId, kind: "change", transcript: "water reminders at 8am please", createdAt: "2026-11-30T18:00:00.000Z" };
}

describe("buildSystemPrompt picks the made Sidekick's own agent", () => {
  it("uses the copy's agent file for a made Sidekick, filled with the request", () => {
    const prompt = buildSystemPrompt({ job: job(MADE_ID), reportFiles: ["transcript.txt"], manifestText: madeManifestText(), madeAgentText: MADE_AGENT, agentMode: "per-sidekick" });
    expect(prompt).toContain("MARKER-PLANT-WATER-AGENT");
    expect(prompt).toContain("The person said: water reminders at 8am please");
    expect(prompt).not.toContain("{{TRANSCRIPT}}");
    expect(prompt).not.toContain("{{TYPES}}");
  });

  it("wins over the shared agent's mode too", () => {
    const prompt = buildSystemPrompt({ job: job(MADE_ID), reportFiles: [], manifestText: madeManifestText(), madeAgentText: MADE_AGENT, agentMode: "shared" });
    expect(prompt).toContain("MARKER-PLANT-WATER-AGENT");
  });

  it("an agent file that does not place the request gets the request added after it", () => {
    const prompt = buildSystemPrompt({ job: job(MADE_ID), reportFiles: [], manifestText: madeManifestText(), madeAgentText: MADE_AGENT_WITHOUT_REQUEST });
    expect(prompt.startsWith("# You repair Plant Water")).toBe(true);
    expect(prompt).toContain("MARKER-NO-REQUEST-PLACE");
    expect(prompt).toContain("water reminders at 8am please");
  });

  it("a built-in Sidekick keeps its runner/agents file even when a copy carries an agent file", () => {
    const remindersManifest = readFileSync(join(REPO_ROOT, "sidekicks", "reminders", "manifest.json"), "utf8");
    const prompt = buildSystemPrompt({ job: job("reminders"), reportFiles: [], manifestText: remindersManifest, madeAgentText: MADE_AGENT, agentMode: "per-sidekick" });
    expect(prompt).not.toContain("MARKER-PLANT-WATER-AGENT");
    const template = readFileSync(join(REPO_ROOT, "runner", "agents", "reminders.md"), "utf8");
    const firstLine = template.split("\n")[0];
    expect(prompt.startsWith(firstLine)).toBe(true);
  });

  it("a made Sidekick without an agent file gets the one shared agent, as before", () => {
    const prompt = buildSystemPrompt({ job: job(MADE_ID), reportFiles: [], manifestText: madeManifestText(), madeAgentText: null });
    expect(prompt).not.toContain("MARKER-PLANT-WATER-AGENT");
    expect(prompt).toContain(MADE_ID);
  });

  it("readMadeAgent reads tests/REPAIR_AGENT.md of a job folder, null when missing or empty", () => {
    const folder = mkdtempSync(join(tmpdir(), "made-agent-"));
    expect(MADE_AGENT_FILE).toBe("REPAIR_AGENT.md");
    expect(readMadeAgent(folder)).toBeNull();
    mkdirSync(join(folder, "tests"), { recursive: true });
    writeFileSync(join(folder, "tests", MADE_AGENT_FILE), "  \n");
    expect(readMadeAgent(folder)).toBeNull();
    writeFileSync(join(folder, "tests", MADE_AGENT_FILE), MADE_AGENT);
    expect(readMadeAgent(folder)).toBe(MADE_AGENT);
  });
});

let openBackend: FakeBackend | null = null;

afterEach(async () => {
  if (openBackend !== null) {
    await openBackend.close();
    openBackend = null;
  }
});

// A repair job end to end up to the agent: the copy's stored tests carry the agent file; the system
// prompt the runner wrote is read back from the log folder.
async function repairPromptFor(sidekickId: string, manifestText: string) {
  const { scratch, settings } = makeScratch();
  const assets = { ...standardAssets(), "bundle.manifest.json": manifestText };
  const row = { id: "rep-made-2", user_id: "user-77", sidekick_id: sidekickId, bundle_version: "m1", kind: "change", transcript: "water reminders at 8am please" };
  const backendServer = await startFakeBackend(row, assets);
  openBackend = backendServer;
  const backend = createBackendClient({ baseUrl: backendServer.baseUrl, token: RUNNER_TOKEN });
  const claimed = await backend.claimJob();
  const fetch = fakeFetchWithStoredTests({ "TEST_CHANGES.md": "", "plant-water-logic.test.ts": "// logic\n", [MADE_AGENT_FILE]: MADE_AGENT });
  const deploy = fakeDeployThatLands();
  const result = await runJob(claimed, {
    backend,
    settings,
    agentCommand: process.execPath,
    agentArgs: [writeStubAgent(scratch, AGENT_THAT_SAYS_UNSUPPORTED)],
    runFetch: fetch.runFetch,
    runTests: async () => ({ ok: true, output: "1 passed" }),
    runDeploy: deploy.runDeploy,
    readPointer: deploy.readPointer,
    notify: async () => {},
  });
  return readFileSync(join(result.logFolder, "system-prompt.md"), "utf8");
}

describe("runJob: a repair of a made Sidekick uses its own agent", () => {
  it("the made Sidekick's repair prompt is its agent file", async () => {
    const prompt = await repairPromptFor(MADE_ID, madeManifestText());
    expect(prompt).toContain("MARKER-PLANT-WATER-AGENT");
    expect(prompt).toContain("water reminders at 8am please");
  });

  it("Reminders with the same file in its copy keeps its own agent", async () => {
    const remindersManifest = readFileSync(join(REPO_ROOT, "sidekicks", "reminders", "manifest.json"), "utf8");
    const prompt = await repairPromptFor("reminders", remindersManifest);
    expect(prompt).not.toContain("MARKER-PLANT-WATER-AGENT");
  });
});
