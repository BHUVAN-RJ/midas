# Lists, stores, sharing (GR-LISTS, GR-SHARE): all on request

Research: `ANALYSIS.md` L1, L2, H1, H8; `sharing-and-recipe-import.md` section 4.

| ID | Name | Tag | Needs |
|---|---|---|---|
| GR-LISTS-01 | Several lists (Costco, Trader Joe's) | on request | page alone |
| GR-LISTS-02 | Stores, each with its own aisle order | on request | page alone |
| GR-SHARE-01 | Shared list, live | on request; the top love (L1) | build 2 sharing (`share.members`) |
| GR-SHARE-02 | Who added / ticked it | with sharing | `addedBy` (records) |
| GR-SHARE-03 | "Shopping Now" notice to the household | on request | server push (build 2) |
| GR-SHARE-04 | Last synced line when offline | with sharing | page alone |

### GR-LISTS-01 Several lists

`lists: several`: a title button "Groceries ▾" switches lists; "New List" at the end. Items carry
`list`. The widget shows the main list. Words: "New List", "Delete List?" / "Delete".

### GR-LISTS-02 Stores

`store:<id>` `{ name, aisles }`; a list names its store. AnyList stores, OurGroceries.

### GR-SHARE-01 Shared list

People protocol: one across Sidekicks, drafted by the split-bills agent (lead, 2026-11-28); GR-SHARE
follows it, no protocol of its own. Draft: split-bills worktree
`docs/primitives/split-bills/shell/people-protocol.md` (options A text / B group link / C personal
links). Grocery's answers sent 2026-11-28:
- shared prefixes `item:`, `list:`, `taken:`, `aisle:`; personal `settings:self`, `known:`;
- needs `by` (added), `doneBy` (ticked), `deletedBy` + `deletedAt` (soft delete, Bring! "neither of
  us knew who'd deleted it"), last-sync time from the SDK (not a record);
- open: whether a guest without Midas can tick and add (shopping needs both) or only view; two
  members adding the same item at once (merge on next open, or `store.claim` per name).

Midas sharing reaches named people by a universal link (build 2). Sync failing silently is the top
reason people leave (H1), so a shared list always shows when it last heard from the server once it
is more than 1 minute behind: "Updated 5 min ago" (GR-SHARE-04) [U]. Mixed iPhone/Android
households (Bring! quote) cannot be served: Midas is iPhone only.

### GR-SHARE-03 Shopping Now

SpreeSync's "shopping mode" notifies the household. A tick after 30 min of quiet writes one
`reminder:` for the others: "Sam Is Shopping" [U]. Needs push to other members (build 2).
