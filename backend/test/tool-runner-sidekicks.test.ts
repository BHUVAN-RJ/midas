// Every Sidekick's tools.js loads in the production runner (QuickJS in the Worker) and its
// context() gives what the node:vm runner gives (Sidekicks in Claude, founder 2026-12-03).
process.env.TZ = "UTC";

import { readdirSync, existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { newTestQuickJsRunner, VmRunner } from "./helpers/vm-tool-runner";
import { SIDEKICKS_DIR } from "./helpers/tool-runner-golden";
import type { ToolRecord } from "../src/tool-runner";

const NOW = "2026-12-03T17:00:00.000Z";

function sidekicksWithTools(): string[] {
  const found: string[] = [];
  for (const name of readdirSync(SIDEKICKS_DIR).sort()) {
    if (existsSync(`${SIDEKICKS_DIR}${name}/tools.js`)) {
      found.push(name);
    }
  }
  return found;
}

function sidekicksWithManifest(): string[] {
  const found: string[] = [];
  for (const name of readdirSync(SIDEKICKS_DIR).sort()) {
    if (existsSync(`${SIDEKICKS_DIR}${name}/manifest.json`)) {
      found.push(name);
    }
  }
  return found;
}

// The 14 Sidekicks with tools on 2026-12-03, plus planner (Daily Planner, founder 2026-12-03)
const KNOWN_SIDEKICKS_WITH_TOOLS = [
  "alarm", "care-reminders", "grocery", "hydration", "money", "planner", "progress", "recipes",
  "reminder-test", "reminders", "soundboard", "split-bills", "timer", "todo", "voice-notes",
];

const sidekicks = sidekicksWithTools();
const quickJs = newTestQuickJsRunner();
const vmRunner = new VmRunner();

// A settings record every Sidekick has, so context() reads at least one record
function someRecords(sidekick: string): ToolRecord[] {
  return [{ key: "settings:self", value: { $type: `${sidekick}.settings` } }];
}

describe("every Sidekick runs in the server runner", () => {
  // Every built Sidekick (a folder with manifest.json) has tools.js (founder, 2026-10-21), so the
  // runner's set must be exactly the built Sidekicks: a missing tools.js fails here.
  it("finds a tools.js for every built Sidekick", () => {
    expect(sidekicks).toEqual(sidekicksWithManifest());
  });

  // The folder read must find the Sidekicks known to exist, so the cases below cannot pass empty.
  it("the folder read finds the known Sidekicks by name", () => {
    expect(sidekicks).toEqual(expect.arrayContaining(KNOWN_SIDEKICKS_WITH_TOOLS));
  });

  for (const sidekick of sidekicks) {
    it(`${sidekick}: context() loads and matches node:vm`, async () => {
      const toolsText = readFileSync(`${SIDEKICKS_DIR}${sidekick}/tools.js`, "utf8");
      for (const records of [[], someRecords(sidekick)]) {
        const fromQuickJs = await quickJs.context(toolsText, records, NOW, "America/New_York", "en-US", { randomSeed: 1 });
        const fromVm = await vmRunner.context(toolsText, records, NOW, "America/New_York", "en-US", { randomSeed: 1 });
        expect(fromQuickJs).toEqual(fromVm);
        expect(fromQuickJs).not.toBeNull();
        expect(typeof fromQuickJs).toBe("object");
      }
    });
  }
});
