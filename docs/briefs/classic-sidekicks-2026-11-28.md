# Classic Sidekicks round (founder, 2026-11-28)

Founder, 2026-11-28: build a set of classic Sidekicks everyone needs, each the cleanest minimal
version, each with its own recipe (primitive). The process we use and refine here becomes a new
`create-sidekick` skill afterwards (written by the lead after the round), which Make will use to
create new Sidekicks on request.

## The agents (one Herdr tab, worktree and branch each)

| Agent | Sidekick | Category to research |
|---|---|---|
| `study-timer` | Study / focus timer | Time trackers and focus timers: per-task timer, countdown ("spend 1 hour on this"), stopwatch, time spent per task, goals, task priority. (Forest, Toggl, Session, Flow, Focus To-Do, Be Focused, Clockify, Tide, Timing, Study Bunny, YPT, etc.) |
| `daily-progress` | Daily progress / goals | Daily goals and progress trackers: what I set out to do today, how far I got, streaks, day/week review. Separate Sidekick from the timer (founder decision); reads the timer's records if present. |
| `split-bills` | Shared expenses | Splitwise, Tricount, Settle Up, Splid, Venmo groups, etc. Needs a NEW protocol so a person can add others (on Midas or not) to a split. Research how others do it; draft protocol options. Founder decides the protocol in chat with this agent. |
| `alarm` | Alarm | Simple, basic alarm (founder's own pain point). iOS alarm options (AlarmKit etc.), what alarm apps do right/wrong. Can later attach a voice note from Voice Notes. |
| `voice-notes` | Voice notes | Simple voice notes / memo recorder (founder: "I need a voice notes app"). Apple Voice Memos, Just Press Record, Otter, AudioPen, Whisper Memos, etc. |
| `recipes` | Recipe book | Paprika, Mela, Crouton, Pestle, Recipe Keeper, etc. Has "add ingredients to grocery list" (link to `grocery`). |
| `grocery` | Grocery list | AnyList, Bring!, OurGroceries, Listonic, Apple Reminders groceries, etc. Owns the grocery item record shape that `recipes` writes to. |

## Process every agent follows (stop at step 5)

1. **Read first:** `docs/PRODUCT.md` (sections 1-5 at least), `docs/WRITING.md`, `docs/DESIGN.md`,
   `docs/NOTIFICATIONS.md`, `docs/WIDGETS.md`, `CLAUDE.md`, and the To-Do primitive as the worked
   example: `~/Desktop/Midas/midas/docs/primitives/todo/` (README, records, recipe, checklist,
   blocks) and `~/Desktop/Midas/midas/docs/mockups/todo-primitive-2026-10-31.html`. Read these by
   absolute path in `~/Desktop/Midas/midas`: some are uncommitted and not in your worktree. Never
   read `docs/legacy/`. For alarm/notifications also midas-intel
   `docs/research/ios-notifications-reference.md`.
2. **Deep research** (spawn your own research subagents, on Opus, `model: "opus"`): the best apps
   in the category; what users love (reviews, Reddit, App Store, forums, with quotes and links);
   what users hate and why they leave; the feature patterns. Write it to
   `~/code/midas-intel/docs/research/<sidekick>/` (ANALYSIS.md plus group notes). Do not commit
   midas-intel; the lead commits.
3. **Pick:** a shortlist of features for the first version: the cleanest minimal version that
   still has what people love, with the hated things removed. Every other pattern stays in the
   primitive tagged "on request".
4. **Primitive (the recipe):** `docs/primitives/<sidekick>/` in your worktree, same shape as the
   to-do one: README, `blocks/`, `records.md` (unified `$type` records only), `recipe.md`
   (default preset), `checklist.md`. Native pieces the shell lacks go in `shell/` as briefs, not
   built. Agent tools (every action is a tool, CLAUDE.md) and the widget blueprint are listed.
5. **Clickable prototype:** `docs/mockups/<sidekick>-<YYYY-MM-DD>.html`, self-contained, no CDN,
   sized for iPhone 16 Pro, every option live, picks as clickable rows on the page. Then **stop
   and tell the founder it is ready** (and the lead). The founder picks; building waits for his go.

Also keep `docs/process-notes/<sidekick>.md` in your worktree: what worked, what did not, what
took long, what you would change in this process. This feeds the `create-sidekick` skill.

## Rules

- Edit only inside your worktree (plus your midas-intel research folder). Never edit `CLAUDE.md`,
  `docs/PRODUCT.md`, `docs/PARALLEL-AGENTS.md`, `backend/package*.json`, `backend/wrangler.jsonc`.
- No Sidekick code until the founder says build. Never merge into `main`. Commit on your branch.
- Founder chats with you directly in your tab; follow his calls there. Information, not judgment;
  visuals over text; short answers.
- Cross-agent questions (recipes <-> grocery record shape, daily-progress reading the timer,
  alarm <-> voice notes): message the other agent directly (SendMessage to its session name, e.g.
  `grocery-5e`; ListAgents), then send the lead the agreed shape in one line. Cross-Sidekick
  WRITES are out (PRODUCT.md §3): use hand-off records the reader pulls in.
- No simulator needed for this phase.

## Agreed between agents

- **study-timer -> daily-progress** (2026-11-28): daily-progress reads only (never writes)
  `session:<id>` `$type` `timer.session` {trackId, title, startedAt, endedAt, durationSec,
  dayKey, timeZone, mode, plannedSec, pausedSec, pausedAt, source, note, deletedAt} and
  `track:<id>` `$type` `timer.track` {title, goalMin, goalPer day|week, color, emoji,
  priority, order, archivedAt}. Counts only records with durationSec and no deletedAt.
  Detail: endedAt/durationSec absent while running; a session crossing midnight is split in two
  on stop; mode stopwatch|countdown|pomodoro; source timer|manual; daily-progress goals may carry
  trackId. (Renamed from `activity:` 2026-11-28: the daily-planner shell brief reserves
  `activity:` for Live Activities.)
- **recipes -> grocery** (2026-11-28, option A pending founder): recipes writes its own
  `grocery-add:<id>` `$type` `recipes.groceryAdd` {items[{name, qty?, unit?, note?, line?, aisle?}],
  source{kind:"recipe", id:"recipe:<id>", title}, createdAt}. Grocery reads it with consent,
  merges, picks the list, marks it used with its own `taken:<id>`. Full: grocery worktree
  `docs/primitives/grocery/records.md` section 5.
- **Cross-Sidekick read** (`reads` + consent, PRODUCT.md D7) exists in no code yet. One shared
  shell/backend brief, owned by daily-progress (in its primitive's `shell/`); recipes/grocery
  hand-off (option A) and any other reader point to it, not write their own.
  Owner (founder go 2026-11-28): agent `cross-sidekick`, branch `agent/cross-sidekick`, port 8798.
  Path: daily-progress worktree `docs/primitives/daily-progress/shell/cross-sidekick-read.md`
  (generic `reads`, read-only `store.read(type)`, consent sheet, grant records; no backend change).
- **timer -> To-Do, write on tap** (proposed by study-timer 2026-11-28, for the shell-piece owner):
  read `{op:"read", type:"todo.item"}` -> `{ok, records:[{key, value, sidekick}]}`; tick
  `{op:"update-shared", sidekick, key, patch:{done:true, completedAt}}` (own op name so an old shell
  answers "unknown op"). Patch = what To-Do's notification Done writes; To-Do makes the next repeat
  copy on open. Timer manifest `reads: ["todo.item"]`; `session.ref {type, sidekick, key}`; running
  face "Done" = stop + tick, plain Stop never ticks; no voice tool ticks. `ok:false` -> no To-Do rows.
  Isolated in the timer's `todoBridge` adapter.

## Shared shell briefs (reference these; don't write your own)

| Need | Brief (owner worktree) |
|---|---|
| Read another Sidekick's records | daily-progress: `docs/primitives/daily-progress/shell/cross-sidekick-read.md` |
| Keep screen on while Sidekick in front | recipes: `docs/primitives/recipes/shell/keep-awake.md` (`screen.keep-awake` request record) |
| Share sheet into a Sidekick | recipes: `docs/primitives/recipes/shell/share-to-sidekick.md` (`accepts: ["url","text"]`, `share:<id>`) |
| Running timer on Lock Screen + Dynamic Island (Live Activity) | study-timer: `docs/primitives/study-timer/shell/live-timer.md` (align with daily-planner's `activity:` draft) |
| Start/stop timer from widget, Control Center, Siri | study-timer: `docs/primitives/study-timer/shell/timer-controls.md` |
| AlarmKit permission state readable by page (denied / iOS<26 silently falls back to Time Sensitive); snooze off/length per alarm | alarm: `docs/primitives/alarm/shell/alarm-gaps.md` gaps 1, 2 |
| Audio in a page: CSP `media-src` for `blob:` (blocked today), mic grant, 20 MB cap, `store.deleteFile`, share a file out | voice-notes: `docs/primitives/voice-notes/shell/page-audio.md` |
| Native recording (`audio.record`), recording Live Activity, New Voice Note control | voice-notes: `docs/primitives/voice-notes/shell/native-recorder.md` |
| On-device transcription (`audio.transcribe`, SpeechTranscriber; Whisper server option) | voice-notes: `docs/primitives/voice-notes/shell/transcribe.md` |
| Widget tap opens a route `{open:"#route"}`; "latest N records" source | voice-notes: `docs/primitives/voice-notes/shell/widget-gaps.md` |
| Widget `records` source sorted by a field | grocery: `docs/primitives/grocery/shell/widget-sort.md` |
| People: add others to a Sidekick (A text / B group link / C personal links; guest page add+tick; `store.syncedAt()`; push fan-out per space). One protocol for all Sidekicks; agreed with grocery | split-bills: `docs/primitives/split-bills/shell/people-protocol.md` |
| Share text or a file OUT of a Sidekick (`share.text`); overlaps voice-notes page-audio "share a file out" | split-bills: `docs/primitives/split-bills/shell/share-out.md` |
| Open outside links (Venmo, Cash App, PayPal; SidekickNavigationGuard cancels them today) | split-bills: `docs/primitives/split-bills/shell/open-pay-links.md` |

Timer/alarm end alert needs no new shell: existing `reminder:` with reminderType alarm/timeSensitive.

New shared shell brief: tell the lead; it gets a row here.

## For CONCERNS.md (lead adds after the round; main's CONCERNS.md has other sessions' edits)

- Widget `records` sources can't filter on `{today}` in `where`; daily-progress works around it by
  writing `day:<today>.top` (2026-11-28).
- Cross-Sidekick read not built (shared brief above).
- AlarmKit: open Apple bug, alarms late/silent until phone wakes (forum 846063, iOS 26.0-27.0 RC);
  fixed 9-min Snooze also shows on timer ends (alarm, 2026-11-28).

## Status

| Agent | Step | Branch / prototype |
|---|---|---|
| study-timer | BUILDING as Sidekick id `timer` (`sidekicks/timer`, tools `timer.<verb>`, on screen "Timer"; deploy gate needs `$type` prefix = id) (founder go 2026-11-28; proposed defaults: own card + alarm at end, midnight split, banner alert, pomodoro in, nothing at stake; esc bug fixed, all picks click-tested) | `agent/study-timer` 79690e5, `docs/mockups/study-timer-2026-11-28.html` (22/22 checks; backend 1184/1184; pick 5 "something at stake" added); research committed midas-intel |
| split-bills | 5 done, ready for founder | `agent/split-bills` a55344b+978f161, `docs/mockups/split-bills-2026-11-28.html`; guard hook blocked guard/midas-intel suites from worktree (docs only); research committed midas-intel |
| alarm | 5 done, ready for founder | `agent/alarm` 66e4f1b, `docs/mockups/alarm-2026-11-28.html`; core needs no shell change; skip-next not yet run on a phone; research committed midas-intel |
| recipes | 5 done, ready for founder | `agent/recipes` 26b008f+7847b46, `docs/mockups/recipes-2026-11-28.html`; research committed midas-intel |
| grocery | BUILT, not merged | `agent/grocery` 2cc9472; backend 2055/2055; rules checked; waits on store.read + sharing shell side; tile Chartreuse = same as To-Do |
| voice-notes | 5 done, ready for founder | `agent/voice-notes` 5752828, `docs/mockups/voice-notes-2026-11-28.html`; research committed midas-intel |
| daily-progress | 5 done, ready for founder | `agent/daily-progress` c1d0db6, `docs/mockups/daily-progress-2026-11-28.html`; research committed midas-intel |


- 2026-11-28 late: founder asked for one agent to put the app parts into build 47. Agent `build-47`
  (Herdr w2D tab build-47, worktree `midas-worktrees/test-build-47-classic`, branch
  `agent/test-build-47-classic` off origin/agent/test-build-47 2b5b3c9; brief
  `docs/briefs/build-47-classic.md` there). Merges cross-sidekick, alarm, sharing (applinks lines
  held until founder OK), voice-notes. Does not touch `midas-worktrees/test-build-47`, where another
  session is mid-merge.
- Split Bills: founder approved prototype 2 ("finalize"), plus jess voice add/control. Locked
  P1-P10 + agent-block.json (15 tools, 21 examples) at agent/split-bills 761e286; group: retired
  for ~<space>/ keys; confirm:<paymentId>. BUILT 2026-11-29 agent/split-bills 1bebcce (on sharing 3eeb039): backend 2090, shell 1330/0; touches SpaceSync.swift (space.remove), new open.link; goes into build 47 as 5th branch.

- 2026-11-29: build-47 DONE, origin/agent/test-build-47-classic 690f5a8 (build 47 + first run 33d0430
  + cross-sidekick, alarm, sharing, voice-notes, split-bills, applinks). Guard 42, backend 2457, shell
  1602/1602, intel 31. Real bug fixed: VoiceSegmentJoiner reset per recognition (fail-proof not
  obtained: simulator hung twice). voice-notes repair agent added 991615a, build branch ff to it, backend 2464;
  two migrations 0017 (repair_cancel, spaces), rename before main; space.*/open.link not in
  supportedKinds; staging deploy list in agent's report (DEPLOY.md says deploy from main).

## Founder picks pending

1. recipes -> grocery: A hand-off record (in use), B open grocery with payload, C one allowed
   cross-write type (breaks §3). Detail: cross-sidekick-read.md.
2. Timer (on its page): midnight split, default end alert, pomodoro in v1; and Lock Screen card: A own `activity:` Live Activity + one-off alarm reminder at end
   (proposed), B AlarmKit's native timer. Never both. Detail: study-timer `shell/live-timer.md`.
3. Voice notes recording: A page records (stops when phone locks), B shell records (Live
   Activity, Control Center, keeps going locked). Detail: voice-notes `shell/native-recorder.md`.
4. Recipes: Cook Soon in or out; Paprika/Mela import now or later (Paprika 4 went subscription
   2026-11-13).
5. Split bills people protocol: A text / B group link / C personal links (also covers grocery's
   shared list). Detail: split-bills `shell/people-protocol.md`; pick on the prototype's People panel.

## Lessons (feed create-sidekick)

- **Dead pick rows (grocery, 2026-11-28):** an `esc()` built on `div.innerHTML` does not escape
  quotes, so `data-val="${esc(JSON.stringify(v))}"` breaks on string values and every text pick dies.
  Escape `& < > " '` explicitly (To-Do's `Logic.escapeHtml`). Prototype checks must click every
  pick for real in WKWebView, not just load the page. Study-timer had the same bug.

## Merge notes (lead)

- `ShellRequests.supportedKinds` pin (HomeScreenWidgetSheetTests): voice-notes adds `audio.record`,
  sharing adds `space.invite` / `space.leave` / `space.report`. One test-guardian request at merge,
  after both land.
- Daily Progress `reads` [] -> todo.item + timer.* after cross-sidekick merges; progress-tools pin
  via test-guardian.
- Sharing adds `applinks:` (live + staging) to both entitlements files, inside the existing
  Associated Domains capability: founder to OK before merge; needs a device try.
- Recipes: rebase onto origin/main (drop c937531/6bc549b), conflict in runner/lib/prompt.mjs.
- Timer (`agent/study-timer` 5555d7c): `reads` [] -> ["todo.item"] after cross-sidekick merges;
  snoozeMinutes 0 takes effect after alarm merges. Both touch runner/lib/prompt.mjs + intel.mjs
  like recipes/grocery: expect small conflicts.

## Lead handoff (2026-11-29, safe clear)

State: every branch built, none merged to main (founder: "Do not merge to main yet"). All 9 agents
ran safe-clear-context; each says safe to clear, no uncommitted code (grocery's guardian log line
committed by lead, b559499).

Phone build: `origin/agent/test-build-47-classic` 991615a = build 47 (incl. first run 33d0430) +
cross-sidekick, alarm, sharing, voice-notes, split-bills, applinks (founder OK 2026-11-29), voice-notes
repair agent. Guard 42, backend 2464, shell 1602/0, intel 31. Founder line:
`cd ~/Desktop/Midas/midas-worktrees/test-build-47-classic/shell && git pull && xcodegen generate --quiet && open Midas.xcodeproj` (Midas Test).

Needs the founder:
1. Merge to main then staging deploy, or staging deploy from the build branch (DEPLOY.md §1 says main
   only). Deploy list: build-47 agent's report (migrations 0017_spaces + 0019_guest_signups, server,
   pages alarm/voice-notes/split-bills, runner).
2. Phone try: invite tap opens Midas; Alarm; Voice Notes locked/Live Activity/control/interruptions;
   Connect Timer to To-Do sheet.
3. Timer's five prototype picks (built on defaults: no Lock Screen card, past-midnight split per day,
   end alert as banner, Pomodoro as preset, nothing at stake). agent/study-timer
   docs/concerns/2026-11-29-timer-build.md (fd2fc96).
4. Alarm: listen to the 8 sounds, keep or replace.
5. Recipes: build Paste a Link (backend import) or not.
6. List space.* / open.link / space.remove in ShellRequests.supportedKinds ({op:"shell"}) or not;
   pin change via test-guardian.

Lead owes:
- Timer: Pomodoro break buttons get a voice tool (every-action-by-voice rule; needs a saved break
  record). Tell the timer agent.
- After cross-sidekick merges: timer reads ["todo.item"]; Daily Progress reads todo.item + timer.*
  (test-guardian for the progress-tools pin).
- Recipes: rebase onto origin/main, prompt.mjs conflict, shell suite.
- Renumber 0017_spaces.sql (e.g. 0020) + docs/SHARING.md mention before main.
- Merge order at go: temp worktree off origin/main; build-47-classic already holds 5 branches; add
  recipes, grocery, daily-progress, study-timer; all suites; push main only on go.
- After the round: "For CONCERNS.md" items above into docs/CONCERNS.md; PRODUCT.md §6 build state
  (Timer etc.); write the create-sidekick skill from docs/process-notes/*.md.
- midas-intel design doc commit 03cd8d3 (2026-11-29 decisions) is local only: ~/code/midas-intel main
  has diverged (33 local / 14 remote, pre-existing); push after someone reconciles it.
- Decisions branch docs/classic-round-2026-11-28 at fb40cf8 (pushed), not main.
