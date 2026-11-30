# The recipe page (RC-REC)

One recipe: read it, scale it, make it yours. Sources: USERS.md 1.4, 1.5, 2.2; TECH.md 4.
Written 2026-11-28.

| ID | Name | Tag | Default |
|---|---|---|---|
| RC-REC-01 | Layout | core | One scroll: photo, title, meta, ingredients, steps, notes |
| RC-REC-02 | Scale | core | Servings stepper |
| RC-REC-03 | Units | core | As written |
| RC-REC-04 | Cross off | core | Ingredients and steps |
| RC-REC-05 | My notes and edits | core | Edit button; notes always shown |
| RC-REC-06 | Cooked mark | core | "Cooked" button at the end |
| RC-REC-07 | Delete and Trash | core | Undo + Trash 30 days |
| RC-REC-08 | Share one recipe | on request | — |

---

### RC-REC-01 Layout

**Variations:** A stack (one scroll; Paprika, Mela on iPhone); B tabs "Ingredients" | "Steps"
(Mela cook mode toggle, ADHD user quote). **Default:** A.

**Anatomy.** Photo 16:9 full width (none: no space kept). Title 28 pt bold. Meta line: site ·
total time · servings. Bottom bar (fixed, 56 pt): "Cook" (primary) and "Add to Groceries".
Quiet top-right "…": Edit, Cook Soon, Share (on request), Delete.

**Words.** "Ingredients", "Steps", "Notes", "Cook", "Add to Groceries", "Edit", "Cook Soon",
"Delete".

### RC-REC-02 Scale

**Variations:** A stepper "− 4 servings +" (whole servings; Paprika, Mela); B chips "½× 1× 2× 3×"
(Crouton). **Default:** A. A yield that is not servings ("12 cookies") scales by the same
number ("− 12 cookies +").

**Rules** (TECH 4). `scale:false` lines never change. Count units (eggs, cloves, cans, none)
round to the nearest ½, shown as "1½"; never "1.33". Ranges scale both ends. Weights and
volumes show up to 2 significant decimals as fractions where common (¼ ½ ¾ ⅓ ⅔). Steps are not
rewritten (times, pan sizes do not scale); a small "Scaled" tag shows on the ingredients header.
The choice is saved as `servingsUsed`.

**Tests.** "2 eggs" ×1.5 → "3 eggs"; "1 egg" ×½ → "½ egg"; "pinch of salt" ×2 stays; "2-3
cloves" ×2 → "4-6 cloves".

### RC-REC-03 Units

**Variations:** as written (basic; H4: conversions that do not match the site are a hate);
metric; US. Converts only within a kind (volume↔volume, weight↔weight); never cups→grams (needs
a density table: on request). "oz" next to a liquid stays as written.

**Tests.** "1 cup milk" metric → "240 ml"; "200 g flour" US → "7 oz"; "1 cup flour" metric →
"240 ml" (not grams).

### RC-REC-04 Cross off

**Variations:** both, steps only, ingredients only, off. Tap a row: struck through, 40% ink.
Session memory only (records.md 1). Leaving and coming back the same session keeps it.

### RC-REC-05 My notes and edits

**What it is.** "Edit" turns every part into fields: title, servings, times, each ingredient
`line` (parse updates as typed, shown as faint "2 · cup · flour" under it), steps, tags, notes,
photo (replace). Drag handles reorder rows (not within 20 pt of the left edge). "Notes" always
shows under the steps when it has text ("less sugar next time"). Save writes the whole record
once.

### RC-REC-06 Cooked mark

"Cooked" at the end of the steps and in the cook view's last step: `cookedCount` +1,
`lastCookedAt`, takes it off Cook Soon. Meta line shows "Cooked 4 times". Undo for 5 s.

### RC-REC-07 Delete and Trash

Delete sets `deletedAt`; toast "Deleted Lasagna" + "Undo". "…" → "Trash" lists them with
"Restore"; removed 30 days later on page open. No confirm (WRITING rule 8).

### RC-REC-08 Share one recipe

**Tag:** on request. A text version (title, ingredients, steps, link) to the iOS share sheet
(needs the shell); later a Midas link to a named person (build 2 sharing).
