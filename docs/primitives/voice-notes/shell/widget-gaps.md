# Shell brief: widget gaps for Voice Notes

Brief only, not built. 2026-11-28. See `blocks/outside.md` VN-OUT-01 and `docs/WIDGETS.md`.

1. **Open with a route.** Taps have `{ open: true }` only. Add `{ open: "#record" }` /
   `{ open: "#note=<id>" }`: the shell opens the Sidekick with that hash, the page acts on it.
   Voice Notes needs "open and record"; any Sidekick could deep-link.
2. **Latest N records source.** `{ records: 'voice:', latest: 2, by: 'recordedAt', unless: 'deletedAt' }`
   giving `items`. Until then the page bakes the two latest titles into `widget:main` and rewrites
   it after every save.
