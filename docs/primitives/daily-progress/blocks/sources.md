# Automatic progress (PG-SRC)

Sources: group-a finding 4 (no app reads another app's timer); group-b 3.8; group-c §12 (137
mentions, "reduces the friction"). Written 2026-11-28.

| ID | Name | Tag | Default |
|---|---|---|---|
| PG-SRC-01 | Time goals from the study timer | core | `timerLink: true` |
| PG-SRC-02 | Apple Health (steps, workouts, mindful minutes) | on request | — |
| PG-SRC-03 | To-Do: count of to-dos done today as a goal | on request | — |

### PG-SRC-01 Time goals from the study timer

**What it is.** A `time` goal with `trackId` fills itself from the timer's `session:` records
(`../records.md` §5). In the add field, each timer track with `goalPer: day` shows as a chip
("Physics 2h"); one tap adds it as today's goal. A running session shows live on the goal's chip
with a pulsing dot. Week view sums timer minutes.
**States.**
- Timer not installed (no `timer.track` records): no chips, time goals are by hand. Nothing says
  the timer is missing.
- Timer installed, not yet allowed: one chip "Use Study Timer" in the add field; tapping makes
  the shell show its consent sheet (`../shell/cross-sidekick-read.md`).
- Allowed then revoked: linked goals show their last minutes and fall back to by hand.
**Needs.** Shell lacks it: `../shell/cross-sidekick-read.md`.
**Tests.** Sessions 50 + 70 min on the goal's track and day → 120; a session with `deletedAt` or
no `durationSec` is skipped; a running session adds live minutes on screen and is not saved.

### PG-SRC-02 Apple Health (on request)

Streaks completes goals from 80+ Health types. Needs a shell request-record reader for HealthKit:
`../shell/health-progress.md`. Screen Time minutes cannot be read by any third-party app
(group-b 3.8).

### PG-SRC-03 To-Do count (on request)

A goal "Finish 5 to-dos" filled from `todo.item` records done today. Same read path
(`reads: ["todo.item"]`).
