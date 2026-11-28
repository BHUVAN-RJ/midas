# Voice notes primitive

The building docs for voice notes Sidekicks. Founder, 2026-11-28: "I need a voice notes app."
Simple. Classic Sidekicks round (`docs/briefs/classic-sidekicks-2026-11-28.md`).

A **primitive** is everything an agent, or later the generator, needs to build any voice notes
Sidekick without researching the category again:

1. **Page blocks** (`blocks/`): every pattern from the research, each with its variations, tagged
   **core** or **on request**.
2. **Records** (`records.md`): the record shapes kept through `store` (unified `$type` records only).
3. **Recipe** (`recipe.md`): how to assemble one; the **basic preset** (default).
4. **Completeness** (`checklist.md`): what a complete voice notes Sidekick must handle.
5. **Shell briefs** (`shell/`): native pieces the shell lacks. Briefs only, nothing built.
6. **Make it yours**: every variation is a field of `settings:self`, changed on the page.

Prototype (clickable, every option live, real recording on a laptop):
`docs/mockups/voice-notes-2026-11-28.html`.

Research (midas-intel `docs/research/voice-notes/`): `ANALYSIS.md`, `apps-and-patterns.md`,
`users-love-hate.md`, `recording-in-webview.md`.

Rules every block follows: `docs/WRITING.md`, `docs/PRODUCT.md` section 5 (one HTML page, records
through `store`, 64 KB per record, files through `store.putFile` up to 20 MB, no localStorage or
IndexedDB), `docs/WIDGETS.md`. Inside a Sidekick the brand palette of `docs/DESIGN.md` does not
apply; quiet controls (DESIGN 1a) do.

## Block index

| File | ID | Patterns |
|---|---|---|
| `blocks/record.md` | VN-REC | 01 record button, 02 recording screen (time, wave, pause, stop), 03 save as it records, 04 interruptions (call, lock, leave), 05 quality, 06 append (on request) |
| `blocks/list.md` | VN-LIST | 01 home (record first / list first), 02 rows by day, 03 auto title, 04 swipe / long press, 05 empty state |
| `blocks/note.md` | VN-NOTE | 01 player (play, scrub, 15 s back, speed), 02 transcript (raw words kept, tap to jump), 03 note style (audio first / text first), 04 rename, 05 share and copy, 06 delete and Recently Deleted, 07 AI summary / cleanup (on request), 08 trim, skip silence, enhance (on request) |
| `blocks/find.md` | VN-FIND | 01 search titles + transcripts, 02 favourites (on request), 03 folders / tags (on request) |
| `blocks/settings.md` | VN-SET | 01 Make It Yours panel, 02 look (theme, accent), 03 first open, 04 transcript source |
| `blocks/outside.md` | VN-OUT | 01 widget, 02 Control Center / Action Button start, 03 Live Activity while recording, 04 "remind me to" → Reminders (on request), 05 voice note on an alarm (on request) |

Block IDs: `VN-XXX-NN`. [U] marks a value not found in the research.

## The one open decision (founder)

**How recording works** (`blocks/record.md`, VN-REC-03/04; `shell/`):

| | A. Page records | B. Shell records |
|---|---|---|
| Records locked / after leaving the page | ✕ stops; kept up to the cut | ✓ |
| Live Activity, Control Center, Action Button | ✕ (widget opens the page) | ✓ |
| Shell work | 2 small pieces (`shell/page-audio.md`) | + native recorder (`shell/native-recorder.md`) |
| Guideline 4.7.2 | uses only what Safari gives a page | request record to a native API (PRODUCT.md §5 fact) |

Both shapes use the same records; B can follow A without a data change.

## Status

Docs and a prototype, 2026-11-28. The Sidekick is built after the founder tries the prototype
and says build.
