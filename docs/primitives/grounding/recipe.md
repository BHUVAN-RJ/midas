# Grounding recipe (how the built page is put together)

Build order used on 2026-12-19 (`docs/process-notes/grounding.md`):

1. Scaffold with `backend/scripts/new-sidekick.mjs --id grounding` (store helper, settings engine,
   widget plumbing, Add Widget, Undo toast).
2. `SidekickLogic`: `ACTIVITIES` as data, `sessionPlan`, `phaseAt`, `hapticPattern`, plans
   `start`, `log`, `rate`, `remove`, `view`, `glance`, `widgetRecord`, `SAMPLES`.
3. `SidekickApp`: screens `home`, `exercise`, `after`, `history`, `options`, `how`; a 200 ms tick
   computes the step from elapsed time (pause and Next shift the start time), so the picture,
   words and taps never drift apart.
4. CSS: the six palettes, then the pictures and their poses.
5. Manifest: types, agent block, settings catalogue (78 entries), `repair.keep`.
6. `--sync`, `check-sidekick.mjs` until ok; tests.

## The look

- **Palettes** (founder 2026-12-19: calm, modern, no purple/violet, no neon gradients): Stone
  (sand neutrals, clay accent; default), Sage, Fog (grey-blue), Forest, Charcoal (and warm white),
  Ink and Clay. Each has light and dark. `:root` holds Stone; `html[data-palette="<name>"]`
  switches, inside `prefers-color-scheme: dark` for the dark half; `html[data-mode="light"|"dark"]`
  forces a mode. The engine's own colour settings are `!important` on `:root`, so a person's
  "make the background white" still wins over any palette.
- Every palette passes 4.5:1 for small text on background, card and button colours, light and dark
  (checked when the CSS is generated, `/tmp/gr-build/build_css.py` in the build; the numbers are in
  the process notes).
- **Pictures** (one element each, CSS draws every pose; `data-pose` set per step, transition
  time = the time the step has left): `orb` (grows on In, shrinks on Out), `square` (a dot walks
  the corners: box breathing), `pulse` (rings, hand on chest), `wings` (left/right, butterfly),
  `body` (a figure, the part named lights), `squeeze` (tight/loose, tense and release), `pebble`
  (tilts and turns, hold an object), `thermo` (warm/cold/cool, cold water), `sweep` (a dot on an
  arc, look around), `horizon` (a sun rising over two drifting hills, calm place).
- Reduce Motion: every transition and animation off; poses jump, words and counts carry the pace.

## Options (the Options screen writes `settings:self` the way `set_setting` does)

| Key | Values | Default |
|---|---|---|
| `theme.palette` | stone, sage, fog, forest, charcoal, clay | stone |
| `theme.mode` | system, light, dark | system |
| `exercise.default` | last or any activity id | last |
| `session.minutes` | 1, 2, 3, 5 (breathing only) | 3 |
| `breath.pace` | slower (×1.25), usual, faster (×0.8) | usual |
| `haptics.mode` | on, off | on |
| `sound.mode` | off, tones | off |
| `open.start` | home, last (start the last one right away when opened, e.g. from the widget) | home |
