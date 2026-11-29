import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MidasRecordSchema from "../../shell/sdk/record-schema.js";
import MidasSettings from "../../shell/sdk/midas-settings.js";
import type { SettingsCatalogue } from "../../shell/sdk/midas-settings.js";
import app from "../src/index";
import { restorableChanges, runSettingLane, takeBackSettingWrite } from "../src/repair-setting";
import { NO_LOOK, contrastRatio, lookFromFields, readableOn, valuesShown } from "../src/repair-setting-look";
import { CIRCLED_RULE, FONT_RULE, MAX_CHANGES, buildSettingPrompt, checkedChanges, settingCallSettings } from "../src/repair-setting-model";
import { CHAT_URL, DECISIONS_URL } from "../src/repair-sort-model";
import { loadToolsScript } from "../scripts/sidekick-tools.mjs";
import { makeFakeR2 } from "./helpers/fake-r2";
import { makeMigratedD1 } from "./helpers/migrated-d1";

// Repair fixes from build 46 testing, the setting lane and its speed (founder, 2026-11-26,
// docs/PRODUCT.md "Repair fixes from build 46 testing", decisions a, b, c, d, h, j). Reminders only
// (founder: one app at a time). Each block names the fix it holds:
//   5  the lane reads the phone's light or dark mode and the page's real colours
//   6  a background change keeps every text readable; one "All text colour"; the cap never stops it
//   7  what was under the circle goes to the model
//   8  font family and bold are settings the engine draws, with Undo
//   3  Undo puts back only values nothing has changed since
//   18 two setting writes close together never overwrite each other
//   19 X during a setting repair: nothing lands, or it is taken back
//   13 per-step times, the sort beside the file writes, the setting call beside the sort's
// plus the founder's own Reminders copy (an older catalogue) still working with the new backend.

const RUNNER_TOKEN = "runner-secret-for-tests";
const REMINDERS_TEXT = readFileSync(new URL("../../sidekicks/reminders/manifest.json", import.meta.url), "utf8");
const REMINDERS = JSON.parse(REMINDERS_TEXT) as { settings: SettingsCatalogue; types: Record<string, unknown> };
const CATALOGUE = REMINDERS.settings;
const TOOLS_TEXT = readFileSync(new URL("../../sidekicks/reminders/tools.js", import.meta.url), "utf8");
const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const NEW_KEYS = ["allText.colour", "font.family", "text.weight"];

// The catalogue a copy made before 2026-11-26 carries: no new entries, no role, darkDefault, follows
function olderCatalogue(): SettingsCatalogue {
  const entries = [];
  for (const entry of CATALOGUE.entries) {
    if (NEW_KEYS.includes(entry.key)) {
      continue;
    }
    const { role, darkDefault, follows, ...older } = entry;
    void role;
    void darkDefault;
    void follows;
    entries.push(older);
  }
  return { entries };
}

function olderManifestText(): string {
  const manifest = JSON.parse(REMINDERS_TEXT) as Record<string, unknown>;
  manifest.settings = olderCatalogue();
  return JSON.stringify(manifest);
}

function makeEnv(manifestText = REMINDERS_TEXT) {
  const bundles = makeFakeR2({
    "sidekicks/reminders/current.json": JSON.stringify({ version: "v9", scriptHashes: [] }),
    "sidekicks/reminders/v9/manifest.json": manifestText,
  });
  return { DB: makeMigratedD1(), BUNDLES: bundles, REPAIR_RUNNER_TOKEN: RUNNER_TOKEN, OPENROUTER_API_KEY: "test-key" };
}

type TestEnv = ReturnType<typeof makeEnv>;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function addSignedInUser(env: TestEnv, userId: string): string {
  const token = `token-${userId}`;
  const farFuture = Date.now() + 60 * 60 * 1000;
  env.DB.execute("INSERT INTO users (id, name, created_at) VALUES (?, ?, 'now')", userId, userId);
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'now', ?)", sha256Hex(token), userId, farFuture);
  env.DB.execute("INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, 'reminders', 'now')", userId);
  return token;
}

function storeSettings(env: TestEnv, userId: string, value: Record<string, unknown>) {
  env.DB.execute(
    "INSERT INTO ops (op_id, user_id, sidekick_id, key, value, deleted, client_time, received_at) VALUES (?, ?, 'reminders', 'settings:self', ?, 0, 'then', 'then')",
    `phone-${Math.random().toString(36).slice(2, 12)}`,
    userId,
    JSON.stringify(value),
  );
}

function latestSettings(env: TestEnv, userId: string): Record<string, unknown> | null {
  const rows = env.DB.query("SELECT value FROM ops WHERE user_id = ? AND key = 'settings:self' ORDER BY seq DESC LIMIT 1", userId);
  return rows.length === 0 ? null : (JSON.parse(String(rows[0].value)) as Record<string, unknown>);
}

function settingsOpCount(env: TestEnv, userId: string): number {
  return env.DB.query("SELECT seq FROM ops WHERE user_id = ? AND key = 'settings:self'", userId).length;
}

function reportRow(env: TestEnv, reportId: string): Record<string, unknown> {
  return env.DB.query("SELECT * FROM repair_reports WHERE id = ?", reportId)[0];
}

type FormExtras = { appearance?: string; currentColours?: Record<string, string>; circled?: unknown[]; screenshot?: boolean };

function makeForm(transcript: string, extras: FormExtras = {}): FormData {
  const form = new FormData();
  form.set("sidekickId", "reminders");
  form.set("kind", "change");
  form.set("transcript", transcript);
  form.set("strokes", JSON.stringify([[[150, 300, 0], [250, 400, 50]]]));
  if (extras.appearance !== undefined) {
    form.set("appearance", extras.appearance);
  }
  if (extras.currentColours !== undefined) {
    form.set("currentColours", JSON.stringify(extras.currentColours));
  }
  if (extras.circled !== undefined) {
    form.set("circled", JSON.stringify(extras.circled));
  }
  if (extras.screenshot === true) {
    form.set("screenshot", new Blob([PNG_HEADER], { type: "image/png" }), "screenshot.png");
  }
  return form;
}

type Reply = { id: string; status: string; lane: string; message?: string; setting?: { changes: Array<{ key: string; label: string; value: unknown }> } };

async function postReport(env: TestEnv, token: string, transcript: string, extras: FormExtras = {}) {
  const response = await app.request("/repairs", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: makeForm(transcript, extras) }, env);
  const reply = (await response.json()) as Reply;
  return { response, reply };
}

async function postUndo(env: TestEnv, token: string, reportId: string) {
  return app.request(`/repairs/${reportId}/undo`, { method: "POST", headers: { Authorization: `Bearer ${token}` } }, env);
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

function keyOf(change: { key: string }): string {
  return change.key;
}

// OpenRouter stand-in: Jev says `jevLane`; each chat call takes the next planned answer and may run
// a hook first (another write landing, an X on the tag)
let jevLane: string;
let haikuAnswers: string[];
let chatPrompts: string[];
let chatHook: (() => void) | null;
let jevWaitsForChat: boolean;
let chatStartedBeforeJevAnswered: boolean;
let fetchSpy: ReturnType<typeof vi.spyOn>;
let chatCalled: () => void;
let chatCalledPromise: Promise<void>;

function pause(milliseconds: number): Promise<void> {
  return new Promise(function waitAWhile(resolve) {
    setTimeout(resolve, milliseconds);
  });
}

async function planFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const body = JSON.parse(String(init?.body)) as { messages?: Array<{ content: string }> };
  if (url === DECISIONS_URL) {
    if (jevWaitsForChat) {
      await Promise.race([chatCalledPromise, pause(400)]);
    }
    chatStartedBeforeJevAnswered = chatPrompts.length > 0;
    return jsonResponse({ answers: { lane: { choice: jevLane, confidence: 0.95 }, guess: { probabilities: {} } }, usage: { cost: 0.00003 } });
  }
  if (url === CHAT_URL) {
    chatPrompts.push(String(body.messages?.[0]?.content));
    chatCalled();
    if (chatHook !== null) {
      chatHook();
    }
    const content = haikuAnswers.shift();
    return jsonResponse({ choices: [{ message: { content: content ?? "" } }], usage: { cost: 0.0001 } });
  }
  throw new Error(`unexpected fetch ${url}`);
}

function changesAnswer(changes: Array<{ key: string; value: unknown }>): string {
  return JSON.stringify({ changes });
}

beforeEach(function spyOnFetch() {
  jevLane = "setting";
  haikuAnswers = [];
  chatPrompts = [];
  chatHook = null;
  jevWaitsForChat = false;
  chatStartedBeforeJevAnswered = false;
  chatCalledPromise = new Promise<void>(function waitForChat(resolve) {
    chatCalled = resolve;
  });
  fetchSpy = vi.spyOn(globalThis, "fetch");
  fetchSpy.mockImplementation(planFetch);
});

afterEach(function restoreFetch() {
  fetchSpy.mockRestore();
  settingCallSettings.timeoutMs = 6000;
  vi.restoreAllMocks();
});

const DARK_LOOK = lookFromFields({ appearance: "dark" });

/* ---------- 5: light or dark mode and the page's real colours ---------- */

describe("fix 5: the setting lane reads the phone's mode and the page's real colours", () => {
  it("a dark phone's prompt says dark mode and lists the dark colours the page shows", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "founder");
    haikuAnswers.push(changesAnswer([{ key: "accent.colour", value: "#FF2D55" }]));

    await postReport(env, token, "make it pop", { appearance: "dark" });

    expect(chatPrompts).toHaveLength(1);
    expect(chatPrompts[0]).toContain("dark mode");
    expect(chatPrompts[0]).toContain("- page.colour | Background colour | a colour #RRGGBB | now #000000");
    expect(chatPrompts[0]).toContain("- allText.colour | All text colour | a colour #RRGGBB | now #FFFFFF");
    expect(chatPrompts[0]).not.toContain("- page.colour | Background colour | a colour #RRGGBB | now #FFFFFF");
  });

  it("the page's real colours sent by the phone are the values now", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "founder");
    haikuAnswers.push(changesAnswer([{ key: "title.colour", value: "#AF52DE" }]));

    await postReport(env, token, "purple title", { appearance: "light", currentColours: { "title.colour": "#ff9500", "bad key!": "#000000", "page.colour": "blue" } });

    expect(chatPrompts[0]).toContain("- title.colour | List title colour | a colour #RRGGBB | now #FF9500");
    expect(chatPrompts[0]).toContain("- page.colour | Background colour | a colour #RRGGBB | now #FFFFFF");
  });

  it("a stored value still wins over the mode", () => {
    const shown = valuesShown(CATALOGUE, { "page.colour": "#123456" }, DARK_LOOK);
    expect(shown["page.colour"]).toBe("#123456");
    expect(shown["text.colour"]).toBe("#FFFFFF");
    expect(valuesShown(CATALOGUE, null, NO_LOOK)["page.colour"]).toBe("#FFFFFF");
  });

  it("black on a dark phone is already set: 'darker' to black is not a change", () => {
    const checked = checkedChanges(CATALOGUE, null, [{ key: "page.colour", value: "#000000" }], DARK_LOOK);
    expect(checked).toEqual({ problem: "already set" });
  });
});

/* ---------- 6: contrast, All text colour, the cap ---------- */

describe("fix 6: a background change keeps every text readable", () => {
  it("the catalogue has one All text colour covering --label and --label2, and marks the background", () => {
    const allText = MidasSettings.entryFor(CATALOGUE, "allText.colour");
    expect(allText).not.toBeNull();
    expect(allText?.css).toEqual(["--label", "--label2"]);
    expect(allText?.role).toBe("text");
    expect(MidasSettings.entryFor(CATALOGUE, "page.colour")?.role).toBe("background");
    expect(MidasSettings.cssFor(CATALOGUE, { "allText.colour": "#112233" })).toContain(".screen { --label: #112233 !important; --label2: #112233 !important; }");
  });

  it("light blue on a dark phone: the white text becomes black, the blue title darker, all readable", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "founder");
    haikuAnswers.push(changesAnswer([{ key: "page.colour", value: "#ADD8E6" }]));

    const { reply } = await postReport(env, token, "Let's try blue background color but with better text contrast", { appearance: "dark" });

    expect(reply.lane).toBe("setting");
    const changedKeys = (reply.setting?.changes ?? []).map(keyOf);
    expect(changedKeys).toContain("page.colour");
    expect(changedKeys).toContain("allText.colour");
    const stored = latestSettings(env, "founder") ?? {};
    expect(stored["allText.colour"]).toBe("#000000");
    const shown = valuesShown(CATALOGUE, stored, DARK_LOOK);
    for (const entry of CATALOGUE.entries) {
      if (entry.type === "colour" && entry.role === "text") {
        expect(contrastRatio(String(shown[entry.key]), "#ADD8E6"), entry.key).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("a request that sets the background and four text colours is not stopped by the cap", () => {
    const raw = [
      { key: "page.colour", value: "#0B1F3A" },
      { key: "allText.colour", value: "#FFFFFF" },
      { key: "title.colour", value: "#FFD60A" },
      { key: "sections.colour", value: "#FFFFFF" },
      { key: "newButton.colour", value: "#FFD60A" },
    ];
    expect(raw.length).toBeGreaterThan(MAX_CHANGES);
    const checked = checkedChanges(CATALOGUE, null, raw, DARK_LOOK);
    expect("changes" in checked).toBe(true);
    const tooMany = checkedChanges(CATALOGUE, null, [
      { key: "page.size", value: "l" },
      { key: "title.size", value: "l" },
      { key: "rows.size", value: "l" },
      { key: "circles.size", value: "l" },
    ]);
    expect(tooMany).toEqual({ problem: `more than ${MAX_CHANGES} changes` });
  });

  it("a text colour under a stored All text colour goes to All text colour, or it would show nothing", () => {
    const checked = checkedChanges(CATALOGUE, { "allText.colour": "#FFFFFF" }, [{ key: "text.colour", value: "#FF3B30" }]);
    expect("changes" in checked && checked.changes.map(keyOf)).toEqual(["allText.colour"]);
  });

  it("readableOn keeps the hue and reaches 4.5", () => {
    const darkerBlue = readableOn("#0A84FF", "#ADD8E6");
    expect(contrastRatio(darkerBlue, "#ADD8E6")).toBeGreaterThanOrEqual(4.5);
    expect(darkerBlue).not.toBe("#000000");
  });
});

/* ---------- 7: what was circled ---------- */

describe("fix 7: the circled part goes to the model", () => {
  it("the phone's circled parts and their settings are in the prompt with the rule", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "founder");
    haikuAnswers.push(changesAnswer([{ key: "title.colour", value: "#FF9500" }]));
    const circled = [{ text: "Today", tag: "title", settingKeys: ["title.colour", "title.size", "title.show"] }];

    const { reply } = await postReport(env, token, "Can you change the color of this", { appearance: "dark", circled });

    expect(chatPrompts[0]).toContain('- "Today" (title), its settings: title.colour, title.size, title.show');
    expect(chatPrompts[0]).toContain(CIRCLED_RULE);
    expect(reply.setting?.changes.map(keyOf)).toEqual(["title.colour"]);
  });

  it("bad circled parts are dropped, and none means no circle lines", () => {
    const look = lookFromFields({ circled: '[{"text": "", "settingKeys": ["no way!"]}, 5, {"text": "Call Mom", "tag": "row", "settingKeys": ["rows.size"]}]' });
    expect(look.circled).toEqual([{ text: "Call Mom", tag: "row", settingKeys: ["rows.size"] }]);
    const plain = buildSettingPrompt({ words: "Bigger", sidekickName: "Reminders", drawing: "nothing", catalogue: CATALOGUE, record: null });
    expect(plain).not.toContain("Under their circle");
  });
});

/* ---------- 8: font and bold ---------- */

describe("fix 8: font family and bold are settings", () => {
  it("the engine draws a font and a weight on the whole page, and nothing once removed (Undo)", () => {
    // "Handwritten" is the Midas hand, served by the shell from the app bundle, and the rule covers
    // every element because form fields do not inherit a font (founder, 2026-11-28, PRODUCT.md first run).
    expect(MidasSettings.cssFor(CATALOGUE, { "font.family": "handwriting" })).toBe('@font-face { font-family: "MidasHand"; src: url("/_midas/fonts/midas-hand.ttf") format("truetype"); font-weight: 100 900; font-display: block; }\n.screen, .screen * { font-family: "MidasHand", "Noteworthy", cursive !important; }');
    expect(MidasSettings.cssFor(CATALOGUE, { "font.family": "chalkboard" })).toContain('"Chalkboard SE"');
    expect(MidasSettings.cssFor(CATALOGUE, { "text.weight": "bold" })).toBe(".screen, .screen * { font-weight: 700 !important; }");
    expect(MidasSettings.cssFor(CATALOGUE, { "text.weight": "auto" })).toBe("");
    expect(MidasSettings.cssFor(CATALOGUE, {})).toBe("");
    expect(MidasSettings.checkValue(MidasSettings.entryFor(CATALOGUE, "font.family"), "Comic Sans").problem).toBeDefined();
  });

  it("only iOS fonts: every family the engine offers names fonts an iPhone has", () => {
    const iosFamilies = ["-apple-system", "ui-rounded", "ui-serif", "ui-monospace", '"American Typewriter"', '"Noteworthy"', '"Marker Felt"', '"Chalkboard SE"'];
    for (const name of MidasSettings.FONT_NAMES) {
      const stack = MidasSettings.FONT_STACKS[name];
      const families = stack.split(",").map((family: string) => family.trim());
      expect(stack, name).not.toMatch(/url\(|@import/);
      // The one exception: handwriting is the Midas hand, shipped inside the app (never downloaded),
      // with an iOS font behind it (founder, 2026-11-28, PRODUCT.md first run).
      if (name === "handwriting") {
        expect(families[0], name).toBe('"MidasHand"');
        expect(families[1], name).toBe('"Noteworthy"');
        continue;
      }
      expect(iosFamilies, name).toContain(families[0]);
    }
    expect(MidasSettings.FONT_NAMES).toContain("handwriting");
  });

  it("Reminders' set_setting takes a font and bold, and the record passes the write gate", () => {
    const loaded = loadToolsScript(TOOLS_TEXT);
    if (!("tools" in loaded)) {
      throw new Error(loaded.problem);
    }
    const records = [{ key: "settings:self", value: { $type: "reminders.settings", order: ["today"] } }];
    const outcome = loaded.tools.handlers.set_setting({ key: "font.family", value: "chalkboard" }, records, "2026-11-26T20:00:00.000Z");
    const written = outcome.ops[0].value as Record<string, unknown>;
    expect(written["font.family"]).toBe("chalkboard");
    expect(MidasRecordSchema.checkRecord(REMINDERS.types, "settings:self", written)).toBeNull();
    const bold = loaded.tools.handlers.set_setting({ key: "text.weight", value: "bold" }, records, "2026-11-26T20:00:00.000Z");
    expect((bold.ops[0].value as Record<string, unknown>)["text.weight"]).toBe("bold");
  });

  it("'change the font to something funny' is a setting in one call, and Undo takes it away", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "founder");
    haikuAnswers.push(changesAnswer([{ key: "font.family", value: "chalkboard" }]));

    const { reply } = await postReport(env, token, "change the font to something funny");

    expect(reply.lane).toBe("setting");
    expect(chatPrompts[0]).toContain(FONT_RULE);
    expect(chatPrompts[0]).toContain("- font.family | Font | one of system, rounded, serif, mono, typewriter, handwriting, marker, chalkboard | now system");
    expect(latestSettings(env, "founder")?.["font.family"]).toBe("chalkboard");
    const undone = await postUndo(env, token, reply.id);
    expect(undone.status).toBe(200);
    expect(Object.hasOwn(latestSettings(env, "founder") ?? {}, "font.family")).toBe(false);
  });
});

/* ---------- 3: Undo only what nothing changed since ---------- */

describe("fix 3: Undo puts back only a value nothing has changed since", () => {
  it("a key changed again after the repair is kept; the other key is put back", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "founder");
    haikuAnswers.push(changesAnswer([
      { key: "title.colour", value: "#FF9500" },
      { key: "newButton.colour", value: "#FF9500" },
    ]));
    const { reply } = await postReport(env, token, "make the title and the new button orange");
    expect(reply.lane).toBe("setting");
    const afterRepair = latestSettings(env, "founder") ?? {};
    storeSettings(env, "founder", { ...afterRepair, "title.colour": "#34C759" });

    const response = await postUndo(env, token, reply.id);

    expect(response.status).toBe(200);
    const undone = (await response.json()) as Reply;
    expect(undone.setting?.changes.map(keyOf)).toEqual(["newButton.colour"]);
    const now = latestSettings(env, "founder") ?? {};
    expect(now["title.colour"]).toBe("#34C759");
    expect(Object.hasOwn(now, "newButton.colour")).toBe(false);
  });

  it("when every key changed since, there is nothing to undo and nothing is written", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "founder");
    haikuAnswers.push(changesAnswer([{ key: "title.colour", value: "#FF9500" }]));
    const { reply } = await postReport(env, token, "orange title");
    storeSettings(env, "founder", { $type: "reminders.settings", "title.colour": "#5856D6" });
    const opsBefore = settingsOpCount(env, "founder");

    const response = await postUndo(env, token, reply.id);

    expect(response.status).toBe(409);
    expect(settingsOpCount(env, "founder")).toBe(opsBefore);
    expect(latestSettings(env, "founder")?.["title.colour"]).toBe("#5856D6");
  });

  it("restorableChanges compares with the value the change wrote", () => {
    const changes = [
      { key: "a.colour", label: "A", value: "#111111", previous: null },
      { key: "b.colour", label: "B", value: "#222222", previous: "#000000" },
    ];
    const kept = restorableChanges(changes, { "a.colour": "#111111", "b.colour": "#333333" });
    expect(kept.map(keyOf)).toEqual(["a.colour"]);
  });
});

/* ---------- 18 and 19: writes that race ---------- */

function insertSortingReport(env: TestEnv, reportId: string, userId: string) {
  env.DB.execute(
    `INSERT INTO repair_reports (id, user_id, sidekick_id, kind, transcript, status, sort_status, attempts, created_at, updated_at)
     VALUES (?, ?, 'reminders', 'change', 'words', 'received', 'sorting', 0, 'now', 'now')`,
    reportId,
    userId,
  );
}

function laneInput(reportId: string, userId: string, words: string) {
  return { reportId, userId, sidekickId: "reminders", sidekickName: "Reminders", words, drawing: "nothing" };
}

describe("fix 18: two setting writes close together never overwrite each other", () => {
  it("a write that lands while the model thinks is kept; the lane's change goes over it", async () => {
    const env = makeEnv();
    addSignedInUser(env, "founder");
    storeSettings(env, "founder", { $type: "reminders.settings", order: ["today"] });
    insertSortingReport(env, "11111111-1111-4111-8111-111111111111", "founder");
    function anotherRepairLands() {
      storeSettings(env, "founder", { $type: "reminders.settings", order: ["today"], "notes.show": false });
    }

    const outcome = await runSettingLane(env, laneInput("11111111-1111-4111-8111-111111111111", "founder", "orange title"), async function fakeFetch(url: string, init: RequestInit) {
      void url;
      void init;
      anotherRepairLands();
      return jsonResponse({ choices: [{ message: { content: changesAnswer([{ key: "title.colour", value: "#FF9500" }]) } }], usage: { cost: 0.0001 } });
    });

    expect(outcome.applied).toBe(true);
    const now = latestSettings(env, "founder") ?? {};
    expect(now["notes.show"]).toBe(false);
    expect(now["title.colour"]).toBe("#FF9500");
    expect(now.order).toEqual(["today"]);
  });
});

describe("fix 19: X during a setting repair", () => {
  it("X while the model thinks: the lane writes nothing", async () => {
    const env = makeEnv();
    addSignedInUser(env, "founder");
    const reportId = "22222222-2222-4222-8222-222222222222";
    insertSortingReport(env, reportId, "founder");

    const outcome = await runSettingLane(env, laneInput(reportId, "founder", "orange title"), async function fakeFetch() {
      env.DB.execute("UPDATE repair_reports SET sort_status = 'dropped', status = 'failed', cancelled_at = 'now' WHERE id = ?", reportId);
      return jsonResponse({ choices: [{ message: { content: changesAnswer([{ key: "title.colour", value: "#FF9500" }]) } }], usage: { cost: 0.0001 } });
    });

    expect(outcome.applied).toBe(false);
    expect(settingsOpCount(env, "founder")).toBe(0);
  });

  it("X after the write but before the row says so: the change is taken back where it still stands", async () => {
    const env = makeEnv();
    addSignedInUser(env, "founder");
    storeSettings(env, "founder", { $type: "reminders.settings", "title.colour": "#FF9500", "notes.show": false });
    const changes = [
      { key: "title.colour", label: "List title colour", value: "#FF9500", previous: null },
      { key: "notes.show", label: "Notes under a reminder", value: true, previous: false },
    ];

    const restored = await takeBackSettingWrite(env, { reportId: "33333333-3333-4333-8333-333333333333", userId: "founder", sidekickId: "reminders" }, changes);

    expect(restored).toEqual(["title.colour"]);
    const now = latestSettings(env, "founder") ?? {};
    expect(Object.hasOwn(now, "title.colour")).toBe(false);
    expect(now["notes.show"]).toBe(false);
  });
});

/* ---------- 13: speed ---------- */

type SortEvent = { event: string; lane: string; timings?: Record<string, number> };

function sortEvents(logSpy: ReturnType<typeof vi.spyOn>): SortEvent[] {
  const events: SortEvent[] = [];
  for (const call of logSpy.mock.calls) {
    const text = String(call[0]);
    if (!text.startsWith("{")) {
      continue;
    }
    const parsed = JSON.parse(text) as SortEvent;
    if (parsed.event === "repair-sort") {
      events.push(parsed);
    }
  }
  return events;
}

// The report's files take a while to reach R2, as a screenshot does from the Worker
function slowFileWrites(env: TestEnv, milliseconds: number) {
  const realPut = env.BUNDLES.put;
  async function slowPut(key: string, value: unknown, options?: { httpMetadata?: { contentType?: string } }) {
    if (key.startsWith("repairs/")) {
      await pause(milliseconds);
    }
    return realPut(key, value, options);
  }
  env.BUNDLES.put = slowPut;
}

describe("fix 13: per-step times, and the sort no longer waits for the file writes", () => {
  it("the repair-sort event carries every step's time from the upload", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "founder");
    const logSpy = vi.spyOn(console, "log");
    haikuAnswers.push(changesAnswer([{ key: "title.colour", value: "#FF9500" }]));

    await postReport(env, token, "orange title", { screenshot: true });

    const events = sortEvents(logSpy);
    expect(events).toHaveLength(1);
    const timings = events[0].timings ?? {};
    for (const step of ["received", "formRead", "inserted", "sortStart", "sidekickRead", "sortModelDone", "settingStart", "settingDone", "rowUpdated"]) {
      expect(typeof timings[step], step).toBe("number");
    }
    expect(timings.received).toBe(0);
    expect(timings.rowUpdated).toBeGreaterThanOrEqual(timings.settingDone);
  });

  it("the sort starts before the files are stored; a runner job is placed only after them", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "founder");
    slowFileWrites(env, 120);
    const logSpy = vi.spyOn(console, "log");
    jevLane = "code";

    const { reply } = await postReport(env, token, "add a weather line at the top", { screenshot: true });

    const timings = sortEvents(logSpy)[0].timings ?? {};
    expect(timings.sortStart).toBeLessThan(timings.assetsStored);
    expect(timings.assetsWaited).toBeGreaterThanOrEqual(timings.assetsStored);
    const row = reportRow(env, reply.id);
    expect(row.status).toBe("queued");
    expect(row.screenshot_key).toBe(`repairs/${reply.id}/screenshot.png`);
  });

  it("the setting call starts beside the sort's own instead of after it", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "founder");
    jevWaitsForChat = true;
    haikuAnswers.push(changesAnswer([{ key: "title.colour", value: "#FF9500" }]));

    const { reply } = await postReport(env, token, "orange title");

    expect(chatStartedBeforeJevAnswered).toBe(true);
    expect(reply.lane).toBe("setting");
    expect(chatPrompts).toHaveLength(1);
  });
});

/* ---------- The founder's own copy, made before the new entries ---------- */

describe("a Reminders copy with the older catalogue still works with this backend", () => {
  it("a background change applies as before, with no extra changes (the copy has no roles yet)", async () => {
    const env = makeEnv(olderManifestText());
    const token = addSignedInUser(env, "founder");
    haikuAnswers.push(changesAnswer([{ key: "page.colour", value: "#ADD8E6" }]));

    const { reply } = await postReport(env, token, "light blue background", { appearance: "dark" });

    expect(reply.lane).toBe("setting");
    expect(reply.setting?.changes.map(keyOf)).toEqual(["page.colour"]);
    expect(latestSettings(env, "founder")?.["page.colour"]).toBe("#ADD8E6");
  });

  it("a font goes up to code until the copy gets the new catalogue (bring-settings-engine)", async () => {
    const env = makeEnv(olderManifestText());
    const token = addSignedInUser(env, "founder");
    haikuAnswers.push(changesAnswer([{ key: "font.family", value: "chalkboard" }]));

    const { reply } = await postReport(env, token, "change the font to something funny");

    expect(reply.lane).toBe("code");
    expect(String(reportRow(env, reply.id).setting_problem)).toContain("not a setting: font.family");
  });
});
