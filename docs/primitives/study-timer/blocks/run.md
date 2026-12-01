# Running a timer (ST-RUN)

The start-to-stop path. Hate #1 in the research is extra taps, popups and screens on this path
(group C §1, ~338 low reviews), so every pattern here is measured in taps. Research: midas-intel
`docs/research/study-timer/` group A (A), group B (B), group C (C), group D checklist (D#).

| ID | Name | Tag | Default variation |
|---|---|---|---|
| ST-RUN-01 | One-tap start | core | Big Start, last track and length preselected |
| ST-RUN-02 | Running face, pause, stop | core | Digits, Pause and Stop, no end screens |
| ST-RUN-03 | Zero and overtime | core | Alert, then keep counting up in a second colour |
| ST-RUN-04 | Pomodoro cycles | core as an option (preset "Pomodoro") | 25/5, long break 15 after 4, auto-next off |
| ST-RUN-05 | Several timers at once | on request | — |
| ST-RUN-06 | Extend (+5) | core | "+5" on the running face |

Page limit for all: page JavaScript stops in the background. Time is computed from the
`session:` timestamps on every draw and on `visibilitychange`, never from ticks (D1–D4).

---

### ST-RUN-01 One-tap start

**Tag:** core (C §1 "start with one click", lost lock-screen restart; C §16 forced task pick;
A: Toggl Play, Apple Clock presets/Recents).
**Variations:** A. Big Start under the face, last-used track and length preselected (Toggl,
Apple Clock Recents). B. Track rows each with ▶ (Toggl list, YPT subjects). C. Dial (Forest;
hated after the 2026 redesign: "preset duration is totally gone. Now you have to use the dial").
**Default variation:** A, with B on the Tracks view.

**What it is.** Opening the page shows the timer ready to go: one tap starts it. Length chips and
the track picker change it without a screen.

**Anatomy.** Face (ST-LOOK-02) centred, 72 pt tabular digits. Under it: length chips
`25` `45` `60` `90` `∞` (∞ = stopwatch), 36 pt pills, selected filled `--accent`. Track chip
above the face ("Math ▾", or "No Task ▾"). Start: 76 pt circle, `--accent`, "Start" 17 pt
semibold. Today's total under the button, 15 pt `--ink-2` ("2 h 10 today").

**States.** Ready (no running session). Running → ST-RUN-02. Paused. A session left running
over `forgotHours` → ST-EDIT-03 first.

**Interactions.** Tap Start: writes `session:<id>` (`startedAt` now, `mode`, `plannedSec`,
`endsAt` for countdown, `trackId`, `title`, `dayKey`, `timeZone`), the end `reminder:` and the
`activity:` card record; the face switches in place (no new screen). Tap a chip: sets the length
(saved as `defaultMin` for that track when the track has none). Tap the track chip: sheet of
tracks + "No Task" + "New Track". Long press Start: "Start Stopwatch" / "Start Pomodoro".
Double tap guard: a second Start within 1 s does nothing (D37).

**Words.** "Start" · "No Task" · "New Track" · "2 h 10 today" · chip labels "25", "45", "60",
"90", "∞".

**Data.** writes `session:`, `reminder:timer-<id>`, `activity:<id>`; reads `track:`,
`settings:self`.

**Needs.** Page alone; Lock Screen card and widget start: `shell/live-timer.md`,
`shell/timer-controls.md`.

**Edge cases.** D33 one tap, D34 a second start stops the first (basic, `multi` false),
D37 double tap, C §16 no task needed.

**Tests.** Given no session, when Start is tapped, then exactly one `session:` exists with
`startedAt` within 1 s of now and no `endedAt`. Given Start tapped twice in 300 ms, then one
session. Given a running session, when Start on another track, then the first has `endedAt` and
`durationSec` and the second runs.

**Evidence.** C §1 (Forest 159 regression reviews), C §16, A §3 fastest starts.

---

### ST-RUN-02 Running face, pause, stop

**Tag:** core. **Variations:** A. Pause + Stop under the face (Flow, Be Focused). B. Tap the face
to pause (Apple Clock). C. Stop asks a title or rating (Focus Keeper; hated: "I don't want to
HAVE to give a title").
**Default variation:** A; B also works; never C.

**What it is.** While running, the face counts; Pause freezes it; Stop saves the session and
returns to Ready in place, with "Saved 47 min · Undo" for 4 s. No reward, rating or confirm screen.

**Anatomy.** Face counts down (countdown) or up (stopwatch). Track title above, 17 pt. Two 64 pt
circles: Pause (`--ink` outline), Stop (`--red` tint). "+5" small pill (ST-RUN-06) for countdowns.
Progress ring or drain per `face`.

**States.** Running, paused (digits dimmed 50%, "Paused" label, Resume replaces Pause),
reopened after hours (correct at once from timestamps), ended while closed (ST-RUN-03).

**Interactions.** Pause: writes `pausedAt`, deletes the end `reminder:`, sets `activity.pausedAt`.
Resume: adds `now − pausedAt` to `pausedSec`, clears `pausedAt`, rewrites `endsAt` and the
`reminder:`, moves the card's `start`/`end`. Stop: writes `endedAt`, `durationSec`; splits at
local midnight if crossed (records.md §2); deletes `reminder:` and `activity:`. Undo restores the
running session as it was (page memory only).

**Words.** "Pause" · "Resume" · "Stop" · "Paused" · "Saved 47 min" · "Undo".

**Data.** `session:` fields above; `reminder:`; `activity:`.

**Needs.** Page alone.

**Edge cases.** D1–D4, D16, D17, D36, D38 (a stop under 10 s is not saved: "Too Short", Undo
keeps it), D44 (logged = real time).

**Tests.** Given a 60 min countdown started at T, when the page reloads at T+30 min, then the face
shows 30:00 ±1 s. Given paused 10 min then resumed, then `endsAt` moved by 10 min and the
`reminder:` `at` equals the new `endsAt`. Given stopped, then no `reminder:timer-` and no
`activity:` record remain.

**Evidence.** C §1 end-screen quotes (Forest "claim rewards", Focus Keeper title), C §3, D1–D4.

---

### ST-RUN-03 Zero and overtime

**Tag:** core. **Variations:** A. Alert, keep counting up past zero in `--amber` ("+3:12") until
Stop (Session, Flow overtime; D45). B. Stop at zero and save planned length (Forest, Focus
Keeper). **Default variation:** A (`overtime: count`).

**What it is.** At zero the end alert fires (ST-OUT-01); in the page a sound plays (`endSound`).
The face keeps counting up so time worked past the alert is real; Stop saves the actual time.

**States.** Ended while page open: sound + face turns amber. Ended while closed: on open the face
shows "+12:40" overtime (A) or "Done · 60 min" saved (B, `endedAt` = `endsAt`).

**Interactions.** Stop as ST-RUN-02. "+5" restarts a 5-minute countdown in the same session
(`plannedSec += 300 + overtime`).

**Words.** "Time's Up" (alert title when no track) · "+3:12" · "Done · 60 min".

**Data.** `session:` (`endsAt`, `plannedSec`), `settings.overtime`, `settings.endSound`.

**Needs.** Page alone (in-page sound plays only while open).

**Edge cases.** D4, D44, D45, D27.

**Tests.** Given a 1-minute countdown with `overtime: count`, when the page opens 3 min later,
then the face shows +2:00 and the session has no `endedAt`. With `overtime: stop`, then the
session has `endedAt` = `endsAt` and `durationSec` 60.

**Evidence.** C §11 rigid durations ("no count-up" deal-breaker), D44–45.

---

### ST-RUN-04 Pomodoro cycles

**Tag:** core as an option (15 of 21 apps; C §11 "I just want a friggin pomodoro timer").
**Variations:** A. Focus/break pairs, long break after N (Focus Keeper, Be Focused, Pomofocus).
B. Flowtime: count up, break = a fifth of focus (Flow-style; on request). **Default:** A,
reached by the "Pomodoro" preset or long press Start.

**What it is.** A pomodoro session is one `session:` per focus phase (breaks are not logged as
work); the face shows "Focus 2 of 4" and the break countdown between them.

**Anatomy.** Dots under the face (● ● ○ ○) for rounds. Break face in `--green`.

**Interactions.** At a focus end: alert, then the break starts only on tap ("Start Break") unless
`autoNext`. Skip Break. Stop ends the cycle.

**Words.** "Focus" · "Break" · "Long Break" · "Start Break" · "Skip" · "2 of 4".

**Data.** `session:` with `mode: pomodoro`; break phase kept in page memory and in the card
record only; settings `focusMin`, `breakMin`, `longBreakMin`, `rounds`, `autoNext`.

**Needs.** Page alone; each phase end is a `reminder:`.

**Edge cases.** D16–D18 per phase; a break ending while closed shows "Break Over" on open.

**Tests.** Given 4 rounds completed, then 4 `session:` records with `mode: pomodoro` and the
fourth break is `longBreakMin`.

**Evidence.** A table row 1 (15/21), C §11.

---

### ST-RUN-05 Several timers at once

**Tag:** on request (1 of 21 apps, Apple Clock). `settings.multi`. Each running session gets its
own row with a mini face; day totals count each session (overlap allowed, D35 says "counted
once" is the other choice; founder picks when requested).

---

### ST-RUN-06 Extend (+5)

**Tag:** core (3 of 21, but cheap; daily-planner DP-FOC-02 "−5 / +5" is core there).
Tap "+5": `plannedSec += 300`, `endsAt` and the `reminder:` move (D18). Words: "+5".
Tests: given `endsAt` E, when +5 tapped, then `endsAt` = E + 5 min and the reminder `at` matches.
