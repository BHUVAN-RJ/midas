# Groups (SB-GRP)

> **Superseded 2026-11-28 (README "Locked picks" P2):** no groups and no group screen. A shared
> tab is made by the people named in the line; the word "group" never shows. Below is history.

A group is one running tab: a flat, a trip, or two people. Research: ANALYSIS §1 (L1, L2), §3.

| ID | Name | Tag | Default |
|---|---|---|---|
| SB-GRP-01 | Home: groups with my net | core | `home: groups` |
| SB-GRP-02 | Pair is a group of two | core | always |
| SB-GRP-03 | Archive a finished group | core | manual |
| SB-GRP-04 | Group icon | on request | none (first letter) |

---

### SB-GRP-01 Home: groups with my net

**Tag:** core. **Variations:** `groups` (Splitwise Groups tab, Tricount, Splid: list of tabs);
`people` (Splitwise Friends tab: one row per person, net across groups).
**Default variation:** `groups`.

**What it is.** The first screen. A big overall line ("You're owed $84.20") and one row per group
with my net in it.

**Anatomy.** Large title "Split" 34 pt bold. Summary card: overall net 28 pt semibold, coloured
(green `#1F8A5B` owed to me, orange `#D9622B` I owe, `--ink-2` settled), under it "Owed $120.00 ·
Owe $35.80" 15 pt `--ink-2`. Rows 64 pt: group initial or emoji in a 40 pt rounded square, name 17
pt, people count 13 pt `--ink-2`, net right-aligned 15 pt semibold with "owed" / "owe" 12 pt above.
Floating + 56 pt (adds an expense; asks the group if more than one is open). "Past" section for
archived groups, collapsed.

**States.** Empty: "No Groups" + "New Group". All settled: net shows "Settled", grey. One group:
opens straight into it? No: the list stays, so a second group is one tap away (consistency).

**Interactions.** Tap row: group screen (SB-BAL). Long press: Archive, Rename. + : add expense
sheet (SB-EXP-01). "New Group": name + people (SB-PPL-01).

**Words.** "Split", "You're Owed $84.20", "You Owe $12.00", "Settled", "Owed $120.00 · Owe $35.80",
"New Group", "No Groups", "Past", "owed", "owe".

**Data.** `group:*`, `split:summary`.

**Needs.** Page alone.

**Edge cases.** Net sums of many groups stay exact (cents). Archived groups excluded from the
overall net only when settled; an archived group with money left shows in the main list.

**Tests.** Given two groups +$10.00 and -$4.50, the summary reads "You're Owed $5.50". Given all
expenses deleted, the summary reads "Settled".

**Evidence.** L2 running tab; Splitwise / Tricount / Splid home screens (apps-love-hate §1).

### SB-GRP-02 Pair is a group of two

**Tag:** core. **What it is.** "Me and Aman" is a group with two people, named after Aman. No
separate Friends model (Splitwise's two models confuse: D3). With `home: people`, pair groups and
group balances fold into one row per person.

**Tests.** Given a pair group and a 3-person group both with Aman, `home: people` shows one Aman
row with the sum.

### SB-GRP-03 Archive a finished group

**Tag:** core (D8: "when I hit settle up all the transactions went away"). Settle never deletes.
Archive moves the group to "Past", read-only, full history. Unarchive any time. A group with money
left asks "Archive With $12.00 Open?" / "Archive".

**Tests.** Given an archived group, adding an expense is not offered; its history still opens.

### SB-GRP-04 Group icon

**Tag:** on request. An emoji on the group tile. Not auto-picked.
