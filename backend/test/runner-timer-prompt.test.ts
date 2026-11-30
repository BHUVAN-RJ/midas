// Founder, 2026-11-28: Timer (the study timer) is built basic and the rest is added through repair.
// These check that a repair job for timer finds its own agent prompt, that the prompt carries the
// record contract Daily Progress and the notification engine depend on, that the one shared repair
// agent finds the study-timer primitive, and that every primitive the prompt names can be read.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { intelCatalog, readIntel } from "../../runner/lib/intel.mjs";
import { buildSystemPrompt, primitiveIdFor, templateNameForSidekick } from "../../runner/lib/prompt.mjs";

const REPO_ROOT = join(__dirname, "..", "..");
const TIMER_NAMES = ["timer-repair", "timer-records", "timer-recipe", "timer-analysis", "timer-apps", "timer-loves", "timer-hates", "timer-platform"];

function timerManifestText(): string {
  return readFileSync(join(REPO_ROOT, "sidekicks", "timer", "manifest.json"), "utf8");
}

function timerPrompt(): string {
  const job = { sidekickId: "timer", kind: "feature", id: "t-12", createdAt: "2026-11-28T20:00:00.000Z", transcript: "show me a month view" };
  return buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText: timerManifestText(), checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs" });
}

describe("Timer's repair agent", () => {
  it("a repair job for timer finds the timer prompt", () => {
    expect(templateNameForSidekick("timer")).toBe("timer");
  });

  it("the prompt is Timer's, with its records, the Daily Progress contract and the notification contract", () => {
    const prompt = timerPrompt();
    expect(prompt).toContain("# You repair one user's copy of the timer Sidekick");
    expect(prompt).toContain("show me a month view");
    expect(prompt).toContain('"$type": "timer.session"');
    expect(prompt).toContain('"$type": "timer.track"');
    expect(prompt).toContain("Daily Progress reads `session:` and `track:`");
    expect(prompt).toContain("Time is never counted by ticks");
    expect(prompt).toContain("### 4.2 The `reminder:` record");
    expect(prompt).toContain("# Sidekick widgets");
    expect(prompt).toContain("`timer-<topic>.test.ts`");
    expect(prompt).toContain("`timer.<verb>`");
    const template = readFileSync(join(REPO_ROOT, "runner", "agents", "timer.md"), "utf8");
    expect(template).not.toMatch(/hydration|Water|recipe book|grocer/i);
    expect(prompt).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
  });

  it("the one shared repair agent finds the study-timer primitive", () => {
    const manifest = JSON.parse(timerManifestText());
    expect(primitiveIdFor({ manifest, sidekickId: "timer", checkoutRoot: REPO_ROOT })).toBe("study-timer");
  });

  it("tells the agent to read the primitives first, by catalog names that exist", () => {
    const prompt = timerPrompt();
    expect(prompt).toContain("node /r/intel.mjs read timer-repair");
    const catalog = intelCatalog({ repoRoot: REPO_ROOT, intelRoot: "/nowhere" });
    const named = prompt.match(/timer-(repair|records|recipe|analysis|apps|loves|hates|platform|block-[a-z]+)\b/g) ?? [];
    for (const name of named) {
      expect(Object.hasOwn(catalog, name), name).toBe(true);
    }
    expect(new Set(named).size).toBeGreaterThanOrEqual(12);
  });

  it("every Timer primitive in the repo is readable through the intel tool, and the map covers each option", () => {
    const catalog = intelCatalog({ repoRoot: REPO_ROOT, intelRoot: "/nowhere" });
    for (const name of TIMER_NAMES) {
      expect(Object.hasOwn(catalog, name), name).toBe(true);
    }
    for (const name of Object.keys(catalog)) {
      if (!name.startsWith("timer-") || catalog[name].path.startsWith("/nowhere")) {
        continue;
      }
      expect(existsSync(catalog[name].path), name).toBe(true);
    }
    const repair = readIntel({ name: "timer-repair", catalog });
    expect(repair.problem).toBeUndefined();
    for (const option of ["### Streak", "### Month view or heatmap", "### Several timers at once", "### Lock Screen and Dynamic Island card", "### Remember last track and length"]) {
      expect(repair.text, option).toContain(option);
    }
  });

  it("names in the repair map only page functions that exist in the page", () => {
    const html = readFileSync(join(REPO_ROOT, "sidekicks", "timer", "index.html"), "utf8");
    const repairText = readFileSync(join(REPO_ROOT, "docs", "primitives", "study-timer", "repair.md"), "utf8");
    const builtSection = repairText.slice(repairText.indexOf("## The base as built"), repairText.indexOf("## Options repair can add"));
    const names = builtSection.match(/`([a-zA-Z]+)`/g) ?? [];
    const SESSION_FIELDS = Object.keys(JSON.parse(timerManifestText()).types["session:"].schema.properties);
    let checked = 0;
    for (const quoted of names) {
      const name = quoted.slice(1, -1);
      if (!/^[a-z]+[A-Z]/.test(name) || SESSION_FIELDS.includes(name)) {
        continue;
      }
      checked += 1;
      expect(html, name).toMatch(new RegExp("function " + name + "\\("));
    }
    expect(checked).toBeGreaterThan(40);
  });
});
