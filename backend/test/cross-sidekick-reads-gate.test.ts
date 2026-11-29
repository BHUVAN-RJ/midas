// Cross-Sidekick read and write on a tap (founder, 2026-11-28, docs/PRODUCT.md "Plan additions,
// 2026-11-28: classic Sidekicks round"): a manifest's `reads` names record `$type`s another
// Sidekick declares ("todo.item"), which is what the shell matches. The deploy gate must accept
// them, keep the old bare form, and still refuse anything else.
import { describe, expect, it } from "vitest";
import { validateManifest } from "../scripts/bundle-tools.mjs";

const TIMER_MANIFEST = { id: "timer", name: "Timer", icon: { symbol: "timer", background: "#E8590C" }, reads: [] };

describe("validateManifest reads: record $types (cross-Sidekick, 2026-11-28)", () => {
  it("accepts $type names, camelCase second part included", () => {
    const timerReads = { ...TIMER_MANIFEST, reads: ["todo.item"] };
    expect(validateManifest(timerReads, "timer")).toEqual([]);
    const progressReads = { ...TIMER_MANIFEST, reads: ["todo.item", "timer.session", "timer.track", "recipes.groceryAdd"] };
    expect(validateManifest(progressReads, "timer")).toEqual([]);
  });

  it("still accepts the bare form from before types", () => {
    const bareReads = { ...TIMER_MANIFEST, reads: ["reminder"] };
    expect(validateManifest(bareReads, "timer")).toEqual([]);
  });

  it("refuses key prefixes, capitals, empty parts and non-strings", () => {
    const badEntries = ["todo.item:", "Todo.item", "todo.", ".item", "todo.item.extra", "todo item", "", 7, null];
    for (const badEntry of badEntries) {
      const badManifest = { ...TIMER_MANIFEST, reads: [badEntry] };
      const problems = validateManifest(badManifest, "timer");
      expect(problems, `reads entry ${JSON.stringify(badEntry)}`).toHaveLength(1);
    }
  });
});
