# Look (AL-LOOK)

Inside a Sidekick the Midas brand palette does not apply (todo README). Sources: `USERS` 2
("usable half asleep, in the dark"), `../alarms/ANALYSIS.md` (Clock iOS 26 "so tiny").

| ID | Name | Tag | Default variation |
|---|---|---|---|
| AL-LOOK-01 | Style | core | `look: plain` (Clock: black/white, big thin digits) |
| AL-LOOK-02 | Light / dark | core | `theme: auto` |
| AL-LOOK-03 | Accent | core | `accent: #FF9F0A` (Clock orange) |
| AL-LOOK-04 | 12/24 h | core | `clock24: auto` (phone setting) |

Styles:
- `plain`: system background, digits thin (weight 200), toggles in accent.
- `night`: always dark, dim warm red digits (#FF453A at 80%), for a bedside glance without glare [U].
- `big`: digits 30% larger, bold labels, larger hit areas; half-asleep use.

Tests: every style renders in light and dark; 24 h phone shows "19:30" without AM/PM.
