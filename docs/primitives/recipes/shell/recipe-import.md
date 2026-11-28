# Brief: recipe import service (backend) — not built

For RC-ADD-01, 02, 04 (and 06 on request). Written 2026-11-28. Not approved to build.

## Problem

A Sidekick page has no outside fetch (CSP pins `connect-src` to the platform origin) and no LLM.
Importing a recipe from a link needs both: fetch the page, read schema.org JSON-LD, fall back to
an LLM on the page text; and the photo stored in R2. PRODUCT.md 5 (2026-10-07): outside APIs go
through Midas (backend proxy, keys on the server, declared domains, bodies never logged or
stored).

## Shape

1. The page writes `request:<id>` `{ kind: "recipe.import-url", url, status: "pending" }`
   (also `recipe.import-text` `{ text }`, `recipe.import-photo` `{ file }`).
2. The backend sees the request on sync (or the shell forwards it: lead to pick the existing
   path closest to `jess-requests.ts`), and:
   - fetches the URL with a browser User-Agent; reads JSON-LD `@type: Recipe` (also inside
     `@graph`), then Microdata; maps `name`, `image`, `recipeYield`, `prepTime`/`cookTime`/
     `totalTime` (ISO 8601 durations → minutes), `recipeIngredient` (lines as written),
     `recipeInstructions` (HowToStep / HowToSection → steps with `section`), `url`;
   - none found, or blocked (403, challenge page): an LLM on the visible text (Readability-style
     extraction first) with a strict schema; `failed` `blocked` when nothing was fetched;
   - downloads the main image into R2 (`midas-files`) for that user → `file:<id>`;
   - writes `result` (the recipe draft in `recipes.recipe` shape, without `$type`) and
     `status: "done"`, or `status: "failed"` with `reason` (`blocked`, `no-recipe`, `too-large`).
3. Never stores the fetched page; logs only the host and the outcome.

Bot-blocked sites (TECH.md 1.4): the fallback is the person pasting text (RC-ADD-02), or later the
share extension sending the page's own text from Safari (`share-to-sidekick.md`). Cloudflare
Browser Run is the paid option (10 h/month on Workers Paid, then $0.09/h) [cost: lead].

## Cost

One LLM call only when JSON-LD is missing; a vision call per photo (on request). Founder sets the
model and a per-user daily cap.

## Tests

JSON-LD fixture (with `@graph`, HowToSection) → draft matches; 403 → `failed blocked`; no recipe
on page → `failed no-recipe`; image saved to R2 and referenced; body not logged.
