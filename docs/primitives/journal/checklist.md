# Journal checklist

From midas-intel `docs/research/journal/ANALYSIS.md` 3.5 (35 items). Status: **built** (with its
test), **platform** (the shell or backend does it; owner named), **left** (not in this round; why).
Tests: `backend/test/journal-logic.test.ts` (L), `journal-core.test.ts` (C), dev-server check by
hand 2026-12-19 (H).

| # | Item | Status | Test |
|---|---|---|---|
| 1 | Saved continuously, no Save button; crash/leave loses nothing | built: save on every 700 ms pause, on focus out, on leaving (visibilitychange, pagehide); drafts kept until stored | H; C "saves typed text" |
| 2 | Saved text equals typed text at every length | built: split into `more:` pieces, never cut; refuses past ~8M chars with the words kept on screen | L "splits a very long answer", "made short again" |
| 3 | Every answer of a guided entry saved | built: one record per answer | L "keeps every answer" |
| 4 | Text and photos together | left: no photos this round (on request) | — |
| 5 | Unsynced status visible | platform: no sync-state call for pages; the page shows Saving… / Saved / Can’t Save for the phone's store | — |
| 6 | No silent overwrite across devices | built in part: per-answer records; same answer on two phones is last write wins (store) | — |
| 7 | Reinstall restores | platform (store sync) | — |
| 8 | Opens on today, ready to type | built: Today opens on the first unanswered question | H |
| 9 | Prompts offered, own questions | built: Edit Questions; skipping a question is Next | L "the person's own questions" |
| 10 | Any length, no minimum | built | L |
| 11 | Voice entry | built: jess `journal.write` with the person's words; keyboard dictation in the page | L "voice adds under" |
| 12 | Mood in one tap | left (on request) | — |
| 13 | Photos, that day's first | left (on request) | — |
| 14 | Several entries a day | built in part: answers can be added to all day; voice adds under | L |
| 15 | After-midnight rule | built: `day.start`, default 4 AM | L "before 4 AM", "midnight" |
| 16 | Back-date, write yesterday | built: calendar day screen; voice "yesterday" | L "writes yesterday" |
| 17 | Daily reminder only if not written | built: optional evening reminder (off by default, 9 PM), quiet once tonight's questions are answered (`listen`) | `journal-reminder.test.ts` |
| 18 | No streak punishment | built: no streak at all (founder) | — |
| 19 | On This Day in page | built (page); widget shows no entry text by choice | L "On This Day" |
| 20 | Hide days from On This Day | built | L |
| 21 | Calendar without shaming gaps | built: dots only, "N days written" | H |
| 22 | Search across years | built: on the phone, all answers in memory | L "search" |
| 23 | Editing keeps the original date | built: `day` never changes | L |
| 24 | Recently Deleted / undo | built: Undo + hidden: records; no restore screen (on request) | L "delete means hide" |
| 25 | Lock with Face ID | platform (platform-shell `sidekick.lock`); page toggle in ? menu | H |
| 26 | Nothing private on Lock Screen / widget | built: widget shows status and counts only; no notifications sent | L "no AI" |
| 27 | No AI unless turned on | built: no read tool, context has counts and question words only | L "no AI", "no tool that reads" |
| 28 | AI disclosure, crisis safety | n/a (no AI) | — |
| 29 | No vendor content | built | — |
| 30 | Export | left (on request) | — |
| 31 | Import Day One / Apple Journal | left (on request) | — |
| 32 | Updates never remove views | platform policy | — |
| 33 | Private on the server | platform (values unencrypted until ~5,000 users, PRODUCT.md) | — |
| 34 | Thousands of entries smooth | built in part: calendar draws one month; search scans in memory (not measured at 3,000+) | — |
| 35 | Shared journal only by choice | platform (spaces); this journal is personal | — |
