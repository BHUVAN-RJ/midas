# Timer build: leftovers (2026-11-29)

Out-of-brief and follow-up items from the Timer Sidekick build (`sidekicks/timer/`, branch
`agent/study-timer` at 5555d7c, rebased on origin/main, not merged; all suites passed). Repair map:
`docs/primitives/study-timer/repair.md`. Build notes for the `create-sidekick` skill:
`docs/process-notes/study-timer.md`.

1. **`reads: ["todo.item"]` waits on the cross-Sidekick piece.** The deploy gate
   (`validateManifest`, `RECORD_TYPE_PATTERN`) refuses a `$type` in `reads`; cross-sidekick-f7 is
   widening it on `agent/cross-sidekick`. After that merges, add `"todo.item"` to
   `sidekicks/timer/manifest.json` `reads` (agreed: Timer's branch owns that line; the lead sequences
   the merges). Until then the shell refuses the read and Timer shows no To-Do rows.
2. **No Snooze on the end alert needs `agent/alarm`.** Timer writes `snoozeMinutes: 0` on
   `reminder:timer-<id>`; the fixed 9-minute Snooze shows until the alarm branch merges. Check on the
   phone after both merge.
3. **The five prototype picks are still the founder's** (`docs/mockups/study-timer-2026-11-28.html`):
   card A/B, midnight split, end alert banner/alarm, Pomodoro, stakes. Built with the proposed
   defaults; each is listed in `repair.md`.
4. **Pomodoro break buttons have no voice tool** (Start Break, Skip, Stop on the break screen).
   Breaks live in page memory only, so a tool cannot reach them. Founder rule 2026-11-28 "every action
   reachable by voice": needs a saved break record (a new optional type) to close. Founder's call.
5. **Lock Screen and Dynamic Island card:** shell gap (`docs/primitives/study-timer/shell/live-timer.md`).
   Not built.
6. **Done on a to-do timer under 10 seconds** ticks the to-do and saves no time ("Too Short · Done").
   Minor.
7. **Full-suite runs under load:** `repair-data-review-fixes`, `runner-publish-readback` and
   `repair-shield-runner` checks timed out at 5 s once each (2026-11-28); all pass alone and on rerun.
8. **Simulator launch flake:** the first shell run failed with `Mach error -308 (ipc/mig) server
   died` before any check ran; the next two runs passed (1306 checks).
9. **For the lead:** the Timer build state and the To-Do link go into `docs/PRODUCT.md` section 6
   (worktrees do not edit it).
