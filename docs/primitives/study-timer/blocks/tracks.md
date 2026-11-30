# Tracks and goals (ST-TRACK, ST-GOAL)

A track is what time is spent on: a task, subject or project (`track:` in records.md). Totals per
track are in 14 of 21 apps (A); "I studied 6 h today" per subject is YPT's core (A §1.11).
Requiring one before timing is a (weak) hate (C §16), so a track is always optional.

| ID | Name | Tag | Default variation |
|---|---|---|---|
| ST-TRACK-01 | Tracks list with today's time | core | Rows: emoji, title, today's time, goal ring, ▶ |
| ST-TRACK-02 | Add / edit a track | core | Sheet: title, emoji, colour, goal, default length |
| ST-TRACK-03 | Priority | on request | 1–3 flag, sorts the list |
| ST-GOAL-01 | Goal per track (day or week) | core | Ring fills with today's time, running session included |
| ST-GOAL-02 | Whole-day goal | on request | One target for all tracks |
| ST-GOAL-03 | Streak | on request (off) | Days in a row the goal was met; never nags |
| ST-GOAL-04 | Estimate vs actual | on request | Planned length vs real per session |

---

### ST-TRACK-01 Tracks list with today's time

**Tag:** core. **Variations:** A. Rows with ▶ (Toggl, YPT). B. Tiles grid (Focus Friend
categories). **Default:** A.

**Anatomy.** Row 56 pt: emoji 22 pt, title 17 pt, under it "1 h 20 of 2 h" 13 pt `--ink-2` when a
goal is set; right: goal ring 28 pt in the track colour, then ▶ 32 pt. Running track: row tinted
with its colour at 12%, live time, ■ instead of ▶. "No Task" row last when it has time today.
"+ New Track" row at the bottom.

**States.** Empty: "No Tracks" + "New Track" (the timer still works without). Archived tracks
hidden; "Archived" row at the bottom when any.

**Interactions.** Tap ▶: starts a session on that track (ST-RUN-01 rules). Tap row: track detail
(its sessions, week bars, edit). Swipe left: Archive (Undo). Drag to reorder (`order`).

**Words.** "Tracks" · "No Tracks" · "New Track" · "No Task" · "1 h 20 of 2 h" · "Archive" ·
"Archived".

**Data.** reads `track:`, `session:` (dayKey = today, plus running); writes `order`, `archivedAt`.

**Edge cases.** D10 totals = sum of sessions; D11 running included; D49 archive keeps sessions.

**Tests.** Given sessions 20 min + 25 min on Math today and one running 5 min, then Math shows
"50 min". Given Math archived, then its sessions still count in the week total.

---

### ST-TRACK-02 Add / edit a track

**Anatomy.** Sheet: Title field (focused), emoji picker row (8 suggestions + any), 10 colour dots,
"Goal" stepper (Off, 15 min steps) with Day/Week segment, "Length" chips (as ST-RUN-01). "Save".
Edit adds "Archive" and "Delete" (Delete asks "Delete Track?" when it has sessions: its sessions
become No Task, never deleted silently).

**Words.** "New Track" · "Edit Track" · "Title" · "Goal" · "Off" · "Day" · "Week" · "Length" ·
"Save" · "Archive" · "Delete Track?" · "Delete".

**Data.** writes `track:`; on rename, rewrites `title` on that track's sessions (records.md §2).

**Tests.** Given a renamed track, then every one of its sessions has the new `title`. Given a
deleted track with 3 sessions, then 3 sessions remain with no `trackId`.

---

### ST-TRACK-03 Priority (on request)

`priority` 1–3; a flag on the row; the list sorts by priority then `order`. 1 of 21 apps (Focus
To-Do). Listed because the founder's brief names it.

---

### ST-GOAL-01 Goal per track

**Tag:** core (founder's brief names goals; 2 of 21 apps have them; B: daily totals loved).
**What it is.** "2 h on Math a day" or "10 h on Thesis a week". The ring fills with the period's
time; at the goal the ring closes and the row shows "✓ 2 h". No message, no confetti, no push.

**Data.** `track.goalMin`, `goalPer`; sessions for the period (week from `weekStarts`).

**Edge cases.** D42 includes the running session; D43 a changed goal applies from today (the
past is not recoloured: history shows time, not pass/fail).

**Tests.** Given goal 60 min and 50 min done, when a running session reaches 10 min, then the ring
is full without a reload.

---

### ST-GOAL-02 / 03 / 04 (on request)

- **02 Whole-day goal:** `settings.dayGoalMin`; a ring around Today's total.
- **03 Streak:** days in a row with every goal met; shown as a number on Today only. No streak
  notifications ever (C §10: "Keep the streak alive!" pushes, "shame-filled blurb").
- **04 Estimate vs actual:** each countdown's `plannedSec` vs `durationSec`, per track
  ("planned 1 h, took 1 h 25"). Loved by ADHD time-blindness users (B).
