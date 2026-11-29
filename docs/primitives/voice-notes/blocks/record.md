# Record (VN-REC)

Starting, running and ending a recording. Sources: midas-intel `docs/research/voice-notes/`
`apps-and-patterns.md` (A), `users-love-hate.md` (L, themes 1, 3, 11), `recording-in-webview.md` (W).
[U] = not in the research.

| ID | Name | Tag | Default |
|---|---|---|---|
| VN-REC-01 | Record button | core | one red 76 pt button, bottom centre (Voice Memos) |
| VN-REC-02 | Recording screen | core | big timer, live wave, Pause, Done |
| VN-REC-03 | Save as it records | core | a piece every 10 s [U] |
| VN-REC-04 | Interruptions | core | keep everything up to the cut; resume button |
| VN-REC-05 | Quality | core | `quality: voice` |
| VN-REC-06 | Append to a note | on request | — |

| ID | Needs |
|---|---|
| 01, 02, 05 | page alone after `shell/page-audio.md` (mic grant) |
| 03 | page alone (`store.putFile`) |
| 04 | A: page keeps the cut. B: `shell/native-recorder.md` keeps recording |
| 06 | page alone |

---

### VN-REC-01 Record button

**Tag:** core. One-tap record in app is in 13 of 13 apps (A §3); "no naming first" is love #2 (L).
**Variations:** Voice Memos red circle bottom centre; Just Press Record one giant button filling
the screen; Cleft/Whisper Memos big round button on an otherwise empty screen (A §1).
**Default:** red circle 76 pt, bottom centre, 34 pt above the home indicator. With
`home: record` it is the screen's only control besides the list handle (VN-LIST-01).
**What it is.** Starts recording at once. Nothing to fill in, no name, no folder.
**States.** Idle; pressed (scale .92); recording (turns into the rounded-square Stop shape);
mic denied (button stays; tap shows "Microphone Off" + "Open Settings").
**Interactions.** Tap → VN-REC-02 within 300 ms [U]. Haptic light on start (hidden switch, as To-Do TD-DONE-03).
**Words.** VoiceOver "Record". Denied: title "Microphone Off", button "Open Settings", "Cancel".
**Data.** Writes `voice:<id>` `{ recordedAt, timeZone, createdAt, transcriptStatus: "pending" }` at once, so a crash still leaves a note.
**Edge cases.** Double tap starts one recording; tap during the mic prompt queues nothing.
**Tests.** Given idle, tap → one `voice:` record exists with `recordedAt` and no `title`. Given denied, tap → "Microphone Off" sheet, no record written.

### VN-REC-02 Recording screen

**Tag:** core. Live Activity / timer in 5 apps; pause/resume in 7 of 13 (A §3).
**Variations:** Voice Memos: wave scrolling left, timer, red Stop, pause in expanded sheet;
Just Press Record: big timer, wave; Otter: live transcript (5 of 13 have it: on request, needs
streaming transcription).
**Default:** full-screen sheet: timer `0:00.0` 56 pt tabular, a live wave (bars from the mic level),
Pause / Resume (left), Done (red stop, centre), Cancel recording via long-press on Done → "Delete Recording?" [U].
**States.** Recording; paused (timer blinks, wave freezes, "Resume"); saving ("Saving…" under 1 s); saved.
**Interactions.** Done → saves, closes the sheet, the new note is on top of the list, highlighted 1 s.
Swipe down → the sheet shrinks to a bar over the list ("0:42 ● Recording"); recording continues.
**Words.** "Pause", "Resume", "Done". No hints.
**Data.** `durationMs`, `peaks` on stop.
**Tests.** Pause 2 s then resume → `durationMs` excludes the pause (±200 ms). Done → `file` set, `parts` cleared.

### VN-REC-03 Save as it records

**Tag:** core. Hate #1: lost or cut-off recordings, "vanishes after Stop" (~17 voices, L theme 1).
**What it is.** The recording is never only in memory. Every 10 s [U] the page uploads the new
piece (`MediaRecorder` `timeslice`, `store.putFile`) and appends it to `parts`. On Done the pieces
are joined into one file (`file`), then `parts` cleared.
**States.** Offline: pieces wait in page memory and upload when back; the note shows "Waiting to save" [U] only if the page is closed with pieces not uploaded (then those pieces are lost: shape A limit).
**Recovery.** On page open, a note with `parts` and no `file` is joined from its parts; row shows normally.
**Tests.** Kill the page after 25 s → reopen → note plays ≥ 20 s. Join of 3 parts plays end to end.

### VN-REC-04 Interruptions

**Tag:** core. L theme 1: calls, lock, long sessions. iOS gives the mic to a call; no app overrides it (L).
**Variations by shape** (README "The one open decision"):
- **A. Page records:** lock, leaving the page or a call ends the track (W §2). The page saves up
  to the cut (VN-REC-03), stays on the recording screen paused, shows "Resume". Resume continues
  the same note (new parts appended).
- **B. Shell records:** keeps recording locked and off-page; Live Activity (VN-OUT-03). A call
  pauses; after the call iOS hands the mic back and the shell resumes [W: `interruptionNotification`].
**Words.** Paused by a call: "Paused" + "Resume". No explanation.
**Tests.** Simulate track `ended` → state paused, parts saved, Resume appends to the same `voice:` id.

### VN-REC-05 Quality

**Tag:** core (song ideas are use case #5, L). `voice`: AAC mono 32 kbps, 0.24 MB/min, 83 min per 20 MB file.
`music`: 128 kbps, 20 min per file (W §3). Over the cap: the recording rolls into a second note
"… (2)" [U] until the shell raises the cap (`shell/page-audio.md` item 4).
**Tests.** `quality: music` → MediaRecorder `audioBitsPerSecond` 128000.

### VN-REC-06 Append to a note (on request)

Voice Memos "Resume/Replace", Letterly, Cleft (3 of 13, A). Long-press a note → "Add to Note" →
records into new parts appended to that note's file; transcript of the new part appended.
