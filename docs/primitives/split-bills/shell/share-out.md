# Shell brief: share out (text or file from a Sidekick)

**Status:** draft, 2026-11-28, not built. Proposed as a shared brief (lead adds a row).

The reverse of `docs/primitives/recipes/shell/share-to-sidekick.md`: a Sidekick hands text (and
optionally a file) to the iOS share sheet.

- Page writes `request:<id>` `{ kind: "share.text", text, url?, file?, status: "pending" }`.
- Shell presents `UIActivityViewController` with the text (and file from R2 when given); sets
  `status` to `done` (with the chosen activity type when iOS gives it) or `cancelled`.
- No direct SMS send, no contact access (guideline 5.1.1(iii)); the person picks the app and
  presses Send.
- Users: Split (balance text, protocol A; personal links, protocol C; CSV export), Grocery (list
  as text), any Sidekick's "Send".

Tests: a request with empty `text` is refused; cancel writes `cancelled`; the request record is
deleted by the page after it reads the result.
