# History (SB-LOG)

Trust: every change visible, nothing lost. Research: D3, D7 ("edits after settling flip
balances"), D8; L2.

| ID | Name | Tag | Default |
|---|---|---|---|
| SB-LOG-01 | Activity with who and when | core | — |
| SB-LOG-02 | Undo delete | core | — |
| SB-LOG-03 | Edited after settling | core | — |
| SB-LOG-04 | Search | on request | — |
| SB-LOG-05 | Export CSV | on request | — |

---

### SB-LOG-01 Activity

**Tag:** core. Group screen top-right quiet "…" menu → "Activity": newest first, "Priya added
Groceries $42.00 · 2h", "You changed Rent $1,800.00 → $1,850.00", "Aman deleted Pizza". Tap opens
the expense. Reads `log:`.

**Tests.** An edit writes one `log:` with only the changed fields in `before` / `after`.

### SB-LOG-02 Undo delete

**Tag:** core. Delete: toast "Deleted Pizza" + Undo (5 s), no alert. After that, Activity has
"Restore" on the delete line. A delete is `deletedAt`, never a removal.

**Tests.** Delete then Undo: balances equal before and after.

### SB-LOG-03 Edited after settling

**Tag:** core. Editing or deleting an expense dated before a payment that settled a balance it
touches marks it `afterSettle`; its row shows "Changed after settling" in orange and the new
balance. Allowed, never silent.

**Tests.** Settle to zero, then edit an older expense: the row shows the flag and the balance is
no longer zero.

### SB-LOG-04 Search

**Tag:** on request. Search titles and notes across groups.

### SB-LOG-05 Export CSV

**Tag:** on request. One CSV per group (date, title, amount, paid by, each person's share,
payments). Needs the shell's share-out to save the file.
