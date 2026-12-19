# Sharing: one protocol for every Sidekick

Founder decisions, 2026-11-28 (docs/PRODUCT.md "Plan additions, 2026-11-28: classic Sidekicks
round"): every Sidekick is multiplayer and shareable by default through one protocol; each
Sidekick picks what it shares. No link is ever shown on screen. Sharing works by voice too.
There is always a shared space underneath, even for two people, and it is never called a "group"
on screen; people can be added any time. Storage: **S1, a shared op log in D1** (founder pick
from midas-intel `docs/research/sharing-protocol/sync-architecture.md`). Invites: **one personal
invite per person**. People without Midas: **a web page in v1**. First Sidekicks: **Split Bills,
Grocery**.

Research: midas-intel `docs/research/sharing-protocol/` (`sync-architecture.md`,
`sharing-ux.md`, `sidekick-building-blocks.md`), `docs/research/split-bills/adding-people.md`.

## 1. Words

| Word | Meaning |
|---|---|
| Space | One shared thing: one split tab, one grocery list. Id `sp_<12 chars>`. Belongs to one Sidekick. Never named "group" on screen; shown by its own name ("Tahoe Trip", "Groceries") |
| Person | Someone in a space. Id chosen by the page. Starts as a name only (placeholder); later joined by a Midas user or a guest |
| Invite | One per person, single use, sent through Messages (share sheet). Never shown |
| Guest | A person without Midas, using the Sidekick's own page on the web |

## 2. Keys: a shared record is a key with the space in front

`~<spaceId>/<key>`, for example `~sp_7f3a9c2d1e0b/expense:k2`. The page writes it with the normal
`store` calls; the shell keeps and syncs it like any record. The server sees the `~` and routes it
to the space's log instead of the user's. Everything without `~` stays personal
(`settings:self`, `widget:`, `split:summary`, `known:`).

Reserved inside a space (written by pages and the server, read by everyone):

| Key | Value | Who writes |
|---|---|---|
| `~sp/space:info` | `{ name, owner }` (`owner` = the creator's person id; the first op of a new space) | Creator; renamed by any member |
| `~sp/person:<pid>` | `{ name, joinedAt?, via?: midas / web, leftAt?, removedAt? }` | Pages add and rename; the server sets `joinedAt`, `via`, `leftAt`, `removedAt` |

Every shared write whose value has `by` must carry the writer's own person id (the server refuses
anything else). Sidekicks add their own rules on top (section 6).

## 3. Server (backend, migration `0021_spaces.sql`)

Tables: `spaces`, `space_people`, `space_invites` (SHA-256 of the token only), `space_guests`
(guest sessions), `space_ops` (append only, `seq` per row, `op_id` unique), `space_reports`.

- **Create:** the first op to an unknown `~sp/…` from a signed-in user creates the space with
  that user as owner and person, `sidekick_id` from the op. Space ids are random (12+ chars).
- **Push:** `/sync/push` unchanged for the shell. `~` ops: caller must be a joined member, not
  removed; the value is checked against the space owner's Sidekick schema with the `~sp/` part
  stripped; `by` checked; Sidekick rules run; stored in `space_ops`.
- **Pull:** `POST /spaces/pull {cursors: {spaceId: seq}}` returns `{spaces: [{id, sidekickId,
  name, me, role}], ops: [...], cursors, more}`. A space not in `cursors` starts at 0, so a new
  member gets the whole history.
- **Invite:** `POST /spaces/:id/invites {personId}` returns `{url, text}` for the share sheet;
  the token (32 bytes) is stored hashed, expires in 30 days, one use. A new invite for the same
  person replaces the old one.
- **Join (Midas):** `POST /invites/claim {token}` binds the user to that person, assigns the
  Sidekick, writes `joinedAt` and `via: midas` into `~sp/person:<pid>`.
- **Join (web):** `GET /i/<token>` on a phone without Midas: the server makes a guest session
  (cookie), marks the person joined `via: web`, and serves the Sidekick's own page. The page's
  `store` calls `/_midas/store` on its origin, which the server answers for guests (shared keys
  from the space; personal keys kept per guest). Same page, no special guest build.
- **Leave / remove / report:** `POST /spaces/:id/leave`; `POST /spaces/:id/people/:pid/remove`
  (owner, or Sidekick rule like "only at zero balance" in the page); `POST /spaces/:id/report
  {reason}` stores the report and leaves (guidelines 1.2, 4.7.1).
- **Push to other members:** a shared op may carry `notify: "<text>"`; members with Midas get
  one APNs push, capped at 1 per sender per space per 2 minutes.

## 4. Shell

- Pull: after `/sync/pull`, `/spaces/pull` with the stored cursors; apply ops as records
  `~<spaceId>/<key>` of the space's Sidekick; while a shared page is open, poll every 3 s
  (Make's live-pull pattern).
- Me: the shell writes `space:<spaceId>` `{ me, role, name }` locally for the page (never
  pushed), from `/spaces/pull`'s `spaces`.
- Requests from the page: `request:<id>` `{ kind: "space.invite", spaceId, personId }`: the shell
  asks the server for the invite and opens the share sheet with Messages first; `{ kind:
  "space.leave" }`, `{ kind: "space.report", reason }`, `{ kind: "space.remove", spaceId,
  personId }` (owner only; POST `/spaces/:id/people/:pid/remove`).
- Universal link `/i/<token>`: claim, then open the Sidekick on that space.
- A shared `reminder:` rings only on the phone of the person named in its `for` field.

## 5. Page and voice

```js
var spaceId = 'sp_' + randomId(12);
await store.set('~' + spaceId + '/space:info', { name: 'Tahoe Trip', owner: 'me1' });
await store.set('~' + spaceId + '/person:me1', { name: 'Bhuvan' });
await store.set('~' + spaceId + '/person:aman', { name: 'Aman' });
await store.set('request:' + randomId(8), { kind: 'space.invite', spaceId: spaceId, personId: 'aman', status: 'pending' });
var mine = await store.get('space:' + spaceId);   // { me: 'me1', role: 'owner', name }
```

Tools get the people in `context` so jess resolves names ("split dinner with Priya"); an
`add_people` and an `invite` tool exist in every shared Sidekick; voice results name the people.

## 6. Sidekick rules (server side, per Sidekick id)

- **split-bills:** `confirm:<paymentId>` may be written only by the payment's `to` person
  (settle confirmation: payer marks paid, receiver confirms received). A `payment:` may be
  written only by its `from` or `to` person.
- **grocery:** none beyond `by`.

- **photo-reel** (2026-12-19, lead's request): `post:` and `story:` written, changed or deleted
  only by their `by`. `comment:` written or changed only by its own `by`; deletable by its author
  or by the author of the post it is on (the comment's `post` field, else `comment:<postId>:<id>`).
  A mirrored comment (`copyOf: {space, key}`) may keep the friend's `by` when the writer is the
  post's author in that space.

## 6b. Files and web guests (staging round, founder 2026-12-19; migration 0025)

- **Shared files:** a `file:<id>` anywhere in a shared record is readable by every joined member
  (`GET /files/:id`) and the space's web guests (`GET /_midas/files/:id`); only the writer's own
  file is shared that way; a member who left stops reading it. Same file in many spaces is fine.
- **No size cap:** one request carries at most 20 MB; larger files go up in parts
  (`/files/uploads`, guests `/_midas/files/uploads`), resumable. Code: `backend/src/file-access.ts`.
- **Guest passkey:** the guest page offers "Save Passkey" once; `/g` with no session is a Sign In
  page using that passkey; `/g/manifest.webmanifest` makes Add to Home Screen a web app. Code:
  `backend/src/guest-web.ts`, `guest-web-pages.ts`. Notes: `docs/process-notes/media-guests.md`.

## 7. Status

Spec 2026-11-28. Build order: server; shell; Split Bills page; Grocery wiring (grocery agent).

| Piece | State |
|---|---|
| Server: tables, push routing, pull, invites, claim, guest page and store, leave/report/remove, push notice | built, `backend/test/spaces-sharing.test.ts` |
| AASA `applinks` for `/i/*`; `applinks:` in both entitlements files | built, `backend/test/spaces-applinks.test.ts` |
| Shell: space pull after each sync, `space:<id>` records, left spaces leave the phone | built (`shell/Midas/SpaceSync.swift`), `SpaceSyncTests` |
| Shell: `space.invite` (Messages compose, share sheet fallback), `space.leave`, `space.report` | built, `SpaceSyncTests` |
| Shell: universal link `/i/<token>` → claim → sync → open the Sidekick | built; needs a device try (Associated Domains) |
| `space.*` in the page's `shell` capabilities list | not yet: an existing test pins that list (test-guardian) |
| Live pull every 3 s while a shared page is open | not yet |
| Shared `reminder:` rings only for `for` | not yet |
| Invite opened while signed out | dropped; tap the link again after sign-in |
| Shell: `space.remove`; `open.link` (Venmo, Cash App, PayPal only) | built 2026-11-29 (split-bills), `SplitShellRequestsTests` |
| Split Bills page | built 2026-11-29 on `agent/split-bills` (`docs/primitives/split-bills/README.md`, Status) |
| Grocery page | next |
