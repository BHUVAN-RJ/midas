# Recipe: building a daily progress Sidekick

Written 2026-11-28. Clickable reference: `docs/mockups/daily-progress-2026-11-28.html`; when a
block and the prototype disagree, the founder decides.

## 1. Parts

| Part | Where |
|---|---|
| One HTML page, inline script and style, `midas-store.js` pasted in | `docs/PRODUCT.md` §5 |
| Manifest: `types` for `goal:`, `day:`, `settings:self`, `reminder:`; `reads: ["timer.session", "timer.track"]` | `records.md` |
| Agent block + `tools.js`, 14 tools | `blocks/outside.md` PG-OUT-04 |
| Widget record `widget:today` | `blocks/outside.md` PG-OUT-03 |
| Repair agent `runner/agents/daily-progress.md` | as To-Do |
| Words | `docs/WRITING.md` |

## 2. Default preset

Founder picks 2026-11-28: "Unfinished is ask, log yesterday"; streaks hidden; YC orange ("color is subjective"); no emojis in the Week section; fewest taps possible; "daily progress looks good, you can start implementing it".

`settings:self`: cap 3, counts one, unfinished ask, visual ring, streak hide, restDays none, log
yesterday on, review on at 21:00, celebrate quiet, timer link on, theme auto, accent `#F26522`.
Name "Daily Progress" [U], tile Sage `#9CAF88`.

## 3. Build order

Each step ends with its checks passing and the whole suite re-run (`scripts/test-all.sh`).

1. Records and schemas; day strings never through UTC; `day:` rebuilt from `goal:` on open,
   back-fill 14 days.
2. Today: list, cap, add with word reading, kinds, logging, undo, reorder (PG-GOAL-01..06).
3. Day: ring, counts rule, all done, unfinished ask/carry/drop, log yesterday, wins (PG-DAY-01..06).
4. Streak: quiet count, rest days, no break alert, best (PG-STK-01..03).
5. Review sheet, week, history grid (PG-REV-01..05).
6. Evening reminder with `listen` (PG-OUT-01).
7. Widget small + medium, light and dark renders (PG-OUT-03).
8. jess tools, each with its check (PG-OUT-04).
9. Timer link once `shell/cross-sidekick-read.md` is built (PG-SRC-01); before that, time goals
   by hand and the "Use Study Timer" chip hidden.
10. Completeness pass against `checklist.md`.
