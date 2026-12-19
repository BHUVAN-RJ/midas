# Sharing (docs/SHARING.md)

- One space per person who shares: made on the first Add People (`add_people`): `share:self`
  `{ spaceId, me }`, `~sp/space:info` `{ name: "<me>'s Habits", owner: me }`, `~sp/person:<me>`,
  and a `~sp/person:<pid>` per name. My name is asked once (Your Name), kept in `profile:self`.
- Per habit opt-in: Share on the habit screen (`share`, `shared: true`). Personal habits stay
  personal. Every change mirrors shared habits to `~sp/habit:<id>` with `days` (latest 730 done
  days) and `by` (`shareMirrorOps`, run by `withGlance` after every plan); unsharing, archiving or
  deleting removes the copy.
- Invite: People screen → Invite (or jess `invite`, which leaves a `pending:` record the page turns
  into a `space.invite` request on its next open). The shell opens Messages; no link on screen.
- Friends: every `~<spaceId>/space:info` that is not mine is a friend's space; Today shows their
  shared habits read only (days done, run, "Done Today", "Paused"). They share theirs back by
  adding me in their own Habits (mutual, no follow requests).
- Read only is kept by the page (no buttons, no tools on others' records). A server rule that
  refuses writes to `~sp/habit:` by anyone but the owner is not built (backend `SIDEKICK_RULES`);
  noted for the lead.
- Not built: leave / remove person / report from Habits (not in the brief); push on a friend's
  check-in.
