# Adding recipes (RC-ADD)

How a recipe gets in. Sources: USERS.md 1.1 (L1), 2.4 (H4); TECH.md 1-4, 7; APPS.md 0, 3.
Written 2026-11-28.

| ID | Name | Tag | Needs |
|---|---|---|---|
| RC-ADD-01 | Paste a link | core | backend: `shell/recipe-import.md` |
| RC-ADD-02 | Paste text | core | page parser; backend LLM when unsure |
| RC-ADD-03 | Type it | core | page alone |
| RC-ADD-04 | Photo of a page or card | on request | backend vision LLM (`shell/recipe-import.md`) |
| RC-ADD-05 | Share from Safari and apps | on request | shell share extension (`shell/share-to-sidekick.md`) |
| RC-ADD-06 | Social video (TikTok, Instagram, YouTube) | on request | backend; terms limits (TECH 3) |
| RC-ADD-07 | Import Paprika / Mela files | on request (proposal: core while Paprika 4 users leave) | page alone (file input, zip, gzip) |
| RC-ADD-08 | Duplicate check | core | page alone |

---

### RC-ADD-01 Paste a link

**Tag:** core (L1, table stakes). **What it is.** "+" opens the Add sheet with one field
"Paste Link" (pre-filled from the clipboard when it holds a URL: on request, needs a tap on iOS
Paste permission) and "Paste Text", "Type It" under it. The page writes `request:` kind
`recipe.import-url`; the backend fetches, reads schema.org JSON-LD, falls back to an LLM on the
page text, downloads the photo into R2, and writes a draft back. The page shows the draft as the
recipe page with "Save" (top right) and "Cancel".

**States.** Importing: the field shows "Importing…", spinner, Cancel. Done: draft. Failed
`blocked` / `no-recipe`: title "Can't Import", button "Paste Text" (moves to RC-ADD-02 with the
link kept as `source.url`). Offline: "Can't Connect" + "Try Again".

**Words.** "Add Recipe", "Paste Link", "Paste Text", "Type It", "Importing…", "Save", "Cancel",
"Can't Import", "Can't Connect", "Try Again".

**Data.** Writes `request:`; on Save writes `recipe:` with `importedFrom: url`, `source`.

**Edge cases.** R1, R2, R4. **Tests.** Given a JSON-LD page, the draft has every
`recipeIngredient` line in order and HowToSection headers as `section`; given a 403, "Can't
Import" shows and no `recipe:` is written.

### RC-ADD-02 Paste text

**Tag:** core (H4: the fallback that always works; Notes users). A text box; the page splits it
into title (first line), ingredients and steps by headers ("Ingredients", "Method",
"Directions", "Steps") and by line shape (a line starting with a number or fraction is an
ingredient; numbered sentences are steps). Unsure (no headers, mixed lines): sends
`recipe.import-text` to the backend LLM. Shows the draft for Save.

**Tests.** The sample text with headers needs no backend; a line "1½ cups flour" parses
qty 1.5 cup flour.

### RC-ADD-03 Type it

**Tag:** core. The draft page empty: title field, ingredient rows (one line each, Return adds
the next), step rows, servings. Same editor as RC-REC-05.

### RC-ADD-04 Photo of a page or card

**Tag:** on request. `<input type=file accept=image/*>` (camera or Photos; works in WKWebView),
`store.putFile`, `recipe.import-photo` to a vision LLM (TECH 2: vision LLMs beat OCR on
handwriting). The photo stays attached as the recipe's photo.

### RC-ADD-05 Share from Safari and apps

**Tag:** on request (table stakes elsewhere; needs a shell share extension that hands a URL or
text to a chosen Sidekick). Brief: `shell/share-to-sidekick.md`.

### RC-ADD-06 Social video

**Tag:** on request. Caption first, then the description (YouTube), then a link in the caption
to the original site. TikTok terms bar automated extraction; Instagram oEmbed is display-only
(TECH 3). Quantities are often missing when the recipe is only spoken (APPS 0).

### RC-ADD-07 Import Paprika / Mela files

**Tag:** on request; proposal to make it core now (Paprika 4 went subscription 2026-11-13; users
are leaving with `.paprikarecipes` exports). A file picker in "…" → "Import Recipes". Paprika:
zip of gzipped JSON (`DecompressionStream('gzip')`, a small zip reader); Mela: JSON. Ingredients
and directions are newline text: split and parse. Photos (base64) to `putFile`. Result:
"Imported 248".

**Tests.** A 3-recipe `.paprikarecipes` fixture imports 3 with photos; importing it again
imports 0 ("Up to date"), matched on Paprika `uid`.

### RC-ADD-08 Duplicate check

**Tag:** core. Saving a recipe whose `source.url` or title matches one already kept asks:
"Already Saved" / "Open It" / "Save Copy".
