# Home (AL-HOME)

The first screen: the next alarm, the list of alarms, and the one warning that matters (alarms
off). Sources: midas-intel `docs/research/alarm/ANALYSIS.md` (loves L1–L8, leaves 1–8),
`USERS-2026-11-28.md` 1.3, 2, `../alarms/ANALYSIS.md` 2.2 and checklist 2.6 (numbers below).
[U] = proposal, not in the research. Template: `docs/primitives/daily-planner/README.md`.

| ID | Name | Tag | Default variation |
|---|---|---|---|
| AL-HOME-01 | Home layout | core | `home: next` (next alarm big, list under it) |
| AL-HOME-02 | Next ring line | core | "Rings in 9 h 22 min" under the next alarm, and as a toast after every save |
| AL-HOME-03 | Empty state | core | "No Alarms" + quick row + Add |
| AL-HOME-04 | Alarms off banner | core | shown when AlarmKit is denied; needs shell gap 1 |

---

### AL-HOME-01 Home layout

**Tag:** core. **Variations:**
- `list`: Apple Clock. Rows of big times with toggles, + top right [C].
- `next`: the next alarm as a large card on top (time 64 pt, label, "Rings in …"), the rest as
  rows. One Touch Alarm Clock, Alarmy home card [C, USERS 2].
- `clock`: one huge next-alarm time filling the top half, like a paper clock; other alarms behind
  "All Alarms" [U, from "I just wanted a clock app that would show me the alarm I set"].

**Default variation:** `next`.

**Anatomy.** Top row: title "Alarm" 34 pt bold left; quiet "?" menu and + right (DESIGN 1a).
Next card: time 64 pt light, tabular digits; label 17 pt; "Rings in 9 h 22 min" 15 pt secondary;
Skip button (AL-ROW-04) when it repeats. List: AL-ROW rows. Bottom: quick row (AL-ADD-02) when
`quick` is on. Sorted by next ring time; off alarms after on ones, by time of day.

**States.** Empty (AL-HOME-03); one alarm (card only); many (card + rows); all off (no card,
"No Alarm Set" line in its place); skipped next (card shows the one after, with "Skipped Tue");
permission off (AL-HOME-04 above everything).

**Interactions.** Tap card or row: edit sheet (AL-ADD-01). Toggle: on/off. Swipe left: Delete
(Undo toast). + : add sheet.

**Words.** "Alarm", "No Alarm Set", "Rings in 9 h 22 min", "Rings in 42 min", "Skipped Tue".

**Data.** `reminder:` where `$type` is `alarm.item`; `settings:self.home`.

**Needs.** Page alone.

**Edge cases.** 35 (see every alarm and the next ring at a glance); leave 5 (wall of dead alarms:
one-time alarms clean up, AL-ROW-03).

**Tests.** Given alarms at 7:00 daily and 6:00 tomorrow once, the card shows 6:00. Given all off,
no card. Given a skipped next, the card shows the occurrence after the skip.

### AL-HOME-02 Next ring line

**Tag:** core (L3; HN "best feature any alarm clock can have"; catches AM/PM errors, leave 3).

**What it is.** The time left until the next ring, in words, on the card, live in the add sheet
under the time, and as a toast after Save ("Rings in 9 h 22 min").

**Rules.** Under 1 h: "Rings in 42 min". Under 24 h: "Rings in 9 h 22 min". Else: "Rings Tue
7:00 AM". Recomputed every minute while the page is open. The toast stays 3 s.

**Tests.** 23:00 now, alarm 7:00 → "Rings in 8 h". Set to 7:00 PM by mistake at 23:00 → "Rings in
20 h", visible before Save. DST night: computed from wall clock, not +24 h.

### AL-HOME-03 Empty state

**Words.** "No Alarms" and the quick row, + Add. 15 words at most (WRITING 7). No onboarding,
no permission screen (checklist 39).

### AL-HOME-04 Alarms off banner

**Tag:** core (leave 1; checklist 36, 40; Apple: "make it clear ... that the alarm will not be
scheduled").

**What it is.** When AlarmKit is denied, alarms come as Time Sensitive notifications that do not
ring through Silent. A banner on top: "Alarms Off" / "Open Settings". Not shown when not yet asked
(the shell asks at the first save, WRITING 9) or when allowed.

**Needs.** Shell lacks it: `../shell/alarm-gaps.md` gap 1. Until then: no banner.

**Tests.** Given shell answers `alarms: 'denied'`, banner shows; `authorized`, none; older shell
without the field, none.
