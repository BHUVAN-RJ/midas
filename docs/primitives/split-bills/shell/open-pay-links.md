# Shell brief: open payment apps from a Sidekick

**Status:** draft, 2026-11-28, not built.

Today `SidekickNavigationGuard` (`shell/Midas/SidekickWebViewFactory.swift`) cancels every
navigation off the Sidekick's origin, so a Venmo link does nothing.

- Page writes `request:<id>` `{ kind: "open.link", url, status: "pending" }`.
- Shell opens it with `UIApplication.shared.open` only when the host is on an allowlist:
  `venmo.com`, `cash.app`, `paypal.me` (and `venmo://` if the founder wants the app scheme).
  Anything else: `status: "refused"`.
- Sets `status: "opened"`; when the app returns to the foreground the page sees it and asks
  "Paid Priya $28.00?" (no payment app reports back: apps-love-hate §2).
- Link formats (apps-love-hate §2): `https://venmo.com/<user>?txn=pay&amount=28.00&note=…`,
  `https://cash.app/$<tag>/28.00`, `https://paypal.me/<name>/28.00`. Pre-fill in the Venmo and
  Cash App apps is unverified in 2026.

Could later be one generic "open link" brief for any Sidekick (with its own allowlist in the
manifest); tell the lead.

Tests: allowlisted host opens; other host refused; status written once.
