# reminder-queue (staging round, 2026-12-19)

Brief: `docs/briefs/staging-round-2026-12-19.md` section 4. Design: `docs/NOTIFICATIONS.md` 6.7.

## What existed before

Nothing server-side for reminders: `push.ts` / `apns.ts` sent Make events, alerts and the silent
sync push; one daily cron (`0 15 * * *`). NOTIFICATIONS.md 7 listed "server push for anything past
the phone's booking window" as deferred (2026-10-07). No branch had started it.

## Built

- Backend: `reminder-schedule.ts` (port of `ReminderSchedule.swift`), `reminder-queue.ts` (report
  route, minute cron, sends), migration `0026_reminder_queue.sql`, cron dispatch in `index.ts`.
- Extra scope from the lead (2026-12-19): server-side Face ID lock, shape agreed with
  platform-shell: `sidekick-locks.ts`, `0027_sidekick_locks.sql`, body dropped from locked pushes
  (reminder queue, space notices), connector describe/run refused.
- Shell: `ReminderServerQueue.swift` (report + server sends), hooked into `NotificationEngine`
  and `ShellServices`.

## Defaults picked (no founder question)

- **No duplicate rule:** the phone reports every booking iOS holds; the server sends only an
  identifier the phone did not report, never for a reminder with a `repeating` booking, and only
  for people whose phone has reported (older shells get nothing from the server).
- **Fired bookings stay counted 2 days** in the stored report, so a report sent after a booking
  fired cannot make it look unbooked.
- **10-minute staleness:** a due moment older than 10 minutes when the cron sees it is left to the
  phone's missed notice. Only the latest occurrence per run (one notice, like missed).
- **v1 server scope:** one-time, repeats, item snooze. Left to the phone: early alerts, hourly
  times, `listen` reminders, `snoozes` entries, Alarms.
- **Phone's missed notice:** the engine asks the server (once a minute, 3 s timeout, a failure
  waits a minute) what it delivered and moves its ledger past those occurrences.
- **End-of-run report** is sent in a detached task so a banner or background push never waits on
  the network.
- **Locked space notice** text: "New activity" (a space notice has no title to keep).
- **Locked reminder push:** title + Sidekick name, no body (as agreed with platform-shell).
- **Rows not removed:** unlock sets `locked = 0` (Worker never deletes).

## Left / for the lead

- `wrangler.jsonc`: cron `* * * * *` added by the lead on agent/staging-round (62d084a). Without
  it nothing sends.
- Account deletion (lead, 2026-12-19): Delete Account and the stale-guest discard now delete the
  person's rows in `reminder_phone_reports`, `reminder_queue`, `reminder_pushes`, `sidekick_locks`
  (df71816), counted in the preview and the check. `ACCOUNT_DELETION_DELETES` and the deletion
  tests updated through test-guardian (founder rule 2026-11-02; plan additions 2026-12-18/19).
- Real APNs from a Worker (HTTP/2) still unproven on staging (apns.ts risk note).
- Backend suite: `runner-cancel.test.ts` and the WebKit shield tests failed once under load
  (other agents running suites); on rerun the full suite passed 3779/3779.
