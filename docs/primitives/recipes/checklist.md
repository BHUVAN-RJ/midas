# Completeness checklist: recipe book primitive

What a complete recipe book must handle, from midas-intel `docs/research/recipes/` (ANALYSIS
L1-L5 loves, H1-H6 hates; USERS.md; TECH.md). Each block's **Edge cases** line names the items
it covers; its **Tests** line proves them. Written 2026-11-28.

| # | Item | Source | Blocks | Proved in the prototype |
|---|---|---|---|---|
| R1 | A link import keeps only the recipe: title, photo, servings, times, ingredients, steps, source | L1 | RC-ADD-01 | sample link imports |
| R2 | A failed import says what failed and offers paste text; nothing half-saved | H4 | RC-ADD-01, 02 | "blocked" sample link |
| R3 | The original ingredient line is always kept and editable | H4, TECH 4 | RC-REC-05 | edit line, parse updates |
| R4 | Unicode fractions, mixed numbers, ranges, "to taste", "1 (14 oz) can" parse right | TECH 4 | parser | parser cases |
| R5 | Scaling: never scales "to taste"/"pinch"; counts round to ½; ranges scale both ends | TECH 4 | RC-REC-02 | ×2 and ×½ |
| R6 | Units: as written by default; metric/US only converts volume↔volume and weight↔weight | H4 | RC-REC-03 | metric switch |
| R7 | No cap on recipes; no paywall inside the Sidekick | H1 | all | — |
| R8 | Nothing is lost: delete goes to Trash for 30 days with Undo; Export All gives every recipe | H2 | RC-REC-07, RC-OUT-03 | delete, undo |
| R9 | The recipes cooked most are at the top; search finds by ingredient | H6, minimal user | RC-LIB-02, 03 | cooked order; "garlic" finds |
| R10 | Cook view: screen stays on, cross off, one step large, amounts inside the step | L4 | RC-COOK | cook view |
| R11 | A tapped time starts a timer that rings with the page closed | L4, TECH 6 | RC-COOK-03 | timer writes `reminder:` |
| R12 | Add to Groceries: one tap, all ticked, staples unticked, scaled amounts, says what was sent | L5, USERS 3 | RC-GROC | sheet, toast, record |
| R13 | Re-adding the same recipe is never a silent no-op | USERS 3 (Paprika 4) | RC-GROC-04 | add twice |
| R14 | No meal planner, pantry, macros or feed on first open | H3 | RC-LIB-07 | first open |
| R15 | Titles and lines shown as text, never run | platform | all | HTML escaped |
| R16 | A recipe over 64 KB is refused with a clear message (rare: very long text) | PRODUCT 5 | records | — |
| R17 | Text size up to XL and dark look readable at arm's length by the stove | L4 | RC-LOOK | Kitchen preset |
| R18 | Gestures never start within 20 pt of the left edge (shell back swipe) | platform | RC-COOK-01 | — |

Open gaps for the founder: outside fetch for link import (backend brief), keep-awake (shell
brief), share sheet (shell brief, on request), widget plain `records:` source (check), cross-Sidekick
read (shared brief, daily-progress).
