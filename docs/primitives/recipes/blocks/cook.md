# Cooking (RC-COOK)

The view used with messy hands. Sources: USERS.md 1.4 (L4); APPS.md 3 (differentiators);
TECH.md 6. Written 2026-11-28.

| ID | Name | Tag | Needs |
|---|---|---|---|
| RC-COOK-01 | Cook view | core | page alone |
| RC-COOK-02 | Screen stays on | core | shell: `shell/keep-awake.md` |
| RC-COOK-03 | Step timers | core | shell has it (notification engine, `reminderType: "alarm"`) |
| RC-COOK-04 | Amounts inside steps | core | page alone |
| RC-COOK-05 | Hands-free | on request | voice (jess) |

---

### RC-COOK-01 Cook view

**Variations:** A one step at a time (large text 24 pt, "Step 2 of 7", swipe or tap the right
half for next, left half for back; Pestle, Crouton); B the full recipe in one scroll with the
current step highlighted, tap a step to make it current (Paprika). **Default:** A.

**Anatomy (A).** Top: recipe title small, "Done" (closes). Middle: step text, timer chips inside
it. A pull-up drawer "Ingredients" (scaled, cross-off). Bottom: progress dots. Last step shows
"Cooked" (RC-REC-06). Taps never start within 20 pt of the left edge.

**Words.** "Step 2 of 7", "Ingredients", "Done", "Cooked".

**Tests.** Next on the last step does nothing; Cooked writes the mark; Done keeps the step for
the session (reopen lands on it).

### RC-COOK-02 Screen stays on

**Tag:** core (L4). The cook view writes `request:` kind `screen.keep-awake` `{ on: true }` on
open and `{ on: false }` on Done or leaving. The shell sets `isIdleTimerDisabled` only while
this Sidekick is in front, and clears it after 2 hours. `navigator.wakeLock` is tried first;
whether it works inside Midas's WKWebView is a device test (TECH 6). Setting `keepAwake` off
skips both.

### RC-COOK-03 Step timers

**Tag:** core (L4: "any time... can be clicked on and become a timer"). Times in step text
("bake 25-30 minutes", "1 hour", "45 sec") become chips "⏱ 25 min" (a range uses the lower
end). Tap: writes `reminder:timer-<id>` (records.md 3), `at` now + duration; the chip counts
down; tap again: "Stop Timer?" / "Stop". With the page closed the engine rings it as an alarm
(Silent and Focus) or a notification (`timers` setting). Several timers run at once; a strip
under the top bar shows them.

**Words.** "⏱ 25 min", "Stop Timer?", "Stop", notification title "Bake: Lemon pancakes"
(first verb of the step + recipe) [U].

**Tests.** Tapping "25 min" writes a `reminder:` with `at` 25 min ahead and `reminderType`
"alarm"; Stop deletes it; "25-30 minutes" gives 25.

### RC-COOK-04 Amounts inside steps

**Tag:** core (differentiator; Crouton, Pestle, CookBook). Ingredient names found in a step's
text get the scaled amount after them in grey ("Add the flour **200 g**"). Match on the
ingredient `name`, longest first; one match per ingredient per step.

### RC-COOK-05 Hands-free

**Tag:** on request. "Next", "Back", "Start timer" by voice through jess, or a wave gesture
(needs camera; no).
