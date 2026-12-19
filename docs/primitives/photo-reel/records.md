# Photo Reel records

Unified records only: JSON with `$type`, schemas in `sidekicks/photo-reel/manifest.json` `types`.

## Shared (inside a friendship's space, `~<spaceId>/…`)

One space of two people per friendship (`blocks/people.md`). Every value with `by` carries the
writer's own person id in that space; the server refuses any other (docs/SHARING.md section 2).

| Key | `$type` | Fields | Written by |
|---|---|---|---|
| `post:<postId>` | `photo-reel.post` | `by`, `author` (name at posting), `media` [1-20 `{ file: "file:<id>", kind: "photo"\|"video", thumb?, w?, h? }`], `caption` (≤2200), `createdAt`, `editedAt?`, `notify?` | the author, into every friend space, same `postId` |
| `story:<storyId>` | `photo-reel.story` | as a post, `media` of 1, `caption` ≤200, `expiresAt` = `createdAt` + 24 h | the author, into every friend space |
| `comment:<commentId>` | `photo-reel.comment` | `by`, `author`, `post` (the post id; server rule, media-guests 2026-12-19), `text` (≤1000), `createdAt`, `replyTo?` (the thread's first comment), `notify?`; copies add `copyOf: { space, key }` naming the original | the commenter into every space holding the post they can write to; the post's author copies the rest |
| `space:info` | `midas.space` (platform) | `name: "Photo Reel"`, `owner` | whoever adds the friend |
| `person:<pid>` | `midas.person` (platform) | `name`, `by`; the server adds `joinedAt`, `via`, `leftAt`, `removedAt` | pages and the server |

Server rules (agent/media-guests 40cd1a9): `post:`/`story:` are written and deleted only by their `by`; a `comment:` only by its `by`, deleted by it or the post's author; a copy with `copyOf` may be written by the post's author.

The same post id in several spaces is one post; the page shows it once. The same `commentId` in
several spaces is one comment; the original wins over a copy.

`notify` is a push to the other member of that space (cap 1 per sender per space per 2 min,
SHARING.md): a post or story tells each friend; a comment on a friend's post tells the friend; on
my own post only the person I reply to hears. Undo and copies never carry `notify`.

## Personal

| Key | `$type` | Fields |
|---|---|---|
| `profile:self` | `photo-reel.profile` | `name` (≤40), `updatedAt` |
| `seen:self` | `photo-reel.seen` | `feedAt` (feed seen up to; written when the page leaves the screen), `stories` [ids seen, last 300] |
| `space:<spaceId>` | `photo-reel.membership` | written by the shell, never pushed: `me`, `role`, `name`, `guest` (web) |
| `pending:<kind>-<spaceId>` | `photo-reel.pending` | `kind` invite / leave / remove, `spaceId`, `personId?`, `at`; the page turns it into a `space.*` request and deletes it |
| `hidden:post-<id>`, `hidden:comment-<id>` | `photo-reel.hidden` | `hiddenAt`, `key`, `value` (delete means hide) |
| `glance:self` | `photo-reel.glance` | `items` [5 latest friends' posts `{ title, note }`], `fresh` (unseen count) |
| `settings:self` | `photo-reel.settings` | the catalogue |
| `widget:main`, `request:*` | shell types | widget blueprint; `space.invite`, `space.leave`, `space.remove`, `sidekick.lock`, `home-screen.widget` |

## Files

Photos: shrunk to 2048 px longest edge JPEG (quality 0.85) plus a 480 px thumb, both through
`store.putFile`; redrawing drops place and camera data. Videos: put as they are, no cap; a 480 px
still when the phone can draw one. Files stay in R2 after a delete (no `store.deleteFile`).
