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

### SB-OUT-04 Agent tools (locked 2026-11-28, founder: "Jess also able to add and control stuff")

The full block, ready to paste into `manifest.json` → `agent`: **`../agent-block.json`** (15 tools,
21 voice examples, rules, "not for"). `tools.js` reuses the page's own functions; `context()`
gives jess the people's names, the tabs (name or people) and my net with each, so names resolve.

| Tool | Says | Page action |
|---|---|---|
| `split.add_expense` | "I paid 42 for dinner with Sam and Priya", "split the Uber three ways, 36", "Aman paid 24 for gas" | the line |
| `split.edit_expense` | "make the dinner 48 not 42", "Priya wasn't in the Uber" | edit sheet |
| `split.delete_expense` | "delete the gas" | × on a row |
| `split.balances` | "how much does Sam owe me", "why do I owe Aman 30" | open person / tab |
| `split.pay` | "I paid Aman back on Venmo", "settle up with Priya" (waits for their Got It) | Settle |
| `split.got_paid` | "Sam paid me back 20" | Got Paid |
| `split.confirm_payment` | "got Aman's money" | Got It |
| `split.decline_payment` | "Aman's payment hasn't come yet" | Not Yet |
| `split.add_people` | "add Maya to the Tahoe trip" | Add |
| `split.invite` | "invite Maya" (opens Messages; she taps Send) | Invite |
| `split.remove_person` | "take Sam off the Tahoe trip" | (owner, zero balance) |
| `split.name_tab` | "call this one Tahoe Trip" | rename |
| `split.leave` | "leave the Tahoe trip" (report: true to report) | Leave / Report |
| `split.undo` | "undo that" | Undo toast |
| `split.set_setting` | "show dark mode" | Make It Yours |

Rules: tools never move money; the person paid confirms; "not for" personal spending (Money).
Tests (at build): each example routes to its tool with the right input (jess route fixtures), and
each tool's result equals the page action's.
