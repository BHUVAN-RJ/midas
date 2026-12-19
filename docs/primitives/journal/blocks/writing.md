# Block: writing

## One question at a time (founder's pick A3, 2026-12-19)

Today opens on the first evening question with nothing written ("1 of 4"). The question is big,
the answer box under it, Back and Next below. Next on the last question says Done and shows every
answer as cards (still editable) with "One at a Time" to go through again. Reopening the app goes
back to the first unanswered question; a new day starts at question 1.

Look Back uses the same steps for the weekly questions. The Day screen (a past day from the
calendar) shows every question as a card instead: reading and back-filling a whole day at once.

## Saving (founder: "Never lose an entry: autosave every keystroke pause")

- Typing puts the text in `drafts[day|set|questionId]` and shows "Saving…".
- 700 ms after the last key, the `write` plan runs with `replace: true` and the ops are stored;
  the draft is dropped only when the store holds the same text. "Saved" then.
- Focus out, Next/Back, leaving the screen, the app going to the background (`visibilitychange`)
  and `pagehide` save every draft at once (`flushAll`). Saves run one after another (`saveChain`).
- A refused or failed save keeps the draft on screen and in `drafts`, says "Can’t Save", and the
  next pause or leave tries again. A redraw always draws the draft, never the older saved text.

## Back-dating

Calendar → a past day → its cards. Days after today are disabled. Voice: `day: "yesterday"` or a
date. The answer's `day` is that day; `createdAt` is when it was written.

## Voice (jess)

`journal.write` with the person's words, `question` a few of its words, its number, or null (a
note). Without `replace` the words are added under what is there. jess never reads the journal back.

## Edit Questions

? → Edit Questions. Evening / Look Back; ↑ ↓ move, Remove (Undo), Add Question (up to 12). The last
question cannot be removed. An answer written under a removed question keeps its own words and
stays editable on its day.

## On request

Mood in one tap (a `mood` field on a `day:` record), photos (`store.putFile`, `shrinkImage` like
Money, refs on the answer), several separate entries a day (a `set` per entry).
