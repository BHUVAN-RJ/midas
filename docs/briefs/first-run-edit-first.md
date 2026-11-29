# Brief: first run, edit first (founder, 2026-11-23 to 2026-11-28)

The product guideline for a new install's first minute. The founder approved the mockup on
2026-11-28 ("this is the finalized product we need to build") and said to build it for the next
TestFlight build after 47. Source of truth for every word, size and motion:
`docs/mockups/onboarding-edit-first-2026-11-23.html` (open it, use the side panel's step jumps).
Decision record: `docs/PRODUCT.md` section 2, "Plan additions, 2026-11-28: first run, edit first".
Design language: `docs/DESIGN.md` (SF Pro everywhere, the Midas hand only where this brief names it,
palette 2.1 + Volt uses below, no gradients, no spring bounces). Words: `docs/WRITING.md`.

## 1. The guideline in one line

A new person's first act in Midas is to change a real Sidekick with their own words, and it works.
Then Midas says who it is, asks their name, saves a passkey, and shows them Jess.

## 2. The flow (each step is final; follow the mockup exactly)

| # | Screen | Words | Behaviour |
|---|---|---|---|
| 1 | Their own Reminders Sidekick, full screen, four sample reminders (Call Mom, Buy milk, Book the dentist, Water the plants; mockup pick B1) | Card near the middle: **Change This Sidekick** / "Swipe down with three fingers." / small **Sign In** | Three-finger hint animation. The Sidekick is real: it is this person's Reminders, kept after onboarding. |
| 2 | Edit (the existing repair mode: rim, Edit tag, pill, Undo/Clear) | Ask card, same glass card as step 3, raised toward the middle: **Say** / **"Make the font handwritten"** (big, bold), then three font chips Handwritten / Rounded / Typewriter (mockup pick A2) | Speaking, typing or tapping a chip fills the pill; Send runs a real repair. Mic permission is asked at the first swipe. The AI consent sheet (`AIConsent.swift`, words unchanged) shows before the first Send. |
| 3 | The changed Sidekick | Card in the middle: **Make It Truly Yours** / "Change how any Sidekick looks, what it says and what it does." / two plain-text boxes side by side: **Personalize More** (paper fill, ink outline) and **Continue to Sign In** (ink fill) | Personalize More opens Edit again (no ask card) and starts playing-around mode: after each later change no card comes back; a black **Continue to Sign In** button appears at the top right the moment Personalize More is tapped and stays, Edit included (below the page's own top-right button), and tapping it goes to step 4 (founder, 2026-11-28). Without Personalize More, Cancel or Undo back to no change returns to step 1. |
| 4 | Reminders shrinks into its tile on the home grid; the grid blurs | Midas card: **Midas** (the hand) then "Software with a personal touch" typed out | The card hugs the two lines while typing, no empty space. |
| 5 | Same card grows open (height animates, then rows rise in one by one) | **What should we call you?** (the Midas hand), field "Your name", **Continue** (off until a name), **Sign In** | No extra Continue between 4 and 5. |
| 6 | Apple's passkey sheet only | Apple's words | No Midas words over the sheet ("No passwords. Just passkey." is dropped). |
| 7 | Midas home | Home title "Midas" (the hand), Sidekick tiles with soft shadows, plain paper background, glass initial at top right | Jess and Make keep their current icons. Make is untouched (the founder's own work). |
| 8 | Jess spotlight, once per install, forced | Home blurs and dims; Jess's tile lifts with a Volt ring and glow; glass card from the bottom: **Jess** (SF Pro) / a bubble where requests type in with a caret ("Remind me to call Mom at 6", "I just drank two glasses", "Add milk to my list", "Make Reminders pink"), Jess's orb listens then thinks, the Sidekick that handles each lights up with its name and a Volt check / "**Ask for anything.** Jess does it, in any Sidekick." (Volt underline on the first sentence; mockup pick J1) / **OK** | No other tap until OK. Requests loop, about 3 s each. |

Sign In (steps 1 and 5) opens Apple's sheet for an existing passkey and goes straight to home.

## 3. Concrete product decisions (made 2026-11-28, so the builder does not have to)

1. **A guest account from the first second.** Repairs need a session, so the first open creates a
   server account with no credential (a guest session) and gives it the Reminders Sidekick. Step 6
   attaches the passkey and the name to that same account. If the person never finishes, the guest
   account and its data stay on that phone only; nothing is lost if they reopen the app (they resume
   at the step they left, with their changes).
2. **Sign In replaces the guest.** Sign In with an existing passkey switches to that account; the
   guest account and its Reminders changes are discarded (founder: an existing user has their own
   Reminders). No merge.
3. **The edit is real, not simulated.** It uses the live repair pipeline (fast settings lane). Font
   is a setting (founder, 2026-11-26, "Font family and bold are settings"): if the Reminders settings
   catalogue still lacks a font family setting, add one with the three chip values; "Handwritten" is
   the Midas hand (Caveat Bold, the same file as the wordmark), served with the page. A slow code-lane
   request does not block the flow: steps 3 onward continue and the change lands later.
4. **Exactly what is removed:** Touch and Hold, the black hole intro, the old Midas popup sign-in
   ("The personal touch your apps need"), and the four teach cards (Edit Any Sidekick, Go Back, Make,
   Delete). `WelcomeView` stays only for a signed-out phone that already finished first run.
5. **Shown once.** The whole first run and the Jess spotlight show once per install (a `UserDefaults`
   flag, like the old one); never to someone already signed in.
6. **The word is Sidekick**, never "app", on every screen of this flow (founder, 2026-11-28).
7. **Accessibility:** VoiceOver gets a "Swipe to Edit" button on step 1 in place of the three-finger
   gesture; Reduce Motion drops the shrink, the grow and the typing (show final states).

## 4. Out of scope

Make and its "Built by Hand" sheet (the founder's own work). Repair engine changes beyond the font
setting. Any Sidekick other than Reminders (one app at a time, `docs/PRODUCT.md`). Live deploy and
the TestFlight upload (the lead raises those at their step).

## 5. Keep list (do not delete)

Every file under `docs/mockups/`, every existing test, `WelcomeView.swift`, `AIConsent.swift`,
`PasskeyAuthenticator.swift`, `MakeHomeView.swift`, `MakeWelcomeSheet.swift`, the repair files
(`Repair*.swift`), `JessOrb` code. Old onboarding files may be deleted only once nothing references
them; list each deleted file in the hand-back.

## 6. Done means

- The flow above runs on the Midas Test scheme on a leased simulator (`scripts/sim.sh`), staging
  server, from a fresh install: screenshots of each of the 8 steps, compared side by side with the
  mockup's 8 steps.
- New tests for: the guest session (create, attach passkey, Sign In discards guest), the font
  setting (catalogue entry, the page applies each value, the tool list includes it), the first-run
  flag (shows once, never to a signed-in person), and the step order.
- `scripts/test-all.sh` passes in full; results reported honestly, including anything still failing.
- No existing test changed except through `test-guardian` with this brief's dated decision.
