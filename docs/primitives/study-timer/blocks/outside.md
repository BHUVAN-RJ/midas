# Outside the page (ST-OUT)

How the timer reaches its person while Midas is closed. End alert in 18 of 21 apps, widget in 16,
Live Activity in 11 (A). The alarm not sounding is hate #5, a broken Live Activity hate #13 (C).

| ID | Name | Tag | Needs |
|---|---|---|---|
| ST-OUT-01 | End alert | core | shell has it (`reminder:` levels) |
| ST-OUT-02 | Lock Screen / Dynamic Island card | core | shell lacks it: `../shell/live-timer.md` |
| ST-OUT-03 | Widget | core (every Sidekick ships one) | partly: gaps below |
| ST-OUT-04 | Control Center, Siri, Action button | on request | `../shell/timer-controls.md` |
| ST-OUT-05 | Keep screen on while the face shows | on request | shared brief: recipes `docs/primitives/recipes/shell/keep-awake.md` |

---

### ST-OUT-01 End alert

**Variations** (`settings.endAlert`): `timeSensitive` (basic: through Focus; no sound with the
Silent switch on), `alarm` (AlarmKit, iOS 26+: rings through Silent and Focus, full screen),
`normal` (held by Focus), `off`. Shown in Make It Yours as "End Alert: Banner / Alarm / Quiet /
Off".

**Data.** `reminder:timer-<sessionId>` (records.md §3), written at start/resume, deleted at
pause/stop/reset, moved by +5.

**Words.** Notification title = track title or "Time's Up"; notes "60 min done".

**Edge cases.** D12–D22. Alarm caveats (fixed 9-min Snooze, silent fallback, Apple forum 846063):
records.md §3.

**Tests.** Given a countdown started, then one `reminder:timer-<id>` with `at` = `endsAt` and the
chosen `reminderType`. Given paused, then none. Given resumed, then one with the new `at`.

---

### ST-OUT-02 Lock Screen / Dynamic Island card

Page writes `activity:<sessionId>` `{ title, icon, colour, start, end?, taskId, pausedAt?,
buttons: ["pause","stop"] }` on start; updates on pause/resume/+5; deletes on stop. Reads
`pressed` on open and applies it (pause/stop the session), then clears it. Until the shell builds
it, the record is harmless (no type owner) — the prototype shows the card as a Lock Screen
preview.

---

### ST-OUT-03 Widget (blueprint, WIDGETS.md template)

One glance answers: **is a timer running, and how much have I done today?**

| Size | Shows | Taps |
|---|---|---|
| small (required) | Running: track emoji + title, live time (countdown to `endsAt`, or up from `startedAt`), colour ring. Idle: today's total "2 h 10", top track, "Start" button | Idle "Start": starts the last track's default length (gap 1). Running: opens the page |
| medium | small + today's per-track bars (top 3) and goal rings | Each track: ▶ (gap 1) |
| large | none | — |

| State | Shows |
|---|---|
| Empty (nothing saved yet) | "0 min today" + "Start" |
| All done (every goal met) | total with a closed ring "✓" |
| Midnight | `total:{today}` is a new key: the total reads 0 at midnight with no app run |

Records read: `{ record: 'running:self' }` (page-written mirror: `title`, `emoji`, `color`,
`startedAt`, `endsAt`, `pausedAt`; deleted on stop) and `{ record: 'total:{today}' }`
(`timer.total`: `sec`, `byTrack: [{ title, color, sec, goalSec }]`, written on every stop/edit).
Colours: track colours as `{ light, dark }` pairs; background `{ light: '#FFF8F2', dark: '#1B1410' }`.

Gaps (shell): 1. a widget button that starts a timer (new record + card) — `../shell/timer-controls.md`
gap 1; 2. `timer` piece counting up for a stopwatch — same brief, gap 2; 3. a paused running
timer: the `timer` piece cannot freeze (show "Paused" text via `if: '$run.pausedAt'` instead).
Built now without the gaps: running shows countdown only; stopwatch shows "Running since 10:05"
(`timer` style `time`).

---

### ST-OUT-04 / 05 (on request)

Control Center "Start/Stop", Siri "Start Math in Midas", Action button: `../shell/timer-controls.md`.
Keep screen on while the face is in front: recipes' keep-awake brief (C §14: battery complaints
when apps force the screen on, so off by default).
