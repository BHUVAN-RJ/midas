# Today

- Lists the habits due on the shown day (`viewFor(records, now, day)`): every-day habits, chosen
  weekdays on those days, N-a-week habits until the week's count is met (and on the day they were
  done). Each row: name, a note ("After dinner · 1 of 3 this week · 12 days · 5 in a row") and one
  circle: empty = `check_in`, filled with a tick = `uncheck`. One tap each; Undo in the toast.
- Today / Yesterday chips at the top switch the shown day (log yesterday). Earlier days: the habit
  screen's calendar. Opening the page again goes back to today.
- Below: "Not Today" (scheduled other days, with their schedule), "Paused", then Friends
  (`sharing.md`). Empty: "No Habits" and the New Habit button.
- Tapping a row's text opens the habit screen (`progress.md`).
- Plans: `check_in`, `uncheck` (input `{ key | name, day }`; `day` null, "yesterday" or a past
  YYYY-MM-DD; a future day is refused). Every write recomputes that day's `count` / `of`.
