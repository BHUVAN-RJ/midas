# Outside the page (GR-OUT)

| ID | Name | Tag | Needs |
|---|---|---|---|
| GR-OUT-01 | Widget | core | shell has it (`docs/WIDGETS.md`); one gap, `shell/widget-sort.md` |
| GR-OUT-02 | Add by voice through jess ("add milk") | core | agent tools (`recipe.md` 5) |
| GR-OUT-03 | Reminder at the store (location) | on request | shell lacks location; not briefed |
| GR-OUT-04 | Apple Watch | on request | none in Midas |
| GR-OUT-05 | Notifications | none by default | — (shared: GR-SHARE-03) |
| GR-OUT-06 | Keep the screen on while shopping (Store preset) | on request | shared shell brief: recipes worktree `docs/primitives/recipes/shell/keep-awake.md` |
| GR-OUT-07 | Share a list into Groceries (text from Messages or Notes → one item per line, GR-ADD-04) | on request | shared shell brief: recipes worktree `docs/primitives/recipes/shell/share-to-sidekick.md` |

### GR-OUT-01 Widget

Blueprint in `recipe.md` section 6. A widget tick writes `done: true` (WIDGETS.md "Taps"); the
page fills `doneAt` on open.

### GR-OUT-02 Voice

L4 "just 'Alexa, add milk'" and H6 (Siri needs the app's name): jess routes "add milk" by the
agent block's examples, no app name needed. `grocery.add` takes the item input of `records.md` 5.
