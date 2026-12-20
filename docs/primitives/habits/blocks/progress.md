# Progress

`statsOf(records, habit, doneDays, today)` gives `{ total, run, week, doneToday }`.

- **Days done** (`total`): every day with a check-in. Never resets (founder: "total days done").
- **In a row** (`run`), soft: every-day and chosen-day habits count done days back from today;
  a week (from `week.starts`) with more missed scheduled days than `streak.grace` (default 2)
  ends it. Today unfinished is not a miss. Paused days and days before `startDay` are never
  misses. N-a-week habits: done days of this week plus every earlier week that met its count
  (paused days lower what a week needs, the first week counts only from `startDay`).
- **This week** and last week: done days in each.
- Habit screen (P2): big numbers (days done, in a row, this week · last), a month calendar
  (done days filled, today ringed, paused struck through, future dimmed; tap a past day to check
  or uncheck it; ‹ › months), then Edit, Pause/Resume, Share/Make Private, Archive/Restore, Delete.
- Never shown: misses, red days, "streak lost" (research §1.4, Silverman & Barasch 2023).
