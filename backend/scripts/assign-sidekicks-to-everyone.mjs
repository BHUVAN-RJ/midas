// Usage, from backend/: node scripts/assign-sidekicks-to-everyone.mjs --env staging <sidekickId> [...]
// Staging only (founder, 2026-11-29, "Every Sidekick moves to the new repair line, staging first",
// answer 4): every account but guests gets each named Sidekick; one a person deleted comes back.
// Guests ("~guest-" names) are left as they are. Refuses live. New staging accounts get the same
// Sidekicks at sign-up (src/starter-sidekicks.ts, STAGING_EXTRA_SIDEKICK_IDS).
// Running it twice changes nothing the second time.
import { assignToEveryoneButGuestsSql, assignmentCountsButGuestsSql } from "./db-tools.mjs";
import { environmentFromArgs, positionalArgs } from "./environments.mjs";
import { queryRemoteDatabase } from "./wrangler.mjs";

const SIDEKICK_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const USAGE = "usage: node scripts/assign-sidekicks-to-everyone.mjs --env staging <sidekickId> [...]";

const commandArgs = process.argv.slice(2);
const environment = environmentFromArgs(commandArgs);
if (environment === null) {
  console.error(USAGE);
  process.exit(1);
}
if (environment.name !== "staging") {
  console.error(`Refused: this script runs on staging only, not ${environment.name}.`);
  process.exit(1);
}
const sidekickIds = positionalArgs(commandArgs);
const badIds = sidekickIds.filter(function isBadId(sidekickId) {
  return !SIDEKICK_ID_PATTERN.test(sidekickId);
});
if (sidekickIds.length === 0 || badIds.length > 0) {
  console.error(USAGE);
  process.exit(1);
}

// One millisecond apart in the order given, so a Sidekick that comes back lands in that order
const runStartMs = Date.now();
for (const [listIndex, sidekickId] of sidekickIds.entries()) {
  const assignedAt = new Date(runStartMs + listIndex);
  queryRemoteDatabase(environment, assignToEveryoneButGuestsSql(sidekickId, assignedAt));
  const countRows = queryRemoteDatabase(environment, assignmentCountsButGuestsSql(sidekickId));
  const counts = countRows[0] ?? {};
  console.log(`${sidekickId}: ${counts.active} of ${counts.accounts} accounts have it; ${counts.guests} guests have it, on ${environment.name}`);
}
