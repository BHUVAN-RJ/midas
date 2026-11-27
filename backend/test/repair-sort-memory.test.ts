import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../src/index";
import {
  ANSWER_WINDOW_MS,
  CANT_UNDO_TEXT,
  NOT_A_REQUEST_TEXT,
  agentQuestionFrom,
  isDataLossComplaint,
  questionFor,
  repairContextOf,
} from "../src/repair-sort";
import { BASE_LANE_IDS, CHAT_URL, DECISIONS_URL, LANES, VAGUE_WORDS_RULE, buildHaikuRequest, buildJevRequest, stateText } from "../src/repair-sort-model";
import type { SortInput } from "../src/repair-sort-model";
import { makeFakeR2 } from "./helpers/fake-r2";
import { makeMigratedD1 } from "./helpers/migrated-d1";

// Repair fixes from build 46 testing (founder, 2026-11-26; decisions e, f, i, j in docs/PRODUCT.md,
// committed as e9e4029): the sort knows the last repair on this Sidekick (10 minutes) and "undo that"
// takes it back; dislike asks back; alarms per reminder are jess commands; options are text only;
// the server sends the card's expiry and a late answer becomes a code request; placed rows get a
// final status; a data-loss complaint alerts the founder; POST /repairs stores what was circled,
// light or dark, and the page's colours. OpenRouter is a stand-in (globalThis.fetch spied).

const RUNNER_TOKEN = "runner-secret-for-tests";
const HYDRATION_MANIFEST = readFileSync(new URL("../../sidekicks/hydration/manifest.json", import.meta.url), "utf8");
const STROKES = JSON.stringify([[[150, 300, 0], [250, 400, 50]]]);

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

type Extra = Record<string, string>;

function makeForm(transcript: string, clientReportId: string, extra: Extra = {}): FormData {
  const form = new FormData();
  form.set("sidekickId", "hydration");
  form.set("kind", "change");
  form.set("transcript", transcript);
  form.set("strokes", STROKES);
  form.set("clientReportId", clientReportId);
  for (const [name, value] of Object.entries(extra)) {
    form.set(name, value);
  }
  return form;
}

type Option = { id: string; label: string; icon: string };
type Reply = {
  id: string;
  status: string;
  lane: string;
  message?: string;
  question?: { text: string; options: Option[] };
  setting?: { changes: Array<{ key: string; label: string; value: unknown }> };
  changed?: Array<{ key: string; label: string }>;
  expiresAt?: string;
};

async function postReport(env: TestEnv, token: string, transcript: string, clientReportId: string, extra: Extra = {}) {
  const response = await app.request("/repairs", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: makeForm(transcript, clientReportId, extra) }, env);
  const reply = (await response.json()) as Reply;
  return { response, reply };
}

async function getLane(env: TestEnv, token: string, clientReportId: string) {
  const response = await app.request(`/repairs/lanes/${clientReportId}`, { headers: { Authorization: `Bearer ${token}` } }, env);
  return (await response.json()) as Reply & { sortStatus: string };
}

async function postAnswer(env: TestEnv, token: string, reportId: string, body: Record<string, unknown>) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  return app.request(`/repairs/${reportId}/answer`, { method: "POST", headers, body: JSON.stringify(body) }, env);
}

function reportRow(env: TestEnv, reportId: string): Record<string, unknown> {
  return env.DB.query("SELECT * FROM repair_reports WHERE id = ?", reportId)[0];
}

function latestSettings(env: TestEnv, userId: string): Record<string, unknown> | null {
  const rows = env.DB.query("SELECT value FROM ops WHERE user_id = ? AND key = 'settings:self' ORDER BY seq DESC LIMIT 1", userId);
  return rows.length === 0 ? null : (JSON.parse(String(rows[0].value)) as Record<string, unknown>);
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

// Each Jev call takes the next planned lane; each chat call the next planned answer. Every body sent
// is kept so a test can read what the models were told.
type JevPlan = { lane: string; confidence: number };
let jevPlan: JevPlan[];
let chatPlan: string[];
let jevBodies: Array<Record<string, unknown>>;
let chatPrompts: string[];
let fetchSpy: ReturnType<typeof vi.spyOn>;

function planFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
  if (url === DECISIONS_URL) {
    jevBodies.push(body);
    const next = jevPlan.shift();
    if (next === undefined) {
      return Promise.resolve(jsonResponse({ error: { message: "no plan" } }, 500));
    }
    return Promise.resolve(jsonResponse({ answers: { lane: { choice: next.lane, confidence: next.confidence }, guess: { probabilities: {} } }, usage: { cost: 0.00003 } }));
  }
  if (url === CHAT_URL) {
    const messages = body.messages as Array<{ content: string }>;
    chatPrompts.push(String(messages[0].content));
    const content = chatPlan.shift() ?? "";
    return Promise.resolve(jsonResponse({ choices: [{ message: { content } }], usage: { cost: 0.0001 } }));
  }
  return Promise.reject(new Error(`unexpected fetch ${url}`));
}

beforeEach(function spyOnFetch() {
  jevPlan = [];
  chatPlan = [];
  jevBodies = [];
  chatPrompts = [];
  fetchSpy = vi.spyOn(globalThis, "fetch");
  fetchSpy.mockImplementation(planFetch);
});

afterEach(function restoreFetch() {
  fetchSpy.mockRestore();
  vi.useRealTimers();
});

function laneCriteriaOf(body: Record<string, unknown>): Record<string, string> {
  const questions = body.questions as { lane: { criteria: Record<string, string> } };
  return questions.lane.criteria;
}

// A setting repair that makes today's amount extra large (no earlier value: Undo removes the key)
async function biggerAmount(env: TestEnv, token: string, clientReportId: string): Promise<Reply> {
  jevPlan.push({ lane: "setting", confidence: 0.95 });
  chatPlan.push('{"changes": [{"key": "amount.size", "value": "xl"}]}');
  const { reply } = await postReport(env, token, "make the number bigger", clientReportId);
  expect(reply.lane).toBe("setting");
  return reply;
}

describe("the sort knows the last repair here (decision e)", () => {
  it("a follow-up's sort reads the last repair, is offered undo, and the setting lane hears what it changed", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    const first = await biggerAmount(env, token, "phone-1");
    jevPlan.push({ lane: "setting", confidence: 0.95 });
    chatPlan.push('{"changes": [{"key": "amount.size", "value": "xl"}]}');

    await postReport(env, token, "even bigger", "phone-2");

    const state = String(jevBodies[1].state);
    expect(state).toContain('Their last repair here, 0 min ago: "make the number bigger" (setting, changed ');
    expect(Object.keys(laneCriteriaOf(jevBodies[1]))).toContain("undo");
    expect(chatPrompts[1]).toContain('Their last repair here (0 min ago) said "make the number bigger" and changed:');
    expect(first.changed?.length).toBe(1);
  });

  it("with no repair in the last 10 minutes the state and the lanes are the benchmarked ones", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    await biggerAmount(env, token, "phone-1");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    jevPlan.push({ lane: "code", confidence: 0.95 });

    await postReport(env, token, "add a weekly chart", "phone-2");

    expect(String(jevBodies[1].state)).not.toContain("last repair");
    expect(Object.keys(laneCriteriaOf(jevBodies[1]))).toEqual([...BASE_LANE_IDS]);
  });

  it('"undo that" takes back the last setting repair: lane undo, Undone, the old value back, a placed row', async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    const first = await biggerAmount(env, token, "phone-1");
    expect(latestSettings(env, "amogh")?.["amount.size"]).toBe("xl");
    jevPlan.push({ lane: "undo", confidence: 0.95 });

    const { reply } = await postReport(env, token, "undo that", "phone-2");

    expect(reply.lane).toBe("undo");
    expect(reply.message).toBe("Undone");
    expect(reply.changed).toEqual([{ key: "amount.size", label: first.setting?.changes[0].label }]);
    expect(latestSettings(env, "amogh")?.["amount.size"]).toBeUndefined();
    expect(reportRow(env, first.id).setting_undone_at).not.toBeNull();
    const row = reportRow(env, reply.id);
    expect(row.lane).toBe("setting");
    expect(row.undo_of).toBe(first.id);
    expect(row.final_status).toBe("placed");
    const lane = await getLane(env, token, "phone-2");
    expect(lane.lane).toBe("undo");
    expect(lane.message).toBe("Undone");
    expect(lane.changed).toEqual([{ key: "amount.size", label: first.setting?.changes[0].label }]);
  });

  it('"undo that" after a code repair says it cannot, and writes nothing', async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    jevPlan.push({ lane: "code", confidence: 0.95 });
    await postReport(env, token, "add a weekly chart", "phone-1");
    jevPlan.push({ lane: "undo", confidence: 0.95 });

    const { reply } = await postReport(env, token, "undo that", "phone-2");

    expect(reply.lane).toBe("not_a_request");
    expect(reply.message).toBe(CANT_UNDO_TEXT);
    expect(latestSettings(env, "amogh")).toBeNull();
    expect(reportRow(env, reply.id).undo_of).toBeNull();
  });
});

describe("the lanes after build 46 testing (decision f, the review)", () => {
  it("dislike asks back, cut-off words are not a request, alarms are jess commands, the widget is code, core parts stay", () => {
    expect(LANES.ask_back).toContain('"I hate this"');
    expect(LANES.ask_back).toContain('"this is ugly"');
    expect(LANES.not_a_request).not.toContain("insult");
    expect(LANES.not_a_request).toContain('"Can you"');
    expect(LANES.shell_cant).not.toContain("Time Sensitive");
    expect(LANES.shell_cant).toContain("the settings, the lists");
    expect(LANES.jess_command).toContain("alarm or Time Sensitive");
    expect(LANES.code).toContain("widget");
    expect(LANES.setting).toContain("Never the widget");
    expect(VAGUE_WORDS_RULE).toContain('"I hate this", "this is ugly"');
    expect(VAGUE_WORDS_RULE).toContain('"change the widget to blue") is code');
  });

  it("Jev and Haiku read the new wording, and the follow-up rule only with a last repair", () => {
    const input: SortInput = { transcript: "even bigger", sidekickName: "Water", sidekickDescription: null, drawing: "no drawing", answer: null };
    expect(laneCriteriaOf(buildJevRequest(input))).toEqual(LANES);
    const plain = String((buildHaikuRequest(input).messages as Array<{ content: string }>)[0].content);
    expect(plain).toContain(`- ask_back: ${LANES.ask_back}`);
    expect(plain).not.toContain("- undo:");
    const lastRepair = { reportId: "r1", words: "make the title bigger", lane: "setting", changes: ["Title size"], minutesAgo: 3, undone: false };
    const followUp = String((buildHaikuRequest({ ...input, lastRepair }).messages as Array<{ content: string }>)[0].content);
    expect(followUp).toContain("- undo: ");
    expect(followUp).toContain('"even bigger"');
    expect(followUp).toContain('Their last repair here, 3 min ago: "make the title bigger" (setting, changed Title size)');
  });
});

describe("question options are text only (decision i)", () => {
  it("Haiku's options, the fixed ones and the agent's carry an empty icon", () => {
    const written = questionFor([], [{ label: "Red Title", kind: "other_colour" }, { label: "Smaller Rows", kind: "smaller" }]);
    const fixed = questionFor(["bigger"], []);
    const asked = agentQuestionFrom({ question: "What should move?", options: [{ label: "Drag to Reorder", kind: "move" }, "Move the New Button"] });
    const all = [...written.options, ...fixed.options, ...(asked?.options ?? [])];
    expect(all.length).toBe(7);
    for (const option of all) {
      expect(option.icon).toBe("");
    }
  });
});

async function askedCard(env: TestEnv, token: string, clientReportId: string): Promise<Reply> {
  jevPlan.push({ lane: "ask_back", confidence: 0.9 });
  const { reply } = await postReport(env, token, "change this", clientReportId);
  expect(reply.lane).toBe("ask_back");
  return reply;
}

describe("the card's expiry is the server's, and a late answer is not lost (decision j)", () => {
  it("the reply and the lane route say when the card expires", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    const before = Date.now();
    const asked = await askedCard(env, token, "phone-q");

    const lane = await getLane(env, token, "phone-q");

    const askedAt = Date.parse(String(reportRow(env, asked.id).sort_asked_at));
    expect(lane.expiresAt).toBe(new Date(askedAt + ANSWER_WINDOW_MS).toISOString());
    expect(asked.expiresAt).toBe(lane.expiresAt);
    expect(Date.parse(String(lane.expiresAt))).toBeGreaterThanOrEqual(before + ANSWER_WINDOW_MS);
  });

  it("an answer after expiry becomes a code request with the answer, queued with the founder's event", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    const asked = await askedCard(env, token, "phone-q");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + ANSWER_WINDOW_MS + 1000);

    const response = await postAnswer(env, token, asked.id, { optionId: "bigger" });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ lane: "code" });
    const row = reportRow(env, asked.id);
    expect(row.status).toBe("queued");
    expect(row.lane).toBe("code");
    expect(row.sort_answer).toBe("Bigger");
    const events = env.DB.query("SELECT kind FROM repair_events WHERE report_id = ? AND audience = 'founder'", asked.id);
    expect(events).toEqual([{ kind: "request_received" }]);
    expect((await postAnswer(env, token, asked.id, { optionId: "bigger" })).status).toBe(409);
  });

  it("a cancelled card still refuses a late answer", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    const asked = await askedCard(env, token, "phone-q");
    const cancel = await app.request("/repairs/phone-q/cancel", { method: "POST", headers: { Authorization: `Bearer ${token}` } }, env);
    expect(cancel.status).toBe(200);

    const response = await postAnswer(env, token, asked.id, { optionId: "bigger" });

    expect(response.status).toBe(410);
    expect(reportRow(env, asked.id).status).toBe("failed");
  });
});

describe("placed rows get a final status (review item 22)", () => {
  it("lanes done without a job are placed; a code job and a waiting card are not", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    const setting = await biggerAmount(env, token, "phone-s");
    jevPlan.push({ lane: "not_a_request", confidence: 0.95 });
    const chat = await postReport(env, token, "how are you", "phone-n");
    jevPlan.push({ lane: "shell_cant", confidence: 0.95 });
    const cant = await postReport(env, token, "use the gyroscope", "phone-c");
    jevPlan.push({ lane: "jess_command", confidence: 0.95 });
    const jess = await postReport(env, token, "log a glass of water", "phone-j");
    jevPlan.push({ lane: "code", confidence: 0.95 });
    const code = await postReport(env, token, "add a weekly chart", "phone-k");
    const asked = await askedCard(env, token, "phone-q");

    expect(chat.reply.message).toBe(NOT_A_REQUEST_TEXT);
    for (const reportId of [setting.id, chat.reply.id, cant.reply.id, jess.reply.id]) {
      expect(reportRow(env, reportId).final_status).toBe("placed");
    }
    expect(reportRow(env, code.reply.id).final_status).toBeNull();
    expect(reportRow(env, code.reply.id).status).toBe("queued");
    expect(reportRow(env, asked.id).final_status).toBeNull();
  });

  it("an answered card that lands in a lane without a job is placed", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    const asked = await askedCard(env, token, "phone-q");
    jevPlan.push({ lane: "setting", confidence: 0.95 });
    chatPlan.push('{"changes": [{"key": "amount.size", "value": "xl"}]}');

    const response = await postAnswer(env, token, asked.id, { optionId: "bigger" });

    expect(response.status).toBe(200);
    expect(reportRow(env, asked.id).final_status).toBe("placed");
  });
});

describe("a data-loss complaint alerts the founder (decision j)", () => {
  it("reads data-loss words and leaves ordinary requests alone", () => {
    for (const words of ["my reminders are gone", "You deleted my stuff", "where did my lists go", "all my water logs disappeared", "everything is missing"]) {
      expect(isDataLossComplaint(words), words).toBe(true);
    }
    for (const words of ["delete my reminders", "make the title bigger", "hide the done reminders", "I hate this", "add milk to my list"]) {
      expect(isDataLossComplaint(words), words).toBe(false);
    }
  });

  it("flags the report, lists one founder alert for the runner, and still handles the request", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    jevPlan.push({ lane: "code", confidence: 0.9 });

    const { reply } = await postReport(env, token, "my reminders are gone", "phone-d");

    expect(reply.lane).toBe("code");
    expect(reportRow(env, reply.id).data_loss_at).not.toBeNull();
    const runnerHeaders = { Authorization: `Runner ${RUNNER_TOKEN}` };
    const listed = (await (await app.request("/repairs/alerts", { headers: runnerHeaders }, env)).json()) as { alerts: Array<Record<string, unknown>> };
    expect(listed.alerts.length).toBe(1);
    expect(listed.alerts[0]).toMatchObject({ reportId: reply.id, alert: "data_loss", sidekickId: "hydration", userId: "amogh", words: "my reminders are gone" });
    const requestEvents = env.DB.query("SELECT id FROM repair_events WHERE report_id = ? AND kind = 'request_received' AND alert IS NULL", reply.id);
    expect(requestEvents.length).toBe(1);
    const delivered = await app.request(`/repairs/events/${String(listed.alerts[0].id)}/delivered`, { method: "POST", headers: runnerHeaders }, env);
    expect(delivered.status).toBe(204);
    const after = (await (await app.request("/repairs/alerts", { headers: runnerHeaders }, env)).json()) as { alerts: unknown[] };
    expect(after.alerts).toEqual([]);
    const asUser = await app.request("/repairs/alerts", { headers: { Authorization: `Bearer ${token}` } }, env);
    expect(asUser.status).toBe(401);
  });

  it("an ordinary request makes no alert", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    jevPlan.push({ lane: "code", confidence: 0.9 });

    const { reply } = await postReport(env, token, "add a weekly chart", "phone-k");

    expect(reportRow(env, reply.id).data_loss_at).toBeNull();
    expect(env.DB.query("SELECT id FROM repair_events WHERE alert IS NOT NULL").length).toBe(0);
  });
});

describe("POST /repairs stores what was circled, light or dark, and the page's colours (shared contract)", () => {
  it("stores the three fields, cleaned, and the sort reads what was circled", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    jevPlan.push({ lane: "code", confidence: 0.9 });
    const circled = [{ text: "Today  1,250 ml", tag: "amount", settingKeys: ["amount.size", "amount.colour", "bad key!"] }, { nonsense: 1 }];
    const colours = { "amount.colour": "#1e6fd9", "page.colour": "not a colour" };

    const { reply } = await postReport(env, token, "make this pop", "phone-c", { circled: JSON.stringify(circled), appearance: "dark", currentColours: JSON.stringify(colours) });

    const context = await repairContextOf(env.DB as unknown as D1Database, reply.id);
    expect(context).toEqual({
      circled: [{ text: "Today 1,250 ml", tag: "amount", settingKeys: ["amount.size", "amount.colour"] }],
      appearance: "dark",
      currentColours: { "amount.colour": "#1E6FD9" },
    });
    expect(String(jevBodies[0].state)).toContain('Under the circle: "Today 1,250 ml" (amount).');
  });

  it("a report without them, or with malformed ones, is stored as before", async () => {
    const env = makeEnv();
    const token = addSignedInUser(env, "amogh");
    jevPlan.push({ lane: "code", confidence: 0.9 }, { lane: "code", confidence: 0.9 });

    const plain = await postReport(env, token, "add a chart", "phone-p");
    const broken = await postReport(env, token, "add a chart", "phone-b", { circled: "{not json", appearance: "purple", currentColours: "[1,2]" });

    expect(plain.response.status).toBe(201);
    expect(broken.response.status).toBe(201);
    const empty = { circled: [], appearance: null, currentColours: {} };
    expect(await repairContextOf(env.DB as unknown as D1Database, plain.reply.id)).toEqual(empty);
    expect(await repairContextOf(env.DB as unknown as D1Database, broken.reply.id)).toEqual(empty);
    const input: SortInput = { transcript: "add a chart", sidekickName: "Water", sidekickDescription: null, drawing: "no drawing", answer: null, circled: [] };
    expect(stateText(input)).not.toContain("Under the circle");
  });
});
