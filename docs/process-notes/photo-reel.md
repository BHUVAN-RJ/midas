# Process notes: Photo Reel (agent photo-reel, 2026-12-19)

Brief: `docs/briefs/staging-round-2026-12-19.md` (sections 1, 2, 3, 5). Built: `sidekicks/photo-reel/`,
`runner/agents/photo-reel.md`, `docs/primitives/photo-reel/`, prototype
`docs/mockups/photo-reel-2026-12-19.html`, tests `backend/test/photo-reel-{core,logic}.test.ts` and
`photo-reel-platform-2026-12-19.test.ts`.

## Defaults picked (no founder question asked)

| Item | Default | Why |
|---|---|---|
| Prototype picks (lead: picks unreadable, build with defaults) | Look Paper, Feed edge to edge, round story faces, bold sans title | first row of each pick; founder changes through repair |
| Sharing model | One space of two people per friendship | spaces are symmetric; one shared space would show friends each other (breaks "friends of a friend don't see you"); also makes a comment push reach only the right person |
| My posts | Written into every friend space under one id; the page shows one | follows from the above |
| Comments seen by all who see the post | The post author's page copies comments into its other friend spaces (`copyOf`) | server rule from media-guests (2026-12-19, 40cd1a9 / 2ddd254) |
| A new friend sees my earlier posts | Yes (`friends.seeOld` = all); setting `new` turns it off | Instagram muscle memory: a new follower sees the grid |
| Comments under a post in the feed | 2 newest, "View all N comments" (`comments.preview`) | Instagram |
| Push | post / story to each friend; comment to the other person; setting `notify.friends` | brief section 5 |
| Photo size | 2048 px longest edge JPEG 0.85 + 480 px thumb, made in an OffscreenCanvas | repair-ready forbids `<canvas>`; redrawing drops place and camera data |
| Video | Put as it is, no cap | founder |
| Appearance | `page.theme` auto / light / dark in the ? menu | lead, founder 2026-12-19 |
| Lock | ? menu "Lock With Face ID" / "Turn Off Face ID Lock" via `sidekick.lock`; hidden on an old shell; agent block read-only | lead message |
| Light accent | `#D63A20` (tomato `#FF6347` fails 4.5:1 with white text) | contrast |
| Name | Asked once before the first post or Add Friend | posts and person records need a name |

## Not built

- Report, block, filter (founder: "don't worry about all that").
- Likes, counts, DMs (founder: out).
- Profile photos (letter faces), search, mute, saves.
- Taking a photo inside the app (picker only; `capture` would need the shell's camera text).

## Known limits

- Two people adding each other separately make two spaces; the friend shows twice.
- Comment copies are made only while the post author's Photo Reel is open (page upkeep on open and
  every 4 s while shown), so a friend in another space sees a comment later.
- Widget glance is refreshed only when the page or a tool runs.
- Files stay in R2 after a delete (no `store.deleteFile`).
- The feed reads the store every 4 s while shown; no push into an open page.

## Platform pieces this needs (others' agents)

- media-guests: comment / post server rules (done on their branch, 40cd1a9, 2ddd254), guest web
  page with passkey, large uploads in parts, one file shared in many spaces (lead: works).
- platform-shell: `sidekick.lock` (used), `space.invite` / `space.leave` / `space.remove` (used).

## Checks run

- `check-sidekick.mjs` on the build folder: gate, settings, repairReady all empty; scaffold core
  test 13/13.
- Browser (headless Chrome against a fake shell, port 8843): feed, stories, comments and replies,
  comment copies, add friend, upload of 2 photos 4000x3000 shrunk to 2048x1536 with thumbs and the
  push text, delete + Undo, theme switch, lock toggle, empty state, name prompt, guest. No console
  errors.
