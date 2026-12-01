# Concerns: disk clean-up of worktrees (2026-11-22)

On 2026-11-22 the founder asked to free disk space (11 GB free of 228 GB). A side session (not the
lead) removed 27 worktrees under `~/Desktop/Midas/midas-worktrees/` and the old
`/private/tmp/dictclean/base93` worktree. Before removing, every worktree was checked: no unpushed
commits, no uncommitted files (other than `backend/node_modules` and a local copy of
`scripts/sim.sh`), no process running in it. The branches still exist locally and on GitHub; only the
folders are gone. Free space went to 18 GB.

## Open

- **16 handoff notes now live only on pushed branches, not on `main`.** Each of these branches had
  one unpushed `Handoff:` commit (concerns or brief text). They were pushed to `origin` on
  2026-11-22 so the worktrees could be removed. None of that text is in `origin/main`:
  `agent/account-deletion`, `agent/account-recovery`, `agent/ai-consent`, `agent/build22-feedback`,
  `agent/build22-sweep`, `agent/docs-sync`, `agent/handoff-todo-typed-text`,
  `handoff/widget-rule-2026-11-22`, `agent/home-page`, `agent/money-icon`,
  `agent/onboarding-design`, `agent/signup-sidekicks`, `agent/small-fixes`, `agent/soundboard`,
  `agent/handoff-2026-11-05`, `agent/todo-widget`.
  Why it matters: open items in those notes are invisible to anyone reading `main`.
  Who: the lead session reads each branch's last commit and merges what is still true.
- **`agent/soundboard` (Sounds Sidekick, live) is pushed but not merged into `main`.**
  Who: the lead session.
- **The `~/Desktop/Midas/midas` checkout is stale and holds uncommitted work.** On 2026-11-22 it was
  1 commit ahead (`6bc549b`, not pushed) and 167 behind `origin/main`, with 9 modified files
  (`CLAUDE.md`, `docs/CONCERNS.md`, `docs/ENHANCEMENTS.md`, `docs/PARALLEL-AGENTS.md`,
  `docs/PRODUCT.md`, two old briefs, `docs/briefs/public-testflight-prep.md`,
  `runner/lib/prompt.mjs`) and 26 untracked files (To-Do Sidekick files, To-Do tests, mockups,
  `scripts/sim.sh`, two guard tests). Not touched by the clean-up.
  Who: the lead session decides what to keep before this checkout is updated.
- **Simulators use 26 GB.** The only runtime left is iOS 27.0, and nothing was unavailable for
  `xcrun simctl delete unavailable` to remove. Midas Sim 1 is 17 GB and Midas Sim 2 is 8.4 GB, filled
  by data from earlier runs. Erasing them (`xcrun simctl erase <id>` while each is shut down) keeps
  the names and IDs that `scripts/sim.sh` uses and frees about 23 GB. It also wipes sign-ins and
  data inside the simulators. Waiting on the founder's yes. Before erasing either one, check that no session
  holds it (`scripts/sim.sh status`), per CLAUDE.md "Simulators". On 2026-11-22 Sim 1 was booted
  and Sim 2 was shut down.
- **Xcode DerivedData uses 3 GB.** It is a build cache, so it is safe to clear when no build is
  running.
- **Worktrees left in place** because they were in use, had uncommitted work, or appeared during the
  clean-up: `merge-lanes` (switched to `merge/question-opens` during the clean-up),
  `settings-everywhere` (14 uncommitted files), `repair-publish-first`, `test-build-42`,
  `repair-askback-vague`, `repair-cancel-x`.
