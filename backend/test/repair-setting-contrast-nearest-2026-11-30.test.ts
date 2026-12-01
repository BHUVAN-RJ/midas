import { readdirSync, readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import type { SettingEntry, SettingsCatalogue } from "../../shell/sdk/midas-settings.js";
import { NAMED_COLOUR_KEPT, contrastPairs, readableEverywhere } from "../src/repair-setting-contrast";
import { NO_LOOK, contrastRatio } from "../src/repair-setting-look";
import type { PageLook } from "../src/repair-setting-look";
import { EVERY_PART_RULE, NEAREST_RULE, buildSettingPrompt, checkedChanges, mapSetting } from "../src/repair-setting-model";
import type { SettingChange } from "../src/repair-setting-model";
import { nearestKey, nearestValue } from "../src/repair-setting-nearest";
import { ALREADY_LIKE_THAT_TEXT, placementAfterSetting } from "../src/repair-sort";

// T6, founder 2026-11-30 (docs/PRODUCT.md "T6 (a) and (b)"), from the 2026-11-28 break tests:
//   (a) when a repair changes any colour, every visible text and icon stays readable against what
//       it sits on, in light and dark mode: not only text on the page background. The break test
//       found a blue background leaving the circles and buttons barely visible, "light yellow title"
//       unreadable on white, and "dark mode please" leaving the details sheet light under white text.
//   (b) a request the settings cannot do exactly takes the nearest setting, steadily, instead of
//       failing or going to a slow code run; "already like that" is said, not sent to code.

type Mode = "light" | "dark";
const LIGHT_LOOK: PageLook = { appearance: "light", currentColours: {}, circled: [] };
const DARK_LOOK: PageLook = { appearance: "dark", currentColours: {}, circled: [] };

function catalogueOf(sidekickId: string): SettingsCatalogue {
  const manifestText = readFileSync(new URL(`../../sidekicks/${sidekickId}/manifest.json`, import.meta.url), "utf8");
  return (JSON.parse(manifestText) as { settings: SettingsCatalogue }).settings;
}

const REMINDERS = catalogueOf("reminders");

function entryOf(catalogue: SettingsCatalogue, key: string): SettingEntry {
  const entry = MidasSettings.entryFor(catalogue, key);
  if (entry === null) {
    throw new Error(`no ${key}`);
  }
  return entry;
}

// The colour a part shows in one mode once the changes are stored (unset: its mode's default, or
// the colour it follows)
function shownColour(catalogue: SettingsCatalogue, stored: Record<string, unknown>, key: string, mode: Mode): string {
  if (Object.hasOwn(stored, key)) {
    return String(stored[key]);
  }
  const entry = entryOf(catalogue, key);
  if (typeof entry.follows === "string" && MidasSettings.entryFor(catalogue, entry.follows) !== null) {
    return shownColour(catalogue, stored, entry.follows, mode);
  }
  if (mode === "dark" && typeof entry.darkDefault === "string") {
    return entry.darkDefault;
  }
  return String(entry.default);
}

function storedAfter(changes: Array<{ key: string; value: unknown }>, record: Record<string, unknown> = {}): Record<string, unknown> {
  const stored: Record<string, unknown> = { ...record };
  for (const change of changes) {
    stored[change.key] = change.value;
  }
  return stored;
}

function contrastIn(stored: Record<string, unknown>, foreKey: string, backKey: string, mode: Mode): number {
  return contrastRatio(shownColour(REMINDERS, stored, foreKey, mode), shownColour(REMINDERS, stored, backKey, mode));
}

function checkedReminders(raw: Array<{ key: string; value: unknown }>, look: PageLook, record: Record<string, unknown> | null = null): SettingChange[] {
  const checked = checkedChanges(REMINDERS, record, raw, look);
  if (!("changes" in checked)) {
    throw new Error(`not applied: ${checked.problem}`);
  }
  return checked.changes;
}

function keyOf(change: { key: string }): string {
  return change.key;
}

/* ---------- (a) every visible colour stays readable ---------- */

describe("T6 (a): a colour change keeps every part readable, light and dark", () => {
  it("a blue background: the checkbox circles and the main colour stay visible, every text readable, in both modes", () => {
    const changes = checkedReminders([{ key: "page.colour", value: "#1E88E5" }], LIGHT_LOOK);
    const stored = storedAfter(changes);
    for (const mode of ["light", "dark"] as Mode[]) {
      expect(contrastIn(stored, "circles.colour", "page.colour", mode), `circles ${mode}`).toBeGreaterThanOrEqual(3);
      expect(contrastIn(stored, "accent.colour", "page.colour", mode), `accent ${mode}`).toBeGreaterThanOrEqual(3);
      expect(contrastIn(stored, "allText.colour", "page.colour", mode), `text ${mode}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastIn(stored, "title.colour", "page.colour", mode), `title ${mode}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastIn(stored, "newButton.colour", "page.colour", mode), `new button ${mode}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(changes.map(keyOf)).toContain("circles.colour");
    expect(stored["page.colour"]).toBe("#1E88E5");
  });

  it("'light yellow title' on white is moved until it reads, keeping its hue, and still reads in dark mode", () => {
    const changes = checkedReminders([{ key: "title.colour", value: "#FFF59D" }], LIGHT_LOOK);
    const title = String(changes[0].value);
    expect(changes[0].key).toBe("title.colour");
    expect(title).not.toBe("#FFF59D");
    expect(contrastRatio(title, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(title, "#000000")).toBeGreaterThanOrEqual(4.5);
    // Still a yellow: more red and green than blue
    const red = Number.parseInt(title.slice(1, 3), 16);
    const blue = Number.parseInt(title.slice(5, 7), 16);
    expect(red).toBeGreaterThan(blue);
  });

  it("'orange title' is kept exactly as named: it reads at 2:1 or more", () => {
    expect(contrastRatio("#FF9500", "#FFFFFF")).toBeGreaterThanOrEqual(NAMED_COLOUR_KEPT);
    const changes = checkedReminders([{ key: "title.colour", value: "#FF9500" }], LIGHT_LOOK);
    expect(changes).toHaveLength(1);
    expect(changes[0].value).toBe("#FF9500");
  });

  it("'dark mode please' on a light phone: the details sheet and its rows go dark under the white text", () => {
    const changes = checkedReminders(
      [
        { key: "page.colour", value: "#000000" },
        { key: "allText.colour", value: "#FFFFFF" },
      ],
      LIGHT_LOOK,
    );
    const stored = storedAfter(changes);
    for (const mode of ["light", "dark"] as Mode[]) {
      expect(contrastIn(stored, "allText.colour", "sheetRows.colour", mode), `rows ${mode}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastIn(stored, "allText.colour", "sheet.colour", mode), `sheet ${mode}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastIn(stored, "allText.colour", "drawer.colour", mode), `lists panel ${mode}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(stored["allText.colour"]).toBe("#FFFFFF");
    expect(stored["page.colour"]).toBe("#000000");
  });

  it("a navy title asked on a dark phone reads on black in dark mode and on white in light mode", () => {
    const changes = checkedReminders([{ key: "title.colour", value: "#0D1440" }], DARK_LOOK);
    const title = String(changes[0].value);
    expect(contrastRatio(title, "#000000")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(title, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
  });

  it("white top button icons: the glass buttons under them change, the icons stay white", () => {
    const changes = checkedReminders([{ key: "topButtons.textColour", value: "#FFFFFF" }], LIGHT_LOOK);
    const stored = storedAfter(changes);
    expect(stored["topButtons.textColour"]).toBe("#FFFFFF");
    expect(changes.map(keyOf)).toContain("topButtons.colour");
    for (const mode of ["light", "dark"] as Mode[]) {
      expect(contrastIn(stored, "topButtons.textColour", "topButtons.colour", mode)).toBeGreaterThanOrEqual(3);
    }
  });

  it("a white swipe Delete button keeps its white label readable", () => {
    const changes = checkedReminders([{ key: "deleteButton.colour", value: "#FFFFFF" }], LIGHT_LOOK);
    expect(contrastRatio("#FFFFFF", String(changes[0].value))).toBeGreaterThanOrEqual(3);
  });

  it("only what the write makes worse is changed: a font, a size or a readable colour adds nothing", () => {
    expect(checkedReminders([{ key: "font.family", value: "serif" }], LIGHT_LOOK).map(keyOf)).toEqual(["font.family"]);
    expect(checkedReminders([{ key: "title.size", value: "l" }], LIGHT_LOOK).map(keyOf)).toEqual(["title.size"]);
    expect(checkedReminders([{ key: "circles.colour", value: "#34C759" }], DARK_LOOK).map(keyOf)).toEqual(["circles.colour"]);
  });

  it("every Sidekick's text is kept readable on any colour change, not only a background change", () => {
    for (const sidekickId of ["alarm", "care-reminders", "hydration", "money", "reminder-test", "reminders", "soundboard", "split-bills", "todo", "voice-notes"]) {
      const catalogue = catalogueOf(sidekickId);
      const background = catalogue.entries.find(function isBackground(entry) {
        return entry.role === "background";
      }) as SettingEntry;
      const backgroundColour = String(background.default);
      const darkBackground = String(background.darkDefault ?? background.default);
      // Text asked in the background's own colour: it would vanish on the page
      const asked = { key: "allText.colour", label: "All text colour", value: backgroundColour, previous: null };
      const result = readableEverywhere(catalogue, null, NO_LOOK, [asked]);
      const allText = String(result.changes[0].value);
      expect(result.changes[0].key).toBe("allText.colour");
      // 4.5:1 where one colour can read on both modes' backgrounds; else the best that reads on both
      expect(contrastRatio(allText, backgroundColour), `${sidekickId} light`).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(allText, darkBackground), `${sidekickId} dark`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("T6 (a): what each part sits on is in the catalogue", () => {
  function sidekicksWithSettings(): string[] {
    const root = new URL("../../sidekicks/", import.meta.url);
    const found: string[] = [];
    for (const name of readdirSync(root)) {
      if (existsSync(new URL(`${name}/manifest.json`, root)) && (JSON.parse(readFileSync(new URL(`${name}/manifest.json`, root), "utf8")) as { settings?: unknown }).settings !== undefined) {
        found.push(name);
      }
    }
    return found;
  }

  it("every on / carries / contrast names a colour setting or a fixed colour", () => {
    for (const sidekickId of sidekicksWithSettings()) {
      const catalogue = catalogueOf(sidekickId);
      for (const entry of catalogue.entries as Array<SettingEntry & { on?: unknown; carries?: unknown; contrast?: unknown }>) {
        const where = `${sidekickId} ${entry.key}`;
        for (const item of Array.isArray(entry.on) ? entry.on : []) {
          const isColourKey = MidasSettings.entryFor(catalogue, String(item))?.type === "colour";
          expect(isColourKey || /^#[0-9A-Fa-f]{6}$/.test(String(item)), where).toBe(true);
        }
        for (const item of Array.isArray(entry.carries) ? entry.carries : []) {
          expect(String(item), where).toMatch(/^#[0-9A-Fa-f]{6}$/);
        }
        if (entry.contrast !== undefined) {
          expect(["text", "graphic"], where).toContain(entry.contrast);
        }
      }
    }
  });

  it("the code lane's repair agent is told the same rule, light and dark, every part", () => {
    const agentText = readFileSync(new URL("../../runner/agents/repair.md", import.meta.url), "utf8");
    const start = agentText.indexOf("## Every colour stays readable");
    expect(start).toBeGreaterThan(-1);
    const section = agentText.slice(start, agentText.indexOf("\n## ", start + 5));
    expect(section).toContain("light mode and in dark mode");
    expect(section).toContain("checkbox circles");
    expect(section).toContain('`"on"`');
  });

  it("Reminders and its demo copy say what every coloured part sits on (the surfaces aside)", () => {
    const surfaces = ["page.colour", "drawer.colour", "sheet.colour", "sheetRows.colour"];
    for (const sidekickId of ["reminders", "reminder-test"]) {
      const catalogue = catalogueOf(sidekickId);
      for (const entry of catalogue.entries as Array<SettingEntry & { on?: unknown }>) {
        if (entry.type !== "colour" || surfaces.includes(entry.key)) {
          continue;
        }
        expect(Array.isArray(entry.on), `${sidekickId} ${entry.key}`).toBe(true);
      }
      expect(contrastPairs(catalogue).length).toBeGreaterThan(20);
    }
  });
});

/* ---------- (b) the nearest setting, steadily ---------- */

describe("T6 (b): another notation is read as the nearest setting, the same way every time", () => {
  it("keys and colours", () => {
    expect(nearestKey(REMINDERS, "title.color")).toBe("title.colour");
    expect(nearestKey(REMINDERS, "Title.Colour")).toBe("title.colour");
    const title = entryOf(REMINDERS, "title.colour");
    expect(nearestValue(title, "#abc")).toBe("#AABBCC");
    expect(nearestValue(title, "ff0000")).toBe("#FF0000");
    expect(nearestValue(title, "#FF000080")).toBe("#FF0000");
    expect(nearestValue(title, "rgb(255, 128, 0)")).toBe("#FF8000");
    expect(nearestValue(title, "Light Blue")).toBe("#ADD8E6");
    expect(nearestValue(title, "blue")).toBe("#007AFF");
  });

  it("sizes, weights and fonts", () => {
    const size = entryOf(REMINDERS, "title.size");
    expect(nearestValue(size, "xxl")).toBe("xl");
    expect(nearestValue(size, "xs")).toBe("s");
    expect(nearestValue(size, "20px")).toBe("l");
    expect(nearestValue(size, "150%")).toBe("xl");
    expect(nearestValue(size, "extra large")).toBe("xl");
    expect(nearestValue(size, "large")).toBe("l");
    const weight = entryOf(REMINDERS, "text.weight");
    expect(nearestValue(weight, 700)).toBe("bold");
    expect(nearestValue(weight, "black")).toBe("heavy");
    expect(nearestValue(weight, "normal")).toBe("regular");
    const font = entryOf(REMINDERS, "font.family");
    expect(nearestValue(font, "Comic Sans")).toBe("chalkboard");
    expect(nearestValue(font, "Times New Roman")).toBe("serif");
    expect(nearestValue(font, "courier")).toBe("typewriter");
  });

  it("the lane applies them instead of sending the request to code, and twice gives the same", async () => {
    const answer = { asked: ["title red", "title bigger"], changes: [{ key: "title.color", value: "rgb(255, 59, 48)" }, { key: "title.size", value: "xxl" }], missing: [] };
    const results: unknown[] = [];
    for (let run = 0; run < 2; run += 1) {
      const mapping = await mapSetting(
        { words: "make the title red and huge", sidekickName: "Reminders", drawing: "nothing", catalogue: REMINDERS, record: null, look: LIGHT_LOOK },
        "test-key",
        stubAnswering(answer),
      );
      expect(mapping.ok).toBe(true);
      results.push(mapping.ok ? mapping.changes : null);
    }
    expect(results[0]).toEqual(results[1]);
    const changes = results[0] as SettingChange[];
    expect(changes.map(keyOf)).toEqual(["title.colour", "title.size"]);
    expect(changes[0].value).toBe("#FF3B30");
    expect(changes[1].value).toBe("xl");
  });

  it("the prompt tells the model to take the nearest setting, and 'missing' only for what no setting comes near", () => {
    const prompt = buildSettingPrompt({ words: "rainbow title", sidekickName: "Reminders", drawing: "nothing", catalogue: REMINDERS, record: null });
    expect(prompt).toContain(NEAREST_RULE);
    expect(prompt).toContain(EVERY_PART_RULE);
    expect(NEAREST_RULE).toContain("rainbow");
    expect(NEAREST_RULE).toContain("gradient");
    expect(NEAREST_RULE).toContain("only in my groceries list");
    expect(NEAREST_RULE).toContain("my water app");
    expect(NEAREST_RULE).toContain("comic sans is chalkboard");
    expect(EVERY_PART_RULE).toContain("only when no setting of that kind comes near it");
  });

  it("'normal font please' when it is already normal: 'Already like that.', no code run", async () => {
    const mapping = await mapSetting(
      { words: "normal font please", sidekickName: "Reminders", drawing: "nothing", catalogue: REMINDERS, record: null, look: LIGHT_LOOK },
      "test-key",
      stubAnswering({ asked: ["normal font"], changes: [{ key: "font.family", value: "system" }], missing: [] }),
    );
    expect(mapping.ok).toBe(false);
    expect(!mapping.ok && mapping.alreadySet).toBe(true);
    const placement = placementAfterSetting({ applied: false, reason: "already set", latencyMs: 1, costUsd: 0, alreadySet: true });
    expect(placement.lane).toBe("not_a_request");
    expect(placement.status).toBe("received");
    expect(placement.message).toBe(ALREADY_LIKE_THAT_TEXT);
    const otherFailure = placementAfterSetting({ applied: false, reason: "no setting does it", latencyMs: 1, costUsd: 0 });
    expect(otherFailure.lane).toBe("code");
  });

  it("a part no setting comes near still goes to code", async () => {
    const mapping = await mapSetting(
      { words: "make the title red and add a search bar", sidekickName: "Reminders", drawing: "nothing", catalogue: REMINDERS, record: null, look: LIGHT_LOOK },
      "test-key",
      stubAnswering({ asked: ["title red", "search bar"], changes: [{ key: "title.colour", value: "#FF3B30" }], missing: ["search bar"] }),
    );
    expect(mapping.ok).toBe(false);
    expect(!mapping.ok && mapping.alreadySet).toBeFalsy();
  });
});

function stubAnswering(answer: unknown) {
  return async function fakeOpenRouter(_url: string, _init: RequestInit): Promise<Response> {
    void _url;
    void _init;
    const body = { choices: [{ message: { content: JSON.stringify(answer) } }], usage: { cost: 0.0001 } };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
}
