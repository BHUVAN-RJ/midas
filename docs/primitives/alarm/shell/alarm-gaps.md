# Brief: shell gaps for the Alarm Sidekick, 2026-11-28

**Status:** Draft, not approved to build. The founder decides whether and when. Each gap is
independent; the core alarm (AL core blocks) works on the shell as built without any of them.

Labels: [C] confirmed in Apple docs or read in this repo's code; [R] reported; [U] not verified.
Research: midas-intel `docs/research/alarm/ALARMKIT-2026-11-28.md`.

## How you work

The four steps of `docs/briefs/notification-engine.md`: say the idea back; ask; propose a plan
and wait for "approved"; then build with tests (`CLAUDE.md`). Run `scripts/test-all.sh`.

## What the shell has today [C, code]

`AlarmBooking.swift`, `AlarmReminderShared.swift`, `AlarmCountdownActivity.swift`,
`ReminderPlanner.upcomingAlarms`: a `reminder:` with `reminderType: "alarm"` is an AlarmKit alarm;
one-off = `.fixed`, daily/weekly = `.relative` weekly; Snooze = `.countdown` with a 9 min
`postAlert` constant; sound `.default`; tint white; Stop/Snooze/Done App Intents; Time Sensitive
fallback when declined or before iOS 26. Info.plist and the widget extension are in place.

## Gap 1. Permission state the page can read (AL-HOME-04) — core

Today the page cannot tell that alarms are off: AlarmKit denied means the engine silently books
Time Sensitive notifications (no ring through Silent). Apple: "make it clear in your app's
interface that the alarm will not be scheduled" [C, WWDC25 230].

- Add to `{ op: 'shell' }` (or a new `{ op: 'alarms' }`): `alarms: 'authorized' | 'denied' |
  'notDetermined' | 'unsupported'` from `AlarmManager.shared.authorizationState`.
- A request `{ kind: 'alarms.permission' }` that asks (`requestAuthorization()`) when not
  determined, else opens the app's page in Settings.
- Tests: each state answered; denied → page banner shown (page test).

## Gap 2. Snooze length and snooze off per alarm (AL-SNOOZE) — on request

AlarmKit takes `postAlert` per alarm [C]. Read `snoozeMinutes` (1–60) from the record, default 9;
`snooze: false` books the alert without a secondary button. The countdown card's "rings again at"
uses the same number. Tests: 5 min snooze books `postAlert` 300; `snooze: false` has no button.

## Gap 3. Sound per alarm (AL-SOUND) — on request

AlarmKit plays a named file from the main bundle or `Library/Sounds`, under 30 s, loops since
26.1 [C/R]. Proposal: 6 to 8 bundled sounds (gentle to loud), `sound: '<name>'` on the record.
No volume or fade-in exists in AlarmKit [C, DTS]. A sound of the person's own (upload or voice
note, AL-VOICE) needs the file copied to `Library/Sounds` and cut to 30 s: separate, later.

Previewing a sound in the page (tap a sound row, hear it) needs page audio: the CSP has no
`media-src` today. Shared brief, not repeated here: voice-notes worktree
`docs/primitives/voice-notes/shell/page-audio.md`.

Voice note on an alarm (AL-VOICE, on request): read `voice:` records through the shared
`docs/primitives/daily-progress/shell/cross-sidekick-read.md`; recording is voice-notes'
`docs/primitives/voice-notes/shell/native-recorder.md`. Playing it as the ring is the
`Library/Sounds` copy above.

## Gap 4. Ring events written back (AL-HIST) — on request

Stop writes nothing to the record today (`StopAlarmReminderIntent`). Proposal: Stop, Snooze and
Done append `{ at, did: 'stopped'|'snoozed'|'done' }` to an `events` list on the record (last 30).
iOS 27: the app learns an alarm rang only when it next runs [R], so events land late. Also lets
the page show "Missed" if an alarm's time passed with no event.

## Gap 5. Widget on/off toggle (AL-OUT-02) — on request

Widget taps may not change `reminder:` records except tick (WIDGETS.md, Taps). A `toggle` on
`reminder:` `done` for `$type` `alarm.item` only would allow an on/off widget.

## Gap 6. Cancel a removed Sidekick's alarms (checklist 45) — core at build

AlarmKit alarms reportedly keep ringing after their app is deleted [R, forum 812273]. Inside
Midas: when a Sidekick is removed, the engine must cancel every AlarmKit alarm it booked for that
Sidekick (ids are derived from `reminder|<sidekickId>|…`). Check whether the engine already does
this when the records disappear [U]; if yes, add a test only.

## Not a gap: skip next

Done by the page by moving `at` (records.md section 3), on the engine as built [C code, U phone].
A shell-side `skip` field would be cleaner; not needed for v1.
