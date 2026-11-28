# Item card (GR-ITEM)

| ID | Name | Tag |
|---|---|---|
| GR-ITEM-01 | Item card | core |
| GR-ITEM-02 | Photo | on request |
| GR-ITEM-03 | Price and budget | on request |

### GR-ITEM-01 Item card

**What it is.** Tapping a row opens a sheet (half height, drag to close): name field; amount with
− and + (steps of 1, or the unit's step: 50 g, 100 ml) [U] and a unit picker (none, g, kg, ml, l,
pack, can, bunch, tsp, tbsp, cup, oz, lb); note; aisle chips (tap moves it and updates `known:`);
Sources ("for Lemon pancakes 3" with "Remove"); Delete at the bottom in red.
Changes save as typed; no Save button.

**Words.** Title is the item name. "Amount", "Note", "Aisle", "From", "Remove", "Delete Item".

**Data.** `item:` all fields; `known:` aisle.

**Tests.** Change aisle to Household → `item.aisle` and `known.aisle` both household. Remove a
source → its qty subtracted; item with no `mine` and no other source → deleted with Undo.

### GR-ITEM-02 Photo

Bring! and Grocery Buddy (product photos); liked by a few (dyslexia, visual), disliked as clutter.
`photo: file:<id>` through `store.putFile`. Needs the shell camera request (none yet).

### GR-ITEM-03 Price and budget

SpreeSync (2026) budgets and receipts. Not in the research's loved list.
