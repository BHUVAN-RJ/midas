# Reminder, widget, jess

- **Reminder:** one `reminder:daily` (NOTIFICATIONS 4.2), Normal level, made at 8 PM with the
  first habit; "?" → Reminder: time sheet (Save, Turn Off). Quiet once `day:{today}.count` reaches
  `of` (6.6). Notes list the habit names. One iOS slot regardless of the number of habits (the
  reminder-queue agent's server queue is not needed for Habits).
- **Widget** (`widget:main`, version 1): reads `glance:self`. Small: header, ring done/of, "2 Left"
  / "All Done" / "Nothing Due" / "No Habits". Medium: the same plus today's habits ("Done" beside
  each done one). Colours in light/dark pairs. Taps open Habits. Add Widget in the "?" menu.
  The glance is rewritten on every change and on open; at midnight it shows the last written
  state until Habits or a tool writes again.
- **jess** (`manifest.json` agent block, `tools.js`): add, check_in, uncheck, edit, pause, resume,
  archive, restore, remove, set_reminder, share, add_people, invite, set_setting. `context` gives
  today's habits with days done, run, this week, paused, shared; people; friends; reminder time.
