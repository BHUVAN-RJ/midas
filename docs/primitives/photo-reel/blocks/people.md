# Block: people

## One space per friendship (lead default, 2026-12-19; founder: sharing = mutual, friends of a friend do not see you)

A space is symmetric: every member sees every shared key (docs/SHARING.md). One space for all my
friends would show my friends each other's posts. So each friendship is its own space of two:

- **Add Friend** (Friends screen or voice): new `sp_…` space, `space:info { name: "Photo Reel",
  owner: me }`, `person:` for me and the friend, my earlier posts copied in (`friends.seeOld`), and
  `pending:invite-<space>`; the page turns it into `space.invite` (Messages). Both now see each
  other's posts: mutual by construction.
- **My posts** go into every friend space (same id). A friend's posts are only in our space, so a
  friend's friends never see them.
- **Comments** on my post are written where the commenter can (our space); my page copies them into
  my other friend spaces (`copyOf: { space, key }`) so all who see the post see them. A copy leaves when its
  original is deleted. Copies are made when my Photo Reel is open.
- **Remove**: the owner of the space asks `space.remove`; the other one asks `space.leave`. Both stop
  seeing each other.
- **Guests** (no Midas): the invite link opens the same page on the Midas website; the guest has one
  space (`space:<id>.guest`), can post, comment and watch stories; Add Friend is hidden.
- **Push**: `notify` on a shared write reaches the other member only, so a comment on my post pings
  me alone.

## Known limits (logged in `docs/process-notes/photo-reel.md`)

- Two people adding each other separately make two spaces: the page shows the friend twice.
- Comment copies wait for the post's author to open Photo Reel.
- Server rules (agent/media-guests 40cd1a9): only the author writes or deletes a post or story; a
  comment only its author, deleted by it or the post's author; copies carry `copyOf`.
- Report, block, filter: not now (founder).
