# Habits records

Unified records only (`$type` from `manifest.json` `types`). Day keys are local `YYYY-MM-DD`
strings, built from the date parts and never parsed through UTC.

## The day

A day runs until 4 AM by default (setting `day.starts`: `4am` or `midnight`). At 1:30 AM "today"
is still the day before: a check-in lands there. The shell's own `{today}` (widget day keys,
reminder `listen`) is local midnight; between midnight and 4 AM the reminder reads the new
calendar day's record (see CONCERNS note in `docs/process-notes/habits.md`).

## `habit:<id>` (`habits.habit`)

| Field | Meaning |
|---|---|
| `name` | 1-80 characters, as typed (first letter capitalised) |
| `cue` | optional, what it comes after ("dinner"; shown "After dinner") |
| `schedule` | `{ every: "day" }`, `{ every: "weekdays", weekdays: [0..6] }` (0 = Sunday), `{ every: "week", times: 1..6 }` |
| `startDay` | the day it was added; a check-in on an earlier day moves it back |
| `order` | position on Today |
| `pauses` | `[{ from, until? }]`; an open pause has no `until`; paused days never count as missed |
| `archivedAt` | archived: off Today, days kept, restorable |
| `shared` | true: mirrored to the space (sharing block) |
| `days`, `by` | only on the copy in a space: the done days (latest 730) and the owner's person id |

Editing a habit never rewrites past days.

## `day:<YYYY-MM-DD>` (`habits.day`)

`{ day, done: [habitId...], count, of }`. `done` lists the habits done that day (a habit's done
days are every day record holding its id). `count` = active habits done, `of` = active habits due
that day (at least `count`). Written only when something is checked or a change moves today's
`of`; recomputed by `dayRecordOps`. Ids of archived or deleted habits stay in `done`, so Restore
and Undo bring their days back.

## `reminder:daily` (`habits.reminder`)

The one daily reminder: `title` "Habits", `notes` the habit names, `time` "HH:MM", `at` the next
occurrence, `repeat: { every: "day" }`, `timeZone`, `reminderType: "normal"`,
`listen: { key: "day:{today}", field: "count", goal: 1, dayGoalField: "of" }` (quiet once every
due habit is done; NOTIFICATIONS 6.6). Made at 8 PM with the first habit; `set_reminder` changes
or deletes it. One iOS slot whatever the number of habits.

## Others

| Key | Type | Meaning |
|---|---|---|
| `hidden:habit-<id>` | `habits.hidden` | a deleted habit `{ hiddenAt, key, value }`; Undo puts it back |
| `profile:self` | `habits.profile` | `{ name }`, my name for friends |
| `share:self` | `habits.share` | `{ spaceId, me }`: the space I own |
| `pending:<id>` | `habits.pending` | `{ kind: "invite", spaceId, personId, at }`: an invite jess asked for; the page sends it and deletes the record |
| `glance:self` | `habits.glance` | `{ items, done, of, line }`: what the widget shows |
| `widget:main` | shell `midas.widget` | the widget blueprint |
| `settings:self` | `habits.settings` | every catalogue key |
| `~<spaceId>/space:info`, `~<spaceId>/person:<pid>` | shared types | docs/SHARING.md |
| `~<spaceId>/habit:<id>` | `habits.habit` | the shared copy (with `days`, `by`) |
