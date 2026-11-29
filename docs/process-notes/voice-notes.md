# Process notes: voice-notes (classic Sidekicks round, 2026-11-28)

What worked, what did not, what took long, what to change. Feeds the `create-sidekick` skill.

## Timeline

1. Read the brief, then started three Opus research agents **before** reading the step 1 docs, so
   they ran while I read: apps and patterns (4 min), recording in WKWebView (6 min), users
   love/hate (13 min, longest).
2. ANALYSIS.md, then the primitive (README, records, recipe, checklist, 6 blocks, 4 shell briefs),
   then the prototype, then a jsdom smoke test (22 checks).

## What worked

- **A technical research agent per Sidekick that touches the device** (mic, camera, files). It read
  the shell code and found two blockers no category research would: the page CSP has no
  `media-src` (saved audio cannot play today) and Sidekick web views have no `uiDelegate`
  (WebKit re-prompts for the mic). Make this a standard third agent: "what does this Sidekick
  need from the shell, checked against the shell code".
- Asking research agents for **counts** (pattern × app matrix, quote counts per theme) made the
  core / on-request split mechanical instead of taste.
- Framing the one real fork (page records vs shell records) as two ✓/✕ cards in the prototype, with
  "Lock Phone", "Phone Call", "Leave Page" buttons that show the difference live.
- Real recording in the prototype (getUserMedia + MediaRecorder, browser speech recognition when
  present, simulated fallback).
- A headless smoke test of the prototype (jsdom in /tmp) caught nothing this time but is cheap.

## What did not

- Reddit was unreachable (fetch refuses reddit.com; the Reddit MCP runs through BrowserOS neo,
  which was down). The love/hate file has no Reddit quotes. The skill should check the Reddit
  MCP is up before starting user research, or tell the founder.
- The To-Do primitive's block format is long (≈ 400–600 lines per block). For a simpler Sidekick
  I kept the same fields (Tag, Variations, Default, States, Tests, Needs) but shorter; the skill
  should say block length scales with the Sidekick.
- Shared shell briefs: the lead's list arrived after I wrote mine. The skill should make "check
  the shared shell brief list" step 4's first line.

## What took long

- The user love/hate agent (13 min, 85 tool calls).
- The prototype (one ~1,300-line file).

## What I would change

- Step 2 gets three standard agents: apps/patterns, users love/hate, shell needs (code + web).
- Step 3 output: a ✓ / ○ / ✕ tile grid (in, on request, removed hate) on the prototype page itself.
- Step 5: a smoke test file next to the prototype, run before saying ready.
