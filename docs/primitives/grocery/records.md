# Records: grocery list primitive

Record shapes a grocery Sidekick keeps through `store` (`shell/sdk/midas-store.js`). Each prefix is
declared as a JSON Schema in the manifest's `types`; the shell stamps `$type` and rejects a record
that does not fit. Max 64 KB per record. A field with no value is left out, never `null`.
Written 2026-11-28 (draft; the founder edits it). The grocery agent owns these shapes; the recipes
Sidekick sends ingredients in the **item input** shape of section 5.

## 1. `item:<id>` (one thing to buy, `$type` `grocery.item`)

| Field | Type | Meaning |
|---|---|---|
| `name` | string, required, 1-200 | What to buy, as shown: "Eggs", "Greek yogurt". No amount in it once parsed |
| `qty` | number > 0 | Amount, when one was given ("2", "0.5"). Left out means "some" |
| `also` | `[{ qty, unit }]` max 10 | Amounts that cannot be added to `qty` (another unit family): shown "2 + 200 g" |
| `unit` | string | Normalised unit: `g`, `kg`, `ml`, `l`, `tsp`, `tbsp`, `cup`, `oz`, `lb`, `pack`, `can`, `bunch`, or free text up to 20 chars. Left out means a count ("2 eggs") |
| `note` | string, max 500 | Free text: "ripe", "the blue one", "for Sunday" |
| `aisle` | string | Aisle id from `aisle:` or a built-in one (section 3). Learned from `known:` when left out |
| `list` | string | `list:` id; `main` when none |
| `done` | boolean, always written | In the cart. Written `false` on open items so the widget's `where: { done: false }` matches |
| `doneAt` | ISO time | When it was ticked (a widget tick sets only `done`; the page fills `doneAt` when it next reads it). Cleared by Clear Cart or `settings.clearCart` |
| `createdAt` | ISO time | |
| `order` | number | Manual order inside its aisle (fractional) |
| `rank` | number | Aisle position × 1000 + order, written for the widget's sort (`shell/widget-sort.md`) |
| `from` | `[{ kind, id, title, qty, unit }]` max 50 | Where it came from: `kind` `recipe` (later `meal-plan`, `jess`). One entry per source, so merged amounts can be shown and a recipe removed again |
| `mine` | boolean | The person added it themselves (page, jess, widget). An item with no `mine` and no `from` left is removed |
| `by` | string | Person id who wrote it; set by the server on shared writes (people protocol), never by the page |
| `doneBy` | string | Person id who ticked it (shared lists) |
| `deletedAt`, `deletedBy` | ISO time, person id | Soft delete on shared lists, so "who deleted it" can be shown (tombstones are hidden from `store.query`); removed for good 30 days later [U] |
| `photo` | string | `file:<id>` (R2), on request |
| `repeat` | `week`, `2weeks`, `month` | Repeat item (founder, 2026-11-28): after it is bought and the cart cleared, it comes back on the list `backOn` |
| `waiting` | boolean, always written | Bought, cleared, and waiting to come back (hidden). The widget reads `where: { done: false, waiting: false }` |
| `backOn` | `YYYY-MM-DD` | Day a waiting repeat item comes back (done day + 7, 14 days or 1 month); the page brings it back on open |

**Merge rule (owned here; research `sharing-and-recipe-import.md` 5.2).** Adding an item whose
normalised name (lower case, trimmed, simple singular: "Eggs" = "egg") matches an open item in the
same list merges into it instead of adding a row:
- both counts (no unit), or same unit: `qty` summed ("2 onions" + "1 onion" = 3);
- same unit family (g/kg, ml/l, tsp/tbsp/cup, oz/lb): converted and summed, shown in the larger
  unit once it reaches 1 (1,200 g → 1.2 kg);
- count vs weight vs volume, or a free-text unit: never converted; the amount goes to `also`,
  shown "2 + 200 g" (Grocy's "300 pieces of tomato" is the failure this avoids);
- no amount on either side: nothing to add, only the source is recorded.
A match in the cart (done) is moved back to the list with the new amount. A source add pushes or
updates its `from` entry. Removing a recipe's share subtracts its `from` amount and drops the
entry; an item left with no `from` and no `mine` is removed (Undo).

**Duplicate pass (shared lists).** Two members adding the same name at once write two rows (there
is no atomic claim in the SDK). On open and after each sync, open items with the same normalised
name in the same list are merged into the oldest (`createdAt`): amounts added by the rule above,
`from` entries joined, `mine` kept if either had it; the newer row is soft-deleted with
`deletedBy` the page's person [U].

## 2. `list:<id>` (`grocery.list`)

`{ name, emoji, color, order, store }`, `name` required. `main` ("Groceries") shows without a
record until changed. `store` is the `store:` id whose aisle order this list uses (on request).

## 3. `aisle:<id>` (`grocery.aisle`) and built-in aisles

Built-in ids, in default walk order: `produce`, `bakery`, `meat`, `dairy`, `frozen`, `pantry`,
`snacks`, `drinks`, `household`, `personal`, `other`. A record `{ name, order, emoji }` renames,
reorders or adds one. Per-store order: `store:<id>` `{ name, aisles: [ids in walk order] }`
(on request).

## 4. `known:<slug>` (`grocery.known`)

What this person buys, for suggestions as they type, "buy again" and learned aisles.
`slug` is the normalised name. `{ name, aisle, unit, count, lastAt }`. Written on every add and
tick; never shown as a list of its own. A person moving an item to another aisle updates
`known.aisle`, so the next add lands there.

## 5. Hand-off from recipes (agreed shape, option A, lead default 2026-11-28)

Recipes never writes `item:` (`docs/PRODUCT.md` section 3: the owning Sidekick is the only writer
of its record types). It writes one record per "Add to Groceries" in its own records:

`grocery-add:<id>` (`$type` `recipes.groceryAdd`, declared in the recipes manifest)

```json
{
  "items": [
    { "name": "Eggs", "qty": 3, "line": "3 large eggs" },
    { "name": "Flour", "qty": 200, "unit": "g", "line": "200 g plain flour" },
    { "name": "Lemon", "note": "zest only", "line": "zest of 1 lemon", "aisle": "produce" }
  ],
  "source": { "kind": "recipe", "id": "recipe:7f3a", "title": "Lemon pancakes" },
  "createdAt": "2026-11-28T18:00:00Z"
}
```

Per ingredient only `name` is required; `qty`, `unit` (section 1 units), `note`, `line` (the
recipe's original text) and `aisle` (a hint, built-in id) are optional. Max 200 items.
Agreed with the recipes agent 2026-11-28. Recipes' conventions: `source.id` is `recipe:<id>`;
fractions become decimals (1½ → 1.5); a range ("2-3 cloves") sends the upper bound, `line` keeps
the range; "to taste" / "pinch of salt" sends no `qty` (`unit` left out or free text "pinch");
a scaled recipe sends the scaled `qty`, `line` stays the original text.

Grocery declares `reads: ["recipes.groceryAdd"]` (by `$type`; agent/cross-sidekick, 2026-11-28) and POSTs the raw op `{ op: "read", type: "recipes.groceryAdd" }` to `/_midas/store` (no SDK change; every page pins `midas-store.js`): `{ ok: true, records: [{ key, value, sidekick }] }`, or `ok: false` (not granted, old shell) = nothing to take. On open it takes each `grocery-add:` it has no
`taken:<id>` for, adds the items through the merge rule (section 1) with
`from: { kind, id, title, qty, unit }` from `source`, and writes `taken:<id>` `{ at, added, merged }`
(`grocery.taken`) in its own records, so none is added twice. Removing a recipe's items: the
page drops that recipe's `from` entry from each item, subtracts its amount, and removes items
left with no amount and no other source.

Who does what:

| Question | Owner |
|---|---|
| Duplicates ("2 onions" + "1 onion", across recipes and with what is already listed) | Grocery merges. Recipes sends each ingredient as written; no pre-merge needed |
| Skipping pantry staples (salt, oil) | Recipes: its send sheet shows every ingredient ticked, the person unticks what they have. Grocery adds all it gets. A grocery pantry list is on request |
| Target list when there are several | Grocery: one list, it goes there; several, the page asks once on open ("Add 8 for Lemon pancakes to…"). Recipes sends no list (it cannot read grocery's lists) |

The same item shape is the input of the `grocery.add` tool (jess). Needs cross-app read built
(shell consent + backend grant): the shared brief `~/Desktop/Midas/midas-worktrees/daily-progress/docs/primitives/daily-progress/shell/cross-sidekick-read.md`
(generic `reads`, read-only `store.read(type)`, consent sheet, grant records). Grocery reads
`recipes.groceryAdd` through the shell's raw `read` op (above). Option A stands.

## 6. `settings:self` (`grocery.settings`, "Make It Yours", GR-SET-01)

Every variation in the blocks is one field, plus `preset` (`basic`, `paper`, `store`, `cook`, or
`custom` after one option changed). Basic value first. The Sidekick starts on the founder's pick
(2026-11-28): the Cook preset with `look: paper`, saved as `preset: custom`.

| Field | Values (basic first) | Block |
|---|---|---|
| `look` | `clean`, `paper`, `cards` | GR-LOOK-01 |
| `theme` | `auto`, `light`, `dark` | GR-LOOK-02 |
| `accent` | hex, basic `#30A46C` | GR-LOOK-03 |
| `textSize` | `m`, `s`, `l`, `xl` | GR-LOOK-04 |
| `group` | `aisle`, `added`, `az`, `recipe` | GR-LIST-01 |
| `aisleOrder` | array of aisle ids, basic the built-in walk order | GR-LIST-03 |
| `qtyStyle` | `before` ("2 Eggs"), `after` ("Eggs · 2") | GR-ROW-01 |
| `showSources` | `true`, `false` | GR-ROW-02 |
| `doneGoes` | `cart`, `strike`, `hide` | GR-CART-01 |
| `clearCart` | `manual`, `trip` (2 h after the last tick), `day` (next day 04:00) | GR-CART-03 |
| `tickSound` | `off`, `pop`, `ding` | GR-CART-04 |
| `add` | `bar`, `fab` | GR-ADD-01 |
| `suggest` | `true`, `false` | GR-ADD-03 |
| `swipeRight` | `cart`, `none` | GR-GEST-01 |
| `swipeLeft` | `delete`, `none` | GR-GEST-01 |
| `lists` | `one`, `several` | GR-LISTS-01 (on request) |
| `shared` | `false`, `true` | GR-SHARE-01 (on request, needs build 2 sharing) |

## 7. `taken:<sidekick>:<grocery-add id>` (`grocery.taken`)

The key carries the source Sidekick (two Recipes copies can hold the same key); `taken:<id>` when the shell names none.

`{ at, added, merged, list }`: a recipes hand-off already taken (section 5). Never shown.

## 8. Widget

`widget:list` (`midas.widget`), written on open when its `version` changed. Blueprint:
`recipe.md` section 6.
