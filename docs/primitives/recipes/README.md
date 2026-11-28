# Recipe book primitive

The building docs for recipe-book Sidekicks (classic Sidekicks round, founder, 2026-11-28; brief
`docs/briefs/classic-sidekicks-2026-11-28.md`). A recipe book keeps the recipes a person cooks,
imported clean from a link or typed, scaled, cooked from with the screen on, and sent to the
grocery list (Paprika, Mela, Crouton, Pestle, Recipe Keeper and the others in the research).

A **primitive** is everything an agent, or later the generator, needs to build any recipe-book
Sidekick without researching the category again:

1. **Page blocks** (`blocks/`): every pattern from the research, each with its variations,
   tagged **core** or **on request**.
2. **Records** (`records.md`): unified `$type` records kept through `store`.
3. **Recipe** (`recipe.md`): how to assemble one, the **basic preset** (default) and the looks.
4. **Completeness** (`checklist.md`): what a complete recipe book must handle, tied to blocks.
5. **Repair map** (`repair.md`): the basic Recipes Sidekick as built 2026-11-28 (founder: no photos,
   no tags, no Cook Soon, one look) and, for every option left off, the exact fields, page functions
   and tools repair changes to add it. The repair agent reads it first.
5. **Make it yours**: every variation is a field of `settings:self`, changed on the page.
6. **Shell pieces** the shell lacks (`shell/`): briefs only, not built.

Prototype (clickable, every variation live, picks as rows):
`docs/mockups/recipes-2026-11-28.html`.

Source research (midas-intel `docs/research/recipes/`): `ANALYSIS.md` (summary, L1-L5 loves,
H1-H6 hates), `APPS.md` (feature matrix), `USERS.md` (quotes), `TECH.md` (import, parsing,
scaling, cook mode, export). IDs like L4 and H2 below point at `ANALYSIS.md`.

Rules every block follows: `docs/WRITING.md`, `docs/NOTIFICATIONS.md`, `docs/WIDGETS.md`,
`docs/PRODUCT.md` section 5 (one HTML page, records through `store`, max 64 KB per record, no
localStorage or IndexedDB, photos through `store.putFile`). Inside a Sidekick the brand palette
of `docs/DESIGN.md` does not apply; quiet controls (DESIGN 1a) do.

## The first version in one line

Save a recipe clean from a link or text, find it fast, scale it, cook from it with the screen on
and timers that ring, and send its ingredients to Groceries with what's at home unticked. No
meal planner, no pantry, no nutrition, no feed, no cap (H1, H3).

## Block index

| File | ID | Patterns |
|---|---|---|
| `blocks/library.md` | RC-LIB | 01 home style (list, grid, cards), 02 order (cooked lately, A-Z, added), 03 search by name and ingredient, 04 tags, 05 Cook Soon, 06 favourites, 07 empty and first open |
| `blocks/add.md` | RC-ADD | 01 paste a link, 02 paste text, 03 type it, 04 photo of a page or card, 05 share from Safari and apps, 06 social video, 07 import Paprika / Mela files, 08 duplicate check |
| `blocks/recipe.md` | RC-REC | 01 recipe page layout, 02 scale, 03 units, 04 cross off, 05 my notes and edits, 06 cooked mark, 07 delete and Trash, 08 share one recipe |
| `blocks/cook.md` | RC-COOK | 01 cook view, 02 screen stays on, 03 step timers, 04 amounts inside steps, 05 hands-free |
| `blocks/groceries.md` | RC-GROC | 01 Add to Groceries sheet, 02 staples unticked, 03 scaled amounts, 04 re-add and undo, 05 several recipes at once |
| `blocks/look.md` | RC-LOOK | 01 look (clean, cookbook, dark kitchen), 02 light/dark, 03 text size, 04 Make It Yours panel |
| `blocks/outside.md` | RC-OUT | 01 widget, 02 timer alarms, 03 export all, 04 meal plan (on request), 05 household sharing |

Block template: `docs/primitives/daily-planner/README.md` ("Block template"), IDs `RC-XXX-NN`.

## Links to other Sidekicks

- **Grocery** owns the grocery item. Recipes writes its own hand-off record `grocery-add:<id>`;
  Grocery reads it (cross-Sidekick read with consent), merges, sorts and picks the list, and marks
  it used with its own `taken:<id>` (agreed with the grocery agent 2026-11-28, lead option A;
  shape in `records.md` 2 and the grocery primitive `records.md` 5). Needs the shared
  cross-Sidekick read brief: `docs/primitives/daily-progress/shell/cross-sidekick-read.md`
  (daily-progress worktree). Option B (direct write) waits on the founder.

## Core or on request

Core: its absence is a leave reason (H1-H6), a love (L1-L5), or table stakes in the matrix that a
minimal user uses (ANALYSIS 5). Everything else is on request. Proposal; the founder picks in
the prototype.

## Status

Docs and a prototype. Nothing built. The Sidekick is built after the founder picks. Written
2026-11-28.
