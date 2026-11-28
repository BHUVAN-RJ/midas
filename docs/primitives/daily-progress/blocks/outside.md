# Outside the page: reminder, widget, jess (PG-OUT)

Sources: group-a P23-P25; group-b 3.7; group-c §8, §13. Rules: `docs/NOTIFICATIONS.md`,
`docs/WIDGETS.md`. Written 2026-11-28.

| ID | Name | Tag | Default |
|---|---|---|---|
| PG-OUT-01 | Evening review reminder, quiet once reviewed | core | on, 21:00, level normal |
| PG-OUT-02 | Morning "Set Today's Goals" prompt | on request | — |
| PG-OUT-03 | Widget | core | small + medium |
| PG-OUT-04 | jess tools | core | all actions |
| PG-OUT-05 | Live Activity for the day | on request | — |
| PG-OUT-06 | Share the day | on request | — |

### PG-OUT-01 Evening reminder

`reminder:review` (`../records.md` §4): daily at `reviewTime`, `listen` on `day:{today}.reviewed`
goal 1, so it never fires once the review is saved (love 8: "stop once done"). Title "Review
Today", notes: "2 of 3 done" [U: notes are fixed text in the record; a live count needs the page
to rewrite notes on every change — it does, when the record exists]. No streak-at-risk push
(leave reason 7).

### PG-OUT-03 Widget (blueprint)

One glance answers: **how far did I get today?**

| Size | Shows | Taps |
|---|---|---|
| small (required) | Ring of `pct`, "2/3" in it; under it "12 days" when streak shown | open |
| medium | Ring left; right: up to 4 of today's goals with ticks (`day:{today}.top`) | tick a goal (`done: true` on its key); else open |
| large | none |  |

| State | Shows |
|---|---|
| Empty (no goals today) | Empty ring, "0/0" not shown: "No Goals" under the ring |
| All done | Full ring in accent, "All Done" |
| Midnight | `day:{today}` reads the new day: empty ring; streak from the streak source holds until the day ends |

Records read: `{ record: 'day:{today}' }`, `{ records: 'day:', streak: { field: 'met', goal: 1 } }`.
Colours: accent `{ light: '#2F9E6B', dark: '#5BC793' }`, background `{ light: '#FFFFFF', dark: '#141816' }`.
One widget (one glance). Gap: a goals list for today needs `{today}` in `where`
(`../records.md` §6) → `docs/CONCERNS.md`; built now through `day.top`.

### PG-OUT-04 jess tools (agent block, `tools.js`)

| Tool | Input | Does |
|---|---|---|
| `progress.add_goal` | `title`, `kind?`, `target?`, `unit?`, `day?`, `track?` | adds a goal (words read as PG-GOAL-02) |
| `progress.log` | `goal`, `amount` or `minutes`, `set?` | adds to / sets an amount or time goal |
| `progress.complete` | `goal`, `day?` | ticks (yesterday allowed per PG-DAY-05) |
| `progress.uncomplete` | `goal`, `day?` | unticks |
| `progress.edit` | `goal`, fields | renames, changes target |
| `progress.delete` | `goal` | deletes (Undo on the page) |
| `progress.move` | `goal`, `day` | moves to another day (tomorrow) |
| `progress.carry_over` | `goals?` | carries yesterday's open goals (all or named) |
| `progress.add_win` | `title`, `day?` | adds a done, unplanned goal |
| `progress.review` | `mood?`, `note?` | saves today's review |
| `progress.rest_day` | `day?` | marks a rest day |
| `progress.today` | — | reads today: goals, done of planned, streak |
| `progress.week` | `week?` | reads the week: days met, minutes, best |
| `progress.set_setting` | `field`, `value` | any `settings:self` field |

"Not for": starting or stopping a timer (study timer's tools), to-dos (To-Do).
Examples: "I read 12 pages" → `progress.log`; "how did I do this week" → `progress.week`;
"carry everything over" → `progress.carry_over`.

### PG-OUT-02, 05, 06 (on request)

Morning prompt at a set time, quiet once a goal exists today (`listen` on `day:{today}.of`, goal 1).
Live Activity "2/3" on the Lock Screen (daily-planner `shell/live-activity.md`). Share the day as
text (Sunsama, Intend).
