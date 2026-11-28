# Process notes: recipes (classic Sidekicks round, 2026-11-28)

What worked, what did not, what took long, what to change. Feeds the `create-sidekick` skill.

## Log

- **Step 1 (read).** PRODUCT.md is 1,484 lines; sections 1, 3, 4, 5 and the To-Do addition were
  enough. The headings list (`grep -n '^#'`) first, then targeted `sed`, saved most of the time.
- **Started research before reading.** The three Opus researchers (apps, users, tech) ran while I
  read the docs. Doing step 2 in parallel with step 1 cut wall time; the brief lists them in order.
- **Cross-Sidekick link hit a rule.** PRODUCT.md §3 puts cross-app writes out of scope ("the
  owning Sidekick is the only writer of its record types"); the brief says recipes "write
  ingredients into the grocery list". Raised to the lead in the first minutes; lead: prototype
  option A (hand-off records recipes owns, grocery reads with consent). Skill change: the brief
  template should say how a link between two Sidekicks crosses the write rule.
- **Link agreed in ~15 min by direct agent-to-agent messages** (grocery owns the shape, recipes
  sends `grocery-add:<id>`). Then found: cross-Sidekick read (`reads` + consent) is not built;
  one shared brief (written by daily-progress) covers it for every pair. Skill change: list the
  shell capabilities each link needs and check they exist before agents design around them.
