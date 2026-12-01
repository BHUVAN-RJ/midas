# Completeness checklist: grocery list primitive

What a complete grocery Sidekick must handle, from midas-intel `docs/research/grocery/ANALYSIS.md`
(L = love, H = hate). Written 2026-11-28.

| # | Item | From | Blocks | Proved in the prototype |
|---|---|---|---|---|
| C1 | Adding never waits; the row shows at once | H1, L3 | GR-ADD-01 | yes |
| C2 | Nothing lost by a tap: tick goes to a visible cart, delete has Undo with the name | H2 | GR-CART-01, 02 | yes |
| C3 | No duplicates: same thing twice merges; cart match comes back | H2 | GR-ADD-05 | yes |
| C4 | Keyboard stays up for the next item | L3 | GR-ADD-01 | yes |
| C5 | Amounts read from words; "2% milk", "7up" stay names | — | GR-ADD-02 | yes |
| C6 | Units: same family summed, count/weight/volume never mixed | research 5.2 | records 1 | yes |
| C7 | Aisle wrong → one tap to fix, remembered | H5, L2 | GR-LIST-02 | yes |
| C8 | Own walk order | L2 | GR-LIST-03 | yes |
| C9 | Buy Again; a suggestion never adds itself | L3, H2 | GR-ADD-03 | yes |
| C10 | Recipe items: tagged, merged, removable; never added twice | L6 | GR-RCP-01, 03 | yes (stand-in hand-off) |
| C11 | No ads, no paywall, no account, no icon grid | H3, H4, H7, H8 | — | yes |
| C12 | Text big enough to read in an aisle | — | GR-LOOK-04 | yes |
| C13 | Dark mode | — | GR-LOOK-02 | yes |
| C14 | Names shown as text, never run | — | GR-ROW | yes (escaped) |
| C15 | Widget: what is left, tick from Home Screen | L5 (widgets) | GR-OUT-01 | preview only |
| C16 | Add by voice without the app's name | L4, H6 | GR-OUT-02 | — (jess) |
| C17 | Shared: who added, last updated when behind | L1, H1 | GR-SHARE | simulated |
| C18 | Survives reload | — | records | yes (stand-in store) |
