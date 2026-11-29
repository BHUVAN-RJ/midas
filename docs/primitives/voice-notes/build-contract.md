# Voice Notes build contract: page ↔ shell (2026-11-28)

Founder decisions, 2026-11-28 (in chat with the voice-notes agent, after the prototype):
- **B from the start:** the Midas app records (locked, off-page, Live Activity, Control Center).
- **Same voice pipeline:** recording and transcript reuse the shell's voice pipeline
  (`OnDeviceSpeechTranscriber` + `LiveSpeechRecognitionEngine`, `shell/Midas/VoiceTranscriber.swift`),
  extended, not forked. Transcript is Apple on-device (`requiresOnDeviceRecognition`).
- **Title:** plain first 6 words of the transcript (page side, no model).
- Founder rules for every Sidekick (2026-11-28, PRODUCT §4 / DESIGN 1b): main actions ≤ 3 taps, no
  confirm screens (Undo instead), no links on screen, every action by voice and agent tool.
- Picks: accent orange `#F76B15`, skip 10 s (selectable), every playback speed in a dropdown
  (0.5, 0.75, 1, 1.25, 1.5, 1.75, 2), swipe to delete, the skip button drawn properly.

Sidekick id: **`voice-notes`**. Both sides follow this file; a change to it is a change to both.

## Records

### `voice:<id>` — `$type` `voice.note` (written by the page; patched by the shell)

| Field | Type | Writer |
|---|---|---|
| `recordedAt`, `createdAt` | ISO time | page (or shell when started from the Control) |
| `timeZone` | IANA zone | same |
| `transcriptStatus` | `recording`, `done`, `failed`, `off` | page writes `recording`; shell writes `done`/`failed` on stop |
| `durationMs` | number | shell on stop (pauses excluded); page writes 0 at start |
| `file` | `file:<id>` (m4a, AAC) | shell on stop |
| `mime` | `audio/mp4` | shell |
| `bytes` | number | shell |
| `peaks` | string ≤ 120 chars `0`–`9` | shell |
| `transcript` | string ≤ 48,000 chars, raw words | shell |
| `segments` | `[{ t: ms from note start, pauses excluded, text }]` | shell, only while the record stays < 60 KB |
| `transcriptFile` | `file:<id>` JSON `{ text, segments }` | shell, when text or segments would not fit |
| `title`, `named` | string, boolean | page (rename) |
| `deletedAt`, `updatedAt` | ISO time | page |

Unknown fields are kept by both.

### `request:<id>` — shell type `midas.request` (`shell/sdk/shell-types.js`; extra fields allowed)

`{ kind: "audio.record", action: "start" | "pause" | "resume" | "stop" | "cancel", note: "voice:<id>",
quality: "voice" | "music", status: "pending", createdAt }`. Shell patches `status` `done` or
`failed` + `error` (`busy`, `microphone`, `no-note`, `not-recording`, `failed`) and `finishedAt`.
`cancel` stops and deletes the audio; the page deletes the note. The page deletes finished requests.

## Shell (`shell/`, built by the shell agent)

1. `audio.record` in `ShellRequestDispatch` + `ShellRequests.supportedKinds`.
2. Recorder: the voice pipeline's mic tap also writes AAC to a CAF file
   (`Application Support/VoiceNotes/<noteId>.caf`, crash-safe; mono, 32 kbps `voice`, 128 kbps
   `music`). Session `.playAndRecord`, Bluetooth allowed. On stop: export `.m4a`, store through the
   same file path as `store.putFile` (`FileStore`) for sidekick `voice-notes`, patch the note.
3. Transcript: live, on device, no silence end; when the recogniser ends while still recording a
   new listen starts and words are appended with their offset. Lines (`segments`) break at a gap
   ≥ 1.2 s or after ~20 words.
4. Pause/resume (elapsed excludes pauses). Call or Siri interruption → paused; resumes on its own
   when iOS says it may.
5. Keeps recording locked and after leaving the Sidekick (`audio` in `UIBackgroundModes`).
6. Live store op `{ op: "recorder" }` → `{ ok: true, recorder: null | { note, state: "recording" |
   "paused", elapsedMs, level: 0–1, text } }` for the asking Sidekick only; `text` = words so far
   (last 2,000 chars). Never writes a record. The page polls it 5 times a second.
7. Live Activity: red dot, note's time-title, timer, Pause/Resume and Stop; Dynamic Island dot + timer.
8. "New Voice Note" control (iOS 18) + App Shortcut: opens Midas, writes a new `voice:` note for
   `voice-notes` (same fields as the page), starts recording, opens the Sidekick. No Sidekick
   assigned → just opens Midas.
9. Crash recovery at launch: a leftover `.caf` is finished like a stop (transcript from a sidecar
   saved every 10 s).
10. CSP `media-src blob:` so the page can play `store.fileUrl` blobs.
11. Mic purpose string: unchanged (founder decision 2026-11-01, PRODUCT.md Permissions).

## Page (`sidekicks/voice-notes/`, built by the voice-notes agent)

Writes the note then the `start` request; polls `{op:"recorder"}` to draw the timer, wave and live
words; on page open with a live recorder it shows the recording screen; after stop it re-reads the
note. Plays `file` through `store.fileUrl` in `<audio>`.
