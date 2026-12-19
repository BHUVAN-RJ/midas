# Grounding checklist (from midas-intel `docs/research/grounding/ANALYSIS.md` 3.4)

Status as built on 2026-12-19 (branch `agent/grounding`). Tests: `backend/test/grounding-logic.test.ts`
(behaviour, travels with copies), `grounding-core.test.ts` (plumbing),
`staging-grounding-platform-2026-12-19.test.ts` (platform: agent, engine, palettes, no purple).

| # | Behaviour | Status | Where / test |
|---|---|---|---|
| G1 | One tap starts from the first screen, nothing in the way | built | big Start; `grounding-logic` "the last one done becomes what Start begins" |
| G2 | Home Screen widget starts the default in one tap | built (opens the page; Start or `open.start` = last) | `grounding-core` widget; `grounding-logic` widget glance |
| G3 | Lock Screen widget / Control Center / Action button | not built: shell missing; Control Center ruled out (founder 2026-12-18) | — |
| G4 | Opens straight into the exercise from a widget | partly: `open.start` = last; no per-widget route in the shell | `grounding-core` behaviour settings |
| G5 | Works offline | platform (offline open, platform-shell); page needs no network | — |
| G6 | Pace shown by an animated shape and a count | built: 12 pictures, word, count, time left | screenshots in process notes |
| G7 | Haptic on each phase, eyes closed | built, needs a shell with `haptics.play` | `grounding-logic` "haptics follow the picture" |
| G8 | Optional sound | built: tones (`sound.mode`), muted by the silent switch; no voice | `grounding-core` behaviour settings |
| G9 | Continues or cleanly pauses when locked | built: leaving the page pauses; the shell stops the taps | — (device) |
| G10 | Screen stays on | partly: `navigator.wakeLock`, may not hold in WKWebView | — (device) |
| G11 | Pace adjustable; not too slow | built: slower / usual / faster; usual 6 a minute | `grounding-logic` "a slower pace makes every breath longer" |
| G12 | Paced, sigh, 5-4-3-2-1, anchor, cold-water card | built (plus box, 4-7-8, hand on chest, butterfly, body scan, tense and release, object, look around, categories, calm place); anchor (ACE) not as its own | `grounding-logic` "each activity has steps or items" |
| G13 | No holds by default; box / 4-7-8 opt-in | built: default is paced (no holds); holds carry the note | `grounding-logic` "box and 4-7-8 hold the breath" |
| G14 | "Still struggling?" → another exercise, a person, 988 | partly: After has Again; no 988 (founder: no 988 button) | — |
| G15 | Crisis line in one tap | not built (founder: no 988 button) | — |
| G16 | No cure/treatment claims; "check with a doctor" | built: wellness words, "Wellness exercises, not medical care." in How; agent rule | — |
| G17 | First-attack / chest-pain line | not built (not asked; no medical claims) | — |
| G18 | Reduce Motion | built: transitions and animations off, words and counts carry the pace | — |
| G19 | VoiceOver reads phase and count; big targets | built: `aria-live` on the words; 44 pt+ buttons | — |
| G20 | Optional 0-10 after, skippable | built: How Tense Now?, Done skips | `grounding-logic` "rates the latest session" |
| G21 | Optional log: time, trigger, note; history | built: session time and length, note, History | `grounding-logic` "logs a session" |
| G22 | No streak guilt; reminders off by default | built: no streaks or counts; no reminders | — |
| G23 | Practice-when-calm reminder | not built (on request) | — |
| G24 | Favourites / my default | built: Start Begins (last one or a set one) | `grounding-logic` "fixed Start Begins setting" |
| G25 | Personal anchor line or photo | not built (on request) | — |
| G26 | Trusted person call/text | not built: `tel:`/`sms:` not allowed by the shell | — |
| G27 | Data private unless shared | built: no `~<spaceId>/` keys | — |
| G28 | Apple Health write | not built: no HealthKit in the shell | — |
| G29 | Apple Watch haptics | not built: no watchOS target | — |
| G30 | jess: "I'm panicking" starts the default; tools to start, log | built: `grounding.start` (null = what Start begins), `log`, `rate`, `remove` | `grounding-logic` "start: what jess starts" |
| G31 | Interruptions pause and resume | built: leaving pauses; Resume restarts the taps from where it was | `grounding-logic` "a resume plays only what is left" |

Founder additions (2026-12-19): six palettes light and dark, automatic or by hand (built,
platform test); no purple (platform test); Lock with Face ID in the "?" menu (built, shown only
when the shell offers `sidekick.lock`).
