# Note (VN-NOTE)

One note open: listen, read, rename, share, delete. Sources as in `record.md`. [U] = not in the research.

| ID | Name | Tag | Default |
|---|---|---|---|
| VN-NOTE-01 | Player | core | play, scrub on the wave, 15 s back, speed 1× |
| VN-NOTE-02 | Transcript | core | raw words, lines tap to jump, current line highlighted |
| VN-NOTE-03 | Note style | core | `noteStyle: audio` |
| VN-NOTE-04 | Rename | core | tap the title |
| VN-NOTE-05 | Share and copy | core | Share Audio, Copy Text |
| VN-NOTE-06 | Delete, Recently Deleted | core | `deleted: keep30` |
| VN-NOTE-07 | AI summary / cleanup | on request | — |
| VN-NOTE-08 | Trim, skip silence, enhance | on request | — |

| ID | Needs |
|---|---|
| 01 | `shell/page-audio.md` item 1 (CSP `media-src blob:`); playback blocked today |
| 02 | `shell/transcribe.md` (or backend Whisper) |
| 05 | Share Audio: Web Share with files in WKWebView [U, verify on device]; else a shell share request |
| others | page alone |

---

### VN-NOTE-01 Player

**Variations:** Voice Memos: wave scrub, 15 s back/forward, speed, skip silence, enhance; Just
Press Record: speed; AI apps: none (A §2, camps).
**Default:** big wave (from `peaks`) you drag to scrub; play/pause 64 pt; "15" back left, "15"
forward right; speed chip (1×, 1.25×, 1.5×, 2×) cycles on tap, saved to `settings:self.speed`.
`preservesPitch` on.
**States.** Loading the file (wave grey); playing; ended (back to start).
**Tests.** Speed chip 1.5× → `audio.playbackRate` 1.5 and setting saved. 15 back at 0:10 → 0:00.

### VN-NOTE-02 Transcript

**Tag:** core. Love #1 accurate automatic transcript (~10); love #7 search text instead of replaying;
hate #8 rewrite with no raw transcript (L).
**Anatomy.** Under the player; lines (one per segment); the playing line in `--ink`, others
`--ink-2`; tap a line → audio jumps there and plays. Select text normally to copy.
**States.** `pending`: 3 grey lines shimmer + nothing else; `failed`: "Transcript Failed" + "Try
Again"; `off`: no section; no speech found: "No Words Found" [U].
**Data.** `transcript`, `segments` or `transcriptFile`.
**Tests.** Tap 2nd line → `currentTime` = its `t`. Transcript > 48,000 chars → `transcriptFile` written, record < 64 KB.

### VN-NOTE-03 Note style

- `audio` (recorder camp): the player on top, transcript under.
- `text` (thought-to-text camp): the transcript is the page, a slim player bar at the bottom.
**Tests.** Each style renders title, player, transcript in its order.

### VN-NOTE-04 Rename

Tap title → edit in place, Return saves, sets `named: true`. Empty → back to the auto title, `named` removed.

### VN-NOTE-05 Share and copy

Top-right quiet "…" menu (DESIGN 1a): Share Audio, Copy Text, Rename, Delete. Copy Text → toast "Copied".
Share audio in 8 of 13, copy text in 12 of 13 (A).

### VN-NOTE-06 Delete, Recently Deleted

`keep30`: Delete sets `deletedAt`, Undo bar; "Recently Deleted" row at the end of the list, notes
there show days left, "Recover" / "Delete Now". `now`: Delete asks "Delete Note?" / "Delete" and
removes. Files of notes past 30 days are deleted with them [U: SDK has no file delete; shell brief].
**Tests.** Delete → note hidden from list, in Recently Deleted; recover → back in place.

### VN-NOTE-07 AI summary / cleanup (on request)

9 of 13 apps; the main paid feature (A). Kept apart from `transcript` (`summary`), never replaces
it (L theme 8). Styles on request: Clean Up, Bullets, Email. Needs a backend model call.

### VN-NOTE-08 Trim, skip silence, enhance (on request)

Voice Memos only (A). Trim needs re-encoding (page: Web Audio decode + MediaRecorder re-record [U]).
