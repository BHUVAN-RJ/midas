// First: lets Node load the OAuth library outside the Workers runtime
import "./helpers/cloudflare-workers-stub";
import { createHash, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import worker from "../src/index";
import { registerMcpHandler } from "../src/connector-oauth";
import type { ConnectorProps } from "../src/connector-oauth";
import { CLAUDE_CONNECTOR_LINES, CLAUDE_WHO_SEES_LINE, PRIVACY_PAGE } from "../src/public-pages";
import { makeFakeKv } from "./helpers/fake-kv";
import { rpcMessage } from "./helpers/mcp-client";
import { makeMigratedD1 } from "./helpers/migrated-d1";
import { makeSoftAuthenticator } from "./helpers/soft-authenticator";

// Sidekicks in Claude, task A (founder, 2026-12-03; docs/PRODUCT.md "Plan additions, 2026-12-03:
// Sidekicks in Claude, a remote MCP connector"): OAuth with the Midas passkey, one Allow for every
// Sidekick, Disconnect and Delete Account cut Claude off at once, and nothing changes while the
// connector is off.

const HOST = "midas-api-staging.midas-backend.workers.dev";
const ORIGIN = `https://${HOST}`;
const RESOURCE = `${ORIGIN}/mcp`;
const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const DELETION_TOKEN = "deletion-secret";

type TestContext = ExecutionContext & { props?: unknown; pending: Promise<unknown>[] };

function makeContext(): TestContext {
  const pending: Promise<unknown>[] = [];
  function waitUntil(promise: Promise<unknown>) {
    pending.push(promise);
  }
  function passThroughOnException() {}
  return { waitUntil, passThroughOnException, pending } as unknown as TestContext;
}

// Enough of R2 for the routes these tests reach (account deletion lists folders).
function makeEmptyBucket() {
  async function list() {
    return { objects: [], delimitedPrefixes: [], truncated: false };
  }
  async function get() {
    return null;
  }
  async function head() {
    return null;
  }
  async function put() {
    return {};
  }
  async function remove() {}
  return { list, get, head, put, delete: remove };
}

function makeEnv(connectorOn = true) {
  const env: Record<string, unknown> = {
    DB: makeMigratedD1(),
    BUNDLES: makeEmptyBucket(),
    OAUTH_KV: makeFakeKv(),
    RP_ID: HOST,
    SERVE_TEST_APP: "true",
    ACCOUNT_DELETION_TOKEN: DELETION_TOKEN,
    // Set either way: only CONNECTOR decides (live could carry the var before the switch)
    MCP_RESOURCE: RESOURCE,
  };
  if (connectorOn) {
    env.CONNECTOR = "on";
  }
  return env as TestEnv;
}

type TestEnv = {
  DB: ReturnType<typeof makeMigratedD1>;
  BUNDLES: ReturnType<typeof makeEmptyBucket>;
  OAUTH_KV: ReturnType<typeof makeFakeKv>;
  RP_ID: string;
  CONNECTOR?: string;
  MCP_RESOURCE?: string;
};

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
  const request = new Request(`${ORIGIN}${path}`, { method: options.method ?? (body === undefined ? "GET" : "POST"), headers, body });
  const context = makeContext();
  const response = await worker.fetch(request, env as never, context);
  await Promise.all(context.pending);
  return response;
}

/* ---------- People ---------- */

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

function base64url(bytes: Buffer): string {
  return bytes.toString("base64url");
}

function pkcePair() {
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

async function registerClient(env: TestEnv, clientName = "Claude", headers: Record<string, string> = {}): Promise<string> {
  const response = await call(env, "/oauth/register", {
    headers,
    json: {
      client_name: clientName,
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

type AuthorizeQuery = { clientId: string; challenge: string; method?: string; redirectUri?: string; state?: string };

function authorizePath(query: AuthorizeQuery): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: query.clientId,
    redirect_uri: query.redirectUri ?? CLAUDE_CALLBACK,
    scope: "sidekicks offline_access",
    state: query.state ?? "state-1",
    code_challenge: query.challenge,
    code_challenge_method: query.method ?? "S256",
    resource: RESOURCE,
  });
  return `/oauth/authorize?${params.toString()}`;
}

type AllowPage = { response: Response; html: string; handle: string; cookie: string };

function pageStateOf(html: string): Record<string, unknown> {
  const match = html.match(/<script type="application\/json" id="page-state">([^<]*)<\/script>/);
  expect(match).not.toBeNull();
  return JSON.parse((match as RegExpMatchArray)[1]) as Record<string, unknown>;
}

function cookieOf(response: Response): string {
  const setCookie = response.headers.get("Set-Cookie") ?? "";
  return setCookie.split(";")[0];
}

async function openAllowPage(env: TestEnv, query: AuthorizeQuery): Promise<AllowPage> {
  const response = await call(env, authorizePath(query));
  const html = await response.text();
  if (response.status !== 200) {
    return { response, html, handle: "", cookie: "" };
  }
  const handle = String(pageStateOf(html).handle);
  return { response, html, handle, cookie: cookieOf(response) };
}

async function passkeyAssertion(env: TestEnv, person: Person) {
  const optionsResponse = await call(env, "/oauth/authorize/passkey/options", { json: {} });
  expect(optionsResponse.status).toBe(200);
  const optionsReply = (await optionsResponse.json()) as { challengeId: string; options: { challenge: string } };
  const credential = await person.authenticator.assert(optionsReply.options);
  return { challengeId: optionsReply.challengeId, credential };
}

async function allow(env: TestEnv, page: AllowPage, assertion: { challengeId: string; credential: unknown }, cookie = page.cookie) {
  return call(env, "/oauth/authorize/allow", {
    headers: { Cookie: cookie },
    json: { handle: page.handle, challengeId: assertion.challengeId, credential: assertion.credential },
  });
}

type Tokens = { access_token: string; refresh_token: string };

async function exchangeCode(env: TestEnv, clientId: string, redirectTo: string, verifier: string): Promise<Response> {
  const code = new URL(redirectTo).searchParams.get("code") ?? "";
  return call(env, "/oauth/token", {
    form: { grant_type: "authorization_code", code, redirect_uri: CLAUDE_CALLBACK, client_id: clientId, code_verifier: verifier, resource: RESOURCE },
  });
}

async function refresh(env: TestEnv, clientId: string, refreshToken: string): Promise<Response> {
  return call(env, "/oauth/token", { form: { grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId, resource: RESOURCE } });
}

// The whole connect: register Claude, open the Allow page, passkey, Allow, exchange the code.
async function connectClaude(env: TestEnv, person: Person, clientId?: string): Promise<{ clientId: string; tokens: Tokens }> {
  const usedClientId = clientId ?? (await registerClient(env));
  const pkce = pkcePair();
  const page = await openAllowPage(env, { clientId: usedClientId, challenge: pkce.challenge });
  expect(page.response.status).toBe(200);
  const assertion = await passkeyAssertion(env, person);
  const allowResponse = await allow(env, page, assertion);
  expect(allowResponse.status).toBe(200);
  const allowed = (await allowResponse.json()) as { redirectTo: string };
  const tokenResponse = await exchangeCode(env, usedClientId, allowed.redirectTo, pkce.verifier);
  expect(tokenResponse.status).toBe(200);
  const tokens = (await tokenResponse.json()) as Tokens;
  return { clientId: usedClientId, tokens };
}

/* ---------- The MCP handler stand-in (connector-mcp.ts is agent D's) ---------- */

const seenProps: ConnectorProps[] = [];

async function recordingMcpHandler(_request: Request, _env: unknown, _ctx: ExecutionContext, props: ConnectorProps): Promise<Response> {
  seenProps.push(props);
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { seen: props.userId } }), { headers: { "Content-Type": "application/json" } });
}

async function callMcp(env: TestEnv, accessToken: string | null, origin?: string): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json, text/event-stream" };
  if (accessToken !== null) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  if (origin !== undefined) {
    headers.Origin = origin;
  }
  return call(env, "/mcp", { headers, json: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} } });
}

function toolNameOf(tool: { name: string }): string {
  return tool.name;
}

function grantRows(env: TestEnv, userId: string) {
  return env.DB.query("SELECT grant_id, client_id, client_name, revoked_at, last_used_at FROM connector_grants WHERE user_id = ? ORDER BY created_at", userId);
}

afterEach(function resetMcpHandler() {
  seenProps.length = 0;
  registerMcpHandler(null);
});

/* ---------- Off: nothing changes ---------- */

type Snapshot = { status: number; headers: Record<string, string>; body: string };

async function snapshotOf(response: Response): Promise<Snapshot> {
  const headers: Record<string, string> = {};
  for (const [name, value] of response.headers) {
    headers[name] = value;
  }
  const body = await response.text();
  return { status: response.status, headers, body };
}

// The same request through the Worker's fetch and through the app alone (worker.request is the
// app's own request(), the path every request took before the connector).
async function bothWays(env: TestEnv, path: string, init: RequestInit = {}): Promise<{ viaFetch: Snapshot; viaApp: Snapshot }> {
  const request = new Request(`${ORIGIN}${path}`, init);
  const viaFetch = await snapshotOf(await worker.fetch(request, env as never, makeContext()));
  const viaApp = await snapshotOf(await worker.request(`${ORIGIN}${path}`, init, env as never, makeContext()));
  return { viaFetch, viaApp };
}

function withoutHealthTime(snapshot: Snapshot): Snapshot {
  const parsed = JSON.parse(snapshot.body) as Record<string, unknown>;
  delete parsed.time;
  return { ...snapshot, body: JSON.stringify(parsed) };
}

describe("connector off (live): every answer is exactly the app's", () => {
  it("/health, /sync/pull, the AASA and an OPTIONS from sidekick://reminders answer as before", async () => {
    const env = makeEnv(false);
    const person = await signUp(env, "Priya");

    const health = await bothWays(env, "/health");
    expect(health.viaFetch.status).toBe(200);
    expect(withoutHealthTime(health.viaFetch)).toEqual(withoutHealthTime(health.viaApp));

    const pull = await bothWays(env, "/sync/pull?since=0", { headers: { Authorization: `Bearer ${person.token}` } });
    expect(pull.viaFetch.status).toBe(200);
    expect(pull.viaFetch).toEqual(pull.viaApp);

    const aasa = await bothWays(env, "/.well-known/apple-app-site-association");
    expect(aasa.viaFetch.status).toBe(200);
    expect(aasa.viaFetch).toEqual(aasa.viaApp);

    const preflight = await bothWays(env, "/sync/pull", { method: "OPTIONS", headers: { Origin: "sidekick://reminders", "Access-Control-Request-Method": "GET" } });
    expect(preflight.viaFetch.status).toBe(204);
    expect(preflight.viaFetch.headers["access-control-allow-origin"]).toBe("sidekick://reminders");
    expect(preflight.viaFetch).toEqual(preflight.viaApp);
  });

  it("serves no OAuth, no /mcp and no Allow page, and lists no connections", async () => {
    const env = makeEnv(false);
    const person = await signUp(env, "Sam");
    expect((await call(env, "/.well-known/oauth-authorization-server")).status).toBe(404);
    expect((await call(env, "/.well-known/oauth-protected-resource/mcp")).status).toBe(404);
    expect((await call(env, "/oauth/authorize?client_id=x")).status).toBe(404);
    expect((await callMcp(env, null)).status).toBe(404);
    expect(env.OAUTH_KV.keys()).toEqual([]);
    const listed = await call(env, "/account/connectors", { headers: { Authorization: `Bearer ${person.token}` } });
    expect(await listed.json()).toEqual({ connectors: [] });
  });
});

describe("connector on: the app's own answers are unchanged", () => {
  it("/health, /sync/pull, the AASA and a sidekick:// preflight answer as the app alone does", async () => {
    const env = makeEnv(true);
    const person = await signUp(env, "Lena");
    const health = await bothWays(env, "/health");
    expect(withoutHealthTime(health.viaFetch)).toEqual(withoutHealthTime(health.viaApp));
    const pull = await bothWays(env, "/sync/pull?since=0", { headers: { Authorization: `Bearer ${person.token}` } });
    expect(pull.viaFetch).toEqual(pull.viaApp);
    const aasa = await bothWays(env, "/.well-known/apple-app-site-association");
    expect(aasa.viaFetch).toEqual(aasa.viaApp);
    const preflight = await bothWays(env, "/sync/pull", { method: "OPTIONS", headers: { Origin: "sidekick://reminders", "Access-Control-Request-Method": "GET" } });
    expect(preflight.viaFetch).toEqual(preflight.viaApp);
    const strangerPreflight = await bothWays(env, "/sync/pull", { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
    expect(strangerPreflight.viaFetch.status).toBe(403);
  });
});

/* ---------- Discovery and CORS ---------- */

describe("discovery: what Claude reads before sign-in", () => {
  it("the protected-resource document names /mcp and this issuer", async () => {
    const env = makeEnv();
    const response = await call(env, "/.well-known/oauth-protected-resource/mcp");
    expect(response.status).toBe(200);
    const metadata = (await response.json()) as Record<string, unknown>;
    expect(metadata.resource).toBe(RESOURCE);
    expect(metadata.authorization_servers).toEqual([ORIGIN]);
  });

  it("the authorization-server document has the endpoints, S256 only, DCR and the sidekicks scope", async () => {
    const env = makeEnv();
    const response = await call(env, "/.well-known/oauth-authorization-server");
    expect(response.status).toBe(200);
    const metadata = (await response.json()) as Record<string, unknown>;
    expect(metadata.issuer).toBe(ORIGIN);
    expect(metadata.authorization_endpoint).toBe(`${ORIGIN}/oauth/authorize`);
    expect(metadata.token_endpoint).toBe(`${ORIGIN}/oauth/token`);
    expect(metadata.registration_endpoint).toBe(`${ORIGIN}/oauth/register`);
    expect(metadata.code_challenge_methods_supported).toEqual(["S256"]);
    expect(metadata.scopes_supported).toEqual(expect.arrayContaining(["sidekicks", "offline_access"]));
    expect(metadata.token_endpoint_auth_methods_supported).toEqual(expect.arrayContaining(["none"]));
  });

  it("/mcp without a token is a 401 naming the resource metadata, so Claude starts sign-in", async () => {
    const env = makeEnv();
    registerMcpHandler(recordingMcpHandler);
    const response = await callMcp(env, null);
    expect(response.status).toBe(401);
    const challenge = response.headers.get("WWW-Authenticate") ?? "";
    expect(challenge).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    expect(seenProps).toEqual([]);
  });

  it("CORS: claude.ai may preflight /mcp, the token endpoint and discovery, and read WWW-Authenticate", async () => {
    const env = makeEnv();
    for (const path of ["/mcp", "/oauth/token", "/oauth/register", "/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource/mcp"]) {
      const preflight = await call(env, path, { method: "OPTIONS", headers: { Origin: "https://claude.ai", "Access-Control-Request-Method": "POST" } });
      expect(preflight.status, path).toBe(204);
      expect(preflight.headers.get("Access-Control-Allow-Origin"), path).toBe("https://claude.ai");
    }
    const unauthorized = await callMcp(env, null, "https://claude.ai");
    expect(unauthorized.headers.get("Access-Control-Allow-Origin")).toBe("https://claude.ai");
    expect(unauthorized.headers.get("Access-Control-Expose-Headers") ?? "").toContain("WWW-Authenticate");
  });
});

/* ---------- The Allow page ---------- */

describe("the Allow page", () => {
  it("one title, one generic line, Allow and Cancel; no feature list; cannot be framed", async () => {
    const env = makeEnv();
    const clientId = await registerClient(env);
    const page = await openAllowPage(env, { clientId, challenge: pkcePair().challenge });
    expect(page.response.status).toBe(200);
    expect(page.html).toContain("<h1 id=\"title\">Allow Claude?</h1>");
    expect(page.html).toContain("Claude can see and change your Sidekicks.");
    expect(page.html).toContain(">Allow</button>");
    expect(page.html).toContain(">Cancel</button>");
    expect(page.html).toContain("claude.ai");
    expect(page.html).toContain('href="/privacy"');
    // No feature mapping on consent (founder, 2026-11-02): no Sidekick, feature or provider names
    for (const word of ["Reminders", "jess", "Edit", "Anthropic", "OpenRouter", "records"]) {
      expect(page.html, word).not.toContain(word);
    }
    expect(page.response.headers.get("X-Frame-Options")).toBe("DENY");
    expect(page.response.headers.get("Content-Security-Policy") ?? "").toContain("frame-ancestors 'none'");
    expect(page.response.headers.get("Content-Security-Policy") ?? "").toContain("script-src 'nonce-");
    expect(page.cookie.startsWith("__Host-")).toBe(true);
  });

  it("a client's own name is escaped and capped", async () => {
    const env = makeEnv();
    const clientId = await registerClient(env, "<script>alert(1)</script> with a name far longer than forty characters");
    const page = await openAllowPage(env, { clientId, challenge: pkcePair().challenge });
    expect(page.html).not.toContain("<script>alert(1)");
    expect(page.html).toContain("&lt;script&gt;");
    const title = page.html.match(/<h1 id="title">([^<]*)<\/h1>/);
    expect((title as RegExpMatchArray)[1].length).toBeLessThan(80);
  });

  it("a redirect URI the client did not register shows Can't Connect and redirects nowhere", async () => {
    const env = makeEnv();
    const clientId = await registerClient(env);
    const page = await openAllowPage(env, { clientId, challenge: pkcePair().challenge, redirectUri: "https://evil.example/callback" });
    expect(page.response.status).toBe(400);
    expect(page.response.headers.get("Location")).toBeNull();
    expect(page.html).toContain("Can&#39;t Connect");
  });

  it("PKCE plain is refused: back to the client with an error, no page", async () => {
    const env = makeEnv();
    const clientId = await registerClient(env);
    const response = await call(env, authorizePath({ clientId, challenge: "plain-challenge-that-is-long-enough-to-count-1234567890", method: "plain" }));
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("Location") ?? "");
    expect(location.origin + location.pathname).toBe(CLAUDE_CALLBACK);
    expect(location.searchParams.get("error")).toBe("invalid_request");
    expect(location.searchParams.get("code")).toBeNull();
  });

  it("Cancel goes back to Claude with access_denied and no code", async () => {
    const env = makeEnv();
    const clientId = await registerClient(env);
    const page = await openAllowPage(env, { clientId, challenge: pkcePair().challenge });
    const response = await call(env, "/oauth/authorize/cancel", { headers: { Cookie: page.cookie }, json: { handle: page.handle } });
    expect(response.status).toBe(200);
    const reply = (await response.json()) as { redirectTo: string };
    const location = new URL(reply.redirectTo);
    expect(location.searchParams.get("error")).toBe("access_denied");
    expect(location.searchParams.get("state")).toBe("state-1");
    expect(location.searchParams.get("code")).toBeNull();
  });
});

/* ---------- Allow: passkey, consent, code ---------- */

describe("Allow needs the person's passkey", () => {
  it("a forged signature gets Can't Sign In and no code, no grant", async () => {
    const env = makeEnv();
    const person = await signUp(env, "Priya");
    const stranger = await makeSoftAuthenticator({ rpId: HOST, origin: ORIGIN });
    const clientId = await registerClient(env);
    const page = await openAllowPage(env, { clientId, challenge: pkcePair().challenge });
    const optionsResponse = await call(env, "/oauth/authorize/passkey/options", { json: {} });
    const optionsReply = (await optionsResponse.json()) as { challengeId: string; options: { challenge: string } };
    const unknownCredential = await stranger.assert(optionsReply.options);
    const unknownResponse = await allow(env, page, { challengeId: optionsReply.challengeId, credential: unknownCredential });
    expect(unknownResponse.status).toBe(401);
    expect(await unknownResponse.json()).toEqual({ error: "cant-sign-in" });
    expect(grantRows(env, person.userId)).toEqual([]);
    expect(env.OAUTH_KV.keys().filter(isGrantKey)).toEqual([]);
  });

  it("a passkey challenge works once", async () => {
    const env = makeEnv();
    const person = await signUp(env, "Priya");
    const clientId = await registerClient(env);
    const firstPage = await openAllowPage(env, { clientId, challenge: pkcePair().challenge });
    const assertion = await passkeyAssertion(env, person);
    expect((await allow(env, firstPage, assertion)).status).toBe(200);
    const secondPage = await openAllowPage(env, { clientId, challenge: pkcePair().challenge });
    const replayed = await allow(env, secondPage, assertion);
    expect(replayed.status).toBe(401);
  });

  it("Allow without the page's browser cookie is refused (consent is bound to the browser)", async () => {
    const env = makeEnv();
    const person = await signUp(env, "Priya");
    const clientId = await registerClient(env);
    const page = await openAllowPage(env, { clientId, challenge: pkcePair().challenge });
    const assertion = await passkeyAssertion(env, person);
    const response = await allow(env, page, assertion, "");
    expect(response.status).toBe(400);
    expect(grantRows(env, person.userId)).toEqual([]);
  });

  it("makes no session and keeps the phone's sessions as they were", async () => {
    const env = makeEnv();
    const person = await signUp(env, "Priya");
    const sessionsBefore = env.DB.query("SELECT COUNT(*) AS count FROM sessions");
    await connectClaude(env, person);
    expect(env.DB.query("SELECT COUNT(*) AS count FROM sessions")).toEqual(sessionsBefore);
  });

  it("an account with Delete Account asked can't connect", async () => {
    const env = makeEnv();
    const person = await signUp(env, "Priya");
    expect((await call(env, "/account/delete-request", { method: "POST", headers: { Authorization: `Bearer ${person.token}` } })).status).toBe(201);
    const clientId = await registerClient(env);
    const page = await openAllowPage(env, { clientId, challenge: pkcePair().challenge });
    const assertion = await passkeyAssertion(env, person);
    expect((await allow(env, page, assertion)).status).toBe(401);
    expect(grantRows(env, person.userId)).toEqual([]);
  });
});

function isGrantKey(key: string): boolean {
  return key.startsWith("grant:");
}

/* ---------- Tokens and /mcp ---------- */

describe("a token's props are its own person's", () => {
  it("each person's token reaches the MCP handler with their own userId and grantId", async () => {
    const env = makeEnv();
    registerMcpHandler(recordingMcpHandler);
    const priya = await signUp(env, "Priya");
    const sam = await signUp(env, "Sam");
    const priyaConnection = await connectClaude(env, priya);
    const samConnection = await connectClaude(env, sam);

    expect((await callMcp(env, priyaConnection.tokens.access_token)).status).toBe(200);
    expect((await callMcp(env, samConnection.tokens.access_token)).status).toBe(200);

    const priyaGrant = grantRows(env, priya.userId)[0];
    const samGrant = grantRows(env, sam.userId)[0];
    expect(seenProps).toEqual([
      { userId: priya.userId, grantId: priyaGrant.grant_id },
      { userId: sam.userId, grantId: samGrant.grant_id },
    ]);
    expect(priyaGrant.grant_id).not.toBe(samGrant.grant_id);
    expect(priyaGrant.client_name).toBe("Claude");
    expect(priyaGrant.last_used_at).not.toBeNull();
    // The library's own grant: the D1 row names the same grant the token belongs to
    expect(env.OAUTH_KV.keys()).toContain(`grant:${priya.userId}:${priyaGrant.grant_id}`);
  });

  it("a refreshed token still carries the person and the grant", async () => {
    const env = makeEnv();
    registerMcpHandler(recordingMcpHandler);
    const priya = await signUp(env, "Priya");
    const connection = await connectClaude(env, priya);
    const refreshed = await refresh(env, connection.clientId, connection.tokens.refresh_token);
    expect(refreshed.status).toBe(200);
    const tokens = (await refreshed.json()) as Tokens;
    expect((await callMcp(env, tokens.access_token)).status).toBe(200);
    expect(seenProps).toEqual([{ userId: priya.userId, grantId: grantRows(env, priya.userId)[0].grant_id }]);
  });

  it("with no stand-in registered, a valid token reaches connector-mcp.ts and lists its three tools", async () => {
    const env = makeEnv();
    // index.ts registers connector-mcp.ts's handleMcp only when no handler is set
    registerMcpHandler(null);
    const priya = await signUp(env, "Priya");
    const connection = await connectClaude(env, priya);
    const response = await call(env, "/mcp", {
      headers: {
        Authorization: `Bearer ${connection.tokens.access_token}`,
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-06-18",
        // The Workers runtime always sets Host; Node's Request does not, and handleMcp checks it
        Host: HOST,
      },
      json: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
    });
    expect(response.status).toBe(200);
    const message = await rpcMessage(response);
    const listedTools = message.result.tools as Array<{ name: string }>;
    const toolNames = listedTools.map(toolNameOf);
    toolNames.sort();
    expect(toolNames).toEqual(["describe_sidekick", "list_sidekicks", "run_action"]);
    expect(seenProps).toEqual([]);
  });

  it("connecting Claude again replaces the earlier connection", async () => {
    const env = makeEnv();
    registerMcpHandler(recordingMcpHandler);
    const priya = await signUp(env, "Priya");
    const first = await connectClaude(env, priya);
    await connectClaude(env, priya, first.clientId);
    const rows = grantRows(env, priya.userId);
    expect(rows).toHaveLength(2);
    expect(rows[0].revoked_at).not.toBeNull();
    expect(rows[1].revoked_at).toBeNull();
    expect((await callMcp(env, first.tokens.access_token)).status).toBe(401);
  });
});

/* ---------- Disconnect ---------- */

async function listConnections(env: TestEnv, person: Person) {
  const response = await call(env, "/account/connectors", { headers: { Authorization: `Bearer ${person.token}` } });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { connectors: Array<{ grantId: string; name: string; lastUsedAt: string | null }> };
  return body.connectors;
}

describe("Settings, Connected Apps: Disconnect cuts Claude off at once", () => {
  it("lists the connection, and after Disconnect the very next MCP call is a 401 and refresh fails", async () => {
    const env = makeEnv();
    registerMcpHandler(recordingMcpHandler);
    const priya = await signUp(env, "Priya");
    const connection = await connectClaude(env, priya);
    expect((await callMcp(env, connection.tokens.access_token)).status).toBe(200);

    const listed = await listConnections(env, priya);
    expect(listed).toHaveLength(1);
    expect(listed[0].name).toBe("Claude");
    expect(listed[0].lastUsedAt).not.toBeNull();

    const disconnect = await call(env, `/account/connectors/${listed[0].grantId}`, { method: "DELETE", headers: { Authorization: `Bearer ${priya.token}` } });
    expect(disconnect.status).toBe(200);
    seenProps.length = 0;

    const after = await callMcp(env, connection.tokens.access_token);
    expect(after.status).toBe(401);
    expect(after.headers.get("WWW-Authenticate") ?? "").toContain("invalid_token");
    expect(seenProps).toEqual([]);
    expect((await refresh(env, connection.clientId, connection.tokens.refresh_token)).status).toBe(400);
    expect(await listConnections(env, priya)).toEqual([]);
    expect(env.OAUTH_KV.keys().filter(isGrantKey)).toEqual([]);
  });

  it("the D1 revoke alone cuts access, even while KV still holds the grant", async () => {
    const env = makeEnv();
    registerMcpHandler(recordingMcpHandler);
    const priya = await signUp(env, "Priya");
    const connection = await connectClaude(env, priya);
    env.DB.execute("UPDATE connector_grants SET revoked_at = ? WHERE user_id = ?", "2026-12-03T20:00:00.000Z", priya.userId);
    expect(env.OAUTH_KV.keys().filter(isGrantKey)).toHaveLength(1);
    expect((await callMcp(env, connection.tokens.access_token)).status).toBe(401);
    expect(seenProps).toEqual([]);
  });

  it("one person can't see or disconnect another's connection", async () => {
    const env = makeEnv();
    registerMcpHandler(recordingMcpHandler);
    const priya = await signUp(env, "Priya");
    const sam = await signUp(env, "Sam");
    const priyaConnection = await connectClaude(env, priya);
    const priyaGrantId = String(grantRows(env, priya.userId)[0].grant_id);
    expect(await listConnections(env, sam)).toEqual([]);
    const attempt = await call(env, `/account/connectors/${priyaGrantId}`, { method: "DELETE", headers: { Authorization: `Bearer ${sam.token}` } });
    expect(attempt.status).toBe(404);
    expect((await callMcp(env, priyaConnection.tokens.access_token)).status).toBe(200);
  });

  it("needs a session", async () => {
    const env = makeEnv();
    expect((await call(env, "/account/connectors")).status).toBe(401);
    expect((await call(env, "/account/connectors/abc", { method: "DELETE" })).status).toBe(401);
  });
});

/* ---------- Delete Account ---------- */

describe("Delete Account", () => {
  it("revokes every connection at once: D1, KV, and the next MCP call is a 401", async () => {
    const env = makeEnv();
    registerMcpHandler(recordingMcpHandler);
    const priya = await signUp(env, "Priya");
    const sam = await signUp(env, "Sam");
    const first = await connectClaude(env, priya);
    const secondClient = await registerClient(env, "Claude Desktop");
    const second = await connectClaude(env, priya, secondClient);
    const samConnection = await connectClaude(env, sam);

    const request = await call(env, "/account/delete-request", { method: "POST", headers: { Authorization: `Bearer ${priya.token}` } });
    expect(request.status).toBe(201);

    for (const row of grantRows(env, priya.userId)) {
      expect(row.revoked_at).not.toBeNull();
    }
    expect(env.OAUTH_KV.keys().filter(isGrantKey).some(function isPriyas(key) {
      return key.startsWith(`grant:${priya.userId}:`);
    })).toBe(false);
    expect((await callMcp(env, first.tokens.access_token)).status).toBe(401);
    expect((await callMcp(env, second.tokens.access_token)).status).toBe(401);
    // Only hers
    expect((await callMcp(env, samConnection.tokens.access_token)).status).toBe(200);
    expect(grantRows(env, sam.userId)[0].revoked_at).toBeNull();
  });

  it("an open deletion request alone refuses MCP calls, even with a grant D1 still calls live", async () => {
    const env = makeEnv();
    registerMcpHandler(recordingMcpHandler);
    const priya = await signUp(env, "Priya");
    const connection = await connectClaude(env, priya);
    env.DB.execute("INSERT INTO account_deletion_requests (user_id, user_name, requested_at) VALUES (?, ?, ?)", priya.userId, "Priya", "2026-12-03T20:00:00.000Z");
    expect((await callMcp(env, connection.tokens.access_token)).status).toBe(401);
  });

  it("carrying out the deletion removes the person's connector rows and only theirs", async () => {
    const env = makeEnv();
    const priya = await signUp(env, "Priya");
    const sam = await signUp(env, "Sam");
    await connectClaude(env, priya);
    await connectClaude(env, sam);
    for (const person of [priya, sam]) {
      env.DB.execute("INSERT INTO connector_calls (id, grant_id, user_id, tool, outcome, created_at) VALUES (?, ?, ?, ?, ?, ?)", `call-${person.userId}`, "g", person.userId, "run_action", "ok", "2026-12-03T20:00:00.000Z");
      env.DB.execute("INSERT INTO connector_requests (grant_id, request_id, user_id, answer, created_at) VALUES (?, ?, ?, ?, ?)", "g", `r-${person.userId}`, person.userId, "{}", "2026-12-03T20:00:00.000Z");
    }
    await call(env, "/account/delete-request", { method: "POST", headers: { Authorization: `Bearer ${priya.token}` } });

    const preview = await call(env, `/account-deletions/${priya.userId}`, { headers: { Authorization: `Deletion ${DELETION_TOKEN}` } });
    const previewBody = (await preview.json()) as { counts: Record<string, number> };
    expect(previewBody.counts.connector_grants).toBe(1);
    expect(previewBody.counts.connector_calls).toBe(1);
    expect(previewBody.counts.connector_requests).toBe(1);

    const carryOut = await call(env, `/account-deletions/${priya.userId}/carry-out`, { method: "POST", headers: { Authorization: `Deletion ${DELETION_TOKEN}` } });
    expect(carryOut.status).toBe(200);
    const carried = (await carryOut.json()) as { allZero: boolean; counts: Record<string, number> };
    expect(carried.allZero).toBe(true);
    expect(carried.counts.connector_grants).toBe(1);
    for (const table of ["connector_grants", "connector_calls", "connector_requests"]) {
      expect(env.DB.query(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`, priya.userId), table).toEqual([{ count: 0 }]);
      expect(env.DB.query(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`, sam.userId), table).toEqual([{ count: 1 }]);
    }
  });
});

/* ---------- Rate limits ---------- */

describe("rate limits on the OAuth pages", () => {
  it("the 11th client registration from one IP in an hour is a 429", async () => {
    const env = makeEnv();
    const fromOneIp = { "CF-Connecting-IP": "203.0.113.7" };
    for (let index = 0; index < 10; index += 1) {
      await registerClient(env, "Claude", fromOneIp);
    }
    const eleventh = await call(env, "/oauth/register", {
      headers: fromOneIp,
      json: { client_name: "Claude", redirect_uris: [CLAUDE_CALLBACK], token_endpoint_auth_method: "none" },
    });
    expect(eleventh.status).toBe(429);
    // Another IP is not affected
    await registerClient(env, "Claude", { "CF-Connecting-IP": "203.0.113.8" });
  });
});

/* ---------- Privacy page ---------- */

describe("privacy page: Claude", () => {
  it("says what Claude can do, what Midas logs, how to disconnect, who sees it and that deletion covers it", async () => {
    const env = makeEnv(false);
    const response = await call(env, "/privacy");
    const html = await response.text();
    const unescaped = html.replace(/&#39;/g, "'");
    for (const line of [...CLAUDE_CONNECTOR_LINES, CLAUDE_WHO_SEES_LINE]) {
      expect(unescaped).toContain(line);
    }
    expect(html).toContain("<h2>Claude</h2>");
    expect(html).toContain("your connections to Claude");
    expect(CLAUDE_CONNECTOR_LINES.join(" ")).toContain("Settings, Connected Apps");
    const claudeSection = PRIVACY_PAGE.sections.find(function isClaudeSection(section) {
      return section.heading === "Claude";
    });
    expect(claudeSection?.bullets).toEqual(CLAUDE_CONNECTOR_LINES);
  });
});
