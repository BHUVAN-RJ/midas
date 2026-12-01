# Recipe: building a grocery Sidekick

Written 2026-11-28. Clickable reference: `docs/mockups/grocery-2026-11-28.html`. When a block and
the prototype disagree, the founder decides.

## 1. Made of

| Part | Where |
|---|---|
| One HTML page, inline script and style, `midas-store.js` pasted in | `docs/PRODUCT.md` section 5 |
| Records and their JSON Schemas in the manifest `types` | `records.md` |
| `reads: ["recipes.groceryAdd"]` | `records.md` 5; shared cross-read brief |
| Agent block + `tools.js` | section 5 below |
| Widget `widget:list` | section 6 below |
| Words | `docs/WRITING.md` |

Name "Groceries". Icon `cart` on Chartreuse `#C9F24D` (ink mark) [U; tile palette, `docs/DESIGN.md` 2.3].

## 2. First version (the pick)

Kept (what people love, `ANALYSIS.md` section 1): fast add with amounts (GR-ADD-01, 02, 04),
Buy Again and suggestions (GR-ADD-03), merge not duplicate (GR-ADD-05), aisle sort that learns
(GR-LIST-01, 02, 03), In Cart section with Undo and Clear (GR-CART-01 to 03), swipes and long
press (GR-GEST-01, 02), item card (GR-ITEM-01), recipe hand-off with tags and remove
(GR-RCP-01, 03, GR-ROW-02), widget (GR-OUT-01), voice through jess (GR-OUT-02).

Removed (what people hate, section 2): ads, paywall, account, icon grid, items vanishing on tick,
auto-adding suggestions, AI categories that cannot be fixed.

Sharing: core, through the general sharing protocol (founder, 2026-11-28; API pending), with who
added and who ticked (GR-SHARE-01, 02, 04).

On request (in the blocks, off): several lists and stores, Shopping Now,
staples and pantry, photos, prices, drag reorder, tick sound, location, Watch, Apple Reminders
import, looks other than clean.

## 3. Basic preset

`records.md` section 6 basic values: clean look, auto light/dark, green accent, text M, by aisle,
built-in walk order, amount before the name, recipe tags on, ticked items to In Cart, Clear by
hand, no sound, add bar, suggestions on, swipe right In Cart, swipe left Delete, one list, not
shared. Other presets: `blocks/look.md` GR-SET-02.

## 4. Make it yours

Every option is one `settings:self` field, changed in Make It Yours or through
`grocery.set_setting`. Anything beyond the fields goes through repair or the generator.

## 5. Agent tools

| Tool | Does | Page action |
|---|---|---|
| `grocery.add` | `{ items: [{ name, qty?, unit?, note?, aisle? }], list? }`, merge rule | add bar |
| `grocery.check` | put an item in the cart (by name) | tick |
| `grocery.uncheck` | back on the list | untick |
| `grocery.edit` | name, amount, unit, note, aisle | item card |
| `grocery.remove` | delete an item (Undo on the page) | swipe left / Delete |
| `grocery.remove_recipe` | remove one recipe's share from every item | GR-RCP-03 |
| `grocery.clear_cart` | delete everything in the cart | Clear |
| `grocery.list` | what is on the list (and in the cart) | — |
| `grocery.set_setting` | one `settings:self` field | Make It Yours |

Rules for the agent block: one item name per check/edit/remove; two items fitting the words: do
not act; amounts are added, never replaced, unless the person says "change". Examples: "Add milk",
"Add 2 cans of tomatoes and basil", "I got the eggs", "Put eggs back", "Make the flour 1 kg",
"Take the lasagna stuff off", "What do I still need?", "Clear the cart", "Bigger text".
Not for: recipes themselves (the recipes Sidekick), to-dos that are not shopping (To-Do).

## 6. Widget blueprint

One glance answers: what do I still need to buy?

| Size | Shows | Taps |
|---|---|---|
| small | cart symbol + "6 to Buy"; the first 3 names | open |
| medium | "Groceries · 6"; 6 items in two columns, each with a tick | tick puts it in the cart |
| large | 12 items with ticks, "+4 more" | tick |

| State | Shows |
|---|---|
| Empty | cart symbol, "Nothing to Buy" |
| All in cart | "All in Cart" |
| Midnight | nothing changes (not day-based) |

Records read: `{ records: 'item:', where: { done: false, list: 'main' }, limit: 12 }`. Order: by
key today; aisle order needs `shell/widget-sort.md`. Colours: accent `{ light: '#30A46C', dark:
'#3DD68C' }`, background default.

## 7. Build order

Each step ends with its tests and the whole suite (`scripts/test-all.sh`).

1. Records and schemas; merge rule; amount parser (GR-ADD-02 tests).
2. Theme tokens per look, light and dark.
3. List, aisles, rows, empty states.
4. Adding, suggestions, several at once.
5. Ticking, cart, Undo, Clear; swipes, long press.
6. Item card.
7. Recipe hand-off (the shell's raw `read` op, agent/cross-sidekick; tested with a stand-in).
8. Make It Yours and presets.
9. Widget.
10. Agent tools with tests.
11. Checklist pass.
