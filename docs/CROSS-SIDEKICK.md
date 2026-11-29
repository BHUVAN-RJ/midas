# One Sidekick using another's records (founder, 2026-11-28)

"Let us build so that other agents can also access and turn around data only when a human input is
involved. As in, I click the study timer, and it checks the task in to-do as well." A Sidekick may
**read** another Sidekick's records with the person's consent, and **change** one only as the direct
result of a finger tap on its page. Never in the background, never from jess, voice, a widget or a
notification. `docs/PRODUCT.md`, "Plan additions, 2026-11-28: classic Sidekicks round" and section 3.

Mockup: `docs/mockups/cross-sidekick-consent-2026-11-28.html` (round 2, founder picks via the lead).

## For whoever builds a Sidekick (repair, generator, hand-written)

1. **Manifest.** List the record `$type`s you need in `reads`: `"reads": ["todo.item"]`. The deploy
   gate accepts `<sidekick>.<name>` (`backend/scripts/bundle-tools.mjs`, `isRecordType`).
2. **Read.** POST to `location.origin + '/_midas/store'` (the SDK helper has no wrapper: changing
   `shell/sdk/midas-store.js` would mean re-pasting it into every page):

   ```js
   { op: 'read', type: 'todo.item' }
   // -> { ok: true, records: [{ key, value, sidekick }] }   every installed Sidekick's records of that $type
   // -> { ok: false, error: 'not granted' | 'not in reads' | 'missing type' | 'unknown op read' }
   ```

   Treat every `ok:false` as "nothing" and hide that part of the page. An old app answers
   `unknown op read`. No Sidekick holding the type: `records: []`, no sheet.
3. **Change, on a tap only.** From the tap's click handler, as its first `await`:

   ```js
   { op: 'update-shared', sidekick: 'todo', key: 'reminder:abc', patch: { done: true, completedAt } }
   // -> { ok: true, value }       the record as stored, merged like store.update (RFC 7396)
   // -> { ok: false, error: 'not a tap' | 'not granted' | 'not found' | 'not in reads'
   //                        | "patch can't change $type" | <the owner's schema refusal> }
   ```

   The `sidekick` and `key` come from a `read` record. The record must exist (no create, no
   delete), its `$type` must be in your `reads`, and a finger tap on your page must have ended at
   most 1.5 s before. **One tap allows one change.**
4. **Consent.** The first read or change for a (reader, source) pair shows the shell's sheet
   "Connect Timer to To-Do" / Allow / Not Now; the request waits for the answer. Allow covers
   reading and changing. After Not Now the sheet comes back only when the call follows a tap
   (a page that reads on open never shows it again by itself). Settings, "Connected": a switch
   per pair.
5. **Agent tools.** `tools.js` cannot reach another Sidekick (it runs without a store), so no
   tool may promise to: a cross-Sidekick change stays a page button.

## How the shell does it

| Piece | File |
|---|---|
| Rules: read, update-shared, grants (local JSON per server, never synced), tap clock | `shell/Midas/CrossSidekickAccess.swift` |
| Sheet, Settings rows, wiring to the store channel | `shell/Midas/CrossSidekickConsent.swift` |
| Passive tap recognizer on every Sidekick web view | `shell/Midas/SidekickTapRecorder.swift`, `MidasApp.swift` |
| The two ops (async, may wait on the sheet) | `shell/Midas/SidekickStoreChannel.swift`, "Cross-Sidekick" block |
| Manifest `reads` from `GET /sidekicks` (cached `...-reads.json`) | `shell/Midas/SidekickDirectory.swift` |
| Tests | `shell/MidasTests/CrossSidekickAccessTests.swift`, `backend/test/cross-sidekick-reads-gate.test.ts` |

A change is written as the owning Sidekick: its schema, the channel's reserved-prefix checks
(`reminder:`), the size limit, the outbox and the notification engine all apply as if the owner
wrote it. No backend change: the phone already holds every record of the account.
