// Behaviour settings feed the setting lane (founder, 2026-12-01; docs/PRODUCT.md section 2, "Plan
// additions, 2026-12-01: Make fills a made Sidekick in after it ships; settings are checked;
// behaviour settings": "They feed the setting lane, so those repairs need no code job"). A Sidekick
// Make built (the scaffold, as a Make build leaves it) runs as the person's own copy; "put new ones
// at the bottom" is mapped (Haiku stubbed) to its rows.order behaviour setting, written to
// settings:self with no runner job, and the copy's own logic then lists new items at the bottom.
// The lane's prompt says how it works as well as how it looks, and the sort tells Haiku that a
// listed setting doing it is the setting lane.
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../src/index";
import { BEHAVIOUR_SETTING_RULE, CHAT_URL, DECISIONS_URL, buildHaikuRequest } from "../src/repair-sort-model";
import { BEHAVIOUR_RULE, buildSettingPrompt } from "../src/repair-setting-model";
import { loadToolsScript } from "../scripts/bundle-tools.mjs";
import { scaffoldSidekick } from "../scripts/new-sidekick.mjs";
import { makeFakeR2 } from "./helpers/fake-r2";
import { makeMigratedD1 } from "./helpers/migrated-d1";

const SIDEKICK_ID = "shop-list-4c2d9e";
const PERSON = "priya";
const RUNNER_TOKEN = "runner-secret-for-tests";
const NOW = "2026-12-01T18:00:00.000Z";

// The made Sidekick as a build leaves it: the scaffold (its catalogue has rows.order)
const made = (function scaffoldMadeSidekick() {
  const outFolder = mkdtempSync(join(tmpdir(), "behaviour-lane-"));
  scaffoldSidekick({ sidekickId: SIDEKICK_ID, name: "Shop List", outFolder, madeOn: "2026-12-01" });
  return {
    manifestText: readFileSync(join(outFolder, "sidekick", "manifest.json"), "utf8"),
    toolsText: readFileSync(join(outFolder, "sidekick", "tools.js"), "utf8"),
  };
})();

function makeEnv() {
  const bundles = makeFakeR2({
    [`sidekicks/${SIDEKICK_ID}/users/${PERSON}/current.json`]: JSON.stringify({ version: "m1", scriptHashes: [] }),
    [`sidekicks/${SIDEKICK_ID}/users/${PERSON}/m1/manifest.json`]: made.manifestText,
  });
  return { DB: makeMigratedD1(), BUNDLES: bundles, REPAIR_RUNNER_TOKEN: RUNNER_TOKEN, OPENROUTER_API_KEY: "test-key" };
}

type TestEnv = ReturnType<typeof makeEnv>;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function addPerson(env: TestEnv): string {
  const token = `token-${PERSON}`;
  const farFuture = Date.now() + 60 * 60 * 1000;
  env.DB.execute("INSERT INTO users (id, name, created_at) VALUES (?, ?, 'now')", PERSON, "Priya");
  env.DB.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 'now', ?)", sha256Hex(token), PERSON, farFuture);
  env.DB.execute("INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, ?, 'now')", PERSON, SIDEKICK_ID);
  return token;
}

function latestSettings(env: TestEnv): Record<string, unknown> | null {
  const rows = env.DB.query("SELECT value FROM ops WHERE user_id = ? AND sidekick_id = ? AND key = 'settings:self' ORDER BY seq DESC LIMIT 1", PERSON, SIDEKICK_ID);
  return rows.length === 0 ? null : (JSON.parse(String(rows[0].value)) as Record<string, unknown>);
}

type Reply = { id: string; status: string; lane: string; message?: string; setting?: { changes: Array<{ key: string; label: string; value: unknown }> } };

async function postReport(env: TestEnv, token: string, transcript: string) {
  const form = new FormData();
  form.set("sidekickId", SIDEKICK_ID);
  form.set("kind", "change");
  form.set("transcript", transcript);
  const response = await app.request("/repairs", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form }, env);
  return { response, reply: (await response.json()) as Reply };
}

async function claimRepair(env: TestEnv) {
  const headers = { Authorization: `Runner ${RUNNER_TOKEN}`, "Content-Type": "application/json" };
  return app.request("/repairs/jobs/claim", { method: "POST", headers, body: JSON.stringify({ runnerId: "mac-mini" }) }, env);
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
}

// OpenRouter stand-in: Jev says lane setting; the setting call answers the planned mapping
let haikuAnswers: string[];
let chatPrompts: string[];
let fetchSpy: ReturnType<typeof vi.spyOn>;

function planFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const body = JSON.parse(String(init?.body)) as { messages?: Array<{ content: string }> };
  if (url === DECISIONS_URL) {
    return Promise.resolve(jsonResponse({ answers: { lane: { choice: "setting", confidence: 0.95 }, guess: { probabilities: {} } }, usage: { cost: 0.00003 } }));
  }
  if (url === CHAT_URL) {
    chatPrompts.push(String(body.messages?.[0]?.content));
    return Promise.resolve(jsonResponse({ choices: [{ message: { content: haikuAnswers.shift() ?? "" } }], usage: { cost: 0.0001 } }));
  }
  return Promise.reject(new Error(`unexpected fetch ${url}`));
}

beforeEach(function spyOnFetch() {
  haikuAnswers = [];
  chatPrompts = [];
  fetchSpy = vi.spyOn(globalThis, "fetch");
  fetchSpy.mockImplementation(planFetch);
});

afterEach(function restoreFetch() {
  fetchSpy.mockRestore();
});

function titlesWith(settingsValue: Record<string, unknown> | null): string[] {
  const loaded = loadToolsScript(made.toolsText);
  if (!("tools" in loaded)) {
    throw new Error(loaded.problem);
  }
  const logic = loaded.tools.logic;
  const records = [
    { key: "item:a", value: { $type: `${SIDEKICK_ID}.item`, name: "Older", createdAt: "2026-11-30T08:00:00.000Z" } },
    { key: "item:b", value: { $type: `${SIDEKICK_ID}.item`, name: "Newer", createdAt: "2026-12-01T08:00:00.000Z" } },
  ];
  if (settingsValue !== null) {
    records.push({ key: "settings:self", value: settingsValue as never });
  }
  const titles: string[] = [];
  for (const row of logic.view(records, NOW).rows) {
    titles.push(row.title);
  }
  return titles;
}

describe("a made Sidekick's behaviour setting through the setting lane (founder, 2026-12-01)", () => {
  it('"put new ones at the bottom" writes rows.order with no runner job, and the copy then lists new items last', async () => {
    const env = makeEnv();
    const token = addPerson(env);
    expect(titlesWith(null)).toEqual(["Newer", "Older"]);
    haikuAnswers.push('{"asked": ["new ones at the bottom"], "changes": [{"key": "rows.order", "value": "oldest"}], "missing": []}');

    const { response, reply } = await postReport(env, token, "put new ones at the bottom");

    expect(response.status).toBe(201);
    expect(reply.lane).toBe("setting");
    expect(reply.message).toBe("Changed");
    expect(reply.setting?.changes).toEqual([{ key: "rows.order", label: "Order of the list (newest first, oldest first or A to Z)", value: "oldest" }]);
    const stored = latestSettings(env);
    expect(stored).toEqual({ $type: `${SIDEKICK_ID}.settings`, "rows.order": "oldest" });
    expect(titlesWith(stored)).toEqual(["Older", "Newer"]);
    expect((await claimRepair(env)).status).toBe(204);
  });

  it('"put new ones at the top" after that sets it back to newest first', async () => {
    const env = makeEnv();
    const token = addPerson(env);
    env.DB.execute(
      "INSERT INTO ops (op_id, user_id, sidekick_id, key, value, deleted, client_time, received_at) VALUES ('phone-1', ?, ?, 'settings:self', ?, 0, 'then', 'then')",
      PERSON,
      SIDEKICK_ID,
      JSON.stringify({ $type: `${SIDEKICK_ID}.settings`, "rows.order": "oldest" }),
    );
    haikuAnswers.push('{"asked": ["new ones at the top"], "changes": [{"key": "rows.order", "value": "newest"}], "missing": []}');

    const { reply } = await postReport(env, token, "put new ones at the top");

    expect(reply.lane).toBe("setting");
    expect(latestSettings(env)?.["rows.order"]).toBe("newest");
    // The model saw the behaviour setting with its values and the value now, and the rule for it
    expect(chatPrompts[0]).toContain("- rows.order | Order of the list (newest first, oldest first or A to Z) | one of newest, oldest, az | now oldest");
    expect(chatPrompts[0]).toContain(BEHAVIOUR_RULE);
    expect(chatPrompts[0]).toContain("how it looks or how it works");
  });

  it("a value the setting does not offer is refused and goes to code, writing nothing", async () => {
    const env = makeEnv();
    const token = addPerson(env);
    haikuAnswers.push('{"asked": ["random order"], "changes": [{"key": "rows.order", "value": "random"}], "missing": []}');

    const { reply } = await postReport(env, token, "shuffle the list every time");

    expect(reply.lane).toBe("code");
    expect(latestSettings(env)).toBeNull();
  });

  it("the behaviour rule is sent only to a Sidekick with a choice setting; the sort tells Haiku a listed setting is the setting lane", () => {
    const catalogue = JSON.parse(made.manifestText).settings;
    const withChoice = buildSettingPrompt({ words: "new ones first", sidekickName: "Shop List", drawing: "nothing", catalogue, record: null });
    expect(withChoice).toContain(BEHAVIOUR_RULE);
    const looksOnly = { entries: catalogue.entries.filter(function isNotChoice(entry: { type: string }) {
      return entry.type !== "choice";
    }) };
    const withoutChoice = buildSettingPrompt({ words: "bigger", sidekickName: "Shop List", drawing: "nothing", catalogue: looksOnly, record: null });
    expect(withoutChoice).not.toContain(BEHAVIOUR_RULE);

    const input = { transcript: "put new ones at the top", sidekickName: "Shop List", sidekickDescription: null, drawing: "no drawing", answer: null };
    const withLabels = String((buildHaikuRequest({ ...input, settingLabels: ["Order of the list (newest first, oldest first or A to Z)"] }).messages as Array<{ content: string }>)[0].content);
    expect(withLabels).toContain(BEHAVIOUR_SETTING_RULE);
    const withoutLabels = String((buildHaikuRequest(input).messages as Array<{ content: string }>)[0].content);
    expect(withoutLabels).not.toContain(BEHAVIOUR_SETTING_RULE);
  });
});
