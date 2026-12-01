# Today, history and fixing it (ST-STAT, ST-EDIT)

Reports are in 18 of 21 apps (A). Wrong stats and no way to fix a forgotten timer are hate #8
(C §8); lost history is hate #4 (C §4).

| ID | Name | Tag | Default variation |
|---|---|---|---|
| ST-STAT-01 | Today | core | Total, per-track bars, session list |
| ST-STAT-02 | Week | core | 7 bars stacked by track colour, per-track totals |
| ST-STAT-03 | Month / year / heatmap | on request | — |
| ST-EDIT-01 | Edit a session | core | Sheet: track, start, end, note |
| ST-EDIT-02 | Add a session after the fact | core | "Add Time" with length or start–end |
| ST-EDIT-03 | Forgot to stop | core | "Still Going?" on open after `forgotHours` |
| ST-EDIT-04 | Delete with Undo, Trash 30 days | core | Swipe left, Undo |

---

### ST-STAT-01 Today

**Anatomy.** Big total "3 h 25" 34 pt bold; under it one horizontal stacked bar in track colours;
per-track rows "Math 2 h 10" with the track colour dot; then sessions newest first:
"10:05–11:00 · Math · 55 min" (manual ones marked "Added"). Running session on top, live.
Day start from `dayStarts` (night owls: 04:00 means a 1 AM session counts for the day before;
D39 asks; basic 00:00).

**Words.** "Today" · "3 h 25" · "Added" · "No Time Yet" (empty) + "Start".

**Data.** `session:` by `dayKey`; running session.

**Edge cases.** D9 seconds kept, rounded only at display, total = sum shown (rounding down per row
and total from seconds may differ by a minute: total is computed from seconds; rows too); D10,
D11, D39, D40 rollover at midnight while open (timer on `visibilitychange` + a minute check).

**Tests.** Given sessions of 59 s ×3, then the total shows "2 min" (177 s), not "0 min". Given the
page open across midnight, then Today empties without a reload.

---

### ST-STAT-02 Week

7 bars (Mon–Sun, or `weekStarts`), each stacked by track; tap a bar to see that day (same as
Today). Per-track week totals with goal ring for weekly goals. ← → to move weeks.
Words: "This Week", "Last Week", day letters. Tests: the week total equals the sum of the 7 days.

---

### ST-EDIT-01 Edit a session

**Anatomy.** Sheet from a session row: Track picker, Start (date + time), End, Length (read-only,
follows), Note. "Save". Delete at the bottom.

**Rules.** End after start (D50: Save disabled, end field red, no message); end not in the future;
editing re-splits at midnight if it now crosses; `durationSec` recomputed; `pausedSec` kept unless
start/end changed (then 0: the edited span is the truth).

**Words.** "Edit Session" · "Track" · "Start" · "End" · "Note" · "Save" · "Delete".

**Tests.** Given start 10:00 end 11:00, when end set to 10:30, then `durationSec` 1,800 and the
day total drops by 30 min. Given end before start, then Save is disabled.

---

### ST-EDIT-02 Add a session after the fact

"+" on Today → "Add Time": Track, length chips (15, 30, 60, custom) ending now, or Start–End.
Writes `session:` with `source: manual`. Overlap with an existing session is allowed and counted
(D35; flagged with a small "Overlaps" label so the person can fix it).

---

### ST-EDIT-03 Forgot to stop

**What it is.** On open, a stopwatch (or overtime) running more than `forgotHours` shows a card
over the face: "Still Going?" with "Keep", "Stop at 11:40 PM" (the last time the page was
open or the countdown's end, whichever is later), and "Edit". Nothing changes until a tap.
No notification while closed (C §12 spam) unless on request.

**Tests.** Given a stopwatch started 6 h ago and `forgotHours` 4, when the page opens, then the
card shows and the session is unchanged until a button is tapped. "Stop at 11:40 PM" writes
`endedAt` 11:40 PM.

**Evidence.** D31, D32; Toggl idle-time requests; C §8.

---

### ST-EDIT-04 Delete with Undo

Swipe left on a session → "Delete", Undo 4 s with "Deleted 55 min". `deletedAt` set (Trash);
emptied after 30 days on open. Readers skip `deletedAt` (records.md).
Tests: deleted session is gone from Today and the week, and back after Undo.
