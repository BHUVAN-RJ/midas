import { describe, expect, it } from "vitest";
import app from "../src/index";
import { RELYING_PARTY_ID } from "../src/auth";
import { withGuestWebBits } from "../src/guest-web-pages";
import { makeSoftAuthenticator } from "./helpers/soft-authenticator";
import { GUEST_PAGE_HTML, SPACE, addUser, guestStore, invite, makeEnv, makeSpace, openAsGuest, postJson } from "./helpers/media-guests-world";

// Guests on the web (founder, 2026-12-19; docs/briefs/staging-round-2026-12-19.md section 3 "Guests
// on the web", media-guests (c)): the invite link opens the Sidekick on the Midas website; the first
// visit offers to save a passkey there, so the person stays signed in on later visits and in the
// Home Screen web app (manifest). A passkey belongs to one person in one space; a removed person
// cannot sign in with it, and guest and app sign-in challenges never cross.

const OWNER = "u-bhuvan";
const ORIGIN = `https://${RELYING_PARTY_ID}`;

type Options = { challengeId: string; options: { challenge: string; user: { id: string; name: string }; rpId?: string } };

async function guestWithSpace() {
  const env = makeEnv();
  const ownerToken = addUser(env, OWNER);
  await makeSpace(env, ownerToken, SPACE, "dev");
  const cookie = await openAsGuest(env, await invite(env, ownerToken, SPACE, "dev"));
  return { env, ownerToken, cookie };
}

async function savePasskey(env: ReturnType<typeof makeEnv>, cookie: string) {
  const authenticator = await makeSoftAuthenticator({ rpId: RELYING_PARTY_ID, origin: ORIGIN });
  const start = await postJson(env, "/g/passkey/register/options", null, {}, { Cookie: cookie });
  expect(start.status).toBe(200);
  const startBody = (await start.json()) as Options;
  const credential = await authenticator.register(startBody.options);
  const verify = await postJson(env, "/g/passkey/register/verify", null, { challengeId: startBody.challengeId, credential }, { Cookie: cookie });
  return { authenticator, verify, startBody };
}

async function signIn(env: ReturnType<typeof makeEnv>, authenticator: Awaited<ReturnType<typeof makeSoftAuthenticator>>) {
  const start = await postJson(env, "/g/passkey/login/options", null, {});
  expect(start.status).toBe(200);
  const startBody = (await start.json()) as Options;
  const credential = await authenticator.assert(startBody.options);
  return postJson(env, "/g/passkey/login/verify", null, { challengeId: startBody.challengeId, credential });
}

async function hasPasskey(env: ReturnType<typeof makeEnv>, cookie: string): Promise<boolean> {
  const response = await postJson(env, "/g/passkey/status", null, {}, { Cookie: cookie });
  return ((await response.json()) as { hasPasskey: boolean }).hasPasskey;
}

describe("the guest's page on the web", () => {
  it("is the Sidekick's own page with the manifest, the Apple web app tag and the passkey sheet in its head", async () => {
    const { env, cookie } = await guestWithSpace();
    const page = await app.request("/g", { headers: { Cookie: cookie } }, env);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("<p>reel page</p>");
    const headEnd = html.indexOf("</head>");
    expect(html.indexOf('<link rel="manifest" href="/g/manifest.webmanifest">')).toBeGreaterThan(0);
    expect(html.indexOf('<link rel="manifest"')).toBeLessThan(headEnd);
    expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes">');
    expect(html).toContain("Stay Signed In");
    expect(html).toContain("Save Passkey");
    expect(html).toContain("Not Now");
    expect(page.headers.get("Content-Security-Policy")).toContain("connect-src 'self'");
  });

  it("adds the bits after the doctype when a page has no head", () => {
    const html = withGuestWebBits("<!doctype html><p>bare</p>");
    expect(html.startsWith("<!doctype html><link rel=\"manifest\"")).toBe(true);
    expect(html.endsWith("<p>bare</p>")).toBe(true);
    expect(withGuestWebBits(GUEST_PAGE_HTML)).toContain("<title>Photo Reel</title><link rel=\"manifest\"");
  });

  it("with no session in the browser, /g is the Sign In page", async () => {
    const { env } = await guestWithSpace();
    const page = await app.request("/g", {}, env);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("<title>Sign In</title>");
    expect(html).toContain('id="sign-in"');
    expect(html).toContain("Ask for a new invite.");
    expect(html).not.toContain("reel page");
  });

  it("the manifest opens /g full screen under the space's name", async () => {
    const { env, cookie } = await guestWithSpace();
    const response = await app.request("/g/manifest.webmanifest", { headers: { Cookie: cookie } }, env);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/manifest+json");
    expect(await response.json()).toMatchObject({ name: "Reel", start_url: "/g", display: "standalone" });
    const signedOut = await app.request("/g/manifest.webmanifest", {}, env);
    expect(((await signedOut.json()) as { name: string }).name).toBe("Midas");
  });
});

describe("guest passkeys", () => {
  it("saves a passkey on the first visit and signs in with it later in a fresh browser", async () => {
    const { env, cookie } = await guestWithSpace();
    expect(await hasPasskey(env, cookie)).toBe(false);
    const { authenticator, verify, startBody } = await savePasskey(env, cookie);
    expect(verify.status).toBe(200);
    expect(startBody.options.user.name).toBe("dev (Reel)");
    expect(await hasPasskey(env, cookie)).toBe(true);

    const signedIn = await signIn(env, authenticator);
    expect(signedIn.status).toBe(200);
    const setCookie = signedIn.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    const newCookie = setCookie.split(";")[0];
    expect(newCookie).not.toBe(cookie);
    const records = await guestStore(env, newCookie, { op: "get", key: `space:${SPACE}` });
    expect(records).toMatchObject({ ok: true, value: { me: "dev", guest: true } });
  });

  it("refuses a passkey nobody saved, and a person removed from the space", async () => {
    const { env, ownerToken, cookie } = await guestWithSpace();
    const stranger = await makeSoftAuthenticator({ rpId: RELYING_PARTY_ID, origin: ORIGIN });
    const unknown = await signIn(env, stranger);
    expect(unknown.status).toBe(401);
    expect(unknown.headers.get("Set-Cookie")).toBeNull();

    const { authenticator } = await savePasskey(env, cookie);
    const removed = await app.request(`/spaces/${SPACE}/people/dev/remove`, { method: "POST", headers: { Authorization: `Bearer ${ownerToken}` } }, env);
    expect(removed.status).toBe(200);
    const afterRemoval = await signIn(env, authenticator);
    expect(afterRemoval.status).toBe(401);
    expect(afterRemoval.headers.get("Set-Cookie")).toBeNull();
  });

  it("needs a guest session to save one, and guest and app challenges never cross", async () => {
    const { env, cookie } = await guestWithSpace();
    const noSession = await postJson(env, "/g/passkey/register/options", null, {});
    expect(noSession.status).toBe(401);

    // A guest register challenge cannot make an app account
    const authenticator = await makeSoftAuthenticator({ rpId: RELYING_PARTY_ID, origin: ORIGIN });
    const guestStart = (await (await postJson(env, "/g/passkey/register/options", null, {}, { Cookie: cookie })).json()) as Options;
    const credential = await authenticator.register(guestStart.options);
    const asApp = await postJson(env, "/auth/register/verify", null, { challengeId: guestStart.challengeId, credential });
    expect(asApp.status).toBe(400);

    // An app sign-in challenge cannot sign a guest in
    const { authenticator: saved } = await savePasskey(env, cookie);
    const appStart = (await (await postJson(env, "/auth/login/options", null, {})).json()) as Options;
    const assertion = await saved.assert(appStart.options);
    const crossed = await postJson(env, "/g/passkey/login/verify", null, { challengeId: appStart.challengeId, credential: assertion });
    expect(crossed.status).toBe(400);
  });

  it("refuses a passkey made for another site", async () => {
    const { env, cookie } = await guestWithSpace();
    const elsewhere = await makeSoftAuthenticator({ rpId: "evil.example", origin: "https://evil.example" });
    const start = (await (await postJson(env, "/g/passkey/register/options", null, {}, { Cookie: cookie })).json()) as Options;
    const credential = await elsewhere.register(start.options);
    const verify = await postJson(env, "/g/passkey/register/verify", null, { challengeId: start.challengeId, credential }, { Cookie: cookie });
    expect(verify.status).toBe(400);
    expect(await hasPasskey(env, cookie)).toBe(false);
  });
});
