# Habits: process notes (agent `habits`, staging round, 2026-12-19)

Brief: `docs/briefs/staging-round-2026-12-19.md` (sections 1-3, 5 Habits). Branch `agent/habits`,
dev port 8846. Research read: midas-intel `docs/research/habits/ANALYSIS.md`.

## Done

- Prototype `docs/mockups/habits-2026-12-19.html`: Today (T1-T3), progress (P1-P3), friends
  (F1-F2), widget; System / Light / Dark; picks written to the URL hash. The founder's picks were not
  read (lead, 2026-12-19): defaults T1, P2, F1 built; changes come through repair.
- Primitive `docs/primitives/habits/` (README, records, recipe, checklist, blocks/).
- `sidekicks/habits/` from the create-sidekick scaffold (`--like progress`), then hand-built:
  14 tools, 55 catalogue entries, 4 behaviour settings (`day.starts`, `week.starts`,
  `streak.grace`, `appearance`), widget small + medium, Appearance switch, Face ID Lock toggle.
  `check-sidekick.mjs`: ok (gate, settings, repairReady all empty).
- Repair agent `runner/agents/habits.md`; `habits` in `TEMPLATE_BY_SIDEKICK`, 11 `habits-*` intel
  entries, `STAGING_EXTRA_SIDEKICK_IDS` (lead's exception, 2026-12-19).
- Tests: `backend/test/habits-core.test.ts` (scaffold plumbing), `habits-logic.test.ts`
  (behaviour; mutation-checked: breaking the grace, the 4 AM day or the shared days each fails
  it), `platform-habits-2026-12-19.test.ts` (registries, engine, contrast, light/dark switch
  copies, lock toggle never a tool). The logic checks pass in Los Angeles, UTC, Kolkata and
  Auckland time.
- Looked at in a browser against an in-memory store (port 8846): Today, check-in + Undo,
  Yesterday, habit screen and calendar, share toggle, add sheet (typed text kept while picking a
  schedule), reminder sheet, menu, Appearance; no console errors.

## Defaults picked (brief: pick, note, keep going)

| Topic | Default | Why |
|---|---|---|
| Soft run | done days back from today; a week with more than `streak.grace` (2) missed scheduled days ends it; today unfinished never a miss | "2 skips a week" |
| N-a-week run | a past week keeps the run when its count is met (paused days lower it); no extra grace | the flexibility is the schedule itself |
| Skip button | none; misses fall under the grace, Pause covers sick/travel | fewest taps |
| Unscheduled check-in | counts as a done day | never penalise doing more |
| Reminder | one `reminder:daily` at 8 PM made with the first habit, Normal level, notes = habit names | "one daily reminder"; one iOS slot |
| Week start | Monday | most of the founder's other mockups |
| Friends | one space per sharer (`<name>'s Habits`), per-habit opt-in, read only on the page | "personal habits stay personal unless shared" |
| Friend detection | any `~sp_…/space:info` that is not `share:self`'s space (not the shell's `space:` record, which has no manifest type) | samples must fit their types |
| My name | asked once on the People screen ("Your Name"), `profile:self` | person record needs a name |
| Widget | ring done/of + "2 Left" / "All Done"; medium adds today's list; no ticks | glance only, keeps the record shapes simple |
| Tile | Lemon `#FFE600`, `leaf.fill` | unused palette colour |
| Appearance | System (default) / Light / Dark in "?" menu, kept in `settings:self.appearance` | founder 2026-12-19 |

## Left / for the lead

- **Server rule (backend, not mine):** friends are read only only because the page offers no
  writes. A `SIDEKICK_RULES.habits` in `backend/src/spaces.ts` refusing `~sp/habit:` writes from
  anyone but the space owner would enforce it.
- **Widget renders (WIDGETS done check 3):** no PNG of the widget; needs a simulator run of the
  shell (WidgetKit). Records pass the shell checker in tests.
- **4 AM vs `{today}`:** the shell's `{today}` (reminder `listen`, widget day keys) is local
  midnight. Between midnight and 4 AM the reminder reads the next calendar day's record; harmless
  at the default 8 PM. A day-start offset in the shell would close it (research checklist 13).
- **Widget at midnight:** `glance:self` keeps the last written state until Habits or a tool writes
  again (no `{today}` in a widget `where`; research gap 7).
- Not built (on request): quantities, quit habits, skip with a note, groups, widget ticks, push on a
  friend's check-in, leave / remove person / report inside Habits.
- Never deployed; never merged.
