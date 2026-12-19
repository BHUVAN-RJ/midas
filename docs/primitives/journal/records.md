# Journal records

Unified records only (`$type`, schemas in `sidekicks/journal/manifest.json` `types`). One record holds
at most 64 KB of JSON.

## The day

A journal day is the calendar date in the phone's zone of (now − `day.start` hours). Default 4 AM
(founder, 2026-12-19): an answer at 00:40 or 02:30 belongs to the day before; at 04:30 to the new
day. `day.start` offers midnight, 2am, 4am, 6am. An answer keeps its `day` for good: editing it
later, or travelling, never moves it. `timeZone` records where it was written.

## Shapes

| Key | `$type` | Fields |
|---|---|---|
| `answer:<day>-<set>-<questionId>` | `journal.answer` | `day` (YYYY-MM-DD), `set` (`evening` \| `weekly`), `questionId`, `question` (the words when written, ≤ 200), `text` (first piece), `parts` (number of `more:` pieces), `order`, `createdAt`, `updatedAt`, `timeZone` |
| `more:<day>-<set>-<questionId>-<n>` | `journal.more` | `answer` (its answer key), `n` (1..parts), `text` |
| `questions:evening`, `questions:weekly` | `journal.questions` | `set`, `items: [{ id, text }]` (≤ 12), `updatedAt` |
| `day:<YYYY-MM-DD>` | `journal.day` | `day`, `skipOnThisDay`, `answered` (evening questions with an answer), `questions` (how many there are), `updatedAt` |
| `reminder:evening` | `journal.reminder` | the shell's reminder fields: `title`, `at`, `repeat`, `reminderType`, `timeZone`, `listen` |
| `hidden:answer-<...>` | `journal.hidden` | `hiddenAt`, `key`, `value` (the answer as it was) |
| `glance:self` | `journal.glance` | `day`, `status`, `week`, `lookBack`, `written` (never entry text) |
| `settings:self` | `settings` | catalogue values, incl. `day.start`, `lookBack.day`, `week.start`, `look.mode` |
| `widget:main` | `midas.widget` | the widget, rewritten when `WIDGET_VERSION` changes |

Notes on the shapes:

- **One record per answer**, not per day: two phones writing different questions never overwrite
  each other (last write wins per key, research item 6), and autosave writes stay small.
- **No question text lost**: `question` is copied into the answer, so removing or rewording a
  question never changes what an old answer says it answered. A note said to jess with no question
  is `questionId: "note"`.
- **Long answers** (founder: "Long entries over 64 KB split across records"): the text is cut into
  pieces of at most 40,000 bytes of JSON (`splitText`, counted as UTF-8 with escapes, never inside an
  emoji); `text` holds piece 0, `more:` hold the rest. Up to 200 pieces (about 8 million
  characters); past that the page keeps the words on screen and says "Too Long to Save". A shorter
  rewrite deletes the pieces it no longer needs.
- **Questions** come from `DEFAULT_QUESTIONS` until the person changes a set; the first change
  writes the whole set.
- **Delete means hide**: Delete Day writes `hidden:` for each answer, then deletes it; the `more:`
  pieces stay, so Undo (or a later restore) only puts the answer back. An emptied answer (the person
  cleared the text) is deleted with its pieces: the person removed the words themselves.
