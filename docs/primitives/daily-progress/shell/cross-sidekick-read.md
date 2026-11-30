# Brief: one Sidekick reads another Sidekick's records (`reads` + consent), 2026-11-28

**Status:** Draft, not approved to build. The founder decides whether and when.
Shared by the classic Sidekicks round (`docs/briefs/classic-sidekicks-2026-11-28.md`): first users
are daily-progress (reads the study timer) and recipes → grocery (hand-off). Not specific to either.

Labels: [C] read in this repo's code or docs; [U] proposal, not verified or decided.

## How you work

Discuss, the founder approves, then build (`CLAUDE.md`). Go through this brief, say it back, ask
the open questions in one list, propose a plan, wait for "approved", then build with tests.

## What is already decided

- Cross-app **read** with consent is in scope; it is the only cross-app connectivity that is in
  (PRODUCT.md §3, 2026-10-04) [C].
- Each manifest has a `reads` list; the **shell, never the Sidekick,** shows the consent screen,
  generated from that list, the first time the access is needed; consent adds a grant; read only
  (PRODUCT.md §5 "Cross-app read", D7) [C].
- Cross-app **writes** are out: "The owning Sidekick is the only writer of its record types"
  (PRODUCT.md §3) [C].
- Consent screens: one generic line plus Allow; who/what only on /privacy (founder memory
  "No feature mapping in consent") [C]. Words: `docs/WRITING.md`.

**Founder, 2026-11-28 (daily-progress tab; recorded by the lead in PRODUCT.md §3 on
`docs/classic-round-2026-11-28`):**

- Daily Progress reads To-Do and the Timer, read only: "Daily Progress is just like a recording ...
  It is basically read-only, so it should be read-only."
- A Sidekick may change another Sidekick's record **only on a person's tap** ("shared writer"):
  ticking a to-do in the Timer ticks it in To-Do. "Let's build so that other agents can also
  access and turn around data only when a human input is involved." Timer proposes the op
  `{op:'update-shared', sidekick, key, patch}`; this brief covers the read side.
- Which agent builds the shell piece: founder's call (asked by the lead, 2026-11-28).

**Callers already built against this brief (2026-11-28):** Timer (`{op:'read', type:'todo.item'}`)
and Daily Progress (`{op:'read', type}` for `todo.item`, `timer.session`, `timer.track`). Both send
the op straight to the store channel and treat `ok:false` ("unknown op", "not granted") as no
records, so they work on today's shell. Note: `backend/scripts/bundle-tools.mjs` accepts only
`[a-z0-9-]` names in `reads`, so `"reads": ["timer.session"]` (proposal 1) is refused by the deploy
gate today; both callers keep `reads: []` until the shell piece settles the shape.

**Update 2026-11-29:** agent cross-sidekick builds it on `agent/cross-sidekick` (316951b widens the
gate to `$type` names). Agreed shape: `{op:"read", type}` → `{ok:true, records:[{key,value,sidekick}]}`,
deleted excluded, type must be in manifest `reads`; no source installed → `[]`, no sheet; first read
per source Sidekick shows the shell's Allow sheet once; "Not Now" → `{ok:false,error:"not granted"}`,
asked again only right after a tap; grants local to the phone; no where/limit in v1.

## What exists today [C]

- Every manifest has `"reads": []` (`sidekicks/*/manifest.json`); `backend/src/sidekicks.ts:47`
  types it. **Nothing reads it.** No grant, no consent screen, no query across Sidekicks.
- The page reaches its records through `sidekick://<id>/_midas/store`
  (`shell/Midas/SidekickStoreChannel.swift`). The shell takes `sidekickId` from the origin, so a
  page cannot name another Sidekick. Every op (`set/get/delete/query/update`) is scoped to it.
- The phone already holds every record of the account: `/sync/pull` returns all ops for the user
  across Sidekicks (`backend/src/sync.ts`). So a read needs **no backend change**; the gap is the
  shell's store channel and a consent screen.
- Every record carries `$type`, stamped by the shell from the writing Sidekick's manifest `types`.

## Proposal [U]

1. **`reads` lists record `$type`s, not Sidekick ids.** Example daily-progress:
   `"reads": ["timer.session", "timer.track"]`; grocery: `"reads": ["recipes.handoff"]`.
   Why types: a person's copies, renames and repairs change ids and names; `$type` is the contract
   two primitives agree on (as daily-progress and study-timer did, 2026-11-28).
2. **One new store op, read only:** `store.read(type, { where?, limit? })` →
   `[{ key, value, sidekick }]`, every record of that `$type` in the account, from any Sidekick,
   tombstones excluded. Sent as `{"op":"read","type":t}`. No write op is added.
3. **Shell check, every call:** the type is in the calling Sidekick's current manifest `reads`,
   and a grant exists for (caller, type). Otherwise the reply is `{ok:false, error:"not granted"}`
   and, the first time, the shell shows the consent sheet.
4. **Consent sheet (shell):** title "Allow <Sidekick> to Read <Other Sidekick>?" [U wording],
   buttons "Allow" / "Not Now". One sheet per source Sidekick, covering all its types the caller
   lists. Grant stored as a shell record `grant:<caller>:<type>` (`midas.grant`), so it syncs and
   survives reinstall. Revoke: shell Settings, per Sidekick. "Not Now" asks again only when the
   person uses the feature again (a page button), never on every open.
5. **No source = empty, not an error.** If no Sidekick of the account writes the type (timer not
   installed), `read` returns `[]` and **no consent sheet** shows. The reading page hides that part.
6. **Live updates:** the page re-reads on `visibilitychange` and on the existing record-change
   notice if one exists for its own store [U: check what the page gets today].
7. **Repair and generator:** a repair may add a type to `reads` (new optional capability, not a
   breaking change); the consent sheet then appears for that type on next use.
8. **Widgets:** a `widget:` source may name a granted type: `{ type: 'timer.session', ... }` [U].
   Without this, a widget can show only the reader's own records; the reader can copy a daily
   summary into its own record instead (daily-progress does this, records.md).

## Hand-off without cross-app writes (recipes → grocery) [U, founder decides]

Writes stay out (§3). A hand-off can be done with reads only:

| Option | How | Cost |
|---|---|---|
| A. Outbox record (proposed) | Recipes writes its own `handoff:<id>` (`recipes.handoff`: `{ items:[{name, qty, unit}], createdAt }`). Grocery `reads: ["recipes.handoff"]`, on open copies new hand-offs into its own `item:` records and remembers the handoff ids it took (own record). | Grocery must be opened once for items to land; a widget won't show them until then. |
| B. Open with payload | Recipes asks the shell to open Grocery with the items; Grocery writes them itself. | New shell "open Sidekick with data" path; no background add. |
| C. Allow one write type | Grocery's manifest names `grocery.item` writable by a named type from Recipes. | Breaks the §3 rule; needs a founder decision. |

## Open questions for the founder

1. Types (proposal 1) or Sidekick ids in `reads`?
2. Consent sheet wording and whether one sheet per source Sidekick or per reader.
3. Hand-off option A, B or C.
4. Widgets reading granted types (proposal 8): now or later.

## Tests (when built)

- Without a grant, `read('timer.session')` returns `not granted` and no records; after Allow it
  returns them; a type not in `reads` is refused even with a grant record present.
- `read` never returns a tombstoned record; returns `[]` (and shows no sheet) when no Sidekick
  writes the type.
- No op lets the reader write a record of the read type (set on a key the source owns is
  rejected or lands in the reader's own store only).
- Revoking the grant makes the next `read` refused.
