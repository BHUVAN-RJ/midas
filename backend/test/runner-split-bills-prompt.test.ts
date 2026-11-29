// Founder, 2026-10-25: every personal Sidekick has repair; Split (founder build go, 2026-11-29:
// "build the split bills now") included. These check that a repair job for split-bills finds its
// own agent prompt, that the prompt carries Split's record contract (shared keys, cents, the
// person paid confirms, by is me), its voice tools and the guardian path, that its intel names
// resolve to files, and that the other Sidekicks' prompts are unchanged by it.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { intelCatalog } from "../../runner/lib/intel.mjs";
import { buildSystemPrompt, templateNameForSidekick } from "../../runner/lib/prompt.mjs";

const REPO_ROOT = join(__dirname, "..", "..");

function manifestTextOf(sidekickId: string): string {
  return readFileSync(join(REPO_ROOT, "sidekicks", sidekickId, "manifest.json"), "utf8");
}

function promptFor(sidekickId: string, manifestText: string): string {
  const job = { sidekickId, kind: "feature", id: "r-91", createdAt: "2026-11-29T20:00:00.000Z", transcript: "let me split by percent" };
  return buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs" });
}

describe("Split's repair agent", () => {
  it("a repair job for split-bills finds the split-bills prompt", () => {
    expect(templateNameForSidekick("split-bills")).toBe("split-bills");
  });

  it("the prompt is Split's, with its shared records, the confirm rule and the voice tools", () => {
    const prompt = promptFor("split-bills", manifestTextOf("split-bills"));
    expect(prompt).toContain("# You repair one user's copy of the split-bills Sidekick");
    expect(prompt).toContain("let me split by percent");
    expect(prompt).toContain('"$type": "split-bills.expense"');
    expect(prompt).toContain('"$type": "split-bills.confirm"');
    expect(prompt).toContain("**whole cents**");
    expect(prompt).toContain("**A payment counts only once");
    expect(prompt).toContain("**Every shared write's `by` is the user's own person id in that tab**");
    expect(prompt).toContain("never \"group\"; no link is ever shown on screen");
    expect(prompt).toContain("`split-bills.<verb>`");
    expect(prompt).toContain("`split-bills-<topic>.test.ts`");
    expect(prompt).toContain("this page writes widget:balance");
    expect(prompt).toContain("# Sidekick widgets");
    expect(prompt).toContain("r-91");
    expect(prompt).not.toMatch(/grocer|aisle/i);
    expect(prompt).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
  });

  it("names only page controls and request kinds the page has", () => {
    const html = readFileSync(join(REPO_ROOT, "sidekicks", "split-bills", "index.html"), "utf8");
    const promptText = readFileSync(join(REPO_ROOT, "runner", "agents", "split-bills.md"), "utf8");
    expect(promptText).toContain('(`"got-it"`)');
    expect(html).toContain("action === 'got-it'");
    expect(promptText).toContain('(`"addFromBar"`)');
    expect(html).toContain("function addFromBar(");
    for (const kind of ["space.invite", "space.leave", "space.report", "space.remove", "open.link", "home-screen.widget"]) {
      expect(promptText).toContain(kind);
      expect(html).toContain(kind === "home-screen.widget" ? "HOME_SCREEN_REQUEST_KIND = 'home-screen.widget'" : "kind: '" + kind + "'");
    }
  });

  it("hands the guardian the check command and the reversal rule, like the other prompts", () => {
    const promptText = readFileSync(join(REPO_ROOT, "runner", "agents", "split-bills.md"), "utf8");
    const start = promptText.indexOf("- When an existing test blocks what the user asked for");
    expect(start).toBeGreaterThan(-1);
    const delegation = promptText.slice(start, promptText.indexOf("\n- ", start + 1));
    expect(delegation).toContain("`node {{CHECK_TOOL}}`");
    expect(delegation).toContain("A user reversing an earlier");
  });

  it("its intel names point at files in this repo", () => {
    const catalog = intelCatalog({ repoRoot: REPO_ROOT, intelRoot: "/no/intel" });
    for (const name of ["split-picks", "split-records", "split-recipe", "split-blocks-expense", "split-blocks-balance", "split-blocks-settle", "split-blocks-history", "sharing"]) {
      expect(existsSync(catalog[name].path), name).toBe(true);
    }
    const promptText = readFileSync(join(REPO_ROOT, "runner", "agents", "split-bills.md"), "utf8");
    expect(promptText).toContain("`intel read split-records`");
    expect(promptText).toContain("`intel read sharing`");
  });

  it("leaves Money's prompt Money's", () => {
    const moneyPrompt = promptFor("money", manifestTextOf("money"));
    expect(moneyPrompt).toContain("# You repair one user's copy of the money Sidekick");
    expect(moneyPrompt).not.toContain("split-bills.expense");
  });
});
