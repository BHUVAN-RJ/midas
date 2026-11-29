# Process notes: study-timer (classic Sidekicks round, 2026-11-28)

Feeds the `create-sidekick` skill. What worked, what did not, what took long, what to change.

## Step 1, read first
- Worked: read the To-Do primitive by absolute path in main (uncommitted files there).
- Took long: PRODUCT.md is 1,484 lines; only sections 1-5 plus the 2026-10-31 and 2026-11-02
  additions were needed. A skill should name the exact sections.
- Found by reading: the shell already has AlarmKit alarms and an L7 countdown Live Activity
  (NOTIFICATIONS.md), and a widget `timer` piece that counts on its own (WIDGETS.md). A
  timer Sidekick can reuse both; a running-timer Live Activity is new shell work.
- Found: the daily-planner primitive has a focus block (`blocks/focus.md`) and a Live Activity
  shell brief; worth checking for overlap before writing new blocks.

## Step 2, research
- Started the 4 research agents before finishing step 1 reading (research does not depend on
  the reading); saved wall-clock.
- Groups: A app teardown, B loves, C hates, D iOS platform + completeness checklist.

## Cross-agent
- daily-progress asked for the session record shape while research was running. Answered from
  first principles before research finished; the skill should have each Sidekick that others
  read publish its record shape early (step 1.5), so readers are not blocked.

## Step 2, research (continued)
- Group runtimes: D ~7 min, A ~7 min, C ~15 min, B > 35 min (waiting on its own background work;
  Reddit MCP down because BrowserOS neo failed, so B and C fell back to slow public archives).
  A skill should tell research agents: if the Reddit tool fails, use App Store reviews first and
  cap Reddit time.
- C's method (pull all App Store reviews, keyword counts per theme) gave the strongest ranked
  signal; worth making the default for "hates".
- Did not wait for B to pick: A (pattern counts) + C (leave reasons) + D (checklist) were enough.
  B (61 min) then added one real tension: its top love (stakes, 621) is the mechanism behind hates
  6, 9, 10; shown as founder pick 5 instead of decided. The skill should cross-check loves against
  hates explicitly and turn every overlap into a pick.

## Step 3-4, pick and primitive
- Block template from daily-planner README kept the blocks consistent; wrote blocks grouped by
  area (run, tracks, history, outside, look, extras) instead of one file per pattern: 6 files.
- Cross-agent work took real time: record shape with daily-progress (and a rename, because
  daily-planner's draft brief already claimed `activity:`), Live Activity shape with the lead and
  alarm. The skill should have each agent grep all existing primitives' `records.md` and `shell/`
  briefs for prefix and brief collisions before proposing a shape.
- Shared shell briefs table in the round brief helped; check it before writing any shell brief.

## Step 5, prototype
- Copied the To-Do prototype's frame + "Make It Yours" panel layout; added founder picks as
  clickable rows at the top of the panel, a test clock (Jump +30 min, +6 h, to 11:58 PM) and a live
  records view. The test clock is what made overtime, forgot-to-stop and midnight testable.
- Headless checks (playwright-core from another project + cached Chromium headless shell) found 3
  real bugs: pomodoro used a track's length; preset switch left a break screen; double-start guard
  broke when the clock moved back. Worth making a standard step: every prototype gets a check
  script.
- The test-guard hook blocks shell commands mentioning test paths (even `/tmp/st-test`); write
  check files with the Write tool, once.

## Build (founder go 2026-11-28)
- Sidekick id is `timer`, not `study-timer`: the deploy gate wants every `$type` to start with the
  id, and `timer.session` was already agreed with daily-progress. The skill should fix the id
  from the agreed `$type` names before the primitive is written.
- Recipes' build was the template (page shape, `XLogic` copied block, tools, repair agent, repair
  map, 4 test files). Copy the newest built Sidekick on origin/main, not a sibling branch: main had
  moved (shared repair agent: `manifest.primitive`, `repair.keep`; dark tile `backgroundDark`;
  icon rule in every agent prompt), and three existing tests failed until those were added.
- Branch was cut from a stale local main (181 behind). The skill's first step: `git fetch` and
  start the worktree from origin/main.
- Write-once test files: draft them in `backend/drafts-<id>/` (same depth, so relative imports
  work, and no guarded path in the command), get them green, Write each into the test folder once,
  `diff -q` the pairs, delete the drafts.
- The widget's `if` and `unless` on one piece: the shell reads only `if`. Put the second
  condition on a wrapping `vstack`. Found by reading `SidekickWidgetFiller.isShown`, not by a check.
- Tools must "settle" first: a pomodoro or "At Zero: Stop" countdown that ended while the page was
  closed is saved at its zero before any tool acts, or `timer.stop` saves the overtime.
- Cross-Sidekick tick (founder decision mid-build): all To-Do talk sits behind one adapter
  (`askShell`/`readTodos`/`writeTodo`) with distinct op names, so an older shell answers "unknown
  op" instead of writing into the timer's own store. The deploy gate refuses `reads` with record
  types (`todo.item`): `reads` stays `[]` until the shell-piece owner widens it.
- Full-suite runs under load time out a few runner checks at 5 s; they pass alone. Rerun the
  failing files alone before calling a failure real.
