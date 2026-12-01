# Add and edit (AL-ADD)

Setting an alarm: the time, the repeat, the label. Sources: `USERS-2026-11-28.md` 1.3 (AM/PM
wheel), 1.4 (date, one-off, repeat), 2 (simple apps: "set in 2 seconds"), 3.2 (sprawl);
`../alarms/ANALYSIS.md` 2.6. Template as in `home.md`.

| ID | Name | Tag | Default variation |
|---|---|---|---|
| AL-ADD-01 | Time entry | core | `add: wheel` with the live "Rings in …" line |
| AL-ADD-02 | Quick row | core | `quick: true`: In 20 Min, In 1 H, In 8 H, then the last 3 times used |
| AL-ADD-03 | Repeat | core | Once (Today/Tomorrow by time), Every Day, Weekdays, Weekends, day chips |
| AL-ADD-04 | Label | core | optional; "Alarm" when empty |
| AL-ADD-05 | Date for a one-time alarm | on request | a date row: "Tomorrow" → calendar |
| AL-ADD-06 | Copy alarm | on request | "Duplicate" in the edit sheet |
| AL-ADD-07 | Say or type it | on request | `add: type` "7:30 weekdays gym" parsed; jess does the same by voice |

---

### AL-ADD-01 Time entry

**Variations.**
- `wheel`: Clock's hour/minute/AM-PM wheels [C]. Its known failure: AM/PM does not "stick" if you
  save before it stops (HN 45093765, 270 pts) → the live line under it shows the result.
- `chips`: a grid of common times (5:00 … 9:30 every 30 min) plus −5 / +5 min; Quik Alarm,
  QuickAlarm [C, USERS 3.2]. No AM/PM wheel at all: the grid shows "7:00 AM" in words.
- `type`: a text field, "7:30", "730a", "19:30" [U].

**Default variation:** `wheel` (familiar), founder picks.

**Anatomy.** Sheet, not full screen. Time block top (wheel 216 pt tall or chips grid), live line
"Rings in 9 h 22 min" 15 pt under it (AL-HOME-02), then Repeat chips, Label field, then
Snooze/Sound rows only when on request features are on. Buttons: "Cancel" left, "Save" right
(edit adds "Delete Alarm" at the bottom, red text).

**States.** New (time = next full hour [U]); edit; saving.

**Interactions.** Save writes the record (records.md 1), closes, shows the toast. The shell asks
AlarmKit permission at the first booking (WRITING 9); the page asks nothing.

**Words.** "Add Alarm", "Edit Alarm", "Cancel", "Save", "Delete Alarm", "Rings in …".

**Data.** Writes `reminder:<id>` `at`, `timeZone`, `repeat`, `title`, `reminderType: "alarm"`,
`createdAt`.

**Needs.** Page alone; ring by the shell as built.

**Edge cases.** Checklist 30 (date: AL-ADD-05), 31 (zones: `timeZone` always written), 37
(label), leave 3 (AM/PM).

**Tests.** At 23:00, 7:00 AM once → `at` tomorrow 7:00 local. At 06:00, 7:00 AM once → today. Edit
keeps shell fields (`snoozedUntil`, `doneThrough`). 24 h phone: no AM/PM column.

### AL-ADD-02 Quick row

**What it is.** One-tap alarms on home: "In 20 Min" (nap), "In 1 H", "In 8 H" (sleep), and the
last three times used ("6:30", "7:00"). Tap = saved, toast "Rings in 8 h". Open = set in two
seconds (USERS 2).

**Data.** One-time `reminder:`; label "Nap" for In 20 Min [U]. Last times read from the alarms.

**Tests.** Tap In 20 Min at 14:03 → `at` 14:23, one-time, on.

### AL-ADD-03 Repeat

Chips: Once · Every Day · Weekdays · Weekends, then S M T W T F S. Tapping days sets
`{ every: 'week', weekdays }`; all seven = `{ every: 'day' }`. Only these shapes (AlarmKit repeats
them natively). Row text: "Weekdays", "Every Day", "Mon, Wed, Fri", "Tomorrow", "Today".

### AL-ADD-04 Label

Text field, placeholder "Label". Shown on the ringing screen and the row. Cut to 60 characters,
control characters removed.
