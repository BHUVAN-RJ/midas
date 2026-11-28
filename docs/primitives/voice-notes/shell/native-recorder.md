# Shell brief: native recorder (shape B only)

Brief only, not built; waits for the founder's A/B pick. From `recording-in-webview.md` §4B, §5
items 3–6. 2026-11-28. Policy fact: request records to a native API fall under guideline 4.7.2 on
its plain text (PRODUCT.md §5).

## 1. `audio.record` request kind

Page writes `request:<id>` `{ kind: "audio.record", action, note: "voice:<id>", quality }`,
`action` ∈ `start`, `pause`, `resume`, `stop`. Shell:
- `AVAudioRecorder` → `.m4a` AAC mono, 32 or 128 kbps; session `.playAndRecord` +
  `.allowBluetooth`; needs `audio` in `UIBackgroundModes` (lead-only files).
- Starts only in the foreground; continues locked and after leaving the Sidekick.
- Every 10 s writes a piece to `FileStore` and appends to the note's `parts` (same shape as the page).
- Interruption (call, Siri): pause; on `.ended` with `.shouldResume`, resume; route change keeps going.
- Stop: one file → `file`, `durationMs`, `peaks` (120 chars) on the note; `parts` cleared; request `done`.
- Listed by `{ op: "shell" }` capabilities so the page picks A or B at runtime.

## 2. Recording Live Activity

ActivityKit attributes in `MidasWidgets`: red dot, Sidekick name, timer (`Text(timerInterval:)`),
Pause/Resume and Stop as `LiveActivityIntent` buttons. Dynamic Island compact: dot + timer.
Ends on stop. Started only in the foreground.

## 3. Start from outside

"New Voice Note" `ControlWidget` + App Shortcut, `openAppWhenRun` (the proven "Ask jess" pattern,
`VoiceReminderControl.swift`): opens Midas on the Sidekick and starts recording. Action Button
runs the control. Spike, not promised: `AudioRecordingIntent` (iOS 18+) to record without
unlocking; 2026 forum reports show it failing on the Lock Screen on iOS 26.

## Tests

Start → note gets `parts` within 12 s; lock 60 s → `durationMs` ≥ 60 s; simulated interruption →
paused then resumed, one note; stop → `file` set, `parts` empty, Live Activity ended.
