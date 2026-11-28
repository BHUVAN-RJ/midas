# Recipes: what is built, and how repair adds the rest

Written 2026-11-28, when the basic Recipes Sidekick was built (`sidekicks/recipes/`). The repair
agent (`runner/agents/recipes.md`) reads this file to add an option a user asks for. Every
option below is **off** in the base and comes **on request**. For each one: what to change in the
records, in the page and in the tools. The design behind each option is in the block file named
in the title.

## Founder decisions, 2026-11-28 (the basic build)

Said by the founder in a voice note after seeing the prototype (`docs/mockups/recipes-2026-11-28.html`):

- Steps go on cards, one card after another, and each card has its own timer button. The founder
  pointed at how Claude shows recipes.
- "We'll keep the tags off": no tags anywhere.
- "I also hate these images": no recipe photos, no thumbnails, no art.
- "Let's not do the cook soon and the design and all that. Let's keep it basic": no Cook Soon
  shelf or flag, no Make It Yours panel, no design presets. One plain look.
- "We will give options like the metrics and all can be repaired": unit conversion and the other
  options come later, through repair.
- "You can start building it, and we can repair and finalize it later, but give all the
  primitives as needed for repair to be executed properly."

## The base as built

| Part | Where in `index.html` | Records | Tool |
|---|---|---|---|
| Home list: plain rows (title, then site · time · times cooked), cooked lately first; search | `homeHtml`, `liveRecipes`, `searchRecipes`, `metaText` | `recipe:` | `recipes.find` |
| Add: Paste Text, Type It | `addSheetHtml`, `pasteSheetHtml`, `splitPastedText`, `newRecipe`, `editHtml` / `readEditFields` | `recipe:` | `recipes.add` |
| Duplicate check ("Already Saved": Open It / Save Copy) | `saveDraft`, `duplicateOf` | | |
| Recipe page: title, meta, servings stepper, ingredients, step cards, notes, Cooked, Add to Groceries | `recipeHtml`, `ingredientsHtml`, `stepCardsHtml` | | `recipes.show` |
| Scale by servings (counted items rounded to ½; pinch and "to taste" lines stay as written) | `shownIngredient`, `scaleFactor`, `COUNT_UNITS`, `NEVER_SCALE_PATTERN` | | `recipes.show` (servings) |
| Cross off an ingredient or a step (only while the page is open, never saved) | `state.crossed`, action `cross` | | |
| Step timer on the card (the first time the step mentions) | `timerButtonHtml`, `stepTimes`, `timerRecord`, `startTimer` / `stopTimer` | `reminder:timer-<recipeId>-<stepId>` | `recipes.start_timer`, `recipes.stop_timer` |
| Edit (title, servings, each ingredient line, each step, notes) | `editHtml`, `readEditFields`, `saveEdit` | | `recipes.edit` |
| Cooked (count + last date) | `markCooked`, `afterCooked` | | `recipes.mark_cooked` |
| Delete with Undo; Trash for 30 days; Restore | `deleteRecipe`, `trashHtml`, `restoreRecipe`, `expiredTrashKeys` | `deletedAt` | `recipes.delete`, `recipes.restore` |
| Add to Groceries sheet (staples unticked, scaled, Undo) | `groceriesSheetHtml`, `startingTicks`, `groceryAddRecord`, `sendGroceries` | `grocery-add:` | `recipes.add_to_groceries` |
| Widget "Recipes": a running timer, otherwise the 3 recipes cooked most recently | `widgetRecord`, `publishWidget`, `recentRecord`, `publishRecent` | `widget:main`, `recent:main` | |
| "?" menu: Add Widget (only on a shell that has the sheet), Trash, How Recipes Works | `helpMenuHtml`, `requestHomeScreen`, `howHtml` | `request:` | |

The pure code (parsing, scaling, records, widget) sits in `RecipesLogic` between the
`copied from index.html` markers. `tools.js` carries the same block. Any edit to that block must
be copied into `tools.js` exactly as written.

Two state fields hold values only while the page is open (`state` in `runRecipesPage`):
`state.servings` (the servings shown) and `state.crossed`. Neither is saved.

## Options repair can add (all are off; a user asks for one)

Rules that apply to every option:

- A new field is optional, and it goes into `manifest.json` `types` in the same change. Do not
  rename or remove a field.
- Any option a person can act on also becomes a tool: add it to `agent.tools` and add a handler
  to `tools.js` (CLAUDE.md, "Every Sidekick is agent-connected").
- If the option touches `RecipesLogic`, copy the block into `tools.js` again.
- New words on screen follow `docs/WRITING.md`.

### Photos (RC-LIB-01, RC-REC-01) — founder off 2026-11-28

- Record: `recipe.photo` holds a `"file:<id>"` string. Schema:
  `{ "type": "string", "pattern": "^file:[A-Za-z0-9_-]{1,64}$" }`.
- Page:
  - Add an `<input type="file" accept="image/*">` in `editHtml`.
  - On save, run `store.putFile(file)` and keep the ref it returns.
  - Show the photo with `img.src = await store.fileUrl(ref)` at the top of `recipeHtml`, and as a
    48 px thumbnail in the `homeHtml` rows if the user asks for that.
  - Never store a `data:` URL.

### Tags (RC-LIB-03, RC-LIB-04) — founder off 2026-11-28

- Record: `recipe.tags`, an array of up to 20 strings of up to 40 characters each.
- Page:
  - A tags field in `editHtml`.
  - Chips under the search box in `homeHtml` that filter `liveRecipes`.
  - In `matchesSearch`, add each tag to `haystack` (inside `RecipesLogic`: copy the block).
- Tools:
  - `recipes.find` gains `tag: string|null`.
  - `recipes.edit` gains `tags: array|null`.

### Cook Soon (RC-LIB-05, RC-GROC-05, RC-OUT-01) — founder off 2026-11-28

- Record: `recipe.cookSoon` (boolean).
- Page:
  - A toggle in the recipe "…" menu (`recipeMenuHtml`).
  - A shelf at the top of `homeHtml`.
  - "Add All to Groceries" writes one `grocery-add:` record for each recipe.
- Widget: a new list source `{ records: 'recipe:', where: { cookSoon: true }, limit: 3 }`. Bump
  `WIDGET_VERSION`.
- Tool: `recipes.cook_soon` `{ title, on: boolean }`.

### Favourites (RC-LIB-06)

`recipe.favorite` (boolean). A star in `recipeMenuHtml` and a "Favourites" filter on Home. Tool:
`recipes.favorite`.

### Units: metric or US (RC-REC-03) — founder: "can be repaired"

- Record: a new type `settings:` (`recipes.settings`) with `{ units: "as-written"|"metric"|"us" }`.
  Declare it under the new prefix `settings:`.
- Page:
  - Read the setting on open.
  - Pass it to `shownIngredient`, which calls a new `convertAmount(qty, unit, system)`. A tested
    version of `convertAmount` is in the prototype (`docs/mockups/recipes-2026-11-28.html`): cup,
    tbsp and tsp convert to ml, oz and lb convert to g, and back. Volume never converts to weight.
  - Show a Units row in the "?" menu or the recipe "…" menu.
- Groceries: `groceryItem` sends the converted amount. Keep `line` as the original text.
- Tool: `recipes.set_units` `{ units }`.

### Paste a link (RC-ADD-01) and a photo of a page (RC-ADD-04)

- These need the backend first: see `shell/recipe-import.md`. The base therefore offers only
  Paste Text and Type It.
- Once the backend is live:
  - Add a "Paste Link" row to `addSheetHtml`.
  - Write `request:` `{ kind: "recipe.import-url", url, status: "pending" }`.
  - When the shell fills in the result, open it as a draft (`state.draft` from `newRecipe` with
    `source: { url }`).
  - If it fails, show "Can't Import" and fall back to Paste Text.
- Until then, a repair request for this feature is unsupported: the shell cannot do it yet.

### Share from Safari (RC-ADD-05) and social video (RC-ADD-06)

These need shell work (`shell/share-to-sidekick.md`). They stay unsupported until that is built.

### Import Paprika or Mela files (RC-ADD-07)

- Works in the page alone:
  - An `<input type="file">` reads the file.
  - Gzip `.paprikarecipes` is unpacked with `DecompressionStream('gzip')`.
  - Each recipe goes into `newRecipe` with `importedFrom: "text"`.
- The field mapping is in `blocks/add.md`.

### Cook view, one card per screen (RC-COOK-01)

- The base shows every card on the recipe page.
- On request, add a view `cook` to the `state.stack`. It shows one `stepCardsHtml` card at a
  time, in large type, with Back and Next buttons and the same timer button.
- No new records.

### Screen stays on (RC-COOK-02)

- Shell side: `shell/keep-awake.md`.
- First test `navigator.wakeLock.request('screen')` on a device. If it works, use it and nothing
  else.
- Otherwise, until the shell takes `request:` `{ kind: "screen.keep-awake" }`, the request is
  unsupported.

### Amounts inside steps (RC-COOK-04)

- Page alone. In `stepCardsHtml`, find the ingredient names in `step.text` and append the
  scaled amount ("the flour (1½ cups)").
- The tested `stepHtml` in the prototype does this.

### More than one timer per step

- `stepTimes` already returns every time mentioned in a step.
- To add more timers: in `stepCardsHtml`, loop over `times` instead of using only `times[0]`, and
  key each timer as `timerKeyFor(recipeKey, step.id) + '-' + index`.
- The new keys keep the `reminder:timer-` prefix. Update `stopTimer` and `recipes.stop_timer` to
  match.

### Keep cross-offs between visits

- Add `recipe.crossed` `{ [id]: true }`, or put it on a new `cooking:<recipeId>` type.
- Today it lives only in `state.crossed`.

### Servings the user last picked

- Add `recipe.servingsUsed` (integer).
- Save it from `servings-up` / `servings-down`, debounced, and read it in `servingsShown`.

### Look: colours, text size, design presets (RC-LOOK)

- The base has one look: the CSS variables in `:root` and the dark `@media` block at the top of
  `index.html`. A recolour request changes those variables.
- Text size: change `body { font: 17px ... }`.
- The Make It Yours panel and its presets stay off (founder, 2026-11-28).

### Export All (RC-OUT-03), share one recipe (RC-REC-08)

- The page can build the schema.org Recipe JSON (`blocks/outside.md`).
- Saving that file or sharing it needs the shell's share sheet: unsupported until then.

### Meal plan (RC-OUT-04), household sharing (RC-OUT-05), timer Live Activity (RC-OUT-06)

- Meal plan: page alone. Add a `plan:<YYYY-MM-DD>` type `{ recipes: ["recipe:<id>"] }`.
- Household sharing: unsupported. It needs build 2 sharing.
- Timer Live Activity: unsupported. See study-timer's `shell/live-timer.md`.

## The grocery hand-off (fixed contract; do not change in a repair)

- `grocery-add:<id>` (`recipes.groceryAdd`): agreed with the grocery agent on 2026-11-28 (`records.md` 2).
- Grocery reads this record and marks it `taken:`.
- A repair may change which items are ticked or how they are named. It must not change the
  record's shape: Grocery owns its reading side.
