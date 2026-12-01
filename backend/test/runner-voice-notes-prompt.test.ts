// Founder, 2026-10-25: every personal Sidekick has repair; Voice Notes (founder build go,
// 2026-11-28, docs/PRODUCT.md "Voice Notes: build approved") included. These check that a repair
// job for voice-notes finds its own agent prompt, that the prompt carries Voice Notes' record
// contract (the fields the Midas app writes, the first-6-words title, the recording request), its
// voice tools, the fix2 rules (unclear requests, preference repairs, every asked change) and the
// guardian path, that it names only page controls and request kinds the page has, that its intel
// names resolve to files, and that the other Sidekicks' prompts are unchanged by it.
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
  const job = { sidekickId, kind: "feature", id: "r-77", createdAt: "2026-11-29T20:00:00.000Z", transcript: "let me favourite a note" };
  return buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs", agentMode: "per-sidekick" });
}

const promptText = readFileSync(join(REPO_ROOT, "runner", "agents", "voice-notes.md"), "utf8");
const html = readFileSync(join(REPO_ROOT, "sidekicks", "voice-notes", "index.html"), "utf8");

describe("Voice Notes' repair agent", () => {
  it("a repair job for voice-notes finds the voice-notes prompt", () => {
    expect(templateNameForSidekick("voice-notes")).toBe("voice-notes");
  });

  it("the prompt is Voice Notes', with its records, the recording request and the voice tools", () => {
    const prompt = promptFor("voice-notes", manifestTextOf("voice-notes"));
    expect(prompt).toContain("# You repair one user's copy of the voice-notes Sidekick");
    expect(prompt).toContain("let me favourite a note");
    expect(prompt).toContain('"$type": "voice.note"');
    expect(prompt).toContain('"$type": "voice.settings"');
    expect(prompt).toContain("**The title is the first 6 words said**");
    expect(prompt).toContain("**Written by the Midas app, keep them as they are**");
    expect(prompt).toContain('kind: "audio.record"');
    expect(prompt).toContain("`voice-notes.<verb>`");
    expect(prompt).toContain("`voice-notes-<topic>.test.ts`");
    expect(prompt).toContain("# Sidekick widgets");
    expect(prompt).toContain("r-77");
    expect(prompt).not.toMatch(/AlarmKit|alarm\.item|split-bills/);
    expect(prompt).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
  });

  it("carries the fix2 rules: unclear requests, preference repairs add no test, every asked change", () => {
    const prompt = promptFor("voice-notes", manifestTextOf("voice-notes"));
    expect(promptText).toContain("{{UNCLEAR_RULE}}");
    expect(prompt).not.toContain("{{UNCLEAR_RULE}}");
    expect(prompt).toContain("**A preference repair adds no test**");
    expect(prompt).toContain("## Every asked change (founder, 2026-11-28)");
    expect(prompt).toContain("`summary` names every line of\nthe checklist");
  });

  it("names only page controls, functions and request kinds the page has", () => {
    for (const action of ["open-note", "search", "rename-note", "delete-note", "recover-note", "set-option"]) {
      expect(html).toContain('data-action="' + action + '"');
    }
    for (const functionName of ["renameNote", "sendRequest", "pollRecorder"]) {
      expect(promptText).toContain(functionName);
      expect(html).toContain("function " + functionName + "(");
    }
    expect(html).toContain("RECORD_REQUEST_KIND = 'audio.record'");
    expect(html).toContain("HOME_SCREEN_REQUEST_KIND = 'home-screen.widget'");
    expect(html).toContain("op: 'recorder'");
    expect(html).toContain("Update Midas to Record");
  });

  it("hands the guardian the check command and the reversal rule, like the other prompts", () => {
    const start = promptText.indexOf("- When an existing test blocks what the user asked for");
    expect(start).toBeGreaterThan(-1);
    const delegation = promptText.slice(start, promptText.indexOf("\n- ", start + 1));
    expect(delegation).toContain("`node {{CHECK_TOOL}}`");
    expect(delegation).toContain("A user reversing an earlier");
  });

  it("its intel names point at files in this repo, and the prompt names them", () => {
    const catalog = intelCatalog({ repoRoot: REPO_ROOT, intelRoot: "/no/intel" });
    for (const name of ["voice-notes-picks", "voice-notes-records", "voice-notes-recipe", "voice-notes-shell"]) {
      expect(existsSync(catalog[name].path), name).toBe(true);
    }
    expect(catalog["voice-notes-analysis"].path).toBe(join("/no/intel", "docs", "research", "voice-notes", "ANALYSIS.md"));
    expect(promptText).toContain("`voice-notes-picks`");
    expect(promptText).toContain("`voice-notes-records`");
  });

  it("leaves Alarm's prompt Alarm's", () => {
    const alarmPrompt = promptFor("alarm", manifestTextOf("alarm"));
    expect(alarmPrompt).toContain("# You repair one user's copy of the alarm Sidekick");
    expect(alarmPrompt).not.toContain("voice.note");
  });
});
