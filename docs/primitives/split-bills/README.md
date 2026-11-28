# Split Bills primitive

The building docs for shared-expense Sidekicks (classic Sidekicks round, founder 2026-11-28;
brief `docs/briefs/classic-sidekicks-2026-11-28.md`). A split Sidekick keeps one running tab
between people (a flat, a trip, a pair), does the maths, shows who owes whom and why, and records
payments. Same shape as `docs/primitives/todo/`.

1. **Page blocks** (`blocks/`): every pattern from the research, tagged **core** or **on request**.
2. **Records** (`records.md`): unified `$type` records kept through `store`.
3. **Recipe** (`recipe.md`): the basic preset and build order.
4. **Completeness** (`checklist.md`).
5. **Shell briefs** (`shell/`): native pieces the shell lacks. Not built.
6. **Make it yours**: every variation is a field of `settings:self`.

Prototype (clickable, every option live, the three people protocols side by side):
`docs/mockups/split-bills-2026-11-28.html`.

Research (midas-intel `docs/research/split-bills/`): `ANALYSIS.md`, `apps-love-hate.md`,
`adding-people.md`; earlier `docs/research/split-user-research-2026-10-25.md` (L1-L8 likes,
D1-D15 dislikes, S1-S20 candidates).

Rules every block follows: `docs/WRITING.md`, `docs/NOTIFICATIONS.md`, `docs/WIDGETS.md`,
`docs/PRODUCT.md` section 5 (one HTML page, records through `store`, max 64 KB per record, no
localStorage or IndexedDB).

## Block index

| File | ID | Patterns |
|---|---|---|
| `blocks/groups.md` | SB-GRP | 01 home: groups with my net, 02 pair is a group of two, 03 archive a finished group, 04 group icon |
| `blocks/expense.md` | SB-EXP | 01 add sheet (amount first), 02 who's in (tap to include), 03 split modes (equal, exact, shares, percent), 04 penny rule, 05 several payers, 06 items and receipt, 07 recurring bill, 08 category, 09 currency |
| `blocks/balance.md` | SB-BAL | 01 my net (overall, per group), 02 per person with "what for", 03 suggested payments (simplify shown), 04 proof of a sum |
| `blocks/settle.md` | SB-PAY | 01 record a payment (any amount, note, how), 02 pay links out (Venmo, Cash App, PayPal), 03 tie a payment to expenses, 04 remind to pay |
| `blocks/people.md` | SB-PPL | 01 add by name, 02 me, 03 people protocol (A / B / C, founder decides), 04 from Contacts, 05 pay handles |
| `blocks/history.md` | SB-LOG | 01 activity with who and when, 02 undo delete, 03 edited after settling, 04 search, 05 export |
| `blocks/outside.md` | SB-OUT | 01 widget, 02 notifications, 03 receipt from the share sheet, 04 jess tools |
| `blocks/settings.md` | SB-SET | 01 Make It Yours, 02 first open, 03 empty states |

Block template: `docs/primitives/daily-planner/README.md` ("Block template"), IDs `SB-XXX-NN`.

## Core or on request

Core: every well-rated ledger app has it (ANALYSIS §3), or its absence is a leave reason
(ANALYSIS §2). Everything else is on request. The prototype's right panel lets the founder flip
each one; the founder's picks win.

## The open decision

How a person adds other people (on Midas or not): `blocks/people.md` SB-PPL-03, three options
drawn in the prototype ("People" tab). Nothing about sharing is built in Midas today
(`shell/people-protocol.md`).

## Status

Docs and a prototype, 2026-11-28. No Sidekick code until the founder says build.
