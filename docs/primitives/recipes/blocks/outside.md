# Outside the page (RC-OUT)

Sources: APPS.md 3 (widgets, Live Activities, sharing, export); USERS.md 2.2 (H2); `docs/WIDGETS.md`;
`docs/NOTIFICATIONS.md`. Written 2026-11-28.

| ID | Name | Tag | Needs |
|---|---|---|---|
| RC-OUT-01 | Widget "Cook Soon" | core (every Sidekick ships one) | widget builder; `records:` source check (recipe.md 5) |
| RC-OUT-02 | Timer alarms | core | engine as built |
| RC-OUT-03 | Export All | core (H2) | page builds the file; saving it needs the shell (share sheet / Files) |
| RC-OUT-04 | Meal plan | on request | page alone; reads Calendar on request |
| RC-OUT-05 | Household sharing | on request | build 2 sharing |
| RC-OUT-06 | Timer Live Activity | on request | shell lacks Live Activities |

### RC-OUT-01 Widget

Blueprint in `recipe.md` 5: one glance answers "what am I cooking next?"

### RC-OUT-02 Timer alarms

A step timer (RC-COOK-03) is a `reminder:` record with `reminderType: "alarm"`: an AlarmKit
alarm on iOS 26+ that rings through Silent and Focus; declined or older iOS: a Time Sensitive
notification (NOTIFICATIONS.md 4.2). Title "Bake: Lemon pancakes", body the step.

### RC-OUT-03 Export All

"…" → "Export All": every recipe as schema.org Recipe JSON-LD in one `.json` file (the open
format every importer reads; TECH 7), photos as their file URLs. Until the shell can save a file,
the page offers it as a download link (WKWebView download support to check) [U].

### RC-OUT-04 Meal plan

On request (H3 for the minimal user; table stakes for planners). Days of the week with recipes
dropped on them, "Add Week to Groceries".

### RC-OUT-05 Household sharing

On request: one shared recipe book with a partner (build 2 sharing to named people).

### RC-OUT-06 Timer Live Activity

On request: a running timer on the Lock Screen and Dynamic Island (Crouton, Pestle). Shell lacks
Live Activities. Reuse study-timer's briefs, do not write a new one: Lock Screen / Dynamic Island
countdown `docs/primitives/study-timer/shell/live-timer.md`; start/stop from a widget, Control
Center or Siri `docs/primitives/study-timer/shell/timer-controls.md` (study-timer worktree). The
end alert stays the `reminder:` record (RC-OUT-02).
