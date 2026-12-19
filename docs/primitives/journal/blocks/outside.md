# Block: outside the page

## Widget (small and medium)

One glance answers: did I write tonight?

| Size | Shows | Taps |
|---|---|---|
| small | "Journal" header, status ("Written Tonight", "Last: Fri, Dec 18", "No Entries"), "N days of 7", "Look Back Today" on its day | opens Journal |
| medium | the same, wider | opens Journal |
| large | none | — |

| State | Shows |
|---|---|
| Empty | No Entries, 0 days of 7 |
| Written tonight | Written Tonight |
| Day turned, page not opened | Last: <that day> (true, just older); the page rewrites the glance on open |

Never a word of what was written (privacy, research 3.5 item 26). Records read: `glance:self`.

## Lock (platform-shell, 2026-12-19)

? → Lock With Face ID writes `request:` `{ kind: "sidekick.lock", locked: true }`; Unlock writes
`locked: false` and the shell asks Face ID. Shown only when `{ op: "shell" }` lists the kind; the
shell's `locked` field says which label to show. No tool locks or unlocks; the agent block says the
journal can be locked and that the app refuses tool calls while it is.

## jess and Claude (no AI, founder 2026-12-18)

Tools write and arrange only: `write`, `remove`, `hide_on_this_day`, `add_question`,
`remove_question`, `move_question`, `set_setting`. `context` gives today's day, whether it is
written, the count of days and the question words. No tool returns entry text.

## Evening reminder (lead, 2026-12-19)

Optional, off until turned on: ? → "Remind Me at 9 PM" (or Make It Yours `reminder.on`), time
`reminder.time` (7 to 11 PM, default 9 PM). The page writes `reminder:evening` (`repeat: day`,
`reminderType: normal`, title "Tonight’s Questions", never entry words) on open and after a setting
changes; the phone's notification engine books it (docs/NOTIFICATIONS.md 4). It listens to
`day:{today}` (`field: answered`, `dayGoalField: questions`): every plan that changes tonight's
answers or questions rewrites that day's counts, so the reminder is quiet once every evening question
is answered. Look Back answers and notes do not count. Turned on by jess, it is booked on the next
open.
