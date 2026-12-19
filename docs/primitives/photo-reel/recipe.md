# Photo Reel recipe

## Look (default "Paper", prototype pick rows' first options)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#FFFFFF` | `#000000` | page |
| `--bg2` | `#F3F2EF` | `#1C1C1C` | buttons, boxes |
| `--ink` / `--ink2` | `#111111` / `#6B6B6B` | `#F5F5F5` / `#A3A3A3` | text / times, counts |
| `--accent`, `--ring` | `#D63A20` | `#FF7A62` | Share, Post, New label, unseen story ring (tomato; light value darkened from `#FF6347` for 4.5:1 with white) |
| `--ring-seen` | `#C9C9C9` | `#3A3A3A` | seen story ring |
| `--media` | `#ECEBE8` | `#1C1C1C` | behind photos |
| `--av0`..`--av4` | tile palette | lighter | letter faces (no profile photos yet) |

The same values sit in `:root[data-theme="light"]` and `:root[data-theme="dark"]` for the manual
switch. SF Pro only; title bold 26 pt. Photos 4:5 edge to edge in the feed, 3:4 cells in the grid.

## Build order

1. Logic: records, plans (post, post_story, comment, reply, delete_post, delete_comment,
   edit_caption, set_name, add_friend, invite_again, remove_friend), `view`, `profile`, upkeep
   (`commentCopyOps`, `pendingRequests`, `seenFeedOps`, `seenStoryOps`), glance, widget.
2. App: feed + stories row, comments sheet, story viewer, New (picker, strip, caption, Post/Story),
   profile grid, friends, name sheet, ? menu (Add Widget, Friends, Lock, Appearance, How it works).
3. Manifest: types, catalogue (every APP STYLE class), agent block.
4. Tests: core (plumbing), logic (behaviour), platform (agent, staging, engine).

## Behaviour settings

| Key | Values | Does |
|---|---|---|
| `comments.preview` | `2` (default), `all`, `none` | comments shown under a post in the feed |
| `notify.friends` | `on` (default), `off` | posts and stories push friends |
| `friends.seeOld` | `all` (default), `new` | a new friend gets my earlier posts copied in |
| `page.theme` | `auto` (default), `light`, `dark` | appearance (read by the page) |
