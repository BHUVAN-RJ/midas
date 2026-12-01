// Every Sidekick has a repair agent of its own (founder, 2026-11-30, pick 7: "each one individually
// will have a repair agent on its own"), and the four classic Sidekicks (Groceries, Recipes, Timer,
// Daily Progress) carry the repair rules the other ten got on 2026-11-29 (docs/PRODUCT.md "Recipes,
// Grocery, Daily Progress and Timer join the new repair line"). Daily Progress and Groceries also get
// intel entries for their primitive and research, and every name their agent tells it to read is one
// the intel tool knows.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { intelCatalog } from "../../runner/lib/intel.mjs";
import { TEMPLATE_BY_SIDEKICK, buildSystemPrompt } from "../../runner/lib/prompt.mjs";

const REPO_ROOT = join(__dirname, "..", "..");
const SIDEKICKS_FOLDER = join(REPO_ROOT, "sidekicks");
const CLASSIC_FOUR = ["grocery", "progress", "recipes", "timer"];
// What each classic Sidekick's delete rule says about its bin (2026-11-29 answer 2; 2026-11-30 pick 1)
const BIN_WORDS: Record<string, string> = {
  grocery: "Clear Cart stays a real delete",
  progress: "`deletedAt`",
  recipes: "Recipes' Trash",
  timer: "Deleted Sessions",
};
// Intel names an agent file points at: `progress-records`, `grocery-block-add`, "read progress-primitive"
const INTEL_NAME_PATTERN = /(?:`|read )((?:progress|grocery)-[a-z]+(?:-[a-z]+)*)(?=`|\s|$)/g;

function sidekickIds(): string[] {
  const entries = readdirSync(SIDEKICKS_FOLDER, { withFileTypes: true });
  const ids: string[] = [];
  for (const entry of entries) {
    const hasManifest = entry.isDirectory() && existsSync(join(SIDEKICKS_FOLDER, entry.name, "manifest.json"));
    if (hasManifest) {
      ids.push(entry.name);
    }
  }
  return ids.sort();
}

function templateOf(sidekickId: string): string | undefined {
  return (TEMPLATE_BY_SIDEKICK as Record<string, string>)[sidekickId];
}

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
  const manifestText = readFileSync(join(SIDEKICKS_FOLDER, sidekickId, "manifest.json"), "utf8");
  const job = { sidekickId, kind: "change", id: "r-1130", createdAt: "2026-11-30T20:00:00.000Z", transcript: "make the ring bigger" };
  return buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs", agentMode: "per-sidekick" });
}

function intelNamesIn(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(INTEL_NAME_PATTERN)) {
    names.add(match[1]);
  }
  return [...names];
}

describe("every Sidekick has a repair agent of its own (founder, 2026-11-30, pick 7)", () => {
  it("finds the Sidekick folders, Daily Progress among them", () => {
    expect(sidekickIds()).toEqual(expect.arrayContaining(["progress", "grocery", "reminders"]));
  });

  it("maps every Sidekick folder to an agent file that exists", () => {
    for (const sidekickId of sidekickIds()) {
      const templateName = templateOf(sidekickId);
      expect(templateName, sidekickId).toBe(sidekickId);
      expect(existsSync(join(REPO_ROOT, "runner", "agents", `${templateName}.md`)), sidekickId).toBe(true);
    }
  });

  it("fills every placeholder of every Sidekick's own prompt", () => {
    for (const sidekickId of sidekickIds()) {
      const prompt = promptFor(sidekickId);
      expect(prompt, sidekickId).toContain("make the ring bigger");
      expect(prompt, sidekickId).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
    }
  });

  it("gives Daily Progress its own agent, with its own records, not Timer's", () => {
    const prompt = promptFor("progress");
    expect(prompt).toContain("Daily\nProgress");
    expect(prompt).toContain("\"goal:\"");
    expect(prompt).toContain("`progress.set_setting`");
    expect(prompt).not.toContain("You repair one user's copy of the timer Sidekick");
    expect(prompt).not.toContain("Deleted Sessions");
  });
});

describe("the classic four carry the repair rules of 2026-11-29", () => {
  it("asks back on an unclear request, keeps preferences test-free and checks every asked change", () => {
    for (const sidekickId of CLASSIC_FOUR) {
      const text = agentTextOf(sidekickId);
      expect(text, sidekickId).toContain("{{UNCLEAR_RULE}}");
      expect(text, sidekickId).not.toContain("treat as unsupported and say what was\n   unclear");
      expect(text, sidekickId).toContain("**A preference repair adds no test**");
      expect(text, sidekickId).toContain("## Every asked change (founder, 2026-11-28)");
      expect(text, sidekickId).toContain("check every line of your checklist is done");
    }
  });

  it("says delete means hide, naming what it does with its bin", () => {
    for (const sidekickId of CLASSIC_FOUR) {
      const rules = hardRulesOf(agentTextOf(sidekickId));
      expect(rules, sidekickId).toContain("Delete means hide (founder, 2026-11-28 (e); 2026-11-29)");
      expect(rules, sidekickId).toContain("`hidden:` record; never remove a person's data outright");
      expect(rules, sidekickId).toContain(BIN_WORDS[sidekickId]);
    }
  });

  it("says the settings engine is core, with its own set_setting, and the page never zooms", () => {
    for (const sidekickId of CLASSIC_FOUR) {
      const rules = hardRulesOf(agentTextOf(sidekickId));
      expect(rules, sidekickId).toContain("When this copy has the settings engine");
      expect(rules, sidekickId).toContain(`\`${sidekickId}.set_setting\`), it is core: never remove or edit it`);
      expect(rules, sidekickId).toContain("The page never zooms");
    }
  });
});

describe("Daily Progress and Groceries can read their primitive through the intel tool", () => {
  const catalog = intelCatalog({ repoRoot: REPO_ROOT, intelRoot: "/nonexistent-intel" }) as Record<string, { path: string }>;

  for (const sidekickId of ["progress", "grocery"]) {
    it(`${sidekickId}: every intel name its agent names is in the catalog, and the repo's files exist`, () => {
      const names = intelNamesIn(agentTextOf(sidekickId));
      expect(names.length, sidekickId).toBeGreaterThanOrEqual(8);
      for (const name of names) {
        expect(Object.hasOwn(catalog, name), name).toBe(true);
        const entryPath = catalog[name].path;
        if (entryPath.startsWith(REPO_ROOT)) {
          expect(existsSync(entryPath), name).toBe(true);
        }
      }
    });
  }

  it("the pattern finds names and leaves test file names alone", () => {
    expect(intelNamesIn("read `progress-block-goals` and run node x read grocery-primitive\n")).toEqual(["progress-block-goals", "grocery-primitive"]);
    expect(intelNamesIn("`grocery-tools*.test.ts` and `grocery-<topic>.test.ts`")).toEqual([]);
  });
});
