# Library (RC-LIB)

The home: every recipe, findable in a second. Sources: midas-intel `docs/research/recipes/`
USERS.md 2.6, 4 (the minimal user), APPS.md 3. Template: daily-planner README. Written 2026-11-28.

| ID | Name | Tag | Default |
|---|---|---|---|
| RC-LIB-01 | Home style | core | List with photo thumbnails |
| RC-LIB-02 | Order | core | Cooked lately |
| RC-LIB-03 | Search | core | One field, name + ingredient + tag |
| RC-LIB-04 | Tags | core | On, chips under search |
| RC-LIB-05 | Cook Soon | core (proposal) | On, a shelf at the top |
| RC-LIB-06 | Favourites | on request | Off |
| RC-LIB-07 | Empty and first open | core | "No Recipes" + Add |

---

### RC-LIB-01 Home style

**Tag:** core. **Variations:** A list (photo 56 pt square, title, site · total time; Paprika,
Recipe Keeper); B grid (two columns, photo 4:3, title under; Mela, Crouton); C cards (one column,
photo 16:9, title over a scrim; Pestle, Cookbook preset). **Default:** A.

**What it is.** All recipes not in the Trash, in the chosen order, below search and tags.

**Anatomy.** Large title "Recipes" (34 pt bold), top right quiet "+" and "…" (Make It Yours,
Trash, Export All). Rows 72 pt. No photo: a tinted square with the first letter.

**States.** Empty (RC-LIB-07); one; many (list virtualises past 200); search no match: "No
Matches" + "Clear".

**Interactions.** Tap opens the recipe (push, 250 ms). Long press: Cook Soon, Add to Groceries,
Delete. Swipe left: Delete with Undo.

**Words.** "Recipes", "Search", "No Matches", "Clear", "Cook Soon", "Add to Groceries", "Delete".

**Data.** Reads `recipe:` (no `deletedAt`), `settings:self.home`.

**Needs.** Page alone.

**Edge cases.** R9, R15. **Tests.** Given 3 recipes, when home = grid, then 2 columns render
3 cards; titles with `<b>` render as text.

### RC-LIB-02 Order

**Tag:** core. **Variations:** cooked lately (`lastCookedAt` desc, never-cooked after, by
`createdAt` desc); A-Z; recently added. **Default:** cooked lately (H6: people cycle 5-10 dinners).

**Interactions.** Changed in Make It Yours only (no sort button on the home: fewer controls).

**Tests.** Given A cooked yesterday and B cooked last week, then A is above B; a new C (never
cooked) is below both.

### RC-LIB-03 Search

**Tag:** core. **What it is.** One field above the list; matches title, ingredient `name` and
`line`, tags, site; case and accent insensitive; results as typed (no button).

**Words.** Placeholder "Search". **Tests.** "garlic" finds a recipe whose only garlic is in an
ingredient line; "GARLIC" too; "pâte" finds "pate".

### RC-LIB-04 Tags

**Tag:** core. **What it is.** Free words on a recipe; the tags in use show as chips under
search (most used first); tapping a chip filters, tap again clears. A link import adds no tags
(H3: no "magic categorisation"; Paprika 4 split users). **Variations:** chips / off.

**Tests.** Two recipes tagged "dinner", one "baking": chips show "dinner" first; tapping it shows 2.

### RC-LIB-05 Cook Soon

**Tag:** core (proposal; the founder picks in the prototype). Replaces a meal planner (H3) with
a shelf: recipes the person means to cook next (Mela "want to cook"). A horizontal row of
photos at the top of the home; the widget shows it (RC-OUT-01). "Cooked" on a recipe takes it
off the shelf.

**Data.** `recipe.cookSoon`. **Tests.** Mark cooked → `cookSoon` false, `cookedCount` +1,
`lastCookedAt` now.

### RC-LIB-06 Favourites

**Tag:** on request. A heart on the recipe and a "Favourites" chip. Overlaps Cook Soon and the
cooked order; left out of the first version.

### RC-LIB-07 Empty and first open

**Tag:** core. Opens straight to the home (no questions, no tour, no meal planner: H3,
Crouton review). Empty: fork.knife symbol, "No Recipes", button "Add Recipe". 

**Tests.** No records → "No Recipes" and one button; no other text.
