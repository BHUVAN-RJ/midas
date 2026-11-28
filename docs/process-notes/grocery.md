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
