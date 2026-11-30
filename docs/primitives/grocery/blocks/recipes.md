# From recipes (GR-RCP)

The hand-off agreed with the recipes agent (`records.md` section 5). Research:
`sharing-and-recipe-import.md` section 5.

| ID | Name | Tag |
|---|---|---|
| GR-RCP-01 | Take a recipe's ingredients on open | core |
| GR-RCP-02 | Choose the list (several lists) | core when `lists: several` |
| GR-RCP-03 | Remove a recipe's items | core |
| GR-RCP-04 | Always-have staples | on request |
| GR-RCP-05 | Pantry stock | on request |

### GR-RCP-01 Take on open

**What it is.** On open the page reads new `grocery-add:` records (via `store.read`, shared brief
`daily-progress/docs/primitives/daily-progress/shell/cross-sidekick-read.md`), adds each item
through the merge rule with a `from` entry, writes `taken:<id>`, and shows a toast
"Added 8 for Lemon pancakes" (with merges: "Added 6, Updated 2 for Lemon pancakes"). No sheet
asks first: the person already chose in the recipe [U].

**Tests.** A `grocery-add` with 3 items, one already listed → 2 new, 1 merged, `taken` written;
open again → nothing added twice.

### GR-RCP-02 Choose the list

With several lists, a small sheet once per hand-off: "Add 8 for Lemon pancakes", list rows.

### GR-RCP-03 Remove a recipe's items

From the item card's Sources or long press on a recipe tag: "Remove Lemon pancakes" removes that
recipe's share from every item (`records.md` 1). Toast "Removed 6 · Undo". AnyList does this.

**Tests.** Eggs 2 (mine) + 3 (recipe) → remove recipe → Eggs 2. Flour only from recipe → deleted.

### GR-RCP-04 Always-have staples

No app has a simple one (research 5.2). A list of names the person always has; matching hand-off
items are skipped and the toast says "Skipped 2". Recipes' send sheet already covers it.

### GR-RCP-05 Pantry stock

Paprika, KitchenPal, Grocy: add only the shortfall. Needs upkeep; users still expect magic.
