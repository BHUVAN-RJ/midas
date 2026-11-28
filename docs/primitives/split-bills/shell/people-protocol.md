# Shell + server brief: people protocol (one for every Sidekick)

**Status:** draft, 2026-11-28. Not built. The founder picks A, B or C (prototype
`docs/mockups/split-bills-2026-11-28.html`, "People" tab). One protocol for every Sidekick that
involves other people (lead, 2026-11-28): Split Bills now, the shared grocery list
(grocery worktree `docs/primitives/grocery/blocks/more.md` GR-SHARE) next.

## What exists today

- Per-user op log (`backend/migrations/0004_ops.sql`); no members, groups or share tables.
- PRODUCT.md section 5: "The namespace key is the share-group id"; one user-scoped store with group
  namespaces inside it. Only a Sidekick's **core** data is shared; the rest is personal.
- APNs push (`backend/src/push.ts`, `push_devices`); no fan-out to other people.
- Identity: name + passkey. No email, no phone.
- Old plan (never built): fork mode, shared mode, `share.members`, `share.mode`, report and
  owner-side block (guideline 4.7.1), universal link that "resolves only for authorized members".
- The shell cancels every navigation off the Sidekick's origin (`SidekickNavigationGuard`).

## Common to B and C (A needs none of it)

1. **Space.** One shared thing (one split group, one grocery list) = one share-group id. The
   manifest declares the shared prefixes:
   `"share": { "core": ["group:", "expense:", "payment:", "log:"] }` (Split);
   `["item:", "list:", "taken:", "aisle:"]` (grocery). Everything else stays in the owner's
   personal namespace (`settings:self`, `known:`, `widget:`).
2. **Members.** `people: [{ id, name, claim }]` lives in a core record of the Sidekick (Split:
   `group:`). The server keeps `space_members(space_id, person_id, user_id?, guest_token?)`.
   A person can be a name only (placeholder) until claimed.
3. **Who did it.** Every shared write carries `by` (person id), set by the server from the caller,
   never trusted from the page. Sidekicks add their own `doneBy`, `deletedBy`.
4. **Soft delete is the Sidekick's own** (`deletedAt`, `deletedBy`): `store.query` excludes
   tombstones (PRODUCT.md section 5), so a page cannot read who deleted a tombstoned key.
5. **Atomic once-only:** `store.claim(key)` is in PRODUCT.md's SDK v0 plan but NOT in the code
   (`shell/sdk/midas-store.js` has set, get, update, delete, query, putFile, fileUrl; building-blocks
   research 2026-11-28). Until it is built, grocery merges duplicate "milk" rows on next open.
6. **Last synced:** new SDK read `store.syncedAt()` (per device, not a record), for "Updated 5 min
   ago" (GR-SHARE-04).
7. **Push fan-out:** a shared write can ask the server to notify other members with Midas
   (`notify: { text }` on the op); server caps per sender per space (D10: no nags).
8. **Guest web page.** For people without Midas: a server-rendered page at a secret URL, scoped to
   the space's core records, using the same Sidekick page in a "guest" mode with a guest token in
   place of a session. Must allow **add and tick / add expense and record payment**, not view only
   (grocery research: "one person shops while the other adds"; Settle Up 2019 "allowed me to view
   but not edit"). No App Store dump: the link opens the page, with "Open in Midas" for members.
9. **Report and block** (guidelines 1.2, 4.7.1): any member can report a space and leave; the owner
   can remove a member and rotate links.
10. **Opens Midas when installed:** universal link on the same URL; the shell routes it to the
    Sidekick with the space id. No way to carry a link through an App Store install (Firebase
    Dynamic Links shut 2025-08-25); a guest who installs later taps the link again.

## Option A: Text them

Nothing shared. The page writes `request:<id>` `{ kind: "share.text", text }`; the shell opens the
share sheet (Messages, WhatsApp) with the text. New shared brief: `share-out.md` (this folder).

## Option B: One group link

`POST /spaces/:id/link` returns `https://<host>/j/<token>` (128-bit). Opening it: Midas member →
joins as a member, picks their name from the placeholders (or "Someone Else"); no Midas → guest
page, picks name, full edit for that browser (token + chosen person id in a cookie). "New Link"
revokes the old one for everyone not yet joined as a member.

## Option C: Personal links

`POST /spaces/:id/people/:pid/link` returns one link per person. Opening it claims that
placeholder: Midas member → `user_id` bound to the person (passkey), live; no Midas → guest page as
that person only (cannot pick another name). Revoke per person. Sent one by one through the share
sheet (A's `share.text` with the link inside).

## Tests (when built)

A guest token cannot read another space or any personal prefix; `by` is the server's, not the
page's; a revoked link returns the "Link Expired" page; report removes the space from the
reporter's home.
