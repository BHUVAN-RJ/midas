# Block: outside the page

| Piece | How | Needs |
|---|---|---|
| Haptics | `request:<id>` `{ kind: "haptics.play", pattern, status: "pending" }` for the whole run from the current point (start, resume, Next); `{ kind: "haptics.stop" }` on pause, Stop, leaving. Finished ones are cleared on open. Sent only when `{ op: "shell" }` lists `haptics.play`. | platform-shell's Core Haptics player (staging round contract) |
| Sound | Web Audio sine tone per step, volume low, `sound.mode` = tones; muted by the Ring/Silent switch | nothing |
| Screen on | `navigator.wakeLock` during an exercise; may resolve without effect in WKWebView (WebKit bugs 254545, 259706) | shell keep-awake (not built) for a guarantee |
| Widget | `widget:main`: small and medium, Stone colours light and dark, the exercise Start begins, its length, a Start button (`{ open: true }`). No route into the exercise: `open.start` = last makes the page start it on open | shell launch context (G4) for a per-widget route |
| Voice | tools `grounding.start` (writes `start:self`), `log`, `rate`, `remove`, `set_setting` | jess opening the Sidekick after `start` (router) |
| Lock | "?" menu: Lock with Face ID / Unlock, `request:<id>` `{ kind: "sidekick.lock", locked }`; shown only when `{ op: "shell" }` lists `sidekick.lock`; state from its `locked` field. Read-only in the agent block, no tool | platform-shell |
| Offline | no page change: the shell keeps the last good bundle (platform-shell) | platform-shell |
| Practice reminders | not built (off by default per G22); would be `reminder:` records through the notification engine | — |
| Lock Screen widget, Control Center, Action button, Watch, Apple Health, trusted-person call | not built; shell pieces missing (ANALYSIS.md section 4); Control Center start ruled out by the founder (2026-12-18) | shell |
