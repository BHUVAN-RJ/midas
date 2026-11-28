// Founder, 2026-11-28: Recipes is built basic, "we can repair and finalize it later, but give all
// the primitives as needed for repair to be executed properly". These check that a repair job for
// recipes finds its own agent prompt, that the prompt carries Recipes' record contract and points
// at the primitives, and that every primitive the prompt names can be read through the intel tool.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { intelCatalog, readIntel } from "../../runner/lib/intel.mjs";
import { buildSystemPrompt, templateNameForSidekick } from "../../runner/lib/prompt.mjs";

const REPO_ROOT = join(__dirname, "..", "..");

function recipesManifestText(): string {
  return readFileSync(join(REPO_ROOT, "sidekicks", "recipes", "manifest.json"), "utf8");
}

function recipesPrompt(): string {
  const job = { sidekickId: "recipes", kind: "feature", id: "r-77", createdAt: "2026-11-28T20:00:00.000Z", transcript: "show me metric amounts" };
  return buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText: recipesManifestText(), checkoutRoot: REPO_ROOT, intelToolPath: "/r/intel.mjs", checkToolPath: "/r/check.mjs" });
}

describe("Recipes' repair agent", () => {
  it("a repair job for recipes finds the recipes prompt", () => {
    expect(templateNameForSidekick("recipes")).toBe("recipes");
  });

  it("the prompt is Recipes', with its records, the grocery contract and the notification contract", () => {
    const prompt = recipesPrompt();
    expect(prompt).toContain("# You repair one user's copy of the recipes Sidekick");
    expect(prompt).toContain("show me metric amounts");
    expect(prompt).toContain('"$type": "recipes.recipe"');
    expect(prompt).toContain('"$type": "recipes.groceryAdd"');
    expect(prompt).toContain("never change its shape");
    expect(prompt).toContain("Ingredient and step ids stay when edited");
    expect(prompt).toContain("### 4.2 The `reminder:` record");
    expect(prompt).toContain("# Sidekick widgets");
    expect(prompt).toContain("`recipes-<topic>.test.ts`");
    expect(prompt).toContain("`recipes.<verb>`");
    const template = readFileSync(join(REPO_ROOT, "runner", "agents", "recipes.md"), "utf8");
    expect(template).not.toMatch(/hydration|Water/);
    expect(prompt).not.toMatch(/\{\{[A-Z_0-9]+\}\}/);
  });

  it("tells the agent to read the primitives first, by catalog names that exist", () => {
    const prompt = recipesPrompt();
    expect(prompt).toContain("node /r/intel.mjs read recipes-repair");
    const catalog = intelCatalog({ repoRoot: REPO_ROOT, intelRoot: "/nowhere" });
    const named = prompt.match(/recipes-[a-z-]+/g) ?? [];
    const catalogNames: string[] = [];
    for (const name of named) {
      if (name !== "recipes-repair" && !name.startsWith("recipes-block-") && !["recipes-records", "recipes-analysis", "recipes-users", "recipes-apps", "recipes-tech"].includes(name)) {
        continue;
      }
      catalogNames.push(name);
      expect(Object.hasOwn(catalog, name), name).toBe(true);
    }
    expect(catalogNames.length).toBeGreaterThanOrEqual(12);
  });

  it("every Recipes primitive in the repo is readable through the intel tool, and the map covers each option", () => {
    const catalog = intelCatalog({ repoRoot: REPO_ROOT, intelRoot: "/nowhere" });
    for (const name of Object.keys(catalog)) {
      if (!name.startsWith("recipes-") || catalog[name].path.startsWith("/nowhere")) {
        continue;
      }
      expect(existsSync(catalog[name].path), name).toBe(true);
    }
    const repair = readIntel({ name: "recipes-repair", catalog });
    expect(repair.problem).toBeUndefined();
    for (const option of ["### Photos", "### Tags", "### Cook Soon", "### Units", "### Cook view", "### Paste a link"]) {
      expect(repair.text, option).toContain(option);
    }
  });

  it("names in the repair map only page functions that exist in the page", () => {
    const html = readFileSync(join(REPO_ROOT, "sidekicks", "recipes", "index.html"), "utf8");
    const repairText = readFileSync(join(REPO_ROOT, "docs", "primitives", "recipes", "repair.md"), "utf8");
    const builtSection = repairText.slice(repairText.indexOf("## The base as built"), repairText.indexOf("## Options repair can add"));
    const names = builtSection.match(/`([a-zA-Z]+)`/g) ?? [];
    let checked = 0;
    const RECIPE_FIELDS = Object.keys(JSON.parse(recipesManifestText()).types["recipe:"].schema.properties);
    for (const quoted of names) {
      const name = quoted.slice(1, -1);
      if (!/^[a-z]+[A-Z]/.test(name) || RECIPE_FIELDS.includes(name)) {
        continue;
      }
      checked += 1;
      expect(html, name).toMatch(new RegExp("function " + name + "\\("));
    }
    expect(checked).toBeGreaterThan(30);
  });
});
