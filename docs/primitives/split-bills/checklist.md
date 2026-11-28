# Completeness checklist: Split Bills

What a complete split Sidekick must handle. Sources: midas-intel
`docs/research/split-bills/ANALYSIS.md` §2-3, `split-user-research-2026-10-25.md` (D1-D15).
Written 2026-11-28.

| # | Item | Blocks | Prototype check |
|---|---|---|---|
| 1 | Sums close to zero: every expense's shares sum to its amount; group nets sum to 0 | SB-EXP-04 | penny test |
| 2 | Every balance explains itself: the lines behind it sum to it (D3) | SB-BAL-02, 04 | "what for" sums |
| 3 | Suggested payments visible before paying; simplify fixed per group, change logged (D5) | SB-BAL-03 | simplify on/off same nets |
| 4 | Partial payments with a note and how (D6) | SB-PAY-01 | partial leaves remainder |
| 5 | No cap, no ads, no paywall on basics; never steers to one payment product (D2) | all | — |
| 6 | Only the people who were there: tap to include (D14) | SB-EXP-02 | unticked person excluded |
| 7 | Unequal splits: exact and shares; exact must add up (D4, L5) | SB-EXP-03 | Save off when not adding up |
| 8 | Nothing vanishes on settle; finished groups archive with history (D8) | SB-GRP-03 | archive keeps history |
| 9 | Delete has undo; edits after settling are flagged (D7) | SB-LOG-02, 03 | undo restores balances |
| 10 | Every change shows who and when (D3) | SB-LOG-01 | activity line per change |
| 11 | A friend without Midas can still be in the tab (D9) | SB-PPL-01, 03 | name-only person in expense |
| 12 | Notifications only about money that changed, never promotional (D10) | SB-OUT-02 | — (protocol) |
| 13 | Amounts parse "$1,234.50", refuse 0 and negatives | SB-EXP-01 | — |
| 14 | Remove a person only at zero balance | SB-PPL-01 | Settle First |
| 15 | Titles shown as text, never run (HTML escaped) | all | escape check |
| 16 | Widget shows net, empty and settled states | SB-OUT-01 | — (shell) |
