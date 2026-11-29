# Row (AL-ROW)

One alarm in the list. Sources as in `home.md`.

| ID | Name | Tag | Default variation |
|---|---|---|---|
| AL-ROW-01 | Row anatomy | core | time 44 pt, label + repeat line, toggle right |
| AL-ROW-02 | On/off toggle | core | iOS switch; off greys the row |
| AL-ROW-03 | One-time alarm after it rings | core | `oneTimeAfter: off` (Clock); `delete` (Alarm One) |
| AL-ROW-04 | Skip next | core | `skip: true`: "Skip" on repeating alarms, Undo |
| AL-ROW-05 | Swipe delete with Undo | core | swipe left → Delete, toast "Deleted · Undo" 5 s |
| AL-ROW-06 | "I'm up" | on request | turns off the rest of this morning's alarms, tomorrow unchanged |
| AL-ROW-07 | Groups | on request | named sets turned on, off or skipped together (Samsung, VariAlarm) |
| AL-ROW-08 | Every N minutes in a window | on request | one alarm, 6:00–6:30 every 10 min (Simple Repeat Alarm) |

---

### AL-ROW-01 Row anatomy

Time 44 pt light with "AM" 20 pt; under it "Label · Weekdays" 15 pt secondary; "Skipped Tue" in
accent when skipped. Off: time and text at 40% [U]. Toggle right. Row height 92 pt [U]. No gesture
starts within 20 pt of the left edge (shell back swipe).

### AL-ROW-02 On/off

Off writes `done: true`; on removes it, and for a one-time alarm whose `at` is past sets `at` to
the next occurrence of its time. Toast on turning on: "Rings in …". Leave 4 (a repeat forgotten
off) is answered by Skip (AL-ROW-04), not by the toggle.

### AL-ROW-03 One-time alarm after it rings

- `off` (Clock): it stays in the list, toggled off, ready to reuse [C].
- `delete` (Alarm One): it disappears after it rings; the quick row's "last times" keep it handy
  [C, USERS 3.2]. Answers the "wall of alarm shame" (leave 5).

Done on page open: a one-time alarm with `at` past and no future `snoozedUntil` → `done: true`
(off) or deleted. Test: both variations, and a snoozed alarm untouched until its snooze passes.

### AL-ROW-04 Skip next

Button "Skip" on a repeating alarm's row and on the next card; after: "Skipped Tue" + "Undo".
Data and engine path: `records.md` section 3 (moves `at`, keeps `baseAt`). Checklist 28, 29;
leave 4; love L4. Tests: daily 7:00 skipped tomorrow → next ring the day after; Undo restores;
after the skipped day, `skip` cleared on open.

### AL-ROW-05 Swipe delete

Swipe left reveals Delete; full swipe deletes. Toast "Deleted · Undo" (WRITING 8: undo over
confirm). Undo writes the record back as it was. Delete also from the edit sheet.

### AL-ROW-06 to 08 (on request)

- "I'm up" (USERS 3.2): a button on the next card between 4:00 and 11:00 while two or more
  alarms remain this morning; skips each of them (AL-ROW-04 path).
- Groups: `group` field on the record, a group header row with its own toggle.
- Every N minutes: N one-time or repeating alarms written at once with a shared `series` id,
  shown as one row "6:00–6:30 · every 10 min". AlarmKit dense sequences fire late (forum 825427).
