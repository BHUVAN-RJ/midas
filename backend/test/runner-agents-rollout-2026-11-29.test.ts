// Every Sidekick moves to the new repair line (founder, 2026-11-29, docs/PRODUCT.md "Every Sidekick
// moves to the new repair line, staging first"). Every per-Sidekick repair agent carries the same
// repair rules Reminders has: the unclear-request question, the preference rule, every asked change,
// delete means hide (2026-11-28 (e); answer 2 of 2026-11-29) and the settings engine is core (D1,
// 2026-11-13). Each filled prompt leaves no placeholder behind.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TEMPLATE_BY_SIDEKICK, buildSystemPrompt } from "../../runner/lib/prompt.mjs";

const REPO_ROOT = join(__dirname, "..", "..");
const EVERY_SIDEKICK = ["alarm", "care-reminders", "hydration", "money", "reminder-test", "reminders", "soundboard", "split-bills", "todo", "voice-notes"];
// Sidekicks that keep their own bin (answer 2): their rule names that bin
const BIN_WORDS: Record<string, string> = { todo: "Trash", "voice-notes": "Recently Deleted", "split-bills": "deleted expenses" };

function agentTextOf(templateName: string): string {
  return readFileSync(join(REPO_ROOT, "runner", "agents", `${templateName}.md`), "utf8");
}

// The "Hard rules" section of an agent file, up to the next heading
function hardRulesOf(text: string): string {
  const start = text.indexOf("## Hard rules");
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start, end);
}

function promptFor(sidekickId: string): string {
  const manifestText = readFileSync(join(REPO_ROOT, "sidekicks", sidekickId, "manifest.json"), "utf8");
  const job = { sidekickId, kind: "change", id: "r-1129", createdAt: "2026-11-29T20:00:00.000Z", transcript: "make it nicer" };
  return buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs", agentMode: "per-sidekick" });
}

describe("every per-Sidekick repair agent carries the 2026-11-29 rules", () => {
  it("has its own agent file for each of the ten Sidekicks", () => {
    for (const sidekickId of EVERY_SIDEKICK) {
      expect(TEMPLATE_BY_SIDEKICK[sidekickId as keyof typeof TEMPLATE_BY_SIDEKICK], sidekickId).toBe(sidekickId);
    }
  });

  it("asks back on an unclear request, keeps preferences test-free and checks every asked change", () => {
    for (const sidekickId of EVERY_SIDEKICK) {
      const text = agentTextOf(sidekickId);
      expect(text, sidekickId).toContain("{{UNCLEAR_RULE}}");
      expect(text, sidekickId).not.toContain("treat as unsupported and say what was\n   unclear");
      expect(text, sidekickId).toContain("**A preference repair adds no test**");
      expect(text, sidekickId).toContain("## Every asked change (founder, 2026-11-28)");
      expect(text, sidekickId).toContain("check every line of your checklist is done");
    }
  });

  it("says delete means hide in its hard rules, naming the bin where it keeps one", () => {
    for (const sidekickId of EVERY_SIDEKICK) {
      const rules = hardRulesOf(agentTextOf(sidekickId));
      expect(rules, sidekickId).toContain("Delete means hide (founder, 2026-11-28 (e); 2026-11-29)");
      expect(rules, sidekickId).toContain("`hidden:` record; never remove a person's data outright");
      const binWord = BIN_WORDS[sidekickId];
      if (binWord !== undefined) {
        expect(rules, sidekickId).toContain(binWord);
      }
    }
  });

  it("says the settings engine is core in its hard rules, with its own set_setting", () => {
    for (const sidekickId of EVERY_SIDEKICK) {
      const rules = hardRulesOf(agentTextOf(sidekickId));
      expect(rules, sidekickId).toContain("When this copy has the settings engine");
      expect(rules, sidekickId).toContain(`\`${sidekickId}.set_setting\`), it is core: never remove or edit it`);
      expect(rules, sidekickId).toContain("hidden through its show setting (D1)");
    }
  });

  it("fills every placeholder in each Sidekick's prompt", () => {
    for (const sidekickId of EVERY_SIDEKICK) {
      const prompt = promptFor(sidekickId);
      expect(prompt, sidekickId).toContain("make it nicer");
      expect(prompt, sidekickId).toContain("Delete means hide");
      expect(prompt, sidekickId).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
    }
  });
});
