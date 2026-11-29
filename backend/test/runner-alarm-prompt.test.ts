// Founder, 2026-11-28: the Alarm Sidekick (docs/briefs/alarm-sidekick.md) has repair like every
// personal Sidekick, and repair must be able to build the wake puzzle (D9). These check that a
// repair job for alarm finds its own agent prompt, that the prompt carries Alarm's record
// contract, the wake puzzle recipe, what iOS cannot do, the voice tools and the guardian path,
// and that the other Sidekicks' prompts are unchanged by it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSystemPrompt, templateNameForSidekick } from "../../runner/lib/prompt.mjs";

const REPO_ROOT = join(__dirname, "..", "..");

function manifestTextOf(sidekickId: string): string {
  return readFileSync(join(REPO_ROOT, "sidekicks", sidekickId, "manifest.json"), "utf8");
}

function promptFor(sidekickId: string, manifestText: string): string {
  const job = { sidekickId, kind: "feature", id: "r-88", createdAt: "2026-11-28T20:00:00.000Z", transcript: "make me solve a math problem before it stops" };
  return buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs" });
}

describe("Alarm's repair agent", () => {
  it("a repair job for alarm finds the alarm prompt", () => {
    expect(templateNameForSidekick("alarm")).toBe("alarm");
  });

  it("the prompt is Alarm's, with its records, the voice tools and the notification contract", () => {
    const prompt = promptFor("alarm", manifestTextOf("alarm"));
    expect(prompt).toContain("# You repair one user's copy of the alarm Sidekick");
    expect(prompt).toContain("make me solve a math problem before it stops");
    expect(prompt).toContain('"$type": "alarm.item"');
    expect(prompt).toContain('"$type": "alarm.settings"');
    expect(prompt).toContain("`reminderType: \"alarm\"` (always");
    expect(prompt).toContain("**One-time alarms delete themselves**");
    expect(prompt).toContain("**Skip moves `at`**");
    expect(prompt).toContain("`alarm.<verb>`");
    expect(prompt).toContain("### 4.2 The `reminder:` record");
    expect(prompt).toContain("# Sidekick widgets");
    expect(prompt).toContain("`alarm-<topic>.test.ts`");
    expect(prompt).toContain("r-88");
    expect(prompt).not.toContain("todo-<topic>");
    expect(prompt).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
  });

  it("lists the wake puzzle as supported, with follow-up alarms and Stop said plainly", () => {
    const prompt = promptFor("alarm", manifestTextOf("alarm"));
    const supported = prompt.slice(prompt.indexOf("4. **A new feature**"), prompt.indexOf("5. **Something the shell or iOS does not do.**"));
    expect(supported).toContain("**A puzzle, game or mission to stop the alarm**");
    expect(supported).toContain("**is supported**");
    expect(supported).toContain("no app can block it");
    expect(prompt).toContain("## Wake puzzle");
    expect(prompt).toContain("`reminder:<alarm id>~wake<n>`");
    expect(prompt).toContain("`role: \"followup\"`, `of: \"<alarm id>\"`");
    expect(prompt).toContain("AlarmLogic.alarmOps");
  });

  it("names what iOS cannot do as unsupported", () => {
    const prompt = promptFor("alarm", manifestTextOf("alarm"));
    const unsupported = prompt.slice(prompt.indexOf("5. **Something the shell or iOS does not do.**"), prompt.indexOf("6. **Not understandable**"));
    for (const limit of ["fades in", "louder than the phone", "vibrate only", "ringing screen", "longer\n   than 30 seconds"]) {
      expect(unsupported).toContain(limit);
    }
  });

  it("hands the guardian the check command and the reversal rule, like the other prompts", () => {
    const promptText = readFileSync(join(REPO_ROOT, "runner", "agents", "alarm.md"), "utf8");
    const start = promptText.indexOf("- When an existing test blocks what the user asked for");
    expect(start).toBeGreaterThan(-1);
    const delegation = promptText.slice(start, promptText.indexOf("\n- ", start + 1));
    expect(delegation).toContain("`node {{CHECK_TOOL}}`");
    expect(delegation).toContain("A user reversing an earlier");
  });

  it("leaves To-Do's prompt To-Do's", () => {
    const todoPrompt = promptFor("todo", manifestTextOf("todo"));
    expect(todoPrompt).toContain("# You repair one user's copy of the todo Sidekick");
    expect(todoPrompt).not.toContain("## Wake puzzle");
    expect(todoPrompt).not.toContain("`alarm-<topic>.test.ts`");
  });
});
