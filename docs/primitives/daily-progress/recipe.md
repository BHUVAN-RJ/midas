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

## 4. Built (2026-11-28)

Founder go 2026-11-28. Sidekick id `progress` (the deploy gate needs the `$type` prefix to be the
id), name "Daily Progress", tile Sage `#9CAF88` / `#5E6E52` dark (founder: "choose the basic
color"), symbol `chart.pie.fill`, `"primitive": "daily-progress"` so repair loads this folder.

| File | What |
|---|---|
| `sidekicks/progress/index.html` | one inline script: store helper, settings engine + catalogue, `ProgressLogic` (records in, ops out), `ProgressApp` (Today, Week, sheets) |
| `sidekicks/progress/tools.js` | `ProgressLogic` and the engine copied from the page; 15 tools: add_goal, log, complete, uncomplete, edit, delete, restore, move, carry_over, add_win, review, rest_day, today, week, set_setting |
| `sidekicks/progress/manifest.json` | types `goal:`, `day:`, `settings:`, `reminder:`; agent block; repair keep list; settings catalogue |
| `backend/test/progress-logic.test.ts`, `progress-tools.test.ts` | checklist items 1-16 as checks |
| `docs/primitives/daily-progress/page-check.cjs` | headless Chromium run of the real page against a stand-in shell (with and without the read); item 17 and every Make It Yours option clicked |

Changes from the prototype: every option is a catalogue entry (one path for page, jess, repair);
`accent` is `accent.colour`; `todoLink` added (founder 2026-11-28: read To-Do); the review chip
shows after 17:00, the Yesterday button before 12:00; the widget lists the day's goals read only
(no tick, so the ring never disagrees with the page). Not built yet: the shell's `read` op
(`shell/cross-sidekick-read.md`): until it ships, no To-Do rows and no Timer chips, time goals by
hand.

**Open at merge (2026-11-29; lead midas-5d owns, agreed in chat):**
- Branch `agent/daily-progress` at 84573fe, built, not merged. Lead: "Leave reads [] for now ...
  Stop here, no merge."
- Merge after `agent/cross-sidekick` (316951b widened the deploy gate's `reads` to `$type` names).
  Then `sidekicks/progress/manifest.json` `reads` goes `[]` → `["todo.item","timer.session",
  "timer.track"]`, and the pin `expect(manifest.reads).toEqual([])` in
  `backend/test/progress-tools.test.ts` changes through test-guardian (decision: founder
  2026-11-28, Daily Progress reads To-Do and the Timer; recorded on `docs/classic-round-2026-11-28`).
- Full backend suite at 84573fe: 2042-2044 of 2044 per run; a different WebKit/runner test timed
  out each run (load average ~316); each failing file passed alone. Lead re-runs at merge.
  `scripts/test-all.sh` (Swift suites) not run on this branch; no phone or simulator try yet.
