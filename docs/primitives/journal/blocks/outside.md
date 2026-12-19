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

## Notifications

None this round. An evening reminder that stays quiet once written needs the server reminder queue
(staging round, reminder-queue agent) or `listen` on a day key under the 4 AM rule; add it when
asked. Its text must never hold entry words.
