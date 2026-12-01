# Look and Make It Yours (RC-LOOK)

Sources: USERS.md 1.3 (L3 simple), 1.4; to-do primitive TD-LOOK and TD-SET as the pattern.
Written 2026-11-28.

| ID | Name | Tag | Default |
|---|---|---|---|
| RC-LOOK-01 | Look | core | Clean |
| RC-LOOK-02 | Light / dark | core | Auto |
| RC-LOOK-03 | Text size | core | M |
| RC-LOOK-04 | Make It Yours panel and presets | core | Basic |

### RC-LOOK-01 Look

**Variations:**
- **Clean** (Mela): white `#FFFFFF`, ink `#1C1C1E`, accent tomato `#E8553D`, SF Pro, hairlines.
- **Cookbook** (Paprika's paper, recipe cards): warm paper `#FBF7F0`, ink `#2B2118`, titles in
  New York / Georgia serif, accent `#B5532A`, cards home.
- **Kitchen** (dark, for a phone by the stove): `#121212`, ink `#F5F5F5`, accent `#FF8A65`,
  text one size up, cook view at 28 pt.

Tokens as CSS custom properties per look, light and dark each.

### RC-LOOK-02 Light / dark

auto / light / dark. Kitchen is dark in both.

### RC-LOOK-03 Text size

S, M, L, XL; the cook view scales with it (24 pt at M, 32 pt at XL). R17.

### RC-LOOK-04 Make It Yours panel and presets

Quiet "…" top right → "Make It Yours": rows per field of `settings:self` (records.md 4), each a
segmented control; presets Basic, Cookbook, Kitchen set only look fields. Saved at once. Also in
"…": "Trash", "Export All", "How Recipes Works", "Add Widget" (the "?" menu rule, PRODUCT
2026-11-02).

**Tests.** Kitchen preset leaves `cookView`, `timers`, `groceryTick` as they were.
