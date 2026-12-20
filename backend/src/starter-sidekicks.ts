// The web Sidekicks every account gets besides jess and Make (founder, 2026-11-01: "every account
// gets a to do, reminders, hydration"). New accounts get them at sign-up (auth.ts); existing ones
// from scripts/assign-starter-sidekicks-to-everyone.mjs, which keeps its own copy of this list
// (a test checks the two match).
//
// Assigned whether or not a page is deployed yet: the catalog and jess leave out an assigned
// Sidekick with no base version, and its bundle answers 404, so an account simply sees it the
// moment its base is deployed. Sign-up never reads R2.
//
// Home order after jess and Make is this list's order: Reminders, Water, To-Do (docs/PRODUCT.md
// "New accounts", 2026-11-01). The catalog sorts by assigned_at, so each starter is assigned one
// millisecond after the one before it (starterAssignedAt).
export const STARTER_SIDEKICK_IDS: readonly string[] = ["reminders", "hydration", "todo"];

// The assigned_at for the starter at listIndex: the sign-up time plus listIndex milliseconds.
export function starterAssignedAt(signUpIso: string, listIndex: number): string {
  const signUpMs = Date.parse(signUpIso);
  const staggered = new Date(signUpMs + listIndex);
  return staggered.toISOString();
}

// Staging only (founder, 2026-11-29, "Every Sidekick moves to the new repair line, staging first",
// answer 4): a new full account on staging also gets every other Sidekick, after the starters. Given
// at passkey sign-up and when a guest saves its passkey, never to a guest (guests stay as they
// are). The Worker gives them only where SERVE_TEST_APP is "true" (staging); live is unchanged.
// Existing staging accounts get them from scripts/assign-sidekicks-to-everyone.mjs.
// Founder, 2026-12-03: "when I say assign all the sidekicks, that means all the fucking sidekicks":
// every built Sidekick is here (the four classic ones and the Daily Planner too), not only some.
export const STAGING_EXTRA_SIDEKICK_IDS: readonly string[] = [
  "reminder-test",
  "soundboard",
  "money",
  "care-reminders",
  "alarm",
  "voice-notes",
  "split-bills",
  "recipes",
  "grocery",
  "timer",
  "progress",
  "planner",
  "grounding",
  "journal",
  "photo-reel",
  "habits",
];

// Whether this Worker is the staging one (it serves the Midas Test app)
export function givesStagingExtras(environment: { SERVE_TEST_APP?: string } | undefined): boolean {
  return environment?.SERVE_TEST_APP === "true";
}

// The assigned_at for the staging extra at listIndex: after every starter, one millisecond apart
export function stagingExtraAssignedAt(signUpIso: string, listIndex: number): string {
  return starterAssignedAt(signUpIso, STARTER_SIDEKICK_IDS.length + listIndex);
}
