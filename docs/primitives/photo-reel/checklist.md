# Photo Reel checklist (done when every line holds)

Build (2026-12-19), and every repair after it:

- [ ] Feed newest first; my post shows once though it sits in every friend space.
- [ ] A post: 1-20 photos or videos in picked order, caption, name row, Comment; no like, no count.
- [ ] Stories: one item, gone after 24 h; unseen ring tomato, seen grey; viewer 5 s per item.
- [ ] Comments with replies; everyone who sees the post sees all its comments (copies with
      `copyOf: { space, key: "comment:<id>" }`, written only into spaces that hold my post).
- [ ] A comment names its post in `post`; every shared value carries my own `by` in that space.
- [ ] Only the author edits or deletes a post or story; the post's author may delete comments on it.
- [ ] Delete means hide (`hidden:` first, Undo).
- [ ] Friends: one space of two per friendship; Add Friend asks for my name first; Remove = remove
      (I own the space) or leave (they do); guests on the web cannot add friends.
- [ ] Push: post and story to each friend (setting `notify.friends`); a comment pings only the other
      person of that space; Undo and copies never push.
- [ ] Photos shrunk to 2048 px JPEG with an OffscreenCanvas, 480 px thumb; videos as they are.
- [ ] Light and dark follow the phone; ? menu Appearance System / Light / Dark (`page.theme`).
- [ ] ? menu: Add Widget, Friends, Lock With Face ID (hidden on a shell without `sidekick.lock`),
      Appearance, How Photo Reel Works. No tool locks or unlocks.
- [ ] Widget small and medium, light and dark, empty "No New Posts"; glance after every change.
- [ ] Every action is a tool `photo-reel.<verb>` running the same plan; `set_setting` kept.
- [ ] Every APP STYLE class has colour and size settings; behaviour settings `comments.preview`,
      `notify.friends`, `friends.seeOld` each change a result.
- [ ] `node backend/scripts/check-sidekick.mjs` ok; the full suite passes.
