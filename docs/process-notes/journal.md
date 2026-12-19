# Process notes: Journal (staging round, 2026-12-19)

Agent `journal`, branch `agent/journal`, dev port 8845. Brief: `docs/briefs/staging-round-2026-12-19.md`
section 5 "Journal". Research: midas-intel `docs/research/journal/`.

## Timeline

- Prototype `docs/mockups/journal-2026-12-19.html` (Today: A1 cards / A2 one page / A3 one at a time;
  Calendar: B1 dots / B2 filled / B3 list); opened, lead told. Lead then asked (founder) for a Look
  switch and picks in the address (`#today=…&cal=…&look=…`): added.
- Founder picked **A3** (one question at a time) and **B1** (month with dots); no more pick rounds.
- Lead: exception for Sidekick agents to add their id to `STAGING_EXTRA_SIDEKICK_IDS` and to
  `TEMPLATE_BY_SIDEKICK` / `intel.mjs` (done, one line each).
- Lead: light and dark built in plus a manual switch (founder) → `look.mode` + ? menu Look row.
- Lead: platform-shell's `sidekick.lock` → ? menu "Lock With Face ID" / "Unlock", hidden on old
  shells; agent block says it can be locked; no lock or unlock tool.
- Lead: ink mark on Sage (DESIGN 2.3) and an optional evening reminder through `reminder:` + `listen`.
- A date in my new `journal-logic` test was wrong (Dec 13 is inside the 7 days); the guard hook
  blocks edits to any existing test file, so test-guardian made the one-line fix.

## Defaults picked (brief said: pick, note, keep going)

| Question | Default | Why |
|---|---|---|
| Evening questions | What went well today, and why? / How do I feel, in one word? / What’s worth handling? / First thing tomorrow? | Research E8 (three good things with causes), E11 (naming a feeling), E5 (emotions plus meaning, not emotions alone), E16 (bedtime to-do); founder's "sees what is worth handling" |
| Weekly questions | Best moment this week? / What kept coming up? / What will I handle next week? / Grateful for this week? | E6 (gratitude once a week beat three times); "what kept coming up" makes patterns visible without AI |
| Look Back day | Sunday, offered Sunday and Monday until written; always in ? menu | brief "weekly look-back"; a setting (`lookBack.day`) |
| What Look Back shows | The last 7 days' evening answers grouped by question, then the weekly questions | so he sees what is worth handling, no AI |
| Record shape | one record per answer (`answer:<day>-<set>-<questionId>`), not per day | two devices writing different answers never overwrite each other; small autosave writes |
| 64 KB split | pieces of ≤ 40,000 bytes of JSON in `more:` records, ≤ 200 pieces (~8M chars) | brief "Long entries over 64 KB split across records"; never cut |
| Autosave pause | 700 ms, plus focus out, Next/Back, background, pagehide | brief "autosave every keystroke pause" |
| Day start | `day.start` setting, default 4am (midnight, 2, 4, 6 AM) | brief "Day starts at 4 am" |
| Week start in calendar | Sunday (`week.start`) | US founder |
| No AI | no read or search tool; `context` = counts + question words; widget = status + counts | brief "No AI anywhere"; research 2.4 (AI is the top 2026 leave reason) |
| Day screen layout | cards (all questions) for past days; steps (A3) only for tonight and Look Back | reading and back-filling a whole day at once |
| After Done (A3) | every answer as editable cards + "One at a Time" | nothing hidden once written |
| Delete | Delete Day (Undo), writes `hidden:` per answer; `more:` pieces stay | delete-means-hide rule |
| Emptying an answer | deletes that answer record and its pieces | the person removed the words; not a delete of data they kept |
| Reminder | optional evening reminder, off by default, 9 PM (7 to 11 PM), ? menu toggle; quiet once every evening question is answered (`listen` on `day:{today}` answered vs questions) | lead, 2026-12-19: the phone's engine books `reminder:` records, as To-Do and Daily Progress do |
| Mood, photos, export, import | not built (on request) | not in the brief; listed in the primitive README |
| Icon | `book.closed` on Sage `#9CAF88`, ink mark (`icon.mark: "ink"`) | DESIGN.md 2.3 (lead, 2026-12-19); the shell still draws every symbol white until it reads `mark` |

## Checks

- `check-sidekick.mjs` on the build folder: gate [], settings [], repairReady [], core tests 13/13.
- Dev server (`/tmp/journal-build/dev-server.mjs`, port 8845, in-memory store) driven in a browser:
  typing saved per answer within the pause, Next/Back, calendar dots, a past day's cards, Delete Day
  then Undo restored the answer and removed the hidden record, Edit Questions move, Look → Dark
  stored `look.mode: dark` and repainted, Lock With Face ID → Unlock.
- Not done: renders of the widget (needs the shell), a device run.

## Left / for the lead

- Tile mark: the manifest says `icon.mark: "ink"`, but `shell/Shared/SidekickIcon.swift` draws every
  symbol tile `.white`, and `backend/src/sidekicks.ts` lists only symbol and backgrounds. The ink
  symbol shows once the shell (platform) reads `mark` (not in Journal's files).

- Widget renders (docs/WIDGETS.md done check 3) need the app; blueprint is in `docs/primitives/journal/blocks/outside.md`.
- `docs/ICONS.md` row (lead's file? not touched).
- Deploy: `deploy-sidekick.mjs journal --env staging` and assign, by the lead after merge.
