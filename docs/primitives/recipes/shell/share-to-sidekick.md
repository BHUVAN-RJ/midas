# Brief: share to a Sidekick (shell share extension) — not built, on request

For RC-ADD-05 (and RC-ADD-06). Generic: any Sidekick that takes a link or text from another app
(recipes from Safari, a grocery item from Notes, a voice note's text). Written 2026-11-28. Not
approved to build.

## Problem

Saving from Safari's share sheet is table stakes for recipe apps (APPS.md 3). Midas has no share
extension (only `MidasWidgets`).

## Shape

- A share extension "Midas" accepting URL and text (and, from Safari, the page's text through a
  JavaScript preprocessing file, so bot-blocked recipe sites still import: TECH.md 1.4).
- Sheet: the person's Sidekicks that declare `accepts: ["url", "text"]` in their manifest, last
  used first; tap one → the extension writes `share:<id>` `{ url?, text?, pageText?, from }` into
  that Sidekick's records and closes ("Saved to Recipes").
- The Sidekick reads `share:` on open and handles it (recipes: starts an import), then deletes it.

## Open

TikTok/Instagram share payload: URL only or caption too (device test, TECH.md open item 3).
Guideline 4.7 review note wording.

## Tests

URL from Safari lands as `share:` in the chosen Sidekick only; a Sidekick without `accepts` is
not listed; text over 64 KB is cut with a note.
