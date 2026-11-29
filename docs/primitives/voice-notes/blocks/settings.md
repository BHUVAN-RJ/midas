# Settings (VN-SET)

| ID | Name | Tag | Default |
|---|---|---|---|
| VN-SET-01 | Make It Yours | core | quiet "?" / "…" top right → panel |
| VN-SET-02 | Look | core | `theme: auto`, `accent: #E5484D` |
| VN-SET-03 | First open | core | straight to the record button, nothing to read |
| VN-SET-04 | Transcript source | core | `transcript: phone` |

### VN-SET-01 Make It Yours

Every field of `settings:self` (records.md §3) as rows; saved at once, no rebuild. jess maps
"make it dark", "play at 1.5" to the same fields through `voice.set_setting`. Also holds Add
Widget (WIDGETS.md "Add to Home Screen").

### VN-SET-02 Look

Light: white, ink `#1C1C1E`, accent red for record only. Dark: `#000`, ink `#F2F2F7`. Accent
choices: red, orange, blue, green, ink.

### VN-SET-03 First open

No onboarding. First tap on Record → the shell's mic grant (already asked at Midas launch,
founder 2026-10-15) → recording. Empty state VN-LIST-05.

### VN-SET-04 Transcript source

Privacy is hate #5 (~10, L): say where audio goes, in the setting only.
- `phone`: transcribed on this iPhone (`shell/transcribe.md`, SpeechTranscriber iOS 26+). Row label "On iPhone".
- `server`: Midas transcribes (Workers AI Whisper, $0.0005/min, W §2). Label "Midas".
- `off`: no transcript; titles by date.
Fallback: `phone` unavailable on the device → `failed` with "Try Again"; switching to `server` is the person's choice [U].
