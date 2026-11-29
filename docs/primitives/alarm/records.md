# Records: alarm primitive

Record shapes an alarm Sidekick keeps through `store` (`shell/sdk/midas-store.js`). Unified
records only: each prefix is a JSON Schema in the manifest's `types`, the shell stamps `$type`.
Max 64 KB per record. A field with no value is left out, never `null`. Written 2026-11-28.

## 1. `reminder:<id>` (one alarm, `$type` `alarm.item`)

**An alarm is a `reminder:` record with `reminderType: "alarm"`.** The shell's notification engine
books those as AlarmKit alarms (iOS 26+), rings through Silent and every Focus, shows Snooze (the
countdown card, L7) and Stop, and falls back to a Time Sensitive notification when AlarmKit is
declined or the phone is older (`docs/NOTIFICATIONS.md` 4.2, 5, 7). Built 2026-11-28
(`sidekicks/alarm/`, `AlarmLogic` in its page; brief `docs/briefs/alarm-sidekick.md`).

| Field | Type | Meaning | Who writes |
|---|---|---|---|
| `title` | string, 1 to 60 | The label shown on the ringing screen. "Alarm" when the person gave none | page |
| `at` | ISO time with offset | The next ring. For a repeat, its wall-clock time is the alarm time | page |
| `timeZone` | IANA zone | Always written, so 7:00 stays 7:00 after a trip (NOTIFICATIONS 4.4) | page |
| `repeat` | `{ every: "day" }` or `{ every: "week", weekdays: [0..6] }` | Absent = one time. Only these two shapes: AlarmKit repeats them itself, so they ring without Midas running | page |
| `reminderType` | `"alarm"`, always | Engine level L5 | page |
| `role` | `"alarm"` or `"followup"` | `"alarm"` on every alarm; the widget's source selects it, so follow-ups never show | page |
| `done` | boolean | `true` = the alarm is **off** (switch). The engine books nothing for it. Removed when turned on or saved | page |
| `skip` | `YYYY-MM-DD` | The day whose ring is skipped (AL-ROW-04). See section 3 | page |
| `baseAt` | ISO time | While skipping: the `at` before the skip, so Undo restores it | page |
| `sound` | `sunrise`, `chimes`, `marimba`, `birds`, `piano`, `classic`, `pulse`, `loud`, or `file:<id>` | The ring sound (D8). New alarms: `sunrise`. An imported sound is `store.putFile`'s reference; the shell copies it to `Library/Sounds`, cut to 30 s | page |
| `soundName` | string, 1 to 40 | An imported sound's file name without its extension, for the Sound list | page |
| `snoozeMinutes` | integer 0 to 60 | Snooze length (D7): 5, 9, 10, 15, 20 or 30 on the page; `0` = no Snooze button; absent = 9 | page |
| `createdAt` | ISO time | | page |
| `of`, `after` | alarm id; minutes 1 to 60 | On a follow-up (`role: "followup"`): the alarm it rings for and how many minutes after it. Section 5 | page (repair) |
| `wake` | object | The wake puzzle's own settings (D9), when a repair builds it. Section 5 | page (repair) |
| `snoozedUntil`, `snoozes`, `lastDoneAt`, `doneThrough`, `completedAt` | | Written by the shell from Snooze and Done on the countdown card; kept by every writer | shell |

Rules:
- Every write is an op from `AlarmLogic` (`alarmOps`, `tidyOps`); the page and `tools.js` write the
  same ops. A save copies the stored record first, so shell fields are kept (a pending
  `snoozedUntil` only when the time and repeat did not change).
- **One-time alarm after it rings (D2, founder 2026-11-28):** deleted on the next open (and every
  30 s while the page is open) once `at` has passed and no `snoozedUntil` is still ahead. Only
  repeating alarms stay. A one-time alarm switched off is deleted the same way once its time has
  passed. The `oneTimeAfter` setting of the prototype is gone.
- **Turning an alarm on** recomputes `at` for a one-time alarm (next occurrence of its time) and
  clears `snoozedUntil`. A repeat keeps its `at`.
- **Saving** (add or edit) turns the alarm on and clears `skip` and `baseAt`; a one-time alarm's
  `at` is the next occurrence of its time, a repeat's `at` is today at that time.
- `title` is stripped of control characters and cut to 60 characters.

## 2. `settings:self` (`alarm.settings`, Options in the "?" menu)

Through the settings engine (`shell/sdk/midas-settings.js`): the manifest's `settings` catalogue
is the list, `alarm.set_setting` changes any entry by voice.

| Field | Values (default first) | Block |
|---|---|---|
| `look` | `plain`, `night`, `big` | AL-LOOK-01 (D6) |
| `theme` | `auto`, `light`, `dark` | AL-LOOK-02 |
| `accent` | hex, default `#FF9F0A` | AL-LOOK-03 |
| `clock` | `auto`, `12`, `24` | AL-LOOK-04 |
| `skip.show` | `true`, `false` (the Skip button) | AL-ROW-04 (D5) |
| `nextCard.size`, `nextCard.colour`, `rows.size`, `title.show`, `help.show`, `toast.colour` | engine sizes, colours, show | parts |

Removed by the founder's picks (2026-11-28): `home` (always the next alarm card, D1), `add` (always
the Apple Clock sheet, D4), `quick` (no quick row, D3), `oneTimeAfter` (always delete, D2),
`snoozeMin` and `sound` (per alarm, D7, D8). `test` is left for a repair on request.

## 3. Skip next (AL-SKIP), on the shell as built

A native daily or weekly alarm ignores `doneThrough` (`ReminderPlanner.nativeRepeatingBookings`),
so a skip moves `at`:

1. Page writes `baseAt` = current `at`, `skip` = the skipped day, `at` = the first occurrence
   **after** the skipped day (same wall-clock time).
2. The engine sees a first occurrence later than the native trigger's next fire, so it books the
   alarm one occurrence at a time until then, and switches back to the native repeat on the
   next run after it (NOTIFICATIONS 6.3, same rule for alarms in `upcomingAlarms`).
3. Undo skip: `at` = `baseAt`, `skip` and `baseAt` removed.
4. On open after the skipped day: `skip` and `baseAt` removed.

Read from the code, not yet run on a phone [U]. Test: an every-day 7:00 alarm skipped for
tomorrow books one AlarmKit alarm for the day after, none for tomorrow.

## 4. `widget:next` (`midas.widget`)

The widget (`AlarmWidget` in the page; `blocks/outside.md` AL-OUT-01). Source:
`{ records: 'reminder:', when: 'upcoming', where: { $type: 'alarm.item', role: 'alarm' }, limit: 3 }`
→ `next`. `upcoming` leaves out `done: true` records (off alarms; `SidekickWidgetFiller.upcomingValue`)
and, with `role`, follow-ups. Small: symbol, the time (a `timer` piece in `time` style, so the phone's
12/24 h setting holds), label, day; medium adds the next two. Written on open when it changed;
an older build gets the stand-in with pairs on the background only, then the plain one.

## 5. Follow-ups (wake puzzle, D9: declared now, built by repair on request)

The manifest maps one type to a key prefix, so there is no separate `alarm.followup` type: a
follow-up is an `alarm.item` with `role: "followup"`, `of: <alarm id>`, `after: <minutes>`, key
`reminder:<alarm id>~wake<n>`, title "Solve to Stop". The list, the next card, `alarm.list` and the
widget never show one; `AlarmLogic.alarmOps` gives every edit, skip, switch and delete of an alarm
to its follow-ups (`mirroredFollowup`: the alarm's `at` + `after` minutes, its repeat, skip and
on/off; no Snooze); `tidyOps` deletes a follow-up whose alarm is gone. Recipe:
`docs/briefs/alarm-sidekick.md` section 4 and `runner/agents/alarm.md` "Wake puzzle".

## 6. Not mapped

- Ring history (rang, stopped, snoozed, missed): Stop writes nothing back today
  (`StopAlarmReminderIntent`). Shell gap, `shell/alarm-gaps.md` gap 4.
- AlarmKit permission state: built (`{ op: 'shell' }` answers `alarms`; the page shows "Alarms Off"
  and "Open Settings" when it is `denied`).
