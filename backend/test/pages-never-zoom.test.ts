// Sidekick pages never zoom on a double tap or a burst of taps (founder, 2026-11-08, CONCERNS 26).
// The shell injects no scripts (guideline 4.7.2), so the page turns zoom off itself: the viewport
// <meta> has maximum-scale=1 and user-scalable=no (WKWebView honours them, which also ends
// double-tap zoom), and html has touch-action: manipulation. Every repair agent and Make's builder
// are told to keep it, so repaired and new pages keep it too.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSystemPrompt, TEMPLATE_BY_SIDEKICK } from "../../runner/lib/prompt.mjs";

const REPO_ROOT = join(__dirname, "..", "..");
const VIEWPORT_TAG = /<meta\s+name="viewport"\s+content="([^"]*)"/;
const NO_DOUBLE_TAP_RULE = /html\s*\{\s*touch-action:\s*manipulation;\s*\}/;
const AGENT_RULE = "The page never zooms (founder, 2026-11-08)";

// Every Sidekick page kept in the repo's sidekicks folder
function sidekickPages(): Array<{ sidekickId: string; html: string }> {
  const sidekicksFolder = join(REPO_ROOT, "sidekicks");
  const pages: Array<{ sidekickId: string; html: string }> = [];
  for (const sidekickId of readdirSync(sidekicksFolder)) {
    const pagePath = join(sidekicksFolder, sidekickId, "index.html");
    if (existsSync(pagePath)) {
      pages.push({ sidekickId, html: readFileSync(pagePath, "utf8") });
    }
  }
  return pages;
}

// The viewport settings of a page as { name: value }
function viewportSettings(html: string): Record<string, string> {
  const match = VIEWPORT_TAG.exec(html);
  const settings: Record<string, string> = {};
  if (!match) {
    return settings;
  }
  for (const part of match[1].split(",")) {
    const [name, value] = part.split("=");
    settings[name.trim()] = (value ?? "").trim();
  }
  return settings;
}

describe("Sidekick pages never zoom (CONCERNS 26)", () => {
  it("finds the Sidekick pages", () => {
    const pageIds = sidekickPages().map((page) => page.sidekickId);
    expect(pageIds).toContain("reminders");
    expect(pageIds.length).toBeGreaterThanOrEqual(10);
  });

  it("every page's viewport turns zoom off and keeps the layout settings", () => {
    for (const page of sidekickPages()) {
      const settings = viewportSettings(page.html);
      expect(settings["width"], page.sidekickId).toBe("device-width");
      expect(settings["initial-scale"], page.sidekickId).toBe("1");
      expect(settings["maximum-scale"], page.sidekickId).toBe("1");
      expect(settings["user-scalable"], page.sidekickId).toBe("no");
      expect(settings["viewport-fit"], page.sidekickId).toBe("cover");
    }
  });

  it("every page ends double-tap zoom with touch-action: manipulation on html", () => {
    for (const page of sidekickPages()) {
      expect(page.html, page.sidekickId).toMatch(NO_DOUBLE_TAP_RULE);
    }
  });

  it("every repair agent, in both modes, is told to keep the page from zooming", () => {
    for (const sidekickId of Object.keys(TEMPLATE_BY_SIDEKICK)) {
      const manifestText = readFileSync(join(REPO_ROOT, "sidekicks", sidekickId, "manifest.json"), "utf8");
      const job = { sidekickId, kind: "change", id: "r-1", createdAt: "2026-11-30T20:00:00.000Z", transcript: "make it green" };
      for (const agentMode of ["per-sidekick", "shared"]) {
        const prompt = buildSystemPrompt({ job, reportFiles: ["transcript.txt"], manifestText, checkoutRoot: REPO_ROOT, intelToolPath: "/r/i.mjs", checkToolPath: "/r/c.mjs", agentMode });
        expect(prompt, `${sidekickId} ${agentMode}`).toContain(AGENT_RULE);
        expect(prompt, `${sidekickId} ${agentMode}`).toContain("maximum-scale=1, user-scalable=no");
      }
    }
  });

  it("Make's builder instructions name the rule", () => {
    const builder = readFileSync(join(REPO_ROOT, "docs", "MAKE-BUILDER.md"), "utf8");
    expect(builder).toContain("The page never zooms");
    expect(builder).toContain("touch-action: manipulation");
  });
});
