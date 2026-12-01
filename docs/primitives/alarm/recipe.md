# Recipe: building an alarm Sidekick

How an agent, or later Make, assembles an alarm Sidekick from the blocks. Written 2026-11-28.
Clickable reference: `docs/mockups/alarm-2026-11-28.html`; when a block doc and the prototype
disagree, the founder decides.

## 1. Parts

| Part | Where |
|---|---|
| One HTML page, inline script and style, `midas-store.js` pasted in | `docs/PRODUCT.md` 5 |
| Records `reminder:` (`alarm.item`), `settings:self` (`alarm.settings`), `widget:next` | `records.md` |
| Agent block in `manifest.json` + `tools.js` | section 4 |
| Patterns | `blocks/*.md` |
| Completeness | `checklist.md` |
| Words | `docs/WRITING.md` |

## 2. Basic preset

`home: next`, `add: wheel`, `quick: true`, `oneTimeAfter: off`, `skip: true`, `test: false`,
`look: plain`, `theme: auto`, `accent: #FF9F0A`, `clock24: auto`, snooze 9 min, default sound.
The founder's picks in the prototype become preset "Mine".

## 3. Make it yours

Every variation is one field of `settings:self`, changed in a small "Options" sheet from the "?"
menu (quiet controls, DESIGN 1a). jess maps "make it dark", "no quick buttons" to the same fields
through `alarm_settings`.

## 4. Agent tools (every page action is a tool)

| Tool | Input | Does |
|---|---|---|
| `alarm_list` | `{}` | Every alarm: id, time, label, repeat, on, next ring, skipped |
| `alarm_add` | `{ time: "HH:MM", repeat?: "once"\|"daily"\|"weekdays"\|"weekends"\|[0..6], label?, date?: "YYYY-MM-DD" }` | Adds an alarm; returns "Rings in …" |
| `alarm_add_in` | `{ minutes }` | One-time alarm in N minutes (nap) |
| `alarm_edit` | `{ id, time?, repeat?, label? }` | Changes an alarm |
| `alarm_set_on` | `{ id, on }` | Turns an alarm on or off |
| `alarm_skip_next` | `{ id }` / `alarm_unskip` `{ id }` | Skips or restores the next ring |
| `alarm_delete` | `{ id }` | Deletes |
| `alarm_settings` | `{ field, value }` | Changes one `settings:self` field |

Agent block: description "Your alarms: set, change, skip and turn off alarms."; rules "An alarm
always rings at a time of day; for 'remind me', use Reminders."; not for: timers that count down
while you work (study-timer), reminders. Examples: "wake me at 6:30 on weekdays", "skip tomorrow's
alarm", "nap 20 minutes", "turn off all alarms".

## 5. Widget

Blueprint: `blocks/outside.md` AL-OUT-01. `widget:next` written on open when `version` changed.

## 6. Build order (each step ends with its tests and the whole suite, `scripts/test-all.sh`)

1. Records: manifest types, add / edit / on-off / delete, one-time cleanup, skip via `at`.
2. Home: AL-HOME-01..03, AL-ROW-01, 02, 05; "Rings in …" (AL-HOME-02).
3. Add sheet: AL-ADD-01..04, quick row.
4. Skip next AL-ROW-04 (and a phone check of the engine path, records.md 3).
5. Look and Options sheet.
6. Widget, "?" menu.
7. Agent tools with tests.
8. Completeness pass against `checklist.md`.
9. Shell gaps only after founder go: gap 1 first (alarms-off banner).
