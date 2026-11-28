// How Sounds copies in its starters, for whatever starters the page carries. Founder, 2026-11-07,
// after Sounds went live: a fifth starter, and "remove that completely" about the "+" Add Sound
// flow (docs/briefs/soundboard-sidekick.md, "As built"). Founder, 2026-11-28 (docs/PRODUCT.md,
// "Tests that pin taste are removed"): "a test must check behaviour, not a count or list the person
// can change", so nothing here names a starter, a count or an order; every check is derived from
// the page's own starter block. A phone that already copied in the first few copies in only the
// rest, in page order; a deleted starter stays deleted; every starter becomes a valid sound that
// search finds by its name and tags; and the page has no way left to add a sound. Runs the page's
// own SoundsLogic and reads the page's own starter block. (This file also replaces the sixth,
// seventh and eighth starter files, which checked the same behaviour for one named starter each.)
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { BLOCK_OPEN, BLOCK_CLOSE, findStarterBlock } from "../scripts/soundboard-starter.mjs";

const html = readFileSync(new URL("../../sidekicks/soundboard/index.html", import.meta.url), "utf8");
const toolsText = readFileSync(new URL("../../sidekicks/soundboard/tools.js", import.meta.url), "utf8");
const manifestText = readFileSync(new URL("../../sidekicks/soundboard/manifest.json", import.meta.url), "utf8");

function soundsLogicSource(): string {
  const start = html.indexOf("var SoundsLogic = (function createSoundsLogic() {");
  const end = html.indexOf("\n})();\n", start) + "\n})();\n".length;
  return html.slice(start, end);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Logic: any = vm.runInNewContext(soundsLogicSource() + "\n;SoundsLogic;", {});

type Starter = { key: string; name: string; tags: string[]; audioBase64: string; imageBase64: string };

// The starters as the page reads them: the JSON inside <template id="starter-sounds">
function pageStarters(): Starter[] {
  const found = findStarterBlock(html);
  expect(found).not.toBeNull();
  const blockText = html.slice(found!.start + BLOCK_OPEN.length, found!.end - BLOCK_CLOSE.length);
  return JSON.parse(blockText);
}

function keysOf(starters: Starter[]): string[] {
  const keys: string[] = [];
  for (const starter of starters) {
    keys.push(starter.key);
  }
  return keys;
}

function settingsSeeded(seeded: string[]) {
  return Logic.settingsFrom({ $type: "soundboard.settings", seeded, overlap: true });
}

// A 12-character file id, as the store hands out
function fileRef(kind: "audio" | "image", index: number): string {
  return "file:" + kind + String(index).padStart(7, "0");
}

// A tag of another starter that this starter's name and tags do not contain, if there is one
function wordItLacks(starter: Starter, starters: Starter[]): string | null {
  const haystack = [starter.name].concat(starter.tags).join(" ").toLowerCase();
  for (const other of starters) {
    for (const tag of other.tags) {
      if (haystack.indexOf(tag.toLowerCase()) === -1) {
        return tag;
      }
    }
  }
  return null;
}

describe("Sounds: copying in the starters, whatever they are", () => {
  it("has at least two starters to check the copying with", () => {
    expect(pageStarters().length).toBeGreaterThanOrEqual(2);
  });

  it("a phone that already copied in the first few copies in exactly the rest, in page order, for any split", () => {
    const allKeys = keysOf(pageStarters());
    for (let copied = 0; copied <= allKeys.length; copied += 1) {
      const waiting = Logic.unseededStarters(pageStarters(), settingsSeeded(allKeys.slice(0, copied)));
      expect(keysOf(waiting), `after ${copied}`).toEqual(allKeys.slice(copied));
      if (copied < allKeys.length) {
        expect(Logic.starterSoundKey(waiting[0])).toBe("sound:" + allKeys[copied]);
      }
    }
  });

  it("a starter the person deleted stays deleted when a later one arrives", () => {
    const allKeys = keysOf(pageStarters());
    const lastKey = allKeys[allKeys.length - 1];
    // Every starter but the last was copied in, then any of them deleted: its key stays in seeded,
    // so the next open copies in only the new last one
    const waiting = Logic.unseededStarters(pageStarters(), settingsSeeded(allKeys.slice(0, -1)));
    expect(keysOf(waiting)).toEqual([lastKey]);
    for (const key of allKeys.slice(0, -1)) {
      expect(keysOf(waiting)).not.toContain(key);
    }
    const freshPhone = Logic.unseededStarters(pageStarters(), settingsSeeded([]));
    expect(keysOf(freshPhone)).toEqual(allKeys);
  });

  it("every starter's record is a valid sound with its name, tags, starter key, order, clip and GIF", () => {
    const starters = pageStarters();
    for (let index = 0; index < starters.length; index += 1) {
      const starter = starters[index];
      const order = index + 1;
      const value = Logic.starterSoundRecord(starter, fileRef("audio", index), fileRef("image", index), order, "2026-11-28T09:00:00.000Z");
      expect(value.name, starter.key).toBe(starter.name);
      expect(value.tags, starter.key).toEqual(starter.tags);
      expect(value.starter, starter.key).toBe(starter.key);
      expect(value.order, starter.key).toBe(order);
      expect(value.audio, starter.key).toBe(fileRef("audio", index));
      expect(value.image, starter.key).toBe(fileRef("image", index));
    }
  });

  it("search finds every starter by its name and by each tag, any case, and not by a word it lacks", () => {
    const starters = pageStarters();
    for (let index = 0; index < starters.length; index += 1) {
      const starter = starters[index];
      const record = Logic.starterSoundRecord(starter, fileRef("audio", index), fileRef("image", index), index + 1, "2026-11-28T09:00:00.000Z");
      expect(Logic.matchesQuery(record, starter.name.toUpperCase()), starter.key).toBe(true);
      expect(Logic.matchesQuery(record, starter.name.toLowerCase()), starter.key).toBe(true);
      for (const tag of starter.tags) {
        expect(Logic.matchesQuery(record, tag.toUpperCase()), `${starter.key} by ${tag}`).toBe(true);
      }
      expect(Logic.matchesQuery(record, "zqxjvk"), starter.key).toBe(false);
      const lacking = wordItLacks(starter, starters);
      if (lacking !== null) {
        expect(Logic.matchesQuery(record, lacking), `${starter.key} by ${lacking}`).toBe(false);
      }
    }
  });

  it("every starter's GIF is a real one, not a stand-in", () => {
    for (const starter of pageStarters()) {
      const imageBytes = Buffer.from(starter.imageBase64, "base64");
      expect(imageBytes.subarray(0, 6).toString("latin1"), starter.key).toMatch(/^GIF8[79]a$/);
      expect(imageBytes.length, starter.key).toBeGreaterThan(10000);
    }
  });
});

describe("Sounds: no adding from the phone (founder, 2026-11-07)", () => {
  it("the page has no + button, no Add Sound, no file pickers and no Added toast", () => {
    expect(html).not.toContain('data-action="open-add"');
    expect(html).not.toContain("Add Sound");
    expect(html).not.toMatch(/type="file"|pick-audio|pick-image|Choose Sound|Choose GIF/);
    expect(html).not.toContain("'Added '");
    expect(Logic.nameFromFileName).toBeUndefined();
  });

  it("the Edit sheet needs only a name", () => {
    expect(Logic.sheetProblems("")).toEqual(["name"]);
    expect(Logic.sheetProblems("Fahh")).toEqual([]);
  });

  it("jess has no add tool and is told sounds are not added from the phone", () => {
    const manifest = JSON.parse(manifestText);
    const toolNames: string[] = [];
    for (const tool of manifest.agent.tools) {
      toolNames.push(tool.name);
    }
    for (const name of toolNames) {
      expect(name).not.toMatch(/add|upload|create/);
    }
    expect(manifest.agent.notFor.join(" ")).toContain("no way to add one from the phone");
    expect(toolsText).not.toContain("picked on the page");
  });
});
