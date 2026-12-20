# Schedule, cue, edit, pause, archive, delete

- New Habit sheet: Habit (name), After (cue, "After" stripped if typed), schedule: Every Day,
  Some Days (weekday circles, Mon first), Times a Week (− / + 1 to 6). Add. Typed text is saved
  when the sheet loses focus (never lost); Cancel discards.
- `edit` changes name, cue (empty string removes it) and schedule; past days stay.
- `pause` one habit or `all`, optional `until` (inclusive); `resume` ends today's pause (a pause
  begun today is dropped, an older one ends yesterday). Menu: Pause All / Resume All.
- `archive` sets `archivedAt` (off Today, days kept); `restore` clears it; "?" → Archived lists them.
- `remove` (Delete) hides: `hidden:habit-<id>` first, then the habit leaves; Undo restores. Its
  day marks stay.
- No cap on the number of habits; the founder's "few at once" is a habit of his, not a rule.
