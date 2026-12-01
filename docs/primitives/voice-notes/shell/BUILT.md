# Voice Notes: what the shell built (2026-11-28)

Contract: `docs/primitives/voice-notes/build-contract.md`, "Shell" items 1 to 10. Item 11 (new
microphone text) is dropped by the lead: the 2026-11-01 text stays.

## Built

- **Request** `audio.record` (start, pause, resume, stop, cancel) routed by `ShellRequestDispatch`
  to `VoiceNoteRecorder`; errors `busy`, `microphone`, `no-note`, `not-recording`, `failed`.
  Listed in `ShellRequests.supportedKinds` (last entry).
- **Same voice pipeline, extended** (`VoiceTranscriber.swift`): new options `.voiceNote`
  (`.playAndRecord` + Bluetooth HFP + speaker, no silence end, 12 h backstop, recogniser
  restarted in place when iOS ends it, stops after 5 quick failures), `transcribes = false`
  (audio only, microphone permission only), an audio sink on the same tap (built in a
  `nonisolated static` function), `suspendRecognition` / `resumeRecognition`, and the live
  engine's `resumeAudio` and route-change re-tap. Repair, jess and voice reminders take the old
  code path unchanged (`.listen`, no sink).
- **File**: AAC mono into `Application Support/VoiceNotes/<noteId>.caf` (24 kHz 32 kbps voice,
  44.1 kHz 128 kbps music), exported to m4a (passthrough, else re-encoded), saved with
  `FileStore.save` (queued for upload like `store.putFile`), note patched through `RecordWriter`.
- **Transcript**: words mapped to the note clock (pauses excluded); lines break at a gap
  >= 1.2 s or 20 words; record kept < 60 KB (transcript cut to 48,000 chars, segments dropped
  first, more than 2,000 segments never in the record, full `{ text, segments }` to
  `transcriptFile`).
- **Pause/resume**, interruptions (call, Siri) pause and resume when iOS says `shouldResume`.
  While paused the microphone stays on (orange dot) but nothing is written or transcribed: this
  keeps the app alive in the background so Resume works from the Lock Screen.
- **`audio`** added to `UIBackgroundModes` (project.yml and the generated Info.plist).
- **`{ op: "recorder" }`** on the store channel: `null` or `{ note, state, elapsedMs, level, text }`
  for the asking Sidekick only; never writes.
- **Live Activity** (`MidasWidgets/VoiceNoteActivity.swift`, attributes and intents in
  `Shared/VoiceNoteShared.swift`): red dot, time-title ("3:42 PM"), timer, Pause/Resume, Stop;
  Dynamic Island dot and timer.
- **"New Voice Note"** control (iOS 18) and App Shortcut: opens Midas, writes a `voice:` note for
  `voice-notes` (quality from its `settings:` record), starts recording, opens the Sidekick; no
  Voice Notes Sidekick listed: just Midas.
- **Crash recovery** at launch: a leftover `.caf` with its sidecar (saved every 10 s) is finished
  like a stop; leftover Live Activities end.
- **CSP** `media-src blob:`.

## Files

New: `shell/Midas/VoiceNotes.swift`, `VoiceNoteRecorder.swift`, `VoiceNoteAudioFile.swift`,
`VoiceNoteLiveActivity.swift`; `shell/Shared/VoiceNoteShared.swift`;
`shell/MidasWidgets/VoiceNoteActivity.swift`; tests `shell/MidasTests/VoiceNotePartsTests.swift`,
`VoiceNoteRecorderTests.swift`.
Changed: `VoiceTranscriber.swift`, `SidekickStoreChannel.swift`, `HomeScreenWidgetSheet.swift`,
`ShellServices.swift`, `MidasApp.swift`, `MidasShortcuts.swift`,
`SidekickContentSecurityPolicy.swift`, `MidasWidgetsBundle.swift`, `project.yml`, `Info.plist`.

## Needs a real iPhone

- Recording locked and after leaving the Sidekick for a long time (background audio).
- The Live Activity and Dynamic Island; Pause/Resume/Stop from the Lock Screen.
- The control in Control Center / Action button; the App Shortcut.
- A phone call and Siri mid-recording (pause, auto-resume); AirPods in and out mid-recording.
- On-device recognition over long notes (restart in place keeps words flowing).
- Crash recovery from a real killed recording: whether an AAC CAF cut off mid-write still opens
  and exports (simulator only proved a cleanly closed file).

## For the page

- On stop the note is patched first, then the request is marked `done`, so a `done` stop means
  the note already has `durationMs`, `file`, `mime`, `bytes`, `peaks`, `transcript`, `segments`
  (or `transcriptFile`) and `transcriptStatus`.
- `transcriptStatus` can also be `off` (no speech recognition: audio only) or `failed` (the audio
  could not be saved; the stop request is then `failed` with `error: "failed"`).
- Errors besides `microphone`, `busy` and `failed`: `no-note` (start for a note that is not
  stored) and `not-recording` (pause, resume, stop or cancel with nothing recording for this
  Sidekick or for that note).
- Stop from the Live Activity writes no request: the page sees `{ op: "recorder" }` turn `null`
  and should re-read its notes then too.

## Not done

- A signed device build: `xcodebuild build -scheme "Midas Test" -destination generic/platform=iOS`
  stopped at code signing the widget extension with `errSecInternalComponent` (the simulator
  build of the same code succeeds)
  (the login keychain is not reachable from a non-interactive session). Nothing in signing,
  bundle ids or entitlements was changed; no new entitlement is needed (background audio is an
  Info.plist mode, Live Activities were already on). A build from Xcode on the Mac settles it.
