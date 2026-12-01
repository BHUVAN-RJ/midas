# Records: daily progress primitive

Record shapes a daily-progress Sidekick keeps through `store` (`shell/sdk/midas-store.js`), and
the study timer's records it reads. Unified format only: every prefix is a JSON Schema in the
manifest `types`; the shell stamps `$type`. Max 64 KB per record. A field with no value is left
out, never `null`. Written 2026-11-28.

Day strings (`YYYY-MM-DD`) are the phone's local date and are compared as strings, never parsed
through UTC, so a zone or DST change never moves a goal to another day (as To-Do, TD-DAY).

## 1. `goal:<id>` (`progress.goal`), one goal for one day

| Field | Type | Meaning |
|---|---|---|
| `title` | string, required | "Read 20 pages", "Physics" |
| `day` | `YYYY-MM-DD`, required | The day it is a goal for |
| `kind` | `tick` / `amount` / `time`, required | PG-GOAL-03 |
| `target` | number | `amount`: how many; `time`: minutes. Absent for `tick` |
| `unit` | string | `amount` only: "pages", "km", "glasses" (free text) |
| `value` | number | Logged so far (`amount`: count; `time`: minutes logged by hand). Absent = 0 |
| `trackId` | string | `time` only: the timer's `track:<id>`; minutes then come from `session:` records (section 5), `value` is ignored |
| `done` | boolean | `tick`: ticked. `amount`/`time`: set by the page when value reaches target (kept even if value later drops, until unticked) |
| `doneAt` | ISO time | When it became done |
| `order` | number | Position in the day (fractional) |
| `carriedFrom` | `YYYY-MM-DD` | Day it was carried from (PG-DAY-04); shown as a small mark |
| `win` | boolean | Added after the fact as an unplanned win (PG-DAY-06); always `done` |
| `emoji` | string | Optional |
| `createdAt` | ISO time | |
| `deletedAt` | ISO time | Deleted (Undo restores); left out of every count |

Why one record per goal (not one per day holding a list): a tick from the widget or jess writes one
small record; two writers (page and widget) never overwrite each other's goals (last write wins
per key, PRODUCT §5).

## 2. `day:<YYYY-MM-DD>` (`progress.day`), the day's summary

Written by the page whenever a goal of that day changes, and by the review. The widget and the
evening reminder read it, so it carries the numbers they need; it is never the source of truth for
goals (rebuilt from `goal:` records on open).

| Field | Type | Meaning |
|---|---|---|
| `done` | number, required | Goals done (wins included) |
| `of` | number | Goals planned that day (wins not counted in `of`) |
| `pct` | number 0-100 | Day progress with partial credit: mean of each goal's min(value/target, 1) |
| `met` | 0 / 1 | Day counts for the streak (PG-DAY-02 rule at the time it was written) |
| `rest` | boolean | A rest day (PG-STK-02). Written as `met: 1` so the shell's streak source carries over it |
| `reviewed` | 0 / 1 | Evening review done (PG-REV-01); the evening reminder listens to it |
| `mood` | string | One emoji (PG-REV-02) |
| `note` | string | Free text, at most 2,000 characters |
| `minutes` | number | Timer minutes that day across linked tracks (for the widget and week) |
| `streak` | number | Days in a row through this day, computed by the page (the page's own count; the widget uses the shell's streak source, section 6) |
| `carryAsked` | 0 / 1 | The morning carry question was answered (PG-DAY-04 `ask`) |

## 3. `settings:self` (`progress.settings`), Make It Yours

Built 2026-11-28: every field is an entry of the manifest's settings catalogue (`shell/sdk/midas-settings.js`),
so the page's Make It Yours, jess's `progress.set_setting` and repair change them the same way.

| Field | Values (default first) | Block |
|---|---|---|
| `cap` | `"3"`, `"1"`, `"5"`, `"none"` (text, catalogue choice) | PG-GOAL-01 |
| `counts` | `one`, `half`, `all` | PG-DAY-02 |
| `unfinished` | `ask`, `carry`, `drop` | PG-DAY-04 |
| `visual` | `ring`, `bar`, `count` (dots) | PG-DAY-01 |
| `streak` | `hide`, `quiet`, `show` (founder 2026-11-28: hidden) | PG-STK-01 |
| `restDays` | list of weekdays 0-6, default `[]` (page only, not in the catalogue) | PG-STK-02 |
| `logYesterday` | `true`, `false` | PG-DAY-05 |
| `review` | `true`, `false` | PG-REV-01 |
| `reviewTime` | `21:00`, `19:00`, `20:00`, `22:00` | PG-OUT-01 |
| `celebrate` | `quiet` (a glow), `off` | PG-DAY-03 |
| `todoLink` | `true`, `false`: today's to-dos from To-Do (founder 2026-11-28) | PG-SRC-03 |
| `timerLink` | `true`, `false` | PG-SRC-01 |
| `theme` | `auto`, `light`, `dark` | PG-SET-04 |
| `accent.colour` | hex, default `#F26522` YC orange (founder 2026-11-28; changeable) | PG-SET-04 |
| `page.colour`, `text.colour`, `allText.colour`, `font.family`, `text.weight`, `title.weight`, `page.size`, `rows.size`, `ring.size`, `help.show`, `tabs.show`, `dates.format` | looks, drawn by the settings engine (2026-11-30: background with role and dark default, one all text colour, a font, bold for every text) | PG-SET-04 |

## 4. `reminder:review` (engine record, `progress.reminder`)

One repeating evening reminder, only when `review` is on (PG-OUT-01). Goes quiet once the day is
reviewed, through the engine's `listen` (NOTIFICATIONS 6.6), so it never comes after the thing is
done (love 8):

```js
store.set('reminder:review', {
  title: 'Review Today', at: '<next reviewTime as ISO>', timeZone: '<IANA>',
  repeat: { every: 'day' }, reminderType: 'normal',
  listen: { key: 'day:{today}', field: 'reviewed', goal: 1 }
});
```

Turning `review` off deletes the record. Level `normal`: a review is not time sensitive.

## 5. Read from To-Do and the Timer (never written)

Founder, 2026-11-28: "Daily Progress is just like a recording ... it should be read-only." The
page reads with `{ op: 'read', type }` on the store channel, the same shape Timer uses for To-Do
(`shell/cross-sidekick-read.md`); a shell without it answers "unknown op" and the page shows only
its own goals. tools.js never reads outside records (jess sees own goals only).

| Key | `$type` | Fields read |
|---|---|---|
| `session:<id>` | `timer.session` | `trackId`, `dayKey`, `durationSec`, `deletedAt` |
| `track:<id>` | `timer.track` | `title`, `goalMin`, `goalPer` (`day`/`week`), `archivedAt` |
| `reminder:<id>` | `todo.item` | `title`, `when`, `done`, `completedAt`, `lastDoneAt`, `someday`, `deletedAt`, `order` |

Timer (agreed with study-timer 2026-11-28): count a session only when it has `durationSec` and no
`deletedAt`; minutes for a goal = sum of `durationSec` of sessions with the goal's `trackId` and
`dayKey` = the goal's `day`, / 60; a linked time goal is done once those minutes reach its
target. Running sessions are not counted. Tracks with `goalPer: day` are one-tap chips under Add
Goal; archived ones are not offered.

To-Do: a to-do counts on a day when it was done that day (`completedAt`, or `lastDoneAt` for a
repeat) or, on today only, when it is open with `when` on or before today. Someday and deleted
ones never count. Each counts as planned and, when done, as done, in the day's ring. Shown under
"To-Do", read only (ticked in To-Do).

Manifest `reads` stays `[]` until the shell's grant model settles its shape (the deploy gate
accepts only `[a-z0-9-]` names there today).

## 6. Widget sources (PG-OUT-03)

- `{ record: 'day:{today}' }`: `done`, `of`, `pct`, `minutes`.
- `{ records: 'day:', streak: { field: 'met', goal: 1 } }`: `days` in a row (an unmet today does
  not break it until the day is over; a day with no record breaks it).
- Medium list of today's goals: **gap.** A `records` source cannot filter on `day = {today}`
  (`where` takes literals; `{today}` works only in `record` keys and tap keys, WIDGETS "Day
  keys"). Built: the page writes the first 4 goals into `day:<today>.top` (`[{ key, title, done }]`)
  and the medium widget lists them read only (a tap opens the page, so the ring's numbers stay the
  page's). Proper fix (a `{today}` in `where`) is in the round brief's CONCERNS list.

## 7. Not mapped

- Health data (steps, workouts) as auto progress: `shell/health-progress.md` (on request).
- A day that changed only through the timer (page never opened) has no `day:` record, so the
  shell's streak breaks there until the page next opens and back-fills it. Back-fill on open covers
  the last 14 days.
