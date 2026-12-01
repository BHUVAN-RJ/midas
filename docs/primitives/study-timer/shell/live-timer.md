# Shell brief: a running timer on the Lock Screen and in the Dynamic Island, 2026-11-28

**Status:** draft, not approved to build. Shared brief (classic Sidekicks round): study-timer,
recipes (cook timers), alarm and daily-planner use the same record. The founder decides whether
and when.

**One record shape, not two.** This brief extends shape 1 ("Declarative, like `reminder:`") of
daily-planner's draft `docs/primitives/daily-planner/shell/live-activity.md`: the same shell-owned
`activity:<id>` record (`midas.activity`, in `shell/sdk/shell-types.js` next to `widget:` and
`request:`), plus three optional fields for count-up, pause and buttons. A planner task's record
stays valid as is.

Read first: `docs/NOTIFICATIONS.md`, midas-intel `docs/research/ios-notifications-reference.md`
(L01–L10), midas-intel `docs/research/study-timer/group-d-platform.md` §1 and checklist 23–30.

## Goal

While a Sidekick's timer runs and Midas is closed, the person sees it on the Lock Screen and in the
Dynamic Island, counting on its own, and can pause or stop it there. Timers are on the Lock Screen
in 11 of 21 apps studied (group A); a Live Activity out of sync or stuck at 0:00 is a named hate
(group C §10, group D 23, 26).

## The record (`activity:<id>`, shell-owned)

| Field | From | Meaning |
|---|---|---|
| `title` | daily-planner | ≤ 200 characters |
| `icon` | daily-planner | one emoji |
| `colour` | daily-planner | `#RRGGBB` |
| `start` | daily-planner | ISO instant the timer counts from |
| `end` | daily-planner | ISO instant it reaches zero; **absent = counts up** (stopwatch) — new: optional |
| `taskId` | daily-planner | the Sidekick's own id for what is timed (study-timer: `session:` id) |
| `pausedAt` | **new** | set while paused: the card shows the frozen time (`Text(timerInterval:pauseTime:)`) |
| `buttons` | **new** | `["pause", "stop"]`, `["done"]` or absent (view only) |
| `pressed` | **new**, written by the shell | `{ button, at }` when the person taps a card button |

Paused time: when resumed, the page moves `start` (and `end`) forward by the pause, so the card
always draws from `start`/`end` alone. Fits in 4 KB.

## What the shell does

- Keeps one Live Activity per `activity:` record: creates it when the record appears with
  `start ≤ now` and Midas is in front (iOS rule: start needs the app in front, or a
  `LiveActivityIntent`), updates it when the record changes, ends it when the record is deleted.
- Draws: countdown `Text(timerInterval: start...end, pauseTime: pausedAt, countsDown: true)` and
  a `ProgressView`; count-up the same with `countsDown: false` and no bar.
- A button tap runs a `LiveActivityIntent` in the app's process: writes `pressed` on the record
  (via `RecordWriter`, same as notification Done/Snooze) and updates the card at once (pause
  freezes it). The page or a jess tool reads `pressed` and applies it to its own records
  (study-timer: pause/stop the `session:`), then clears `pressed`.
- At `end` with Midas suspended: the time stays at 0:00 and `staleDate = end` greys it; the alert
  is the Sidekick's own `reminder:` (Time Sensitive or AlarmKit), not the card. On next run the
  shell ends cards whose `end` passed more than 15 min ago (HIG: 15–30 min).
- Count-up over 8 h: iOS ends the card. The record stays; the page shows the right time.
- Live Activities off for Midas: writes `status: "disabled"` on the record; the Sidekick still
  works.

## One timer, one card: this card or AlarmKit's own timer

AlarmKit has its own timer (`AlarmConfiguration.timer`, iOS 26): a countdown Live Activity with
pause/resume that rings through Silent and Focus and survives a kill or reboot (group D §2). The
shell does not use it yet. A timer must never show two countdown cards. Two ways:

| | A. This card + a one-off alarm at the end (proposed default) | B. AlarmKit timer for countdowns |
|---|---|---|
| Card | `activity:` card, countdown and count-up alike | AlarmKit's card for countdowns; `activity:` card only for count-up |
| Ring | `reminder:timer-<id>` with `reminderType: "alarm"` at `end` (exists today; alarm agent confirmed it rings through Silent/Focus); a one-off alarm shows no countdown card of its own | AlarmKit rings itself |
| Pause/resume | page deletes/rewrites the `reminder:`; card frozen by `pausedAt` | native, in the card |
| Needs | this brief | new `request:` kind or record for AlarmKit timers; AlarmKit permission for every countdown |
| Without AlarmKit (declined, iOS < 26) | same card; ring falls back to Time Sensitive (alarm `docs/primitives/alarm/shell/alarm-gaps.md` gap 1: page cannot see the fallback) | no card at all for countdowns unless the shell falls back to A |

Rule either way: the shell never creates an `activity:` card for a session that has an AlarmKit
timer, and the end `reminder:` never uses an AlarmKit countdown presentation.

Known Apple issue: alarms can ring late or silently until the phone wakes (Apple forum 846063,
iOS 26.0 to 27.0 RC; also forum 825427, ~30% late with many alarms booked). Snooze on a timer's end
alarm: the alarm's fixed 9-minute Snooze shows; see alarm `alarm-gaps.md` gap 2 (snooze off /
length), not specced here.

## Open for the founder (merged with daily-planner's list)

0. A or B above.
1. Buttons in the first version (Pause, Stop) or view only.
2. One card for all of Midas, or one per Sidekick (the concurrent limit is shared).
3. Start from a widget / Control Center (needs a `LiveActivityIntent`; `shell/timer-controls.md`).

## App Review

Same as daily-planner's brief: the layout is the shell's SwiftUI; the page supplies values; no
native API exposed (4.7.2); no permission (4.7.3).

## Tests that can fail for their reason

Daily-planner's eight, plus:
- A record without `end` draws a count-up card; adding `end` turns it into a countdown (same card).
- `pausedAt` set: the card's time stops changing; cleared with `start` moved forward: it counts
  from the paused value, not from the original start.
- Tapping Pause on the card writes `pressed: {button: "pause"}` to that record only, never to
  another Sidekick's record.
- Deleting the `session:` (stop) and the page deleting `activity:` leaves no card.
