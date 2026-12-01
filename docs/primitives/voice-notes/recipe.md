# Recipe: building a voice notes Sidekick

Written 2026-11-28. Clickable reference: `docs/mockups/voice-notes-2026-11-28.html`. When a block
and the prototype disagree, the founder decides.

## 1. Parts

| Part | Where |
|---|---|
| One HTML page, inline script and style, `midas-store.js` pasted in | PRODUCT.md §5 |
| Records `voice:`, `request:`, `settings:self`, `widget:main`; schemas in manifest `types` | `records.md` |
| Agent block + `tools.js` | §5 below |
| Patterns | `blocks/*.md` |
| Completeness | `checklist.md` |
| Shell pieces | `shell/*.md` (must land before the page can record and play) |
| Words | `docs/WRITING.md` |

## 2. Basic preset

`home: record`, `noteStyle: audio`, `titleFrom: words`, `transcript: phone`, `quality: voice`,
`speed: 1`, `skipBack: 15`, `deleted: keep30`, `theme: auto`, `accent: #E5484D`.

Core features (shortlist, from midas-intel `ANALYSIS.md` §4): one-tap record, pause/resume,
save as it records, title from first words, automatic raw transcript, list by day, search
titles + transcripts, player with speed and 15 s, tap a line to jump, rename, delete with
Recently Deleted, share audio, copy text, widget. Shape B adds: records locked, Live Activity,
Control Center / Action Button.

On request: append, favourites, folders/tags, AI summary/cleanup, trim/skip silence/enhance,
live transcript, speaker labels, Watch, import audio, "remind me to", alarm sound.

## 3. Make it yours

Every variation is a `settings:self` field, changed in VN-SET-01, saved at once.

## 4. Build order

Each step ends with its tests and the full suite (`scripts/test-all.sh`).

0. **Shell first:** `shell/page-audio.md` (CSP `media-src blob:`, mic grant). Without it nothing
   records or plays. Then `shell/transcribe.md`. Shape B: `shell/native-recorder.md`.
1. Records and schemas; recovery of `parts`.
2. Record button and recording screen (VN-REC-01, 02, 05).
3. Save as it records, interruptions (VN-REC-03, 04).
4. List, auto title, empty state (VN-LIST).
5. Note: player, transcript, style, rename, share, delete (VN-NOTE-01..06).
6. Search (VN-FIND-01).
7. Make It Yours (VN-SET).
8. Widget (VN-OUT-01), PNG renders light and dark.
9. Agent tools with tests.
10. Completeness pass (`checklist.md`).

Rules: no gesture within 20 pt of the left edge; no localStorage / IndexedDB; audio only through
`putFile`; transcript text never rewritten.

## 5. Agent block (manifest `agent`) and tools

Description: "Voice notes: list, find, read and play back recorded notes, rename, delete,
recover, save a spoken note as text, change how the notes look and play."

| Tool | Input | Does |
|---|---|---|
| `voice.list` | `{ limit?, day? }` | latest notes: id, title, recordedAt, durationMs |
| `voice.search` | `{ query }` | notes whose title or transcript matches, with the matching line |
| `voice.get` | `{ id }` | title, transcript (or the first 4,000 chars of `transcriptFile`), summary |
| `voice.save_text` | `{ text, title? }` | a note with no audio from words jess heard ("note that …") [U] |
| `voice.rename` | `{ id, title }` | sets `title`, `named: true` |
| `voice.delete` | `{ id }` | `deletedAt` (or removes with `deleted: now`) |
| `voice.restore` | `{ id }` | removes `deletedAt` |
| `voice.set_setting` | `{ field, value }` | one `settings:self` field |

Not a tool: starting a recording (needs the mic on the page or the shell recorder; jess opens the
Sidekick instead). Rules: "Transcripts are never rewritten." "A note's date never changes."
Not for: "Meeting minutes with speakers", "Reminders (use Reminders)".
Examples: "What did I say about the plumber?", "Read my last voice note", "Delete that note",
"Rename it Song idea", "Play notes at 1.5x".
