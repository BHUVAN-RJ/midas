# Sidekick repair-ready: how to build a Sidekick so looks are a quick change

Founder, 2026-12-01: "notes about this new repair and how the apps or Sidekicks should be structured
to enable this new repair to be done easily — the fonts, the style, and everything being a quick
change action."

Read this before you make or change a Sidekick: Make's builder, a create-sidekick skill, a repair
agent, an upgrade agent. Every rule below matches the code on `agent/rollout-classic`; the file:line
next to it is where the code does it. Read with `docs/WIDGETS.md` ("Every Sidekick ships a widget")
and `CLAUDE.md` ("Every Sidekick is agent-connected").

## 1. Two repair paths

```
 person says / draws ──► sort (Jev 1.14, Haiku 5.5 when unsure)
                           │
      ┌────────────────────┼──────────────────────────────┬─────────────┐
      ▼                    ▼                              ▼             ▼
  setting lane         code lane (and look, until W6)  ask_back      jess / not a request
  Worker, no job       runner agent on the Mac mini    question card / shell_cant / undo
  writes settings:self edits index.html, tools.js,
  page redraws itself  manifest, tests; check; publish
  seconds, "Changed"   minutes, "Reading… Editing…
  + Undo               Checking… Finishing…"
      │  cannot map ──► code (up a lane, never down)
```

| | Quick change (setting lane) | Code repair (runner agent) |
|---|---|---|
| Where | `backend/src/repair-setting.ts:292` `runSettingLane` | `runner/agents/<id>.md` via `runner/lib/prompt.mjs:556` |
| What it writes | one op on `settings:self`, compare-and-set (`repair-setting.ts:126-171`) | a new version of the person's copy |
| Time | under 5 s target (PRODUCT.md:1051-1054) | minutes; tag follows the real stage (`backend/src/repair-stage.ts:4-17`) |
| Undo | yes, only values nothing changed since (`repair-setting.ts:451`) | no ("Can't undo that edit.", `repair-sort.ts:252`) |
| Risk | none to code or data | can break the page; the shield is the backstop |

**What lands on the quick path.** The sort's `setting` lane is "a look or visibility change of
something already on the page: colour, size, font, show or hide, a date format, on or off. Never the
widget." (`backend/src/repair-sort-model.ts:48`). Vague kind words ("bigger", "make it pop", "bolder")
are `setting` when the app has a setting of that kind (`repair-sort-model.ts:271-275`,
`laneAfterModels` :575-582). Then Haiku maps the words to `{ key, value }` from the catalogue
(`repair-setting-model.ts:172`), reading the nearest setting for what no setting does exactly
(`NEAREST_RULE` :125-132, `repair-setting-nearest.ts`).

**What sends it to code instead** (`placementAfterSetting`, `repair-sort.ts:302-315`, falls to
`FALLBACK_LANE = "code"`, `repair-sort-model.ts:21`):

| Cause | Code |
|---|---|
| The copy has no catalogue, or `catalogueProblems` is not empty | `repair-setting.ts:298-301` |
| An asked part no setting comes near ("missing"), or fewer changes than asked | `repair-setting-model.ts:249-258` |
| A key not in the catalogue, a value not allowed, a key twice | `repair-setting-model.ts:337-352` |
| More than 3 counted changes (text colours with a background are free), or more than 12 | `repair-setting-model.ts:23-24`, `:292-302` |
| The `settings:` record type refuses the record (a key missing from its schema) | `repair-setting.ts:140-144` |
| The record kept changing (3 tries) | `repair-setting.ts:205`, `:333` |

Not code: already that value → "Already like that." (`repair-sort.ts:311-313`); at the end of the
sizes → "Already the biggest size." (`:305-309`).

**Why structure decides.** The lane can only change what the catalogue names, and the catalogue can
only reach a part the engine's CSS can reach. A part drawn with a CSS variable or a class is a
setting; a colour baked into JS, a canvas or an SVG attribute is a code repair, every time. Build
every visible part so a catalogue entry can reach it.

## 2. Structure rules (so looks are settings)

| Rule | Why (code) |
|---|---|
| Every colour is a CSS custom property on `:root` (`--bg`, `--label`, `--blue`), set again in `@media (prefers-color-scheme: dark) { :root { … } }`; parts use `var(--x)` | one `:root` entry with `css: "--x"` recolours every part using it (`midas-settings.js:396-404`); Reminders `sidekicks/reminders/index.html:12-72` |
| Every part a person can name has a stable class (`.large-title`, `.row-title`, `.circle`, `.new-btn`) | the phone sends the catalogue keys whose selector matches the circled element or an ancestor (`shell/Midas/RepairPageContext.swift:246-264`); a copy keeps an entry only while every class in its selector is on the page (`bring-settings-engine.mjs:84-96`) |
| One root container for all text (`.screen` or `body`) | `allText.colour`, `font.family` and `text.weight` hang on it (`sidekicks/reminders/manifest.json:963-964`) |
| One title element (`.large-title`, `h1`, `.big-title`) | gets `title.colour`, `title.size`, `title.weight`, `title.show` |
| Icons and SVG use `currentColor` or a variable | the engine sets CSS properties only; an SVG `fill="#…"` or a canvas never changes |
| Sizes in a part's own CSS; the engine scales with `zoom` s 0.85, m 1, l 1.2, xl 1.4 | `midas-settings.js:62-64`, `:405-410`; zooms of nested parts multiply |
| Viewport `maximum-scale=1, user-scalable=no` and `html { touch-action: manipulation; }` | PRODUCT.md:1654-1656; `sidekicks/reminders/index.html:5,10`; agent hard rule `runner/agents/reminders.md:219-221` |

**Colours that stay readable.** Each colour entry says what it paints and sits on; the setting lane
keeps every text and icon readable in both modes (`backend/src/repair-setting-contrast.ts:7-39`):

- `role: "background"` on the page background, listed first among backgrounds (the first one is
  "the main background", `repair-setting-contrast.ts:74-81`), with `darkDefault`.
- `role: "text"` on text colours; `follows: "allText.colour"` on each text colour that is the all
  text colour until set (`repair-setting-look.ts:187-215`).
- `darkDefault` = the exact value in the page's dark `:root` (the lane shows it as the current
  colour on a dark phone, `repair-setting-look.ts:205`).
- `on` (keys or `#RRGGBB` it sits on; `[]` = not checked, e.g. glass), `carries` (fixed colours on
  it, e.g. a white label), `contrast: "text" | "graphic"` (4.5:1 or 3:1). Without `on`, a text colour
  sits on the main background (`repair-setting-contrast.ts:114-147`).
- A stored colour applies to both modes (rule 1, `repair-setting-contrast.ts:24-26`).

**Fonts.** Only through the engine: `font` type, values from `FONT_NAMES`, stacks from
`FONT_STACKS` (`midas-settings.js:70-80`). "handwriting" is the Midas hand, served by the shell at
`MIDAS_HAND_URL = '/_midas/fonts/midas-hand.ttf'` (`:83-84`); the engine adds its `@font-face`
itself (`:426-438`). The rule covers `R, R *` so form fields follow (`:430-436`).

**Weight.** `text.weight` with selector `R, R *` for every root R (`".screen, .screen *"`,
`"body, body *"`), so bold reaches every text, the title included (PRODUCT.md:1111, (f)). Any
`title.weight` comes after `text.weight` in the catalogue: both rules have equal specificity, the
later one wins. Checked by `backend/test/settings-engine-every-sidekick.test.ts:75-87,155-163`.

**Show and hide.** Every part a person might want gone gets a `show` entry with its selector, so
"remove X" is a setting, not code (D1, PRODUCT.md:1194-1197). A part tied to an action names its
tools: `"tools": ["reminders.create_list"]`; while hidden, that tool answers "… is turned off"
(`midas-settings.js:598-609`, `:635-644`).

**Never:**

| Don't | Because |
|---|---|
| Inline `style="color:#…"` or `element.style.x = '#…'` from JS for a part's look | no variable to change; a JS `setProperty(…, 'important')` beats the engine |
| `!important` in the page's own rules on a property the catalogue sets | the engine's rule is `!important` and last in `<head>` (`midas-settings.js:510-519`); a more specific `!important` wins over it |
| Text drawn on `<canvas>`, colours in SVG attributes | CSS cannot reach them |
| A font loaded by URL or a page's own font stacks | hard rule, no external fonts (`runner/agents/reminders.md:216-217`); use `FONT_STACKS` and `MIDAS_HAND_URL` |
| A second control for the same look (an own Font choice and `font.family`; an own text size and `page.size`) | they fight. To-Do keeps one Font option with every engine font and no `font.family` (afe8470 PRODUCT.md:1092-1093; commit 5cd0745); To-Do, Split and Groceries' own `textSize` is the page size, no `page.size` (`settings-engine-every-sidekick.test.ts:32`, `settings-engine-classic-four-2026-11-30.test.ts:17`) |
| Two colour entries on the same custom property at different selectors, unless one `follows` the other | the lane redirects a change to the one that wins (`shadowingKey`, `repair-setting-look.ts:251-273`) |

## 3. The catalogue (`manifest.json` `"settings"`)

**Required entries** (platform checks, `settings-engine-every-sidekick.test.ts:136-163`):

| Key | Type | Notes |
|---|---|---|
| `page.colour` (or the app's background key) | colour | `role: "background"`, `darkDefault` |
| main colour (`accent.colour`; per app, test :20-31) | colour | "a colour" with no part named (`VAGUE_WORDS_RULE`, `repair-setting-model.ts:88-93`) |
| `page.size` | size | or the app's own `textSize` choice, never both |
| `allText.colour` | colour | `role: "text"`, `css` lists every text variable, on the root container |
| `font.family` | font | or one own font choice holding every `FONT_NAMES` value (To-Do) |
| `text.weight` | weight | selector `R, R *` |
| `title.*` (expected, not tested) | colour, size, weight, show | `title.weight` after `text.weight` (tested when present) |
| `<part>.show` (expected, not tested) | show | each removable part |

**Fields** (`shell/sdk/midas-settings.js:9-39`, checked by `catalogueProblems` :257-276):

| Field | Rule |
|---|---|
| `key` | `name` or `part.name`, letters and digits (`:90`); unique |
| `label` | 1-80 characters; what the person sees in "Changed: List title colour" |
| `type` | `colour`, `size`, `show`, `dateFormat`, `choice`, `font`, `weight` (`:61`) |
| `part` | `a-z0-9-`, up to 41 characters (`:91`) |
| `selector` | plain CSS, up to 300 characters, no `{ } ; @ \ < >` or `url(` (`:95`); none on `dateFormat` and `choice` |
| `css` | colour with a selector: a property or `--custom`, or a list of up to 6 (`:280-291`) |
| `values` | size, dateFormat, choice, font, weight only; must be known values of the type (`:208-224`); `choice` needs it |
| `default` | one of its values; a colour `#RRGGBB` (`:225-228`). A setting at default draws nothing (`:440-461`) |
| `tools` | show only: tool names that answer "turned off" while hidden |
| `role`, `darkDefault`, `follows` | colour only (`:240-254`) |
| `on`, `carries`, `contrast` | colour only; read by the setting lane (`repair-setting-contrast.ts:12-17`), not by `catalogueProblems` |
| `alsoSet` (catalogue level) | object written with every change, e.g. To-Do `{ "preset": "custom" }` (`midas-settings.js:367-371`) |

Limits: at most 120 entries (`midas-settings.js:96`); at most 120 colours sent by the phone
(`repair-setting-look.ts:36`). An entry with a selector is drawn by the engine; one without is read
by the page (`midas-settings.js:32`).

**Own keys** (Sidekicks with their own Make It Yours: To-Do, Split, Groceries, Timer, Voice Notes,
Daily Progress). Their own settings stay as `choice`/`colour` entries without a selector and keep
their own names (founder, 2026-11-30 pick 3, PRODUCT.md:1701-1702). In `tools.js`:

```js
MidasSidekickTools = MidasSettings.attachTools(MidasSidekickTools, { sidekickId: "split-bills",
  catalogue: SETTINGS_CATALOGUE, ownKeys: ["theme","textSize","payApp","cents","name"] });
```

A key in `ownKeys` (or any `preset`) goes to the Sidekick's own `set_setting`; every other key goes
through the engine (`midas-settings.js:650-680`). The own handler must keep the engine's look keys
in `settings:self` when it writes (Split's `repair.keep`, `sidekicks/split-bills/manifest.json`).
The `set_setting` tool's `key` (or `field`) enum lists every catalogue key, own and engine.

## 4. The engine block

One block of text, identical in `index.html` (after the store helper) and in `tools.js` (between
`/* copied from index.html: begin */` and `end */`, before `var MidasSidekickTools`):

```
<shell/sdk/midas-settings.js, unchanged>
var SETTINGS_CATALOGUE = <manifest.json "settings" as one line of JSON>;
```

- Shape: `backend/scripts/settings-engine-tools.mjs:7-15`, `engineBlock` :46, `catalogueLine` :41.
  Put it in place with `pageWithEngine` (:157) and `toolsWithEngine` (:198); they also add the watch
  wiring and the `attachTools` call when missing.
- The deploy gate refuses a `tools.js` whose copied block no longer matches the page
  (`backend/scripts/bundle-tools.mjs:764-775`).
- `settings:self` is the one record (`midas-settings.js:60`). The manifest's `"settings:"` type holds
  every key with `propertySchemaFor` (`:376-392`; `manifestWithSettings`, `settings-engine-tools.mjs:100-116`).
- `<id>.set_setting` in the agent block (`setSettingTool`, `settings-engine-tools.mjs:119-140`).
- The page calls `MidasSettings.watch({ catalogue, read, onChange })` (`midas-settings.js:524-583`).
  It reads every second and on show, redraws the `<style id="midas-settings">`, and calls `onChange`
  only on later changes, not the first read (`:548`). A page with its own settings re-reads them in
  `onChange` and redraws: To-Do `sidekicks/todo/index.html:5864-5872`, Split
  `sidekicks/split-bills/index.html:3720-3730`. A page that formats dates also runs its handler once
  on `settingsWatch.ready` (Reminders `index.html:7305-7307`).
- Core: repairs never edit or remove it (D1, PRODUCT.md:1194-1197); the shield checks tool,
  handler, type and page (`runner/core-checks/settings-engine.mjs:1-13`,
  `shield.mjs:29`). A part a person wants gone is hidden through its show setting.

## 5. Data rules that make repairs safe

- **Unified records only:** JSON with `$type`, schemas in the manifest's `types` (CLAUDE.md, "Old
  record formats are quarantined").
- **Delete means hide** (PRODUCT.md:1109-1111 (e); afe8470 PRODUCT.md:1089-1092 answer 2). Before a
  record leaves, write `hidden:<kind>-<id>` with type `<ns>.hidden`:

  ```js
  { $type: 'reminders.hidden', hiddenAt: nowIso, key: fromKey, value: copyJson(value) }
  ```

  Reminders `index.html:1880-1891`, written first at `:3514-3535`; type with `required: ["hiddenAt",
  "key", "value"]` at `manifest.json:86-98`. Undo puts the record back and deletes the hidden one
  (Money `index.html:2074-2080`; Groceries `index.html:1244-1258`, `:2786`). No restore UI
  (PRODUCT.md:1101-1102). Apps that already have a bin keep it: To-Do Trash, Voice Notes Recently
  Deleted, Split `deletedAt`, Recipes Trash, Timer Deleted Sessions, Daily Progress `deletedAt`;
  Groceries' Clear Cart stays a real delete (`runner-agents-every-sidekick-2026-11-30.test.ts:17-22`,
  PRODUCT.md:1695-1697). The jess delete tool reuses the same page code, so it hides too.
- **`repair.keep`** in the base `manifest.json`: one line per fact a repair must not break (record
  shapes, packed history, widget writer, delete-hides). The agent reads it from the platform
  checkout as "What this Sidekick must keep" (`runner/lib/prompt.mjs:455-461`; PRODUCT.md:1211-1218).
  Model: `sidekicks/reminders/manifest.json:915-924`. Today Groceries and Recipes have none.
- **Agent block and `tools.js` agree:** every page action is a tool reusing the page's own code
  between copied markers; removing a feature removes its tool (CLAUDE.md).

## 6. The runner agent file (`runner/agents/<id>.md`)

Every Sidekick folder maps to its own file in `TEMPLATE_BY_SIDEKICK` (`runner/lib/prompt.mjs:24-51`;
pick 7, PRODUCT.md:1706-1707). The shared `runner/agents/repair.md` is used when
`MIDAS_REPAIR_AGENT=shared` or a Sidekick has no file (`prompt.mjs:12-20`, `:259-264`); with
`repair.md` the manifest's settings, `repair.keep` and primitive are filled in. Copy
`runner/agents/reminders.md` and keep these, word for word where tests read them:

| Must contain | Where in reminders.md | Checked by |
|---|---|---|
| `{{UNCLEAR_RULE}}` (unclear → question card, never a refusal) | :61 | `runner-agents-rollout-2026-11-29.test.ts:40-49` |
| `**A preference repair adds no test**` | :239-242 | same |
| `## Every asked change (founder, 2026-11-28)` and "check every line of your checklist is done" | :284-293, :297 | same |
| Hard rules: `Delete means hide (founder, 2026-11-28 (e); 2026-11-29)` … `` `hidden:` record; never remove a person's data outright``, naming the app's bin | :227-229 | test :51-61; classic four `runner-agents-every-sidekick-2026-11-30.test.ts:110-117` |
| Hard rules: "When this copy has the settings engine" … `` `<id>.set_setting`), it is core: never remove or edit it`` … "hidden through its show setting (D1)" | :230-232 | test :63-70 |
| Hard rules: "The page never zooms" | :219-221 | classic four test :119-126 |
| Icon rule: change `icon.background` and `icon.backgroundDark` together | :340-343 | — |
| No `{{…}}` left after filling | — | test :72-79 |

`runner/agents/repair.md:366-377` also asks a code repair that adds a colour setting to give it
`on`, `carries` and `contrast`.

## 7. Tests

**A Sidekick's own tests** (`backend/test/<id>-*.test.ts`) travel into every person's copy and run
on every repair of it. They check behaviour only: a tool adds, a delete hides, Undo restores, the
widget record fits. Never counts, lists, colours, wording, positions a person can change
(PRODUCT.md:1118-1121), and never the engine copy (a copy's broken tests must not block a repair,
PRODUCT.md:1166-1170; afe8470 PRODUCT.md:1094-1096). A preference repair adds no test.

**Platform tests** (names not `<id>-…`, so they never travel) hold the done checks:

| Test | Checks |
|---|---|
| `settings-engine-every-sidekick.test.ts` (ten, :17) / `settings-engine-classic-four-2026-11-30.test.ts` (four, :14) | engine text = sdk, catalogue = manifest, set_setting enum, `settings:` schema, required entries, `R, R *`, title after text weight, dark background keeps text readable |
| `runner-agents-rollout-2026-11-29.test.ts` (:12) / `runner-agents-every-sidekick-2026-11-30.test.ts` | agent file rules above; every folder has its own agent (:72-78) |
| `bring-settings-engine*.test.ts`, `settings-engine-sdk.test.ts` | the copy upgrade and the engine itself |

Those lists are existing tests: only `test-guardian` may change them. A new Sidekick gets a new
dated platform test listing it (the classic four did, commit 566f7ca). Run `scripts/test-all.sh`.

## 8. Done checks

1. `MidasSettings.catalogueProblems(manifest.settings)` is `[]`; at most 120 entries.
2. Required entries of section 3; every removable part has a `show`; actions on a part are in its `tools`.
3. Every colour entry: `role`, `darkDefault` equal to the page's dark CSS, `follows` for text under
   all text, `on` / `carries` / `contrast` where it sits on something other than the main background.
4. Every visible colour comes from a variable or a catalogue selector; no inline colours, canvas
   text, SVG colour attributes, page `!important` on catalogued properties, or own font stacks.
5. Engine block identical in `index.html` and `tools.js`; `attachTools` before the export, with
   `ownKeys` when the app has its own `set_setting`.
6. `"settings:"` type holds every key; `<id>.set_setting` enum lists every key.
7. `MidasSettings.watch` wired; `onChange` re-applies own settings.
8. Viewport never zooms.
9. Delete writes `hidden:` first (or keeps the app's bin); Undo removes the hidden record; jess's
   delete tool does the same.
10. `repair.keep` lines in the base manifest.
11. `runner/agents/<id>.md` with section 6 rows; `<id>` in `TEMPLATE_BY_SIDEKICK`.
12. Own tests check behaviour only; a new platform test lists the Sidekick.
13. Widget done checks (`docs/WIDGETS.md` "Every Sidekick ships a widget").
14. `scripts/test-all.sh` green; result reported as it is.

**Deploy and refresh** (`docs/DEPLOY.md`; staging first, live only after the founder says):

```
cd ~/Desktop/Midas/midas/backend && node scripts/deploy-sidekick.mjs <id> --env staging
cd ~/Desktop/Midas/midas/backend && node scripts/assign-sidekicks-to-everyone.mjs --env staging <id>
cd ~/Desktop/Midas/midas/backend && node scripts/bring-settings-engine.mjs --env staging --out /tmp/engine-<id> --sidekick <id>
cd ~/Desktop/Midas/midas/backend && node scripts/bring-settings-engine.mjs --env staging --out /tmp/engine-<id>-2 --sidekick <id> --refresh --publish
cd ~/Library/Application\ Support/midas-runner/midas && git pull --ff-only origin main && git log --oneline -1
```

- `assign-sidekicks-to-everyone.mjs` is staging only, skips guests (its header :1-6). New staging
  sign-ups get `STAGING_EXTRA_SIDEKICK_IDS` (`backend/src/starter-sidekicks.ts:27`; the classic four
  are not in it yet).
- `bring-settings-engine.mjs` only touches people whose copy has its own pointer (a copy on the base
  follows the base, :407). It refuses live (:53-62). A copy is upgraded only after the deploy gate
  and the shield pass on it with the person's records (:311-327); a failed one is left untouched.
- Without the engine: it adds the block, the base catalogue entries the copy's page can still
  honour, the `settings:` keys and `set_setting` (:122-173).
- `--refresh` on a copy that has the engine: new engine text; new base entries whose selector names
  are still on the page; on existing entries it adds only `role`, `darkDefault`, `follows` (:177-184).
  It never changes an existing entry's `selector`, `css`, `values`, `on`, `carries` or `contrast`,
  and never removes anything. A changed selector, or `on` for an old entry, needs a code repair or a
  hand-made copy.
- Runner clone: DEPLOY.md 3.4 (`docs/DEPLOY.md:125-135`) after any `runner/` change or new Sidekick.

## 9. Adding a look setting later

1. Page: give the part a class (or use an existing one) and draw its colour from a `:root` variable
   set in light and dark.
2. `manifest.json` `"settings".entries`: add the entry (section 3 fields); a weight entry goes after
   `text.weight`; a colour gets `role` / `darkDefault` / `follows` / `on` / `carries` / `contrast`.
3. Same change: the `var SETTINGS_CATALOGUE = …` line in `index.html` and `tools.js` (identical,
   `catalogueLine()`), the `"settings:"` property (`propertySchemaFor`), the `set_setting` key enum.
4. If no existing type can do it (a new kind of look): change `shell/sdk/midas-settings.js` (`TYPES`,
   `allowedValues`, `cssRuleFor`, `propertySchemaFor`), teach the lane (`repair-setting-model.ts`
   rules, `repair-setting-nearest.ts`), re-paste the engine in every Sidekick (the platform tests
   compare each copy with the sdk), and `--refresh` copies.
5. `scripts/test-all.sh`; deploy the base; `bring-settings-engine.mjs --refresh` to bring the entry to
   repaired copies whose page still has the part.
