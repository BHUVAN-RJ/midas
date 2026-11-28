# Brief: keep the screen on for a Sidekick (shell) — not built

For RC-COOK-02. Generic: any Sidekick that is read hands-free (recipes cook view, a study or
workout timer, a scoreboard). Written 2026-11-28. Not approved to build.

## Problem

iOS dims and locks the screen after the Auto-Lock time. `navigator.wakeLock` may resolve inside a
third-party WKWebView without keeping the screen on: WebKit's hook is a private UIDelegate SPI and
WebKit stopped setting `idleTimerDisabled` itself (WebKit bugs 254545, 259706; midas-intel
`docs/research/recipes/TECH.md` 6). Needs a device test first; if it works, this brief is
unnecessary.

## Shape (no message bridge, guideline 4.7.2)

- The page writes `request:<id>` `{ kind: "screen.keep-awake", on: true }` (and `on: false`).
- The shell sets `UIApplication.shared.isIdleTimerDisabled = true` while that Sidekick is the
  one in front and the latest request says `on`; clears it when the Sidekick closes, the app goes
  to the background, or after 2 hours; sets `status: "done"`.
- Nothing shown to the person.

## Tests

On → idle timer disabled; Sidekick closed → enabled; background → enabled; 2 h → enabled; another
Sidekick's request does not keep this one awake.
