# Look (GR-LOOK) and Make It Yours (GR-SET)

Inside a Sidekick the brand palette of `docs/DESIGN.md` does not apply. Tokens as CSS custom
properties on `:root`: `--bg`, `--bg-raised`, `--ink`, `--ink-2`, `--ink-3`, `--line`, `--accent`,
`--danger`.

| ID | Name | Tag | Default |
|---|---|---|---|
| GR-LOOK-01 | Look | core (clean), on request (others) | `look: clean` |
| GR-LOOK-02 | Light / dark | core | `theme: auto` |
| GR-LOOK-03 | Accent | core | `#30A46C` |
| GR-LOOK-04 | Text size (big for the store aisle) | core | `textSize: m` |
| GR-SET-01 | Make It Yours panel | core | — |
| GR-SET-02 | Presets | core | Basic |
| GR-SET-03 | First open | core | empty list, focus in the bar |
| GR-SET-04 | Import Apple Reminders groceries | on request | shell request `import.apple-reminders` exists |

### GR-LOOK-01 Look

- `clean`: white, hairline rows, system font (Reminders, AnyList).
- `paper`: warm paper `#FBF8F1`, ruled lines, serif names (a notepad list) [U].
- `cards`: each aisle a rounded card on grey (OurGroceries, Bring! sections without icons).
No icon grid (H7 "big bulky icons").

### GR-LOOK-04 Text size

`s` 15, `m` 17, `l` 20, `xl` 24 pt names. The Store preset sets `xl`.

### GR-SET-01 Make It Yours

Opened from the "…" menu at the top right (quiet control, `docs/DESIGN.md` 1a), with "Clear
Cart", "Edit Aisles", "Add Widget", "How Groceries Works". Each field of `settings:self` is a row
of choices; saved at once.

### GR-SET-02 Presets

| Preset | Sets |
|---|---|
| Basic | every basic value (`records.md` 6) |
| Paper | look paper, qtyStyle after, tickSound pop |
| Store | textSize xl, doneGoes strike, clearCart trip, swipeLeft none (no deletes by a slip in the aisle) |
| Cook | group recipe, showSources true, qtyStyle before |

### GR-SET-03 First open

Empty list, "Nothing to Buy", focus in the bar. No tour, no account, no permission ask.
