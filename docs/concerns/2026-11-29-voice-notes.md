# Voice Notes: open items (2026-11-29)

Branch `agent/voice-notes`, worktree `~/Desktop/Midas/midas-worktrees/voice-notes`. Device checks
and the signed-build block are in `docs/primitives/voice-notes/shell/BUILT.md` ("Needs a real
iPhone", "Not done").

1. **Waiting for the lead's merge.** `agent/voice-notes` was fast-forwarded to
   `agent/test-build-47-classic` 690f5a8, then got 991615a: the repair agent
   (`runner/agents/voice-notes.md`, the `voice-notes` entry in `runner/lib/prompt.mjs`, intel names
   in `runner/lib/intel.mjs`, a runner prompt test). Reported to the lead (midas-5d) 2026-11-29.
   Not merged to main. The lead merges.
2. **Suite on 991615a.** tsc clean, test guard 42 OK, backend 2464/2464, shell 1602 with 0
   failures, midas-intel 31 OK.
3. **Simulators vanished during a test run.** On 2026-11-29 the first full run failed in the shell
   step with "No matching device (E8B96D0C-…)"; `~/Library/Developer/CoreSimulator/Devices` held
   only `device_set.plist`. `scripts/sim.sh` re-created the pool sims and the rerun passed. Cause
   unknown (another session or cleanup deleting simulators). For the lead: check whether a
   cleanup deletes the pool sims.
4. **Founder: Midas Test build on the iPhone.** Run the "Midas Test" scheme from Xcode, then the
   "Needs a real iPhone" list in `docs/primitives/voice-notes/shell/BUILT.md`.
