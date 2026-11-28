# Recipe: building a Split Bills Sidekick

Written 2026-11-28. Clickable reference: `docs/mockups/split-bills-2026-11-28.html`. When a block
and the prototype disagree, the founder decides.

## 1. Parts

| Part | Where |
|---|---|
| One HTML page, `midas-store.js` pasted in | PRODUCT.md section 5 |
| Records `group:`, `expense:`, `payment:`, `log:`, `split:summary`, `settings:self`, `widget:balance` | `records.md` |
| Agent block + `tools.js` (12 tools) | `blocks/outside.md` SB-OUT-04 |
| Widget | `blocks/outside.md` SB-OUT-01 |
| Shell briefs | `shell/people-protocol.md`, `shell/share-out.md`, `shell/open-pay-links.md` |
| Words | `docs/WRITING.md` |

## 2. Basic preset (default)

Home: groups with my net. Add Expense: amount first, paid by me, everyone in, equal. Penny rule:
payer. Simplify on for groups of 3+. Settle Up shows suggested payments; Record Payment; pay link
for Venmo when the other person has a handle. Activity and undo delete on. Archive. Green owed /
orange owe. Light/dark auto. Tile: Turquoise `#30D5C8`, symbol `dollarsign.arrow.circlepath`.

On request (off in the basic preset): percent split, several payers, items and receipt photo,
recurring bills, category, currencies, tie payment to expenses, remind to pay, search, export,
contacts picker, group emoji.

## 3. Build order (each step: tests pass, whole suite re-run)

1. Money maths: cents, split modes, penny rule, nets, simplify. Pure functions, tested first
   (sum of nets = 0 over random data).
2. Records and manifest types.
3. Home, group screen, expense sheet, balances, "what for".
4. Settle Up, Record Payment.
5. Activity, undo, edited after settling, archive.
6. Make It Yours, first open, empty states.
7. Widget (`split:summary`, `widget:balance`).
8. Agent tools with tests.
9. Protocol (after the founder's pick and the platform work in `shell/people-protocol.md`).
10. Completeness pass (`checklist.md`).
