# Ticking and the cart (GR-CART) and gestures (GR-GEST)

Research: `ANALYSIS.md` H2 (items lost by an accidental tap, crossed-off items coming back, the
top in-store failure after sync); `apps-love-hate.md` 2.2, 3 ("Checked items drop to the bottom
and can be restored").

| ID | Name | Tag | Default |
|---|---|---|---|
| GR-CART-01 | Where a ticked item goes | core | `doneGoes: cart` |
| GR-CART-02 | Undo with the name | core | always |
| GR-CART-03 | Clear Cart | core | `clearCart: manual` |
| GR-CART-04 | Tick sound | on request | `tickSound: off` |
| GR-GEST-01 | Swipes | core | right: in cart, left: delete |
| GR-GEST-02 | Long press menu | core | Edit, Move to…, Delete |
| GR-GEST-03 | Drag to reorder | on request | off |

### GR-CART-01 Where a ticked item goes

**Variations:** a struck-through "In Cart" section at the bottom, newest first (OurGroceries,
AnyList, Keep "move checked to bottom"); struck in place (Reminders with show completed); hidden
(Bring!, where users lose items and cannot tell who removed them).
**Default variation:** `doneGoes: cart`. Hide is offered but marked "on request" because it is
the hated one.

**Anatomy.** Tick circle 24 pt, 2 pt `--line` ring; ticked: accent fill, white check, row text
`--ink-3` struck. The row slides to the cart section in 250 ms (instant with reduced motion).
Cart header: "In Cart · 4" with "Clear" on the trailing side.

**Interactions.** Tap the circle: tick. Tap a cart row's circle: back to the list.

**Tests.** Tick Milk → `done:true`, `doneAt` set, row under In Cart; untick → back in Dairy.

### GR-CART-02 Undo with the name

Toast at the bottom for 4 s: "Milk in Cart · Undo", "Deleted Milk · Undo", "Cleared 6 · Undo".
Undo stack in page memory only.

**Tests.** Delete Milk then Undo → the same record back (same id, fields).

### GR-CART-03 Clear Cart

**Variations:** manual "Clear" (AnyList "Remove crossed off"), after the trip (`trip`: 2 h after
the last tick) [U], next day (`day`: 04:00).
Clear deletes the done `item:` records; `known:` keeps them for Buy Again.

**Tests.** clearCart trip, last tick 2 h 1 min ago → cart empty on open; 1 h 59 → kept.

### GR-CART-04 Tick sound

`off`, `pop`, `ding`. Web Audio, short, generated in the page (no file).

### GR-GEST-01 Swipes

Right: in cart; left: delete (with Undo, never a confirm). Either can be `none`. 80 pt to commit,
colour fills behind the row. Ignores touches starting within 20 pt of the left edge.

### GR-GEST-02 Long press menu

Edit, Move to… (aisle), Delete. Every gesture also exists as a control (row tap → card).

### GR-GEST-03 Drag to reorder

On request: `order` inside an aisle; with `group: added` the whole list.
