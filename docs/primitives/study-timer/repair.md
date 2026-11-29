# Timer: what is built, and how repair adds the rest

Written 2026-11-28, when the basic Timer Sidekick was built (`sidekicks/timer/`, id `timer`; the
primitives keep the folder name `study-timer`). The repair agent (`runner/agents/timer.md`) reads
this file to add an option a user asks for. Every option under "Options repair can add" is **off**
in the base and comes **on request**. For each one: what to change in the records, in the page and
in the tools. The design behind each option is in the block file named in the title
(`blocks/run.md`, `blocks/tracks.md`, `blocks/history.md`, `blocks/outside.md`, `blocks/look.md`,
`blocks/extras.md`).

## Founder decisions, 2026-11-28 (the basic build)

- The founder saw the primitives and the prototype (`docs/mockups/study-timer-2026-11-28.html`)
  and gave the go to build (relayed by the lead, 2026-11-28).
- The five picks on the prototype were still open at build time. The build uses the proposed
  defaults: no Lock Screen card yet (shell gap), a session past midnight split per day, the end
  alert as a time-sensitive banner, Pomodoro as a preset (not the default), nothing at stake.
- **To-Do link (founder, 2026-11-28; PRODUCT.md section 3 changed):** "I click the study timer,
  and it checks the task in to-do as well." The timer reads To-Do's `todo.item` records and may
  tick one only as the direct result of a person's tap in the timer. Nothing writes to To-Do in
  the background or on agent initiative; no voice tool ticks a to-do. The shell piece (cross-read
  plus write-on-tap) is built by one owner for every Sidekick
  (`docs/primitives/daily-progress/shell/cross-sidekick-read.md`); the timer degrades cleanly
  without it.

## The base as built

| Part | Where in `index.html` | Records | Tool |
|---|---|---|---|
| Timer home: track chip, face, length chips (25 45 60 90, any length, ∞), Start, today's total | `timerHtml`, `readyHtml`, `trackChipHtml`, `chosenMode`, `chosenMinutes`, `lengthSheetHtml` | | `timer.start` |
| Start (stops a running one first; a second tap within a second is ignored) | `startTimer`, `newSession` | `session:` | `timer.start` |
| Running face: countdown or count-up, Pause / Resume, Stop, +5 | `runningHtml`, `faceHtml`, `pauseSession`, `resumeSession`, `extendSession`, `extended` | `session:` | `timer.pause`, `timer.resume`, `timer.extend` |
| Time from the clock, never from ticks | `elapsedSec`, `leftSec`, `pausedSoFar` | | |
| Stop: saved with Undo; under 10 s not saved; past the day's start, one record per day | `stopSessionAt`, `stopped`, `splitByDay`, `undoLast` | `session:` | `timer.stop` |
| Zero: sound, then counts up past zero ("At Zero: Keep Counting"), or ends at zero ("Stop") | `tickOnce`, `playEnd`, `settled` | | |
| Pomodoro: focus = one session; breaks in page memory only; rounds dots; long break | `startBreak`, `nextFocus`, `breakHtml`, `roundsHtml` | `session:` (mode `pomodoro`) | `timer.start` (mode) |
| End alert (banner, alarm or off; no Snooze) | `alertFor`, `outsideOps`, `syncOutside` | `reminder:timer-<sessionId>` | every tool that changes a session |
| Tracks: list with time, goal ring, ▶ / ■; add, edit, archive with Undo | `tracksHtml`, `goalRingHtml`, `trackSheetHtml`, `saveTrack`, `retitleSessions`, `archiveTrack`, `goalPeriodSec` | `track:` | `timer.track_add`, `timer.track_edit`, `timer.track_archive` |
| Today: total, stacked bar, per track, sessions; tap one to edit | `todayHtml`, `stackHtml`, `dayTotals` | | `timer.report` (day) |
| Week: 7 bars stacked by track colour, earlier weeks | `weekHtml`, `weekDays` | | `timer.report` (week) |
| Edit a session, Add Time (15 / 30 / 60 or start and end), Delete with Undo | `sessionSheetHtml`, `saveSession`, `handSession`, `spanProblem`, `deleteSession` | `session:` (`source: manual` when added) | `timer.edit_session`, `timer.add_time`, `timer.delete_session` |
| Deleted Sessions for 30 days, Restore | `trashHtml`, `restoreSession`, `expiredTrash` | `deletedAt` | `timer.restore_session` |
| Still Going? (Keep, Stop at its zero or the last time Timer was open, Edit) | `stillGoingHtml`, `forgotten`, `forgottenStopMs`, `keepGoing`, `markSeen` | `lastSeenAt`, `forgotKept` | `timer.stop` (at) |
| Settings: five presets and every option | `settingsHtml`, `setOption`, `applyPreset`, `settingsFrom`, `presetSettings` | `settings:self` | `timer.set_setting`, `timer.apply_preset` |
| Widget "Timer": the running countdown or stopwatch, else today's total and top tracks | `widgetRecord`, `publishWidget`, `runningMirror`, `totalRecord` | `widget:main`, `running:self`, `total:<day>` | |
| To-Do rows in the track picker (open to-dos, Today's first); a to-do's timer has Done = tick in To-Do + stop; Undo unticks | `todoPickerHtml`, `readTodos`, `writeTodo`, `findTodo`, `finishTodo`, `openTodos`, `tickPatch` | `session.ref` `{ type, sidekick, key }` | none (a tick is a person's tap only) |
| "?" menu: Settings, Add Widget (only on a shell that has the sheet), Deleted Sessions, How Timer Works | `helpMenuHtml`, `requestHomeScreen`, `howHtml` | `request:` | |
| On open: old trash removed, ended countdowns saved, outside records brought in step | `tidyOnOpen` | | |

The pure code (time, records, totals, the alert, the widget) sits in `TimerLogic` between the
`copied from index.html` markers. `tools.js` carries the same block. Any edit to that block must
be copied into `tools.js` exactly as written.

The todoBridge part of the page (`askShell`, `readTodos`, `writeTodo`) is the one place that talks to To-Do. Ops
(the proposal recorded in the round brief, 2026-11-28): read `{op:'read', type:'todo.item'}` →
`{ ok, records: [{ key, value, sidekick }] }`; tick `{op:'update-shared', sidekick, key, patch}`
with `{ done: true, completedAt }`, the same fields a notification's Done writes (To-Do makes a
repeat's next copy when it next opens). Any `ok: false` means no To-Do rows. `manifest.json`
`reads` stays `[]` until the deploy gate takes record types (`todo.item`): today it takes only
dot-less ids.

Page memory only (`state` in `runTimerPage`), never saved: the chosen track and length on the
home face (`state.trackId`, `state.length`), the Pomodoro round and break (`state.pomo`).

## Options repair can add (all are off; a user asks for one)

Rules that apply to every option:

- A new field is optional, and it goes into `manifest.json` `types` in the same change. Do not
  rename or remove a field. **Daily Progress reads `session:` and `track:`**: never change what
  `durationSec`, `dayKey`, `trackId` or `deletedAt` mean.
- Any option a person can act on also becomes a tool: add it to `agent.tools` and add a handler
  to `tools.js` (CLAUDE.md, "Every Sidekick is agent-connected").
- If the option touches `TimerLogic`, copy the block into `tools.js` again.
- New words on screen follow `docs/WRITING.md`.

### Remember last track and length (ST-RUN-01)

The base forgets the chosen track and length when Timer closes. Add optional `lastTrackId` and
`lastMin` to `settings:` (`timer.settings`), write them in `startTimer`, read them in `readAll`
into `state.trackId` / `state.length`. No tool change.

### Track's own length (ST-TRACK-02)

`track.defaultSec` exists and `startMinutes` already uses it; the base has no control for it. Add
a Length row to `trackSheetHtml` (stepper in 5 minutes), save it in `saveTrack`. Tool: add a
nullable `minutes` to `timer.track_edit` and `timer.track_add`.

### Priority (ST-TRACK-03)

`track.priority` (1–3) exists in the schema. Add a flag row to `trackSheetHtml`, sort in
`liveTracks` by priority then `order`. Tool: nullable `priority` on `timer.track_edit`.

### Reorder tracks (ST-TRACK-01)

`track.order` exists. Add Move Up / Move Down in `trackSheetHtml` (no drag: one finger). Tool:
`timer.track_move` with `track` and `direction`.

### Whole-day goal (ST-GOAL-02)

New optional `dayGoalMin` in `settings:`. Show a ring next to the total in `todayHtml` and a
line on the widget (`totalRecord` gets an optional `goalSec`; add it to `timer.total`). Tool:
`timer.set_setting` gets the field (add to `SETTABLE` and `OPTIONS`).

### Streak (ST-GOAL-03)

Off unless asked; never a nag, never a "you lost it" message. Count days in a row with any
session (or the day goal met) from `dayTotals`, show "3 days" under the total. No new record:
computed on open. A setting `streak: true` in `settings:` turns it on.

### Estimate vs actual (ST-GOAL-04)

`plannedSec` is already on countdown sessions. In `todayHtml` session rows, show "45 of 60 min".
No record change.

### Month view or heatmap (ST-STAT-03)

A third segment "Month" next to Today and Week in `segHtml`; a calendar grid shaded by
`dayTotals(...).sec`. Page only. Tool: `timer.report` gets `period: "month"` (add to its enum;
handler walks the month's days).

### Swipe to delete (ST-EDIT-04)

The base deletes from the session sheet. A swipe needs touch handlers on `.trow` rows in
`todayHtml` and a Delete button revealed; keep the same `deleteSession` and its Undo.

### Note prompt after Stop (ST-X-06)

`session.note` exists and is editable in the sheet. On request only (forced notes are hated):
after `stopSessionAt`, open the session sheet on the saved session. A setting `askNote`.

### Several timers at once (ST-RUN-05, ST-X-10)

The base runs one: `startTimer` stops the others. Add a setting `multi: true`; when on, skip the
stop loop in `startTimer` and in the `timer.start` handler, and list running sessions in
`timerHtml`. `running:self` mirrors the newest only (the widget shows one); say so.

### Flowtime (ST-X-13)

Pomodoro variant: focus counts up, break = focus / 5. A new `startMode` value `flowtime` (add to
the enum: adding a value is allowed) handled in `chosenMode`, `breakHtml` and `startBreak`.

### Interruption log (ST-X-07)

New optional `interruptions` (integer) on `session:`. A "+1" button on the running face in
`runningHtml`. Tool: `timer.interrupted`.

### Export CSV (ST-X-05)

A "Copy as Table" item in the "?" menu (`helpMenuHtml`) that puts CSV of `session:` records on
the clipboard (`navigator.clipboard.writeText`). No download, no share sheet (shell). jess's
`timer.report` already answers "how much this month" by voice.

### Ambient sound (ST-X-01)

Only a generated tone or noise from `AudioContext` while the page is open (`playEnd` shows how).
Sound with the page closed, or music files, is shell work: case 5.

### Faces, colours, themes (ST-LOOK-01, ST-LOOK-02)

All in Settings already (`OPTION_ROWS`). A new face is a new `face` enum value and a branch in
`faceHtml`. A new accent is a new value in `OPTIONS.accent` and `ACCENT_NAMES`.

### Widget changes (ST-OUT-03)

Change `widgetRecord` and bump `WIDGET_VERSION`. A Start / Stop button on the widget, a
count-up timer piece other than `relative`, or a widget per track are shell gaps
(`shell/timer-controls.md`): case 5.

### Lock Screen and Dynamic Island card (ST-OUT-02)

Shell gap: the shell's `activity:` record does not take a count-up or a paused timer yet
(`shell/live-timer.md`). Case 5 until the shell has it; then write `activity:` from
`outsideOps`.

### Control Center, Siri, Action button (ST-OUT-04)

Shell gaps (`shell/timer-controls.md`). jess voice already reaches every tool. Case 5.

### Keep the screen on (ST-OUT-05)

`navigator.wakeLock.request('screen')` while a timer runs and the face shows; works only when
WKWebView allows it. Otherwise case 5 (shared brief with Recipes).

### Not offered (blocks/extras.md, never list)

App blocking (ST-X-02), trees or pets that die (ST-X-03), leaderboards and study groups
(ST-X-04), Apple Health (ST-X-09), idle detection (ST-X-14), ticking a to-do without a tap
(on Stop, on a timer, by voice). These are case 5, or wait for the founder.
