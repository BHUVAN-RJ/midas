import { Hono } from "hono";
import type { Context, Next } from "hono";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
  RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { JESS_SIDEKICK_ID } from "./jess-sidekick";
import { MAKE_SIDEKICK_ID } from "./make-sidekick";
import { STAGING_EXTRA_SIDEKICK_IDS, STARTER_SIDEKICK_IDS, givesStagingExtras, stagingExtraAssignedAt, starterAssignedAt } from "./starter-sidekicks";
import {
  discardGuestAccount,
  GUEST_SIGNUP_LIMIT_TEXT,
  guestNameFor,
  guestSignupLimitReached,
  guestSignupStatement,
  hashClientIp,
  isGuestAccount,
  isGuestName,
} from "./guest-accounts";
import type { DeletionBindings } from "./account-deletion";
import { boundStatement, readJsonBody } from "./shared-helpers";

// Passkeys are bound to this domain. Changing it invalidates every passkey already created.
// The live Worker uses this default; the staging Worker sets RP_ID to its own domain, so a
// staging account is a separate account.
export const RELYING_PARTY_ID = "midas-api.midas-backend.workers.dev";
export const RELYING_PARTY_NAME = "Midas";
// iOS puts "https://<rp id>" in clientDataJSON for passkeys created by the app.
export const EXPECTED_ORIGIN = `https://${RELYING_PARTY_ID}`;
// Team ID plus bundle ID; the apple-app-site-association file lets this app use the domain.
export const APPLE_APP_ID = "ZQ2JPFYL98.com.bhuvanrj.midas";
// The "Midas Test" app (founder, 2026-10-14): a second install on the same phone, on staging only.
// Served only where the Worker sets SERVE_TEST_APP ("true" on staging), never on live.
export const TEST_APPLE_APP_ID = "ZQ2JPFYL98.com.bhuvanrj.midas.test";

export const CHALLENGE_LIFETIME_MS = 5 * 60 * 1000;
export const SESSION_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
export const MAX_NAME_LENGTH = 50;

type AuthBindings = {
  DB: D1Database;
  RP_ID?: string;
  // Discarding a guest on Sign In removes its R2 objects too (guest-accounts.ts)
  BUNDLES?: R2Bucket;
  FILES?: R2Bucket;
  // "true" on staging only: the Midas Test app, and the staging extra Sidekicks at sign-up
  SERVE_TEST_APP?: string;
};

type AuthVariables = {
  userId: string;
};

type AuthEnv = { Bindings: AuthBindings; Variables: AuthVariables };
type AuthContext = Context<AuthEnv>;

type ChallengeRow = {
  id: string;
  challenge: string;
  purpose: "register" | "login";
  user_id: string | null;
  user_name: string | null;
  expires_at: number;
};

type PasskeyRow = {
  credential_id: string;
  user_id: string;
  public_key: string;
  counter: number;
  transports: string | null;
};

type UserRow = {
  id: string;
  name: string;
};

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return isoBase64URL.fromBuffer(bytes);
}

function newSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return isoBase64URL.fromBuffer(bytes);
}

export async function hashToken(token: string): Promise<string> {
  const tokenBytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", tokenBytes);
  const digestBytes = new Uint8Array(digest);
  const hexPairs = Array.from(digestBytes, byteToHex);
  return hexPairs.join("");
}

function byteToHex(byte: number): string {
  return byte.toString(16).padStart(2, "0");
}

function relyingPartyId(c: AuthContext): string {
  return c.env.RP_ID ?? RELYING_PARTY_ID;
}

function expectedOrigin(c: AuthContext): string {
  return `https://${relyingPartyId(c)}`;
}

// The passkey a sign-in assertion names, checked against its stored public key. Shared by the
// phone's Sign In and the connector's Allow page (connector-oauth.ts), which must not create a
// session. Nothing is written here; the caller stores newCounter.
export type PasskeyCheck =
  | { outcome: "verified"; userId: string; credentialId: string; newCounter: number }
  | { outcome: "unknown passkey" }
  | { outcome: "not verified" };

export async function checkPasskeyAssertion(db: D1Database, rpId: string, expectedChallenge: string, rawResponse: unknown): Promise<PasskeyCheck> {
  const response = rawResponse as AuthenticationResponseJSON | undefined;
  const credentialId = typeof response?.id === "string" ? response.id : "";
  const passkeyStatement = boundStatement(db, "SELECT credential_id, user_id, public_key, counter, transports FROM passkeys WHERE credential_id = ?", credentialId);
  const passkey = await passkeyStatement.first<PasskeyRow>();
  if (passkey === null) {
    return { outcome: "unknown passkey" };
  }
  const storedTransports = passkey.transports
    ? (JSON.parse(passkey.transports) as AuthenticatorTransport[])
    : undefined;
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON,
      expectedChallenge,
      expectedOrigin: `https://${rpId}`,
      expectedRPID: rpId,
      requireUserVerification: true,
      credential: {
        id: passkey.credential_id,
        publicKey: isoBase64URL.toBuffer(passkey.public_key),
        counter: passkey.counter,
        transports: storedTransports,
      },
    });
  } catch {
    return { outcome: "not verified" };
  }
  if (!verification.verified) {
    return { outcome: "not verified" };
  }
  return { outcome: "verified", userId: passkey.user_id, credentialId: passkey.credential_id, newCounter: verification.authenticationInfo.newCounter };
}

// Names are unique regardless of case, matching the users_name_unique index.
async function isNameTaken(db: D1Database, name: string): Promise<boolean> {
  const nameStatement = boundStatement(db, "SELECT id FROM users WHERE name = ? COLLATE NOCASE", name);
  const existingUser = await nameStatement.first<{ id: string }>();
  return existingUser !== null;
}

function isUniqueNameViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("UNIQUE") && message.includes("users.name");
}

const NAME_TAKEN_ERROR = "that name is taken";

function cleanName(rawName: unknown): string | null {
  if (typeof rawName !== "string") {
    return null;
  }
  const trimmedName = rawName.trim();
  if (trimmedName.length === 0 || trimmedName.length > MAX_NAME_LENGTH) {
    return null;
  }
  // The guest prefix marks an account without a passkey (guest-accounts.ts); nobody may pick it
  if (isGuestName(trimmedName)) {
    return null;
  }
  return trimmedName;
}

export async function storeChallenge(
  db: D1Database,
  challenge: string,
  purpose: ChallengeRow["purpose"],
  userId: string | null,
  userName: string | null,
): Promise<string> {
  const challengeId = randomId();
  const expiresAt = Date.now() + CHALLENGE_LIFETIME_MS;
  const insert = boundStatement(db, "INSERT INTO auth_challenges (id, challenge, purpose, user_id, user_name, expires_at) VALUES (?, ?, ?, ?, ?, ?)", challengeId, challenge, purpose, userId, userName, expiresAt);
  await insert.run();
  return challengeId;
}

// Deletes the challenge as it is read, so a challenge can be verified at most once, even if it
// turns out to be expired or for the other purpose.
export async function takeChallenge(
  db: D1Database,
  challengeId: unknown,
  purpose: ChallengeRow["purpose"],
): Promise<ChallengeRow | null> {
  if (typeof challengeId !== "string") {
    return null;
  }
  const deleteStatement = boundStatement(db, "DELETE FROM auth_challenges WHERE id = ? RETURNING *", challengeId);
  const row = await deleteStatement.first<ChallengeRow>();
  if (row === null) {
    return null;
  }
  if (row.purpose !== purpose || row.expires_at < Date.now()) {
    return null;
  }
  return row;
}

function sessionInsert(db: D1Database, tokenHash: string, userId: string, nowIso: string) {
  const expiresAt = Date.now() + SESSION_LIFETIME_MS;
  return boundStatement(db, "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)", tokenHash, userId, nowIso, expiresAt);
}

// The Sidekicks every new account has, a guest's included: jess from sign-up (founder,
// 2026-10-22), Make (founder, 2026-10-24), then Reminders, Water and To-Do in that order (founder,
// 2026-11-01), deployed or not (starter-sidekicks.ts).
function newAccountAssignments(db: D1Database, userId: string, nowIso: string): D1PreparedStatement[] {
  const assignJess = boundStatement(db, "INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, ?, ?)", userId, JESS_SIDEKICK_ID, nowIso);
  const assignMake = boundStatement(db, "INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, ?, ?)", userId, MAKE_SIDEKICK_ID, nowIso);
  const statements = [assignJess, assignMake];
  for (const [listIndex, starterSidekickId] of STARTER_SIDEKICK_IDS.entries()) {
    const starterTime = starterAssignedAt(nowIso, listIndex);
    const assignStarter = boundStatement(db, "INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, ?, ?)", userId, starterSidekickId, starterTime);
    statements.push(assignStarter);
  }
  return statements;
}

// Staging only: every other Sidekick for a new full account (starter-sidekicks.ts,
// STAGING_EXTRA_SIDEKICK_IDS). Insert or ignore, so a guest that saves its passkey keeps any row it
// already had. None on live, and none at guest creation.
function stagingExtraAssignments(c: AuthContext, userId: string, nowIso: string): D1PreparedStatement[] {
  if (!givesStagingExtras(c.env)) {
    return [];
  }
  const statements: D1PreparedStatement[] = [];
  for (const [listIndex, extraSidekickId] of STAGING_EXTRA_SIDEKICK_IDS.entries()) {
    const extraTime = stagingExtraAssignedAt(nowIso, listIndex);
    const assignExtra = boundStatement(c.env.DB, "INSERT OR IGNORE INTO assignments (user_id, sidekick_id, assigned_at) VALUES (?, ?, ?)", userId, extraSidekickId, extraTime);
    statements.push(assignExtra);
  }
  return statements;
}

async function handleRegisterOptions(c: AuthContext) {
  const body = await readJsonBody(c);
  const name = cleanName(body.name);
  if (name === null) {
    return c.json({ error: `name must be 1 to ${MAX_NAME_LENGTH} characters` }, 400);
  }
  if (await isNameTaken(c.env.DB, name)) {
    return c.json({ error: NAME_TAKEN_ERROR }, 409);
  }

  // The user id is chosen now because the passkey stores it as its user handle.
  const userId = randomId();
  const options = await generateRegistrationOptions({
    rpName: RELYING_PARTY_NAME,
    rpID: relyingPartyId(c),
    userID: isoBase64URL.toBuffer(userId),
    userName: name,
    userDisplayName: name,
    attestationType: "none",
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });

  const challengeId = await storeChallenge(c.env.DB, options.challenge, "register", userId, name);
  return c.json({ challengeId, options });
}

async function handleRegisterVerify(c: AuthContext) {
  const body = await readJsonBody(c);
  const challengeRow = await takeChallenge(c.env.DB, body.challengeId, "register");
  if (challengeRow === null || challengeRow.user_id === null || challengeRow.user_name === null) {
    return c.json({ error: "unknown or expired challenge" }, 400);
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.credential as RegistrationResponseJSON,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: expectedOrigin(c),
      expectedRPID: relyingPartyId(c),
      requireUserVerification: true,
    });
  } catch {
    return c.json({ error: "passkey could not be verified" }, 400);
  }
  if (!verification.verified) {
    return c.json({ error: "passkey could not be verified" }, 400);
  }

  const credential = verification.registrationInfo.credential;
  const publicKey = isoBase64URL.fromBuffer(credential.publicKey);
  const transports = credential.transports ? JSON.stringify(credential.transports) : null;
  const userId = challengeRow.user_id;
  const userName = challengeRow.user_name;
  const nowIso = new Date().toISOString();
  const token = newSessionToken();
  const tokenHash = await hashToken(token);

  const insertUser = boundStatement(c.env.DB, "INSERT INTO users (id, name, created_at) VALUES (?, ?, ?)", userId, userName, nowIso);
  const insertPasskey = boundStatement(c.env.DB, "INSERT INTO passkeys (credential_id, user_id, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?)", credential.id, userId, publicKey, credential.counter, transports, nowIso);
  const insertSession = sessionInsert(c.env.DB, tokenHash, userId, nowIso);
  const assignSidekicks = newAccountAssignments(c.env.DB, userId, nowIso);
  const assignStagingExtras = stagingExtraAssignments(c, userId, nowIso);
  // One batch is one transaction: a user never exists without its passkey. Two sign-ups that
  // raced past the name check in /options meet the unique index here; the second is refused.
  try {
    await c.env.DB.batch([insertUser, insertPasskey, insertSession, ...assignSidekicks, ...assignStagingExtras]);
  } catch (error) {
    if (isUniqueNameViolation(error)) {
      return c.json({ error: NAME_TAKEN_ERROR }, 409);
    }
    throw error;
  }

  return c.json({ token, user: { id: userId, name: userName } });
}

async function handleLoginOptions(c: AuthContext) {
  // No allowCredentials: the phone offers whichever Midas passkey it holds.
  const options = await generateAuthenticationOptions({
    rpID: relyingPartyId(c),
    userVerification: "required",
  });
  const challengeId = await storeChallenge(c.env.DB, options.challenge, "login", null, null);
  return c.json({ challengeId, options });
}

async function handleLoginVerify(c: AuthContext) {
  const body = await readJsonBody(c);
  const challengeRow = await takeChallenge(c.env.DB, body.challengeId, "login");
  if (challengeRow === null) {
    return c.json({ error: "unknown or expired challenge" }, 400);
  }

  const passkeyCheck = await checkPasskeyAssertion(c.env.DB, relyingPartyId(c), challengeRow.challenge, body.credential);
  if (passkeyCheck.outcome === "unknown passkey") {
    return c.json({ error: "unknown passkey" }, 401);
  }
  if (passkeyCheck.outcome === "not verified") {
    return c.json({ error: "passkey could not be verified" }, 401);
  }

  const userStatement = boundStatement(c.env.DB, "SELECT id, name FROM users WHERE id = ?", passkeyCheck.userId);
  const user = await userStatement.first<UserRow>();
  if (user === null) {
    return c.json({ error: "unknown passkey" }, 401);
  }

  const nowIso = new Date().toISOString();
  const token = newSessionToken();
  const tokenHash = await hashToken(token);
  const updateCounter = boundStatement(c.env.DB, "UPDATE passkeys SET counter = ? WHERE credential_id = ?", passkeyCheck.newCounter, passkeyCheck.credentialId);
  const insertSession = sessionInsert(c.env.DB, tokenHash, user.id, nowIso);
  await c.env.DB.batch([updateCounter, insertSession]);
  // Sign In from the first run replaces the guest the phone had (founder, 2026-11-28)
  await discardPresentedGuest(c, user.id);

  return c.json({ token, user: { id: user.id, name: user.name } });
}

// The user id behind the request's bearer token, or null (no token, unknown or expired).
async function sessionUserId(c: AuthContext): Promise<string | null> {
  const authorization = c.req.header("Authorization") ?? "";
  const bearerPrefix = "Bearer ";
  if (!authorization.startsWith(bearerPrefix)) {
    return null;
  }
  const tokenHash = await hashToken(authorization.slice(bearerPrefix.length));
  const sessionStatement = boundStatement(c.env.DB, "SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?", tokenHash, Date.now());
  const session = await sessionStatement.first<{ user_id: string }>();
  return session === null ? null : session.user_id;
}

// A Sign In that still carries the phone's guest session discards that guest and everything it
// made. Only a guest is ever removed (guest-accounts.ts checks), never the account signed in to.
// A failure here never fails the sign in: the guest then simply has no session the phone keeps.
async function discardPresentedGuest(c: AuthContext, signedInUserId: string): Promise<void> {
  try {
    const presentedUserId = await sessionUserId(c);
    if (presentedUserId === null || presentedUserId === signedInUserId) {
      return;
    }
    const environment = c.env as unknown as DeletionBindings;
    await discardGuestAccount(environment, presentedUserId);
  } catch (error) {
    console.log(JSON.stringify({ event: "guest-discard-failed", message: error instanceof Error ? error.message : String(error) }));
  }
}

/* ---------- Guests (first run, edit first; founder, 2026-11-28) ---------- */

// POST /auth/guest: a new install's account before any passkey. It gets the same Sidekicks as a
// sign-up and a normal session; its name is reserved until the person picks one (step 5).
async function handleGuestCreate(c: AuthContext) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  // At most 10 guests per client IP in 24 hours (founder, 2026-11-28; guest-accounts.ts). Cloudflare
  // always sets CF-Connecting-IP in front of the Worker; without it (local runs) nothing is counted.
  const clientIp = c.req.header("CF-Connecting-IP") ?? "";
  const ipHash = clientIp.length > 0 ? await hashClientIp(clientIp) : null;
  if (ipHash !== null && (await guestSignupLimitReached(c.env.DB, ipHash, nowMs))) {
    console.log(JSON.stringify({ event: "guest-signup-limited" }));
    return c.json({ error: GUEST_SIGNUP_LIMIT_TEXT, reason: "guest-signup-limit" }, 429);
  }
  const userId = randomId();
  const guestName = guestNameFor(userId);
  const token = newSessionToken();
  const tokenHash = await hashToken(token);
  const insertUser = boundStatement(c.env.DB, "INSERT INTO users (id, name, created_at) VALUES (?, ?, ?)", userId, guestName, nowIso);
  const insertSession = sessionInsert(c.env.DB, tokenHash, userId, nowIso);
  const assignSidekicks = newAccountAssignments(c.env.DB, userId, nowIso);
  const statements = [insertUser, insertSession, ...assignSidekicks];
  if (ipHash !== null) {
    statements.push(guestSignupStatement(c.env.DB, ipHash, nowIso));
  }
  await c.env.DB.batch(statements);
  return c.json({ token, user: { id: userId, name: guestName, guest: true } });
}

// Only a guest may save its passkey; an account that already has one answers 409.
async function requireGuest(c: AuthContext, next: Next) {
  const stillGuest = await isGuestAccount(c.env.DB, c.get("userId"));
  if (!stillGuest) {
    return c.json({ error: "account already saved" }, 409);
  }
  await next();
}

// POST /auth/guest/register/options {name}: the passkey for this same account. The passkey's user
// handle is the guest's own id, so the account, its Reminders and its edits stay as they are.
async function handleGuestRegisterOptions(c: AuthContext) {
  const body = await readJsonBody(c);
  const name = cleanName(body.name);
  if (name === null) {
    return c.json({ error: `name must be 1 to ${MAX_NAME_LENGTH} characters` }, 400);
  }
  if (await isNameTaken(c.env.DB, name)) {
    return c.json({ error: NAME_TAKEN_ERROR }, 409);
  }
  const userId = c.get("userId");
  const options = await generateRegistrationOptions({
    rpName: RELYING_PARTY_NAME,
    rpID: relyingPartyId(c),
    userID: isoBase64URL.toBuffer(userId),
    userName: name,
    userDisplayName: name,
    attestationType: "none",
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });
  const challengeId = await storeChallenge(c.env.DB, options.challenge, "register", userId, name);
  return c.json({ challengeId, options });
}

// POST /auth/guest/register/verify {challengeId, credential}: the passkey is stored and the name
// set in one transaction; the session the phone holds keeps working.
async function handleGuestRegisterVerify(c: AuthContext) {
  const body = await readJsonBody(c);
  const userId = c.get("userId");
  const challengeRow = await takeChallenge(c.env.DB, body.challengeId, "register");
  // A challenge made for another account (or for a plain sign-up) never saves this one
  if (challengeRow === null || challengeRow.user_id !== userId || challengeRow.user_name === null) {
    return c.json({ error: "unknown or expired challenge" }, 400);
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.credential as RegistrationResponseJSON,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: expectedOrigin(c),
      expectedRPID: relyingPartyId(c),
      requireUserVerification: true,
    });
  } catch {
    return c.json({ error: "passkey could not be verified" }, 400);
  }
  if (!verification.verified) {
    return c.json({ error: "passkey could not be verified" }, 400);
  }

  const credential = verification.registrationInfo.credential;
  const publicKey = isoBase64URL.fromBuffer(credential.publicKey);
  const transports = credential.transports ? JSON.stringify(credential.transports) : null;
  const userName = challengeRow.user_name;
  const nowIso = new Date().toISOString();
  const insertPasskey = boundStatement(c.env.DB, "INSERT INTO passkeys (credential_id, user_id, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?)", credential.id, userId, publicKey, credential.counter, transports, nowIso);
  const setName = boundStatement(c.env.DB, "UPDATE users SET name = ? WHERE id = ?", userName, userId);
  const assignStagingExtras = stagingExtraAssignments(c, userId, nowIso);
  try {
    await c.env.DB.batch([setName, insertPasskey, ...assignStagingExtras]);
  } catch (error) {
    if (isUniqueNameViolation(error)) {
      return c.json({ error: NAME_TAKEN_ERROR }, 409);
    }
    throw error;
  }
  return c.json({ user: { id: userId, name: userName } });
}

// Rejects any request without a live session; on success the user id is in c.get("userId").
export async function requireSession(c: AuthContext, next: Next) {
  const authorization = c.req.header("Authorization") ?? "";
  const bearerPrefix = "Bearer ";
  if (!authorization.startsWith(bearerPrefix)) {
    return c.json({ error: "sign in required" }, 401);
  }
  const token = authorization.slice(bearerPrefix.length);
  const tokenHash = await hashToken(token);
  const sessionStatement = boundStatement(c.env.DB, "SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?", tokenHash, Date.now());
  const session = await sessionStatement.first<{ user_id: string }>();
  if (session === null) {
    return c.json({ error: "sign in required" }, 401);
  }
  c.set("userId", session.user_id);
  await next();
}

async function handleMe(c: AuthContext) {
  const userStatement = boundStatement(c.env.DB, "SELECT id, name FROM users WHERE id = ?", c.get("userId"));
  const user = await userStatement.first<UserRow>();
  if (user === null) {
    return c.json({ error: "sign in required" }, 401);
  }
  // A guest says so; a saved account answers exactly as before
  const stillGuest = isGuestName(user.name) && (await isGuestAccount(c.env.DB, user.id));
  if (stillGuest) {
    return c.json({ user: { id: user.id, name: user.name, guest: true } });
  }
  return c.json({ user: { id: user.id, name: user.name } });
}

// Served at /.well-known/apple-app-site-association so iOS lets the shell use passkeys for
// RELYING_PARTY_ID. Must be JSON with no redirect.
export function handleAppleAppSiteAssociation(c: Context) {
  const environment = c.env as { SERVE_TEST_APP?: string } | undefined;
  const apps = [APPLE_APP_ID];
  if (environment?.SERVE_TEST_APP === "true") {
    apps.push(TEST_APPLE_APP_ID);
  }
  // applinks: an invite (/i/<token>, docs/SHARING.md) opens the app when it is installed.
  return c.json({ webcredentials: { apps }, applinks: { details: [{ appIDs: apps, components: [{ "/": "/i/*" }] }] } });
}

export const authRoutes = new Hono<AuthEnv>();
authRoutes.post("/register/options", handleRegisterOptions);
authRoutes.post("/register/verify", handleRegisterVerify);
authRoutes.post("/login/options", handleLoginOptions);
authRoutes.post("/login/verify", handleLoginVerify);
authRoutes.get("/me", requireSession, handleMe);
authRoutes.post("/guest", handleGuestCreate);
authRoutes.post("/guest/register/options", requireSession, requireGuest, handleGuestRegisterOptions);
authRoutes.post("/guest/register/verify", requireSession, requireGuest, handleGuestRegisterVerify);
