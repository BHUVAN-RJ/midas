import { describe, expect, it } from "vitest";
import app from "../src/index";
import { APPLE_APP_ID, TEST_APPLE_APP_ID } from "../src/auth";
import { makeSqliteD1 } from "./helpers/sqlite-d1";

// Sharing (founder, 2026-11-28; docs/SHARING.md): an invite link /i/<token> opens Midas when it is
// installed (universal link) and the web page otherwise. Only /i/ paths open the app; /g and
// everything else stay in the browser.

type AssociationReply = {
  webcredentials: { apps: string[] };
  applinks: { details: Array<{ appIDs: string[]; components: Array<Record<string, string>> }> };
};

async function association(vars: Record<string, string>): Promise<AssociationReply> {
  const env = { DB: makeSqliteD1(), BUNDLES: {}, ...vars };
  const response = await app.request("/.well-known/apple-app-site-association", {}, env);
  expect(response.status).toBe(200);
  return (await response.json()) as AssociationReply;
}

describe("invite links open the app", () => {
  it("claims /i/* for Midas on live, and for Midas Test too on staging", async () => {
    const live = await association({});
    expect(live.applinks.details).toEqual([{ appIDs: [APPLE_APP_ID], components: [{ "/": "/i/*" }] }]);
    const staging = await association({ SERVE_TEST_APP: "true" });
    expect(staging.applinks.details[0].appIDs).toEqual([APPLE_APP_ID, TEST_APPLE_APP_ID]);
  });

  it("keeps the passkey domains as they were", async () => {
    const live = await association({});
    expect(live.webcredentials.apps).toEqual([APPLE_APP_ID]);
  });
});
