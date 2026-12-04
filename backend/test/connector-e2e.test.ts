// First: lets Node load the OAuth library outside the Workers runtime
import "./helpers/cloudflare-workers-stub";
import { createHash, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { registerMcpHandler } from "../src/connector-oauth";
import { realSidekickObjects } from "./helpers/connector-fixtures";
import { makeFakeKv } from "./helpers/fake-kv";
import { makeFakeR2 } from "./helpers/fake-r2";
import { makeMigratedD1 } from "./helpers/migrated-d1";
import { rpcMessage, toolAnswer } from "./helpers/mcp-client";
import { makeSoftAuthenticator } from "./helpers/soft-authenticator";
import { newTestQuickJsRunner } from "./helpers/vm-tool-runner";

// Sidekicks in Claude end to end (founder, 2026-12-03; docs/PRODUCT.md "Plan additions, 2026-12-03:
// Sidekicks in Claude, a remote MCP connector"): Claude registers, the person signs in with their
// passkey and taps Allow, Claude gets a token, lists the tools at /mcp, adds a reminder with
// run_action, and the phone pulls the new reminder from /sync/pull. Everything goes through the
// Worker's own fetch, so the wiring in index.ts (OAuth provider -> grant check -> connector-mcp.ts
// -> connector-run.ts -> the QuickJS runner) is what runs. Only the wasm loading differs: Node
// cannot import a .wasm file, so createToolRunner hands out a QuickJS runner that reads it from disk.

const testRunner = newTestQuickJsRunner();

function testRunnerFactory() {
  return testRunner;
}

async function withDiskQuickJs(importOriginal: () => Promise<typeof import("../src/tool-runner")>) {
  const original = await importOriginal();
  return { ...original, createToolRunner: vi.fn(testRunnerFactory) };
}

vi.mock("../src/tool-runner", withDiskQuickJs);

const HOST = "midas-api-staging.midas-backend.workers.dev";
const ORIGIN = `https://${HOST}`;
const RESOURCE = `${ORIGIN}/mcp`;
const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";

type TestContext = ExecutionContext & { pending: Promise<unknown>[] };

function makeContext(): TestContext {
  const pending: Promise<unknown>[] = [];
  function waitUntil(promise: Promise<unknown>) {
    pending.push(promise);
  }
  function passThroughOnException() {}
  return { waitUntil, passThroughOnException, pending, props: {} } as unknown as TestContext;
}

function makeEnv() {
  return {
    DB: makeMigratedD1(),
    BUNDLES: makeFakeR2(realSidekickObjects("reminders")),
    FILES: makeFakeR2(),
    OAUTH_KV: makeFakeKv(),
    RP_ID: HOST,
    CONNECTOR: "on",
    MCP_RESOURCE: RESOURCE,
    TOOL_RUNNER: "quickjs",
  };
}

type TestEnv = ReturnType<typeof makeEnv>;

type CallOptions = { method?: string; headers?: Record<string, string>; json?: unknown; form?: Record<string, string> };

async function call(env: TestEnv, path: string, options: CallOptions = {}): Promise<Response> {
  const headers = new Headers(options.headers ?? {});
  let body: string | undefined = undefined;
  if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.json);
  }
  if (options.form !== undefined) {
    headers.set("Content-Type", "application/x-www-form-urlencoded");
    body = new URLSearchParams(options.form).toString();
  }
  const method = options.method ?? (body === undefined ? "GET" : "POST");
  const request = new Request(`${ORIGIN}${path}`, { method, headers, body });
  const context = makeContext();
  const response = await worker.fetch(request, env as never, context);
  await Promise.allSettled(context.pending);
  return response;
}

/* ---------- The person, with a passkey ---------- */

type Person = { userId: string; token: string; authenticator: Awaited<ReturnType<typeof makeSoftAuthenticator>> };

async function signUp(env: TestEnv, name: string): Promise<Person> {
  const authenticator = await makeSoftAuthenticator({ rpId: HOST, origin: ORIGIN });
  const optionsResponse = await call(env, "/auth/register/options", { json: { name } });
  const optionsReply = (await optionsResponse.json()) as { challengeId: string; options: { challenge: string; user: { id: string } } };
  const credential = await authenticator.register(optionsReply.options);
  const verifyResponse = await call(env, "/auth/register/verify", { json: { challengeId: optionsReply.challengeId, credential } });
  expect(verifyResponse.status).toBe(200);
  const session = (await verifyResponse.json()) as { token: string; user: { id: string } };
  return { userId: session.user.id, token: session.token, authenticator };
}

/* ---------- Claude's side of OAuth ---------- */

function pkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challengeDigest = createHash("sha256").update(verifier).digest();
  return { verifier, challenge: challengeDigest.toString("base64url") };
}

async function registerClaude(env: TestEnv): Promise<string> {
  const response = await call(env, "/oauth/register", {
    json: {
      client_name: "Claude",
      redirect_uris: [CLAUDE_CALLBACK],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  });
  expect(response.status).toBe(201);
  const client = (await response.json()) as { client_id: string };
  return client.client_id;
}

function pageHandleOf(html: string): string {
  const match = html.match(/<script type="application\/json" id="page-state">([^<]*)<\/script>/);
  expect(match).not.toBeNull();
  const pageState = JSON.parse((match as RegExpMatchArray)[1]) as { handle: unknown };
  return String(pageState.handle);
}

// Register Claude, open the Allow page, sign in with the passkey, Allow, exchange the code
async function connectClaude(env: TestEnv, person: Person): Promise<string> {
  const clientId = await registerClaude(env);
  const pkce = pkcePair();
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CLAUDE_CALLBACK,
    scope: "sidekicks offline_access",
    state: "state-1",
    code_challenge: pkce.challenge,
    code_challenge_method: "S256",
    resource: RESOURCE,
  });
  const pageResponse = await call(env, `/oauth/authorize?${query.toString()}`);
  expect(pageResponse.status).toBe(200);
  const handle = pageHandleOf(await pageResponse.text());
  const setCookie = pageResponse.headers.get("Set-Cookie") ?? "";
  const cookie = setCookie.split(";")[0];

  const passkeyOptionsResponse = await call(env, "/oauth/authorize/passkey/options", { json: {} });
  expect(passkeyOptionsResponse.status).toBe(200);
  const passkeyOptions = (await passkeyOptionsResponse.json()) as { challengeId: string; options: { challenge: string } };
  const credential = await person.authenticator.assert(passkeyOptions.options);

  const allowResponse = await call(env, "/oauth/authorize/allow", {
    headers: { Cookie: cookie },
    json: { handle, challengeId: passkeyOptions.challengeId, credential },
  });
  expect(allowResponse.status).toBe(200);
  const allowed = (await allowResponse.json()) as { redirectTo: string };
  const code = new URL(allowed.redirectTo).searchParams.get("code") ?? "";

  const tokenResponse = await call(env, "/oauth/token", {
    form: { grant_type: "authorization_code", code, redirect_uri: CLAUDE_CALLBACK, client_id: clientId, code_verifier: pkce.verifier, resource: RESOURCE },
  });
  expect(tokenResponse.status).toBe(200);
  const tokens = (await tokenResponse.json()) as { access_token: string };
  return tokens.access_token;
}

/* ---------- Claude's side of MCP ---------- */

let nextRpcId = 1;

async function callMcp(env: TestEnv, accessToken: string, method: string, params: Record<string, unknown>): Promise<Response> {
  const rpcId = nextRpcId;
  nextRpcId += 1;
  return call(env, "/mcp", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
      // The Workers runtime always sets Host; Node's Request does not, and the handler checks it
      Host: HOST,
    },
    json: { jsonrpc: "2.0", id: rpcId, method, params },
  });
}

function toolNameOf(tool: { name: string }): string {
  return tool.name;
}

type PulledOp = { opId: string; sidekickId: string; key: string; value: Record<string, unknown> | null };

function isReminderItem(op: PulledOp): boolean {
  return op.sidekickId === "reminders" && op.value !== null && op.value.$type === "reminders.item";
}

beforeEach(function useTheRealMcpHandler() {
  // Another test file may leave a stand-in registered; index.ts registers connector-mcp.ts only
  // when none is
  registerMcpHandler(null);
});

describe("Sidekicks in Claude, end to end through the Worker", () => {
  it("Claude connects with the passkey, lists the tools, adds a reminder, and the phone pulls it", async () => {
    const env = makeEnv();
    // Sign-up assigns every built Sidekick, Reminders included
    const person = await signUp(env, "Priya");
    const accessToken = await connectClaude(env, person);

    const listResponse = await callMcp(env, accessToken, "tools/list", {});
    expect(listResponse.status).toBe(200);
    const listMessage = await rpcMessage(listResponse);
    const listedTools = listMessage.result.tools as Array<{ name: string }>;
    const toolNames = listedTools.map(toolNameOf);
    toolNames.sort();
    expect(toolNames).toEqual(["describe_sidekick", "list_sidekicks", "run_action"]);

    const runResponse = await callMcp(env, accessToken, "tools/call", {
      name: "run_action",
      arguments: {
        sidekick: "reminders",
        action: "reminders.add",
        input: { title: "Buy milk", notes: null, list: null, when: null, reminderType: null },
        timeZone: "America/Los_Angeles",
      },
    });
    expect(runResponse.status).toBe(200);
    const answer = await toolAnswer(runResponse);
    expect(answer.isError).toBe(false);
    const done = JSON.parse(answer.text) as { done: boolean; text: string; changed: number };
    expect(done.done).toBe(true);
    expect(done.changed).toBe(1);
    expect(done.text).toContain("Buy milk");

    const pullResponse = await call(env, "/sync/pull?after=0", { headers: { Authorization: `Bearer ${person.token}` } });
    expect(pullResponse.status).toBe(200);
    const pulled = (await pullResponse.json()) as { ops: PulledOp[] };
    const reminders = pulled.ops.filter(isReminderItem);
    expect(reminders.length).toBe(1);
    expect(reminders[0].opId).toMatch(/^mcp-/);
    expect(reminders[0].value?.title).toBe("Buy milk");
    // The real handler ran in QuickJS with the person's zone, as the phone's JavaScriptCore would
    expect(reminders[0].value?.timeZone).toBe("America/Los_Angeles");
  });

  it("a reminder added with one person's token reaches only that person's phone", async () => {
    const env = makeEnv();
    const priya = await signUp(env, "Priya");
    const sam = await signUp(env, "Sam");
    const samToken = await connectClaude(env, sam);

    const runResponse = await callMcp(env, samToken, "tools/call", {
      name: "run_action",
      arguments: { sidekick: "reminders", action: "reminders.add", input: { title: "Sam's errand", notes: null, list: null, when: null, reminderType: null } },
    });
    const answer = await toolAnswer(runResponse);
    expect(answer.isError).toBe(false);

    const samPull = await call(env, "/sync/pull?after=0", { headers: { Authorization: `Bearer ${sam.token}` } });
    const samPulled = (await samPull.json()) as { ops: PulledOp[] };
    const samReminders = samPulled.ops.filter(isReminderItem);
    expect(samReminders.length).toBe(1);

    const priyaPull = await call(env, "/sync/pull?after=0", { headers: { Authorization: `Bearer ${priya.token}` } });
    const priyaPulled = (await priyaPull.json()) as { ops: PulledOp[] };
    const priyaReminders = priyaPulled.ops.filter(isReminderItem);
    expect(priyaReminders).toEqual([]);
  });
});
