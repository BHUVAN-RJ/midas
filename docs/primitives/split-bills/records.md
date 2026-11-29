# Records: Split Bills primitive

Record shapes a split Sidekick keeps through `store` (`shell/sdk/midas-store.js`). Each prefix is
a JSON Schema in the manifest's `types`; the shell stamps `$type` and refuses a record that does
not fit. Max 64 KB per record. A field with no value is left out, never `null`. Written
2026-11-28.

**Money is integer cents** (`amount: 1250` is $12.50). No floats anywhere, so every sum closes
to zero (D11). Currency is the group's (`USD` unless SB-EXP-09 is on).

**Shared or personal (locked 2026-11-28, `docs/SHARING.md` on agent/sharing).** Every shared
record is a key inside a space: `~<spaceId>/expense:<id>`, `~<spaceId>/payment:<id>`,
`~<spaceId>/confirm:<paymentId>`, `~<spaceId>/log:<id>`. The space's name is
`~<spaceId>/space:info` `{ name?, owner }` and its people are `~<spaceId>/person:<pid>`
`{ name, pay? }` (platform types; the server adds joinedAt, via, leftAt). Who I am:
`space:<spaceId>` `{ me, role }`, written by the shell. So **`group:` is retired**: a tab is a
space, its people are `person:` records, and the `group` field on expenses and payments is
dropped (the key prefix carries it). Every shared write carries `by` (my person id).
`settings:self`, `split:summary` and `widget:` stay personal (no `~`).

## 1. `group:<id>` (`split.group`): RETIRED 2026-11-28

Replaced by the space (`~sp/space:info`, `~sp/person:<pid>`). Kept below only for the fields that
move: `people[].pay` → `person:` `pay`; `simplify`, `defaultSplit`, `archivedAt` → on request,
as fields of `space:info` if ever picked.


| Field | Type | Meaning |
|---|---|---|
| `name` | string, required | "Flat 4B", "Tahoe Trip"; a pair group is named after the other person |
| `emoji` | string | SB-GRP-04 |
| `people` | `[{ id, name, me?, pay?, claim? }]`, required | Everyone in the tab. `id` is stable (expenses point at it). `me: true` on the owner's own entry. `pay` = `{ venmo?, cashapp?, paypal? }` handles (SB-PPL-05). `claim` = protocol state (SB-PPL-03): `{ status: none / invited / joined, via: text / link / midas, at }` |
| `simplify` | boolean | Suggested payments use the fewest transfers (SB-BAL-03). Default from settings, then fixed per group; a change is logged |
| `defaultSplit` | `{ mode, parts }` | The group's usual split (e.g. shares 2:1); free, unlike Splitwise (D13) |
| `archivedAt` | ISO time | SB-GRP-03; read-only, full history kept |
| `createdAt` | ISO time | |
| `currency` | ISO 4217 | Only with SB-EXP-09 |

Removing a person: allowed only at a zero balance with them (else "Settle First"); expenses keep
their `id` and name for history.

## 2. `expense:<id>` (`split.expense`)

| Field | Type | Meaning |
|---|---|---|
| `title` | string, required | "Groceries" |
| `amount` | integer cents, required, > 0 | Total |
| `date` | `YYYY-MM-DD`, required | |
| `paidBy` | person id, required | One payer. Several payers: `payers: { id: cents }` instead (SB-EXP-05), summing to `amount` |
| `split` | `{ mode, in, parts? }`, required | `mode` `equal` / `exact` / `shares` / `percent`. `in`: person ids in this expense (all by default, SB-EXP-02). `parts`: `{ id: number }`, cents for exact (must sum to `amount`), weights for shares, basis points for percent (must sum to 10000) |
| `owed` | `{ id: cents }`, required | Each person's share after the penny rule (SB-EXP-04). Written by the page at save, so every phone and the widget read the same numbers; sums to `amount` exactly |
| `items` | `[{ name, amount, in }]` | SB-EXP-06 receipt lines; tax/tip spread in proportion |
| `receipt` | file id | SB-EXP-06 photo |
| `category` | string | SB-EXP-08 |
| `note` | string | |
| `recurId` | string | `recur:` it came from (SB-EXP-07) |
| `by` | person id | Who entered it |
| `createdAt`, `editedAt` | ISO time | |
| `afterSettle` | boolean | Edited after a payment that brought a balance it touches to zero (SB-LOG-03) |
| `deletedAt` | ISO time | Undo window and history (SB-LOG-02); excluded from balances |

## 3. `payment:<id>` (`split.payment`)

| Field | Type | Meaning |
|---|---|---|
| `from`, `to` | person ids, required | `from` paid `to` |
| `amount` | integer cents, required, > 0 | Any amount: partial is normal (D6) |
| `date` | `YYYY-MM-DD`, required | |
| `how` | `venmo` / `cashapp` / `paypal` / `zelle` / `applecash` / `cash` / `other` | |
| `note` | string | |
| `expenses` | `[expense id]` | SB-PAY-03 only |
| `by`, `createdAt`, `deletedAt` | | As expenses |

## 3b. `confirm:<paymentId>` (`split.confirm`, locked P4)

`{ by, at, landed }`. Written only by the payment's `to` person (server rule, agent/sharing).
`landed: true` is Got It: the payment counts in balances. `landed: false` is Not Yet: the payment
does not count, the payer sees "Not Yet" on it and can pay again. A payment with no confirm is
waiting ("Waiting for Aman") and does not count. A payment the receiver records themself ("Got
Paid") is written with its confirm (`landed: true`) in the same change.

## 4. `log:<id>` (`split.log`, SB-LOG-01)

`{ group, at, by, action, target, before?, after? }`. `action`: `add` / `edit` / `delete` /
`restore` / `pay` / `person` / `simplify` / `archive`. `before` / `after` hold only the changed
fields. Append only; never edited.

## 5. `recur:<id>` (`split.recur`, on request, SB-EXP-07)

`{ group, title, amount?, paidBy, split, every: month / week, day, next, askAmount }`. On or after
`next` the page writes the expense (or asks the payer for the amount when `askAmount`, for
utilities).

## 6. `settings:self` (`split.settings`, SB-SET-01)

| Field | Values (basic first) | Block |
|---|---|---|
| `theme` | `auto`, `light`, `dark` | SB-SET-01 |
| `accent` | hex, basic `#1F8A5B` | SB-SET-01 |
| `textSize` | `m`, `s`, `l`, `xl` | SB-SET-01 |
| `home` | `groups`, `people` | SB-GRP-01 |
| `colors` | `true`, `false` | SB-BAL-01 (green owed to me, orange I owe) |
| `simplify` | `true`, `false` | SB-BAL-03 (default for new groups of 3+) |
| `split` | `equal`, `shares`, `exact`, `percent` | SB-EXP-03 default mode |
| `penny` | `payer`, `rotate` | SB-EXP-04 |
| `cents` | `true`, `false` | Show cents on whole amounts |
| `payApp` | `venmo`, `cashapp`, `paypal`, `none` | SB-PAY-02 first button |
| `me` | `{ name, pay }` | My name and handles, copied into new groups |

## 7. `widget:balance` (SB-OUT-01)

Written on open when `version` changes. Reads `{ record: 'split:summary' }`.

## 8. `split:summary` (`split.summary`)

`{ net, owedToMe, iOwe, tabs: [{ id, title, net }], at }`, cents. Rewritten by the page after
every change; the widget and Money Manager (cross-Sidekick read, shared brief) read it, so neither
recomputes balances.

## 9. Sharing requests (built on agent/sharing)

- Invite: `request:<id>` `{ kind: "space.invite", spaceId, personId, status: "pending" }`; the
  shell opens Messages; the outcome (`done` / `cancelled` / `failed`) lands in the same record.
- Leave / report: `{ kind: "space.leave", spaceId }`, `{ kind: "space.report", spaceId, reason }`.
- Invite tokens live on the server only; the page never sees one.
