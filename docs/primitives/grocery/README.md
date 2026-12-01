# Grocery list primitive

Classic Sidekicks round (founder, 2026-11-28; brief `docs/briefs/classic-sidekicks-2026-11-28.md`).
Everything an agent, or later the generator, needs to build a grocery list Sidekick without
researching the category again. Same shape as `docs/primitives/todo/`.

1. **Page blocks** (`blocks/`): every pattern from the research, tagged **core** or **on request**.
2. **Records** (`records.md`): `item:`, `list:`, `aisle:`, `known:`, `taken:`, `settings:self`,
   `widget:list`, and the hand-off from the recipes Sidekick (`grocery-add:`, section 5, agreed
   with the recipes agent 2026-11-28).
3. **Recipe** (`recipe.md`): the first-version picks, the Basic preset, agent tools, widget
   blueprint, build order.
4. **Completeness** (`checklist.md`).
5. **Make it yours**: every variation is a field of `settings:self`, changed on the page.

Prototype (clickable, every option live): `docs/mockups/grocery-2026-11-28.html`.
Research: midas-intel `docs/research/grocery/` (`ANALYSIS.md`, `apps-love-hate.md`,
`sharing-and-recipe-import.md`). Reddit was not readable in this round (see ANALYSIS gap).
Shell gaps (briefs, not built): `shell/widget-sort.md`; cross-Sidekick read is the shared brief
`~/Desktop/Midas/midas-worktrees/daily-progress/docs/primitives/daily-progress/shell/cross-sidekick-read.md`.

## Block index

| File | IDs | Patterns |
|---|---|---|
| `blocks/add.md` | GR-ADD | 01 bar or +, 02 amount from words, 03 suggestions / Buy Again, 04 several at once, 05 merge |
| `blocks/list.md` | GR-LIST, GR-ROW | grouping, learned aisles, aisle order, empty; amount, recipe tag, note, who added |
| `blocks/cart.md` | GR-CART, GR-GEST | where ticked goes, Undo, Clear Cart, sound; swipes, long press, drag |
| `blocks/item.md` | GR-ITEM | item card, photo, price |
| `blocks/recipes.md` | GR-RCP | take on open, choose list, remove a recipe's items, staples, pantry |
| `blocks/more.md` | GR-LISTS, GR-SHARE | several lists, stores; shared list, who added, Shopping Now, last updated |
| `blocks/look.md` | GR-LOOK, GR-SET | look, theme, accent, text size; Make It Yours, presets, first open, import |
| `blocks/outside.md` | GR-OUT | widget, voice through jess, location, Watch, notifications |

## Founder picks (2026-11-28)

"Let's keep it simple. Let's go with cook for the preset and go with paper. The scroller should not
be very offputting. It has to be integrated. … The groceries, you can go and build. … repeat items
… is something you can add."

- Start: the **Cook** preset with the **Paper** look (group by recipe, recipe tags on, amount
  before the name, paper look). Every other option stays in Make It Yours.
- The list's scrollbar blends in: the page scrolls as one, with iOS's own indicator; no boxed
  scroll area.
- Widget kept (founder: "if the user wants, he can put it right").
- **Repeat items** added (GR-ITEM-04, `records.md` 1 `repeat`, `waiting`, `backOn`).
- Build approved. Not deployed.

## Status

Built 2026-11-28 on `agent/grocery`, not deployed: `sidekicks/grocery/` (page, manifest, tools),
repair agent `runner/agents/grocery.md`, tests `backend/test/grocery-{logic,tools,widget,handoff-read,handoff-shell-op}.test.ts`
and `runner-grocery-prompt.test.ts`. Open items: `docs/concerns/2026-11-29-grocery.md`.

Waiting on others:
- Recipes hand-off: the page POSTs `{ op: "read", type: "recipes.groceryAdd" }`; an app without it answers `ok: false`
  (shared cross-Sidekick read brief; not built).
- Sharing: server built on `agent/sharing` (`docs/SHARING.md`, shared keys `~<spaceId>/<key>`);
  the shell side (pull of spaces, invite sheet, links) is not built. The page does not share yet.
