# Streak (PG-STK)

Sources: group-a §2 (JCR 2022; Mobbin 859 designs), P12-P16; group-b finding 3, 3.3; group-c §3,
§4, §5, §7. Written 2026-11-28. [U] = proposal.

| ID | Name | Tag | Default |
|---|---|---|---|
| PG-STK-01 | Streak count, quiet | core | `streak: show` |
| PG-STK-02 | Rest days | core | `restDays: []`, plus "Rest Today" on the day |
| PG-STK-03 | No break alert; best kept; history never resets | core | always |
| PG-STK-04 | Freeze | on request | — |
| PG-STK-05 | Repair | on request | — |
| PG-STK-06 | Weekly quota instead of daily | on request | — |
| PG-STK-07 | Pause (holiday, sick) | on request | — |

---

### PG-STK-01 Streak count, quiet

**Variations:** `show`: under the ring, 13 pt `--ink-2`, "12 days"; `hide` (GitHub 2016,
Things, Sunsama). No flame, no number animation.
**States.** 0: nothing shown (never "0 days"). Today not yet met: the count is yesterday's, not
greyed, not "at risk".
**Data.** Page computes from `day:` records (`met`); same rule as the shell's streak source
(WIDGETS: unmet today does not break until over).
**Tests.** Days met Mon-Wed, Thu (today) unmet → "3 days". Mon, Tue met, Wed missing, Thu met → "1 day". Wed missing, Thu unmet → nothing shown.

### PG-STK-02 Rest days

**Why core:** leave reason 5; Apple added per-weekday goals and pause in 2024 after ring anxiety.
**Variations:** fixed weekdays (Streaks, Todoist days off), "Rest Today" on a day (Way of Life
skip). Both in v1. A rest day counts (`met: 1, rest: true`).
**Words.** "Rest Today", "Rest Day", setting "Rest Days".

### PG-STK-03 No break alert; best kept; history never resets

**Why core:** showing a broken streak lowers continuation (JCR 2022); leave reason 4 and 7.
**What it is.** When a streak ends the next day shows nothing about it: no "Streak lost", no
message. The week and history views still show every day. "Best: 21 days" sits in the week view.

### PG-STK-04 to 07 (on request)

- **04 Freeze:** N freezes earned per week, used on a missed day automatically (Duolingo two
  equipped, +0.38% DAU [V]). Field `freezes` in settings, `frozen: true` on the day.
- **05 Repair:** within 2 days, do a goal to mend the gap (Finch hammer, Todoist support). JCR:
  repair softens the effect.
- **06 Weekly quota:** the streak counts weeks that met "N days of 7" (Habitify, Loop; JCR
  authors suggest weekly).
- **07 Pause:** up to N days, streak held (Apple Pause Rings, Alma 14 days).
