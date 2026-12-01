# Build 47 + classic Sidekicks native pieces (founder, 2026-11-28)

Lead: session `midas-5d` (classic Sidekicks round, `docs/briefs/classic-sidekicks-2026-11-28.md`
in the lead's main checkout). Report to the lead with SendMessage; the founder may chat with you in
your Herdr tab directly.

## Goal

One iPhone app build ("build 47") that has everything already in build 47 plus the iPhone-app
parts of four finished branches, so the founder can try Alarm, Voice Notes, sharing and the
cross-Sidekick piece on his phone. All tests stay intact.

## Where

- Your worktree: `~/Desktop/Midas/midas-worktrees/test-build-47-classic`, branch
  `agent/test-build-47-classic`, started from `origin/agent/test-build-47` (2b5b3c9).
- Do NOT touch `~/Desktop/Midas/midas-worktrees/test-build-47`: another session is mid-merge there
  (first run, 178ba42). When `origin/agent/test-build-47` moves past 2b5b3c9, merge it into your
  branch too and re-run everything.
- Never touch `~/Desktop/Midas/midas` (main checkout, dirty with other sessions' work). Never merge
  or push to `main`. Push only your own branch.

## Merge, in this order (local branches; each is origin/main + its work)

1. `agent/cross-sidekick` 0d0210c: shell `store.read` / `update-shared`, write on a real tap,
   per-pair grant, Settings "Connected" rows. Owner of `SidekickStoreChannel` placement.
2. `agent/alarm` 54b471a: AlarmKit gaps 1-2, Sidekick alarm.
3. `agent/sharing` 83a58d9: people protocol (`~sp_<id>/` keys, space ops, /spaces, /invites,
   /i/:token). **Entitlements:** it adds two `applinks:` lines to `shell/Midas/Midas.entitlements`
   and `shell/Midas/Midas-Test.entitlements` (inside the existing Associated Domains array). Keep
   those two lines OUT until the lead relays the founder's OK; everything else merges.
4. `agent/voice-notes` 6d675e4: native recorder, page audio, transcribe, widget gaps,
   `audio.record` kind.

Conflicts: the branches agreed shared-file placements with each other; read each branch's
`docs/process-notes/*.md` before resolving. Expect overlap in `ShellRequests`, Settings,
`runner/lib/prompt.mjs`, `runner/lib/intel.mjs`, `TEST_CHANGES.md`. Keep both sides; never drop a
feature to make a conflict go away. If a resolution needs a product choice, ask the lead.

## Tests (the point of this task)

- After each merge: `cd backend && npx tsc --noEmit -p . ; npm test`, then the iPhone app suite on
  a leased simulator (the script is a zsh script, untracked on main, so use the main checkout's
  copy):
  `zsh ~/Desktop/Midas/midas/scripts/sim.sh run zsh -c 'cd ~/Desktop/Midas/midas-worktrees/test-build-47-classic/shell && xcodegen generate --quiet && xcodebuild test -project Midas.xcodeproj -scheme Midas -destination "platform=iOS Simulator,name=$MIDAS_SIMULATOR" -derivedDataPath /tmp/b47c-dd 2>&1 | grep -E "Executed|TEST SUCCEEDED|TEST FAILED|error:|failed \("'`
  Then the full suite. Record the count after each step.
- Only `test-guardian` changes an existing test, with a dated founder decision in PRODUCT.md.
  Known pins that need it once everything is in: `ShellRequests.supportedKinds`
  (HomeScreenWidgetSheetTests) gains `audio.record` (already accepted on voice-notes) and
  `space.invite` / `space.leave` / `space.report` (sharing; decision: PRODUCT.md "Plan additions,
  2026-11-28" sharing section, on branch `docs/classic-round-2026-11-28`). Cherry-pick or merge
  that docs branch's PRODUCT.md section if the guardian needs it in your tree.
- A failure under simulator load: rerun once before calling it real; report both runs.

## Build

- `CURRENT_PROJECT_VERSION` stays 47 unless the lead says otherwise.
- Scheme **Midas Test** for any try-out build. Signing from this session fails
  (`errSecInternalComponent`, no keychain): do not change signing, bundle id or entitlements to get
  around it. Give the founder the exact `cd ... && xcodegen generate --quiet && open Midas.xcodeproj`
  line instead.
- No TestFlight upload, no deploy to staging or live, without the founder's go through the lead.
  Do list which Sidekick pages (alarm, voice-notes, sharing pieces) need a staging deploy for the
  phone try, with the exact `docs/DEPLOY.md` steps, so the lead can ask.

## Done means

Pushed `agent/test-build-47-classic`; backend, type check and iPhone suite counts; full suite
result; every test change with its TEST_CHANGES.md line; conflicts and how each was resolved; the
founder's Xcode line; the staging-deploy list. Then stop.
