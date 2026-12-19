import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import app from "../src/index";
import type { DeletionBindings } from "../src/account-deletion";
import {
  GUEST_SIGNUP_WINDOW_MS,
  GUEST_SIGNUPS_PER_IP,
  hashClientIp,
  removeStaleGuests,
} from "../src/guest-accounts";
import { GUEST_IP_HASH_LINE, PRIVACY_PAGE, escapeHtml } from "../src/public-pages";
import { REMINDER_QUEUE_CRON } from "../src/reminder-queue";
import { makeFakeR2 } from "./helpers/fake-r2";
import { makeMigratedD1 } from "./helpers/migrated-d1";

// Privacy page IP-hash line (founder, 2026-11-30, docs/PRODUCT.md section 6 "Open, 2026-11-30"):
// guest sign-ups keep a hash of the client IP for the guest rate limit. The privacy page says what
// is kept (a SHA-256 hash of the IP), why (at most 10 new accounts per IP in 24 hours) and for how
// long (erased within 48 hours: the window is 24 hours and the daily cron clears older hashes).
// Each check below ties one of those words to the code, so changing the code breaks the test.

const HOUR_MS = 60 * 60 * 1000;
const WRANGLER_CONFIG = readFileSync(join(__dirname, "..", "wrangler.jsonc"), "utf8");

function makeEnv() {
  return { DB: makeMigratedD1(), BUNDLES: makeFakeR2() };
}

function sectionWithHeading(heading: string) {
  const matching = PRIVACY_PAGE.sections.filter(function hasHeading(section) {
    return section.heading === heading;
  });
  return matching[0];
}

const DAILY_CRON = /^\d+ \d+ \* \* \*$/;

// The crons of each "crons" list in wrangler.jsonc (top level and per environment), one array per list.
function cronLists(): string[][] {
  const cronPattern = /"crons"\s*:\s*\[([^\]]*)\]/g;
  const lists: string[][] = [];
  for (const match of WRANGLER_CONFIG.matchAll(cronPattern)) {
    const quoted = match[1].match(/"[^"]+"/g) ?? [];
    const expressions: string[] = [];
    for (const item of quoted) {
      expressions.push(item.slice(1, -1));
    }
    lists.push(expressions);
  }
  return lists;
}

function isDailyCron(cron: string) {
  return DAILY_CRON.test(cron);
}

const NO_OP_CONTEXT = {
  waitUntil() {},
  passThroughOnException() {},
};

async function runCron(cron: string, env: unknown) {
  const controller = { cron, scheduledTime: Date.now(), noRetry() {} };
  await app.scheduled(controller as unknown as ScheduledController, env as never, NO_OP_CONTEXT as unknown as ExecutionContext);
}

function signupHashes(database: ReturnType<typeof makeMigratedD1>) {
  const rows = database.query("SELECT ip_hash FROM guest_signups ORDER BY created_at");
  return rows.map(function hashOf(row) {
    return row.ip_hash;
  });
}

describe("privacy page: guest sign-up IP hash", () => {
  it("is served on /privacy under 'What Midas keeps'", async () => {
    const response = await app.request("/privacy", {}, makeEnv());
    const html = await response.text();
    // The page sets the "New accounts:" label in semibold; the words are unchanged.
    const labelEnd = GUEST_IP_HASH_LINE.indexOf(":") + 1;
    const label = GUEST_IP_HASH_LINE.slice(0, labelEnd);
    const rest = GUEST_IP_HASH_LINE.slice(labelEnd);
    expect(html).toContain(`<li><b>${escapeHtml(label)}</b>${escapeHtml(rest)}</li>`);
    const keeps = sectionWithHeading("What Midas keeps");
    expect(keeps.bullets).toContain(GUEST_IP_HASH_LINE);
  });

  it("says SHA-256 of the IP address, and the code stores exactly that (no raw IP)", async () => {
    expect(GUEST_IP_HASH_LINE).toContain("SHA-256 hash of your IP address");
    const clientIp = "203.0.113.7";
    const expected = createHash("sha256").update(`guest-signup:${clientIp}`).digest("hex");
    const stored = await hashClientIp(clientIp);
    expect(stored).toBe(expected);
    expect(stored).not.toContain(clientIp);
  });

  it("states the limit the code enforces: 10 new accounts per IP in 24 hours", () => {
    expect(GUEST_SIGNUPS_PER_IP).toBe(10);
    expect(GUEST_SIGNUP_WINDOW_MS).toBe(24 * HOUR_MS);
    expect(GUEST_IP_HASH_LINE).toContain(`at most ${GUEST_SIGNUPS_PER_IP} new accounts from one IP address in 24 hours`);
  });

  it("'erased within 48 hours' holds: the cron runs daily and clears hashes older than 24 hours", async () => {
    expect(GUEST_IP_HASH_LINE).toContain("erased within 48 hours");
    // Every crons list (top level and each environment) has a daily cron: minute and hour fixed, every
    // day ("M H * * *"), so a run is at most 24 hours away. The only other cron allowed is the reminder
    // queue's minute cron (founder, 2026-12-19, docs/PRODUCT.md "Plan additions, 2026-12-18/19").
    const lists = cronLists();
    expect(lists.length).toBeGreaterThan(0);
    const dailyCrons: string[] = [];
    for (const crons of lists) {
      const daily = crons.filter(isDailyCron);
      expect(daily.length).toBeGreaterThan(0);
      dailyCrons.push(...daily);
      for (const cron of crons) {
        if (!isDailyCron(cron)) {
          expect(cron).toBe(REMINDER_QUEUE_CRON);
        }
      }
    }

    // The daily cron from wrangler.jsonc runs the guest cleanup; the minute cron does not (routing, not
    // "any run erases it"). Seeded 30 hours ago because the scheduled handler uses the clock.
    for (const dailyCron of dailyCrons) {
      const scheduledDb = makeEnv().DB;
      const scheduledEnv = { DB: scheduledDb, BUNDLES: makeFakeR2() };
      const staleHash = await hashClientIp("192.0.2.9");
      const staleAtIso = new Date(Date.now() - 30 * HOUR_MS).toISOString();
      scheduledDb.execute("INSERT INTO guest_signups (id, ip_hash, created_at) VALUES (?, ?, ?)", "signup-stale", staleHash, staleAtIso);
      await runCron(REMINDER_QUEUE_CRON, scheduledEnv);
      expect(signupHashes(scheduledDb)).toEqual([staleHash]);
      await runCron(dailyCron, scheduledEnv);
      expect(signupHashes(scheduledDb)).toEqual([null]);
    }

    const database = makeEnv().DB;
    const env = { DB: database, BUNDLES: makeFakeR2() } as unknown as DeletionBindings;
    const signedUpMs = Date.parse("2026-11-30T15:30:00.000Z");
    const ipHash = await hashClientIp("198.51.100.4");
    database.execute("INSERT INTO guest_signups (id, ip_hash, created_at) VALUES (?, ?, ?)", "signup-1", ipHash, new Date(signedUpMs).toISOString());

    // A run inside the window keeps the hash (the rate limit still needs it).
    await removeStaleGuests(env, signedUpMs + 23 * HOUR_MS);
    expect(signupHashes(database)).toEqual([ipHash]);

    // The next daily run after the window (here 47.5 hours later, the latest it can be) erases it.
    await removeStaleGuests(env, signedUpMs + 47.5 * HOUR_MS);
    expect(signupHashes(database)).toEqual([null]);
  });
});
