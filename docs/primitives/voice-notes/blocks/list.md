# List (VN-LIST)

The notes, newest first. Sources as in `record.md`. [U] = not in the research.

| ID | Name | Tag | Default |
|---|---|---|---|
| VN-LIST-01 | Home | core | `home: record` |
| VN-LIST-02 | Rows by day | core | day headers, row = title, time · length, mini wave |
| VN-LIST-03 | Auto title | core | `titleFrom: words` |
| VN-LIST-04 | Swipe and long press | core | swipe left Delete (Undo); long press menu |
| VN-LIST-05 | Empty state | core | "No Notes" + the record button |

All need page alone.

---

### VN-LIST-01 Home

**Variations:**
- `record`: the record button owns the screen (Just Press Record, Cleft); the last 3 notes sit
  under a handle; pull up for all (L love #2, #3 "barebones").
- `list`: Voice Memos: the list fills the screen, the record button sits at the bottom.
**Default:** `record` [U, founder picks in the prototype].
**Tests.** `home: list` → list is the first screen and the record button stays visible.

### VN-LIST-02 Rows by day

**Anatomy.** Day header ("Today", "Yesterday", "Mon 24 Nov"); row: title (1 line, 17 pt
semibold), meta "9:41 AM · 2:14" grey, a 24-bar mini wave from `peaks`, a play button at the
right (plays inline without opening). Transcript pending: a small grey dot after the title.
**Interactions.** Tap row → note (VN-NOTE). Tap play → plays in place, row shows progress.
**Edge cases.** 1,000 notes scroll without lag (render visible rows only [U]).
**Tests.** Notes on 3 days → 3 headers in order; meta length matches `durationMs`.

### VN-LIST-03 Auto title

**Tag:** core. Hate #3 "New Recording 47", "recording1, recording2" (~11, L theme 6). Auto title in 6 of 13 (A).
**Variations:** `words`: first 6 words of the transcript, no AI [U count]; `date`: "Fri 28 Nov, 9:41 AM"; AI title (on request, AudioPen/Otter).
**Rules.** Before the transcript lands: date and time. Never replaces a `named` title. Date never changes after an edit (L).
**Tests.** Transcript "remember to call the plumber about the leak tomorrow" → title "Remember to call the plumber about". `named: true` → title unchanged after transcript.

### VN-LIST-04 Swipe and long press

Swipe left: Delete with an Undo bar naming the note (5 s). No gesture within 20 pt of the left edge (shell back swipe).
Long press menu: Rename, Share, Copy Text, Delete (+ Add to Note, Favourite when on).
**Tests.** Swipe delete then Undo → `deletedAt` removed.

### VN-LIST-05 Empty state

"No Notes" headline and the record button (WRITING rule 7). Search with no match: "No Results".
