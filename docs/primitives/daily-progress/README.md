# Daily progress primitive

The building docs for daily progress / goals Sidekicks (classic Sidekicks round, founder,
2026-11-28): what I set out to do today, how far I got, streaks, day and week review. A separate
Sidekick from the study timer (founder decision); it reads the timer's records when present.

A **primitive** is everything an agent, or later the generator, needs to build any daily progress
Sidekick without researching the category again (same shape as `docs/primitives/todo/`):

1. **Blocks** (`blocks/`): every pattern from the research, tagged **core** or **on request**.
2. **Records** (`records.md`): `goal:`, `day:`, `settings:self`, `reminder:review`; the timer's
   `session:` / `track:` read only.
3. **Recipe** (`recipe.md`): the default preset and the build order.
4. **Completeness** (`checklist.md`).
5. **Shell briefs** (`shell/`): native pieces the shell lacks. Not approved to build.

Prototype (clickable, every option live): `docs/mockups/daily-progress-2026-11-28.html`.

Research (midas-intel `docs/research/daily-progress/`): `ANALYSIS.md` (synthesis and the pick),
`group-a-daily-goals-apps.md`, `group-b-streaks-progress-review.md`, `group-c-user-voice.md`.

Rules: `docs/WRITING.md`, `docs/NOTIFICATIONS.md`, `docs/WIDGETS.md`, `docs/PRODUCT.md` §5. Inside
a Sidekick the shell palette of `docs/DESIGN.md` does not apply.

## Block index

| File | ID | Patterns |
|---|---|---|
| `blocks/goals.md` | PG-GOAL | 01 list + cap, 02 one-line add, 03 kinds (tick/amount/time), 04 log, 05 edit/delete/undo, 06 reorder, 07 priority (OR), 08 long goals + pace (OR) |
| `blocks/day.md` | PG-DAY | 01 ring/bar/dots, 02 when a day counts, 03 all done, 04 unfinished (ask/carry/drop), 05 log yesterday, 06 add a win, 07 plan tomorrow (OR) |
| `blocks/streak.md` | PG-STK | 01 quiet count, 02 rest days, 03 no break alert + best + history, 04 freeze (OR), 05 repair (OR), 06 weekly quota (OR), 07 pause (OR) |
| `blocks/review.md` | PG-REV | 01 evening sheet, 02 emoji, 03 note, 04 week, 05 history grid, 06 year in pixels (OR), 07 mood trends (OR), 08 export (OR) |
| `blocks/sources.md` | PG-SRC | 01 study timer, 02 Apple Health (OR), 03 To-Do count (OR) |
| `blocks/outside.md` | PG-OUT | 01 evening reminder, 02 morning prompt (OR), 03 widget, 04 jess tools, 05 Live Activity (OR), 06 share (OR) |
| `blocks/settings.md` | PG-SET | 01 Make It Yours, 02 first open, 03 navigation, 04 look, 05 look presets (OR) |
| `shell/cross-sidekick-read.md` | — | `reads` + consent (shared with recipes and grocery) |
| `shell/health-progress.md` | — | HealthKit as auto progress (on request) |

OR = on request. Core: its absence is a leave reason in group C, or nearly every app has it.
Proposal; the founder edits it.

## Status

Docs and a prototype. No Sidekick code until the founder says build. Written 2026-11-28.
