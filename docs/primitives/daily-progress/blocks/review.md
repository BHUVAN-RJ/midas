# Review: evening, week, history (PG-REV)

Sources: group-a P17-P22, finding 5 (no phone-first evening review of note); group-b 3.4, 3.6;
group-c §14, §16, §9. Planner reviews: `../daily-planner/ANALYSIS.md` DP-FB-03. Written 2026-11-28.

| ID | Name | Tag | Default |
|---|---|---|---|
| PG-REV-01 | Evening review sheet | core | `review: true` |
| PG-REV-02 | One emoji for the day | core | 5 faces |
| PG-REV-03 | A note | core | one field, optional |
| PG-REV-04 | Week view | core | tab "Week" |
| PG-REV-05 | History grid | core | month grid in the week view |
| PG-REV-06 | Year in pixels | on request | — |
| PG-REV-07 | Mood scale and trends | on request | — |
| PG-REV-08 | Export (CSV / text) | on request | — |

---

### PG-REV-01 Evening review sheet

**What it is.** A half sheet, under a minute (love 7): the day ring; "Done" list (ticked + wins);
"Not Done" list, each row with a quiet "Tomorrow" toggle when `unfinished` is `ask` (answers the
carry question tonight; the morning row then does not show); "Add a Win"; emoji row; note;
"Done" button. Opened by the evening reminder, by "Review" in the top bar after 17:00 [U], or by
jess. Timer minutes of the day show as one line: "2h 10m on Timer" when linked.
**Words.** "Review Today", "Done", "Not Done", "Tomorrow", "Add a Win", "Note", "Done".
**Data.** Writes `day:<today>` `{ reviewed: 1, mood?, note? }`; carry picks write goals for tomorrow.
**Tests.** Saving the review sets `reviewed: 1`; the evening reminder's listen goal is then met.

### PG-REV-02 One emoji

Five faces 😣 😕 😐 🙂 😄 (Daylio's five, Sunsama emoji). Tap again to clear. Stored as the emoji.

### PG-REV-03 Note

One multi-line field, placeholder "Note". 2,000 characters.

### PG-REV-04 Week view

**What it is.** Seven small rings Mon-Sun (Apple Fitness weekly summary) with the day letter, no
emoji under them (founder, 2026-11-28);
rest days as a dash ring; today outlined. Under it: "5 of 7 Days", time on timer this week
("9h 40m"), "Best: 21 days" (if streak shown). Tap a day: that day's list read only, with its
emoji and note. Week starts Monday [U; locale later].
**Words.** "Week", "5 of 7 Days", "Best: 21 days".

### PG-REV-05 History grid

Month grid of day squares, shaded by `pct` in 4 steps (GitHub, Habitify heatmap); never resets
(group-b 3.6: "your grid never resets"). Swipe or arrows for earlier months.

### PG-REV-06 to 08 (on request)

Year in pixels by emoji (Daylio, Pixels). Mood trends chart. Export all days as CSV / plain text
(leave reason 3 is data loss; records already sync and survive reinstall).
