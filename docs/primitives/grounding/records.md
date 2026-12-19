# Grounding records

Unified records only (JSON with `$type`; schemas in `sidekicks/grounding/manifest.json` `types`).

| Key | `$type` | Fields | Written by |
|---|---|---|---|
| `session:<id>` | `grounding.session` | `exercise` (an activity id), `startedAt`, `endedAt`, `seconds` (1-14400), optional `rating` (0 calm - 10 worst), optional `note` (≤ 500) | `log` at the end of an exercise (or Stop after ≥ 15 s); `rate` adds rating / note |
| `start:self` | `grounding.start` | `exercise`, `requestedAt` | `start` (voice). The page runs it on open or when back on screen within 10 min, then deletes it |
| `hidden:session-<id>` | `grounding.hidden` | `hiddenAt`, `key`, `value` | `remove` (delete means hide; Undo deletes it and puts the session back) |
| `glance:self` | `grounding.glance` | `items: [{ title, note }]`, one item: what Start begins and its length | every change (`withGlance`), page open |
| `settings:self` | `grounding.settings` | every catalogue key | Options screen, `set_setting`, setting repairs |
| `widget:main` | `midas.widget` (shell) | the widget description | page open, when `WIDGET_VERSION` changed |
| `request:<id>` | `midas.request` (shell) | `haptics.play` `{ pattern: [{ at, style, intensity }] }`, `haptics.stop`, `sidekick.lock` `{ locked }`, `home-screen.widget` | page; the shell sets `status` |

Activity ids (`exercise`): `paced`, `sigh`, `box`, `478`, `chest`, `senses`, `butterfly`, `body`,
`pmr`, `object`, `cold`, `orient`, `categories`, `place`. Add only: a new activity adds its id to
both enums.

"The last one" (what Start begins with `exercise.default` = `last`) is the newest `session:`'s
`exercise`; with no sessions, Paced Breathing.

Sizes: a session is under 400 bytes, so years of daily use stay small; History shows the newest 60.
A haptics pattern for 5 minutes of paced breathing is about 12 KB (420 taps; capped at 1,500).
