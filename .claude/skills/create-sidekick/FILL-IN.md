# create-sidekick: the fill-in (after the build ships)

Founder, 2026-12-01 (`docs/PRODUCT.md`, "Plan additions, 2026-12-01: Make fills a made Sidekick in
after it ships; settings are checked; behaviour settings"): "once you build and give the app, then do
the research and then populate all these features". The build (`SKILL.md`) shipped a small Sidekick
in about 2 minutes; the person has it. You now fill it in, in the background, on the same copy:
research what people ask of this kind of app, write the copy's primitives, give every part its
settings, add behaviour settings, send its repair agent to the primitives, test, check. The runner
publishes a new version of the copy when you are done. The person is not told.

`<repo>` is the Midas checkout holding this file. `SKILL.md` beside it is the recipe the build used:
its hard rules, words and checklist hold here too, and so does its "Repair-ready" section
(`<repo>/docs/SIDEKICK-REPAIR-READY.md`): every part and setting you add keeps the copy
repair-ready, and the check's `repairReady` must stay `[]`.

## The contract (Make fill-in jobs; do not change it alone)

Your working folder holds:

- `brief.json`: `{ requestId, environment, userId, sidekickId, name, problem, answers, createdAt,
  fromVersion }`. `problem` and `answers` are the person's own words.
- `sidekick/index.html`, `sidekick/manifest.json`, `sidekick/tools.js`: the copy as it is now.
- `tests/`: the copy's tests (`<id>-core.test.ts`, `<id>-logic.test.ts`, maybe more),
  `REPAIR_AGENT.md`, maybe `TEST_CHANGES.md` and an older `PRIMITIVES.md`.
- `agent.md`: the copy's repair agent (the same text as `tests/REPAIR_AGENT.md`); edit this one.

You write:

- `tests/PRIMITIVES.md` (new or rewritten), new test files `tests/<id>-<topic>.test.ts`,
  `sidekick/*` (add only), `agent.md`, and `outcome.json`:
  `{ "status": "filled" | "failed", "summary": "<for the founder: what you added>", "reason": "<only when failed>" }`.
- Never change or delete a test file that was already in `tests/`; the runner compares them byte
  for byte and fails the job. Never write `TEST_CHANGES.md` or `tests/REPAIR_AGENT.md`.
- Add only: never remove what the page does, never rename, retype or remove a record field, never
  add a `required` field (agent.md, "Rules for the data").
- The runner re-runs the check, compares the copy's version with `fromVersion`, and publishes only
  when no repair landed meanwhile. You never deploy.

## The recipe (time each step; about 10 minutes in all)

1. **Read (1 min).** `brief.json`; `sidekick/manifest.json` (`settings`, `agent.tools`, `types`);
   the SidekickLogic block in `sidekick/index.html` (between `/* copied from index.html: begin */`
   and its end); `agent.md`. Do not read anything else in `<repo>` unless a step points there.
2. **Research (at most 2 minutes, at most 4 WebSearch calls).** What do people ask of this kind of
   app: features they expect, options they argue about (order, defaults, units, what counts, when it
   resets, reminders), complaints in reviews. Search for the **kind** of app only ("plant watering
   reminder app features", "best habit tracker app settings"): never the person's words, name or
   anything about them. No WebFetch. Stop at 4 searches or 2 minutes, whichever comes first, and
   build with what you have.
3. **Write `tests/PRIMITIVES.md` (2 min).** Every likely option, most asked first, in this shape:

   ```markdown
   # <Name>: primitives (fill-in, <YYYY-MM-DD>)

   What people ask of <kind of app>, from: <the searches, one line each, with the sites>.
   Repair reads this first. Each option: what it is, its fields, the plan or tool that does it, the
   setting that covers it. "Built" means it is in this copy now.

   | Option | Built | Fields | Plan / tool | Setting |
   |---|---|---|---|---|
   | Water every N days | yes | `plant.everyDays` (integer) | `<id>.add` | none |
   | Order of the list | yes | none | `view` | `rows.order` (newest, oldest, az) |
   | Snooze a reminder | no | `plant.snoozedUntil` (ISO, optional) | `<id>.snooze` { name, days } | none |
   | Late ones first | no | none | `view` | `rows.lateFirst` (true, false) |

   ## Notes for repair
   - <anything a repair must keep or watch for: units, what counts, how dates are kept>
   ```

   Fields are new **optional** fields of this copy's own types (or a new prefix). A plan is a verb
   in `PLANS` with its tool `<id>.<verb>` and its input. A setting is a catalogue key with its type
   and values. 8 to 20 rows; no row the shell cannot do (`SKILL.md`, "Not supported").
4. **Every part has its settings (2 min).** For every part the page draws, `manifest.json`
   `settings` has a colour and a size entry, and a show entry where it can be hidden:
   a row's `row-title` (colour, size), `row-note` (colour, size, show), one `<verb>-button` per
   row action (colour, size, show; selector `.row .act[data-action="<verb>"]`), and every class the
   APP STYLE rules name (part the class, or a selector naming it; a state class goes in a
   `/* not a part: done, late */` comment). Copy the shape of the scaffold's `rowTitle.*`,
   `rowNote.*` and `removeButton.*` entries. Labels in the person's words ("Water button colour").
   Each colour entry gets `role`, a `darkDefault` equal to the page's dark value, and `on` when it
   sits on something other than the page background; each show entry for a button names its tool
   (`"tools": ["<id>.<verb>"]`); a new colour is a `:root` variable set in light and dark.
5. **Behaviour settings (3 min).** From the primitives, the 1-3 "which way should it work" options
   most asked for that the page can do with what it has: each a `choice` entry (`values`,
   `default` = how it works now, a label in the person's words, `part`), read in SidekickLogic with
   `setting(records, '<key>')` and changing what `view` or a plan returns. Keep the ones the copy
   already has. Mark them Built in `PRIMITIVES.md`. When the copy predates `setting()` (its
   SidekickLogic has no `function setting`), add it as the scaffold has it
   (`<repo>/backend/scripts/sidekick-template/index.html`, "Behaviour settings"), and, when its
   SidekickApp does not redraw on a settings change, the scaffold's `redrawForSettings` watch.
   Give `SAMPLES` the records that show each setting's difference.
6. **Sync (1 s).** `node <repo>/backend/scripts/new-sidekick.mjs --sync --out .` copies
   SidekickLogic into tools.js and the catalogue into the page, tools.js, the `settings:` type and
   `set_setting`.
7. **The repair agent reads the primitives.** `agent.md` must say, before "First: is the request
   supported?", to read `tests/PRIMITIVES.md` first. If its "Read first: this copy's primitives"
   section is missing, copy it from `<repo>/backend/scripts/sidekick-template/agent.md`. Keep every
   `{{PLACEHOLDER}}`; leave no `FILL:`.
8. **Tests (1 min).** One new file `tests/<id>-fill-in.test.ts` (shape:
   `logic-test-template.md`): for each behaviour setting you added, set it through
   `tools.handlers.set_setting({ key, value }, records, NOW)`, apply the ops, and check `view` (or a
   plan) gives the result that setting promises (the order, the default, the unit). Able to fail
   for that reason. Write it once, with Write.
9. **Check until ok.** `node <repo>/backend/scripts/check-sidekick.mjs .` prints
   `{ ok, gate, settings, repairReady, tests, unfilled, ms }`. Fix the cause and run again.
10. **outcome.json.** `{ "status": "filled", "summary": "Primitives: N options. Settings: every part.
    Behaviour: <keys>." }`. If you cannot get ok without breaking the copy, put back what you
    changed in `sidekick/`, write `{ "status": "failed", "summary", "reason" }` and stop.

## Checklist before outcome.json

- [ ] At most 4 searches, none naming the person or their words.
- [ ] `tests/PRIMITIVES.md`: 8-20 options, each with fields, plan or tool, setting; Built marked.
- [ ] Every part the page draws: colour and size; show where it can be hidden.
- [ ] Repair-ready: `repairReady` is `[]` (roles, dark defaults, `on`, show tools, no inline colours).
- [ ] 1-3 behaviour settings, each read by SidekickLogic and changing a result; `SAMPLES` show it.
- [ ] `--sync` run after the last change; the check prints `"ok":true`.
- [ ] `agent.md` reads `tests/PRIMITIVES.md` first; placeholders kept; no `FILL:`.
- [ ] No old test file changed; one new test file for the behaviour settings.
- [ ] Nothing the page did before is gone; records only gained optional fields.
