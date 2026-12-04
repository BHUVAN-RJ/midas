# Daily Planner Sidekick (`planner`)

Founder, 2026-12-03: "build this daily planner sidekick and publish it" (Structured-style, staging
only). Built from `docs/primitives/daily-planner/` and the create-sidekick scaffold. Records:
`reminder:<id>` (`planner.item`; no `at` = Inbox; all-day kept at 08:00), `hidden:`, `glance:self`,
`settings:self`. Tools: add, edit, move, resize, complete, uncomplete, remove, to_inbox, replan,
shift, set_setting.

## Widget

One glance answers: "what is next today?"

| Size | Shows | Taps |
|---|---|---|
| small (required) | "Today" header with done/count; Up Next: the next open task's title and time | Opens the planner |
| medium | Today's open tasks, up to 4, each with a tick and its time | Tick marks the task done (the shell's Done: `done`, `completedAt`); a row opens the planner |
| large | The same list, up to 9 | Same as medium |

| State | Shows |
|---|---|
| Empty (nothing planned today) | "No Tasks" |
| All done / nothing left | small: "All Done"; medium and large: "All Done" in the list |
| Midnight | `when: 'today'` moves to the new day on its own, without the page open |

Records read: `widget:main` with one source, `today: { records: 'reminder:', when: 'today',
where: { $type: 'planner.item' }, limit: 50 }`. Inbox tasks have no `at`, so they never show.
`glance:self` (written by the page and every tool) is the fallback list.

Colours: accent `{ light: '#4F5BD5', dark: '#8C98F5' }`; a late time `{ light: '#C7372B', dark:
'#FF6B5E' }`; everything else `secondary` or the system text colour. Tile: `#5B6CF0` / `#404CA8`
(`docs/ICONS.md`).

One widget: one glance answers the question.

Gaps:
- An all-day task is stored at 08:00, so the shell's `today` source lists it at 08:00, not as
  "All Day".
- A tick on the widget is the shell's Done (`done`, `completedAt`); `doneDay` is not written by the
  shell, and the page does not fill it in on next open (records.md 3.5 says it should).

Open (done check 3): light and dark PNG renders need a simulator; not made yet.
