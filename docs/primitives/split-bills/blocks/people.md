# People (SB-PPL)

> **Decided 2026-11-28 (P5):** personal invites through Messages, no link on screen, web page for
> people without Midas; built as the general sharing protocol (agent/sharing `docs/SHARING.md`).
> Options A/B/C below are history.

Who is in a tab, and how they get in. Research: midas-intel `docs/research/split-bills/adding-people.md`
(patterns, complaints, iOS mechanisms, guideline text); ANALYSIS §4; D9 ("one friend won't install").

The protocol (SB-PPL-03) is **one for every Sidekick**, not one per app (lead, 2026-11-28): a
shared grocery list (`docs/primitives/grocery/blocks/more.md` GR-SHARE) follows it too. The
platform side is `../shell/people-protocol.md`.

| ID | Name | Tag | Default |
|---|---|---|---|
| SB-PPL-01 | Add by name | core | — |
| SB-PPL-02 | Me | core | from `settings.me` |
| SB-PPL-03 | People protocol: A / B / C | **founder decides** | — |
| SB-PPL-04 | Pick from Contacts | on request | — |
| SB-PPL-05 | Pay handles | core | — |

---

### SB-PPL-01 Add by name

**Tag:** core (every protocol starts here). "New Group" and the group's "People" row: a name
field and "Add". Each name is a person with an id; expenses can use them at once, before anyone
joins (placeholder: debts tracked before the friend joins, adding-people §5 pattern 2). Rename
any time; remove only at zero balance.

**Words.** "People", "Add Person", "Name", "Add", "Remove", "Settle First".

**Tests.** Given a new name, an expense can include them before any invite.

### SB-PPL-02 Me

**Tag:** core. My own entry (`me: true`), named from `settings.me.name` ("You" on screen in rows
from my side: "You paid", "You owe Priya").

### SB-PPL-03 People protocol (founder decides)

Three options, drawn side by side in the prototype ("People" tab, with what the friend sees).
The same three apply to any shared Sidekick.

| | A. Text them | B. One group link | C. Personal links |
|---|---|---|---|
| Like | Tabsy, Splid single phone | Tricount, Spliit, Splid code | Splitwise placeholder + claim, Partiful |
| Friend needs Midas | No | No (web page) / Yes for live | No (web page) / Yes for live |
| Friend can add | No | Yes | Yes |
| Who they are | — (names only) | They pick their name, no check | Their own link claims their name |
| Wrong person gets in | — | Anyone with the link, full edit | Only the holder of that one link |
| Stop access | — | New link for everyone | Per person |
| Live updates, push | No | Midas members | Midas members |
| Grocery list fit | List sent as text | Household link on the fridge | Each person their own link |
| Built today | Share-out brief only | Server: spaces, guest page, link | Server: spaces, guest page, per-person links, claim |
| 4.7.1 report / block | Not needed (nothing shared) | Needed | Needed, per person |
| PRODUCT.md "no public URL" | Fits | Secret link to a page: decide | Secret link per person: decide |

Evidence: B and C answer the top people complaint (D9; "No signups. No emails.", Splid
2026-06-09); B's risk is "link = full access" (Spliit model); A is what Tabsy's users praise ("once
the breakdown is right in iMessage or WhatsApp, people just pay").

### SB-PPL-04 Pick from Contacts

**Tag:** on request. System contact picker only (guideline 5.1.1(iii): no full Contacts access);
fills the name. Needs a shell request (`contacts.pick`); not briefed until picked.

### SB-PPL-05 Pay handles

**Tag:** core (for SB-PAY-02). Per person: Venmo, Cash App, PayPal handle. Typed by me for others,
or by the person themself under B / C.
