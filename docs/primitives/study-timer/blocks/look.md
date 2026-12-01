# Look, navigation and Make It Yours (ST-LOOK, ST-NAV, ST-SET)

| ID | Name | Tag | Default variation |
|---|---|---|---|
| ST-LOOK-01 | Theme, accent, font | core | Auto light/dark, Ember `#E8590C`, system |
| ST-LOOK-02 | Timer face | core | Digits with a thin ring |
| ST-NAV-01 | Home and views | core | Timer home; Today and Tracks one tap away (tab bar) |
| ST-SET-01 | Make It Yours panel | core | Every field of `settings:self`, live |
| ST-SET-02 | Presets | core | Basic, Pomodoro, Study (YPT), Tracker (Toggl), Calm |
| ST-SET-03 | First open | core | Ready to start; no questions |

---

### ST-LOOK-01 Theme, accent, font

`theme` auto/light/dark; `accent` one of 8 swatches; `font` system / rounded / mono / serif.
Tokens: `--bg`, `--card`, `--ink`, `--ink-2`, `--line`, `--accent`, `--amber` (overtime),
`--green` (break). Inside a Sidekick the Midas brand palette does not apply (DESIGN.md).

### ST-LOOK-02 Timer face

**Variations** (`face`): `digits` (big digits, thin progress ring; Session, Be Focused), `ring`
(thick ring with digits inside; Focus To-Do, Apple Clock), `drain` (a colour that drains from top
to bottom, full-screen; Structured, Flow), `minimal` (digits only, no ring; Pomofocus).
`showSeconds` on/off (Timepage seconds called "unnerving", daily-planner research).
Reduced motion: ring and drain update once a second without easing.

### ST-NAV-01 Home and views

**Variations** (`home`): `start` (timer face first; tab bar Timer / Today / Tracks), `today`
(Today first), `tracks` (Tracks list first, ▶ per row: Toggl style). The timer face is never more
than one tap away. No swipe from the left 20 pt (shell back gesture).

### ST-SET-01 Make It Yours

Top-right "⋯" → panel with every field (records.md §4), saved at once; "?" menu holds "Add
Widget" and "How Timer Works" (WIDGETS.md rule). A jess request ("no sound", "make it 45 minutes")
maps to the same fields through `timer.set_setting`.

### ST-SET-02 Presets

| Preset | Sets |
|---|---|
| Basic | countdown 60, overtime count, digits, banner alert, goals on, home start |
| Pomodoro | startMode pomodoro 25/5/15×4, face ring, autoNext false |
| Study (YPT) | startMode stopwatch, home tracks, goals on (day), face minimal, dark |
| Tracker (Toggl) | startMode stopwatch, home tracks, face minimal, endAlert off, forgotHours 4 |
| Calm | countdown 45, face drain, endSound soft, showSeconds false |

Presets change behaviour and look; the person sees the change at once and can undo by picking
Basic.

### ST-SET-03 First open

The face, ready: 60 min, No Task, Start. No questionnaire, no permission prompt, no sign-up (C §1
Focus Keeper questionnaire). Notification permission is the shell's, asked once by the shell. The
AlarmKit prompt appears only when the person picks "Alarm".
