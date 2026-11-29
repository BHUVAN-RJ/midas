# Process notes: alarm (classic Sidekicks round, 2026-11-28)

What worked, what did not, what took long, what to change. Feeds the `create-sidekick` skill.

## Step 1, read first

- Worked: an alarm study already existed (midas-intel `docs/research/alarms/`, 2026-10-11: ten
  apps, App Store review samples, a 48-item completeness checklist, AlarmKit platform facts).
  Step 2 became a gap fill (Reddit and forums, simple apps, AlarmKit changes since October), not a
  redo. **Skill change:** step 1 should list `ls ~/code/midas-intel/docs/research/` and reuse any
  folder for the category before spawning researchers.
- Folder name clash: the brief says `docs/research/<sidekick>/` = `alarm/`; the old study is in
  `alarms/`. New notes went in `alarm/`, with `ANALYSIS.md` pointing to `alarms/`.
- Took long: `NOTIFICATIONS.md` and `WIDGETS.md` are long; the parts an alarm needs are
  NOTIFICATIONS 4.2 (`reminderType`), 5 (levels, L5/L7), 7 (alarms paragraph) and WIDGETS
  Sources, Taps, Add to Home Screen.
- Found by reading shell code, not docs: the shell already rings AlarmKit alarms from a
  `reminder:` record with `reminderType: "alarm"` (since 2026-10-24); snooze is fixed at 9 min
  (`AlarmReminderShared.snoozeSeconds`); Stop writes nothing back to the record; a native daily or
  weekly alarm ignores `doneThrough`, so "skip next" has to move `at` instead
  (`ReminderPlanner.upcomingAlarms` / `nativeRepeatingBookings`). **Skill change:** for any
  Sidekick that leans on a shell engine, grep the engine code for the fields the Sidekick will
  write; the docs do not say everything.

## Step 2, research

- Two Opus researchers in parallel, each with a gap list taken from the old study: (a) users
  outside the App Store + apps that sell simplicity + alarm sprawl, (b) AlarmKit state now.
  AlarmKit agent took ~6 min; users agent ~25 min (Reddit MCP down: BrowserOS not connected;
  reddit.com blocks fetches; it used the Arctic Shift archive, which rate-limited some subs).
  **Skill change:** say in the researcher brief which Reddit route to use if the MCP fails.
- Most useful single finding came from Hacker News, not Reddit: the AM/PM wheel failure and the
  Android "alarm set for 9 h 22 min" toast. Search HN for every category.

## Step 3, pick

- Picking was fast once both studies sat in one table: love / leave reason / what the platform
  allows. The "not possible on iOS" column (fade-in, volume, vibrate-only, mission before Stop)
  saved the founder from picking things that cannot be built. **Skill change:** every pick table
  gets a "possible?" column from the platform research.

## Step 4, primitive

- Kept blocks shorter than To-Do's (6 files, not 10): an alarm has fewer patterns. The template
  fields stayed; long block docs would not have added information.
- Shell gaps: one brief file with numbered gaps worked better than one file per gap; the lead
  could point other agents at "gap 1" and "gap 2" (study-timer reuses them).
- Cross-agent messages from the lead arrived mid-work (shared shell briefs table; study-timer's
  end alert; voice-notes' page audio). Answering them took little time because the shell code
  had been read in step 1.

## Step 5, prototype

- One file, phone frame left, picks as rows right, a stand-in `store` with the real record shape.
  The ringing screen and countdown card are imitations, labelled "Drawn by iOS".
- Headless check before saying ready: Playwright from an existing `node_modules` plus the cached
  Chromium (`executablePath`), a click-through script in `/tmp`, screenshots read back. Found two
  bugs (stopped one-time alarm showed the stop time; "Rings in 19 min" for a 20 min nap).
  **Skill change:** make this check a step, with the script kept as a template.

## After step 5: founder picks and build (2026-11-28)

- The founder said "build" right after trying the prototype, with picks in his own words plus
  three new asks (snooze controls, real wake sounds, a wake puzzle later). Three questions in one
  popup settled what was ambiguous ("Edit Alarm is clumsy" = the whole sheet layout; sounds made
  by us; puzzle: not now, but repair must be able to add it). **Skill change:** after the
  prototype, expect "build" in the same message; have the question list ready.
- His saved picks lived in the prototype's localStorage in his browser; they could not be read
  from disk. **Skill change:** the prototype gets a "Copy My Picks" button (settings JSON to the
  clipboard), or keeps picks in the page's URL hash.
- He believed custom alarm sounds need the app awake; with AlarmKit they don't (bundled or
  `Library/Sounds` files, under 30 s). Apple ringtones and Apple Music cannot be used by any app.
  Put platform facts like this in the question itself.
- Sounds composed in code (`scripts/make-alarm-sounds.py`, numpy + afconvert, IMA4 CAF): no
  licence, 8 × 28 s = 5 MB. Quick to make; whether they are good is the founder's ear.
- Two Opus subagents in one worktree (shell vs Sidekick) worked: disjoint folders. The Claude
  session restarted twice mid-build; WIP commits after each restart kept everything. **Skill
  change:** commit WIP before resuming any stopped agent.
- Other branches edit the same shell files (voice-notes, cross-sidekick). Agreeing exact line
  placements by message before merge was cheap. **Skill change:** a shell brief lists the shared
  files it touches so the lead sees overlaps early.
- The test guard makes new check files write-once: the Sidekick agent drafted them in a scratch
  folder until green, then wrote each once into place.
