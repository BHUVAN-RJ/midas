# Recipe: building a timer Sidekick

How an agent, or later the generator, assembles a timer Sidekick from the blocks. Written
2026-11-28. Clickable reference: `docs/mockups/study-timer-2026-11-28.html`; when a block doc and
the prototype disagree, the founder decides.

## 1. Parts

| Part | Where |
|---|---|
| One HTML page, inline script/style, `midas-store.js` pasted in | `docs/PRODUCT.md` §5 |
| `manifest.json` `types`: `track:`, `session:`, `settings:self`, `running:self`, `total:`; `reminder:` items typed `timer.end` | `records.md` |
| Agent block + `tools.js` (below) | `CLAUDE.md` "Every Sidekick is agent-connected" |
| Widget (`widget:timer`) | `blocks/outside.md` ST-OUT-03 |
| Words | `docs/WRITING.md` |

## 2. Basic preset

`startMode` countdown, `defaultMin` 60, `overtime` count, `endAlert` timeSensitive, `endSound`
bell, `face` digits, `showSeconds` true, `theme` auto, `accent` `#E8590C`, `font` system, `goals`
true, `streak` false, `dayStarts` 00:00, `weekStarts` mon, `forgotHours` 4, `multi` false,
`home` start. Other presets: `blocks/look.md` ST-SET-02.

## 3. Agent tools (`tools.js`, MCP-style)

| Tool | Input | Does (same code as the page) |
|---|---|---|
| `timer.start` | `{ track?, minutes?, mode? }` | ST-RUN-01: stops a running one first; "1 hour on math" = `{ track: "math", minutes: 60 }`; unknown track → creates it |
| `timer.pause` / `timer.resume` | `{}` | ST-RUN-02 |
| `timer.stop` | `{ at? }` | ST-RUN-02 / ST-EDIT-03 (`at` trims a forgotten one) |
| `timer.extend` | `{ minutes }` | ST-RUN-06 |
| `timer.status` | `{}` | running session, time left/elapsed, today's total |
| `timer.add_time` | `{ track?, minutes?, start?, end? }` | ST-EDIT-02 |
| `timer.edit_session` | `{ id, track?, start?, end?, note? }` | ST-EDIT-01 |
| `timer.delete_session` | `{ id }` | ST-EDIT-04 |
| `timer.report` | `{ period: day/week/month, date?, track? }` | totals per track and day ("how much did I study this week?") |
| `timer.track_add` / `timer.track_edit` / `timer.track_archive` | `{ title, emoji?, color?, goalMin?, goalPer? }` | ST-TRACK-02 |
| `timer.set_setting` | `{ field, value }` | ST-SET-01 |

Agent block "not for": alarms at a clock time (Alarm Sidekick), reminders (Reminders), daily
goals across Sidekicks (Daily Progress).

## 4. Build order (each step: tests pass, whole suite re-run, `scripts/test-all.sh`)

1. Records + schemas; elapsed math (pure function: session, now → elapsed, left, overtime);
   midnight split; tests for D1–D11.
2. Face + one-tap start + pause/stop/Undo + overtime + +5 (ST-RUN-01..03, 06).
3. End `reminder:` write/move/delete (ST-OUT-01).
4. Tracks + goals (ST-TRACK-01..02, ST-GOAL-01).
5. Today + Week (ST-STAT-01..02).
6. Edit, add, forgot-to-stop, delete (ST-EDIT-01..04).
7. Pomodoro (ST-RUN-04).
8. Make It Yours + presets (ST-SET, ST-LOOK, ST-NAV).
9. Widget (`running:self`, `total:{today}`) + `activity:` record writes (harmless until the shell
   brief is built).
10. Agent tools with tests.
11. Completeness pass against `checklist.md`.
