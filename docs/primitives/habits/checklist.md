# Habits checklist

From midas-intel `docs/research/habits/ANALYSIS.md` section 3.4 (numbers kept). State: **built**,
**on request** (not built; a repair adds it), **shell** (needs the shell or backend), **dropped**
(founder decision). Test: the file that checks it (`backend/test/habits-logic.test.ts` = L,
`habits-core.test.ts` = C, `habits-platform-2026-12-19.test.ts` = P).

| # | Behaviour | State | Test / note |
|---|---|---|---|
| 1 | Adding a habit is one line; no setup sheet | built (name, optional After, schedule pre-set to every day) | L add |
| 2 | Start date and week number | built: `startDay`; no week number (no weekly cadence, founder 2026-12-19) | — |
| 3 | New-week prompt | dropped (founder: no weekly new-habit rule) | — |
| 4 | Today shows only habits due today | built (`dueOn`; N-a-week until the count is met) | L due |
| 5 | One-tap check-in and undo; never double counts | built (a habit id once per day record) | L check-in twice |
| 6 | Check-in from the widget | on request (widget opens Habits) | concerns note |
| 7 | Widget lists today's due habits | built (medium, from `glance:self`) | C widget |
| 8 | Per-habit streak in the widget | on request | — |
| 9 | Weekly quota counted in the week; quota run counts weeks | built | L weekly run |
| 10 | Quantities ("8 glasses") | on request | — |
| 11 | Quit habits (clean days) | on request | — |
| 12 | Log or fix a past day | built (Yesterday chip; tap any past day in the calendar; voice `day`) | L yesterday |
| 13 | A 1 AM check-in counts for the day before | built (`day.starts` 4am) | L 4 AM |
| 14 | Time zone / DST never moves a check-in | built (local day strings, date-part arithmetic) | L DST |
| 15 | A miss is empty, never red, no "streak lost" | built (no miss count shown anywhere) | — |
| 16 | Progress that survives a miss: total days, kept | built (days done never reset) | L total |
| 17 | Skip a day with a note | dropped for now (grace covers it; Pause for longer) | — |
| 18 | Pause one or all, resume, progress held | built | L pause |
| 19 | Edit mid-week without rewriting past days | built | L edit |
| 20 | Archive, days kept, restorable | built | L archive |
| 21 | Delete with Undo | built (hidden: record) | L delete hides |
| 22 | Many habits: Today stays one screen | built (Not Today and Paused sections); grouping on request | — |
| 23 | Per-habit history (calendar) | built (P2) | — |
| 24 | This week vs last | built (habit screen "this week · N last") | — |
| 25 | Reminder quiet once done | built (one daily reminder, `listen` on `day:{today}`) | L reminder |
| 26 | Quota reminder quiet once the week is met | built in effect: a met N-a-week habit is not due, so `of` drops | L due |
| 27 | Notification count inside the budget | built: one slot in all | L reminder |
| 28 | Cue text on Today and in the reminder | built on Today; the reminder lists habit names | — |
| 29 | Apple Health auto-complete | shell (no HealthKit) | — |
| 30 | Other Sidekicks read check-ins | shell has it (`reads`); nothing reads Habits yet | — |
| 31 | Share with a friend | built (space, read only for friends) | L share mirror |
| 32 | Export | shell | — |
| 33 | Face ID lock | platform-shell agent (no page change) | — |
| 34 | Every action a jess tool | built (14 tools) | C every tool |
| 35 | Names as text, never HTML | built (`escapeHtml`) | L escape |
| 36 | Light and dark, large text | built (system + Appearance switch; `page.size`) | P |
| 37 | Nothing lost across reload / phone change | shell (store + sync) | — |
