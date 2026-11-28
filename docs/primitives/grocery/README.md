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

## Status

Docs and a prototype, 2026-11-28. Building waits for the founder's go.
