# Process notes: grocery (classic Sidekicks round, 2026-11-28)

For the `create-sidekick` skill. What worked, what did not, what took long.

## Step 1: read first
- `docs/primitives/` is uncommitted on main: not in the worktree. Read by absolute path, as the brief says.
- `docs/PRODUCT.md` is 1,484 lines. Sections 3 (scope) and 5 (architecture) held the constraint that
  shaped the cross-Sidekick record: "the owning Sidekick is the only writer of its record types".
  The skill should name these two sections, not "sections 1-5".
- Manifest `reads` is declared (`backend/src/sidekicks.ts`) but no grant is enforced anywhere.
  Any Sidekick that links to another hits this; the skill should say so up front.

## Cross-agent record shape
- Settled in about 3 messages with the recipes agent through the lead's default (option A: sender
  writes hand-off records in its own namespace, receiver reads and marks them taken in its own).
  Worked well because the lead sent the four concrete questions. Skill: when two Sidekicks link,
  the lead sends both agents the same question list on day one.

## Step 2: research
- One Opus agent for love/hate + sharing + recipe import.
- Reddit unreadable this round: reddit.com blocked for fetch and search, the Reddit connector
  (BrowserOS neo) not connected, MacRumors 403. App Store review feed (public RSS/JSON) and HN
  carried the quotes. Skill: check the Reddit connector is up before spawning researchers, or tell
  them to start from the App Store review feed.
- One agent covering love/hate, sharing and recipe import took ~14 min and was enough for a
  narrow category. Two would only help for a wide category (to-do needed four).

## Step 3-4: pick and primitive
- Writing records first (because recipes needed them) made the blocks faster: every block's
  Data line pointed at a field already settled.
- Fewer, denser block files than To-Do (8 files, about 45 patterns). Enough for a narrow Sidekick.
- Shared shell briefs (cross-read, keep-awake, share-to-sidekick) came from other agents through
  the lead mid-round. Skill: the round brief lists shared shell briefs and owners up front.

## Step 5: prototype
- No browser on the laptop (no Chrome, no Playwright). Two things worked:
  1. `docs/primitives/grocery/prototype-check.js`: runs the page's script in node with a tiny DOM
     stub; 29 checks on parsing, merge, recipe hand-off, undo, learned aisles, escaping, and every
     pick/sheet running without error.
  2. A 40-line Swift WKWebView snapshot tool (`takeSnapshot`) for PNGs. Gotcha: CSS transitions
     do not advance off-window, so set `transition: none` before the snapshot.
  Skill: ship both as round tools so every agent can check its prototype the same way.
- Keep the prototype's logic in plain named functions over records, so the check script can call
  them directly; the Sidekick build can lift them as-is.
- Bug the founder hit (2026-11-28): pick rows did nothing. `esc()` built on `div.innerHTML` does
  not escape quotes, so `data-value="${esc(JSON.stringify('dark'))}"` broke the attribute and
  `JSON.parse('')` threw on every text option. My checks called functions directly and never
  clicked. Fix: escape `"` and `'`; check now clicks all 48 pick buttons in WKWebView and compares
  the setting. Skill: prototype checks must dispatch real clicks on every pick, not call handlers.
