# Shell brief: sort a widget's records by a field (not built)

For the grocery widget (`recipe.md` section 6), 2026-11-28. Brief only; no shell code until the
founder says build.

**Gap.** A `records` source returns items by key (`docs/WIDGETS.md`, "Sources"). The grocery list
should show items in the person's aisle walk order, which lives in the page, not in the keys.

**Proposal.** An optional `sort` on a `records` source: `{ records: 'item:', where: { done: false },
sort: 'rank', limit: 12 }` orders by a numeric field, ascending, missing last. The page writes
`rank` on each open item (aisle position × 1000 + order) when it saves. Only a new source option,
no new piece, tap or size. Same app build as any other widget source change.

**Until then.** The widget shows open items by key (newest-ish order); the page is unaffected.
