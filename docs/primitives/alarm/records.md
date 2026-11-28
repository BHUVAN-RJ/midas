# Records: alarm primitive

Record shapes an alarm Sidekick keeps through `store` (`shell/sdk/midas-store.js`). Unified
records only: each prefix is a JSON Schema in the manifest's `types`, the shell stamps `$type`.
Max 64 KB per record. A field with no value is left out, never `null`. Written 2026-11-28.

## 1. `reminder:<id>` (one alarm, `$type` `alarm.item`)

**An alarm is a `reminder:` record with `reminderType: "alarm"`.** The shell's notification engine
already books those as AlarmKit alarms (iOS 26+), rings through Silent and every Focus, shows
Snooze (9 min countdown card, L7) and Stop, and falls back to a Time Sensitive notification when
AlarmKit is declined or the phone is older (`docs/NOTIFICATIONS.md` 4.2, 5, 7). No new shell
code is needed for the core alarm. Same pattern as To-Do's `reminder:` key (founder, 2026-10-31).

| Field | Type | Meaning | Who writes |
|---|---|---|---|
| `title` | string, required, non-empty | The label shown on the ringing screen. "Alarm" when the person gave none | page |
| `at` | ISO time with offset | The first ring. For a repeat, its wall-clock time is the alarm time | page |
| `timeZone` | IANA zone | Always written, so 7:00 stays 7:00 after a trip (NOTIFICATIONS 4.4) | page |
| `repeat` | `{ every: "day" }` or `{ every: "week", weekdays: [0..6] }` | Absent = one time. Only these two shapes: AlarmKit repeats them itself, so they ring without Midas running | page |
| `reminderType` | `"alarm"`, always | Engine level L5 | page |
| `done` | boolean | `true` = the alarm is **off** (toggle). The engine books nothing for it. Removed when turned on | page |
| `skip` | `YYYY-MM-DD` | The day whose ring is skipped (AL-SKIP). See section 3 | page |
| `baseAt` | ISO time | While skipping: the `at` before the skip, so Undo restores it | page |
| `createdAt` | ISO time | | page |
| `sound` | sound id | On request (AL-SOUND); shell gap | page |
| `snooze` | `false` | On request: no Snooze button (AL-SNOOZE-02); shell gap | page |
| `voiceNote` | `file:<id>` from Voice Notes | On request (AL-VOICE); cross-Sidekick, shell gap | page |
| `snoozedUntil`, `lastDoneAt`, `doneThrough`, `completedAt` | | Written by the shell from Snooze and Done on the countdown card; kept by every writer | shell |

Rules:
- The page reads before every write (`store.update` patches), so shell fields are never lost.
- **One-time alarm after it rings:** the page shows it off (as Clock does) once `at` is past and it
  has no pending `snoozedUntil`; on the next open it writes `done: true`. Turning it back on sets
  `at` to that time's next occurrence (today if still ahead, else tomorrow).
- **Turning an alarm on** recomputes `at` for a one-time alarm (next occurrence of its time). A
  repeat keeps its `at`.
- `title` is stripped of control characters and cut to 60 characters (ringing screen space [U]).

## 2. `settings:self` (`alarm.settings`, Make It Yours)

Every variation is one field. Basic value first; the founder's picks become preset "Mine".

| Field | Values (basic first) | Block |
|---|---|---|
| `home` | `next`, `list`, `clock` | AL-HOME-01 |
| `add` | `wheel`, `chips`, `type` | AL-ADD-01 |
| `quick` | `true`, `false` (the "in 20 min / 8 h" row) | AL-ADD-02 |
| `oneTimeAfter` | `off`, `delete` | AL-ONCE-01 |
| `skip` | `true`, `false` | AL-SKIP-01 |
| `test` | `false`, `true` (Test button, rings in 1 min) | AL-TEST-01 |
| `look` | `plain`, `night`, `big` | AL-LOOK-01 |
| `theme` | `auto`, `light`, `dark` | AL-LOOK-02 |
| `accent` | hex, basic `#FF9F0A` | AL-LOOK-03 |
| `clock24` | `auto`, `true`, `false` | AL-LOOK-04 |
| `snoozeMin` | `9` (shell today); `5`, `10`, `15` on request | AL-SNOOZE-01 |
| `sound` | `default` (shell today); named sounds on request | AL-SOUND-01 |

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

The widget blueprint (recipe.md section 5). Source:
`{ records: 'reminder:', when: 'upcoming', where: { $type: 'alarm.item' } }` → `next`.
Read only; widget taps cannot change `reminder:` records except tick (WIDGETS.md, Taps), so an
on/off toggle from the widget is a shell gap (`shell/alarm-gaps.md` gap 5).

## 5. Not mapped

- Ring history (rang, stopped, snoozed, missed): Stop writes nothing back today
  (`StopAlarmReminderIntent`). Shell gap, `shell/alarm-gaps.md` gap 4.
- AlarmKit permission state readable by the page (denied, not asked): shell gap,
  `shell/alarm-gaps.md` gap 1.
