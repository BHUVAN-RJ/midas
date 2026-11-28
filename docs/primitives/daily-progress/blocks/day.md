# The day: progress, when it counts, all done, day end (PG-DAY)

Sources: group-a findings 1 and 3, P4-P6, P9, P21, P29; group-b 3.2, 3.5, 3.6, §4 choices;
group-c §2, §5, §15. Written 2026-11-28. [U] = proposal.

| ID | Name | Tag | Default |
|---|---|---|---|
| PG-DAY-01 | Day progress visual | core | `visual: ring` |
| PG-DAY-02 | When a day counts | core | `counts: one` |
| PG-DAY-03 | All done moment | core | `celebrate: quiet` |
| PG-DAY-04 | Unfinished goals at day end | core | `unfinished: ask` |
| PG-DAY-05 | Log yesterday | core | `logYesterday: true` |
| PG-DAY-06 | Add a win (unplanned done) | core | in the review and the long-press of the add field |
| PG-DAY-07 | Plan tomorrow tonight | on request | — |

---

### PG-DAY-01 Day progress visual

**Variations:** `ring` (Fitness, Todoist pie, Toggl) with partial credit as the fill and "2/3" in
the middle; `bar` (Notion, Habitify); `dots`, one per goal, part-filled (Streaks circles).
**Default:** ring. Fill = `pct` (mean of each goal's min(value/target, 1)); the number is goals
done of planned ("2/3"), so partial shows in the fill and never in the count.

**Tests.** Goals tick done, amount 10/20, tick open → "1/3", fill 50%.

### PG-DAY-02 When a day counts

**Why core:** the bar height decides streak survival (group-b finding 2: one lesson → 40%+ more
at 7 days [S]).
**Variations:** `one` goal done (Duolingo bar); `half` of planned; `all` (Streaks, Habitify
"Complete"). A rest day counts. A day with no goals that is not a rest day does not count
(same as the shell's streak source: no record breaks).
**Default:** one.

**Tests.** counts `half`, 3 planned, 1 done → met 0; 2 done → met 1. counts `one`, a win only →
met 1.

### PG-DAY-03 All done moment

**Variations:** `quiet` (ring closes, the screen's accent washes once, 600 ms; "All Done" under the
ring); `glow` (Streaks gold screen); `off`. No confetti (DESIGN §5 "not used", To-Do kept it as an
option; here leave reason 7 says tone matters).
**Words.** "All Done".

### PG-DAY-04 Unfinished goals at day end

**Variations** (group-a finding 1): `ask`: the next morning's Today shows one row "2 Left From
Yesterday" with "Carry Over" and a close ×; tapping the row lists them with a tick each to choose
(BuJo migration, Sunsama prompted). `carry`: copied to today with `carriedFrom` (Things, Sunsama
auto). `drop`: today starts empty; yesterday stays as it was in history (Intend, Daily Goals).
**Default:** ask. Never "overdue", never red (todo "overdue without shame").
**Data.** Carry writes a new `goal:` for today with `carriedFrom`; yesterday's goal stays undone
in history (the record of what happened is not rewritten). `day:<today>.carryAsked = 1`.
**Tests.** ask: next day shows "2 Left From Yesterday"; Carry Over → 2 new goals today,
yesterday unchanged; × → nothing written but `carryAsked`. drop: no row.

### PG-DAY-05 Log yesterday

**Why core:** "forgot to check in" counted as failure is leave reason 5; Daylio's next-day
entry is its most praised detail (group-c §5).
**What it is.** Until noon [U], Today has a quiet "Yesterday" link under the date; it opens
yesterday's list editable (tick, amounts, add a win). After noon, yesterday is read only from the
week view except through jess.
**Tests.** At 09:00 ticking yesterday's goal rewrites `day:<yesterday>.met` and the streak holds.

### PG-DAY-06 Add a win

Unplanned things done count (Intend, Sunsama "Add a highlight"; group-a P21). In the review:
"Add a Win"; also from the add field's menu. Writes `goal:` with `win: true, done: true`. Counts
in `done`, not in `of`.

### PG-DAY-07 Plan tomorrow tonight (on request)

ThreeToday, Ivy Lee apps: the evening review ends with "Set Tomorrow". Goals with `day` = tomorrow.
