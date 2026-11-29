# Settle (SB-PAY)

> **Locked 2026-11-28 (P4):** the payer's `payment:` waits until the person paid taps Got It
> (`confirm:<payment>`, `landed: true`) or Not Yet (`landed: false`). See `records.md` 3b.

Paying back. Research: D2 (payment plumbing), D6 (partial, notes); apps-love-hate §2 (link
formats; Splitwise Pay steering is a top hate: 25 + 19 reviews).

| ID | Name | Tag | Default |
|---|---|---|---|
| SB-PAY-01 | Record a payment | core | — |
| SB-PAY-02 | Pay links out | core (needs shell) | `payApp: venmo` |
| SB-PAY-03 | Tie a payment to expenses | on request | — |
| SB-PAY-04 | Remind to pay | on request (needs protocol B or C) | — |

---

### SB-PAY-01 Record a payment

**Tag:** core. From Settle Up (a suggested row) or a person's sheet: "Record Payment" sheet with
from → to (prefilled), amount (prefilled with the full sum, editable: partial is normal), "How"
chips (Venmo, Cash App, PayPal, Zelle, Apple Cash, Cash, Other), note, date. Save writes
`payment:` and a toast "Recorded $28.00" with Undo. Never moves money; Midas holds none.

**Words.** "Settle Up", "Record Payment", "How", "Note", "Recorded $28.00", "Undo".

**Tests.** Partial $10.00 of $28.00 leaves "owes you $18.00". Payment larger than the debt flips
the direction (allowed, shown).

### SB-PAY-02 Pay links out

**Tag:** core, needs `shell/open-pay-links.md` (the shell cancels every navigation off the
Sidekick: `SidekickNavigationGuard`). On a suggested row where I am the payer and the other
person has a handle: a button with the app name ("Venmo $28.00"). Opens
`https://venmo.com/<user>?txn=pay&amount=28.00&note=<group>` (Cash App
`https://cash.app/$<tag>/28.00`, PayPal `https://paypal.me/<name>/28.00`). On return the page
asks "Paid Priya $28.00?" / "Record" / "Not Yet" (no app reports back). Zelle and Apple Cash have
no link: "Record" only.

**Tests.** Link built with amount in dollars with two decimals and URL-encoded note. Returning
without "Record" writes nothing.

### SB-PAY-03 Tie a payment to expenses

**Tag:** on request (D6 "pay my share of this one"). A payment lists the expenses it covers; they
show "Paid" ticks.

### SB-PAY-04 Remind to pay

**Tag:** on request. Only with protocol B or C (the other person must be reachable). From the
person owed, at most once a week per person, never promotional (D10). With A, "Remind" opens the
text share (shared brief) with the balance.
