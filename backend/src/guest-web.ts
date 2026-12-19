import { Hono } from "hono";
import type { Context } from "hono";
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, AuthenticatorTransport, RegistrationResponseJSON } from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { RELYING_PARTY_ID, RELYING_PARTY_NAME, storeChallenge, takeChallenge } from "./auth";
import {
  handleFileDownload,
  handleSingleUpload,
  handleUploadComplete,
  handleUploadPart,
  handleUploadStart,
  handleUploadStatus,
  ownerKeyOf,
} from "./file-access";
import type { FileReader } from "./file-access";
import { MAX_FILE_BYTES } from "./files";
import { guestManifest } from "./guest-web-pages";
import { GUEST_COOKIE, GUEST_LIFETIME_MS, currentSpaceValue, guestFromCookie, personRow, randomToken } from "./spaces";
import type { GuestRow, SpaceBindings } from "./spaces";
import { boundStatement, readJsonObjectBody, sha256Hex } from "./shared-helpers";

// Web guests on the Midas website (staging round, founder 2026-12-19; docs/briefs/staging-round-2026-12-19.md,
// media-guests (a), (b), (c)). A guest is a person in one space without Midas (docs/SHARING.md):
//
// - Files: the page's store.putFile / store.fileUrl call /_midas/files on this origin, as they do in
//   the shell. A guest's files live under "spaces/<spaceId>/<personId>/"; a guest reads their own
//   files and every file a record in their space references (file-access.ts). Large files go up in
//   parts through /_midas/files/uploads, the same way the phone sends them to /files/uploads.
// - Passkey: the first visit offers to save a passkey (guest-web-pages.ts); a later visit with no
//   session signs in with it at /g and gets a new guest session. A passkey belongs to one person
//   in one space; a person who left or was removed can no longer sign in.
// - Web app: /g/manifest.webmanifest, so Add to Home Screen opens the Sidekick full screen.

type GuestWebEnv = { Bindings: SpaceBindings & { FILES?: R2Bucket; RP_ID?: string } };
type GuestWebContext = Context<GuestWebEnv>;

// Marks a challenge as a guest one, so the app's own sign-in never accepts it and the other way
// round (auth.ts refuses a register challenge without a user name; a guest login checks this).
const GUEST_REGISTER_MARK = "guest-register:";
const GUEST_LOGIN_MARK = "guest-login";
const MAX_PASSKEYS_PER_PERSON = 10;

type GuestPasskeyRow = { credential_id: string; space_id: string; person_id: string; public_key: string; counter: number; transports: string | null };

function relyingPartyId(c: GuestWebContext): string {
  return c.env.RP_ID ?? RELYING_PARTY_ID;
}

function guestReader(guest: GuestRow): FileReader {
  return { kind: "guest", spaceId: guest.space_id, personId: guest.person_id };
}

function signedOut(c: GuestWebContext) {
  return c.json({ ok: false, error: "invite expired" }, 401);
}

// ---------------------------------------------------------------------------------------------
// Files

async function handleGuestFileUpload(c: GuestWebContext) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    return signedOut(c);
  }
  const response = await handleSingleUpload(c, c.env, ownerKeyOf(guestReader(guest)), undefined, MAX_FILE_BYTES);
  return withOkField(response);
}

// The page's putFile reads {ok, ref} (shell/sdk/midas-store.js), as the shell answers it.
async function withOkField(response: Response): Promise<Response> {
  const body = (await response.json()) as Record<string, unknown>;
  const ok = response.status >= 200 && response.status < 300;
  return new Response(JSON.stringify({ ok, ...body }), { status: response.status, headers: { "Content-Type": "application/json" } });
}

async function handleGuestFileDownload(c: GuestWebContext) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    return signedOut(c);
  }
  return handleFileDownload(c, c.env, c.req.param("id") ?? "", guestReader(guest));
}

async function handleGuestUploadStart(c: GuestWebContext) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    return signedOut(c);
  }
  return withOkField(await handleUploadStart(c, c.env, ownerKeyOf(guestReader(guest))));
}

async function handleGuestUploadStatus(c: GuestWebContext) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    return signedOut(c);
  }
  return handleUploadStatus(c, c.env, ownerKeyOf(guestReader(guest)), c.req.param("uploadId") ?? "");
}

async function handleGuestUploadPart(c: GuestWebContext) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    return signedOut(c);
  }
  return handleUploadPart(c, c.env, ownerKeyOf(guestReader(guest)), c.req.param("uploadId") ?? "", c.req.param("partNumber") ?? "");
}

async function handleGuestUploadComplete(c: GuestWebContext) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    return signedOut(c);
  }
  return withOkField(await handleUploadComplete(c, c.env, ownerKeyOf(guestReader(guest)), c.req.param("uploadId") ?? ""));
}

// ---------------------------------------------------------------------------------------------
// Web app manifest

async function handleManifest(c: GuestWebContext) {
  const guest = await guestFromCookie(c);
  let name = "Midas";
  if (guest !== null) {
    const spaceRecord = await currentSpaceValue(c.env.DB, guest.space_id, "space:info");
    if (spaceRecord !== null && typeof spaceRecord.name === "string" && spaceRecord.name.trim().length > 0) {
      name = spaceRecord.name.trim();
    }
  }
  return new Response(JSON.stringify(guestManifest(name)), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-store" } });
}

// ---------------------------------------------------------------------------------------------
// Passkeys

async function personPasskeyCount(db: D1Database, guest: GuestRow): Promise<number> {
  const statement = boundStatement(db, "SELECT COUNT(*) AS count FROM space_guest_passkeys WHERE space_id = ? AND person_id = ?", guest.space_id, guest.person_id);
  const row = await statement.first<{ count: number }>();
  return row?.count ?? 0;
}

// POST /g/passkey/status: whether this guest saved a passkey already (the sheet shows only if not).
async function handlePasskeyStatus(c: GuestWebContext) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    return signedOut(c);
  }
  const count = await personPasskeyCount(c.env.DB, guest);
  return c.json({ ok: true, hasPasskey: count > 0 });
}

function guestMark(guest: GuestRow): string {
  return `${GUEST_REGISTER_MARK}${guest.space_id}:${guest.person_id}`;
}

// The name the iPhone shows for the passkey: the person's name and the space's name.
async function passkeyName(db: D1Database, guest: GuestRow): Promise<string> {
  const person = await currentSpaceValue(db, guest.space_id, `person:${guest.person_id}`);
  const space = await currentSpaceValue(db, guest.space_id, "space:info");
  const personName = typeof person?.name === "string" && person.name.trim().length > 0 ? person.name.trim() : "Guest";
  const spaceName = typeof space?.name === "string" && space.name.trim().length > 0 ? space.name.trim() : "Midas";
  return `${personName} (${spaceName})`.slice(0, 64);
}

async function handleRegisterOptions(c: GuestWebContext) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    return signedOut(c);
  }
  if ((await personPasskeyCount(c.env.DB, guest)) >= MAX_PASSKEYS_PER_PERSON) {
    return c.json({ ok: false, error: "too many passkeys" }, 409);
  }
  const name = await passkeyName(c.env.DB, guest);
  const userIdBytes = crypto.getRandomValues(new Uint8Array(16));
  const options = await generateRegistrationOptions({
    rpName: RELYING_PARTY_NAME,
    rpID: relyingPartyId(c),
    userID: userIdBytes,
    userName: name,
    userDisplayName: name,
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  // user_name stays null: the app's /auth/register/verify refuses such a challenge.
  const challengeId = await storeChallenge(c.env.DB, options.challenge, "register", guestMark(guest), null);
  return c.json({ ok: true, challengeId, options });
}

async function handleRegisterVerify(c: GuestWebContext) {
  const guest = await guestFromCookie(c);
  if (guest === null) {
    return signedOut(c);
  }
  const body = await readJsonObjectBody(c);
  const challengeRow = await takeChallenge(c.env.DB, body.challengeId, "register");
  if (challengeRow === null || challengeRow.user_id !== guestMark(guest) || challengeRow.user_name !== null) {
    return c.json({ ok: false, error: "unknown or expired challenge" }, 400);
  }
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.credential as RegistrationResponseJSON,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: `https://${relyingPartyId(c)}`,
      expectedRPID: relyingPartyId(c),
      requireUserVerification: true,
    });
  } catch {
    return c.json({ ok: false, error: "passkey could not be verified" }, 400);
  }
  if (!verification.verified) {
    return c.json({ ok: false, error: "passkey could not be verified" }, 400);
  }
  const credential = verification.registrationInfo.credential;
  const publicKey = isoBase64URL.fromBuffer(credential.publicKey);
  const transports = credential.transports ? JSON.stringify(credential.transports) : null;
  await boundStatement(
    c.env.DB,
    "INSERT INTO space_guest_passkeys (credential_id, space_id, person_id, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(credential_id) DO NOTHING",
    credential.id,
    guest.space_id,
    guest.person_id,
    publicKey,
    credential.counter,
    transports,
    new Date().toISOString(),
  ).run();
  return c.json({ ok: true });
}

async function handleLoginOptions(c: GuestWebContext) {
  // No allowCredentials: the browser offers whichever passkey it holds for this site.
  const options = await generateAuthenticationOptions({ rpID: relyingPartyId(c), userVerification: "required" });
  const challengeId = await storeChallenge(c.env.DB, options.challenge, "login", GUEST_LOGIN_MARK, null);
  return c.json({ ok: true, challengeId, options });
}

// POST /g/passkey/login/verify: a verified guest passkey of a person still in the space gets a new
// guest session (cookie), the same as opening the invite did.
async function handleLoginVerify(c: GuestWebContext) {
  const body = await readJsonObjectBody(c);
  const challengeRow = await takeChallenge(c.env.DB, body.challengeId, "login");
  if (challengeRow === null || challengeRow.user_id !== GUEST_LOGIN_MARK) {
    return c.json({ ok: false, error: "unknown or expired challenge" }, 400);
  }
  const response = body.credential as AuthenticationResponseJSON | undefined;
  const credentialId = typeof response?.id === "string" ? response.id : "";
  const passkey = await boundStatement(c.env.DB, "SELECT credential_id, space_id, person_id, public_key, counter, transports FROM space_guest_passkeys WHERE credential_id = ?", credentialId).first<GuestPasskeyRow>();
  if (passkey === null) {
    return c.json({ ok: false, error: "unknown passkey" }, 401);
  }
  const storedTransports = passkey.transports ? (JSON.parse(passkey.transports) as AuthenticatorTransport[]) : undefined;
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: response as AuthenticationResponseJSON,
      expectedChallenge: challengeRow.challenge,
      expectedOrigin: `https://${relyingPartyId(c)}`,
      expectedRPID: relyingPartyId(c),
      requireUserVerification: true,
      credential: { id: passkey.credential_id, publicKey: isoBase64URL.toBuffer(passkey.public_key), counter: passkey.counter, transports: storedTransports },
    });
  } catch {
    return c.json({ ok: false, error: "passkey could not be verified" }, 401);
  }
  if (!verification.verified) {
    return c.json({ ok: false, error: "passkey could not be verified" }, 401);
  }
  const person = await personRow(c.env.DB, passkey.space_id, passkey.person_id);
  if (person === null || person.user_id !== null || person.left_at !== null || person.removed_at !== null) {
    return c.json({ ok: false, error: "invite expired" }, 401);
  }
  const guestToken = randomToken();
  const guestHash = await sha256Hex(guestToken);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  await c.env.DB.batch([
    boundStatement(c.env.DB, "INSERT INTO space_guests (token_hash, space_id, person_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)", guestHash, passkey.space_id, passkey.person_id, nowIso, nowMs + GUEST_LIFETIME_MS),
    boundStatement(c.env.DB, "UPDATE space_guest_passkeys SET counter = ? WHERE credential_id = ?", verification.authenticationInfo.newCounter, passkey.credential_id),
  ]);
  const maxAge = Math.floor(GUEST_LIFETIME_MS / 1000);
  c.header("Set-Cookie", `${GUEST_COOKIE}=${guestToken}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`);
  return c.json({ ok: true });
}

export const guestWebRoutes = new Hono<GuestWebEnv>();
guestWebRoutes.post("/_midas/files", handleGuestFileUpload);
guestWebRoutes.post("/_midas/files/uploads", handleGuestUploadStart);
guestWebRoutes.get("/_midas/files/uploads/:uploadId", handleGuestUploadStatus);
guestWebRoutes.put("/_midas/files/uploads/:uploadId/parts/:partNumber", handleGuestUploadPart);
guestWebRoutes.post("/_midas/files/uploads/:uploadId/complete", handleGuestUploadComplete);
guestWebRoutes.get("/_midas/files/:id", handleGuestFileDownload);
guestWebRoutes.get("/g/manifest.webmanifest", handleManifest);
guestWebRoutes.post("/g/passkey/status", handlePasskeyStatus);
guestWebRoutes.post("/g/passkey/register/options", handleRegisterOptions);
guestWebRoutes.post("/g/passkey/register/verify", handleRegisterVerify);
guestWebRoutes.post("/g/passkey/login/options", handleLoginOptions);
guestWebRoutes.post("/g/passkey/login/verify", handleLoginVerify);
