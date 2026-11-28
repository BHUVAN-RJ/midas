# Completeness checklist: voice notes primitive

From midas-intel `docs/research/voice-notes/users-love-hate.md` (themes T1–T14) and
`apps-and-patterns.md`. Written 2026-11-28.

| Area | Research | Blocks | Proved in the prototype |
|---|---|---|---|
| Nothing lost: crash, call, lock, leave mid-recording, Stop | T1 (hate #1) | VN-REC-03, 04 | "Phone call" and "Lock" buttons: note kept to the cut (A) or keeps going (B) |
| One tap to record, nothing to fill in | T3 (love #2) | VN-REC-01, VN-LIST-01 | tap → recording, no prompt |
| Pause and resume the same note | T11 | VN-REC-02, 04 | pause/resume; time excludes pause |
| No "New Recording 47" | T6 | VN-LIST-03 | title from first words; renamed title kept |
| Date never changes after edits | T6 | records `recordedAt` | rename keeps date |
| Transcript automatic, raw words kept | T4, T8 | VN-NOTE-02 | transcript shown; no rewrite |
| Search text, jump to the line | T12, T5 | VN-FIND-01, VN-NOTE-02 | search highlights; tap jumps |
| Play fast, skip back | T13 | VN-NOTE-01 | speed chip, 15 s |
| Get it out: copy text, share audio | T7 | VN-NOTE-05 | Copy Text toast; share sheet stand-in |
| Delete is safe | — | VN-NOTE-06 | Undo; Recently Deleted; Recover |
| Where audio is processed is stated | T9 | VN-SET-04 | "On iPhone" / "Midas" / "Off" |
| No caps or paywall | T2 | — | none in the page; 20 MB file cap is a shell limit (`shell/page-audio.md` 4) |
| Long notes fit | T11 | records §1, VN-REC-05 | — (size math in records.md) |
| Starts from outside the app | A §2 | VN-OUT-01..03 | widget, control, Live Activity drawn (B) |
| Titles and transcript shown as text, never run | — | VN-LIST-02 | escaped |
| Dark mode, text size | — | VN-SET-02 | theme rows |

Open gaps: no SDK file delete; 20 MB cap; widget can't open a route; transcription needs the
shell; Web Share with files in WKWebView unverified.
