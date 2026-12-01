# Outside the page (VN-OUT)

A Sidekick page has no native API (PRODUCT.md 5, guideline 4.7.2). Everything outside the page is
drawn and run by the shell; the page reaches it by writing records.

| ID | Name | Tag | Default |
|---|---|---|---|
| VN-OUT-01 | Widget | core | small: record button + last note; medium: + 2 latest |
| VN-OUT-02 | Control Center / Action Button start | core (shape B), on request (A) | "New Voice Note" control opens the page recording |
| VN-OUT-03 | Live Activity while recording | core (B) | timer + Stop on Lock Screen and Dynamic Island |
| VN-OUT-04 | "Remind me to…" → Reminders | on request | — |
| VN-OUT-05 | Voice note on an alarm | on request | — |

| ID | Needs |
|---|---|
| 01 | widget builder has it; lacks "open with a route" tap and a "latest N" source (`shell/widget-gaps.md`) |
| 02 | `shell/native-recorder.md` §3 (control + App Shortcut, `openAppWhenRun` pattern) |
| 03 | `shell/native-recorder.md` §2 |
| 04 | cross-app write is out of scope (PRODUCT.md §3); jess routes it to the Reminders tool instead [U] |
| 05 | alarm reads `voice:` via shared brief `docs/primitives/daily-progress/shell/cross-sidekick-read.md`; alarm sound from a file is the alarm agent's shell brief |

---

### VN-OUT-01 Widget (blueprint, WIDGETS.md format)

One glance answers: "start a note now / what did I last say?"

| Size | Shows | Taps |
|---|---|---|
| small (required) | big red mic circle; under it the last note's title (1 line) and "2:14" | anywhere → open; mic → open and record (gap: route) |
| medium | mic left; right: the 2 latest notes, title + time · length | row → open that note (gap: route) |
| large | none | — |

| State | Shows |
|---|---|
| Empty | the mic and "No Notes" |
| All done | n/a |
| Midnight | nothing changes (no day keys) |

Records read: `voice:` latest 2 by `recordedAt`, not deleted. Today's sources cannot do this
(`records` needs `when` or `sum`) → page writes `widget:main` with the two latest titles baked
into the description and rewrites it after each save (`version` bump) until the shell has a
"latest" source.
Colours: background `{ light: '#FFFFFF', dark: '#1C1C1E' }`, mic `{ light: '#E5484D', dark: '#FF6369' }`.
Gaps: `shell/widget-gaps.md`.

### VN-OUT-02 Start from outside

6 of 13 apps (Action Button / Control), 1 press (A §2). Shape B: "New Voice Note" control and
App Shortcut ("New voice note in Midas"); Action Button runs it. Opens Midas on the Sidekick
recording (Face ID if locked). `AudioRecordingIntent` (record without unlocking) is a spike:
reports of it failing on the Lock Screen on iOS 26 (W §2).

### VN-OUT-03 Live Activity

5 of 13 apps. Lock Screen: red dot, "Recording", timer, Pause, Stop. Dynamic Island compact: red
dot + timer. Started only in the foreground (W).

### VN-OUT-04 "Remind me to…" (on request)

Whisper Memos pins "Remind me to…" memos (A §4.5); reminders are use case #3 (L). Voice Notes
does not write `reminder:` records of another Sidekick (no cross-app write). Path: jess hears it
and calls the Reminders tool.

### VN-OUT-05 Voice note on an alarm (on request)

Alarm Sidekick lists `voice:` notes (title, length) to pick as the sound. Shape in records.md §5.
