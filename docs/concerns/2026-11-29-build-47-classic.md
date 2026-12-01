# Build 47 classic: open items (2026-11-29)

Left open by `agent/test-build-47-classic` (pushed at 991615a, all suites green: test guard 42,
backend 2464, shell 1602, midas-intel 31, tsc clean). Brief: `docs/briefs/build-47-classic.md`.
Pick up: the lead (midas-5d), unless a line says otherwise.

1. **Invite links need a phone try.** The two `applinks:` lines are in both entitlements files
   (founder OK 2026-11-29). Try: Midas Test on the phone, tap an invite in iMessage, Midas should
   open on the join screen. Founder.
2. **Staging deploy waits on the founder's go.** Sharing migration (plus guest signups if not
   applied), server, Alarm / Split Bills / Voice Notes pages, runner. `docs/DEPLOY.md` says deploy
   from `main` only, so this branch is not deployed as is. Steps are in the report sent to
   midas-5d.
3. **Two migrations numbered 0017:** `backend/migrations/0017_repair_cancel.sql` (build-47 base)
   and `0017_spaces.sql` (sharing). Both apply; rename the sharing one before `main`. Done
   2026-11-30 on `agent/platform-fixes`: now `0021_spaces.sql`; staging's one-off step is in
   `docs/DEPLOY.md` 3.1.
4. **Request kinds not listed by the shell.** `ShellRequests.supportedKinds`
   (`shell/Midas/HomeScreenWidgetSheet.swift:19`) lists reminders import, home-screen widget and
   Voice Notes' kinds only. `space.invite` / `space.leave` / `space.report` / `space.remove`
   (sharing, split-bills) and `open.link` (split-bills) are handled but not listed, so a page
   asking `{ op: "shell" }` does not see them. Adding them changes the HomeScreenWidgetSheetTests
   pin: product call first, then test-guardian with the dated decision. Founder approved
   2026-11-30; added on `agent/platform-fixes`. The HomeScreenWidgetSheetTests pin still needs
   test-guardian.
5. **Joiner fix never shown failing.** `VoiceNoteRestartWordsTests` covers the fix in
   `shell/Midas/VoiceTranscriber.swift` (fresh joiner per recognition). Both runs with the fix
   removed hung the simulator and were killed, so the test was not seen failing without the fix.
   Retry once on a free simulator with a time limit.
6. **Voice Notes repair agent** added later at 991615a (`runner/agents/voice-notes.md`, prompt.mjs,
   intel.mjs, new prompt test). The report to midas-5d before it said Voice Notes had none;
   if the lead has not heard, tell them it is now there.
