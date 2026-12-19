# Grounding primitive

Calming exercises for anxiety, panic or overwhelm: full-screen, animated, felt through haptics.
Founder decisions (2026-12-18/19, `docs/briefs/staging-round-2026-12-19.md` section 5, plus the
lead's relays of 2026-12-19): great visuals are the point; one tap starts, nothing in front of it;
breath holds in with one plain note; haptics on every phase; sound optional; one "it passes" line
before; optional 0-10 after; no 988 button; wellness words only; more activities than breathing;
calm palettes (no purple or violet, no neon), light and dark, following the phone or set by hand;
Lock with Face ID in the "?" menu.

Research: midas-intel `docs/research/grounding/ANALYSIS.md` (techniques, evidence, completeness,
against Midas) and `APPS.md` (the apps).

Built Sidekick: `sidekicks/grounding/`. Repair agent: `runner/agents/grounding.md`.

## Blocks

| Block | Core or on request | File |
|---|---|---|
| Activities: breath (paced, cyclic sigh, box, 4-7-8, hand on chest), guided (butterfly tap, body scan, tense and release, hold an object, cold water, look around, calm place), taps (5-4-3-2-1, categories game) | core | `blocks/activities.md` |
| First screen: one big Start (what Start begins) and every activity under Breathe and Ground | core | `recipe.md` |
| The exercise screen: picture, words, count, time left, Pause/Next/Stop, "This will pass." | core | `blocks/activities.md` |
| After: How Tense Now? 0-10, note, Done, Again (all optional) | core | `records.md` |
| History with Remove (hide, Undo) | core | `records.md` |
| Options: colours, light or dark, what Start begins, length, pace, vibration, sound, when opened | core | `recipe.md` |
| Haptics, tones, keep screen on | core (haptics needs a shell with `haptics.play`) | `blocks/outside.md` |
| Widget (small, medium), voice tools, Lock with Face ID, offline | core | `blocks/outside.md` |
| Practice reminders, Lock Screen widget, Control Center, Watch, Apple Health, trusted-person call | on request / shell missing | `blocks/outside.md` |
| Checklist G1-G31 with status | — | `checklist.md` |
