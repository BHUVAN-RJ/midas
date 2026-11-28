# Goals: today's list, adding, kinds, logging (PG-GOAL)

Sources (midas-intel `docs/research/daily-progress/`): group-a P1, P2, P8, P10, P11; group-b 3.1;
group-c §2 (simplicity, 531), §10 (setup overwhelm, 122), §15 (overplanning). Template:
`docs/primitives/daily-planner/README.md` "Block template". Records: `../records.md`.
[U] = proposal not found in the research. Written 2026-11-28.

| ID | Name | Tag | Default |
|---|---|---|---|
| PG-GOAL-01 | Today's list with a cap | core | `cap: 3` |
| PG-GOAL-02 | One-line add | core | text field at the end of the list |
| PG-GOAL-03 | Goal kinds: tick, amount, time | core | `tick` |
| PG-GOAL-04 | Log progress | core | tap ticks; amount `+1` / long press sets |
| PG-GOAL-05 | Edit, delete, undo | core | swipe left delete with Undo |
| PG-GOAL-06 | Reorder | core | drag handle on long press |
| PG-GOAL-07 | Priority / Ivy Lee ranking | on request | — |
| PG-GOAL-08 | Long goals with a target date and pace line (Strides) | on request | — |

---

### PG-GOAL-01 Today's list with a cap

**Tag:** core. Overplanning is a leave reason (group-c §15: "a list that makes me feel sick");
small caps are the niche's norm (group-a P2: 3, 3-5, 6, 1+3+5).
**Variations:** `3` (Top 3, ThreeToday), `5` (Daily Goals), `0` no cap (Todoist, Things).
**Default:** 3.

**What it is.** The goals for today, top to bottom, under the day ring. At the cap the add field
turns into a quiet line "3 of 3 Set" with "Add Anyway" [U]; a cap is a nudge, never a wall.

**Anatomy.** Header "Today" 34 pt bold, date 15 pt `--ink-2`. Ring (PG-DAY-01) right of the
header, 44 pt. Rows 56 pt: control at left (circle for tick, count chip for amount, clock chip for
time), title 17 pt, a thin progress line under partial rows (amount/time), carried mark "↻" 12 pt.

**States.** Empty: "No Goals Today" + the add field focused on tap (WRITING rule 7). Some open.
All done (PG-DAY-03). Past day (viewed from the week): read only except Log Yesterday.

**Words.** "Today", "No Goals Today", "Add Goal", "Add Anyway", "3 of 3 Set".

**Data.** Reads `goal:` with `day` = today, not `deletedAt`, by `order`.

**Needs.** Page alone.

**Tests.** Given cap 3 and 3 goals, the add field shows "3 of 3 Set"; "Add Anyway" adds a 4th.
Given cap 0, the add field always shows.

### PG-GOAL-02 One-line add

**Tag:** core. Love 1 (one tap), leave 6 (setup).
**Variations:** plain line (Top 3); line that reads amount/time from the words [U, as To-Do's
natural language TD-ADD-05]; sheet with fields (Strides).
**Default:** line that reads the words: "Read 20 pages" → amount 20 pages; "Physics 2h" or
"2h physics" → time 120 min; anything else → tick. The read is shown live as a chip under the
field ("20 pages", "2h") and tapping the chip turns it off.

**Interactions.** Return adds and keeps the field open for the next; tapping outside closes.
Timer tracks with a daily goal show as chips above the keyboard ("Physics 2h") (PG-SRC-01).

**Words.** Placeholder "Add Goal". Chips: "20 pages", "2h", "Linked to Physics".

**Data.** Writes `goal:<id>` `{ title, day, kind, target?, unit?, trackId?, order, createdAt }`.

**Tests.** "Read 20 pages" → kind amount, target 20, unit "pages". "2h physics" → time, 120.
"Call mum" → tick. "Run 5 km" → amount 5 km. Chip off → tick.

### PG-GOAL-03 Goal kinds

**Tag:** core. Partial credit is what goal apps do (group-a finding 3); time is the timer link.
**Variations:** `tick` (done or not); `amount` (N of M, any unit); `time` (minutes, by hand or
from a timer track). On request: `rating` (1-5), `percent` slider (Daily Goals 25/50/75/100).
**Default:** tick.

### PG-GOAL-04 Log progress

**Tag:** core.
**Interactions.** Tick: tap the circle (tick sound off by default, a soft scale 180 ms).
Amount: tap the chip = +1; long press opens a small number pad ("Set 12"). Time, linked: the chip
shows minutes from the timer, read only, and "Open Timer" in its menu [U: needs a shell "open
Sidekick" path; else hidden]. Time, not linked: tap = +15 min, long press = set.
Reaching the target ticks the goal (`done`, `doneAt`); going back under keeps it done until
unticked by hand (no flicker).

**Words.** "12 of 20 pages", "1h 20m of 2h", "Set", "Open Timer".

**Tests.** Amount at 19/20 + tap → done. Linked time goal with sessions of 50 + 70 min that day →
"2h of 2h", done. A deleted session is not counted. A session on another day is not counted.

### PG-GOAL-05 Edit, delete, undo

**Tag:** core. Swipe left: Delete (sets `deletedAt`), toast "Deleted Read 20 pages · Undo" 4 s.
Tap the title: edit in place. Long press menu: Edit, Move to Tomorrow, Delete. No confirmation
(WRITING rule 8).

**Tests.** Delete then Undo → record back with no `deletedAt`, counts unchanged.

### PG-GOAL-06 Reorder

**Tag:** core. Long press then drag; drop line above the finger (To-Do TD-GEST-02). No gesture
within 20 pt of the left edge (shell back swipe).

### PG-GOAL-07 Priority / ranking (on request)

Ivy Lee: six ranked, work top down; a "most important" star on one goal (Sunsama "highlight").
Field `rank` (1 = most important) [U].

### PG-GOAL-08 Long goals with target date (on request)

Strides: a target by a date with a pace line ("on pace", "behind by 3"). Its own record
`aim:<id>` `{ title, target, unit, by }`, daily goals link with `aimId` [U].
