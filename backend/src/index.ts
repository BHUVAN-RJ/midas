import { Hono } from "hono";
import type { Context, Next } from "hono";
import { accountRoutes, alertFounder } from "./account";
import { accountDeletionRoutes, remindOpenDeletions } from "./account-deletion";
import { authRoutes, handleAppleAppSiteAssociation, requireSession } from "./auth";
import { connectorGrantRoutes } from "./connector-grants";
import { filesRoutes } from "./files";
import { removeStaleGuests } from "./guest-accounts";
import { jessRerunRoutes } from "./jess-rerun";
import { jessRoutes } from "./jess-route";
import { makeRoutes } from "./make";
import { makeBuildRoutes } from "./make-build";
import { makeFillRoutes } from "./make-fill";
import { publicPageRoutes } from "./public-pages";
import { pushRoutes } from "./push";
import { REMINDER_QUEUE_CRON, reminderQueueRoutes, runReminderQueue } from "./reminder-queue";
import { repairBlockedRoutes } from "./repair-blocked";
import { repairPublishRoutes } from "./repair-publish";
import { repairRoutes } from "./repairs";
import { sidekickLockRoutes } from "./sidekick-locks";
import { sidekickRoutes } from "./sidekicks";
import { guestWebRoutes } from "./guest-web";
import { guestRoutes, inviteRoutes, spaceRoutes } from "./spaces";
import { syncRoutes } from "./sync";
import { voiceRoutes } from "./voice-route";

type Bindings = {
  DB: D1Database;
  BUNDLES: R2Bucket;
  // User files (unified data, 2026-10-15): midas-files-staging / midas-files. Optional until the
  // binding is added to wrangler.jsonc; the file routes answer 503 without it.
  FILES?: R2Bucket;
  // Passkey domain; set on the staging Worker, absent on live (see RELYING_PARTY_ID).
  RP_ID?: string;
  // Shared secret for the repair runner on the Mac mini (wrangler secret put REPAIR_RUNNER_TOKEN).
  REPAIR_RUNNER_TOKEN?: string;
  // OpenRouter key for voice reminders (wrangler secret put OPENROUTER_API_KEY), staging first.
  OPENROUTER_API_KEY?: string;
  // Make (2026-10-24): the founder's user id on this environment (a var in wrangler.jsonc), and
  // the APNs key for pushes (wrangler secret put APNS_KEY_P8 / APNS_KEY_ID / APNS_TEAM_ID).
  MAKE_FOUNDER_USER_ID?: string;
  APNS_KEY_P8?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  // Account deletion (founder, 2026-11-02): the founder's script presents it
  // (wrangler secret put ACCOUNT_DELETION_TOKEN); without it the deletion routes answer 401.
  ACCOUNT_DELETION_TOKEN?: string;
  // Make builds the Sidekick itself (founder, 2026-11-30): "on" in staging's vars only; unset on
  // live keeps Make the founder-by-hand flow (make-build.ts).
  MAKE_AUTO_BUILD?: string;
  // Sidekicks in Claude (founder, 2026-12-03): "on" in staging's vars only. With it on, every request
  // goes through the OAuth provider in connector-oauth.ts; unset (live) the app answers alone.
  CONNECTOR?: string;
  // The URL a person pastes into Claude, e.g. https://midas-api-staging.midas-backend.workers.dev/mcp
  MCP_RESOURCE?: string;
  // The OAuth library's grants, hashed tokens and clients (staging: midas-oauth-staging)
  OAUTH_KV?: KVNamespace;
  // Which sandbox runs a Sidekick's tools.js for the connector (tool-runner.ts)
  TOOL_RUNNER?: string;
};

type AppContext = Context<{ Bindings: Bindings }>;

// Sidekick pages are served by the shell under this scheme, so their fetch Origin is
// "sidekick://<id>". Only those origins get CORS; a browser page elsewhere gets none.
const SIDEKICK_ORIGIN_PATTERN = /^sidekick:\/\/[a-z0-9-]{1,40}$/;

const app = new Hono<{ Bindings: Bindings }>();

async function sidekickCors(c: AppContext, next: Next) {
  const requestOrigin = c.req.header("Origin") ?? "";
  const isSidekickOrigin = SIDEKICK_ORIGIN_PATTERN.test(requestOrigin);

  if (c.req.method === "OPTIONS") {
    if (!isSidekickOrigin) {
      return c.body(null, 403);
    }
    c.header("Access-Control-Allow-Origin", requestOrigin);
    c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    c.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
    c.header("Access-Control-Max-Age", "600");
    c.header("Vary", "Origin");
    return c.body(null, 204);
  }

  await next();
  if (isSidekickOrigin) {
    c.res.headers.set("Access-Control-Allow-Origin", requestOrigin);
    c.res.headers.append("Vary", "Origin");
  }
}

async function probeBinding(probe: () => Promise<unknown>): Promise<string> {
  try {
    await probe();
    return "ok";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

// Reports each binding separately so a phone can tell which one is down.
async function handleHealth(c: AppContext) {
  const probeD1 = () => c.env.DB.prepare("SELECT 1").first();
  const probeR2 = () => c.env.BUNDLES.list({ limit: 1 });
  const [d1, r2] = await Promise.all([probeBinding(probeD1), probeBinding(probeR2)]);

  const ok = d1 === "ok" && r2 === "ok";
  return c.json({ ok, d1, r2, time: new Date().toISOString() }, ok ? 200 : 503);
}

app.use("*", sidekickCors);
app.get("/health", handleHealth);
// App Store Connect's privacy policy and support URLs (build 22, 2026-10-31): no sign-in
app.route("/", publicPageRoutes);
app.route("/sidekicks", sidekickRoutes);
app.route("/sync", syncRoutes);
app.route("/files", filesRoutes);
// Repair asked for on a built-in Sidekick (Make, 2026-10-24), before the repair routes
app.route("/repairs", repairBlockedRoutes);
// The jess re-run's runner-only routes (jess grows the Sidekick), beside the repair routes
app.route("/repairs", jessRerunRoutes);
app.route("/repairs", repairPublishRoutes);
app.route("/repairs", repairRoutes);
// One sign-in check for every /voice request, the jess router's included (founder, 2026-10-21:
// one session lookup per request); neither route group checks it again
app.use("/voice/*", requireSession);
app.route("/voice/jess", jessRoutes);
app.route("/voice", voiceRoutes);
app.get("/.well-known/apple-app-site-association", handleAppleAppSiteAssociation);
app.route("/auth", authRoutes);
// Settings, Connected Apps (founder, 2026-12-03): before /account, whose session check covers it too
app.route("/account/connectors", connectorGrantRoutes);
// Settings: Sign Out and Delete Account (founder, 2026-10-31)
app.route("/account", accountRoutes);
// Carrying out a deletion: the founder's script and the runner only (account-deletion.ts)
app.route("/account-deletions", accountDeletionRoutes);
// Server reminder queue (founder, 2026-12-19; docs/NOTIFICATIONS.md 6.7): the phone's bookings report
app.route("/push/reminders", reminderQueueRoutes);
// Face ID lock per Sidekick, server side (founder, 2026-12-18; sidekick-locks.ts)
app.route("/me", sidekickLockRoutes);
app.route("/push", pushRoutes);
// The runner's build jobs (staging only, founder 2026-11-30), beside the founder's Make routes
app.route("/make", makeBuildRoutes);
// The fill-in after a build (staging only, founder 2026-12-01): the runner's routes, before Make's own
app.route("/make", makeFillRoutes);
app.route("/make", makeRoutes);
// Sharing (founder, 2026-11-28; docs/SHARING.md): spaces for members, invites, web guests.
app.route("/spaces", spaceRoutes);
app.route("/invites", inviteRoutes);
// Web guests' files, passkeys and web app manifest (staging round, founder 2026-12-19; guest-web.ts)
app.route("/", guestWebRoutes);
app.route("/", guestRoutes);

// The daily cron (a "triggers.crons" entry in wrangler.jsonc): an account deletion alert that
// reached no phone is sent again, and the founder is reminded on day 6 of the 7. Guests never
// saved and older than 7 days are removed (founder, 2026-11-28; guest-accounts.ts). One job
// failing never stops the other.
async function handleScheduled(controller: ScheduledController, env: Bindings, executionContext: ExecutionContext): Promise<void> {
  const nowMs = Date.now();
  if (controller.cron === REMINDER_QUEUE_CRON) {
    await runReminderQueueJob(env, nowMs, executionContext);
    return;
  }
  const reminding = remindOpenDeletions(env, nowMs, alertFounder);
  const cleaning = removeStaleGuests(env, nowMs);
  const both = Promise.allSettled([reminding, cleaning]);
  executionContext.waitUntil(both);
  const outcomes = await both;
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      const message = outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      console.error(`daily cron job failed: ${message}`);
    }
  }
}

// The minute cron (founder, 2026-12-19; docs/NOTIFICATIONS.md 6.7): reminders the phone did not book
// are sent from the server at their time. Every other cron runs the daily jobs above.
async function runReminderQueueJob(env: Bindings, nowMs: number, executionContext: ExecutionContext): Promise<void> {
  const running = runReminderQueue(env, nowMs);
  executionContext.waitUntil(running);
  try {
    await running;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`reminder queue cron failed: ${message}`);
  }
}

// The MCP surface (connector-mcp.ts, with the QuickJS runner behind it) is loaded together with the
// OAuth module and handed to it once per isolate, so live and connector-off requests never load it.
// A handler already registered (a test's stand-in) is left in place.
async function registerMcpOnce(connector: typeof import("./connector-oauth")): Promise<void> {
  if (connector.hasMcpHandler()) {
    return;
  }
  const mcp = await import("./connector-mcp");
  connector.registerMcpHandler(mcp.handleMcp);
}

// With CONNECTOR "on" the OAuth provider wraps the app (connector-oauth.ts, loaded only then: the
// OAuth library needs "cloudflare:workers"). Off, the app answers exactly as before. The default
// export keeps its shape, so tests keep calling worker.request (verify fix 1, 2026-12-03).
async function handleFetch(request: Request, env: Bindings, executionContext: ExecutionContext): Promise<Response> {
  if (env.CONNECTOR !== "on") {
    return app.fetch(request, env, executionContext);
  }
  const connector = await import("./connector-oauth");
  await registerMcpOnce(connector);
  const connectorEnv = env as unknown as import("./connector-oauth").ConnectorBindings;
  return connector.connectorFetch(app, request, connectorEnv, executionContext);
}

const worker = { fetch: handleFetch, request: app.request, scheduled: handleScheduled };

export default worker;
