# Recipe: building a recipe-book Sidekick

How an agent, or later the generator, puts a recipe book together from the blocks here. Written
2026-11-28. Clickable reference: `docs/mockups/recipes-2026-11-28.html`. When a block doc and
the prototype disagree, the founder decides which wins.

## 1. What it is made of

| Part | Where it is specified |
|---|---|
| One HTML page, inline script and style, `midas-store.js` pasted in | `docs/PRODUCT.md` section 5 |
| Records `recipe:`, `grocery-add:`, `reminder:timer-`, `settings:self`, `request:`, `widget:` | `records.md` |
| Agent block in `manifest.json` and `tools.js` (section 4) | `CLAUDE.md` "Every Sidekick is agent-connected" |
| `reads` for nothing; Grocery declares `reads: ["grocery-add"]` | README "Links" |
| Patterns on screen | `blocks/*.md` |
| What it must handle | `checklist.md` |
| Words | `docs/WRITING.md` |
| Tile | `fork.knife` on Tomato light `#FF6347` (proposal) |

## 2. Basic preset (the default)

`settings:self` basic values (`records.md` 4): clean look, auto light/dark, text M; home as a
list with photo thumbnails, ordered by cooked lately; tags on; Cook Soon on; recipe page as one
scroll (ingredients then steps); servings stepper; units as written; cross off both; cook view
one step at a time; screen stays on; timers as alarms; amounts shown inside steps; Add to
Groceries with everything ticked except staples (salt, pepper, olive oil, oil, water).

Presets set only look fields: **Basic** (clean, white, SF Pro), **Cookbook** (warm paper, serif
titles, cards home), **Kitchen** (dark, large text, high contrast; for a phone propped by the
stove). Behaviour fields change only when the person changes them (to-do L3 rule).

Not in the first version (on request, each in its block): photo import, share sheet, social video,
Paprika/Mela file import, favourites, meal plan, household sharing, hands-free, scale by one
ingredient, nutrition, pantry list beyond staples.

## 3. Make it yours

Every variation is one field of `settings:self`, changed in Make It Yours (RC-LOOK-04), saved at
once. jess maps "make it dark", "metric please", "no alarms" to the same fields through
`recipes.set_setting`. Anything beyond the fields goes through repair.

## 4. Agent tools (one per page action)

| Tool | Does | Page action |
|---|---|---|
| `recipes.add` | Save a recipe from a link or from text the person said or pasted | RC-ADD-01..03 |
| `recipes.find` | Find recipes by name, ingredient or tag; returns titles and ids | RC-LIB-03 |
| `recipes.show` | Read one recipe (ingredients, steps, notes) at a servings count | RC-REC-01, 02 |
| `recipes.edit` | Change title, an ingredient line, a step, notes, tags, servings | RC-REC-05 |
| `recipes.delete` / `recipes.restore` | To the Trash and back | RC-REC-07 |
| `recipes.cook_soon` | Put on or take off Cook Soon | RC-LIB-05 |
| `recipes.mark_cooked` | Mark cooked today (count, last cooked) | RC-REC-06 |
| `recipes.add_to_groceries` | Send ingredients, with `servings` and `skip` (names not to send) | RC-GROC-01..03 |
| `recipes.start_timer` / `recipes.stop_timer` | A step timer by minutes, for a recipe | RC-COOK-03 |
| `recipes.set_setting` | Change a Make It Yours field | RC-LOOK-04 |

Rules for the agent block: one recipe per request; a recipe is named by its title, copied from
`find`; two that fit: do not act. `notFor`: the grocery list itself (Grocery Sidekick), meal
times as reminders (Reminders / To-Do). Examples: "Save this recipe <link>", "What can I make
with chicken?", "Add the lasagna ingredients to groceries, I have salt and eggs", "Double the
pancakes", "Start a 25 minute timer for the bread", "Put tacos on cook soon", "We made the curry
tonight", "Show the lasagna recipe", "Switch to metric".

## 5. Widget blueprint

> Superseded for the built Sidekick (founder, 2026-11-28: no Cook Soon). The built widget shows a
> running step timer, else the 3 recipes cooked most lately (`repair.md`, "The base as built").
> The Cook Soon widget below comes back with Cook Soon on request.

One glance answers: **"what am I cooking next?"**

| Size | Shows | Taps |
|---|---|---|
| small (required) | "Cook Soon" caption, first recipe title (2 lines), "+N more" | opens that recipe |
| medium | Cook Soon list, up to 3 titles with total time | a row opens its recipe |
| large | Cook Soon up to 6, and a running timer's countdown on top when one is running | row opens recipe; timer row opens cook view |

| State | Shows |
|---|---|
| Empty (no recipes) | fork.knife symbol, "No Recipes" |
| Cook Soon empty | "Cook Soon" caption, the 3 recipes cooked most lately, grey |
| Midnight | nothing changes (no day keys) |

Records read: `recipe:` with `where: { cookSoon: true }`, `limit: 6`; `reminder:` `when: 'today'`
`where: { $type: 'recipes.timer' }` for the running timer. Colours: tint `#FF6347`; background
`{ light: '#FFFFFF', dark: '#1C1C1E' }`. Gap: a plain `records:` source without `when`/`sum`
(list any prefix with `where`) is not in the WIDGETS.md source table; check the builder, else a
shell gap for `docs/CONCERNS.md`. One widget.

## 6. Build order

Each step ends with its tests passing and the whole suite re-run (`scripts/test-all.sh`).

1. **Records:** manifest `types` for every prefix; read, write, delete; Trash after 30 days.
2. **Ingredient parser** (page, no network): qty, ranges, unicode fractions, units, name, note,
   `scale:false` lines; tests from TECH.md 4 hard cases.
3. **Library:** RC-LIB-01..05, 07.
4. **Recipe page:** RC-REC-01..07; scaling and units with tests (eggs round, pinch never scales).
5. **Add:** RC-ADD-02 (page parser) and 03 first; RC-ADD-01 after the backend brief lands.
6. **Cook view:** RC-COOK-01, 03 (engine), 04; RC-COOK-02 after `shell/keep-awake.md`.
7. **Add to Groceries:** RC-GROC-01..04; `grocery-add:` written as agreed; tested against the
   grocery schema.
8. **Make It Yours:** RC-LOOK.
9. **Widget** (section 5), renders light and dark.
10. **Agent tools** with tests.
11. **Completeness pass** against `checklist.md`.
