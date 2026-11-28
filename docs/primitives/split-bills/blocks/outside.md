# Outside (SB-OUT)

How Split reaches the person outside its page.

| ID | Name | Tag | Default |
|---|---|---|---|
| SB-OUT-01 | Widget | core (every Sidekick ships one) | small |
| SB-OUT-02 | Notifications | with protocol B / C only | off |
| SB-OUT-03 | Receipt from the share sheet | on request | — |
| SB-OUT-04 | Agent tools | core (CLAUDE.md) | — |

---

### SB-OUT-01 Widget (blueprint)

One glance answers: **am I owed or do I owe, and how much?**

| Size | Shows | Taps |
|---|---|---|
| small (required) | "Owed" / "You Owe" label, net 28 pt coloured, "3 groups" | opens Split |
| medium | net on the left; top 3 people rows "Aman · owes you $40.00" | row opens Split at that group |
| large | none | — |

| State | Shows |
|---|---|
| Empty | "Split" and "$0.00", grey |
| Settled | "Settled" grey, ✓ |
| Midnight | nothing changes (not a day-based Sidekick) |

Records read: `{ record: 'split:summary' }`. Colours: owed `{ light: '#1F8A5B', dark: '#3DD68C' }`,
owe `{ light: '#D9622B', dark: '#FF8A4C' }`. One widget. No gaps found against `docs/WIDGETS.md`
sources (`record` source exists).

### SB-OUT-02 Notifications

With A: none (nothing changes unless I change it). With B / C: "Priya added Groceries · you owe
$14.00" to members with Midas, server push (APNs exists, fan-out does not: people-protocol brief).
Never promotional, never nags on old balances (D10).

### SB-OUT-03 Receipt from the share sheet

On request. Shared brief `docs/primitives/recipes/shell/share-to-sidekick.md` (image support
added on agent/recipes 3335eab). The manifest declares `accepts: ["image"]`; the shell stores the
image in R2 like `putFile` (max 20 MB) and writes one `share:<id>` record per image with
`image: "file:<id>"`. The page reads it, opens Add Expense with the photo attached (the expense's
`receipt` = that file id, SB-EXP-06), then deletes the `share:` record.

### SB-OUT-04 Agent tools

Every page action is a tool (`manifest.json` agent block, `tools.js`):

| Tool | Input | Does |
|---|---|---|
| `split.add_expense` | group, title, amount, paidBy?, in?, mode?, parts?, date? | SB-EXP-01 ("put $60 dinner on Tahoe, split with Aman and Priya") |
| `split.edit_expense` | id, fields | SB-EXP-01 edit |
| `split.delete_expense` | id | SB-LOG-02 |
| `split.restore` | id | SB-LOG-02 |
| `split.record_payment` | group, from, to, amount, how?, note? | SB-PAY-01 |
| `split.balances` | group? person? | SB-BAL-01/02 ("how much does Aman owe me?") |
| `split.settle_plan` | group | SB-BAL-03 |
| `split.add_group` | name, people[] | SB-GRP-01 |
| `split.add_person` | group, name, pay? | SB-PPL-01 |
| `split.archive_group` | group | SB-GRP-03 |
| `split.set_setting` | field, value | SB-SET-01 |
| `split.invite` | group, person? | SB-PPL-03 (shape depends on A / B / C) |

Rules: "not for" moving money; "not for" personal spending (Money Manager).
