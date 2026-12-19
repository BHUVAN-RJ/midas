# Journal primitive

A daily journal of guided questions (staging round, founder 2026-12-18/19: "guided questions instead
of a blank page, so habits form and he sees what is worth handling"; no AI anywhere). Built as
`sidekicks/journal/`. Research: midas-intel `docs/research/journal/ANALYSIS.md` (habits, why people
stop, privacy, AI, the 35-item checklist against Midas) and `APPS.md` (the apps).

| File | What |
|---|---|
| `records.md` | Every record shape (`$type` only), the 4 AM day, long answers in pieces |
| `recipe.md` | Default questions, screens, look, settings, build order |
| `checklist.md` | The research checklist with status (built, platform, left) and the test for each |
| `blocks/writing.md` | Writing: one question at a time, autosave, back-dating, voice |
| `blocks/looking-back.md` | Calendar, search, On This Day, Look Back on the Week |
| `blocks/outside.md` | Widget, lock, notifications, jess and Claude |

## Block index (every option; core = built now, on request = a repair builds it)

| Option | Core / on request | Where |
|---|---|---|
| Evening questions, one at a time (pick A3), overview after Done | core | writing |
| Every keystroke pause saved; leaving saves; drafts survive a redraw | core | writing |
| Day starts at 4 AM (`day.start`: midnight, 2, 4, 6 AM) | core | records |
| Write yesterday or any past day from the calendar; never a future day | core | writing |
| Answers of any length, split past 40,000 bytes per record | core | records |
| Questions added, removed, moved (Edit Questions; 12 per set) | core | writing |
| Weekly Look Back (`lookBack.day`, default Sunday) with the week's answers by question | core | looking-back |
| Calendar month with dots (pick B1), `week.start`; no streak | core | looking-back |
| Search across every year (on the phone only) | core | looking-back |
| On This Day, 1 to 10 years back; hide a day from it | core | looking-back |
| Delete Day with Undo (hidden: records) | core | records |
| Look switch System / Light / Dark (`look.mode`) | core | recipe |
| Lock With Face ID (shell `sidekick.lock`) | core (shell decides) | outside |
| Small and medium widget: status and days of 7, no entry text | core | outside |
| Voice: jess writes the person's words; never reads them back | core | outside |
| Mood in one tap | on request | writing |
| Photos on an entry (`store.putFile`) | on request | writing |
| Evening reminder, quiet once tonight is answered (off by default, 9 PM) | core | outside |
| Export (text / JSON) and import (Day One, Apple Journal) | on request | looking-back |
| Recently Deleted screen | on request (hidden: records already kept) | records |
