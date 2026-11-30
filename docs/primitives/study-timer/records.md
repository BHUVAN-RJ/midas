# Records: study / focus timer primitive

Record shapes a timer Sidekick keeps through `store` (`shell/sdk/midas-store.js`). Each prefix is
declared as a JSON Schema in the manifest's `types`; the shell stamps `$type` and rejects a record
that does not fit. Max 64 KB per record. A field with no value is left out, never `null`.
Written 2026-11-28. Shape agreed with the `daily-progress` agent the same day (it reads
`session:` and `track:`, never writes them); keep it stable or tell daily-progress.

Why `track:` and not `activity:`: the daily-planner Live Activity draft brief
(`docs/primitives/daily-planner/shell/live-activity.md`) proposes `activity:` as a shell-owned
prefix. Not a to-do key: the old to-do key shape is a retired format (CLAUDE.md).

## 1. `track:<id>` (`timer.track`): a thing time is spent on

A task, subject or project ("Math", "Thesis ch. 2", "Guitar"). Timing never requires one: a
session with no `trackId` is "No Task".

| Field | Type | Meaning |
|---|---|---|
| `title` | string, required, 1–80 | Name |
| `emoji` | string | Optional icon |
| `color` | `#RRGGBB` | Colour on rows, rings, charts |
| `goalMin` | integer 1–1,440 | Target minutes per `goalPer` (ST-GOAL) |
| `goalPer` | `day` / `week` | Default `day` when `goalMin` is set |
| `defaultSec` | integer | Countdown length this track starts with ("spend 1 hour on this") |
| `priority` | 1 / 2 / 3 | On request (ST-TRACK-03): 1 high |
| `order` | number | Manual order (fractional) |
| `createdAt` | ISO time | |
| `archivedAt` | ISO time | Hidden from the start list; its sessions still count in history |

## 2. `session:<id>` (`timer.session`): one stretch of timed work

| Field | Type | Meaning |
|---|---|---|
| `trackId` | string | The `track:` id; absent = No Task |
| `title` | string | Track title copied at start, so readers never join (renaming a track rewrites it on that track's sessions) |
| `mode` | `stopwatch` / `countdown` / `pomodoro` | How it was timed |
| `plannedSec` | integer | Countdown or focus length; absent for stopwatch |
| `startedAt` | ISO time, required | Instant it started |
| `pausedAt` | ISO time | Set only while paused |
| `pausedSec` | integer | Total paused seconds so far |
| `endedAt` | ISO time | **Absent while running** |
| `durationSec` | integer | Set on stop: `endedAt − startedAt − pausedSec`. **Absent while running** |
| `dayKey` | `YYYY-MM-DD` | Phone's local date of `startedAt` |
| `timeZone` | IANA zone | Zone at start (display and day math) |
| `source` | `timer` / `manual` | `manual` = added after the fact (ST-EDIT-02) |
| `note` | string ≤ 500 | Optional |
| `endsAt` | ISO time | Countdown only: when it will reach zero (`startedAt + plannedSec + pausedSec`); drives the end alert and widget |
| `deletedAt` | ISO time | In the Trash; removed 30 days later on open |

Rules (each one a test, `checklist.md`):

- **Time is never counted by ticks.** Elapsed is always `now − startedAt − pausedSec`
  (minus `now − pausedAt` while paused). Survives app kill, reboot, page reload.
- **One running session at a time** in the basic preset (`settings.multi` false). Starting
  another stops the running one first (one write each). `multi` true: on request.
- **Midnight:** on stop, a session that crosses local midnight is saved as two records, one per
  day, so `dayKey` totals are exact. The split happens at stop, never while running.
- **Readers count** only records with `durationSec` and no `deletedAt`. A running one (no
  `endedAt`) may be shown live.
- **Forgot to stop:** a session running longer than `settings.forgotHours` (basic 4 h) shows
  "Still Going?" on open with "Keep", "Stop at <last-active time>" and "Edit" (ST-EDIT-03). Nothing
  changes until the person picks.

## 3. `reminder:timer-<sessionId>` (shell `reminder:` record): the end alert

Written only for a countdown or pomodoro phase, when it starts or resumes; deleted on pause, stop
or reset. Fields the engine reads (`docs/NOTIFICATIONS.md`): `at` = `endsAt`, `title` (track
title or "Time's Up"), `notes` ("1 h done"), `reminderType` from `settings.endAlert`
(`timeSensitive` basic; `alarm` rings through Silent and Focus via AlarmKit; `normal`).
`$type` `timer.end`. Alarm caveats, from the alarm agent (2026-11-28): the alarm's fixed 9-minute
Snooze shows on a timer's end (alarm `docs/primitives/alarm/shell/alarm-gaps.md` gap 2); AlarmKit
declined or iOS < 26 silently falls back to Time Sensitive and the page cannot see it (gap 1);
Apple bug: alarms late or silent until the phone wakes (forum 846063, iOS 26.0–27.0 RC). Never an
AlarmKit countdown presentation as well as the `activity:` card (`shell/live-timer.md`). The engine's Done on the alert stops the session (shell writes `done`; the
page or a tool completes the stop on next read).

## 3b. Page-written mirrors for the widget and the card

Derived, rewritten by the page; never read by other Sidekicks (they read `session:`).

- `running:self` (`timer.running`): `{ title, emoji, color, startedAt, endsAt?, pausedAt?, sessionId }`
  while a session runs; deleted on stop. Widget source `{ record: 'running:self' }`.
- `total:<YYYY-MM-DD>` (`timer.total`): `{ sec, byTrack: [{ trackId, title, color, sec, goalSec }] }`
  rewritten on every stop, edit, delete. Widget source `{ record: 'total:{today}' }` reads 0 at
  midnight by itself.
- `activity:<sessionId>` (shell-owned `midas.activity`, `shell/live-timer.md`): the Lock Screen card.

## 4. `settings:self` (`timer.settings`, Make It Yours)

Every variation in `blocks/` is one field. `preset`: `basic`, then the look/behaviour presets
listed in `recipe.md`, or `custom` after one option changed.

| Field | Values (basic first) | Block |
|---|---|---|
| `startMode` | `countdown`, `stopwatch`, `pomodoro` | ST-RUN-01 |
| `defaultMin` | 60, 25, 45, 90, any 1–600 | ST-RUN-01 |
| `focusMin` / `breakMin` / `longBreakMin` / `rounds` | 25 / 5 / 15 / 4 | ST-RUN-04 |
| `autoNext` | `false`, `true` | ST-RUN-04 |
| `overtime` | `count`, `stop` | ST-RUN-03: at zero keep counting up in a second colour, or stop |
| `endAlert` | `timeSensitive`, `alarm`, `normal`, `off` | ST-OUT-01 |
| `endSound` | `bell`, `chime`, `soft`, `off` | ST-RUN-03 (in page only) |
| `face` | `digits`, `ring`, `drain`, `minimal` | ST-LOOK-02 |
| `showSeconds` | `true`, `false` | ST-LOOK-02 |
| `theme` | `auto`, `light`, `dark` | ST-LOOK-01 |
| `accent` | hex, basic `#E8590C` | ST-LOOK-01 |
| `font` | `system`, `rounded`, `mono`, `serif` | ST-LOOK-01 |
| `goals` | `true`, `false` | ST-GOAL-01 |
| `streak` | `false`, `true` | ST-GOAL-03 |
| `dayStarts` | `00:00`, any `HH:MM` up to `06:00` | ST-STAT-01 (night owls) |
| `weekStarts` | `mon`, `sun` | ST-STAT-02 |
| `forgotHours` | 4, 2, 8, `off` | ST-EDIT-03 |
| `multi` | `false`, `true` | ST-RUN-05 |
| `home` | `start`, `today`, `tracks` | ST-NAV-01 |

## 5. Not mapped yet (shell)

- A Live Activity for the running timer: `shell/live-activity-timer.md`.
- Start / stop from the widget, Control Center or Siri: `shell/timer-controls.md`.
- Widget `timer` piece counting **up** from `startedAt` (stopwatch): check `style` values in
  `docs/WIDGETS.md` (countdown, relative, time); count-up may need a new style.
