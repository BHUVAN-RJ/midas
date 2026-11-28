# Shell brief: transcribe a saved audio file

Brief only, not built. From `recording-in-webview.md` §2, §5 items 7–8. 2026-11-28.
Web Speech does not work in WKWebView (WebKit 239816), so the page cannot transcribe itself.

## `audio.transcribe` request kind (`transcript: phone`)

Page writes `request:<id>` `{ kind: "audio.transcribe", status: "pending", file, note, lang? }`.
Shell:
- iOS 26+: `SpeechAnalyzer` + `SpeechTranscriber` on the file, on device; model via
  `AssetInventory`. `isAvailable` false (some devices, simulator) → `SFSpeechRecognizer`
  on device in ≤ 1 min pieces, else `status: "unavailable"`.
- Writes `text` (≤ 48,000 chars) and `segments` `[{ t, d, text }]` on the request; longer →
  `textFile` (`file:` JSON). `status: done` / `failed`.
- Runs while Midas is open; a pending request is picked up at next launch.

## Server option (`transcript: server`)

Backend Workers AI binding (none in `wrangler.jsonc` today; lead-only file):
`@cf/openai/whisper-large-v3-turbo`, $0.0005 per audio minute. Check AAC/m4a input is accepted;
MP4 cannot be split by bytes, chunk by duration. Audio not kept beyond the call, bodies not logged.

## Tests

Fixture m4a "remember to call the plumber" → `text` contains "plumber", segments ascending;
60-min fixture → `textFile` written, request record < 64 KB; unavailable device → `unavailable`.
