# Alarm primitive

Building docs for alarm Sidekicks (classic Sidekicks round, founder 2026-11-28: "simple and
basic", his own pain point). Same shape as `docs/primitives/todo/`.

1. **Page blocks** (`blocks/`): every pattern from the research, tagged **core** or **on request**.
2. **Records** (`records.md`): an alarm is a `reminder:` record with `reminderType: "alarm"`; the
   shell's engine already rings it with AlarmKit.
3. **Recipe** (`recipe.md`): basic preset, agent tools, widget blueprint, build order.
4. **Completeness** (`checklist.md`): the 48-item checklist mapped to blocks.
5. **Shell** (`shell/alarm-gaps.md`): native pieces the shell lacks, as a brief. Not built.

Prototype (clickable, every option live): `docs/mockups/alarm-2026-11-28.html`.

Research (midas-intel `docs/research/`): `alarm/ANALYSIS.md` (the pick), `alarm/USERS-2026-11-28.md`,
`alarm/ALARMKIT-2026-11-28.md`, and the 2026-10-11 study in `alarms/` (ten apps, checklist).

## Block index

| File | IDs | Patterns |
|---|---|---|
| `blocks/home.md` | AL-HOME-01..04 | layout (next / list / clock), "Rings in …" line and toast, empty, alarms-off banner |
| `blocks/add.md` | AL-ADD-01..07 | time entry (wheel / chips / type), quick row, repeat, label, date, copy, say it |
| `blocks/row.md` | AL-ROW-01..08 | row, on/off, one-time after ringing, skip next, swipe delete, I'm up, groups, every N min |
| `blocks/ring.md` | AL-RING, AL-SNOOZE, AL-SOUND, AL-TEST, AL-HIST, AL-VOICE | ringing screen, snooze card, snooze length, sound, test, history, voice note |
| `blocks/look.md` | AL-LOOK-01..04 | plain / night / big, light/dark, accent, 12/24 h |
| `blocks/outside.md` | AL-OUT-01..04 | widget, widget on/off, Control Center add, agent tools |

## Core for the first version

Next alarm big with "Rings in …"; list with on/off; one-sheet add with live "Rings in …"; quick
row (In 20 Min, In 8 H, last times); repeat Once / Every Day / Weekdays / Weekends / days; label;
one-time alarms clean up after ringing; Skip next with Undo; swipe delete with Undo; alarms-off
banner (shell gap 1); ring, Stop, 9 min Snooze and countdown card (shell has them); next-alarm
widget; agent tools. Reasons: midas-intel `alarm/ANALYSIS.md` section 4.

Not possible on iOS (do not offer): fade-in, alarm volume, vibrate-only, blocking Stop. A wake
puzzle is possible as follow-up alarms each minute until solved (D9, `records.md` section 5).

## Status

Built 2026-11-28 as `sidekicks/alarm/` (founder: "Build according to that"), with the founder's
picks D1-D10 in `docs/briefs/alarm-sidekick.md`: no quick row (D3), one-time alarms delete after
they ring (D2), Apple Clock's add sheet (D4). Where these docs and the page differ, the page wins.
