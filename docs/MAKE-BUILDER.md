# Make's builder: building a Sidekick for a Make request

The founder builds each person's first version by hand ("Built by Hand", founder 2026-10-31),
usually with an agent. Whoever builds or changes a Sidekick for a Make request follows these, in
the same change as the page:

1. **Icon, light and dark** (founder, 2026-10-31): `manifest.json` `icon` has `symbol`,
   `background` and `backgroundDark`, both `#RRGGBB`, same hue, the dark one deeper. Artwork the
   shell draws gets both palettes in `shell/Shared/SidekickIcon.swift`. Full rule: `docs/ICONS.md`.
2. **Agent-connected** (founder, 2026-10-21): every action on the page is a tool, the `agent` block
   in `manifest.json` and `tools.js` (CLAUDE.md, "Every Sidekick is agent-connected").
3. **Records** in the unified format only (`$type`, schemas in `manifest.json` `types`).
4. **Words** follow `docs/WRITING.md`; widgets follow `docs/WIDGETS.md`, with light and dark colours.
5. **Repair**: a personal Sidekick gets a repair agent (`runner/agents/<id>.md`), which carries the
   same icon rule through `{{ICONS}}`.
6. **Typed text is never lost** (founder, 2026-11-02, after a To-Do typed in its row was not
   saved): whatever a person types (a new item, an edit, a note) is saved, once, however typing
   ends: Return, the keyboard's Go, tapping away, closing the keyboard, tapping Add again, or the
   page redrawing. A text field sits in a `<form>` whose submit handler calls `preventDefault()`
   (the CSP has `form-action 'none'`; on iPhone Return always submits a form), and Enter while
   `event.isComposing` is left to the keyboard. Each way is a test in a real web view under the
   real CSP: `shell/MidasTests/TodoSidekickTests.swift` is the model.
7. **The page never zooms** (founder, 2026-11-08, CONCERNS 26): the viewport `<meta>` has
   `maximum-scale=1, user-scalable=no` and the style has `html { touch-action: manipulation; }`,
   so a double tap or a burst of taps never zooms the page.
8. **Settings are checked** (founder, 2026-12-01): every part the page draws has a colour and a
   size setting, and a show setting where it can be hidden (a row's title, note, each row action's
   `<verb>-button`, every class in the APP STYLE rules); and the Sidekick has 1-3 behaviour settings
   (a `choice` its SidekickLogic reads with `setting(records, '<key>')` and that changes what the
   view or a plan returns). `backend/scripts/check-sidekick.mjs` fails it otherwise
   (`sidekick-settings-check.mjs`), and the copy's core test checks the same. The scaffold ships
   the row parts' settings and `rows.order`. Behaviour settings go through the setting lane like
   look settings ("put new ones at the top"). The check also holds a made Sidekick to
   `docs/SIDEKICK-REPAIR-READY.md` (`repairReady`, `sidekick-repair-ready-check.mjs`): required
   entries, colour roles and dark defaults matching the page, `on` for text on its own surface,
   contrast as the setting lane counts it, show entries naming their tool, no inline colours or own
   fonts, the engine and catalogue in sync, delete means hide, `repair.keep`.
9. **The fill-in** (founder, 2026-12-01; staging only): after Built, the runner fills the same copy
   in, in the background, with `.claude/skills/create-sidekick/FILL-IN.md`: bounded research, the
   copy's primitives in `tests/PRIMITIVES.md` (its repair agent reads them first), every part's
   settings, behaviour settings, a new test file, the check. It publishes only on top of the
   version it started from (one redo if a repair landed, then it stops). The person is not told.
   Deploying it: `docs/DEPLOY.md` 3.7.1.

The deploy gate checks the manifest (`backend/scripts/bundle-tools.mjs`, `validateManifest`):
`icon.backgroundDark`, when given, must be a colour.
