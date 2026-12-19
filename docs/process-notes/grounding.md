# Grounding: process notes (staging round, 2026-12-19)

Agent `grounding`, branch `agent/grounding`, dev port 8844. Brief:
`docs/briefs/staging-round-2026-12-19.md` (row in section 1, section 2, contracts in section 3,
Grounding in section 5).

## Timeline

1. Read the brief, `SIDEKICK-REPAIR-READY.md`, `WRITING.md`, `DESIGN.md`, `WIDGETS.md`, the
   research (midas-intel `docs/research/grounding/ANALYSIS.md`, `APPS.md`).
2. Prototype `docs/mockups/grounding-2026-12-19.html` (shape, colour, first screen picks), opened
   for the founder, lead told (9a897f5).
3. Lead relay: Dusk palette was violet; founder's standing rule is no purple/violet. Replaced with
   Night (8e377bb).
4. Lead relay, founder feedback: more activities (not only breathing), calmer modern palettes (5-6,
   no purple, no neon), light and dark for each with a manual switch, picks in `location.hash`.
5. Lead relay: founder is done picking (picks could not be read); build with defaults plus the
   feedback, no further pick rounds. **The prototype was not updated** with the new activities and
   palettes (the founder stopped picking first); the built page is the reference now.
6. Lead relay: exception to "no backend code": own id in `STAGING_EXTRA_SIDEKICK_IDS`, entries in
   `runner/lib/prompt.mjs` and `runner/lib/intel.mjs` (done).
7. Lead relay: platform-shell's `sidekick.lock` request kind and `locked` in `{ op: "shell" }`: a
   Lock toggle in the "?" menu, hidden on an old shell; read-only line in the agent block (done).

## Defaults picked (no founder pick)

| What | Default | Why |
|---|---|---|
| Breathing shape | Orb (the square for box breathing) | prototype default; founder did not pick |
| Palette | Stone (sand neutrals, clay accent), five others selectable | founder's list ("stone/sand neutrals" first) |
| Light/dark | Automatic (follows the phone), Light or Dark by hand | founder: both built in, system with a manual switch |
| First screen | one big Start (what Start begins) and every activity under Breathe / Ground | prototype default |
| What Start begins | the last one done; Paced Breathing before any | "opens straight into the last exercise" |
| Length | 3 minutes for breathing; guided ones have their own length (70-112 s), butterfly 90 s, 4-7-8 4 rounds | research: 1-5 min; Weil: 4 rounds at first |
| Pace | usual = 6 a minute (In 4, Out 6); slower ×1.25, faster ×0.8 | research G11 |
| Haptics | on; In = light taps rising every 0.5 s, Out = medium then fading soft taps, Hold = one soft, In Again = two firm, Tense = firm rising, a guided step = one soft, butterfly left light / right firm | "haptics on every phase", eyes closed |
| Haptics delivery | one `haptics.play` for the whole run from the current point; `haptics.stop` on pause, Stop, leaving; resume and Next send the rest | keeps picture and taps on one clock; fewer request records |
| Sound | off; tones (soft sine per step) when set | "sound optional" |
| "It passes" line | "This will pass." for 1.8 s before the first breath (butterfly shows its intro) | founder |
| Hold note | "Holds can feel tight. Breathe out any time." on box and 4-7-8 | founder |
| After | "How Tense Now?" 0-10 (0 calm, 10 worst), Note, Done, Again; all optional | "optional 0-10 after, nothing forced" |
| Logged | a session is saved at the end, or on Stop after 15 s or more | short accidental starts don't clutter History |
| Widget | small and medium: the exercise Start begins, length, Start button (opens) | no shell route into the page; `open.start` covers it |
| Voice start | `grounding.start` writes `start:self`; the page runs it on open or when back on screen within 10 min | jess runs tools headless |
| Tile | `wind` on clay `#8A5A3C` / `#5E3D29` | not in the fixed eight (DESIGN 2.3); like Money and Daily Planner, picked to match the Stone palette |
| Cold water note | "Skip this one with a heart condition." | research 1.6 safety; a caution, not a medical claim |
| No 988, no first-attack line | as the brief says (no 988 button; wellness words only) | founder |

## Contrast (every palette, light and dark; checked by the platform test)

Small text (`--ink`, `--ink2`) on `--bg`, `--card`, `--bg2` and button text on `--accent` are all
4.5:1 or more. Two inks were darkened to get there: Sage light `--ink2` `#56624F`, Fog light
`--ink2` `#55626D`.

## Checked by hand (dev server on 8844, Brave headless at 402 × 874)

Home light and dark; all 14 activities running (orb, square, wings, body, squeeze, pebble, thermo,
sweep, horizon, pulse, senses, categories letter) across the six palettes; Options; After; "?" menu
with Add Widget and Lock with Face ID. Fixed on the way: the body figure ran into its label (the
stage is now a column: picture, then words).

## Not done / for the lead

- Prototype not updated with the 2026-12-19 feedback (founder stopped picking; lead said no more
  rounds).
- Haptics and the lock are untested on a device: they need platform-shell's build. On an old shell
  the page sends no haptics and hides Lock.
- `navigator.wakeLock` may not keep the screen on inside WKWebView (G10); a shell keep-awake would.
- jess opening Grounding after `grounding.start` depends on the router; without it the start waits
  (10 min) for the next open.
- Widget PNG renders (WIDGETS.md done check 3) not made: needs the shell's widget renderer.
- Report/block/practice reminders/Health/Watch: not asked, not built (checklist).
