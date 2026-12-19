import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import app from "../src/index";
import { validateManifest } from "../scripts/bundle-tools.mjs";
import { makeMigratedD1 } from "../test/helpers/migrated-d1";

// Tile symbol colour (lead, 2026-12-19; docs/DESIGN.md 2.3: ink symbol on light tiles such as Sage).
// A manifest's icon.mark is "ink" or "white"; GET /sidekicks carries a valid one to the phone and
// leaves out anything else; deploy refuses a wrong one.

const JOURNAL_ICON = { symbol: "book.closed", background: "#9CAF88", backgroundDark: "#6D7A5F", mark: "ink" };

function manifestWith(icon: Record<string, unknown>, id: string) {
  return { id, name: id, icon, reads: [] };
}

function makeBucket(objectsByKey: Record<string, string>) {
  async function getObject(key: string) {
    if (!(key in objectsByKey)) {
      return null;
    }
    const objectText = objectsByKey[key];
    return { body: new Response(objectText).body, json: async () => JSON.parse(objectText) };
  }
  async function listObjects() {
    return { objects: [] };
  }
  return { get: getObject, list: listObjects };
}

function deployed(id: string, icon: Record<string, unknown>): Record<string, string> {
  return {
    [`sidekicks/${id}/current.json`]: JSON.stringify({ version: "v1", scriptHashes: [] }),
    [`sidekicks/${id}/v1/index.html`]: "<p></p>",
    [`sidekicks/${id}/v1/manifest.json`]: JSON.stringify(manifestWith(icon, id)),
  };
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

type ListedIcon = { symbol: string; background: string; backgroundDark?: string; mark?: string };

async function listedIcons(): Promise<Record<string, ListedIcon>> {
  const bucket = makeBucket({
    ...deployed("journal", JOURNAL_ICON),
    ...deployed("plain", { symbol: "leaf", background: "#2E2E2E" }),
    ...deployed("whitemark", { symbol: "star", background: "#C41E3A", mark: "white" }),
    ...deployed("oddmark", { symbol: "bolt", background: "#FFBF00", mark: "purple" }),
  });
  const db = makeMigratedD1();
  const token = "token-u1";
  db.execute("INSERT INTO users (id, name, created_at) VALUES ('u1', 'Priya', 'now')");
  db.execute("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, 'u1', 'now', ?)", sha256Hex(token), Date.now() + 3_600_000);
  for (const id of ["journal", "plain", "whitemark", "oddmark"]) {
    db.execute("INSERT INTO assignments (user_id, sidekick_id, assigned_at) VALUES ('u1', ?, 'now')", id);
  }
  const response = await app.request("/sidekicks", { headers: { Authorization: `Bearer ${token}` } }, { DB: db, BUNDLES: bucket });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { sidekicks: Array<{ id: string; icon: ListedIcon }> };
  const icons: Record<string, ListedIcon> = {};
  for (const listing of body.sidekicks) {
    icons[listing.id] = listing.icon;
  }
  return icons;
}

describe("icon.mark: the tile symbol's colour", () => {
  it("GET /sidekicks carries ink and white, and leaves out a mark that is neither", async () => {
    const icons = await listedIcons();
    expect(icons.journal).toEqual(JOURNAL_ICON);
    expect(icons.whitemark.mark).toBe("white");
    expect(icons.plain).toEqual({ symbol: "leaf", background: "#2E2E2E" });
    expect(icons.oddmark).toEqual({ symbol: "bolt", background: "#FFBF00" });
  });

  it("deploy accepts ink, white or no mark, and refuses anything else", () => {
    const markProblem = "icon.mark must be \"ink\" or \"white\"";
    expect(validateManifest(manifestWith(JOURNAL_ICON, "journal"), "journal")).not.toContain(markProblem);
    expect(validateManifest(manifestWith({ symbol: "star", background: "#C41E3A", mark: "white" }, "s"), "s")).not.toContain(markProblem);
    expect(validateManifest(manifestWith({ symbol: "star", background: "#C41E3A" }, "s"), "s")).not.toContain(markProblem);
    expect(validateManifest(manifestWith({ symbol: "star", background: "#C41E3A", mark: "black" }, "s"), "s")).toContain(markProblem);
  });
});
