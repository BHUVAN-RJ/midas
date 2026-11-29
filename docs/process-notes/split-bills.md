# Process notes: split-bills (classic Sidekicks round, 2026-11-28)

What worked, what did not, what took long, what to change. Feeds the `create-sidekick` skill.

## Step 1: read first

- Worked: brief lists every doc by absolute path. PRODUCT.md is 109 KB; reading headings first,
  then only sections 1-5, the To-Do and widget additions, was enough.
- Found by grep, not in the brief: prior split research already exists
  (midas-intel `docs/research/split-user-research-2026-10-25.md`, 556 lines, 2,637 reviews;
  `money-manager-user-research-2026-10-25.md`). The skill should say: grep midas-intel
  `docs/research/` for the category name before starting research, and brief the researchers to
  extend it, not repeat it.
- Found: sharing between people is NOT built (backend has per-user ops, no groups/members table;
  APNs push exists). The old plan (fork mode, shared mode, `share.members`, report/block for
  4.7.1) is in PRODUCT.md section 2 "Build 2" and section 5. Any Sidekick that involves other
  people needs this checked first.

## Step 2: research

- Two Opus researchers in parallel: (a) apps, love/hate, settle-up links; (b) how apps add
  people + iOS mechanisms (universal links, App Clips, iMessage apps, CKShare).
- Took long: each researcher ran ~18-22 min. Reddit is still mostly blocked (Arctic Shift rate
  limits and 422s); App Store RSS and vendor help pages carried the evidence.
- Worked: giving the researchers the existing note and telling them to extend and correct it.
  They found 4 corrections (Splitwise price reports, cap varies, Venmo Android hand-off broken,
  Apple Cash split bill is iOS 27).

## Step 3-4: pick and primitive

- The pick mostly came from the 2026-10-25 note's S1-S20 table plus ANALYSIS §3 ("what every
  well-rated app has"). Rule: core = every well-rated app has it, or its absence is a leave
  reason; else on request.
- Checked shell code before writing briefs: `SidekickNavigationGuard` cancels every navigation
  off the Sidekick, so pay links need a shell brief. Reading the code saved a wrong "page alone".
- Mid-way the lead said: one people protocol for every Sidekick, talk to grocery directly. Doing
  that early would have saved a rewrite. Skill should say: before drafting a cross-Sidekick piece
  (sharing, share-out, open links), ask the lead which other agents need it and message them first.
- Grocery's answers changed the protocol: guest web page must allow add and tick (not view only);
  soft delete stays the Sidekick's (tombstones are not readable); `store.syncedAt()` needed; push
  fan-out per space.

## Step 5: prototype

- One file: phone frame plus a right panel with three tabs: People (protocol options as clickable
  cards with tick tiles, and the friend's phone), Picks (v1 / later rows, Copy Picks), Make It
  Yours. Showing "what the friend sees" as a second view of the same phone worked well.
- Tested headless with the Playwright Chromium in ~/Library/Caches/ms-playwright (no Chrome
  installed): an injected script clicks through every flow and prints PASS/FAIL, plus
  screenshots. Found one bug (friend link "undefined" before an invite). Worth making the
  standard prototype check in the skill.
- Suites: the guard hook blocks a worktree agent from running the guard and midas-intel suites.
  This branch is docs only; the skill should say who runs suites in a docs-only round.

## Round 2 (founder, 2026-11-28: "this is shit", fewer clicks, no links, people, voice)

- First prototype failed on look and taps: it showed protocol options and settings panels, not the
  Sidekick. Second prototype `docs/mockups/split-bills-people-2026-11-28.html` uses the kit from
  midas-intel `docs/research/sharing-protocol/sidekick-building-blocks.md` section A (paper, ink,
  one tile colour, hero number, ink pill, quiet "?").
- Taps cut by design, not by trimming: one typed line ("Dinner 60 with Aman and Priya", parsed into
  chips) or the same sentence spoken; the people in the line pick the space (same people = same
  one, add a third = a new one), so there is no create step and no "group" word.
- Settle is two records: payer writes `payment:`, receiver taps Got It (`confirm:<payment>`), or
  Not Yet. Server rule built on agent/sharing.
- Lesson for the skill: study the built Sidekicks' UI before the first prototype, and show tap
  counts next to the phone.
- Sharing protocol built on agent/sharing (server, shell, tests); see `docs/SHARING.md` there.

## Picks locked (founder, 2026-11-28: "looks good, let's finalize that", plus jess)

- Prototype 2's picks P1-P10 are in the primitive README ("Locked picks"); `group:` retired in
  `records.md` (shared records are `~<space>/` keys), `confirm:` added with `landed`.
- Voice: `agent-block.json` holds the full agent block (15 tools, 21 spoken examples covering add,
  edit, settle with receiver confirm, people, undo). Written as a file next to the primitive so
  the build pastes it into `manifest.json` unchanged.
- Lesson: name the tool list while drawing the prototype; every button in it became one tool.

## What I would change in the process

1. Grep midas-intel for prior research before step 2.
2. Name cross-Sidekick pieces in the brief up front, with an owner, before agents start.
3. A standard headless prototype check (clicks every control, fails on console errors).
