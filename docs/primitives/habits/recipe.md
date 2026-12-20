# Habits recipe

## Build order (as built 2026-12-19)

1. Scaffold: `node backend/scripts/new-sidekick.mjs --id habits --name "Habits" --like progress
   --icon leaf.fill --colour "#FFE600"` (Lemon tile).
2. `SidekickLogic`: day maths (4 AM day, week start), habits, marks from `day:` records, stats
   (`statsOf`: total, run, this week), plans (14 tools), `viewFor` / `view` / `detail`, the
   sharing mirror, the reminder, `glance` / `widgetRecord`, `context`, `withGlance` (every plan's
   follow-on writes), `SAMPLES`.
3. `SidekickApp`: Today (T1), habit screen (P2 calendar), People, Archived, How; the habit sheet
   (name, After, schedule), the reminder sheet, the "?" menu, Undo toast, Appearance switch.
4. Manifest: types, agent block, catalogue (55 entries), `repair.keep`.
5. `--sync`, `check-sidekick.mjs` until ok; repo tests (`habits-core`, `habits-logic`, platform).

## Look

Midas plain: white / black pages, Lemon `#FFE600` (dark `#FFEE4D`) for the New Habit button; a
done circle is ink with a Lemon tick (dark: Lemon with a black tick). Light and dark built in:
follows the phone, plus Appearance (System, Light, Dark) in the "?" menu (founder, 2026-12-19).
CSS: `:root` light, `@media (prefers-color-scheme: dark) :root` dark, and
`:root[data-theme="light"|"dark"]` copies for the switch.

## Defaults picked (no founder question; brief says pick and note)

| Topic | Default |
|---|---|
| Prototype picks | T1 rows with big tick, P2 month calendar, F1 friends under mine |
| Grace | 2 missed days a week keep the run (`streak.grace` 2/1/0); N-a-week habits: a week keeps the run when its count is met (paused days lower the count), no extra grace |
| Unscheduled check-in | counts as a done day (bonus), never as a miss |
| Skip | no Skip button; missed days fall under the grace; Pause covers sick and travel |
| Reminder | one daily reminder at 8 PM, made with the first habit; Normal level (not Time Sensitive) |
| Week start | Monday (`week.starts`) |
| Friends | one space per person who shares (`<name>'s Habits`); each habit opt-in with Share |
| Widget | small: ring done/of + "2 Left"/"All Done"; medium: + today's list. No ticks from the widget |
