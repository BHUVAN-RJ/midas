# Shell brief: start and stop a timer without opening it, 2026-11-28

**Status:** draft, not approved to build. Shared (study-timer, recipes cook timers, alarm).

Read first: `docs/WIDGETS.md` ("Taps"), midas-intel `docs/research/study-timer/group-d-platform.md`
§5 and §7, checklist 24, 33, 57.

## Goal

One tap from the Home Screen, Lock Screen, Control Center or the Action button starts the last
timer (or a named track) and one tap stops it. Fastest starts in the research: Toggl one-tap
Play and widget, Opal widget two taps, Structured and Be Focused from Control Center / Lock
Screen / Action button, Apple Clock presets and Siri (group A §3).

## What exists

- Widget buttons (`button` piece) with record actions (`increment`, set a field). Taps run as
  plain AppIntents and are applied when the app next runs (WIDGETS.md "Taps").
- No Control Center control, no App Shortcut phrases for Sidekicks.

## Gaps

1. **Widget start/stop that lands now.** A widget `button` action that writes a whole new record
   (`session:<new id>` with `startedAt: now`) — today only `increment` and field sets exist. And,
   to show the card at once, the intent must be a `LiveActivityIntent` that also creates the
   `activity:` record (`shell/live-timer.md`).
2. **Widget timer piece counting up.** `timer` styles are countdown, relative, time; a stopwatch
   needs `style: 'up'` from `startedAt` (`Text(.timer)` counts up past a date).
3. **Control Center control (iOS 18)** "Start <track>" / "Stop": a generic Sidekick control that
   runs a record action, chosen per Sidekick like the widget gallery entry.
4. **Siri / Shortcuts.** App Shortcut phrases must contain "Midas" ("Start Math in Midas");
   iOS 27 `.clock` schema lets "set a timer" reach a third-party app (group D §7; how Siri picks
   between Clock and an app is not documented). A Shortcut action "Run Sidekick Tool" (tool name +
   input) would reach every Sidekick's agent tools at once, not just the timer.

## Open for the founder

1. Which of 1–4 first (1 and 2 make the widget useful; 3 and 4 are nice).
2. Whether "Run Sidekick Tool" as a Shortcut action is in scope (it is a general jess-like entry,
   CLAUDE.md "Every Sidekick is agent-connected").
