// Repair runner bug 2026-12-02 (repair bd7de442, Alarm, staging): Claude Code 2.1.335 resolves a
// "./" permission rule against the session's current folder, which a Bash "cd tests" moves. With
// Read(./**) and Edit(./**) every Edit of sidekick/index.html was then denied and the agent wrote
// no outcome.json. The job folder's file rules are now absolute ("//" + the absolute path), and
// no rule the runner hands Claude Code is relative.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_DENIED_TOOLS, agentAllowedTools, buildClaudeArgs, jobFolderRules } from "../../runner/lib/agent.mjs";
import { buildAllowedTools } from "../../runner/lib/make-build.mjs";

const RUNNER_ROOT = join(__dirname, "..", "..", "runner");
const JOB_FOLDER = "/Users/f/Library/Application Support/midas-runner/jobs/bd7de442";

// Everything after a list flag until the next "--" flag.
function flagList(args: string[], flag: string): string[] {
  const index = args.indexOf(flag);
  expect(index).toBeGreaterThan(-1);
  const values: string[] = [];
  for (let position = index + 1; position < args.length && !args[position].startsWith("--"); position += 1) {
    values.push(args[position]);
  }
  return values;
}

function isRelativeRule(rule: string): boolean {
  return rule.includes("(./") || rule.includes("(.)") || rule.includes("(**") || rule.includes("(*)");
}

const args = buildClaudeArgs({
  systemPromptPath: "/tmp/prompt.md",
  model: "opus",
  maxTurns: 5,
  jobFolder: JOB_FOLDER,
  intelToolPath: "/r/tools/intel.mjs",
  checkToolPath: "/r/tools/check.mjs",
  noEditPaths: ["/checkout/**"],
  noReadPaths: ["/logs/**"],
  extraAllowedTools: buildAllowedTools("/links/checkout"),
});
const allowed = flagList(args, "--allowedTools");
const denied = flagList(args, "--disallowedTools");

describe("the job folder's file rules are absolute (repair bd7de442, 2026-12-02)", () => {
  it("allows Read and Edit on the job folder by its absolute path, space included", () => {
    expect(allowed).toContain(`Read(/${JOB_FOLDER}/**)`);
    expect(allowed).toContain(`Edit(/${JOB_FOLDER}/**)`);
    expect(allowed).toContain("Read(//Users/f/Library/Application Support/midas-runner/jobs/bd7de442/**)");
  });

  it("denies editing the job's own .claude/ by its absolute path", () => {
    expect(denied).toContain(`Edit(/${JOB_FOLDER}/.claude/**)`);
  });

  it("hands Claude Code no relative path rule, allowed or denied", () => {
    for (const rule of [...allowed, ...denied]) {
      expect(isRelativeRule(rule), rule).toBe(false);
    }
    for (const rule of [...AGENT_DENIED_TOOLS, ...agentAllowedTools()]) {
      expect(isRelativeRule(rule), rule).toBe(false);
    }
    expect(allowed).not.toContain("Read(./**)");
    expect(allowed).not.toContain("Edit(./**)");
    expect(denied).not.toContain("Edit(./.claude/**)");
  });

  it("resolves a relative job folder to an absolute one", () => {
    const rules = jobFolderRules("jobs/r1");
    for (const rule of [...rules.allowed, ...rules.denied]) {
      expect(rule.startsWith("Read(//") || rule.startsWith("Edit(//")).toBe(true);
    }
  });

  it("every runner caller of buildClaudeArgs passes the job folder", () => {
    const callers = ["lib/run-job.mjs", "lib/make-build.mjs", "lib/make-fill.mjs", "bin/check-sandbox.mjs"];
    for (const caller of callers) {
      const source = readFileSync(join(RUNNER_ROOT, caller), "utf8");
      const callStart = source.indexOf("buildClaudeArgs({");
      expect(callStart, caller).toBeGreaterThan(-1);
      const callEnd = source.indexOf("})", callStart);
      const callText = source.slice(callStart, callEnd);
      expect(callText, caller).toMatch(/\bjobFolder,/);
    }
  });
});
