# Alarm Sidekick: build brief (2026-11-28)

Founder, 2026-11-28, after trying `docs/mockups/alarm-2026-11-28.html`: "Build according to
that." Decisions below are his, dated 2026-11-28 (chat with the `alarm` agent).

## 1. Decided (founder, 2026-11-28)

| # | Decision |
|---|---|
| D1 | Home: **Next Alarm Card**, next alarm big with "Rings in …". |
| D2 | **One-time alarms delete themselves after they ring** ("I don't need them staying in other alarms"). Only repeating alarms stay in the list. A one-time alarm still shows until it rings. |
| D3 | **No quick buttons** ("In 20 Min, In 1 H, In 8 H, last times": removed). |
| D4 | **Add / edit sheet = Apple Clock's layout**: time wheel on top, then rows Repeat (opens a day list), Label, Sound, Snooze; Delete Alarm at the bottom when editing. Not the chips layout of the prototype. |
| D5 | **Skip next**: keep. |
| D6 | Look: Plain by default; Night and Big stay as options the person can change. |
| D7 | **Snooze controls**: snooze length per alarm, and snooze off. Shell change approved ("add updates to the shell if needed"). |
| D8 | **Sounds**: a sound choice per alarm. Built-in sounds are **made by us** (composed in code, no licence), gentle to loud, replacing Apple's default as the start; plus **import your own sound**. Apple's ringtones and Apple Music cannot be used by any app (AlarmKit plays only files the app ships or imports, under 30 s). |
| D9 | **Wake puzzle**: not built now. When a person asks repair for one, repair must be able to build it and the repair must pass. Page-only pattern in section 4. |
| D10 | Widget: next alarm (as in the prototype). |

## 2. Shell work (new app build)

| Gap | Work |
|---|---|
| Snooze | Record field `snoozeMinutes` (1–60, default 9) sets AlarmKit `postAlert` and the countdown card's "rings again at"; `snoozeMinutes: 0` books the alert without a Snooze button. |
| Sound | Record field `sound`: a bundled name (`shell/Midas/Sounds/<name>.caf`) or `file:<id>` (an imported file, copied into `Library/Sounds`, cut to 30 s, converted to CAF). Missing or unknown → the Sidekick's default sound `sunrise` [U: founder may pick another default]. AlarmKit `AlertConfiguration.AlertSound.named`. |
| Preview | Request `{ kind: 'alarm.preview-sound', sound }`: the shell plays the sound for up to 5 s (the page has no audio). |
| Permission | `{ op: 'shell' }` answers `alarms: 'authorized' \| 'denied' \| 'notDetermined' \| 'unsupported'`; request `{ kind: 'alarms.permission' }` asks or opens Settings. |

## 3. Sidekick work

`sidekicks/alarm/` (index.html, manifest.json, tools.js) from `docs/primitives/alarm/` and the
prototype, with D1–D10; backend tests (logic, tools); widget record; repair agent
`runner/agents/alarm.md` + `TEMPLATE_BY_SIDEKICK`.

## 4. Wake puzzle, for repair (D9)

iOS always shows Stop on an AlarmKit alarm, so a puzzle cannot block Stop. Page-only pattern:

- The alarm gets `wake: { puzzle: '<kind>' }` (and `snoozeMinutes: 0`).
- When saving it, the page also writes **follow-up alarms** `reminder:<id>~wake<n>` (`$type`
  `alarm.followup`, `reminderType: 'alarm'`, `title` "Solve to Stop", `of: <id>`) at the alarm's
  time + 1, 2, … 10 minutes, with the alarm's `repeat` and the same skip.
- Opening the Sidekick while a wake check is due shows the puzzle full screen; solving it sets
  `done`-for-today on the follow-ups (moves their `at` past today, as skip does). Not solving →
  they keep ringing every minute.
- Editing, skipping, turning off or deleting the alarm does the same to its follow-ups.

The type `alarm.followup` is declared in the manifest from the start, and the Sidekick's tests
never assume an alarm has exactly one `reminder:` record, so a repair adding this passes.
