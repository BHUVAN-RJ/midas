---
name: create-sidekick
description: Build a new Midas Sidekick fast (target 2 minutes) from a person's problem in their own words, by hand or in a Make build job (brief.json). Scaffold the plumbing with new-sidekick.mjs, write only the Sidekick's own logic, run check-sidekick.mjs until ok, write outcome.json. Use for "create a sidekick", "build a sidekick", "make an app for", or a folder with brief.json.
---

# create-sidekick

Founder, 2026-11-30 (`docs/PRODUCT.md`, "Plan additions, 2026-11-30: Make builds the Sidekick
itself"): Make asks 2-3 questions, then builds a working Sidekick and deploys it once its tests and
the deploy gate pass. **Write only the Sidekick's own logic.** No web research, no primitive docs, no
prototype, no design picks, no questions back. Small first; repair grows it later.
Once it ships, Make's fill-in job does the research and the primitives on the same copy in the
background (founder, 2026-12-01): `FILL-IN.md` beside this file.

`<repo>` below is the Midas checkout holding this skill (`.claude/skills/create-sidekick/` is in it).

**Repair-ready** (founder, 2026-12-01; CLAUDE.md "Every Sidekick is repair-ready"): a made Sidekick
is built to `<repo>/docs/SIDEKICK-REPAIR-READY.md` and its done checks, so a person's "bigger",
"red title", "hide that" is a setting, not a code repair. The scaffold meets it as it is; keep it
that way as you add parts (section "Repair-ready" below). `check-sidekick.mjs` fails a copy that
does not (`repairReady`).

## The contract (Make build jobs; do not change it alone)

- The job folder holds `brief.json`: `{ requestId, environment, userId, sidekickId, name, problem,
  answers: [{ question, answer }], createdAt }`. `sidekickId` is the unique slug (e.g.
  `plant-water-3f9a1c`); use it exactly. `problem` is the person's own words.
- The runner starts Claude Code in that folder with: "Build the Sidekick described in brief.json
  using the create-sidekick skill at <repo>/.claude/skills/create-sidekick/SKILL.md."
- You run `node <repo>/backend/scripts/new-sidekick.mjs --id <sidekickId> --name "<name>" --out .
  [--like <closest>]`, write the logic, then `node <repo>/backend/scripts/check-sidekick.mjs .`
  until it prints `"ok":true`.
- Outputs in the job folder: `sidekick/index.html`, `sidekick/manifest.json`, `sidekick/tools.js`,
  `tests/*.test.ts`, `agent.md`, and `outcome.json`:
  `{ "status": "built" | "failed", "name": "<name>", "line": "<one short line, what it does>",
  "reason": "<only when failed>" }`. Nothing else.
- The runner re-runs check-sidekick itself before it deploys. You never deploy.

By hand (no brief.json): pick a slug id (`<words>-<6 hex>`), a name, and `--out` an empty folder.

## The recipe (time each step; total about 2 minutes)

1. **Read the brief (10 s).** `cat brief.json`. Decide in one pass: the records (one prefix per kind
   of thing), the actions (each one a tool), what the main screen lists first, the one question the
   widget answers, an SF Symbol and a colour. Pick the closest pattern from the table below.
2. **Scaffold (1 s).**
   `node <repo>/backend/scripts/new-sidekick.mjs --id <id> --name "<Name>" --out . --like <closest> --icon <symbol> --colour <#RRGGBB>`
   It writes a working list Sidekick (add, remove with Undo, widget, settings, "?" menu) that already
   passes the gate and its core test. Read `--like` pointers only if your logic needs them.
3. **Write SidekickLogic (most of the time).** In `sidekick/index.html`, edit only the block between
   `/* copied from index.html: begin */` and `/* copied from index.html: end */`:
   - prefixes (`ITEM_PREFIX` may be renamed, e.g. `plant:`), `FORM` (the add form: one field per input
     of the add tool), `EMPTY_TEXT`, `HOW` (2-3 short lines);
   - one **plan per action**, a function named by the tool verb, `(records, input, now)` →
     `{ ops, text }` or `{ refused, text }`; `input` is `{ key }` from a tap or `{ name, ... }` from
     voice (`findItem` handles both); keep `remove` as delete-means-hide; add the verb to `PLANS`;
   - `view(records, now)`: rows in the order shown, each `{ key, title, note, late, actions:
     [{ action: '<verb>', label, primary }] }`;
   - `glance` (what the widget lists; usually the first rows of `view`, unchanged) and
     `widgetRecord` (small at least; bump `WIDGET_VERSION` when it changes);
   - `SAMPLES`: records of every type and **one call per tool**; the core test runs them all.
     Give it enough records that each behaviour setting shows a difference (three items in
     different orders, a late one and an on-time one).
   - **1-3 behaviour settings** (founder, 2026-12-01): what the person would want to work another
     way: order, defaults, units, what counts, when it resets, where new items go. Each is a
     `choice` entry in the catalogue, read in SidekickLogic with `setting(records, '<key>')` and
     changing what `view` or a plan returns. The scaffold's `rows.order` is one; keep it while the
     page is a list, replace it when it is not.
   Leave `SidekickApp`, the store helper and the settings engine alone unless the page is not a list.
   Never put `fetch(`, `store.` calls, `import`, `require` or `eval` inside SidekickLogic (tools.js
   gets a copy and the gate refuses them there).
4. **Sync tools.js (1 s).** `node <repo>/backend/scripts/new-sidekick.mjs --sync --out .`
   (tools.js turns every plan into the tool `<id>.<verb>`; never edit it by hand).
5. **Manifest.** In `sidekick/manifest.json`: `types` (one per prefix; `$type` `"<id>.<name>"`,
   `"$type": { "type": "string" }` in properties, `maxLength` on text, only truly needed fields in
   `required`); `agent.description`, `notFor`, `examples` (replace every `FILL:`), and `agent.tools`:
   one per plan, `_meta: { "midas/page-actions": ["<verb>"] }`, strict `inputSchema` (every
   property in `required`, optional ones `["string","null"]` / `["integer","null"]`,
   `"additionalProperties": false`; no min/max/pattern, handlers check those). Keep `set_setting`.
   **`settings`: every part has its settings** (founder, 2026-12-01). A row's parts are
   `row-title` (colour, size), `row-note` (colour, size, show) and one `<verb>-button` per row
   action (colour, size, show; `mark_done` is `mark-done-button`): copy the scaffold's
   `removeButton.*` entries for each new verb (selector `.row .act[data-action="<verb>"]`). Each
   class you style after the `APP STYLE` marker gets a colour and a size entry (`part` the class,
   or a `selector` naming it) and a show entry when it can be hidden; a class that only marks a
   state goes in a `/* not a part: done, late */` comment. The behaviour settings above go here too
   (`"type": "choice"`, `values`, `default`, a label in the person's words). After editing
   `settings`, paste the same catalogue into the page and tools.js: `node <repo>/backend/scripts/new-sidekick.mjs --sync --out .`
   does it.
6. **One test file.** Write `tests/<id>-logic.test.ts` once (template: `logic-test-template.md`
   beside this file): the behaviour the person asked for, through the tools, able to fail for that
   reason. Never edit `tests/<id>-core.test.ts`.
7. **agent.md.** Replace its two `FILL:` lines: what it does (one sentence) and one line per record
   prefix.
8. **Check until ok.** `node <repo>/backend/scripts/check-sidekick.mjs .` prints
   `{ ok, gate, settings, repairReady, tests: { passed, failed, output }, unfilled, ms }`.
   `settings` names a part without its settings, a missing behaviour setting, or one that changes
   nothing. `repairReady` names a rule of the repair-ready guide the copy breaks (each line says
   which and how to fix it). Fix the cause and run again.
9. **outcome.json.** `{ "status": "built", "name": "<Name>", "line": "<what it does>" }`. If you
   cannot get ok (the shell cannot do what is asked, see "Not supported"), write
   `{ "status": "failed", "name", "line", "reason" }` and stop.

## Hard rules (checklist before outcome.json)

- [ ] One page, inline `<script>` and `<style>` only; no script attributes, no `onclick=`, no
      `import`/`require`/`WebSocket`, no URLs to fonts, CSS or images; works offline.
- [ ] No zoom: viewport `maximum-scale=1, user-scalable=no`, `html { touch-action: manipulation; }`
      (scaffold has them; keep them).
- [ ] Light and dark: every colour you add also in the `prefers-color-scheme: dark` block; safe areas
      kept; the page scrolls as one (no boxed scroll area).
- [ ] Records: unified format only, every write typed in `manifest.json` `types`; ISO times; leave a
      field out rather than `null`; delete means hide (`hidden:` record, Undo).
- [ ] Agent-connected: every page action is a plan and a tool, every tool a page action; `agent`
      block filled; `set_setting` kept; `SAMPLES` calls every tool.
- [ ] Widget: small size at least, answers one question, has an empty state (never "Open Midas");
      Add Widget stays in the "?" menu.
- [ ] Icon: `icon.symbol`, `background`, `backgroundDark` (same hue, deeper; scaffold derives it).
- [ ] Settings catalogue kept (`manifest.json` `settings`, the engine in page and tools.js).
- [ ] Every part the page draws has its settings: colour and size, show where it can be hidden
      (row title, note, each action button, each APP STYLE class).
- [ ] 1-3 behaviour settings, each read by SidekickLogic and changing a result (the core test and
      the check prove it).
- [ ] Typed text is never lost (the scaffold's form does it; a new text field goes in `FORM`).
- [ ] Words follow `docs/WRITING.md`: say the action, stop. Buttons a verb ("Water", "Add"),
      Title Case; results past tense ("Watered Fern"); empty state a short headline ("No Plants");
      no "please", "successfully", "your", technical words.
- [ ] Its own repair agent `agent.md`: no `FILL:` left; keep every `{{PLACEHOLDER}}` and the line
      "The page never zooms (founder, 2026-11-08)".
- [ ] Repair-ready (section below): `repairReady` is `[]`.
- [ ] `check-sidekick.mjs` prints `"ok":true`.

## Repair-ready (`<repo>/docs/SIDEKICK-REPAIR-READY.md`; checked by `repairReady`)

What a build or fill-in adds keeps the scaffold's shape:

- **Page.** Every colour a CSS variable on `:root`, set again in the dark `:root`; parts use
  `var(--x)`. Each part a person can name has a stable class. One root for all text (`body`), one
  title (`.title`). Icons `currentColor`. Never: inline `style="color…"`, `element.style.color = …`,
  `!important` on colour, background, font or display, `<canvas>`, SVG `fill="#…"`, `@font-face`,
  `url(`, or a font stack of the page's own (fonts only through `font.family`).
- **Catalogue.** Keep the scaffold's required entries: `page.colour` (role background, first),
  `accent.colour` (the main colour), `page.size`, `allText.colour`, `font.family`, `text.weight`
  (`body, body *`), `title.colour` / `.size` / `.weight` / `.show`. A weight entry goes after
  `text.weight`.
- **Each colour entry:** `role` (`background` or `text`); `default` and `darkDefault` equal to the
  page's light and dark values of the variable it sets (or its selector's rule draws from); a text
  colour that is the all text colour until set has `follows: "allText.colour"`; a text colour on
  something other than the page background says so with `on` (a button's label:
  `"on": ["<button colour key>"]`, like `accentText.colour` on `accent.colour` and
  `undoBar.textColour` on `undoBar.colour`), fixed colours drawn on a part go in `carries`. Every
  such pair must read (4.5:1 text, 3:1 graphic) in light and dark, as the setting lane counts it.
- **Show.** Each removable part has a show entry; one tied to an action names its tool
  (`"tools": ["<id>.<verb>"]`), as `removeButton.show` and `addBox.show` do.
- **Own keys.** A behaviour setting is a plain `choice` entry the engine's `set_setting` writes;
  nothing more is needed. Only a Sidekick with its own `set_setting` handler (its own Make It Yours)
  passes `ownKeys` to `MidasSettings.attachTools` in tools.js, and that handler keeps the engine's
  keys in `settings:self` (a `repair.keep` line).
- **Engine.** Never edit the engine block; `--sync` after every catalogue change (page, tools.js,
  `settings:` type, `set_setting` enum). `MidasSettings.watch` stays wired (`redrawForSettings`).
- **Data.** Delete means hide (`hidden:` record first; Undo deletes it); `repair.keep` lines kept
  and a line added for any fact a repair must not break.
- **Not for made copies:** the guide's done check 11 (`runner/agents/<id>.md` and
  `TEMPLATE_BY_SIDEKICK`) and 12 (a platform test listing the Sidekick) are for built-in Sidekicks.
  A made copy carries its own agent (`agent.md`, stored as `tests/REPAIR_AGENT.md`) and its own
  tests; do not add either to the platform.

## Patterns by kind (read only the part you need, via `--like` pointers)

| Kind | Closest | Look at |
|---|---|---|
| List / to-do / checklist | `todo`, `reminders` | the scaffold itself is a list; done/undone, order |
| Due dates, "every N days", overdue first | `care-reminders`, `reminders` | repeat maths, `late` rows |
| Timer, countdown, sessions | `timer` | running state from `startedAt`, widget `timer` piece |
| Daily tracker, streak, goal | `hydration`, `progress` | day keys `<prefix>YYYY-MM-DD`, widget `fill`/`streak` |
| Money, amounts | `money`, `split-bills` | integer cents, totals worked out, never stored |
| Notes, voice, photos | `voice-notes`, `recipes` | `putFile` refs, long text |
| Sounds / buttons board | `soundboard` | grid of buttons |
| Alarm, notification at a time | `alarm`, `reminders` | `reminder:` records the shell notifies (`docs/NOTIFICATIONS.md` §4) |

## Not supported (status "failed", reason in the person's terms)

Sharing with other people, another app's data, location, the Apple Watch, network calls or anything
from the web, background work while the page is closed other than notifications and widgets.

## Speed notes (from the 7 classic Sidekicks, `docs/process-notes/`)

- Do not read PRODUCT.md, primitives or whole pattern Sidekicks: this file, the brief and the
  scaffold are enough. The gate and core test catch the plumbing.
- Write each file once with Write (tests in a guarded folder cannot be edited after creation).
- Widget `if` and `unless` on one piece: the shell reads only `if`; wrap for the second condition.
- Run the check, read only `gate`, `unfilled` and the failing test names, fix, run again.
