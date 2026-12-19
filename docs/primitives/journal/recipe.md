# Journal recipe

## Default questions (lead's draft, 2026-12-19; the person edits them in the app)

Evening (every day), from the research (ANALYSIS.md 2.1): what went well and why (Seligman's three
good things, E8), naming a feeling (affect labeling, E11), what is worth handling (the founder's
"sees what is worth handling"; emotions plus meaning beat emotions alone, E5), a first step for
tomorrow (Scullin's bedtime to-do list, E16).

1. What went well today, and why?
2. How do I feel, in one word?
3. What’s worth handling?
4. First thing tomorrow?

Look Back (weekly, default Sunday; gratitude once a week beat three times, E6):

1. Best moment this week?
2. What kept coming up?
3. What will I handle next week?
4. Grateful for this week?

Look Back shows "This Week" first: the last 7 days' evening answers grouped by question, so what
kept coming up is visible without AI.

## Screens

| Screen | What |
|---|---|
| Today | Title, the journal day, Look Back card (on its day and the day after, until written), tonight's questions one at a time (founder's pick A3: "2 of 4", the question big, the answer box, Back / Next, Done shows every answer as editable cards), On This Day |
| Calendar | Search, month with a dot under written days (pick B1), arrows to earlier months, "N days written"; no streak, no gaps shown as failures |
| Day | Every question as a card (back-dating), Hide From On This Day, Delete Day (Undo) |
| Look Back | This Week, then the weekly questions one at a time |
| Questions | Evening / Look Back, ↑ ↓ Remove per question, Add Question |
| ? menu | Add Widget, Look Back Now, Edit Questions, Lock With Face ID (when the shell has it), Look: System / Light / Dark, How Journal Works |

## Look

Sage (`#9CAF88`, tile palette) on white; dark is black with `#B5C6A4`. Text on sage is ink. Every
colour is a `:root` variable, repeated in the dark media block and in `:root[data-look=…]` for the
manual switch (founder, 2026-12-19: light and dark built in, follows the system, plus a switch).

## Settings (behaviour)

`day.start` (4am), `lookBack.day` (sunday), `week.start` (sunday), `look.mode` (system). Every
part's colour and size are in the catalogue; removable parts have a show entry.

## Build order

1. `new-sidekick.mjs --id journal` scaffold; replace SidekickLogic and SidekickApp.
2. Records and plans (`write`, `remove`, `hide_on_this_day`, `add_question`, `remove_question`,
   `move_question`), then view, glance, widget.
3. Manifest: types, agent block (no read tool), catalogue; `--sync`; `check-sidekick.mjs` ok.
4. Tests: `journal-core`, `journal-logic`, the platform test.
5. Runner agent `runner/agents/journal.md`, `TEMPLATE_BY_SIDEKICK`, intel entries.
