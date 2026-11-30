# Adding (GR-ADD)

How a thing to buy gets on the list. Research: midas-intel `docs/research/grocery/ANALYSIS.md`
L3, L4, H2; `apps-love-hate.md` 1.3, 1.4, 3. Sizes in pt. Colour tokens from `look.md`.
[U] = agent proposal, not in the research.

| ID | Name | Tag | Default |
|---|---|---|---|
| GR-ADD-01 | Add bar or floating + | core | `add: bar` |
| GR-ADD-02 | Amount read from the words | core | on, no setting |
| GR-ADD-03 | Suggestions as you type, Buy Again | core | `suggest: true` |
| GR-ADD-04 | Several at once | core | on, no setting |
| GR-ADD-05 | Merge instead of duplicate | core | on, no setting (`records.md` 1) |

Rules: adding never waits for the network; the row shows at once. No gesture starts within 20 pt
of the left edge (shell back swipe). No pop-up over the list while adding.

---

### GR-ADD-01 Add bar or floating +

**Tag:** core. **Variations:** always-on bar at the bottom (Reminders groceries, AnyList, Keep
"+ List item"); floating + (Bring!, OurGroceries "Add").
**Default variation:** `add: bar`. In a store one hand types without hunting for a button [U].

**What it is.** One field to type what to buy. Return adds it and keeps the keyboard up for the
next one.

**Anatomy.** Bar: 52 pt tall, pinned above the bottom safe area, `--bg-raised`, 1 pt `--line` top;
field 17 pt, placeholder "Add Item"; a round accent "+" button (32 pt) at the trailing end, dim
until there is text. Floating +: 56 pt accent circle, 20 pt from the trailing edge, opens the
same bar on the keyboard.

**States.** Empty field: suggestion chips (GR-ADD-03). Typing: suggestions. Offline: adds as usual.

**Interactions.** Return or "+": add, clear the field, keep focus. Swipe down on the list: keyboard
away. Tap a suggestion: add it.

**Words.** "Add Item".

**Data.** Writes `item:`, updates `known:`.

**Needs.** Page alone.

**Edge cases.** C1 (adding never waits), C4 (keyboard stays for the next item).

**Tests.** Given the basic preset, when "milk" + Return, then one `item:` with `name` "Milk",
`done:false`, `mine:true` exists and the field is empty and focused.

---

### GR-ADD-02 Amount read from the words

**Tag:** core. **Variations:** AnyList and Paprika parse "2 lbs chicken"; Listonic quantity per
unit; SpreeSync (2026) parses voice and pasted text.
**Default variation:** always on.

**What it is.** "2 milk", "milk x2", "200g flour", "1.5 kg rice", "eggs 12" become an amount and
a name. The first letter of the name is made capital.

**Anatomy.** While typing, the recognised amount is shown in accent under the field as a chip
("2", "200 g") [U]; tapping the chip keeps the words as typed (no amount).

**Data.** `qty`, `unit` (`records.md` 1 units), `name`.

**Edge cases.** "7up" and "2% milk" are names, not amounts: a number glued to letters or followed
by "%" is not read [U]. Fractions "½", "1/2" become 0.5.

**Tests.** "2 milk" → qty 2, name "Milk". "200g flour" → 200, g, "Flour". "milk x2" → 2, "Milk".
"2% milk" → no qty, name "2% milk". "7up" → no qty.

---

### GR-ADD-03 Suggestions as you type, Buy Again

**Tag:** core (L3: "when I run out, I can just uncheck it"). **Variations:** AnyList and
OurGroceries autocomplete from history; Bring! "Recently used"; Listonic re-adds by unticking.
**Default variation:** `suggest: true`.

**What it is.** Typing shows up to 4 things bought before (from `known:`), most bought first.
An empty field shows a "Buy Again" row of the 8 most bought that are not on the list.

**Anatomy.** Chips 32 pt tall above the bar, horizontal scroll, `--bg-raised`, 15 pt.

**Words.** "Buy Again".

**Data.** Reads `known:` (`count`, `lastAt`), skips names on the list.

**Edge cases.** H2: a suggestion never adds by itself; only a tap adds (Listonic adding by
accident).

**Tests.** Given `known:milk` count 5 and Milk not on the list, when the field is focused and
empty, Buy Again shows "Milk"; given Milk on the list, it does not.

---

### GR-ADD-04 Several at once

**Tag:** core [U]. **Variations:** SpreeSync, QwkList, "Grocery List - Smart & Simple" turn pasted
text into items (2025-26).
**What it is.** "eggs, bread, 2 butter" or several pasted lines add one item each.

**Words.** Toast "Added 3".

**Tests.** "eggs, bread, 2 butter" → 3 items, Butter qty 2.

---

### GR-ADD-05 Merge instead of duplicate

**Tag:** core (H2 duplicates). Rule in `records.md` section 1.

**What it is.** Adding something already on the list adds to its amount; adding something in the
cart moves it back to the list. The row flashes, and a toast says what changed.

**Words.** "Eggs 2 → 5", "Milk Back on List".

**Tests.** Eggs 2 on list, add "3 eggs" → one Eggs, qty 5. Flour 500 g, add 1 kg → 1.5 kg.
Onion 2, add "200 g onion" → qty 2, `also` [{200, g}], shows "2 + 200 g". Milk in cart, add
"milk" → Milk open.
