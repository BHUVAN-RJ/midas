# Notifications in Midas: how the system works and how a Sidekick uses it

State as of 2026-10-24 (notification levels and layout A, `docs/briefs/notification-levels.md`;
unified data rework 2026-10-15, midas-intel `docs/plans/2026-10-15-unified-data-v2.md`).
This is the reference for anyone building a Sidekick, by hand or with the generator, that needs to
notify its user. It is not specific to the reminders Sidekick: every Sidekick uses the same
mechanism and shares the same budget.

Since 2026-10-15 every record has a type: the Sidekick's `manifest.json` declares one JSON Schema
per key prefix under `types`, every record carries `$type`, and the shell and the server check a
write against that schema (one validator, `shell/sdk/record-schema.js`). The `reminder:` fields
below are what the engine reads; the Sidekick's own schema says what else the record holds.

What else iOS offers (subtitles, images, sounds, badges, buttons, Time Sensitive, Live
Activities, AlarmKit alarms, widgets, controls), with each option's status in Midas, limits,
mockups and sources: midas-intel `docs/research/ios-notifications-reference.md` (checked
2026-10-09 against iOS 26 and 27). Nothing there is decided for Midas until the founder says so.

## 1. The short version

A Sidekick never schedules a notification. It writes a record:

```js
await store.set('reminder:dentist', {
  at: '2026-10-12T16:30:00.000Z',
  title: 'Dentist',
  notes: 'Bring the insurance card',
});
```

The Midas shell sees the record and makes sure iOS notifies the user at that moment. Editing the
record moves the notification; deleting it cancels it. The user's taps on the notification
(Done, Snooze) are written back into the same record.

## 2. Why it works this way

- **No bridge (guideline 4.7.2).** A Sidekick is an HTML/JS page in a WKWebView with no native
  API: no script message handlers, no injected scripts. Native features are reached by *request
  records* that the shell reads and acts on.
- **iOS fires notifications, not the app.** iOS suspends apps in the background, so a
  notification must be booked with iOS ahead of time.
- **iOS keeps at most 64 scheduled notifications per app** and silently drops the rest. Midas is
  one app, so **all Sidekicks share those 64.** A user will have more than 64 upcoming
  reminders, so Midas keeps its own unlimited queue and books only the soonest batch with iOS
  (decided 2026-10-07).
- **Offline first.** Sidekicks must work without a connection (decided 2026-10-08), so records
  live on the phone and the whole system runs on the phone.
- **Permission belongs to the shell.** It is asked once, for Midas, never by a Sidekick.

## 3. The pieces

```
Sidekick page (sidekick://<id>/)
   │  fetch POST  sidekick://<id>/_midas/store      (plain fetch, same origin)
   ▼
SidekickSchemeHandler ──► SidekickStoreChannel ──► LocalRecordStore (JSON file on the phone)
                              │ validates reminder:                 │ change observer
                              ▼                                     ▼
                         400 + reason                     NotificationEngine
                                                            │ ReminderPlanner (pure)
                                                            ▼
                                                  UNUserNotificationCenter (iOS)
```

| Piece | File | Job |
|---|---|---|
| Local channel | `shell/Midas/SidekickStoreChannel.swift`, `SidekickSchemeHandler.swift` | Answers `POST sidekick://<id>/_midas/store`. The Sidekick id comes from the origin, never the body. |
| CSP | `shell/Midas/SidekickContentSecurityPolicy.swift` | `connect-src` allows the platform origin and the Sidekick's **own** origin only, so a Sidekick cannot reach another Sidekick's store. |
| Local store | `shell/Midas/LocalRecordStore.swift` | Records per Sidekick, saved as `Application Support/midas-local-records.json`. |
| Record format | `shell/Midas/ReminderRecord.swift` | Parses `reminder:` records for the engine; the shell's own check (`at`, when present, is a date; `title` non-empty; a well-formed `repeat`). |
| Expansion | `shell/Midas/ReminderExpansion.swift` | Turns one record into every notification it stands for: its own time, its hourly times (`everyHours`), its early alerts (`alerts`), under the ids `<id>@HHMM` and `<id>~<rule>`. |
| Writer | `shell/Midas/RecordWriter.swift` | The one way the shell changes a record: read, merge the patch (RFC 7396), check the type, write. `ReminderChange` holds the Done and Snooze patches every writer uses. |
| Calendar math | `shell/Midas/ReminderSchedule.swift` | Occurrences of repeats; which repeats iOS can repeat by itself. |
| Planner | `shell/Midas/ReminderPlanner.swift` | Pure: from all reminders and the time, decides what iOS should hold. |
| Engine | `shell/Midas/NotificationEngine.swift` | Runs the planner, applies only the difference to iOS, remembers state in `Application Support/midas-notification-engine.json`. |
| iOS adapter | `shell/Midas/NotificationBooking.swift` | Content (title, subtitle, body, level), triggers, permission, buttons. |
| Alarm adapter | `shell/Midas/AlarmBooking.swift` | AlarmKit (iOS 26 and later): permission, alarms, Stop and Snooze, alarm ids. |
| Alarm buttons and countdown card | `shell/Shared/AlarmReminderShared.swift`, `shell/MidasWidgets/AlarmCountdownActivity.swift` | Snooze, Done and Stop intents (run in the app); the L7 Live Activity. |
| Buttons | `shell/Midas/ReminderActions.swift` | Done and Snooze, and how each changes the record. |
| Launch, delegate, background refresh, tap to open | `shell/Midas/ShellServices.swift`, `MidasApp.swift` | Wiring. |
| Sidekick helper | `shell/sdk/midas-store.js` | `store.set / get / query / delete` for the Sidekick to paste in. |

## 4. Using it from a Sidekick

### 4.1 Add the helper

Paste `shell/sdk/midas-store.js` into the Sidekick's inline script. Its hash goes into the deploy
like any other script (CSP `script-src`). It defines a global `store`:

| Call | Returns |
|---|---|
| `await store.set(key, value)` | nothing; rejects with the reason if the value does not fit its type (or the shell's reminder check) |
| `await store.get(key)` | the value, or `null` |
| `await store.update(key, patch)` | the record as stored after a JSON Merge Patch (a field set to `null` is removed, an object merged, anything else replaced) |
| `await store.query(prefix)` | `[{ key, value }]`, sorted by key |
| `await store.delete(key)` | nothing |
| `await store.putFile(blob)` | `"file:<id>"`, to put in a record (up to 20 MB; the shell sends the file before the record) |
| `await store.fileUrl(ref)` | a `blob:` URL for the file's bytes (`img-src blob:` is allowed) |

The store is for all of a Sidekick's data, not just notifications. Each Sidekick sees only its
own records. Keys are `type:id`; one type per prefix, declared in the manifest's `types`. A record
holds at most 64 KB; a `data:` URL that pushes a record over the limit is moved to a file by the
shell and the field keeps the reference. Leave a field out instead of writing `null`.

### 4.2 The `reminder:` record

Key: `reminder:<id>`, where `<id>` is anything stable the Sidekick chooses. One record is one
notification, or one repeating series of notifications.

| Field | Type | Required | Meaning |
|---|---|---|---|
| `$type` | string | stamped by the shell | The record's type from the manifest (`reminders.item`, `care.item`). |
| `at` | ISO 8601 string with an offset (as `Date.toISOString()` gives) | no | When it fires. For a repeat, the first occurrence. Without `at` the record is an undated item and notifies nobody. |
| `title` | non-empty string | yes | Notification title. |
| `notes` | string | no | Notification text, in the body after the time on every notification the item makes (its own, snoozes, early alerts, hourly times); see 5. |
| `repeat` | object, see 4.3 | no | Makes it a repeating series. |
| `timeZone` | IANA name, e.g. `"America/New_York"` | no, recommended for repeats | The zone `at` was meant in; see 4.4. Use `Intl.DateTimeFormat().resolvedOptions().timeZone`. |
| `done` | boolean | no | `true` stops all notifications for this record. |
| `completedAt` | date string | no | When a one-time item was done (written with `done`). |
| `snoozedUntil` | date string | no | Written by the shell (Snooze button on the item's own notification); removed by Done. A Sidekick may set it to offer its own snooze. |
| `snoozes` | object, `"~<rule>"` or `"@HHMM"` to date string | no | Written by the shell: Snooze on an early alert's or an hourly time's notification, each its own entry, independent of the others and of `snoozedUntil`; the snoozed notification comes back with that alert's or time's own wording. Done on the event removes the alerts' entries; Done on an hourly time removes that time's. |
| `lastDoneAt` | date string | no | When Done was last tapped on a repeat (any writer), written together with `doneThrough`. |
| `doneThrough` | date string | no | The occurrence through which a repeat is done; Done writes the occurrence it was for. |
| `alerts` | list of rules | no | Early alerts the engine books before the reminder, one notification each: `{ id, kind: "daysBefore", days, time }`, `{ id, kind: "morningOf", time }`, `{ id, kind: "before", minutes }`, each with an optional `text` (`{title}`, `{time}`, `{day}`). For a repeat, the next occurrence's alerts only. Done on an alert completes the event. |
| `everyHours` | 2, 3 or 4 | no | With `repeat: { every: "day" }`: fires every N hours from `at`'s time, around the clock or up to `endTime`. The engine books each time; Done on one writes `slotsDone`. No early alerts. |
| `endTime` | `"HH:MM"`, 24-hour wall time | no | With `everyHours`: the last time of day a time may fall on (`at` 9:00, every 2, `endTime` `"21:00"` = 9, 11, … 21). Before `at`'s time = runs past midnight (22:00 to `"02:00"`). Left out = around the clock. |
| `listen` | object, see 6.6 | no | Keeps the reminder quiet while a record of the same Sidekick says it is not needed: `{ key, field, goal, dayGoalField, quietMinutes }`. |
| `slotsDone` | `{ "HH:MM": date string }` | no | Written by the shell when Done is tapped on one of an hourly item's times. |
| `reminderType` | `"normal"`, `"timeSensitive"` or `"alarm"` | no; absent is `"timeSensitive"` | How loudly a timed item reaches its person (founder, 2026-10-24; not the record's `$type`). Normal: an Active notification, held by Focus and the Scheduled Summary. Time Sensitive: through Focus and the summary. Alarm: an AlarmKit alarm (iOS 26 and later) that rings through Silent and every Focus; declined, or an older iOS, it is a Time Sensitive notification. Records saved before the field existed are Time Sensitive. Every notification the item makes has its level, except an Alarm's early alerts and missed notice, which are Time Sensitive notifications. See 5. |
| `snoozeMinutes` | whole number 0 to 60 | no; absent is 9 | Alarms only (Alarm Sidekick D7, founder 2026-11-28): how long Snooze on the ringing alarm counts down, the countdown card's "rings again at" and the `snoozedUntil` Snooze writes. `0` books the alarm without a Snooze button. Notifications keep their own Snooze buttons (5). |
| `sound` | string: a bundled name or `"file:<id>"` | no | Alarms only (D8): the sound it rings with. Bundled (`shell/Midas/Sounds/<name>.caf`, made by us): `sunrise`, `chimes`, `marimba`, `birds`, `piano`, `classic`, `pulse`, `loud`. `"file:<id>"`: a file the page stored with `store.putFile`; the shell converts it once to CAF in `Library/Sounds`, cut to under 30 s, kept by its id. Absent, unknown, or an import that does not convert: `sunrise` for `$type` `alarm.item` and `alarm.followup`, iOS's default sound for every other type. |
| anything else | any JSON | no | Kept as is by every writer. A Sidekick's own fields (list, colour) live in the same record, checked by the Sidekick's schema. |

### 4.3 Repeats

```js
repeat: { every: 'day' | 'week' | 'month' | 'year',
          interval: 1,             // optional, whole number 1 to 999: every N days/weeks/...
          weekdays: [1, 3, 5],     // optional, weekly only: 0 = Sunday ... 6 = Saturday (Date.getDay())
          until: '2026-12-31T23:59:59.000Z' }   // optional end, inclusive
```

| What the user wants | `repeat` |
|---|---|
| Every day | `{ every: 'day' }` |
| Every other day | `{ every: 'day', interval: 2 }` |
| Weekdays | `{ every: 'week', weekdays: [1, 2, 3, 4, 5] }` |
| Weekends | `{ every: 'week', weekdays: [0, 6] }` |
| Every week (same weekday as `at`) | `{ every: 'week' }` |
| Every two weeks on Tuesday | `{ every: 'week', interval: 2, weekdays: [2] }` |
| Every month (same day of month as `at`) | `{ every: 'month' }` |
| Every 3 months | `{ every: 'month', interval: 3 }` |
| Every year (birthdays) | `{ every: 'year' }` |

Rules:
- Every occurrence keeps the wall-clock time of `at` (see 4.4).
- A monthly repeat on a day some months lack (the 31st) **skips** those months. A yearly repeat
  on February 29 fires in leap years only. This matches iOS's own repeating notifications.
- Weekly "every N weeks" counts weeks (Sunday to Saturday) from the week of `at`.

### 4.4 Time and time zones

- **One-time reminder: an exact moment.** `at` is an instant. It fires at that instant wherever
  the phone is: 9:00 in New York is 6:00 in Los Angeles.
- **Repeat: a wall-clock time.** "Every day at 9:00" fires at 9:00 local time wherever the phone
  is, including after moving between coasts and across daylight-saving changes. The wall-clock
  time is `at` read in `timeZone` (the phone's zone if `timeZone` is absent). Write `timeZone`
  with repeats so the time survives the phone changing zones between writing and first firing.
- A time skipped by a daylight-saving jump (2:30 on the spring-forward night) moves to the first
  valid moment after it.

### 4.5 Examples

```js
// One-time, in two hours
await store.set('reminder:laundry', {
  at: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
  title: 'Move the laundry',
});

// Every weekday at 8:30, local time
const firstMorning = new Date(); firstMorning.setHours(8, 30, 0, 0);
await store.set('reminder:standup', {
  at: firstMorning.toISOString(),
  title: 'Standup',
  repeat: { every: 'week', weekdays: [1, 2, 3, 4, 5] },
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
});

// Birthday every year at 9:00
await store.set('reminder:birthday-sam', {
  at: '2027-03-14T09:00:00-07:00',
  title: "Sam's birthday",
  repeat: { every: 'year' },
  timeZone: 'America/Los_Angeles',
});

// Edit: write the whole record again under the same key
const standup = await store.get('reminder:standup');
standup.title = 'Standup (moved room)';
await store.set('reminder:standup', standup);

// Stop it without deleting it
standup.done = true;
await store.set('reminder:standup', standup);

// Cancel
await store.delete('reminder:laundry');

// What did the user do from the notification? Read the record back.
const laundry = await store.get('reminder:laundry');
// laundry.done === true          → user tapped Done (one-time)
// laundry.snoozedUntil           → user snoozed; the notification comes back then
// standup.doneThrough            → user tapped Done on a repeat: the occurrence it was for
```

`set` writes the whole record; `update` changes only the fields in the patch. Read before a `set`
if the user may have acted on the notification since, so `done`, `snoozedUntil`, `lastDoneAt` and
`doneThrough` are not lost. Done is the same change for every writer (page, button, widget):
one-time `{ done: true, completedAt, snoozedUntil removed, the alerts' snoozes removed }`; repeat
`{ lastDoneAt, doneThrough: the occurrence, snoozedUntil removed, the alerts' snoozes removed }`; an
hourly time `{ slotsDone: { "HH:MM": now }, its own snooze removed }`.

### 4.6 Errors

A bad `reminder:` value is refused at write time: `store.set` rejects with the reason and nothing
is stored. From the Sidekick's own schema the reason names the type and field, for example
`reminders.item.title must not be empty`, `care.item.at is required`, `reminders.item.at must be
an ISO 8601 date and time with an offset, like 2026-10-15T09:30:00.000Z`, `no record type is
declared for note:1`. From the shell's own reminder check:

- `reminder must be an object`
- `reminder.at must be an ISO 8601 date` (when `at` is present but not a date)
- `reminder.title must be a non-empty string`
- `reminder.notes must be a string`
- `reminder.done must be true or false`
- `reminder.timeZone is not a known time zone`
- `reminder.snoozedUntil must be a date`
- `reminder.repeat.every must be day, week, month or year`
- `reminder.repeat.interval must be a whole number from 1 to 999`
- `reminder.repeat.weekdays applies to weekly repeats only`
- `reminder.repeat.weekdays must be a non-empty list`
- `reminder.repeat.weekdays holds numbers 0 (Sunday) to 6 (Saturday)`
- `reminder.repeat.until must be a date`
- `reminder.endTime must be a time like 21:00`
- `reminder.listen must be an object`
- `reminder.listen.key must be the key of a record that is not a reminder`
- `reminder.listen.field must be a field name`
- `reminder.listen.goal must be a number or "<key>.<field>"`
- `reminder.listen.goal needs field`
- `reminder.listen.dayGoalField must be a field name`
- `reminder.listen.quietMinutes must be a whole number from 0 to 1440`
- `reminder.reminderType must be normal, timeSensitive or alarm`
- `reminder.snoozeMinutes must be a whole number from 0 to 60`
- `reminder.sound must be a string`

Other store errors: `body is not JSON`, `missing op`, `unknown op <op>`, `missing key`,
`missing value` (status 400), `could not save` (status 500).

## 5. What the user sees

- **Layout A** (founder, 2026-10-24; mockup `docs/mockups/notification-levels-2026-10-24.html`):
  the Midas icon and app name (iOS does not allow a per-Sidekick icon), then the record's `title`,
  then the **subtitle**, the Sidekick's name as on its home tile (the manifest `name` today), then
  the **body**: the time, then the notes, "11:00 PM · Bring the insurance card" (just the time
  without notes). Every notification the item makes has the subtitle and the body: its own,
  snoozes (the time the reminder was for), early alerts, hourly times, missed. Default sound.
  Grouped per Sidekick under Midas. Apple: subtitles "aren't displayed in all cases".
- **Levels** (`reminderType`, 4.2):

  | `reminderType` | What iOS does | Through Focus and the summary | Through Silent |
  |---|---|---|---|
  | `"normal"` | L2 Active notification | no | no |
  | `"timeSensitive"`, or absent | L3 Time Sensitive notification, "Time Sensitive" label | yes | no |
  | `"alarm"` | L5 AlarmKit alarm, full screen, rings until stopped | yes | yes |

  An **Alarm** shows its title on iOS's ringing screen with Stop (drawn by iOS) and **Snooze**.
  Snooze starts **L7, the countdown card**: a Live Activity (`shell/MidasWidgets/AlarmCountdownActivity.swift`)
  on the Lock Screen and in the Dynamic Island with the title, "Reminders · rings again at 11:09
  PM", the time left, **Done** and **Stop**; it rings again `snoozeMinutes` (9 unless the record
  says) after Snooze. With `snoozeMinutes: 0` the ringing screen has Stop only. Done is the
  notification's Done; Snooze writes `snoozedUntil` (or the time's own `snoozes` entry) the
  length the alarm was booked with out, as the notification's Snooze does; Stop ends the alarm or the card and removes that
  pending snooze, nothing else. Changing the record from the page (Done, a new time, another
  level) ends a countdown whose snooze is gone.
  The alarm rings with its `sound` (4.2); records of other Sidekicks without one ring with iOS's
  default sound, as before.
  AlarmKit is asked for once, the first time an Alarm reminder needs booking. If the person
  turns Time Sensitive off for Midas in iOS Settings, those arrive as Active; Midas shows nothing.
- **Buttons** (long-press or pull down on the notification), the same for every Sidekick:

  | Button | Effect on the record |
  |---|---|
  | Done | one-time: `done: true`, `completedAt`, the item's snooze and the alerts' snoozes removed. Repeat: `lastDoneAt` now and `doneThrough` the occurrence; the repeat carries on. On an early alert: the same, for the event the alert was for. On an hourly time: `slotsDone["HH:MM"]` and that time's own snooze removed. |
  | Snooze 10 min | now + 10 minutes, into `snoozedUntil` (the item's notification) or `snoozes["~rule"]` / `snoozes["@HHMM"]` (an early alert's or hourly time's) |
  | Snooze 1 hour | now + 1 hour, the same way |
  | Snooze until tomorrow | 9:00 the next morning, phone time, the same way |

- **Alarm requests and permission (Alarm Sidekick, founder 2026-11-28).** A page has no audio and
  no AlarmKit, so it asks the shell with request records (as `home-screen.widget`, docs/WIDGETS.md):

  | Request `request:<id>` | The shell | Answer in the record |
  |---|---|---|
  | `{ kind: "alarm.preview-sound", sound, status: "pending" }` | plays the sound (bundled name or `file:<id>`) for up to 5 s, audio category `.playback` so it is heard with the Silent switch on | `status: "done"`; `"failed"` with `error` `missing sound`, `unknown sound` or `could not play` |
  | `{ kind: "alarms.permission", status: "pending" }` | not asked yet: iOS's alarm question; declined: the app's page in Settings; allowed: nothing; then the engine re-plans if it changed | `status: "done"`, `alarms: <state after>`; before iOS 26 `"failed"`, `error: "unsupported"` |

  `{ op: "shell" }` answers `alarms: "authorized" | "denied" | "notDetermined" | "unsupported"`
  (AlarmKit's `authorizationState`; unsupported before iOS 26) and lists both kinds in `requests`,
  so the page can say when alarms are off (declined alarms arrive as Time Sensitive notifications).
- **Haptics requests (staging round, founder 2026-12-18; shell/Midas/HapticsRequests.swift).** Not a
  notification, but the same request shape; Grounding's breathing works with eyes closed:

  | Request `request:<id>` | The shell | Answer in the record |
  |---|---|---|
  | `{ kind: "haptics.play", pattern: [{ at, style, intensity?, durationMs? }], status: "pending" }` | plays the pattern with Core Haptics, only while that Sidekick's page is on screen; a new play replaces the one playing; it stops when the page leaves or Midas leaves the screen. `at` ms from start (0 to 3 600 000), `style` `light` `medium` `heavy` `soft` `rigid` (soft round, rigid crisp), `intensity` 0 to 1 (else the style's), `durationMs` a continuous buzz (cut to 30 000, Core Haptics' limit), none a tap; at most 2 000 events | `status: "done"` once playing; `"failed"` with `error` `not in front`, `no haptics on this phone`, `could not play` or the pattern's fault (`pattern[3]: style must be ...`) |
  | `{ kind: "haptics.stop", status: "pending" }` | stops what this Sidekick plays | `status: "done"` |

  Both are listed by `{ op: "shell" }` in `requests`; a page on an older build hides its haptics
  switch. The simulator has no haptics: requests there fail with `no haptics on this phone`.
- **A Sidekick locked with Face ID (staging round, founder 2026-12-18; shell/Midas/SidekickLock.swift).**
  Its reminders' notifications show the title, the Sidekick's name and the time, never the notes
  (the engine empties `notes` before planning and re-books when a lock is added or removed). The
  shell sends the lock set to the server (`PUT /me/sidekick-locks`, full set, on every change and
  every app open); server pushes for a locked Sidekick then carry the title and the Sidekick's name,
  no body, and connector calls into it are refused (reminder-queue, 2026-12-19).
- **Tapping** the notification opens the Sidekick that wrote the record.
- While Midas is open, notifications still appear as banners.
- The first time any Sidekick writes something that needs booking, Midas asks for notification
  permission. If the user refuses, nothing is booked; if they allow it later, reminders whose
  time passed in between fire once, as missed.

## 6. How the engine decides (for anyone changing it)

### 6.1 When it runs
Every run re-plans from scratch and applies only the difference. It runs when:
the app opens or returns to the foreground; any Sidekick writes or deletes a `reminder:` record,
or a record a reminder listens to or reads its goal from (6.6); a notification arrives while Midas is open; the user taps a notification or a button;
background refresh (`com.bhuvanrj.midas.reminders-refresh`, asked for at most hourly, run when
iOS decides). Runs never overlap; a run asked for during another runs right after it.

### 6.2 The budget
- At most **48** bookings for reminders, soonest first. Ties are broken by Sidekick id, then
  reminder id, so the plan never flickers.
- **16** slots reserved: snoozes come out of these (at most 16 snoozes booked at once), and they
  are kept for features to come (nag, decided at 7 slots per reminder, not built).
- The engine only touches iOS notifications whose identifier starts with `reminder|`, so other
  features can book their own.

### 6.3 Repeats and slots
- A repeat with interval 1 and no `until` (daily, weekly on chosen weekdays, monthly, yearly)
  becomes an **iOS repeating notification: one slot each** (weekly on 5 weekdays = 5 slots).
  These keep firing even if Midas is never opened again.
- A repeat whose first occurrence is further away than the repeating trigger's next fire is
  booked occurrence by occurrence until it starts, then switches over on the next run.
- Every other repeat (every N days/weeks/months, or with `until`) is booked **occurrence by
  occurrence**, and those occurrences compete for the 48 like one-time reminders.

### 6.4 Identifiers
`reminder|<sidekickId>|<reminderId>|<kind>|<suffix>`, kind one of `occurrence`, `repeating`,
`snooze`, `missed`; suffix is the occurrence time in epoch seconds, or the trigger index for a
repeating trigger. Re-booking an identifier replaces the notification: that is how a title edit
lands. Changing `at` changes the identifier, so the old one is cancelled.

### 6.5 Missed reminders
The engine keeps a ledger: for each reminder, the time through which every occurrence was
delivered by iOS, shown as missed, or predates the reminder. If an occurrence passes without
having been booked (pushed out by the budget, permission off, the phone not running Midas), the
next run fires **one** notification for the latest such occurrence, right away. A new one-time
reminder written with `at` in the past fires once, right away. A new repeat does not report its
past occurrences.

### 6.6 Listening (founder, 2026-10-25)
A reminder with `listen` reads one record of its own Sidekick each run and goes quiet when it is
not needed:

```js
listen: {
  key: 'water:{today}',          // the record; {today} = the phone's date, YYYY-MM-DD
  field: 'ml',                   // the amount
  goal: 'settings:main.goalMl',  // a number, or "<key>.<field>" (split at the last dot)
  dayGoalField: 'goalMl',        // optional: the day record's own goal wins when over 0
  quietMinutes: 90               // optional, 0 to 1440: quiet this long after any write to the record
}
```

- **Goal met**: no more times today; tomorrow starts again (the new day's record is empty).
- **A write** to the listened record (a drink logged from the page, the widget or jess): quiet
  for `quietMinutes` from the write. The later of the two ends wins. A widget tap is written by
  the app when it next runs (it waits in the App Group queue, founder 2026-10-27); its quiet
  starts at the tap's time, and until the app runs nothing is re-planned.
- Quiet uses the same path as Done: the engine books only occurrences later than the end of
  the quiet, and the missed-reminder ledger counts the quiet time as handled, so nothing fires
  as missed afterwards. Native repeating triggers whose next fire is inside the quiet are booked
  occurrence by occurrence until it ends.
- A write is any `set` or `delete` of the listened key, so the Sidekick writes it only when the
  person logs something (not on open). The write times live in the engine state
  (`listenWrites`), not in the record, and are forgotten after a day.
- Without `listen` (and without `endTime`) a reminder behaves exactly as before.

### 6.7 Server reminder queue (founder, 2026-12-19)

iOS holds 64 notifications per app; the phone books the soonest 48 (6.2). Everything past them is
sent by the server as an APNs alert at its time, so the number of reminders has no limit (habits
alone can need 50). The phone stays first: the server only sends what the phone did not book.

- **The phone says what it booked.** After every engine run whose bookings changed, the shell
  sends `POST /push/reminders/booked` `{ timeZone, locale, names: { <sidekickId>: <name> },
  bookings: [{ id, at }] }`: every booking iOS holds (6.4 identifiers; `at` the fire time, null
  for a repeating trigger). The server keeps one row per person; bookings already due stay
  counted for 2 days, so a report sent after one fired cannot make it look unbooked.
- **The server keeps a queue.** Every `reminder:` record already reaches the server (sync, jess,
  Claude). A cron every minute reads new ops into `reminder_queue` (one row per reminder: its
  next due moment) and, for each row now due, works out the occurrence or snooze the phone would
  have booked, with the same identifier (`reminder|<sidekick>|<id>|occurrence|<epoch>` or
  `...|snooze|<epoch>`) in the phone's reported zone.
- **No duplicate.** It sends only when (a) the person's phone has reported at least once (an older
  shell gets no server reminders), (b) that identifier is not among the reported bookings, and
  (c) the reminder has no `repeating` booking (iOS repeats those itself). Each send is a row in
  `reminder_pushes`, unique per identifier, written before the send: two cron runs never send twice.
  A due time more than 10 minutes old is left to the phone's missed notice (6.5).
- **The phone learns what the server sent.** The answer to the report is `{ sent: [{ id,
  occurrence }] }` (the last 2 days). The engine asks for it at the start of a run (at most once a
  minute, 3 s timeout) and moves its ledger past those occurrences, so the phone never fires a
  missed notice for a reminder the server already delivered.
- **Done and Snooze work as on a local one.** The push carries category `midas.reminder`,
  `midasSidekickId` and `midasReminderId`, `thread-id` the Sidekick id, the level's interruption
  level, and Layout A (title, Sidekick name, "time · notes").
- **Sent by the server:** one-time items, repeats (4.3, wall-clock in the phone's zone, skipping
  occurrences through `doneThrough`), and the item's own `snoozedUntil`. **Left to the phone
  (v1):** early alerts, hourly times (`everyHours`), `listen` reminders (the server cannot see
  quiet), entries in `snoozes`, and Alarms (AlarmKit is outside the 64).
- **Face ID lock** (founder, 2026-12-18; shape agreed with platform-shell 2026-12-19): the phone
  sends the full set of locked Sidekicks (`PUT /me/sidekick-locks { locked: [ids] }`, `GET` the
  same). A locked Sidekick's server pushes keep the title and Sidekick name and drop the body (a
  space notice reads "New activity"); connector calls into it are refused ("sidekick is locked").
  Code: `backend/src/sidekick-locks.ts`, migration `0028_sidekick_locks.sql`.
- Code: `backend/src/reminder-queue.ts` (queue, cron, sending), `backend/src/reminder-schedule.ts`
  (occurrences, ported from `ReminderSchedule.swift`), `shell/Midas/ReminderServerQueue.swift`.
  Cron: `* * * * *` in `wrangler.jsonc` (the daily jobs keep `0 15 * * *`).

## 7. Limits and known issues

- **The phone must let Midas run.** Since the server reminder queue (6.7, 2026-12-19) reminders
  past the booked batch are sent by the server at their time. Without a connection, or for the
  kinds left to the phone (6.7), they still fire only as one "missed" notification each, late.
  Repeats with interval 1 are not affected (iOS repeats them itself).
- **Records are backed up to the server** (since 2026-10-10) and checked against the Sidekick's
  schemas there too (since 2026-10-15). A write the server refuses stays on the phone and in the
  outbox, is tried again on every sync, and the home screen says "N changes not backed up".
- **Cross-Sidekick reading is not local.** The calendar cannot read the reminders Sidekick's
  local records; cross-app read with consent (D7) is a backend feature.
- **Built, fixed for every Sidekick:** the default sound, grouping in Notification Center by
  Sidekick (`threadIdentifier` = Sidekick id), and badge permission (asked with alert and sound).
- **Snooze on an early alert or an hourly time** snoozes that notification only (its own entry in
  `snoozes`), and it comes back with its own wording ("Dentist tomorrow at 1:00 PM", not the item's
  title); several can be pending at once, next to the item's own `snoozedUntil` (founder,
  2026-10-15). A snoozed
  alert that already fired is booked at the snooze time as its own moment.
- **Alarms (since 2026-10-24)** are AlarmKit alarms, not notifications: they do not count against
  the 48 bookings or the 16 reserved. AlarmKit repeats only never or weekly: a daily repeat, or a
  weekly one on chosen weekdays, with interval 1 and no `until`, rings from AlarmKit's own
  schedule (one alarm per weekday, one for daily) and keeps ringing without Midas; every other
  repeat (every N days or weeks, monthly, yearly, `until`) and every one-time alarm is booked as
  one alarm for its next occurrence and re-booked on each engine run. If Midas does not run
  before the one after, that one fires as a Time Sensitive missed notification. Each alarm's
  AlarmKit id is derived from its booking identifier (6.4). A side-button press stops every
  ringing alarm (iOS). Deleting an alarm's record, or removing its Sidekick (its records leave the
  phone), cancels its AlarmKit alarms on the next run, scheduled and counting down; one ringing at
  that moment ends with Stop. Snooze length and sound are per alarm (4.2); AlarmKit has no volume
  or fade-in, and plays a sound file only under 30 s. Whether AlarmKit plays a converted file from
  `Library/Sounds` on a release iOS is not yet checked on a phone (bundled sounds are the reliable
  path).
- **Not built:** nag until done, L1 Passive, L4 Critical, layout F (Sidekick tile as a picture), a
  level picker in Care, per-Sidekick buttons,
  custom snooze lengths and sounds for notifications (alarms have them, 4.2), images, a badge count, repeat after completion,
  notifications for other members of a shared group (server push, build 2).
- **No remote push exists yet** (2026-10-24). It is being built with Make (founder, 2026-10-23 and
  24; `docs/briefs/make.md`): to the person only for a question card and for "built", to the founder
  for every Make message; repair's "Your app has been repaired." (app closed) follows on the same
  push. Everything above is local notifications only.

## 8. Tests

Run everything with `scripts/test-all.sh`. The notification system's tests, in
`shell/MidasTests/`:

| File | Proves |
|---|---|
| `LocalChannelWebViewTests` | A real fetch POST from a page reaches the shell and is stored (including a 200 KB body); one Sidekick cannot reach another's store; the CSP adds only the Sidekick's own origin. |
| `MidasStoreScriptTests` | `midas-store.js` under the real CSP: set, get, query, delete; a bad reminder is rejected with its reason. |
| `SidekickStoreChannelTests`, `LocalRecordStoreTests` | Store operations, isolation per Sidekick, persistence, bad requests. |
| `ReminderRecordTests` | Date forms, defaults, every validation error; an undated item is accepted and is not a notification. |
| `ReminderExpansionTests`, `CareRemindersFieldsTests` | Early alerts and hourly times from the item's fields: moments, wording, the notification ids `<id>~<rule>` and `<id>@HHMM`, Done on an alert or a time landing on the item. |
| `RecordWriterTests`, `DoneConformanceTests` | One writer for every native change; the page's Done and the native Done give the same record. |
| `RecordSchemaEngineTests`, `RecordTypeGateTests` | The manifest schemas, run in JavaScriptCore, on every write. |
| `ReminderScheduleTests` | Daily, weekdays, every N weeks, monthly on the 31st, yearly on Feb 29, `until`, daylight saving in LA and NY, wall-clock time after a move. |
| `ReminderPlannerTests` | 48 of 100 booked, stable ties, edits and deletes, repeating triggers, missed exactly once, snooze from the reserve, never more than 64. |
| `NotificationEngineTests` | Against a fake iOS: top-up after delivery, no re-booking when nothing changed, foreign notifications left alone, denied permission, state across a relaunch, Done and Snooze, booking on a Sidekick write. |
| `ReminderHourlyWindowTests` | `endTime`: 9 to 21 every 2 hours gives 7 times, none without it gives 12, overnight 22 to 02, an end between times, widget slot keys, a bad `endTime` refused. |
| `ReminderListenTests` | `listen`: goal met quiets the rest of today and tomorrow comes back, the day's own goal, a page write or a widget tap quiets for `quietMinutes` and the repeating trigger returns after, an undo below the goal gives today back, a changed goal re-plans, a reminder without `listen` unchanged, bad `listen` refused. |
| `UserNotificationBookingTests` | Exact-moment, repeating and immediate triggers; content, buttons and owner. |
| `BackgroundRefreshConfigTests` | The Info.plist permits the refresh task and background fetch. |
| `AlarmSidekickShellTests` | `snoozeMinutes` and `sound` read and checked; `sunrise` only for `alarm.item` / `alarm.followup`, iOS's default for every other type; bookings carry them (alarms only); `postAlert` per alarm, no Snooze button at 0, the named sound; Snooze writes the booked length; every bundled sound ships under 30 s; an import converted once, cut under 30 s, a bad one falls back; the preview and permission requests; `alarms` and the kinds in `op: "shell"`; a removed Sidekick's alarms cancelled, another's kept. |
| `NotificationLevelsTests` | `reminderType` read and checked; levels per type; subtitle and "time · notes" body on every notification an item makes; alarms outside the 48, AlarmKit schedules for daily and weekly, one alarm at a time for other repeats; Time Sensitive fallback (declined, no AlarmKit) and missed notices; Snooze, Done and Stop on an alarm and its countdown; old engine state still loads; NSAlarmKitUsageDescription, Live Activities and the Time Sensitive entitlement. |

Not yet checked on a real phone: a reminder two minutes ahead firing with Midas in the
background, and deleting it beforehand cancelling it (D8's done-when). It needs a Sidekick page
that writes reminders and a way for the shell to load it (D5).
