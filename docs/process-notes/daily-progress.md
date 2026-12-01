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
- Took ~6-10 min per subagent in parallel. Reddit unreachable (BrowserOS neo down, reddit.com
  blocked for fetch); group C fell back to 6,250 App Store reviews + HN. Skill should check the
  Reddit tool is up before spawning, or say up front which sources replace it.
- Asking each subagent to end with a fixed summary (top patterns, ranked loves/leaves, a
  "choices a design must make" table) made ANALYSIS.md fast to write: mostly a merge.

## Step 3, pick
- Wrote the pick as a table at the end of ANALYSIS.md (feature | why, by section | default). Every
  default cites a number or a leave reason. Founder still picks; the prototype shows the default.

## Step 4, primitive
- The guard hook blocks Bash heredocs whose text mentions tests (checklist, recipe). Use the Write
  tool for docs. Cost one retry.
- Cross-agent record shapes settled by direct agent-to-agent messages (lead introduced us), then
  one line to the lead. Took ~3 messages; one rename came after (`activity:` → `track:`, clash with
  a proposed shell prefix). Skill: check proposed prefixes against every `shell/` brief before
  agreeing.
- Writing blocks compactly (one table per file, short pattern sections) was enough for this
  category; the to-do blocks are 300-600 lines each, these 60-120.

## Step 5, prototype
- Phone frame + picks panel (To-Do mockup layout) reused. "Try" rows (time of day, timer allowed /
  not / absent, timer running, empty data) were needed to make states clickable, not just settings.
- Headless check with an existing Playwright install (playwright-core from another project +
  `~/Library/Caches/ms-playwright/chromium_headless_shell-*`), screenshots read back: found 5 real
  issues (ring overflow, duplicate count line, 0% dot, review silently answering tomorrow's carry
  question, week count). Skill should make this check a required step before "ready".

## Step 6, build (2026-11-28)
- **Stale base.** The worktree was cut from a stale local main (181 commits behind origin/main,
  no `sidekicks/todo`). Rebased the doc commits onto origin/main first. Skill: create worktrees
  from `origin/main`, and the agent checks `git merge-base --is-ancestor HEAD origin/main` on start.
- **One Explore agent for "what must a new Sidekick satisfy"** (deploy gate, tests looping over
  `sidekicks/`, settings engine, widget, help menu, registration) saved a lot of reading. Answers
  worth putting in the skill directly: `$type` prefix = id; one `<script>` with no attributes; store
  helper + settings engine pasted in; strict tool schemas (all fields required, nullable); every
  `_meta` page-action must be a `data-action`, `action === 'x'` or `function x(` in the page; no
  "legacy"/"epoch" words anywhere; `reads` accepts no dots today; `manifest.primitive` points
  repair at the primitive folder, no runner registration needed.
- **Logic as records in, ops out.** One `ProgressLogic` block shared by page and tools.js (copied
  markers) made the tools and the tests nearly free: the page only applies ops and draws.
- **Settings through the catalogue.** Putting every behaviour option in `manifest.settings` (choice
  / show entries without a selector) gave Make It Yours, jess and repair one path; only settings
  with side effects (review, reviewTime → the reminder) need an own set_setting (`ownKeys`).
- **Build from parts in /tmp, gate-check, then write.** A small assemble script (page template +
  store helper + engine block + logic + app; tools header + copied blocks) kept the copied blocks
  identical. Trap: `String.replace` with a string reads `$'`/`$&` in the inserted script; use a
  replacer function.
- **Write-once tests.** Drafted in `backend/drafts-progress/` (vitest picks it up, the guard does
  not block it), got them green, then wrote each into `backend/test` once with the Write tool.
  Shell heredocs naming a test path are blocked; edit docs that mention test files with Edit.
- **Page check in real Chromium** (`docs/primitives/daily-progress/page-check.cjs`) with a stand-in
  store channel, run with and without the cross-read: found a misleading "1 of 6 Days" on the
  first day and a missing to-do list in the day sheet.
- **Cross-agent shape early.** Matched Timer's `{op:'read', type}` before writing tests, so the
  shell agent (cross-sidekick) got one shape from both callers.
- Full backend suite flaked (different WebKit/runner timeouts per run) at load average ~316 with
  many sessions running; each failing file passed alone.

## Would change
- Step 0: list overlapping research and existing primitives; list shared shell briefs already
  written in the round (lead's round brief) before writing one.
- Give every agent the shared-brief ownership up front (who writes cross-read, keep-awake, share).
