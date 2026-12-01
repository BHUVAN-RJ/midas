// The Voice Notes Sidekick (founder, 2026-11-28: "I need a voice notes app"; build approved the same
// day, docs/PRODUCT.md "Voice Notes: build approved"). Checked here:
// - the bundle passes the deploy gate (manifest, agent block, tools.js, the copied VoiceLogic block);
// - VoiceLogic, taken out of index.html: the title is the first 6 words said (founder), a renamed
//   note keeps its name, search is case and accent blind and finds the line, settings refuse values
//   the page does not offer, Recently Deleted keeps 30 days, the widget record;
// - every tool on real-shaped records, and every record it writes against manifest.json, as the
//   shell's write gate checks it;
// - the page: every tool's page action exists, the founder's picks are the defaults (orange, skip
//   10 s, every speed in a dropdown), the page asks the Midas app to record (audio.record) and reads
//   it live ({ op: "recorder" }), deletes use Undo and never a confirm, no link on screen.
process.env.TZ = "America/Los_Angeles";

import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import { checkBundleFiles } from "../scripts/bundle-tools.mjs";
import { copiedBlocks, loadToolsScript } from "../scripts/sidekick-tools.mjs";

const folder = new URL("../../sidekicks/voice-notes/", import.meta.url);
const html = readFileSync(new URL("index.html", folder), "utf8");
const manifestText = readFileSync(new URL("manifest.json", folder), "utf8");
const toolsText = readFileSync(new URL("tools.js", folder), "utf8");
const manifest = JSON.parse(manifestText);

const loaded = loadToolsScript(toolsText);
if (!("tools" in loaded)) {
  throw new Error(loaded.problem);
}
const tools = loaded.tools;

function logicSource(pageHtml: string) {
  const start = pageHtml.indexOf("var VoiceLogic = (function createVoiceLogic() {");
  const end = pageHtml.indexOf("\n})();\n", start) + "\n})();\n".length;
  if (start === -1 || end <= start) {
    throw new Error("VoiceLogic is not in index.html");
  }
  return pageHtml.slice(start, end);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Logic: any = vm.runInNewContext(logicSource(html) + "\n;VoiceLogic;", { Intl, Date });

const LA = "America/Los_Angeles";
// Saturday Nov 28, 2026, 10:00 in Los Angeles
const NOW = "2026-11-28T18:00:00.000Z";
const DAY_MS = 86400000;

type Value = Record<string, unknown>;
type Records = Array<{ key: string; value: Value }>;
type Op = { op: string; key: string; value?: Value };
type Outcome = { ops?: Op[]; refused?: string; result: { text: string; [field: string]: unknown } };

function note(fields: Value = {}): Value {
  return {
    $type: "voice.note", recordedAt: "2026-11-28T16:12:00.000Z", createdAt: "2026-11-28T16:12:00.000Z", timeZone: LA,
    transcriptStatus: "done", durationMs: 41000, file: "file:a1", mime: "audio/mp4", bytes: 170000, peaks: "3456789876543",
    transcript: "Um remember to call the plumber about the leak under the kitchen sink.",
    segments: [
      { t: 0, text: "Um remember to call the plumber about the leak" },
      { t: 6200, text: "under the kitchen sink." },
    ],
    ...fields,
  };
}

function baseRecords(settings: Value | null = null): Records {
  const records: Records = [
    { key: "voice:newest", value: note() },
    { key: "voice:song", value: note({ recordedAt: "2026-11-28T15:30:00.000Z", title: "Song idea, train at night", named: true, transcript: "Verse in D minor, slow. Café chorus lifts to F.", segments: [{ t: 0, text: "Verse in D minor, slow." }, { t: 4000, text: "Café chorus lifts to F." }] }) },
    { key: "voice:yesterday", value: note({ recordedAt: "2026-11-27T02:44:00.000Z", transcript: "Gift ideas for mum, the blue scarf.", segments: [{ t: 0, text: "Gift ideas for mum, the blue scarf." }] }) },
    { key: "voice:gone", value: note({ recordedAt: "2026-11-20T20:00:00.000Z", transcript: "Parking level three row F.", deletedAt: "2026-11-25T18:00:00.000Z" }) },
  ];
  if (settings) {
    records.push({ key: "settings:self", value: { $type: "voice.settings", ...settings } });
  }
  return records;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value as object)) {
      deepFreeze(child);
    }
  }
  return value;
}

function call(verb: string, input: Value, records: Records = baseRecords(), now: string = NOW): Outcome {
  const outcome = tools.handlers[verb](input, deepFreeze(records), now);
  return JSON.parse(JSON.stringify(outcome));
}

function schemaProblem(key: string, value: Value) {
  const stamped = MidasRecordSchema.stampType(manifest.types, key, value);
  return MidasRecordSchema.checkRecord(manifest.types, key, stamped);
}

function expectWritesFit(outcome: Outcome) {
  expect(outcome.refused).toBeUndefined();
  for (const op of outcome.ops || []) {
    if (op.op === "set") {
      expect(schemaProblem(op.key, op.value as Value), op.key).toBeNull();
    }
  }
}

function written(outcome: Outcome, key: string): Value | undefined {
  for (const op of outcome.ops || []) {
    if (op.key === key && op.op === "set") {
      return op.value;
    }
  }
  return undefined;
}

describe("voice notes: the bundle", () => {
  it("passes the deploy gate", () => {
    const result = checkBundleFiles(html, manifestText, "voice-notes", toolsText);
    expect(result.problems).toEqual([]);
  });

  it("tools.js carries VoiceLogic from the page, character for character", () => {
    const blocks = copiedBlocks(toolsText);
    // Two copied blocks: the settings engine and VoiceLogic (every Sidekick carries the engine, founder 2026-11-29)
    expect(blocks.length).toBe(2);
    const logicBlock = blocks.find(function isVoiceLogicBlock(block: { text: string }) {
      return block.text.includes("var VoiceLogic = (function createVoiceLogic() {");
    });
    expect(logicBlock).toBeDefined();
    expect(html).toContain(logicBlock!.text);
    for (const block of blocks) {
      expect(html).toContain(block.text);
    }
  });

  it("has a tool for every page action it names, and a context", () => {
    const verbs: string[] = [];
    for (const tool of manifest.agent.tools) {
      verbs.push(tool.name.split(".")[1]);
      for (const action of tool._meta["midas/page-actions"]) {
        expect(html, action).toContain('data-action="' + action + '"');
      }
    }
    expect(verbs.sort()).toEqual(Object.keys(tools.handlers).sort());
    expect(typeof tools.context).toBe("function");
  });

  it("refuses a note record the schema does not allow", () => {
    expect(schemaProblem("voice:x", note())).toBeNull();
    expect(schemaProblem("voice:x", note({ peaks: "12a" }))).not.toBeNull();
    expect(schemaProblem("voice:x", note({ transcriptStatus: "maybe" }))).not.toBeNull();
    expect(schemaProblem("voice:x", { transcriptStatus: "done" })).not.toBeNull();
    expect(schemaProblem("voice:x", note({ transcript: "x".repeat(48001) }))).not.toBeNull();
  });
});

describe("voice notes: titles (founder, 2026-11-28: the first few words, plain)", () => {
  const settings = Logic.settingsFrom(null);

  it("takes the first 6 words said, without punctuation at the ends", () => {
    expect(Logic.displayTitle(note(), settings, LA)).toBe("Um remember to call the plumber");
    expect(Logic.firstWords("  hello,   world! it's me — again and again here", 6)).toBe("Hello world it's me again and");
    expect(Logic.firstWords("Short one.", 6)).toBe("Short one");
  });

  it("keeps a name the person gave, and goes back to the words when it is cleared", () => {
    const renamed = Logic.noteAfterRename(note(), "  Plumber   call ", NOW);
    expect(renamed.title).toBe("Plumber call");
    expect(renamed.named).toBe(true);
    expect(Logic.displayTitle(renamed, settings, LA)).toBe("Plumber call");
    const cleared = Logic.noteAfterRename(renamed, "   ", NOW);
    expect(cleared.title).toBeUndefined();
    expect(cleared.named).toBeUndefined();
    expect(Logic.displayTitle(cleared, settings, LA)).toBe("Um remember to call the plumber");
  });

  it("uses the date and time while recording, with no words, or when set to date", () => {
    expect(Logic.displayTitle(note({ transcriptStatus: "recording" }), settings, LA)).toBe("Sat 28 Nov, 8:12 AM");
    expect(Logic.displayTitle(note({ transcript: " ... " }), settings, LA)).toBe("Sat 28 Nov, 8:12 AM");
    const byDate = Logic.settingsFrom({ titleFrom: "date" });
    expect(Logic.displayTitle(note(), byDate, LA)).toBe("Sat 28 Nov, 8:12 AM");
  });

  it("never changes the date when a note is renamed or deleted", () => {
    const renamed = Logic.noteAfterRename(note(), "New", "2026-12-01T00:00:00.000Z");
    expect(renamed.recordedAt).toBe(note().recordedAt);
    const deleted = Logic.noteAfterDelete(note(), "2026-12-01T00:00:00.000Z");
    expect(deleted.recordedAt).toBe(note().recordedAt);
  });

  it("writes lengths like the Voice Memos list", () => {
    expect(Logic.formatLength(41000)).toBe("0:41");
    expect(Logic.formatLength(128900)).toBe("2:08");
    expect(Logic.formatLength(3723000)).toBe("1:02:03");
    expect(Logic.formatLength(undefined)).toBe("0:00");
  });
});

describe("voice notes: search titles and transcripts", () => {
  const settings = Logic.settingsFrom(null);

  it("finds the line, case and accent blind, and skips deleted notes", () => {
    const results = Logic.searchNotes(baseRecords(), "KITCHEN", settings, LA);
    expect(results.length).toBe(1);
    expect(results[0].id).toBe("newest");
    expect(results[0].line).toBe("under the kitchen sink.");
    expect(results[0].t).toBe(6200);
    const accent = Logic.searchNotes(baseRecords(), "cafe", settings, LA);
    expect(accent.length).toBe(1);
    expect(accent[0].id).toBe("song");
    expect(Logic.searchNotes(baseRecords(), "parking", settings, LA)).toEqual([]);
    expect(Logic.searchNotes(baseRecords(), "   ", settings, LA)).toEqual([]);
  });

  it("finds a title the person gave even when the words are not in the transcript", () => {
    const results = Logic.searchNotes(baseRecords(), "train at night", settings, LA);
    expect(results.length).toBe(1);
    expect(results[0].id).toBe("song");
  });
});

describe("voice notes: settings and their defaults (founder picks, 2026-11-28)", () => {
  it("starts orange, Apple-like list, skip 10 s, 1×", () => {
    const settings = Logic.settingsFrom(null);
    expect(settings.accent).toBe("#F76B15");
    expect(settings.home).toBe("list");
    expect(settings.skip).toBe(10);
    expect(settings.speed).toBe(1);
    expect(settings.titleFrom).toBe("words");
  });

  it("offers every playback speed from 0.5 to 2", () => {
    expect(Logic.SPEEDS).toEqual([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);
    expect(manifest.types["settings:"].schema.properties.speed.enum).toEqual(Logic.SPEEDS);
  });

  it("reads said values and refuses values the page does not offer", () => {
    expect(Logic.settingValueFrom("speed", "1.5x").value).toBe(1.5);
    expect(Logic.settingValueFrom("skip", "15 seconds").value).toBe(15);
    expect(Logic.settingValueFrom("theme", "dark").value).toBe("dark");
    expect(Logic.settingValueFrom("accent", "#30a46c").value).toBe("#30A46C");
    expect(Logic.settingValueFrom("speed", "3").problem).toBe("value-not-offered");
    expect(Logic.settingValueFrom("skip", "12").problem).toBe("value-not-offered");
    expect(Logic.settingValueFrom("volume", "10").problem).toBe("unknown-setting");
    expect(Logic.settingsFrom({ speed: 9, skip: 10, accent: "red" }).speed).toBe(1);
  });
});

describe("voice notes: Recently Deleted keeps 30 days", () => {
  it("lists deleted notes apart and expires them after 30 days", () => {
    expect(Logic.liveNotes(baseRecords()).length).toBe(3);
    expect(Logic.deletedNotes(baseRecords()).length).toBe(1);
    const deletedAt = Date.parse("2026-11-25T18:00:00.000Z");
    expect(Logic.expiredNotes(baseRecords(), deletedAt + 29 * DAY_MS).length).toBe(0);
    expect(Logic.expiredNotes(baseRecords(), deletedAt + 30 * DAY_MS).length).toBe(1);
    expect(Logic.daysLeft(note({ deletedAt: "2026-11-25T18:00:00.000Z" }), Date.parse(NOW))).toBe(27);
  });

  it("orders live notes newest first", () => {
    const ids: string[] = [];
    for (const item of Logic.liveNotes(baseRecords())) {
      ids.push(item.id);
    }
    expect(ids).toEqual(["newest", "song", "yesterday"]);
  });
});

describe("voice notes: the widget record", () => {
  it("shows the newest note, the next one on medium, light and dark colours, and a version", () => {
    const value = Logic.widgetRecord(baseRecords(), Logic.settingsFrom(null), LA);
    const text = JSON.stringify(value);
    expect(value.name).toBe("Voice Notes");
    expect(value.background).toEqual({ light: "#FFFFFF", dark: "#1C1C1E" });
    expect(text).toContain("Um remember to call the plumber");
    expect(text).toContain("Song idea, train at night");
    expect(text).not.toContain("Gift ideas");
    expect(typeof value.version).toBe("number");
    const again = Logic.widgetRecord(baseRecords(), Logic.settingsFrom(null), LA);
    expect(again.version).toBe(value.version);
  });

  it("draws the empty state, never 'Open Midas'", () => {
    const value = Logic.widgetRecord([], Logic.settingsFrom(null), LA);
    const text = JSON.stringify(value);
    expect(text).toContain("No Notes");
    expect(text).not.toContain("Open Midas");
    const changed = Logic.widgetRecord(baseRecords(), Logic.settingsFrom(null), LA);
    expect(changed.version).not.toBe(value.version);
  });
});

describe("voice notes: tools", () => {
  it("list: newest first, one day, a limit", () => {
    const all = call("list", { day: null, limit: null });
    expect((all.result.notes as Value[]).length).toBe(3);
    const today = call("list", { day: "2026-11-28", limit: null });
    const titles: unknown[] = [];
    for (const shown of today.result.notes as Value[]) {
      titles.push(shown.title);
    }
    expect(titles).toEqual(["Um remember to call the plumber", "Song idea, train at night"]);
    expect((call("list", { day: null, limit: 1 }).result.notes as Value[]).length).toBe(1);
    expect(call("list", { day: "Saturday", limit: null }).refused).toBe("day-not-offered");
    expect(call("list", { day: null, limit: null }, []).result.text).toBe("No Notes");
  });

  it("search: the matching line, and no writes", () => {
    const outcome = call("search", { query: "plumber" });
    expect(outcome.ops).toEqual([]);
    expect((outcome.result.notes as Value[])[0].line).toBe("Um remember to call the plumber about the leak");
    expect(call("search", { query: "" }).refused).toBe("no-words");
    expect(call("search", { query: "zebra" }).result.text).toBe("No Results");
  });

  it("get: the newest note's transcript when no id is given", () => {
    const outcome = call("get", { id: null });
    expect((outcome.result.note as Value).id).toBe("newest");
    expect(outcome.result.text).toContain("kitchen sink");
    expect(call("get", { id: "gone" }).refused).toBe("no-such-note");
  });

  it("rename: writes the name, keeps the date, fits the schema", () => {
    const outcome = call("rename", { id: null, title: "Plumber" });
    expectWritesFit(outcome);
    const value = written(outcome, "voice:newest") as Value;
    expect(value.title).toBe("Plumber");
    expect(value.named).toBe(true);
    expect(value.recordedAt).toBe("2026-11-28T16:12:00.000Z");
    expect(outcome.result.text).toBe("Renamed “Plumber”");
  });

  it("delete: into Recently Deleted by default, removed at once with delete set to now", () => {
    const kept = call("delete", { id: "song" });
    expectWritesFit(kept);
    expect(typeof (written(kept, "voice:song") as Value).deletedAt).toBe("string");
    const now = call("delete", { id: "song" }, baseRecords({ deleted: "now" }));
    expect(now.ops).toEqual([{ op: "delete", key: "voice:song" }]);
    expect(call("delete", { id: "gone" }).refused).toBe("no-such-note");
  });

  it("restore: brings back the latest deleted note", () => {
    const outcome = call("restore", { id: null });
    expectWritesFit(outcome);
    expect((written(outcome, "voice:gone") as Value).deletedAt).toBeUndefined();
    expect(call("restore", { id: "newest" }).refused).toBe("no-such-note");
  });

  it("set_setting: writes settings:self the page reads, and refuses what it does not offer", () => {
    const outcome = call("set_setting", { field: "speed", value: "1.5" });
    expectWritesFit(outcome);
    const value = written(outcome, "settings:self") as Value;
    expect(value.speed).toBe(1.5);
    expect(value.skip).toBe(10);
    expect(Logic.settingsFrom(value).speed).toBe(1.5);
    expect(call("set_setting", { field: "speed", value: "4" }).refused).toBe("value-not-offered");
    expect(call("set_setting", { field: "volume", value: "4" }).refused).toBe("unknown-setting");
  });

  it("context: counts and the newest notes", () => {
    const context = tools.context(baseRecords(), NOW);
    expect(context.notes).toBe(3);
    expect(context.recentlyDeleted).toBe(1);
    expect(context.latest[0].title).toBe("Um remember to call the plumber");
  });
});

describe("voice notes: the page", () => {
  it("asks the Midas app to record and reads the recording live", () => {
    expect(html).toContain("'audio.record'");
    expect(html).toContain("op: 'recorder'");
    expect(html).toContain("action: 'start'");
    expect(html).toContain("recorderAction('stop')");
    expect(html).toContain("recorderAction('pause')");
  });

  it("offers every speed as a dropdown and draws the skip seconds inside the button", () => {
    expect(html).toContain('data-action="set-speed"');
    expect(html).toContain("<select class=\"speed\"");
    expect(html).toContain('text-anchor="middle"');
  });

  it("deletes with Undo, never a confirm, and swipes left to delete", () => {
    expect(html).not.toMatch(/\bconfirm\s*\(/);
    expect(html).not.toContain("Delete Note?");
    expect(html).toContain("'undo-delete'");
    expect(html).toContain("SWIPE_DELETE_PX");
  });

  it("shows no link or address on screen", () => {
    const visible = html.replace(/<script>[\s\S]*<\/script>/, "").replace(/<style>[\s\S]*<\/style>/, "");
    expect(visible).not.toMatch(/https?:\/\//);
  });
});
