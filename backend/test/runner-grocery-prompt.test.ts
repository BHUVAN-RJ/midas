// Founder, 2026-10-25: every personal Sidekick has repair; Groceries (founder build go,
// 2026-11-28, classic Sidekicks round) included. These check that a repair job for grocery finds
// its own agent prompt, that the prompt carries Groceries' record contract (done, waiting and list
// always written, for the widget's where), its voice tools and the guardian path, and that the
// other Sidekicks' prompts are unchanged by it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSystemPrompt, templateNameForSidekick } from "../../runner/lib/prompt.mjs";

const REPO_ROOT = join(__dirname, "..", "..");

function manifestTextOf(sidekickId: string): string {
  return readFileSync(join(REPO_ROOT, "sidekicks", sidekickId, "manifest.json"), "utf8");
}

function promptFor(sidekickId: string, manifestText: string): string {
  const job = { sidekickId, kind: "feature", id: "r-88", createdAt: "2026-11-28T20:00:00.000Z", transcript: "add a pets aisle" };
  return buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs" });
}

describe("Groceries' repair agent", () => {
  it("a repair job for grocery finds the grocery prompt", () => {
    expect(templateNameForSidekick("grocery")).toBe("grocery");
  });

  it("the prompt is Groceries', with its records, the widget's where and the voice tools", () => {
    const prompt = promptFor("grocery", manifestTextOf("grocery"));
    expect(prompt).toContain("# You repair one user's copy of the grocery Sidekick");
    expect(prompt).toContain("add a pets aisle");
    expect(prompt).toContain('"$type": "grocery.item"');
    expect(prompt).toContain('"$type": "grocery.settings"');
    expect(prompt).toContain("**both always written**");
    expect(prompt).toContain("`false`, `false`, `\"main\"` exactly");
    expect(prompt).toContain("`grocery.<verb>`");
    expect(prompt).toContain("`grocery-<topic>.test.ts`");
    expect(prompt).toContain("# Sidekick widgets");
    expect(prompt).toContain("r-88");
    expect(prompt).not.toContain("money-<topic>");
    expect(prompt).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
  });

  it("names only page controls the page has", () => {
    const html = readFileSync(join(REPO_ROOT, "sidekicks", "grocery", "index.html"), "utf8");
    const promptText = readFileSync(join(REPO_ROOT, "runner", "agents", "grocery.md"), "utf8");
    expect(promptText).toContain('(`"clear-cart"`)');
    expect(html).toContain('data-action="clear-cart"');
    expect(promptText).toContain('(`"addFromBar"`)');
    expect(html).toContain("function addFromBar(");
  });

  it("hands the guardian the check command and the reversal rule, like the other prompts", () => {
    const promptText = readFileSync(join(REPO_ROOT, "runner", "agents", "grocery.md"), "utf8");
    const start = promptText.indexOf("- When an existing test blocks what the user asked for");
    expect(start).toBeGreaterThan(-1);
    const delegation = promptText.slice(start, promptText.indexOf("\n- ", start + 1));
    expect(delegation).toContain("`node {{CHECK_TOOL}}`");
    expect(delegation).toContain("A user reversing an earlier");
  });

  it("leaves Money's prompt Money's", () => {
    const moneyPrompt = promptFor("money", manifestTextOf("money"));
    expect(moneyPrompt).toContain("# You repair one user's copy of the money Sidekick");
    expect(moneyPrompt).not.toContain("grocery.item");
  });
});
