# Expense (SB-EXP)

Adding a bill: how much, what for, who paid, who is in, how it is split. Research: L1, L3, L4, L5;
D1, D4, D11-D14 (`split-user-research-2026-10-25.md`); apps-love-hate §1.

| ID | Name | Tag | Default |
|---|---|---|---|
| SB-EXP-01 | Add sheet, amount first | core | — |
| SB-EXP-02 | Who's in: tap to include | core | everyone in |
| SB-EXP-03 | Split modes | core: equal, exact, shares; on request: percent | `split: equal` |
| SB-EXP-04 | Penny rule | core | `penny: payer` |
| SB-EXP-05 | Several payers | on request | — |
| SB-EXP-06 | Items and receipt photo | on request | — |
| SB-EXP-07 | Recurring bill | on request | — |
| SB-EXP-08 | Category | on request | — |
| SB-EXP-09 | Other currencies | on request | USD only |

---

### SB-EXP-01 Add sheet, amount first

**Tag:** core. **Variations:** amount first (Splid, Tricount: keypad opens with the sheet);
title first (Splitwise). **Default:** amount first: the number is what people have in hand.

**Anatomy.** Bottom sheet, full height. Top: "Cancel" left, "Add Expense" title, "Save" right
(bold, off until amount > 0 and title set). Amount 44 pt semibold centred, "$" 28 pt, numeric
keyboard. Title field "What for" 17 pt. Then rows (44 pt each): "Paid by" → person picker
(default: me); "Split" → mode chips Equal / Exact / Shares (Percent when on); the people list
(SB-EXP-02) with each person's share live on the right; "Date" (default today). Group picker at
the top when opened from home.

**States.** Exact parts not summing to the total: the row shows "$3.00 left" in orange and Save is
off. Shares all zero: Save off. One person in: allowed (a personal expense paid for someone:
"Aman owes $12.00").

**Interactions.** Typing the amount updates every share live. Save closes, toast "Added Groceries"
with Undo (3 s). Tap an expense row to edit in the same sheet ("Edit Expense", plus "Delete").

**Words.** "Add Expense", "Edit Expense", "What for", "Paid by", "Split", "Equal", "Exact",
"Shares", "Percent", "Date", "Save", "Cancel", "Delete", "$3.00 left", "$3.00 over", "Added
Groceries", "Undo".

**Data.** Writes `expense:<id>` with `owed` computed, then `log:`, then `split:summary`.

**Needs.** Page alone.

**Edge cases.** Amount up to $999,999.99; pasted "$1,234.50" parsed; 0 refused. Changing the
amount after exact parts were typed keeps the parts and shows left/over.

**Tests.** Given $30.00 equal among 3, `owed` is 1000 each. Given $10.00 equal among 3 with payer
in, `owed` sums to 1000 exactly. Exact parts summing to 900 of 1000: save refused.

**Evidence.** D1 (logging is the burden: fewest taps), Splid/Tricount amount-first.

### SB-EXP-02 Who's in: tap to include

**Tag:** core (L3; D14 "now it works backwards where you remove people"). Every person is a row
with a round check, all on by default (or the group's `defaultSplit`). Tap to take out or put
back. "All" / "None" link at the top right of the list.

**Tests.** Given 4 people and one unticked, equal split is over 3.

### SB-EXP-03 Split modes

**Tag:** equal, exact, shares core (every well-rated app has equal plus one unequal: ANALYSIS §3;
L5 shares for couples); percent on request. Shares shows a − / + stepper per person (1 by
default). Exact shows a cents field per person and the remainder. Percent shows % fields summing
to 100.

**Tests.** Shares 2:1:1 of $40.00 gives 2000 / 1000 / 1000.

### SB-EXP-04 Penny rule

**Tag:** core (D11). Shares are computed in cents, rounded down; leftover cents go to the payer
when the payer is in (`payer`), else to the first person in; `rotate` gives each leftover cent to
the next person in turn across expenses. The expense detail shows "+1¢ Bhuvan" when it applies.
Sum of `owed` always equals `amount`; balances always net to zero.

**Tests.** $10.00 / 3 with payer in → payer 334, others 333. Sum of all nets in a group is 0
after 100 random expenses.

### SB-EXP-05 Several payers

**Tag:** on request ("most also have": ANALYSIS §3). "Paid by" → "Several People" → cents per
payer summing to the total.

### SB-EXP-06 Items and receipt photo

**Tag:** on request. Photo on the expense (R2 file, shell has files). Items: lines with name,
price and who's in; tax and tip spread in proportion. Receipt arrives through the share sheet
(shared brief `docs/primitives/recipes/shell/share-to-sidekick.md`) or jess. Apple Cash split
bill (iOS 27) and Splitwise Itemize do this for table splits.

### SB-EXP-07 Recurring bill

**Tag:** on request (few apps have it; roommates ask: S16). Monthly rent / internet; for utilities
the payer is asked the amount each month ("Electricity: How Much This Month?").

### SB-EXP-08 Category

**Tag:** on request. Needed only when Money Manager wants it.

### SB-EXP-09 Other currencies

**Tag:** on request (trips abroad). Group currency plus per-expense currency with a rate typed or
fetched; balances in the group currency.
