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
- **Research: three Opus agents by angle (apps, users, tech) worked well.** 4-17 min each, ran
  while I read. The tech angle found the two blockers early (no outside fetch for pages, wake lock
  unconfirmed in WKWebView). The users agent hit the Reddit MCP outage and fell back to the
  pullpush archive; App Store reviews via iTunes lookup were the richest dated source.
  Timing facts mattered: Paprika 4 went subscription two weeks ago (a migration opening).
- **Check the shell before designing.** A 2-minute grep (share extension? keep-awake? outside
  fetch? `putFile`? notification engine levels?) decided core vs on request for four patterns.
  Skill change: make that grep a fixed step before "Pick".
- **Shared briefs across agents.** Keep-awake and share-to-Sidekick are generic; wrote them once
  and told the lead. Lead pointed me at study-timer's live-timer brief in return. Skill change:
  a shared `shell/` brief index for the round, so agents check before writing.
- **Prototype: one field table feeds both the Picks panel and in-phone Make It Yours.** Saved
  time and keeps them in step. "First version: in / later" rows switch on-request features live.
- **No browser in this environment.** Verified with: in-page `runChecks()` (16 checks, parser,
  scaling, units, staples, hand-off shape) run in node with a stub DOM; a node driver that
  clicks through every screen and option; and static snapshots of rendered states turned into
  PNGs with `qlmanage -t` (Quick Look runs no JS, so render in node first, inject the HTML, turn
  off animations). Skill change: ship that snapshot harness as a script.
- **What took longest:** the prototype (~1,500 lines). The primitive docs went fast once the
  to-do primitive was the template.

## 2026-11-28: build (founder go)

- Founder voice note: steps as cards one after another with the timer on the card (like Claude's
  recipe display), no tags, no images, no Cook Soon, no design picks, "keep it basic"; units and
  other options through repair; "give all the primitives as needed for repair".
- Built `sidekicks/recipes/` (page, manifest, tools.js with the copied RecipesLogic block), widget
  (running timer else recent 3), "?" menu (Add Widget, Trash, How Recipes Works).
- Link import left out of the base: needs the backend (`shell/recipe-import.md`).
- Repair: `runner/agents/recipes.md`, registered in `runner/lib/prompt.mjs`; primitives readable
  through the intel catalog (`recipes-repair`, `recipes-block-*`, research); `repair.md` maps
  every option to fields, functions and tools.
- Checks: recipes-logic, recipes-tools, recipes-page, runner-recipes-prompt. My own authoring
  bugs in new check files went through test-guardian (logged in TEST_CHANGES.md); the guard
  blocks editing a just-created file, so write each one once, after a scratch run.
- Real bug the checks caught: "crushed tomatoes" went to produce; canned tomato items now pantry.
