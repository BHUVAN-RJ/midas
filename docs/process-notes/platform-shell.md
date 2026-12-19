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

- **Connector (Claude MCP) refusal while locked** is server side: the server has no lock state.
  Needs a backend piece (lock state synced, e.g. a per-user record, and the connector refusing).
  Not in this agent's files.
- **Server pushes** (`notify`, reminder queue) for a locked Sidekick still carry their text, same
  reason. reminder-queue / media-guests agents: worth knowing.
- Cross-Sidekick reads (`CrossSidekickAccess`) of a locked Sidekick are not refused (not in the
  brief's list).
- Widget route "open straight into the last exercise" (Grounding): the widget's tap already opens
  the Sidekick; no deep route added.
- Not tried on a phone: Face ID prompt, haptics feel, offline open in Airplane Mode. Unit tests and
  a simulator build only.
