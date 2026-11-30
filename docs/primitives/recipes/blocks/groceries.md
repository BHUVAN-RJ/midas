# Add to Groceries (RC-GROC)

The link to the Grocery Sidekick. Sources: USERS.md 3; TECH.md 5; APPS.md 4. Record shape agreed
with the grocery agent 2026-11-28 (`records.md` 2). Written 2026-11-28.

| ID | Name | Tag | Default |
|---|---|---|---|
| RC-GROC-01 | Add to Groceries sheet | core | All ticked except staples |
| RC-GROC-02 | Staples unticked | core | salt, pepper, olive oil, oil, water |
| RC-GROC-03 | Scaled amounts | core | Sends the servings shown |
| RC-GROC-04 | Re-add and undo | core | Says it was added before; Undo |
| RC-GROC-05 | Several recipes at once | on request | From Cook Soon |

---

### RC-GROC-01 Add to Groceries sheet

**Variations** (`groceryTick`): staples off (Paprika pantry, basic); all on (Mela); all off
(pick what you need). **What it is.** A sheet over the recipe: title "Add to Groceries", the
ingredients as rows with a tick, name first and amount second in grey ("Onion · 2"; USERS 3.5),
section headers kept. Bottom button "Add 9" (count of ticked; "Add" disabled at 0).

**After.** Writes one `grocery-add:<id>`; sheet closes; toast "Added 9 to Groceries" + "Undo".
No Grocery Sidekick yet: the sheet still opens; the button reads "Add 9", the toast "Added 9 to
Groceries"; the record waits until Grocery is made and reads it (no error, no ad for another
Sidekick). [U: the founder may prefer a "Make Groceries" offer here.]

**Words.** "Add to Groceries", "Add 9", "Added 9 to Groceries", "Undo".

**Data.** Writes `grocery-add:`. **Needs.** Grocery reads it: cross-Sidekick read brief
(daily-progress `shell/cross-sidekick-read.md`).

**Tests.** 10 ingredients with "salt" and "olive oil": 8 ticked; "Add 8" writes 8 items, each
with `line`, and `source.id` = the recipe key; unticked never sent.

### RC-GROC-02 Staples unticked

`settings.staples` names; an ingredient whose `name` matches (singular/plural, case) starts
unticked. Edited in Make It Yours as chips with "+" (no pantry inventory: "a headache", USERS 3).

### RC-GROC-03 Scaled amounts

The sheet shows and sends the servings on screen (`servingsUsed`). A "− 4 servings +" row at the
top of the sheet changes them there too.

### RC-GROC-04 Re-add and undo

Never a silent no-op (Paprika 4 hate). Re-opening the sheet for a recipe sent in the last 7 days
shows a line "Added Tuesday" under the title; Add sends again (Grocery merges). Undo within 5 s
deletes the `grocery-add:` record if Grocery has not taken it; after that, removing is Grocery's
(its `from` entries).

### RC-GROC-05 Several recipes at once

**Tag:** on request. From the Cook Soon shelf: "Add All to Groceries" → one sheet, grouped by
recipe, one `grocery-add:` per recipe.
