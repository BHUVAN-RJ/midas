import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../src/index";
import { ROLLED_BACK_TEXT, USER_RESULT_TEXT, noticeKind } from "../src/repairs";
import { ALREADY_BIGGEST_TEXT, CANT_UNDO_TEXT, NOTHING_MORE_TO_UNDO_TEXT, isDataLossComplaint, settingKindOf } from "../src/repair-sort";
import {
  CHAT_URL,
  DECISIONS_URL,
  FOLLOW_UP_RULE,
  LANES,
  RULE_MODEL,
  isDeleteOrRenameOne,
  isRejectionOfLast,
  isSimpleVagueSetting,
  laneAfterModels,
  ruleLane,
  sortRequest,
} from "../src/repair-sort-model";
import type { SortInput } from "../src/repair-sort-model";
import { EVERY_PART_RULE, LAST_CHANGE_RULE, buildSettingPrompt, droppedPartsProblem, mapSetting, readAskedParts, sizeLimitOf } from "../src/repair-setting-model";
import type { SettingsCatalogue } from "../../shell/sdk/midas-settings.js";
import { makeFakeR2 } from "./helpers/fake-r2";
import { makeMigratedD1 } from "./helpers/migrated-d1";

// Repair fixes from the 2026-11-28 break tests (founder, 2026-11-28, docs/PRODUCT.md "Repair fixes
// from the 2026-11-28 break tests"): (c) multi-part requests never drop a part silently; (d) undo
// takes back the right change (undo twice steps back, "undo the colour" undoes the colour, X after
// a change landed takes it back, X during the sort's own undo is honoured, compare and set by op);
// (e) "delete my groceries list" and "rename this list" are jess commands with no data-loss alert;
// (g) simple vague words pick a setting; (h) follow-ups keep the thread ("not what I asked" undoes,
// "even bigger" at the largest says so); (k) a roll back after the edit was live is reported.
// OpenRouter is a stand-in (globalThis.fetch spied).

const RUNNER_TOKEN = "runner-secret-for-1128";
const HYDRATION_MANIFEST = readFileSync(new URL("../../sidekicks/hydration/manifest.json", import.meta.url), "utf8");
const REMINDERS_MANIFEST = JSON.parse(readFileSync(new URL("../../sidekicks/reminders/manifest.json", import.meta.url), "utf8"));
const REMINDERS_CATALOGUE = REMINDERS_MANIFEST.settings as SettingsCatalogue;
const STROKES = JSON.stringify([[[150, 300, 0], [250, 400, 50]]]);
const REPO_ROOT = new URL("../../", import.meta.url);

function makeEnv() {
  const bundles = makeFakeR2({
    "sidekicks/hydration/current.json": JSON.stringify({ version: "v3", scriptHashes: [] }),
    "sidekicks/hydration/v3/manifest.json": HYDRATION_MANIFEST,
  });
  return { DB: makeMigratedD1(), BUNDLES: bundles, REPAIR_RUNNER_TOKEN: RUNNER_TOKEN, OPENROUTER_API_KEY: "test-key" };
}

type TestEnv = ReturnType<typeof makeEnv>;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function addSignedInUser(env: TestEnv, userId: string): string {
  const token = `token-${userId}`;
  const farFuture = Date.now() + 24 * 60 * 60 * 1000;
  env.DB.execute("INSERT INTO users (id, name, created_at) VALUES (?, ?, 'now')", userId, userId);
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'now', ?)", sha256Hex(token), userId, farFuture);
  env.DB.execute("INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, 'hydration', 'now')", userId);
  return token;
}

function makeForm(transcript: string, clientReportId: string): FormData {
  const form = new FormData();
  form.set("sidekickId", "hydration");
  form.set("kind", "change");
  form.set("transcript", transcript);
  form.set("strokes", STROKES);
  form.set("clientReportId", clientReportId);
  return form;
}

type Reply = {
  id: string;
  lane: string;
  message?: string;
  setting?: { changes: Array<{ key: string; label: string; value: unknown }> };
};

async function postReport(env: TestEnv, token: string, transcript: string, clientReportId: string): Promise<Reply> {
  const response = await app.request("/repairs", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: makeForm(transcript, clientReportId) }, env);
  expect(response.status).toBeLessThan(300);
  return (await response.json()) as Reply;
}

async function cancelReport(env: TestEnv, token: string, clientReportId: string) {
  const response = await app.request(`/repairs/${clientReportId}/cancel`, { method: "POST", headers: { Authorization: `Bearer ${token}` } }, env);
  return (await response.json()) as Record<string, unknown>;
}

async function postUndo(env: TestEnv, token: string, reportId: string) {
  return app.request(`/repairs/${reportId}/undo`, { method: "POST", headers: { Authorization: `Bearer ${token}` } }, env);
}

function latestSettings(env: TestEnv, userId: string): Record<string, unknown> {
  const rows = env.DB.query("SELECT value FROM ops WHERE user_id = ? AND key = 'settings:self' ORDER BY seq DESC LIMIT 1", userId);
  return rows.length === 0 ? {} : (JSON.parse(String(rows[0].value)) as Record<string, unknown>);
}

function reportRow(env: TestEnv, reportId: string): Record<string, unknown> {
  return env.DB.query("SELECT * FROM repair_reports WHERE id = ?", reportId)[0];
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

// The models' answers, in order: Jev's lane and the chat calls (the setting lane's changes or Haiku)
let jevPlan: Array<{ lane: string; confidence: number }>;
let chatPlan: string[];
let jevCalls: number;
let chatCalls: number;
let beforeJevAnswers: (() => Promise<void>) | null;
let fetchSpy: ReturnType<typeof vi.spyOn>;

async function plannedFetch(input: RequestInfo | URL): Promise<Response> {
  const url = String(input);
  if (url === DECISIONS_URL) {
    jevCalls += 1;
    if (beforeJevAnswers !== null) {
      const hook = beforeJevAnswers;
      beforeJevAnswers = null;
      await hook();
    }
    const next = jevPlan.shift();
    if (next === undefined) {
      return jsonResponse({ error: "no plan" }, 500);
    }
    return jsonResponse({ answers: { lane: { choice: next.lane, confidence: next.confidence }, guess: { probabilities: {} } }, usage: { cost: 0 } });
  }
  if (url === CHAT_URL) {
    chatCalls += 1;
    return jsonResponse({ choices: [{ message: { content: chatPlan.shift() ?? "" } }], usage: { cost: 0 } });
  }
  throw new Error(`unexpected fetch ${url}`);
}

beforeEach(function resetPlans() {
  jevPlan = [];
  chatPlan = [];
  jevCalls = 0;
  chatCalls = 0;
  beforeJevAnswers = null;
  fetchSpy = vi.spyOn(globalThis, "fetch");
  fetchSpy.mockImplementation(plannedFetch);
});

afterEach(function restoreFetch() {
  fetchSpy.mockRestore();
});

function waitMs(ms: number): Promise<void> {
  return new Promise(function resolveLater(resolve) {
    setTimeout(resolve, ms);
  });
}

// One setting repair placed through POST /repairs (Jev sure: setting; the lane's chat call: the change)
async function settingRepair(env: TestEnv, token: string, clientReportId: string, words: string, key: string, value: unknown): Promise<Reply> {
  jevPlan.push({ lane: "setting", confidence: 0.95 });
  chatPlan.push(JSON.stringify({ changes: [{ key, value }] }));
  const reply = await postReport(env, token, words, clientReportId);
  expect(reply.lane).toBe("setting");
  // created_at orders the repairs: never two in the same millisecond
  await waitMs(3);
  return reply;
}

async function undoBySort(env: TestEnv, token: string, clientReportId: string, words: string): Promise<Reply> {
  jevPlan.push({ lane: "undo", confidence: 0.95 });
  const reply = await postReport(env, token, words, clientReportId);
  await waitMs(3);
  return reply;
}

function keyOf(change: { key: string }): string {
  return change.key;
}

function isSizeKey(key: string): boolean {
  return settingKindOf(key) === "size";
}

// The keys a background colour repair changed. With roles (2026-11-26 (b)) a background change also
// makes the text readable, so the repair carries text colour keys after page.colour; never a size key.
function colourRepairKeys(colour: Reply): string[] {
  const colourKeys = colour.setting?.changes.map(keyOf) ?? [];
  expect(colourKeys[0]).toBe("page.colour");
  expect(colourKeys.some(isSizeKey)).toBe(false);
  return colourKeys;
}

/* ---------- (d) undo targets the right change ---------- */

describe("(d) undo twice steps back and never re-applies", () => {
  it("first undo takes back the newest change, the second the one before, the third says nothing more", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "ana");
    const colour = await settingRepair(env, token, "p-1", "make the background blue", "page.colour", "#1E4E8C");
    await settingRepair(env, token, "p-2", "make the number bigger", "amount.size", "xl");
    const colourKeys = colourRepairKeys(colour);

    const first = await undoBySort(env, token, "p-u1", "undo that");
    expect(first.lane).toBe("undo");
    expect(first.setting?.changes.map(keyOf)).toEqual(["amount.size"]);

    const second = await undoBySort(env, token, "p-u2", "undo");
    expect(second.lane).toBe("undo");
    expect(second.setting?.changes.map(keyOf)).toEqual(colourKeys);
    const settings = latestSettings(env, "ana");
    expect(Object.hasOwn(settings, "amount.size")).toBe(false);
    for (const colourKey of colourKeys) {
      expect(Object.hasOwn(settings, colourKey)).toBe(false);
    }

    const third = await undoBySort(env, token, "p-u3", "undo");
    expect(third.lane).toBe("not_a_request");
    expect(third.message).toBe(NOTHING_MORE_TO_UNDO_TEXT);
    expect(Object.hasOwn(latestSettings(env, "ana"), "amount.size")).toBe(false);
  });

  it("an undo after a code repair still says it can't undo that edit", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "ana");
    await settingRepair(env, token, "p-1", "make the background blue", "page.colour", "#1E4E8C");
    jevPlan.push({ lane: "code", confidence: 0.95 });
    await postReport(env, token, "add a weekly chart", "p-2");
    await waitMs(3);

    const undo = await undoBySort(env, token, "p-u", "undo that");

    expect(undo.message).toBe(CANT_UNDO_TEXT);
    expect(latestSettings(env, "ana")["page.colour"]).toBe("#1E4E8C");
  });
});

describe("(d) 'undo the colour change' undoes the colour, not the newest size change", () => {
  it("words naming a kind take back the newest repair of that kind", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "ben");
    const colour = await settingRepair(env, token, "p-1", "make the background blue", "page.colour", "#1E4E8C");
    await settingRepair(env, token, "p-2", "make the number bigger", "amount.size", "xl");
    const colourKeys = colourRepairKeys(colour);

    const undo = await undoBySort(env, token, "p-u", "undo the colour change");

    expect(undo.setting?.changes.map(keyOf)).toEqual(colourKeys);
    const settings = latestSettings(env, "ben");
    expect(settings["amount.size"]).toBe("xl");
    for (const colourKey of colourKeys) {
      expect(Object.hasOwn(settings, colourKey)).toBe(false);
    }
  });

  it("a setting key's kind is the part after its last dot", () => {
    expect(settingKindOf("title.colour")).toBe("colour");
    expect(settingKindOf("topButtons.textColour")).toBe("colour");
    expect(settingKindOf("amount.size")).toBe("size");
    expect(settingKindOf("font.family")).toBe("font");
  });
});

describe("(d) X on a setting repair that was already placed takes its change back", () => {
  it("the change goes, the reply says so, and a later 'undo that' takes back the older repair", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "cara");
    const older = await settingRepair(env, token, "p-a", "make the number bigger", "amount.size", "xl");
    await settingRepair(env, token, "p-b", "make the background blue", "page.colour", "#1E4E8C");

    const cancelled = await cancelReport(env, token, "p-b");

    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.takenBack).toBe(true);
    expect(Object.hasOwn(latestSettings(env, "cara"), "page.colour")).toBe(false);
    const undo = await undoBySort(env, token, "p-u", "undo that");
    expect(undo.setting?.changes.map(keyOf)).toEqual(["amount.size"]);
    expect(reportRow(env, older.id).setting_undone_at).not.toBeNull();
    expect(Object.hasOwn(latestSettings(env, "cara"), "amount.size")).toBe(false);
  });

  it("X on an undo puts back what it undid, and that repair can be undone again", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "cara");
    const repair = await settingRepair(env, token, "p-a", "make the number bigger", "amount.size", "xl");
    await undoBySort(env, token, "p-u", "undo that");
    expect(Object.hasOwn(latestSettings(env, "cara"), "amount.size")).toBe(false);

    const cancelled = await cancelReport(env, token, "p-u");

    expect(cancelled.takenBack).toBe(true);
    expect(latestSettings(env, "cara")["amount.size"]).toBe("xl");
    expect(reportRow(env, repair.id).setting_undone_at).toBeNull();
  });
});

describe("(d) X during the sort's own undo is honoured", () => {
  it("the undo writes nothing and the repair stays not undone", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "dev");
    const repair = await settingRepair(env, token, "p-a", "make the number bigger", "amount.size", "xl");
    const opsBefore = env.DB.query("SELECT COUNT(*) AS n FROM ops WHERE user_id = 'dev'")[0].n;
    // X lands after the sort said undo, while the undo reads the copy (just before it writes)
    const bucket = env.BUNDLES as unknown as { get: (key: string) => Promise<unknown> };
    const originalGet = bucket.get.bind(bucket);
    let armed = false;
    async function getThenMaybeCancel(key: string) {
      if (armed && key.endsWith("current.json")) {
        armed = false;
        await cancelReport(env, token, "p-u");
      }
      return originalGet(key);
    }
    bucket.get = getThenMaybeCancel;
    async function armAfterSort() {
      armed = true;
    }
    beforeJevAnswers = armAfterSort;
    jevPlan.push({ lane: "undo", confidence: 0.95 });

    await postReport(env, token, "undo that", "p-u");

    expect(latestSettings(env, "dev")["amount.size"]).toBe("xl");
    expect(env.DB.query("SELECT COUNT(*) AS n FROM ops WHERE user_id = 'dev'")[0].n).toBe(opsBefore);
    expect(reportRow(env, repair.id).setting_undone_at).toBeNull();
  });
});

describe("(d) Undo compares by op, not just by value (ABA)", () => {
  it("a later repair that set the same value again is kept: the older repair's Undo changes nothing", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "eli");
    const first = await settingRepair(env, token, "p-a", "bigger", "amount.size", "xl");
    await settingRepair(env, token, "p-b", "smaller", "amount.size", "s");
    await settingRepair(env, token, "p-c", "bigger again", "amount.size", "xl");

    const response = await postUndo(env, token, first.id);

    expect(response.status).toBe(409);
    expect(latestSettings(env, "eli")["amount.size"]).toBe("xl");
  });

  it("an undo of the later repair in between does not block stepping back to the older one", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "eli");
    const first = await settingRepair(env, token, "p-a", "bigger", "amount.size", "l");
    const second = await settingRepair(env, token, "p-b", "even bigger", "amount.size", "xl");
    expect((await postUndo(env, token, second.id)).status).toBe(200);
    expect(latestSettings(env, "eli")["amount.size"]).toBe("l");

    const response = await postUndo(env, token, first.id);

    expect(response.status).toBe(200);
    expect(Object.hasOwn(latestSettings(env, "eli"), "amount.size")).toBe(false);
  });
});

/* ---------- (e) delete means hide: a jess command ---------- */

describe("(e) deleting or renaming one list of theirs is a jess command", () => {
  it("the words are placed without a model; removing lists as a whole is not one of them", () => {
    expect(isDeleteOrRenameOne("delete my groceries list")).toBe(true);
    expect(isDeleteOrRenameOne("Rename this list to Shopping")).toBe(true);
    expect(isDeleteOrRenameOne("Can you delete my dentist reminder?")).toBe(true);
    expect(isDeleteOrRenameOne("remove lists completely")).toBe(false);
    expect(isDeleteOrRenameOne("get rid of the settings")).toBe(false);
    expect(isDeleteOrRenameOne("hide the list title")).toBe(false);
    expect(isDeleteOrRenameOne("hide the date on this reminder")).toBe(false);
    expect(LANES.shell_cant).toContain("the settings, the lists");
  });

  it("POST /repairs: jess_command, no model call, no data-loss alert", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "fay");

    const reply = await postReport(env, token, "delete my groceries list", "p-del");

    expect(reply.lane).toBe("jess_command");
    expect(jevCalls).toBe(0);
    expect(reportRow(env, reply.id).data_loss_at).toBeNull();
    expect(env.DB.query("SELECT COUNT(*) AS n FROM repair_events WHERE alert = 'data_loss'")[0].n).toBe(0);
    expect(isDataLossComplaint("delete my groceries list")).toBe(false);
    expect(isDataLossComplaint("my reminders are gone")).toBe(true);
  });
});

/* ---------- (g) simple vague words pick a setting ---------- */

const PLAIN_INPUT: SortInput = {
  transcript: "make it pop",
  sidekickName: "Reminders",
  sidekickDescription: null,
  drawing: "no drawing",
  answer: null,
  settingLabels: ["Main colour (buttons and links)", "List title size"],
};

describe("(g) simple vague words pick a setting, steadily", () => {
  it("the words are recognised; words with a part or none at all are left to the models", () => {
    for (const words of ["make it pop", "bigger", "Make it lighter.", "make it blue", "make it darker", "even bigger"]) {
      expect(isSimpleVagueSetting(words)).toBe(true);
    }
    for (const words of ["make it", "make the title blue", "change this", "I hate this"]) {
      expect(isSimpleVagueSetting(words)).toBe(false);
    }
  });

  it("a question card the models picked becomes setting; other lanes stand; no catalogue, no change", () => {
    expect(laneAfterModels(PLAIN_INPUT, "ask_back")).toBe("setting");
    expect(laneAfterModels(PLAIN_INPUT, "code")).toBe("code");
    expect(laneAfterModels({ ...PLAIN_INPUT, settingLabels: [] }, "ask_back")).toBe("ask_back");
    expect(laneAfterModels({ ...PLAIN_INPUT, answer: "Bigger" }, "ask_back")).toBe("ask_back");
  });

  it("Jev unsure and Haiku asking back: setting", async () => {
    jevPlan.push({ lane: "ask_back", confidence: 0.55 });
    chatPlan.push(JSON.stringify({ lane: "ask_back", guesses: ["bigger"], options: [] }));
    const result = await sortRequest(PLAIN_INPUT, "key", plannedFetch);
    expect(result.lane).toBe("setting");
  });

  it("Jev sure of ask_back: setting, and no card options are written", async () => {
    jevPlan.push({ lane: "ask_back", confidence: 0.9 });
    const result = await sortRequest({ ...PLAIN_INPUT, transcript: "bigger" }, "key", plannedFetch);
    expect(result.lane).toBe("setting");
    expect(chatCalls).toBe(0);
  });
});

/* ---------- (h) a repair is one thread until published ---------- */

const LAST_TITLE_RED = { reportId: "r-1", words: "Make the list title red", lane: "setting", changes: ["List title colour"], minutesAgo: 1, undone: false };

describe("(h) follow-ups keep the thread", () => {
  it("'that's not what I asked for' after a setting change is its undo, with no model call", async () => {
    const input: SortInput = { ...PLAIN_INPUT, transcript: "that's not what I asked for", lastRepair: LAST_TITLE_RED };
    expect(ruleLane(input)).toBe("undo");
    expect(ruleLane({ ...input, transcript: "I liked it better before" })).toBe("undo");
    const result = await sortRequest(input, "key", plannedFetch);
    expect(result.lane).toBe("undo");
    expect(result.model).toBe(RULE_MODEL);
    expect(jevCalls).toBe(0);
  });

  it("rejection words that name something new, or with nothing to undo, are left to the models", () => {
    expect(isRejectionOfLast("no, make it blue")).toBe(false);
    expect(isRejectionOfLast("not the title, the date under it")).toBe(false);
    expect(ruleLane({ ...PLAIN_INPUT, transcript: "that's not what I asked for", lastRepair: null })).toBeNull();
    expect(ruleLane({ ...PLAIN_INPUT, transcript: "that's not what I asked for", lastRepair: { ...LAST_TITLE_RED, undone: true } })).toBeNull();
  });

  it("the models read the thread rules: moving a change, size words, rejection", () => {
    expect(FOLLOW_UP_RULE).toContain('"Not the title, the date under it"');
    expect(FOLLOW_UP_RULE).toContain("never the same change again");
    expect(LAST_CHANGE_RULE).toContain('"a bit smaller"');
    expect(LAST_CHANGE_RULE).toContain("not the page");
  });

  it("'even bigger' at the largest size: the phone hears it is already the biggest, nothing goes to code", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "gus");
    await settingRepair(env, token, "p-a", "make the number bigger", "amount.size", "xl");
    jevPlan.push({ lane: "setting", confidence: 0.95 });
    chatPlan.push(JSON.stringify({ asked: ["number bigger"], changes: [{ key: "amount.size", value: "xl" }], missing: [] }));

    const reply = await postReport(env, token, "even bigger", "p-b");

    expect(reply.lane).toBe("not_a_request");
    expect(reply.message).toBe(ALREADY_BIGGEST_TEXT);
    expect(reportRow(env, reply.id).status).toBe("received");
  });

  it("sizeLimitOf names the end of the sizes only when every change sits there", () => {
    const atLargest = [{ key: "title.size", label: "List title size", value: "xl" as const, previous: "xl" as const }];
    const atSmallest = [{ key: "title.size", label: "List title size", value: "s" as const, previous: "s" as const }];
    const middle = [{ key: "title.size", label: "List title size", value: "l" as const, previous: "l" as const }];
    expect(sizeLimitOf(REMINDERS_CATALOGUE, atLargest)).toBe("biggest");
    expect(sizeLimitOf(REMINDERS_CATALOGUE, atSmallest)).toBe("smallest");
    expect(sizeLimitOf(REMINDERS_CATALOGUE, middle)).toBeNull();
  });
});

/* ---------- (c) multi-part requests never drop a part silently ---------- */

function chatJson(content: unknown): Response {
  return jsonResponse({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { cost: 0 } });
}

const FIVE_PART_WORDS = "make the title red and bigger and bold, the circles green and the New Reminder button purple";

function settingRequest(words: string) {
  return { words, sidekickName: "Reminders", drawing: "no drawing", catalogue: REMINDERS_CATALOGUE, record: null };
}

describe("(c) the setting lane lists every asked change; one it can't do sends the whole request to code", () => {
  it("the prompt asks for the list of asked changes and what no setting does", () => {
    const prompt = buildSettingPrompt(settingRequest(FIVE_PART_WORDS));
    expect(prompt).toContain(EVERY_PART_RULE);
    expect(prompt).toContain('"asked"');
    expect(prompt).toContain('"missing"');
    expect(prompt).not.toContain("at most 3");
  });

  it("three of five asked changes mapped: not applied, up to code", async () => {
    async function threeOfFive() {
      return chatJson({
        asked: ["title red", "title bigger", "title bold", "circles green", "New Reminder button purple"],
        changes: [
          { key: "title.colour", value: "#E53935" },
          { key: "circles.colour", value: "#34C759" },
          { key: "newButton.colour", value: "#AF52DE" },
        ],
        missing: [],
      });
    }
    const mapping = await mapSetting(settingRequest(FIVE_PART_WORDS), "key", threeOfFive);
    expect(mapping.ok).toBe(false);
  });

  it("a part no setting does, named in missing: not applied", async () => {
    async function withMissing() {
      return chatJson({ asked: ["title red", "title bold"], changes: [{ key: "title.colour", value: "#E53935" }, { key: "text.weight", value: "bold" }], missing: ["title bold"] });
    }
    const mapping = await mapSetting(settingRequest("make the title red and bold"), "key", withMissing);
    expect(mapping.ok).toBe(false);
  });

  it("every asked part mapped: applied", async () => {
    async function allMapped() {
      return chatJson({ asked: ["title red", "title bigger"], changes: [{ key: "title.colour", value: "#E53935" }, { key: "title.size", value: "l" }], missing: [] });
    }
    const mapping = await mapSetting(settingRequest("make the title red and bigger"), "key", allMapped);
    expect(mapping.ok).toBe(true);
  });

  it("an answer without the asked list is checked as before", () => {
    const parts = readAskedParts({ choices: [{ message: { content: '{"changes": [{"key": "title.colour", "value": "#E53935"}]}' } }] });
    expect(parts.asked).toBeNull();
    expect(droppedPartsProblem(parts, [{ key: "title.colour", value: "#E53935" }])).toBeNull();
  });

  it("the code agent's instructions make a checklist of every asked change and check each before publishing", () => {
    for (const agent of ["repair", "reminders", "reminder-test", "hydration", "care-reminders", "money", "todo"]) {
      const text = readFileSync(new URL(`runner/agents/${agent}.md`, REPO_ROOT), "utf8");
      expect(text).toContain("## Every asked change (founder, 2026-11-28)");
      expect(text).toContain("check each line is done");
      expect(text).toContain("None is\ndropped silently");
    }
  });
});

/* ---------- (k) a roll back after the edit was live is reported ---------- */

function runnerHeaders(): Record<string, string> {
  return { Authorization: `Runner ${RUNNER_TOKEN}`, "content-type": "application/json" };
}

async function postStatus(env: TestEnv, reportId: string, body: Record<string, unknown>) {
  return app.request(`/repairs/${reportId}/status`, { method: "POST", headers: runnerHeaders(), body: JSON.stringify(body) }, env);
}

describe("(k) a roll back after deployed_live reaches the phone", () => {
  it("the live notice stays fixed, the failure after it says the edit could not be kept", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "hal");
    const reportId = "11111111-2222-4333-8444-555555555555";
    env.DB.execute(
      `INSERT INTO repair_reports (id, user_id, sidekick_id, kind, transcript, client_report_id, status, sort_status, lane, attempts, created_at, updated_at)
       VALUES (?, 'hal', 'hydration', 'change', 'add a weekly chart', 'p-live', 'running', 'sorted', 'code', 1, 'now', 'now')`,
      reportId,
    );
    expect((await postStatus(env, reportId, { status: "fix_ready" })).status).toBe(200);
    expect((await postStatus(env, reportId, { status: "deployed_live", summary: "Weekly chart added." })).status).toBe(200);
    expect((await postStatus(env, reportId, { status: "failed", reason: "rolled back: shield", rolledBack: true })).status).toBe(200);

    const response = await app.request("/repairs/notices", { headers: { Authorization: `Bearer ${token}` } }, env);
    const body = (await response.json()) as { notices: Array<Record<string, unknown>> };

    expect(body.notices.length).toBe(2);
    expect(body.notices[0]).toMatchObject({ clientReportId: "p-live", kind: "fixed", text: USER_RESULT_TEXT.fixed });
    expect(body.notices[1]).toMatchObject({ clientReportId: "p-live", kind: "couldnt_fix", rolledBack: true, text: ROLLED_BACK_TEXT });
  });

  it("a failure that never went live has no roll back mark", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "hal");
    const reportId = "11111111-2222-4333-8444-666666666666";
    env.DB.execute(
      `INSERT INTO repair_reports (id, user_id, sidekick_id, kind, transcript, client_report_id, status, sort_status, lane, attempts, created_at, updated_at)
       VALUES (?, 'hal', 'hydration', 'change', 'add a weekly chart', 'p-fail', 'running', 'sorted', 'code', 1, 'now', 'now')`,
      reportId,
    );
    expect((await postStatus(env, reportId, { status: "failed", reason: "check failed" })).status).toBe(200);

    const response = await app.request("/repairs/notices", { headers: { Authorization: `Bearer ${token}` } }, env);
    const body = (await response.json()) as { notices: Array<Record<string, unknown>> };

    expect(body.notices.length).toBe(1);
    expect(body.notices[0].kind).toBe("couldnt_fix");
    expect(body.notices[0].rolledBack).toBeUndefined();
    expect(body.notices[0].text).toBe(USER_RESULT_TEXT.couldnt_fix);
  });

  it("noticeKind reads a deployed_live event as fixed even after result_kind was overwritten", () => {
    expect(noticeKind("deployed_live", "couldnt_fix")).toBe("fixed");
    expect(noticeKind("failed", "couldnt_fix")).toBe("couldnt_fix");
    expect(noticeKind("failed", "already_there")).toBe("already_there");
  });
});
