# Records: voice notes primitive

Record shapes a voice notes Sidekick keeps through `store` (`shell/sdk/midas-store.js`). Each
prefix is a JSON Schema in the manifest's `types`; the shell stamps `$type` and rejects a record
that does not fit. Max 64 KB per record; audio goes through `store.putFile` (20 MB cap). A field
with no value is left out, never `null`. Written 2026-11-28.

## 1. `voice:<id>` (one note, `$type` `voice.note`)

| Field | Type | Meaning |
|---|---|---|
| `title` | string | Shown name. Missing → the page shows the first words of `transcript`, else the date and time (VN-LIST-03) |
| `named` | boolean | `true` once the person renamed it; auto titles never overwrite it |
| `file` | `file:<id>` | The audio (AAC `audio/mp4`), set when recording stops |
| `parts` | `[file:<id>]` | Pieces saved while recording (VN-REC-03); cleared once `file` is written. A note found with `parts` and no `file` is recovered from them |
| `mime` | string | `audio/mp4` or `audio/webm` |
| `durationMs` | number | Length |
| `bytes` | number | Size of `file` |
| `peaks` | string | Waveform: up to 120 characters `0`–`9`, one per bar (fits any record) |
| `recordedAt` | ISO time | When recording started; never changes (hate list: date changed on edit) |
| `timeZone` | IANA zone | Zone at `recordedAt` |
| `transcript` | string | Raw words, never rewritten (love: "still sounds like me"). Up to 48,000 characters; longer → `transcriptFile` |
| `transcriptFile` | `file:<id>` | JSON `{ text, segments: [{ t, d, text }] }` when `transcript` or the segments would not fit |
| `segments` | `[{ t, text }]` | Line start times (ms) for tap-to-jump, only while the record stays under 64 KB |
| `transcriptStatus` | `pending` / `done` / `failed` / `off` | |
| `summary` | string | On request (VN-NOTE-07): kept apart from `transcript` |
| `favorite` | boolean | On request (VN-FIND-02) |
| `folder` | string | On request (VN-FIND-03): `folder:` id |
| `tags` | `[string]` | On request |
| `deletedAt` | ISO time | In Recently Deleted since then; removed 30 days later on page open |
| `createdAt`, `updatedAt` | ISO time | |

Size check: 1 h of speech ≈ 9,000 words ≈ 50 KB of text. The page writes `transcript` only when
the whole record stays under 60 KB [U margin], else `transcriptFile`.

## 2. `request:<id>` (shell requests)

| `kind` | Page writes | Shell writes back | Brief |
|---|---|---|---|
| `audio.transcribe` | `{ kind, status: "pending", file, note: "voice:<id>", lang?, createdAt }` | `status` `done` with `text` (≤ 48,000) or `textFile`, plus `segments`; or `failed` / `unavailable` | `shell/transcribe.md` |
| `audio.record` (shape B only) | `{ kind, action: "start" \| "pause" \| "resume" \| "stop", note: "voice:<id>", quality }` | the `voice:` note's `parts`, `file`, `durationMs`, `peaks`; `status` | `shell/native-recorder.md` |

The page deletes a request once it has copied the result into the note.

## 3. `settings:self` (`voice.settings`, Make It Yours, VN-SET-01)

| Field | Values (basic first) | Block |
|---|---|---|
| `home` | `record`, `list` | VN-LIST-01 |
| `noteStyle` | `audio`, `text` | VN-NOTE-03 |
| `titleFrom` | `words`, `date` | VN-LIST-03 |
| `transcript` | `phone`, `server`, `off` | VN-SET-04 |
| `quality` | `voice` (32 kbps mono), `music` (128 kbps) | VN-REC-05 |
| `speed` | `1`, `1.25`, `1.5`, `2` | VN-NOTE-01 |
| `skipBack` | `15`, `10`, `30` | VN-NOTE-01 |
| `deleted` | `keep30`, `now` | VN-NOTE-06 |
| `theme` | `auto`, `light`, `dark` | VN-SET-02 |
| `accent` | hex, basic `#E5484D` [U] | VN-SET-02 |

## 4. `widget:main` (`midas.widget`)

See `blocks/outside.md` VN-OUT-01.

## 5. Read by other Sidekicks (cross-app read, consent)

- Alarm (`alarm` agent, same round): reads `voice:` to attach a note as an alarm sound
  (VN-OUT-05). Needs `file` and `title` only. Mechanism: shared brief
  `docs/primitives/daily-progress/shell/cross-sidekick-read.md` (daily-progress worktree).
