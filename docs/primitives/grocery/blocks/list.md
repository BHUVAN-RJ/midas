# The list (GR-LIST) and rows (GR-ROW)

Research: `ANALYSIS.md` L2, H5, H7; `apps-love-hate.md` 1.2, 2.5, 2.7.

| ID | Name | Tag | Default |
|---|---|---|---|
| GR-LIST-01 | Grouping | core (aisle), on request (others) | `group: aisle` |
| GR-LIST-02 | Aisle picked for you, corrections remembered | core | on |
| GR-LIST-03 | Aisle order (walk order) | core | built-in order |
| GR-LIST-04 | Empty and all-done | core | — |
| GR-ROW-01 | Amount on the row | core | `qtyStyle: before` |
| GR-ROW-02 | Recipe tag | core | `showSources: true` |
| GR-ROW-03 | Note line | core | shown when there is a note |
| GR-ROW-04 | Who added it | on request | with `shared: true` |

---

### GR-LIST-01 Grouping

**Variations:** by aisle (AnyList, OurGroceries, Reminders, Bring!); order added (Keep, To Do);
A-Z (Listonic option); by recipe (Paprika "sort by recipe", Plan to Eat letter key).
**Default variation:** `group: aisle`. Others on request (switchable in Make It Yours).

**Anatomy.** Section header 13 pt semibold, `--ink-2`, upper case off, with the aisle emoji and
the open count on the trailing side. Empty aisles are not shown. Rows 48 pt min, 17 pt name.

**Tests.** Given Milk (dairy) and Apples (produce), group aisle → Produce section before Dairy.
group recipe → items with `from` grouped under the recipe title, the rest under "Other".

### GR-LIST-02 Aisle picked for you, corrections remembered

**What it is.** A new item gets its aisle from `known:` first, then cans to Pantry [U], then from a built-in word list
(about 400 common groceries) [U], else "Other". Moving an item to another aisle (item card or
long press "Move to…") writes `known.aisle`, so next time it lands there (Reminders, OurGroceries).

**Edge cases.** H5 "wood glue is not in the Candy department": a wrong pick is one tap to fix and
never comes back. No AI call on add (Listonic's AI broke categories) [U].

**Tests.** Add "Wood glue" → Other (not Snacks). Move it to Household; delete; add again →
Household.

### GR-LIST-03 Aisle order

**What it is.** Aisles follow `settings.aisleOrder`; "Edit Aisles" in Make It Yours shows them as
rows with up/down handles. Per-store order is GR-LISTS-02 (on request).

**Words.** "Edit Aisles".

**Tests.** Move Dairy above Produce → list shows Dairy first; reload → still first.

### GR-LIST-04 Empty and all-done

**Words.** Nothing on the list: "Nothing to Buy" + the Buy Again chips. Everything ticked:
"All in Cart" + "Clear Cart".

### GR-ROW-01 Amount on the row

**Variations:** before the name, bold ("**2** Eggs", AnyList), after it ("Eggs · 2", Reminders
notes style). Units shown short ("200 g", "1.5 kg", "2 cans"). `also` joined with " + ".

### GR-ROW-02 Recipe tag

**What it is.** Under the name, small `--ink-2`: "for Lemon pancakes" (two: "for Lemon pancakes,
Lasagna"). Tapping it opens the item card at Sources. AnyList shows the source recipe the same way.

### GR-ROW-03 Note line

Note in `--ink-2`, one line, ellipsis. Tapping the row opens the item card.

### GR-ROW-04 Who added it

With sharing: a 20 pt initial circle on the trailing side for items another person added
(`addedBy`), so "who added this" is answered on the row (research 4.3 (a)).
