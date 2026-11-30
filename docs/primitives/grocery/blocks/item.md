# Item card (GR-ITEM)

| ID | Name | Tag |
|---|---|---|
| GR-ITEM-01 | Item card | core |
| GR-ITEM-02 | Photo | on request |
| GR-ITEM-03 | Price and budget | on request |
| GR-ITEM-04 | Repeat item | core (founder, 2026-11-28) |

### GR-ITEM-04 Repeat item

**What it is.** In the item card, "Repeat": Off, Every Week, Every 2 Weeks, Every Month. A repeat
item is bought as usual; when the cart is cleared it is not deleted but waits (`waiting: true`,
`backOn` = the day it was ticked + 7, 14 days or 1 month) and comes back on the list, amount kept,
when the page opens on or after that day. The row shows "↻ Weekly". A waiting item shows under
"Coming Back" at the end of the list, with its day, so it can be brought back now or stopped.

**Words.** "Repeat", "Off", "Every Week", "Every 2 Weeks", "Every Month", "Coming Back", "Add Now",
"Stop Repeating".

**Tests.** Milk weekly, ticked Mon 2026-11-30, cart cleared → `waiting:true`, `backOn`
2026-12-07, not on the list; open on 12-06 → still waiting; open on 12-07 → on the list,
`done:false`, `waiting:false`. Delete a repeat item → gone (not waiting).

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
