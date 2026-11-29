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

**Prototype (locked, founder 2026-11-28: "looks good, let's finalize that"):**
`docs/mockups/split-bills-people-2026-11-28.html`. The first prototype
(`docs/mockups/split-bills-2026-11-28.html`) is kept for history; where they differ, prototype 2
wins.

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

## Locked picks (founder, 2026-11-28, from prototype 2)

| # | Pick | Replaces |
|---|---|---|
| P1 | **One line adds.** "Dinner 60 with Aman and Priya" typed (Return) or said; parsed into chips (title, amount, people, payer, Equal). Paid by me, equal split by default. | SB-EXP-01 add sheet (sheet stays for edits and unequal splits) |
| P2 | **People, never "group".** Home lists the shared tabs by their people ("Aman", "Aman, Priya") or a name when given ("Tahoe"). The people in the line pick the tab: same people = same tab; one more or fewer = a new tab, made with no step. | SB-GRP-01/02 groups home, New Group |
| P3 | **Hero = my net** (Owed to You / You Owe / All Settled), tile wash, green/orange. | SB-BAL-01 summary card |
| P4 | **Receiver confirms.** Settle → Venmo / Cash App / Paid Another Way writes `payment:` (waiting, "Waiting for Aman"). The person paid gets a Got It / Not Yet card on top of Home; Got It writes `confirm:<payment>`. "Got Paid" by the receiver is confirmed at once. Server rule: only payment.to confirms (agent/sharing). | SB-PAY-01 record payment |
| P5 | **Invite through Messages, no link on screen.** Invite (face or toast) → pick in Messages → Send. New names become waiting faces (dashed). | SB-PPL-03 options A/B/C: protocol C (personal invites) built as the general sharing protocol (`docs/SHARING.md` on agent/sharing) |
| P6 | **People without Midas use the same page on the web** (Riya). | — |
| P7 | **Voice everywhere:** mic next to the line; every action a jess tool (`agent-block.json`, 15 tools). | SB-OUT-04 (12 tools) |
| P8 | **Undo, never confirm:** every add, delete, settle and Got It has an Undo toast. | — |
| P9 | **Taps:** voice 0, typed line 1, Got It 1, Settle 3, Invite 3, new tab with a third person 0. | — |
| P10 | Look: paper, ink, one tile colour (Turquoise `#30D5C8`), ink pills, quiet "?" (building-blocks kit A). | — |

Words on screen: "People", "Add", "Invite", "Settle", "Got It", "Not Yet", "Got Paid", "Waiting for
<name>", "Settled". Internal word for a shared tab (records and tools only): "tab"; on screen it is
its people or its name.

## Status

Picks locked 2026-11-28. Built 2026-11-29 (founder: "build the split bills now"), on
`agent/split-bills`, on top of `agent/sharing`:

| Piece | Where | Checked by |
|---|---|---|
| Page (P1-P10, light/dark, Make It Yours, ? menu with Add Widget) | `sidekicks/split-bills/index.html` | `backend/test/split-bills-logic.test.ts` |
| Manifest, types (`split-bills.*`), agent block, 15 tools | `manifest.json`, `tools.js`, `agent-block.json` (equal to `manifest.agent`) | `backend/test/split-bills-tools.test.ts` |
| Widget `widget:balance` (small, medium, large; reads `split:summary`) | `SplitLogic.widgetRecords` | `backend/test/split-bills-widget.test.ts` |
| Repair agent | `runner/agents/split-bills.md`, `runner/lib/prompt.mjs`, `runner/lib/intel.mjs` | `backend/test/runner-split-bills-prompt.test.ts` |
| Shell `space.remove`, `open.link` | `SpaceSync.swift`, `OpenLinkRequests.swift`, dispatch in `HomeScreenWidgetSheet.swift`, `ShellServices.swift` | `shell/MidasTests/SplitShellRequestsTests.swift` |

Jess tools never open Messages or a payment app: an invite, leave, report or removal asked by
voice is a `pending:<id>` record the page carries out on its next open (shell requests fire only
from page writes).

Widget colours: the shell refuses a colour choice nested in a choice, so the amount is three
pieces (`if owed` green, `if owe` orange, `unless net` ink), one shown.
