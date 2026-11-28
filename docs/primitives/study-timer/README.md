# Study / focus timer primitive

The building docs for timer Sidekicks (classic Sidekicks round, founder, 2026-11-28): a per-task
timer, a countdown ("spend 1 hour on this"), a stopwatch, time spent per task, goals. Daily
progress is a separate Sidekick that reads these records (`daily-progress` agent).

A **primitive** is everything an agent, or later the generator, needs to build any timer Sidekick
without researching the category again:

1. **Page blocks** (`blocks/`): every pattern from the research, tagged **core** or **on request**.
2. **Records** (`records.md`): `track:`, `session:`, `settings:self`, the end `reminder:`, the
   widget mirrors; shape agreed with daily-progress.
3. **Recipe** (`recipe.md`): the basic preset, presets, build order, agent tools.
4. **Completeness** (`checklist.md`): group D's 58 items mapped to blocks and tests.
5. **Shell briefs** (`shell/`): native pieces the shell lacks, not built.
6. **Make it yours**: every variation is a field of `settings:self`, changed on the page.

Prototype (clickable, every option live): `docs/mockups/study-timer-2026-11-28.html`.

Research (midas-intel `docs/research/study-timer/`): `ANALYSIS.md`, `group-a-apps.md` (24 apps,
31-pattern table), `group-b-loves.md`, `group-c-hates.md` (8,309 App Store reviews), `group-d-platform.md`
(iOS facts, checklist 1–58).

Rules: `docs/WRITING.md`, `docs/NOTIFICATIONS.md`, `docs/WIDGETS.md`, `docs/PRODUCT.md` §5 (one
HTML page, records through `store`, ≤ 64 KB per record, no localStorage/IndexedDB). Block template:
`docs/primitives/daily-planner/README.md`, IDs `ST-XXX-NN`.

## Block index

| File | IDs | Patterns |
|---|---|---|
| `blocks/run.md` | ST-RUN-01..06 | one-tap start, running face/pause/stop, zero and overtime, pomodoro, several timers, +5 |
| `blocks/tracks.md` | ST-TRACK-01..03, ST-GOAL-01..04 | tracks with today's time, add/edit, priority; goal per track, day goal, streak, estimate vs actual |
| `blocks/history.md` | ST-STAT-01..03, ST-EDIT-01..04 | Today, Week, month; edit, add after the fact, forgot to stop, delete + Undo |
| `blocks/outside.md` | ST-OUT-01..05 | end alert, Lock Screen card, widget blueprint, controls/Siri, keep screen on |
| `blocks/look.md` | ST-LOOK, ST-NAV, ST-SET | theme, face, home, Make It Yours, presets, first open |
| `blocks/extras.md` | ST-X-01..14 | everything on request, and the never list |

## The pick (first version, proposal; the founder edits it)

Core: one-tap start with length chips (no task needed) · countdown, stopwatch, pomodoro as modes ·
pause / stop with Undo, no end screens · overtime counts real time · +5 · tracks with today's time
and a day/week goal ring · Today and Week · edit, add after the fact, forgot-to-stop, delete with
Undo · end alert (banner or alarm) · Lock Screen card (shell) · widget · Make It Yours + presets.

Removed because people leave over them (group C): paywalls and ads, reward/confirm screens after
Stop, questionnaires, forced task pick, forced blocking, punishment on background, streak nags,
fixed 25/5.

## Shell briefs

| Brief | Status |
|---|---|
| `shell/live-timer.md` | new, shared (recipes, alarm, daily-planner): extends daily-planner's `activity:` record |
| `shell/timer-controls.md` | new, shared: widget start, count-up `timer` piece, Control Center, Siri |
| recipes `shell/keep-awake.md` | reused (ST-OUT-05) |
| daily-progress `shell/cross-sidekick-read.md` | reused: daily-progress reads `session:` / `track:` |
| alarm `shell/alarm-gaps.md` gaps 1, 2 | reused: AlarmKit fallback visibility, snooze |

## Status

Docs and a prototype. Nothing is built until the founder says build. Written 2026-11-28.
