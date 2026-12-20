# platform-shell (staging round, 2026-12-19)

Brief: `docs/briefs/staging-round-2026-12-19.md` sections 1, 3, 4. Branch `agent/platform-shell`,
dev port 8840 (unused: shell only). Build bumped 48 -> 49.

## Built

- **Offline open** (`shell/Midas/SidekickBundleCache.swift`). Every page loads through
  `OfflineFirstSidekickBundleLoader` (`ShellServices.bundleLoader`): server first; a good answer
  is saved per Sidekick in `Application Support/midas-bundles-<host>/<id>.json` (html, CSP hashes,
  version, scope, the list's version). With a saved page: no network, timeout or 5xx opens the
  saved one; a server slower than 4 s opens the saved one and the late answer is still saved
  (the background refresh). 404 forgets the saved page and opens nothing; 401 opens nothing.
  After each list refresh on app open, `SidekickBundlePrefetcher` saves the page of every Sidekick
  on the list whose saved copy is missing or older than the list's version (one at a time; stops at
  the first network failure). The folder is in `SidekickDirectory.allCacheFileURLs`, so sign out,
  another account and a fresh install remove it with the list.
- **Face ID lock** (`shell/Midas/SidekickLock.swift`). `SidekickLockCenter` keeps the locked ids
  on the phone (`midas-sidekick-locks.json`, complete file protection). Lock: Settings row lock
  icon (Sidekicks with a page only), or `request:<id> { kind: "sidekick.lock", locked: true|false }`
  from the Sidekick's own "?" menu; `{ op: "shell" }` answers `locked`. Locking asks nothing;
  removing a lock always asks Face ID (passcode fallback, `.deviceOwnerAuthentication`). A locked
  Sidekick is closed on open and after Midas goes to the background: `SidekickScreen` shows the
  locked face (icon + lock, name, Unlock) and asks Face ID; the page is not made until it passes.
  While Midas is inactive (app switcher) a locked page is covered. Widget: locked face, no records
  in the App Group. Notifications: notes emptied before planning (title, Sidekick name, time stay).
  jess: a closed Sidekick is left out of the list sent to the server, its records read as empty,
  writes refused (`sidekick is locked`).
- **Haptics** (`shell/Midas/HapticsRequests.swift`). `haptics.play` / `haptics.stop` as the
  contract; Core Haptics; only the page in front; stops when the page leaves, on `.inactive` and
  `.background`. Docs: `docs/NOTIFICATIONS.md` section 5.
- **Lock set to the server** (`shell/Midas/SidekickLockSync.swift`, lead 2026-12-19, shape agreed
  with reminder-queue): `PUT /me/sidekick-locks { locked: [ids] }`, the full set, on every lock
  added or removed and on every app open (a failed send is made good next open). The server
  (reminder-queue, migration 0027) drops push body text for a locked Sidekick and refuses connector
  calls with "sidekick is locked". `GET` is not used by the shell (locks live on the phone).
- **Files with no size cap** (lead 2026-12-19; founder 2026-12-18 "Let's not cap the video size";
  PRODUCT.md 2026-12-18/19). `store.putFile(blob)` keeps its API. A blob over 8 MB goes in parts:
  `{ op: "file-start", contentType, size }` -> `POST /_midas/files/parts/<uploadId>?offset=<n>` per
  8 MB slice -> `{ op: "file-finish", uploadId }` -> `file:<id>`. `FilePartsReceiver`
  (`shell/Midas/FileParts.swift`) appends each part to a file on disk, in order (a repeated part is
  taken once, a gap is refused, another Sidekick cannot touch the upload), and `FileStore.adoptFile`
  moves it in and queues it; `FileStore.data(for:)` reads mapped, so `RemoteFileTransfer`
  (media-guests) sends it in parts from disk. A single put no longer has a cap; a streamed body is
  copied to disk in 1 MB pieces. An older shell answers "unknown op file-start" and the helper falls
  back to one put. `FileStore.maxFileBytes` stays as the per-request size to the server.
- **Helper re-pasted** into the 15 `sidekicks/*/index.html` and `copies/reminders/boomi` (mechanical,
  `backend/scripts/store-helper.mjs` `refreshStoreHelper`; lead 2026-12-19). **Every Sidekick page
  needs a redeploy with this helper** before its pages send large files in parts; until then the
  old helper's single put still works on the new shell (no cap).
- Listed kinds: `supportedKinds` + `haptics.play`, `haptics.stop`, `sidekick.lock` (two existing
  tests pin the list; changed through test-guardian).
- `NSFaceIDUsageDescription` added (`project.yml`, regenerated `Info.plist`).
- Tests: `shell/MidasTests/StagingRoundPlatformTests.swift`.

## Defaults picked (brief silent)

1. Offline wait: 4 s before a saved page opens when the server has not answered.
2. Haptics `status: "done"` means "playing" (set at start), not "finished". A new play replaces
   the one playing. Style feel: soft sharpness 0.1 ... rigid 1.0; default intensities light 0.45,
   medium 0.7, heavy 1.0, soft 0.55, rigid 0.85. Limits: 2 000 events, `at` up to 1 h,
   continuous buzz cut to 30 s (Core Haptics' limit). Simulator: `no haptics on this phone`.
3. Lock toggle in a Sidekick's "?" menu needs a page change; the brief says "no page change" for the
   lock itself, so the shell offers `sidekick.lock` + `locked` in `{ op: "shell" }` and the
   Sidekick agents may add the row (journal first). Without it, Settings has the switch.
4. Lock survives sign out and another account (it is about this phone). Unlocked state ends at
   `.background` (not `.inactive`, so Face ID's own sheet and Control Center do not relock).
5. Widget and notifications follow "locked", not "closed": both are seen away from Midas, where a
   locked Sidekick is always closed; this keeps them from redrawing on every unlock.
6. Notifications of a locked Sidekick keep the title and hide only the notes (brief: "hide body
   text"). Saying "Locked" in place of the notes was not added (WRITING.md: say nothing extra).
7. Settings control: a lock icon button at the end of each Sidekick row (no switch per row);
   tapping a closed lock asks Face ID.

## Left / for the lead

- Video read back: `store.fileUrl` of a large video still hands the page the whole file as one
  blob (scheme handler response). Playing long videos would want a range-request path; not built.
- The 4 new Sidekick pages (other branches) need `refreshStoreHelper` after merge (lead does it).
- Backend suite on this branch after merging agent/staging-round: `privacy-guest-ip-hash-2026-11-30`
  fails ("the cron runs daily": wrangler now has the every-minute reminder-queue cron, 62d084a), not
  from this branch's code. Runner and WebKit suites time out under machine load (several agents
  running suites); they pass when run alone.

- Connector refusal and push text for locked Sidekicks: built on agent/reminder-queue (04fb92e);
  the shell sends the set (above). Works once both branches are merged and migration 0027 is on.
- Cross-Sidekick reads (`CrossSidekickAccess`) of a locked Sidekick are not refused (not in the
  brief's list).
- Widget route "open straight into the last exercise" (Grounding): the widget's tap already opens
  the Sidekick; no deep route added.
- Not tried on a phone: Face ID prompt, haptics feel, offline open in Airplane Mode. Unit tests and
  a simulator build only.

## Jess mark check off screen in full runs (lead, 2026-12-19)

- Seen on merge/staging-round: `JessWorklogLinkTests` mark check read `onScreen:false` in full runs,
  passed alone. Not state left by another class: classes 1-99 then Jess passed, a fresh simulator
  passed, CPU load did not trigger it. It shows up depending on timing.
- Cause, measured with the helper's centring instrumented (40 opens in a row): `centre()` scrolls the
  page to the row (scrollY 1952), then right after a fresh load WebKit reports the page back at the
  top (scrollY 0) for under 50 ms before its own scroll catches up. 14 of 20 opens read 0 at the
  moment the mark starts; the check reads exactly then.
- Fix in `shell/sdk/midas-store.js`: `keepCentred` polls every 16 ms for 1.5 s after a mark and centres
  again only when the container is back at its old position (any other position is the person's own
  scroll). New check `MarkStaysCentredTests` (20 fresh opens, read at the mark): 20 of 20 on screen
  with the fix in 3 runs; fails on the previous helper. Helper re-pasted into the 15 pages and the
  boomi user copy again; the lead re-runs `refreshStoreHelper` for the new pages after merge.
