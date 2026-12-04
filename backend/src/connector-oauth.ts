import { Hono } from "hono";
import type { Context } from "hono";
import { AuthorizationError, OAuthError, OAuthProvider } from "@cloudflare/workers-oauth-provider";
import type { AuthRequest, ConsentDescription, OAuthHelpers, TokenExchangeCallbackOptions, TokenExchangeCallbackResult } from "@cloudflare/workers-oauth-provider";
import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { RELYING_PARTY_ID, checkPasskeyAssertion, hashToken, storeChallenge, takeChallenge } from "./auth";
import { isGrantLive, markGrantUsed, recordGrant } from "./connector-grants";
import { WORDMARK_SVG, escapeHtml } from "./public-pages";
import { boundStatement, readJsonBody } from "./shared-helpers";

// Sidekicks in Claude (founder, 2026-12-03; docs/PRODUCT.md "Plan additions, 2026-12-03: Sidekicks
// in Claude"; plan midas-intel docs/plans/2026-12-03-connector.md, verify fixes 1, 4, 6, 8, 9).
//
// index.ts loads this file with a dynamic import, and only when env.CONNECTOR is "on": the OAuth
// library imports "cloudflare:workers", which live and every test that leaves the connector off
// never load. With the connector on, every request goes through one OAuthProvider per MCP_RESOURCE:
//   /.well-known/oauth-authorization-server, /.well-known/oauth-protected-resource/mcp,
//   /oauth/token, /oauth/register                  the library (with its own CORS)
//   /mcp                                            a valid access token, then a live D1 grant, then
//                                                   the MCP handler registered by connector-mcp.ts
//   /oauth/authorize (+ /passkey/options, /allow, /cancel)  the Allow page below
//   everything else                                 the Hono app, exactly as without the connector
//
// The Allow page is the consent (one generic line + Allow; details on /privacy). Allow runs the
// person's passkey (the same login challenge as the phone's Sign In, no session made), then the
// library's approveConsent (browser-bound, single use), then completeAuthorization.

export type ConnectorBindings = {
  DB: D1Database;
  // Read by the MCP handler (connector-mcp.ts Env): bundles, user files, the tools.js sandbox
  BUNDLES: R2Bucket;
  FILES?: R2Bucket;
  TOOL_RUNNER?: string;
  OAUTH_KV: KVNamespace;
  RP_ID?: string;
  CONNECTOR?: string;
  MCP_RESOURCE?: string;
  // Set by the library on every request it hands on
  OAUTH_PROVIDER?: OAuthHelpers;
};

// What every MCP call knows about its caller. Only ever from the token, never from tool input.
export type ConnectorProps = { userId: string; grantId: string };

export type McpHandler = (request: Request, env: ConnectorBindings, ctx: ExecutionContext, props: ConnectorProps) => Promise<Response>;

type FetchHandler = (request: Request, env: ConnectorBindings, ctx: ExecutionContext) => Response | Promise<Response>;
type AppLike = { fetch: FetchHandler };

export const CONNECTOR_SCOPE = "sidekicks";
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const AUTHORIZE_PATH = "/oauth/authorize";
export const TOKEN_PATH = "/oauth/token";
export const REGISTER_PATH = "/oauth/register";
export const MCP_PATH = "/mcp";
const CLIENT_NAME_MAX_LENGTH = 40;
// Per client IP per hour (plan 6.3). Counted in OAUTH_KV with a TTL, so nothing is ever deleted.
export const REGISTER_LIMIT_PER_HOUR = 10;
export const PASSKEY_OPTIONS_LIMIT_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;

/* ---------- The MCP handler (connector-mcp.ts registers it) ---------- */

let registeredMcpHandler: McpHandler | null = null;

// connector-mcp.ts (agent D) exports handleMcp with the McpHandler shape; index.ts registers it.
// Until then /mcp answers 503 after the token and grant checks.
export function registerMcpHandler(handler: McpHandler | null): void {
  registeredMcpHandler = handler;
}

export function hasMcpHandler(): boolean {
  return registeredMcpHandler !== null;
}

/* ---------- Words on screen (docs/WRITING.md; consent: one generic line, no feature list) ---------- */

export const ALLOW_BUTTON = "Allow";
export const CANCEL_BUTTON = "Cancel";
export const SIGNING_IN_LABEL = "Signing In…";
export const CANT_SIGN_IN_TITLE = "Can't Sign In";
export const TRY_AGAIN_BUTTON = "Try Again";
export const CANT_CONNECT_TITLE = "Can't Connect";
export const PRIVACY_LINK_TEXT = "Privacy Policy";

export function allowTitle(clientName: string): string {
  return `Allow ${clientName}?`;
}

export function allowLine(clientName: string): string {
  return `${clientName} can see and change your Sidekicks.`;
}

/* ---------- Helpers ---------- */

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function relyingPartyIdFor(env: ConnectorBindings): string {
  return env.RP_ID ?? RELYING_PARTY_ID;
}

function metadataUrlFor(resource: string): string {
  const resourceUrl = new URL(resource);
  return `${resourceUrl.origin}/.well-known/oauth-protected-resource${resourceUrl.pathname}`;
}

function jsonResponse(body: unknown, status: number, headers?: Headers): Response {
  const responseHeaders = headers ?? new Headers();
  responseHeaders.set("Content-Type", "application/json; charset=UTF-8");
  responseHeaders.set("Cache-Control", "no-store");
  const text = JSON.stringify(body);
  return new Response(text, { status, headers: responseHeaders });
}

// The 401 a client sees when its token is fine but the connection was disconnected (or the account
// is being deleted): the same challenge the library sends, so Claude starts sign-in again.
function grantNotLiveResponse(resource: string): Response {
  const challenge = `Bearer error="invalid_token", error_description="The connection was disconnected", resource_metadata="${metadataUrlFor(resource)}"`;
  const headers = new Headers({ "WWW-Authenticate": challenge });
  return jsonResponse({ error: "invalid_token", error_description: "The connection was disconnected" }, 401, headers);
}

function readProps(ctx: ExecutionContext): Partial<ConnectorProps> {
  const contextWithProps = ctx as ExecutionContext & { props?: unknown };
  const props = contextWithProps.props;
  if (typeof props !== "object" || props === null) {
    return {};
  }
  return props as Partial<ConnectorProps>;
}

// Bookkeeping that must not hold up the answer: after the response when the runtime allows it.
async function afterResponse(ctx: ExecutionContext, work: Promise<void>): Promise<void> {
  const guarded = work.catch(function logBookkeepingFailure(error: unknown) {
    console.error(`connector bookkeeping failed: ${errorMessage(error)}`);
  });
  if (typeof ctx?.waitUntil === "function") {
    ctx.waitUntil(guarded);
    return;
  }
  await guarded;
}

/* ---------- /mcp: token (library) → live grant (D1) → MCP handler ---------- */

function mcpApiHandlerFor(resource: string) {
  async function handleMcpApiRequest(request: Request, env: ConnectorBindings, ctx: ExecutionContext): Promise<Response> {
    const props = readProps(ctx);
    const userId = props.userId;
    const grantId = props.grantId;
    if (typeof userId !== "string" || typeof grantId !== "string") {
      return grantNotLiveResponse(resource);
    }
    // One D1 read on every call: a disconnect or Delete Account takes effect at once, even while
    // the access token is unexpired and KV is stale
    const live = await isGrantLive(env.DB, grantId, userId);
    if (!live) {
      return grantNotLiveResponse(resource);
    }
    const nowIso = new Date().toISOString();
    await afterResponse(ctx, markGrantUsed(env.DB, grantId, nowIso));
    const handler = registeredMcpHandler;
    if (handler === null) {
      return jsonResponse({ error: "not ready" }, 503);
    }
    return handler(request, env, ctx, { userId, grantId });
  }
  // OAuthProvider calls handler.fetch(request, env, ctx) with ctx.props set (verify fix 4)
  return { fetch: handleMcpApiRequest };
}

/* ---------- Tokens: the grant id joins the props; a revoked grant cannot refresh ---------- */

// completeAuthorization makes the grant id itself, so props get it here, at the code exchange and
// at every refresh. A grant revoked in D1 (Disconnect, Delete Account) answers invalid_grant, and
// the library then revokes it in KV too.
async function addGrantToProps(options: TokenExchangeCallbackOptions<ConnectorBindings>): Promise<TokenExchangeCallbackResult | void> {
  const live = await isGrantLive(options.env.DB, options.grantId, options.userId);
  if (!live) {
    throw new OAuthError("invalid_grant", { description: "The connection was disconnected" });
  }
  const storedProps = (options.props ?? {}) as Partial<ConnectorProps>;
  const props: ConnectorProps = { userId: storedProps.userId ?? options.userId, grantId: options.grantId };
  return { newProps: props, accessTokenProps: props };
}

/* ---------- The provider, one per MCP_RESOURCE ---------- */

const providersByResource = new Map<string, OAuthProvider<ConnectorBindings>>();

function buildProvider(app: AppLike, resource: string): OAuthProvider<ConnectorBindings> {
  const issuer = new URL(resource).origin;
  async function handleDefaultRequest(request: Request, env: ConnectorBindings, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const isAuthorizePage = url.pathname === AUTHORIZE_PATH || url.pathname.startsWith(`${AUTHORIZE_PATH}/`);
    if (isAuthorizePage) {
      return authorizeRoutes.fetch(request, env, ctx);
    }
    return app.fetch(request, env, ctx);
  }
  return new OAuthProvider<ConnectorBindings>({
    apiHandlers: { [MCP_PATH]: mcpApiHandlerFor(resource) },
    defaultHandler: { fetch: handleDefaultRequest },
    authorizeEndpoint: AUTHORIZE_PATH,
    tokenEndpoint: TOKEN_PATH,
    clientRegistrationEndpoint: REGISTER_PATH,
    // Claude uses a Client ID Metadata Document when offered (needs global_fetch_strictly_public)
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [CONNECTOR_SCOPE, "offline_access"],
    accessTokenTTL: ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTTL: REFRESH_TOKEN_TTL_SECONDS,
    resourceMetadata: { resource, authorization_servers: [issuer], resource_name: "Midas" },
    tokenExchangeCallback: addGrantToProps,
  });
}

export function connectorProviderFor(app: AppLike, resource: string): OAuthProvider<ConnectorBindings> {
  const cached = providersByResource.get(resource);
  if (cached !== undefined) {
    return cached;
  }
  const provider = buildProvider(app, resource);
  providersByResource.set(resource, provider);
  return provider;
}

/* ---------- Rate limits on the OAuth pages (never on /mcp: Claude's calls share a few IPs) ---------- */

async function limitReached(env: ConnectorBindings, request: Request, bucket: string, limitPerHour: number, nowMs: number): Promise<boolean> {
  const clientIp = request.headers.get("CF-Connecting-IP") ?? "";
  // Cloudflare always sets it in front of the Worker; local runs have none and are not counted
  if (clientIp.length === 0) {
    return false;
  }
  const ipHash = await hashToken(`${bucket}:${clientIp}`);
  const hourIndex = Math.floor(nowMs / HOUR_MS);
  const counterKey = `ratelimit:${bucket}:${ipHash}:${hourIndex}`;
  const storedCount = await env.OAUTH_KV.get(counterKey);
  const count = Number(storedCount ?? "0");
  if (count >= limitPerHour) {
    return true;
  }
  const nextCount = String(count + 1);
  // The key expires on its own a little after its hour (KV's minimum TTL is 60 s)
  await env.OAUTH_KV.put(counterKey, nextCount, { expirationTtl: 2 * 60 * 60 });
  return false;
}

function tooManyResponse(): Response {
  const headers = new Headers({ "Retry-After": "3600" });
  return jsonResponse({ error: "too many requests" }, 429, headers);
}

// index.ts calls this when env.CONNECTOR is "on". Without MCP_RESOURCE nothing changes.
export async function connectorFetch(app: AppLike, request: Request, env: ConnectorBindings, ctx: ExecutionContext): Promise<Response> {
  const resource = env.MCP_RESOURCE;
  if (typeof resource !== "string" || resource.length === 0 || env.OAUTH_KV === undefined) {
    console.error("connector on without MCP_RESOURCE or OAUTH_KV; serving the app alone");
    return app.fetch(request, env, ctx);
  }
  const url = new URL(request.url);
  if (request.method === "POST" && url.pathname === REGISTER_PATH) {
    if (await limitReached(env, request, "register", REGISTER_LIMIT_PER_HOUR, Date.now())) {
      return tooManyResponse();
    }
  }
  const provider = connectorProviderFor(app, resource);
  return provider.fetch(request, env, ctx);
}

/* ---------- The Allow page ---------- */

type AuthorizeEnv = { Bindings: ConnectorBindings };
type AuthorizeContext = Context<AuthorizeEnv>;

function helpersOf(c: AuthorizeContext): OAuthHelpers {
  const helpers = c.env.OAUTH_PROVIDER;
  if (helpers === undefined) {
    throw new Error("OAUTH_PROVIDER missing: the authorize routes run only behind the OAuth provider");
  }
  return helpers;
}

// The name on the page: the client's own (capped), or the verified domain of a metadata-document
// client when it gave none.
export function displayClientName(description: Pick<ConsentDescription, "clientName" | "clientId" | "clientDomain">): string {
  const rawName = description.clientName.trim();
  const isJustTheId = rawName === description.clientId || rawName.length === 0;
  const baseName = isJustTheId && description.clientDomain !== undefined ? description.clientDomain : rawName;
  if (baseName.length <= CLIENT_NAME_MAX_LENGTH) {
    return baseName;
  }
  return `${baseName.slice(0, CLIENT_NAME_MAX_LENGTH - 1)}…`;
}

const ALLOW_PAGE_STYLE = [
  ":root{color-scheme:light dark;--paper:#FFFFFF;--ink:#111111;--ink-2:#6B6B6B;--rule:rgba(17,17,17,0.12)}",
  "@media (prefers-color-scheme:dark){:root{--paper:#111111;--ink:#FFFFFF;--ink-2:#A3A3A3;--rule:rgba(255,255,255,0.14)}}",
  "*{box-sizing:border-box}",
  "html,body{margin:0;background:var(--paper);color:var(--ink)}",
  "body{font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro','Helvetica Neue',sans-serif;-webkit-font-smoothing:antialiased;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px}",
  ".card{width:100%;max-width:360px;display:flex;flex-direction:column;align-items:center;text-align:center}",
  ".mark{display:block;height:40px;width:auto;fill:currentColor;margin-bottom:36px}",
  "h1{font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro','Helvetica Neue',sans-serif;font-size:28px;font-weight:700;letter-spacing:-0.02em;margin:0}",
  ".host{color:var(--ink-2);font-size:15px;margin:6px 0 0}",
  ".line{font-size:17px;line-height:1.45;margin:20px 0 0}",
  ".buttons{display:flex;flex-direction:column;gap:10px;width:100%;margin-top:32px}",
  "button{font:inherit;font-size:17px;font-weight:600;border-radius:14px;padding:15px 18px;cursor:pointer;width:100%}",
  ".primary{background:var(--ink);color:var(--paper);border:0}",
  ".secondary{background:var(--paper);color:var(--ink);border:1px solid var(--rule)}",
  "button:disabled{opacity:.6;cursor:default}",
  ".privacy{margin-top:28px;font-size:13px;color:var(--ink-2)}.privacy a{color:inherit;text-underline-offset:3px}",
  "[hidden]{display:none!important}",
].join("");

// The page's script: Allow → passkey (options from the server) → /allow → the client's callback.
// Cancel → /cancel → the client's callback with access_denied. Failure shows Can't Sign In.
const ALLOW_PAGE_SCRIPT = `
const pageState = JSON.parse(document.getElementById("page-state").textContent);
const allowButton = document.getElementById("allow");
const cancelButton = document.getElementById("cancel");
const titleElement = document.getElementById("title");
const lineElement = document.getElementById("line");
function bytesFromBase64url(text) {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "===".slice((base64.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) { bytes[index] = binary.charCodeAt(index); }
  return bytes;
}
function base64urlFromBuffer(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) { binary += String.fromCharCode(bytes[index]); }
  return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
}
function requestOptionsFrom(serverOptions) {
  return { challenge: bytesFromBase64url(serverOptions.challenge), rpId: serverOptions.rpId, timeout: serverOptions.timeout, userVerification: serverOptions.userVerification, allowCredentials: [] };
}
function credentialJson(credential) {
  const response = credential.response;
  const userHandle = response.userHandle ? base64urlFromBuffer(response.userHandle) : undefined;
  return { id: credential.id, rawId: base64urlFromBuffer(credential.rawId), type: credential.type, clientExtensionResults: {},
    response: { clientDataJSON: base64urlFromBuffer(response.clientDataJSON), authenticatorData: base64urlFromBuffer(response.authenticatorData), signature: base64urlFromBuffer(response.signature), userHandle: userHandle } };
}
async function postJson(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
  const reply = await response.json();
  return { ok: response.ok, reply: reply };
}
function showWorking(working) {
  allowButton.disabled = working;
  cancelButton.disabled = working;
  allowButton.textContent = working ? pageState.signingIn : (pageState.failed ? pageState.tryAgain : pageState.allow);
}
function showFailure() {
  pageState.failed = true;
  titleElement.textContent = pageState.cantSignIn;
  lineElement.hidden = true;
  showWorking(false);
}
async function allowConnection() {
  showWorking(true);
  try {
    const optionsAnswer = await postJson(pageState.optionsPath, {});
    if (!optionsAnswer.ok) { showFailure(); return; }
    const credential = await navigator.credentials.get({ publicKey: requestOptionsFrom(optionsAnswer.reply.options) });
    const allowAnswer = await postJson(pageState.allowPath, { handle: pageState.handle, challengeId: optionsAnswer.reply.challengeId, credential: credentialJson(credential) });
    if (!allowAnswer.ok) { showFailure(); return; }
    window.location.assign(allowAnswer.reply.redirectTo);
  } catch (error) {
    showFailure();
  }
}
async function cancelConnection() {
  showWorking(true);
  try {
    const cancelAnswer = await postJson(pageState.cancelPath, { handle: pageState.handle });
    if (cancelAnswer.ok) { window.location.assign(cancelAnswer.reply.redirectTo); return; }
  } catch (error) {}
  window.close();
  showWorking(false);
}
allowButton.addEventListener("click", allowConnection);
cancelButton.addEventListener("click", cancelConnection);
`;

function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const hexPairs = Array.from(bytes, byteToHex);
  return hexPairs.join("");
}

function byteToHex(byte: number): string {
  return byte.toString(16).padStart(2, "0");
}

// JSON inside <script type="application/json">: "<" never closes the tag early.
function scriptSafeJson(value: unknown): string {
  const text = JSON.stringify(value);
  return text.replace(/</g, "\\u003c");
}

function pageSecurityPolicy(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export type AllowPageModel = { clientName: string; host: string; handle: string };

export function renderAllowPage(model: AllowPageModel, nonce: string): string {
  const pageState = {
    handle: model.handle,
    optionsPath: `${AUTHORIZE_PATH}/passkey/options`,
    allowPath: `${AUTHORIZE_PATH}/allow`,
    cancelPath: `${AUTHORIZE_PATH}/cancel`,
    allow: ALLOW_BUTTON,
    signingIn: SIGNING_IN_LABEL,
    cantSignIn: CANT_SIGN_IN_TITLE,
    tryAgain: TRY_AGAIN_BUTTON,
    failed: false,
  };
  const title = allowTitle(model.clientName);
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style nonce="${nonce}">${ALLOW_PAGE_STYLE}</style></head>`,
    '<body><main class="card">',
    WORDMARK_SVG,
    `<h1 id="title">${escapeHtml(title)}</h1>`,
    `<p class="host">${escapeHtml(model.host)}</p>`,
    `<p class="line" id="line">${escapeHtml(allowLine(model.clientName))}</p>`,
    '<div class="buttons">',
    `<button class="primary" id="allow" type="button">${ALLOW_BUTTON}</button>`,
    `<button class="secondary" id="cancel" type="button">${CANCEL_BUTTON}</button>`,
    "</div>",
    `<p class="privacy"><a href="/privacy" target="_blank" rel="noopener">${PRIVACY_LINK_TEXT}</a></p>`,
    "</main>",
    `<script type="application/json" id="page-state">${scriptSafeJson(pageState)}</script>`,
    `<script nonce="${nonce}">${ALLOW_PAGE_SCRIPT}</script>`,
    "</body></html>",
  ].join("\n");
}

export function renderCantConnectPage(nonce: string): string {
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${CANT_CONNECT_TITLE}</title>`,
    `<style nonce="${nonce}">${ALLOW_PAGE_STYLE}</style></head>`,
    '<body><main class="card">',
    WORDMARK_SVG,
    `<h1>${escapeHtml(CANT_CONNECT_TITLE)}</h1>`,
    "</main></body></html>",
  ].join("\n");
}

function htmlResponse(html: string, status: number, nonce: string, extraHeaders?: Headers): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "text/html; charset=UTF-8");
  headers.set("Cache-Control", "no-store");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  // Replaces the library's frame-ancestors-only policy with one that also keeps it
  headers.set("Content-Security-Policy", pageSecurityPolicy(nonce));
  return new Response(html, { status, headers });
}

function cantConnectResponse(status: number): Response {
  const nonce = newNonce();
  return htmlResponse(renderCantConnectPage(nonce), status, nonce);
}

async function parsedAuthRequest(helpers: OAuthHelpers, request: Request): Promise<AuthRequest | Response> {
  try {
    return await helpers.parseAuthRequest(request);
  } catch (error) {
    // Errors found after the redirect URI was checked go back to the client (OAuth 2.1 §4.1.2.1)
    if (error instanceof AuthorizationError && error.redirectTo !== undefined) {
      return Response.redirect(error.redirectTo, 302);
    }
    console.log(JSON.stringify({ event: "connector-authorize-refused", message: errorMessage(error) }));
    return cantConnectResponse(400);
  }
}

// GET /oauth/authorize: the Allow page.
async function handleAuthorizePage(c: AuthorizeContext) {
  const helpers = helpersOf(c);
  const authRequest = await parsedAuthRequest(helpers, c.req.raw);
  if (authRequest instanceof Response) {
    return authRequest;
  }
  let description: ConsentDescription;
  try {
    description = await helpers.describeConsent(authRequest);
  } catch (error) {
    console.log(JSON.stringify({ event: "connector-client-unresolved", message: errorMessage(error) }));
    return cantConnectResponse(400);
  }
  const consent = await helpers.beginConsent(authRequest);
  const clientName = displayClientName(description);
  // The spec requires the page to show where the tokens go: the client's verified domain if any,
  // else the redirect's host
  const host = description.clientDomain ?? description.redirectHost;
  const nonce = newNonce();
  const html = renderAllowPage({ clientName, host, handle: consent.handle }, nonce);
  return htmlResponse(html, 200, nonce, consent.headers);
}

// POST /oauth/authorize/passkey/options: a login challenge, as the phone's Sign In uses.
async function handlePasskeyOptions(c: AuthorizeContext) {
  if (await limitReached(c.env, c.req.raw, "passkey", PASSKEY_OPTIONS_LIMIT_PER_HOUR, Date.now())) {
    return tooManyResponse();
  }
  const options = await generateAuthenticationOptions({
    rpID: relyingPartyIdFor(c.env),
    userVerification: "required",
  });
  const challengeId = await storeChallenge(c.env.DB, options.challenge, "login", null, null);
  return jsonResponse({ challengeId, options }, 200);
}

function cantSignInResponse(): Response {
  return jsonResponse({ error: "cant-sign-in" }, 401);
}

async function hasOpenDeletionRequest(db: D1Database, userId: string): Promise<boolean> {
  const statement = boundStatement(db, "SELECT user_id FROM account_deletion_requests WHERE user_id = ?", userId);
  const row = await statement.first<{ user_id: string }>();
  return row !== null;
}

// The library grant id is the middle part of the code it puts in the redirect ("user:grant:secret").
export function grantIdFromRedirect(redirectTo: string): string | null {
  const code = new URL(redirectTo).searchParams.get("code") ?? "";
  const parts = code.split(":");
  if (parts.length !== 3 || parts[1].length === 0) {
    return null;
  }
  return parts[1];
}

// POST /oauth/authorize/allow {handle, challengeId, credential}: passkey, then consent, then the code.
async function handleAllow(c: AuthorizeContext) {
  const helpers = helpersOf(c);
  const body = await readJsonBody(c);
  const challengeRow = await takeChallenge(c.env.DB, body.challengeId, "login");
  if (challengeRow === null) {
    return cantSignInResponse();
  }
  const passkeyCheck = await checkPasskeyAssertion(c.env.DB, relyingPartyIdFor(c.env), challengeRow.challenge, body.credential);
  if (passkeyCheck.outcome !== "verified") {
    return cantSignInResponse();
  }
  const userStatement = boundStatement(c.env.DB, "SELECT id FROM users WHERE id = ?", passkeyCheck.userId);
  const user = await userStatement.first<{ id: string }>();
  // An account being deleted can't connect (its sessions already ended at Delete Account)
  if (user === null || (await hasOpenDeletionRequest(c.env.DB, user.id))) {
    return cantSignInResponse();
  }
  const updateCounter = boundStatement(c.env.DB, "UPDATE passkeys SET counter = ? WHERE credential_id = ?", passkeyCheck.newCounter, passkeyCheck.credentialId);
  await updateCounter.run();

  let approved;
  try {
    approved = await helpers.approveConsent(c.req.raw, typeof body.handle === "string" ? body.handle : "");
  } catch (error) {
    console.log(JSON.stringify({ event: "connector-consent-refused", message: errorMessage(error) }));
    return jsonResponse({ error: "expired" }, 400);
  }
  const description = await helpers.describeConsent(approved.request);
  const clientName = displayClientName(description);
  const completed = await helpers.completeAuthorization({
    request: approved.request,
    userId: user.id,
    scope: [CONNECTOR_SCOPE],
    metadata: { clientName },
    // grantId joins at the code exchange (addGrantToProps)
    props: { userId: user.id },
    // One grant per person per client, for metadata-document clients too (verify fix 9)
    revokeExistingGrants: true,
  });
  const grantId = grantIdFromRedirect(completed.redirectTo);
  if (grantId === null) {
    throw new Error("completeAuthorization returned a code without a grant id");
  }
  const nowIso = new Date().toISOString();
  await recordGrant(c.env.DB, { grantId, userId: user.id, clientId: approved.request.clientId, clientName, nowIso });
  return jsonResponse({ redirectTo: completed.redirectTo }, 200, approved.headers);
}

// POST /oauth/authorize/cancel {handle}: back to the client with access_denied.
async function handleCancel(c: AuthorizeContext) {
  const helpers = helpersOf(c);
  const body = await readJsonBody(c);
  try {
    const denied = await helpers.denyConsent(c.req.raw, typeof body.handle === "string" ? body.handle : "");
    const headers = new Headers(denied.headers);
    headers.delete("Location");
    return jsonResponse({ redirectTo: denied.redirectTo }, 200, headers);
  } catch (error) {
    console.log(JSON.stringify({ event: "connector-cancel-refused", message: errorMessage(error) }));
    return jsonResponse({ error: "expired" }, 400);
  }
}

const authorizeRoutes = new Hono<AuthorizeEnv>();
authorizeRoutes.get(AUTHORIZE_PATH, handleAuthorizePage);
authorizeRoutes.post(`${AUTHORIZE_PATH}/passkey/options`, handlePasskeyOptions);
authorizeRoutes.post(`${AUTHORIZE_PATH}/allow`, handleAllow);
authorizeRoutes.post(`${AUTHORIZE_PATH}/cancel`, handleCancel);
