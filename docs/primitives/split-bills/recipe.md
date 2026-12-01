# Recipe: building a Split Bills Sidekick

Written 2026-11-28; picks locked the same day (README "Locked picks"). Clickable reference:
`docs/mockups/split-bills-people-2026-11-28.html`. When a block
and the prototype disagree, the founder decides.

## 1. Parts

| Part | Where |
|---|---|
| One HTML page, `midas-store.js` pasted in | PRODUCT.md section 5 |
| Records `~sp/expense:`, `~sp/payment:`, `~sp/confirm:`, `~sp/log:` (+ platform `space:info`, `person:`), `split:summary`, `settings:self`, `widget:balance` | `records.md` |
| Agent block + `tools.js` (15 tools) | `agent-block.json`, `blocks/outside.md` SB-OUT-04 |
| Widget | `blocks/outside.md` SB-OUT-01 |
| Sharing | built on agent/sharing (`docs/SHARING.md`); still needed: `shell/open-pay-links.md` |
| Words | `docs/WRITING.md` |

## 2. Basic preset (default, locked 2026-11-28)

Home: hero net, Got It cards, People rows (one per tab: faces, name or people, last expense, my net).
Bottom: the one line + mic. Tab screen: faces with Invite / Add, Balances (Settle, Got Paid,
Waiting for, Settled), Activity with delete. Paid by me, equal, penny rule payer. Settle sheet:
Venmo, Cash App, Paid Another Way. Undo toasts. Light; dark auto. Tile Turquoise `#30D5C8`.

On request (off): simplify across a tab, percent / shares / exact from the line, several payers,
items and receipt photo, recurring bills, category, currencies, remind to pay, search, export,
archive, tab icon.

## 3. Build order (each step: tests pass, whole suite re-run)

1. Money maths: cents, equal / parts, penny rule, nets, confirmed payments only. Pure functions,
   tested first (sum of nets = 0 over random data).
2. The line parser (title, amount, people, payer, "N ways", new names), tested on the agent
   examples.
3. Records and manifest types (`~sp/` keys, `confirm:`).
4. Home (hero, Got It cards, People rows), tab screen, the line + chips.
5. Settle sheet, Got It / Not Yet, Got Paid, Waiting for.
6. Activity, delete, Undo toasts.
7. Sharing wiring on the built protocol (agent/sharing): new tab on new people, Invite, Add People.
8. Agent block (`agent-block.json`) + `tools.js` reusing the page's functions, with tests.
9. Widget (`split:summary`, `widget:balance`).
10. Completeness pass (`checklist.md`).
