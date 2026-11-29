# Balance (SB-BAL)

Who owes whom, and why. Research: L1, L6; D3, D5 (`split-user-research-2026-10-25.md`);
apps-love-hate §3 (debt simplification: 34 complaints that balances can't be explained).

| ID | Name | Tag | Default |
|---|---|---|---|
| SB-BAL-01 | My net, overall and per group | core | `colors: true` |
| SB-BAL-02 | Per person, with "what for" | core | — |
| SB-BAL-03 | Suggested payments, shown | core | `simplify: true` for 3+ |
| SB-BAL-04 | Proof of a sum | core | inside SB-BAL-02 |

---

### SB-BAL-01 My net

**Tag:** core. Group screen header: group name, my net 28 pt coloured, "Settle Up" button
(primary) when anything is open. Under it two segments: "Expenses" (default) and "Balances".
Expenses list by date, newest first; each row: title 17 pt, "Bhuvan paid $60.00" 13 pt `--ink-2`,
right side my part: "you lent $40.00" green / "you borrowed $20.00" orange / "not involved" grey.

**Words.** "Settle Up", "Expenses", "Balances", "you lent", "you borrowed", "not involved",
"Settled".

**Tests.** Given an expense I paid $60 split 3 ways, row reads "you lent $40.00".

### SB-BAL-02 Per person, with "what for"

**Tag:** core (D3 "what was this for?"). Balances tab: one row per person, "Aman owes $40.00" /
"owes you" phrasing from my side: "Aman owes you $40.00", "You owe Priya $12.00", "Sam is settled".
Tap a person: sheet listing every expense and payment between us that makes the sum, each with
its effect (+$20.00, −$8.00), then the total line. This is the "proof" Tricount users ask for.

**Tests.** The sheet's lines sum to the row's number, for any data.

### SB-BAL-03 Suggested payments, shown

**Tag:** core (L6 liked; D5 opaque). With `simplify: true`, Settle Up proposes the fewest
transfers (largest debtor pays largest creditor, repeat). With `false`, it proposes pairwise
debts (each pair settles what they owe each other). Either way the list is visible as rows
"Priya → Bhuvan $28.00" before anyone pays, and a "Why?" link opens each person's net (SB-BAL-02)
so "I owe someone I never paid" has an answer. Set per group at creation from settings; changing
it later is logged and shows a toast "Simplify Off".

**Tests.** Nets {A:+50, B:-30, C:-20} with simplify → 2 transfers. Nets unchanged after
toggling; only the suggested list changes.

### SB-BAL-04 Proof of a sum

**Tag:** core. Part of SB-BAL-02; also on each expense detail: total, who paid, each person's
`owed`, the penny note.
