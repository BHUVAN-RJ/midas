# Process notes: daily-progress (classic Sidekicks round, 2026-11-28)

Feeds the `create-sidekick` skill. What worked, what did not, what took long, what to change.

## Step 1, read first
- Worked: reading by absolute path in the main checkout (To-Do primitive, mockup) as the brief says.
- Found early: existing midas-intel research overlaps (`daily-planner/`, `todo/`). Pointing the
  research subagents at those files to skip, not redo, saved scope. Skill should list "check
  `docs/research/` for overlapping categories" as step 0.
- Found early: cross-Sidekick read (manifest `reads`, D7 consent) is declared in every manifest but
  built nowhere (no backend grant, no shell consent screen). Any Sidekick that "reads X's records"
  needs a shell/backend brief. Skill should say: check the read path exists before promising it.
- Started research subagents before finishing the reading: they run ~10-20 min, reading runs in
  parallel. Worth keeping.

## Step 2, research
- Three Opus subagents, split by: apps (goals), mechanics (streaks/progress/review), user voice
  (loves/hates). Split by question, not by app list, so each note has one job.
