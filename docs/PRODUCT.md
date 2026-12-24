# Midas: what is being built

State as of 2026-10-08, including the 2026-10-06 bets and falsifiers; section 6 is current as of 2026-10-24. Decisions are dated; where two decisions conflict, the later one wins.

## 1. What Midas is

North star (founder's call, 2026-10-08): Midas is **the last consumer company**. Once everyone
can write their own software, no company needs to exist to make consumer apps; Midas is the one
that closes that era. Framing only: it changes no build, scope or date below. The one-liner
stands alone in public copy; the reasoning is in the midas-intel design doc under
`## North Star, 2026-10-08: The Last Consumer Company`. Never describe Midas as a "consumer
app company".

Mission (founder, 2026-10-11): **Midas exists but does not exist.** The user's apps are front
and centre; Midas stays in the background, almost invisible. No screen keeps telling the user
"you're on Midas". The user should feel they own their apps, not that some company controls
them. Every surface (shell, widgets, Control Center, Spotlight, notifications) is checked
against this. Final wording of the line is open.

A person asks for a small personal app in their own words. Midas builds it, deploys it
privately (no public URL, no directory, no listing) and keeps it working. The apps run inside
one iPhone app, the shell, and their data lives on the Midas backend.

Three names, not to be mixed up (decided 2026-10-04):

- **Midas** is the platform: the app builder, the iPhone shell and the backend. This is the product.
- **Sidekicks** are the mini apps Midas builds and hosts. Each is narrow, one per problem, owned
  by the person who asked for it.
- **jess** is the assistant, an interface layer on top of Midas. Demoted, to be returned to later.
  Returned 2026-10-13 as the voice-first interface (section 2, "Plan additions, 2026-10-13").

## 2. Dates and builds

| Date | Event |
|---|---|
| Thu Oct 8 | Build 1 submitted. Internal TestFlight only (up to 100 internal testers, no review). |
| Mon Oct 12 | Submit build 0.1.0 to Beta App Review for external TestFlight and a public link (founder, 2026-10-11). |
| Oct 13 | Link live (a16z Tech Week). Runs on internal testers. |
| Thu Oct 22 | Build 2 submitted. |
| Oct 21 to 27 | Cost probe; reported Oct 28. |
| Nov 2 | VC application. The goal is real users using the product, not a demo. |

External TestFlight and Beta App Review come after Oct 8 (decided 2026-10-04). Changed
2026-10-11 (founder): submit to Beta App Review as soon as possible, target Mon Oct 12. The
item it displaces is not yet named. The review fallback below still holds. Build 1 has no
slack. Any addition before Nov 2 must name the item it displaces.

Review fallback (2026-10-06): if build 2 or any resubmission is still in review on Nov 2, the
product runs on internal TestFlight only. Beta App Review clearing is an upgrade, never a
dependency.

### Build 1 (submitted Thu Oct 8)

Changed on 2026-10-04: the founder asks each friend what they need, writes the Sidekick by hand
and deploys it to them. The generator is built after this, against the evidence of what people
actually asked for.

<!-- build1-deliverables:start (identical in midas docs/PRODUCT.md and midas-intel design doc; intel/tests/test_build1_deliverables.py checks) -->
Goal, from the decisions of 2026-10-04: friends named by the founder install Midas from
internal TestFlight and use three hand-written Sidekicks, live for a16z Tech Week from Oct 13.
What they ask for is the evidence the generator is built against after Oct 8. Usage metrics
give the stickiness numbers. Success criteria 1 to 3 need the generator and are not tested on
build 1.

"Submitted Oct 8" means: build 1 is processed in App Store Connect and installable by the
internal TestFlight group. No Beta App Review.

The "Done when" lines were proposed on 2026-10-07 from the decisions cited in each item. They
are not founder decisions; the founder edits them.

**D1. Shell.** SwiftUI app on the registered bundle ID. One WKWebView per Sidekick, served
through a WKURLSchemeHandler so each bundle has a real origin. CSP pins `connect-src` to the
platform origin and `script-src` to a per-deploy sha256 hash. No script message handler; no
native API exposed to Sidekicks (transport reversal, 2026-09-26).
Done when: a Sidekick bundle stored in R2 opens in the shell on a phone; a fetch from it to any
other origin is blocked; the project registers no script message handler.

**D2. Name and passkey.** Changed 2026-10-08 from Sign in with Apple. A user types a display
name and creates a passkey (synced through iCloud Keychain); the passkey is the only identity. A
returning user (new phone, reinstall) signs in with the same passkey. No Sidekick implements login.
Done when: a fresh install creates an account from a name and a passkey and the backend holds a
user row and a passkey row; signing in with that passkey after a reinstall returns the same user;
a request without a valid session is rejected.
Changed 2026-10-08 (founder): sign-in is a name (one field) plus a passkey, replacing Sign in
with Apple. The shell asks for it; nothing past the welcome screen is reachable without a
session. Built on branch `agent/auth`, not yet merged.

**D3. Per-Sidekick tokens.** Short-lived, issued by the shell, scope is a list of grants,
enforced server side. Sidekicks call the backend with plain HTTPS fetch.
Done when: a token for one Sidekick cannot read another Sidekick's records without a grant; an
expired token is rejected; nothing a Sidekick sends can widen its scope.

**D4. Op-log server and the build 1 SDK calls.** Ops table, dedup on op_id, server-assigned
sequence, last-write-wins per key in sequence order, cursor sync, claim. SDK: `store.get`,
`store.set`, `store.query`, `store.delete`, `store.claim`, `user.me`, `time.now`. Query is
prefix or single-field equality. Append only: a delete is a tombstone, excluded from query
(reversibility rule, 2026-10-04).
Done when: the same op_id sent twice is applied once; of two writes to one key the higher
sequence wins; `store.claim` on a key returns true for exactly one caller; a deleted record is
absent from query while its ops are still in the table.

**D5. Bundles and private deploy.** Bundles are immutable and versioned in R2; each version
records the op-log sequence it was deployed at. No public URL, no directory, no listing. The
founder deploys a hand-written Sidekick with one command.
Done when: redeploying a Sidekick creates a new version and the previous one is still stored
and launchable; a bundle cannot be fetched without a valid token.

**D6. Three Sidekicks: reminders, calendar, birthdays.** Each keeps all its data through the SDK
(no localStorage, no IndexedDB), with records keyed `type:id` and a manifest: id, name, icon
(SF Symbol name plus background color), `reads`.
Done when: on the founder's phone each one creates, lists, edits and deletes its records, and
the data survives deleting and reinstalling the shell; none of the three bundles references
localStorage or indexedDB.

**D7. Cross-app read with consent.** The calendar declares `reads: ["reminder", "birthday"]`.
The shell, never the Sidekick, shows the consent screen generated from that list the first time
the access is needed; consent adds a grant to the token. Read only. Tapping a reminder on the
calendar opens the reminders Sidekick.
Done when: before consent the calendar receives no reminder or birthday records; after consent
it shows both; a write from the calendar to a `reminder:` key is rejected server side.

**D8. Notifications.** The shell requests notification authorization once, for itself. Its
reminder watcher schedules a local notification for each `reminder:<id>` record
`{ at, title }`. No notification API in the SDK.
Done when: a reminder created for two minutes ahead fires while the shell is in the background;
deleting it before then cancels the notification.

**D9. Usage metrics.** Events carry an anonymous random id, a Sidekick id, open or close, and
server time. Writes are counted per Sidekick per day. No keys, values, titles or text.
Done when: opening a Sidekick adds an open event; no metrics table has a column that can hold
record content.

**D10. Release.** Code signing confirmed against the bundle ID; a throwaway build uploaded first
to prove the pipe; export compliance answered; build 1 uploaded; friends' Apple IDs added to the
internal TestFlight group.
Done when, Oct 8: build 1 shows as ready to test for the internal group. Done when, Oct 13: the
friends added as internal testers have installed it.

Not in build 1 (decided 2026-10-04): the generator, app editing in place, APNs and push,
on-device persistence, sharing, external TestFlight and Beta App Review.

Open, waiting on the founder:

1. Answered: the bundle ID is `com.bhuvanrj.midas`, team `ZQ2JPFYL98` (shell/project.yml).
2. Whether the assistant surface (text field, status line, launcher) and snapshot-on-generate
   stay in build 1 now that the generator has moved out.
3. Whether every friend gets all three Sidekicks or the founder assigns them per person (that
   needs one small assignments table).
4. The shed order if build 1 runs over. Proposed, not answered: D6 birthdays first, then D7's
   consent screen becomes a plain system alert, then D9 shrinks to open events only.
<!-- build1-deliverables:end -->

### Must land after Oct 8 and before Nov 2

- **Generator**: typed request to bundle, deploy gate, launch. Generation and editing on Claude
  Sonnet 5, estimated 3k input and 6k output tokens per app (to be checked against real usage).
- **App editing in place**: regenerate with the previous bundle as context, op log preserved.

Not decided: whether these ship inside the build 2 submission or separately.

### Build 2 (submitted Thu Oct 22)

1. Op-log client persistence and replay, so offline is native.
2. APNs: key, device-token registration, push service.
3. Sharing, fork mode: universal link, recipient path (TestFlight, then deferred deep link),
   copied bundle, new group.
4. Sharing, shared mode: members, share.members, share.mode, server-side push fan-out triggered
   by app data, plus a report button and an owner-side block (guideline 4.7.1).
5. The Amazon order pooler (a shared Sidekick that uses store.claim).

Shed order if build 2 slips: shared mode, then the pooler, then the hosted landing page.
Oct 23 to Nov 1: testers use the apps and the application is written from real numbers.

### Plan additions, 2026-10-09 (appended; everything above still stands)

The founder: the current plan is too slow. These are added where needed and possible, inside
the same time available (no dates move).

**Now to Sun Oct 11 (the founder's "week 2"):** primitives for five Sidekicks, built in parallel
worktrees (`docs/PARALLEL-AGENTS.md` in midas), following the pattern of the reminders work and
the notification engine:

1. Calendar
2. Reminders
3. Birthdays
4. Split (new; build 1 lists three Sidekicks)
5. Notes (new)

Also named 2026-10-08, as a parallel job next to reminders: a lecture recorder. It records
audio continuously, in the background too; transcribes on the device; cleans filler words; and
lets the user chat with it while recording continues. One recording job, one main memory file
written constantly, one chat thread. Before answering, the agent reads what was transcribed
since it last read (nothing already read is read again), so a question asked five minutes later
includes those five minutes. Design is discussed with its own agent.

**Changed 2026-10-11 (founder):** calendar and split are on hold (split involves other people).
Next are **birthdays, notes and a new alarm app**, starting with primitives research: three
research agents, one per category, collect the best-rated apps, what users love and hate, and
**what makes the app complete** (not broken). The completeness study is new: it was missing in
the reminders research and is now part of every Sidekick's research stage (midas-intel
`docs/process/sidekick-design-process.md`, `docs/research/primitives-BRIEF.md`). The founder
knows what he wants for birthdays; notes is open.

**W3, Oct 13 to 18, added:**

1. **AutoEvolve CI. For discussion, Oct 10 or 11; nothing designed yet.** The user is using a
   Sidekick and asks for a change ("I don't like the notifications like this, I want them like
   this"); Midas builds and deploys it. Touches "app editing in place" (must land before Nov 2)
   and "start minimal, rebuild on request" (2026-10-08).
2. **Sharing, a flagship feature.** Was W4 (fork mode, then shared mode); now starts in W3.
3. **Interop between the user's computer and phone.** Purpose open (founder: "I don't know for
   what, but that is something that is needed").

**Open:** what the existing W3 items (op-log client persistence, APNs) and W4 items give way to,
if anything. Shared mode depends on APNs push.

### Plan additions, 2026-10-13: jess, voice first (founder)

jess returns as the voice-first interface to the user's Sidekicks. The user presses the Action
button, speaks, and jess puts the request into the Sidekick that owns it ("add a reminder" goes
to Reminders, "put this on split" goes to Split), or answers from it.

**Now: a voice-first interface for Reminders only.** A local, old-school voice engine on the
phone that translates spoken reminder requests into Reminders actions. Built to be faster than
anything else; no LLM in this path.

**The general idea, for every Sidekick later:**

1. **jess is the first orchestrator.** A fast decision model takes the input and decides which
   Sidekick's agent to call. Founder's direction (2026-10-13): something like **Jev**
   (TypeSafe's fast zero-shot classifier, "System One") orchestrates the whole thing: the
   user's request keeps being passed to it, it returns which Sidekick or agent to use, and that
   agent is invoked. Research: `jev-orchestrator.md`.
2. **One agent per Sidekick.** Each knows only how to serve requests for its own Sidekick; no
   general intelligence is needed there. Midas builds a model per Sidekick.
3. **Escalation.** If the Sidekick's agent cannot fulfill the request, it calls a general model
   that handles everything.
4. **Every Sidekick is agent-ready** through a single-file protocol that is always accurate: the
   agent reads and writes through it, and it serves both the fast deterministic path and the
   model path. Its shape is not decided; options are in the research below.

Founder facts, 2026-10-12 and 13:

- Audio never leaves the phone; transcription is on the device.
- Models are reached through OpenRouter, not Anthropic. Not Gemini.
- jess is never called a Siri replacement in any wording.
- Mixing the old-school path and an LLM into one system is a bad idea (founder). The plan
  above keeps them separate: the Sidekick's own agent first, the general model only on
  escalation.
- The Action button is the way in. Sidekicks get the user's permission for voice when voice is
  used.

Research (midas-intel `docs/research/agent-ready/`): `deterministic-fast-path.md`,
`fast-llm-path.md`, `single-file-protocol.md`, `reminders-voice-engine.md`,
`orchestrator-and-specialists.md`, `openrouter-numbers.md`, `jev-orchestrator.md`.

Facts from the 2026-10-12 code audit that bear on agent-readiness: no machine-readable schema for
any record type; a reminder's meaning lives in the Reminders page JS, with partial hand copies in
Swift (notifications, widget) that already disagree on Done for repeats; the server validates no
record content and does not enforce which Sidekick owns a record type; last write wins on the
whole record.

**Not yet decided:** the protocol beyond the data format (format decided below); whether Jev is the decision model; how a
per-Sidekick model is built; the general model and when escalation happens; the iOS deployment
target (controls need iOS 18); the item this displaces before Nov 2. The 2026-10-07 rule "user
data never goes into prompts" is not restated for the general model.

### Plan additions, 2026-10-13: repair (founder)

In a Sidekick, any user does a gesture (not yet chosen; the founder will draw it on a capture
page). The screen freezes into a drawing layer that does not look like a screenshot; the user
draws (arrow, circle) and speaks the whole time. Two kinds: a bug said out loud ("reminders fire
when I haven't set them") and a change shown on screen ("I don't need this tag here, I need it
here"). The screenshot, drawing and transcript go to a repair agent, which knows the Sidekick's
primitives research and the shell's capabilities and limits, edits **the reporter's own copy
only** and redeploys it. Reminders first; one repair agent per Sidekick category later.

- Every user can trigger it, on their own phone (§3 listed screenshot-to-fix as out; changed
  2026-10-13). The screenshot may leave the phone (founder, 2026-10-13); the 2026-10-07 rule "user
  data never goes into prompts" does not hold for repair. Audio still stays on the phone; only
  the transcript leaves.
- A third kind (founder, 2026-10-13): a **new feature** asked by voice, with or without drawing
  ("I want my reminders to store images as well"). The agent builds it in the user's copy.
- Every repair is logged (all of them, unclassified); classification into categories comes later.
- The agent gets the Sidekick's intel through a tool that pulls what it needs into context (or
  a Reminders subagent); not decided. Its worktree holds only the Sidekick being repaired.
- Decided 2026-10-13 (founder): the agent runs on the founder's always-on Mac mini, on Claude
  Code with the founder's Max subscription, not an API key (API cost). Self-repair was always the
  plan: it is an addition, it displaces nothing.
- Gesture (changed again 2026-10-15, founder, after the phone test): **three fingers swipe down**
  anywhere on the Sidekick, replacing the one-finger circle of earlier the same day (which had
  replaced the 2026-10-13 scribble of two or three zigzags). Founder: "three-finger swipe down is
  a gesture that needs to be intentionally done. It cannot happen unless the person actually
  wants to start fixing." Clashes noted, not solved: VoiceOver (three-finger scroll) and Zoom
  (three-finger drag); the iOS editing gestures use three-finger left, right and pinch, not down.
  Clashes with the left-edge swipe are handled if they happen.
- **Schema changes made by repairs (founder, 2026-10-19): refuse every breaking change, for now.**
  A repair may add optional fields and new record types, and updates the copy's `manifest.json`
  `types` in the same change. A fix that needs to rename a field, change a field's type or add a
  required field is refused and marked failed with the reason. The runner never rewrites a user's
  records; it only reads them (runner-only route `GET /repairs/:id/records`, founder 2026-10-19)
  to check them against the new schema before publishing. The choices were: (a) refuse all for
  now, chosen; (b) allow with migration, the full 2026-10-15 middle path: the runner writes a
  migration and rewrites that user's records unattended in the same deploy (bigger build:
  migration writer, a dry run per user, a way back; a wrong migration means wrong records).
  Revisit when a real repair needs a rename. Built by `agent/repair-data` (CONCERNS §8).
- Permissions (founder, 2026-10-15): Midas asks for the microphone and speech recognition when it
  opens, not at the first repair, so the repair layer never stops for prompts. The repair layer's
  own permission screen is removed. If either is declined, repair still works by typing. Built
  2026-10-15 (`shell/Midas/VoicePermissions.swift`).
  Microphone text, build 22 (founder, 2026-11-01, "fix mic permission text"; guideline
  5.1.1(ii), `docs/WRITING.md` rule 10): "Midas listens when you speak a request or an edit."
- **Shared voice components (founder, 2026-10-15):** repair's voice layer is reused, not rebuilt,
  by every voice feature, the Action button voice reminders first: `VoicePermissions` (asked at
  launch), the on-device transcriber (made configurable: hint words, end on silence, maximum
  length, stop on demand) and the app-wide permission strings. A feature that needs more extends
  the shared component; it never forks it. Voice plan: midas-intel
  `docs/plans/2026-10-13-voice-reminders-v1.md`, "Shared components".
- First phone test, 2026-10-14 (Midas Test, iPhone): crash when listening started (Swift 6
  main-thread check on the audio and speech callbacks); permission screen white on white in dark
  mode; the frozen screen shifted under the status bar, Cancel off screen, the text box hidden by
  the keyboard. One agent now owns repair end to end (founder, 2026-10-15); the four build agents
  are closed.
- Storage: the report's text and metadata go to D1, the screenshot and drawing to R2, linked by
  the report id.
- Per-user copies: each user's Sidekick has its own version pointer; a repair moves only the
  reporter's pointer. Tested.
- Deploy (changed 2026-10-13, later the same day): the runner publishes a repair to **the
  reporter's own live copy** itself, checks it landed, then marks it done, which sends the user's
  notification. No founder step and no staging for user copies. Base Sidekick deploys stay the
  founder's.
- The founder is notified of every request and when a fix is ready to deploy (how: to be built
  later). The user gets no report, only a notification: "The update you requested is done."
  Changed 2026-10-23: the Repair tag shows the result (section 2, "Plan additions, 2026-10-23").
- **Next build item (founder, 2026-10-13): notifications to the founder** for every repair
  request and every fix published, built as soon as possible after the repair merge. Until then
  the runner shows a macOS notification on the Mac mini only.
- Enhancements go to `docs/ENHANCEMENTS.md` (first: match "here" in speech to the drawing).
- Hosting research: midas-intel `docs/research/2026-10-13-repair-agent-hosting.md`.
- **State 2026-10-14:** built and merged to `main` (copies, intake, shell, runner, shell wiring),
  full suite green (guard 36, backend 296, shell 347, midas-intel 31). Not yet on a server or a
  phone. Founder steps before first use: remote migration `0005_repairs.sql`, Worker secret
  `REPAIR_RUNNER_TOKEN`, `claude setup-token` and `runner/install.sh` on the Mac mini (runner
  README), a TestFlight build, then scribbles captured on the phone to tune the gesture.

**jess voice router, founder 2026-10-21 (being built):** the Action button opens jess
listening; a command is routed to the right Sidekick and that Sidekick's action runs. Every action
of every Sidekick is a tool (agent block in `manifest.json` plus `tools.js` handlers, MCP-style);
every agent that builds or changes a Sidekick maintains them. DeepSeek only (Jev later, CONCERNS
§14). Repair requests go straight to the repair agent. Cannot act: a home-page card with the
transcript. Siri phrases later. Plan: midas-intel `docs/plans/2026-10-21-jess-voice-router.md`.

**A published repair is always marked done (founder, 2026-10-21):** when the deploy script
reports that a repair was published to the user's copy, the repair ends `deployed_live` and the user
gets the done notice, even if the read-back check after publishing fails (that failure is logged,
not treated as a failed repair). It happened three times that a published repair showed as "deploy
failed" and the user got no notice.

**Repairs that fix wrong behaviour go to the base (founder, 2026-10-21):** a repair that fixes
behaviour that is wrong for everyone (a bug, not a personal preference) is put into the base
Sidekick, so every user whose copy is built from that base gets it. First case: R J's Reminders
title box that wraps and grows while typing (repair report `13edb182`, 2026-10-16) goes into the
base Reminders. Updating staging means bringing all of staging to the current state, including
such fixes.

**Runner serves live and staging (founder, 2026-10-21):** one repair runner on the Mac mini polls
both the live and the staging Worker and runs each job entirely in its own environment, one job at
a time, so repairs and jess's grow path can be tested on staging without taking the runner off
live.

**jess outside the app (founder, 2026-10-23):** the controls (Control Center, Lock Screen, Action
button as a control) show the written "Jess" as a custom one-colour symbol; the App Shortcut shows
Apple's `waveform` on the `grayBlue` tile (iOS allows only SF Symbols there); the Spotlight platter
is ink with a white symbol; the label stays "Ask jess"; the microphone symbol is retired. Details:
`docs/DESIGN.md` §5a.

**jess's look (founder, 2026-10-22):** while jess listens, the orb's core is Volt (`#CEFF00` light,
`#E7FF85` dark; core only, crisp; idle and thinking stay black/white, done green, not done red).
The jess icon is "Jess" in Caveat Bold, set exactly like the Midas icon. Control Center, the Action
button and Shortcuts keep the `mic` symbol for now (replaced 2026-10-23, "jess outside the app"
above). Details: `docs/DESIGN.md` §5a.

**jess queue, instant acknowledgement and the Workdesk (founder, 2026-10-22):** every jess action
runs exactly once, through a queue: a request that is cut off (iOS ends the time, no network, a
timeout) stays in the queue and is retried later until it is done or definitely not doable; nothing
is ever applied or sent to repair twice. As soon as listening ends, the jess screen shows a small
notification at its top ("Task added" / "I'll get it done") over the circling orb, so the person
knows they can leave. jess gets a Workdesk: a log of every task jess has done (and, later, tasks the
person can pick up and continue). Both are designed in the Midas theme. Listening colour and the
jess icon are being redesigned (the earlier palette options were rejected).
Finalized by the founder, 2026-10-22 (mockup `docs/mockups/jess-workdesk-2026-10-22.html`; replaces
the notice above):
- Layout W4 stack: orb at the bottom centre, tasks at the top; the newest as one big card, the next
  two as slim cards (one size), two more tucked behind showing only their edges. Try Again always
  on the right of the card.
- Card words: the whole task on top, only the Sidekick's name under it. No status words: the orb
  core (green, red, grey) and its spinner say the status. Status words only where the Sidekick is
  not known yet: "On It" (working), "Waiting for Connection" (cut off).
- Instant acknowledgement is the new card: when listening ends, it comes out of the orb (overshoot
  to 105 %, slow settle, 820 ms) and the stack moves down one slot (700 ms, starting 80 ms after).
- Repair is a wait: the card stays grey until the repair is live and the server has re-run the
  request once, then the same card turns green or red and moves to the top. A plain repair (not a
  grow) stays grey until its done notice arrives (matched by reportId), then turns green, no re-run.
- Scrolling A, carousel ("for now, we will decide later"): one slot per card, snaps on release; no
  scroll bar, no dots.
- Cut off: grey core, "Waiting for Connection", sent again by itself (app open, network back, jess
  screen open, every 15 s on it), never applied twice; Not Done with Try Again after 1 hour.
- No glow on the orb's thinking arc. The jess tile starts listening at once, like the Action button.
- Defaults not objected to: the home result card stays as today (dismissing it does not remove the
  Workdesk task); the button reads Cancel while listening before any words, Done after; the
  Workdesk log keeps the last 200 tasks on the phone.
- Run once on the server: `POST /voice/jess` takes `requestId`; `jess_requests` (migration 0009)
  keeps each answer, so a resend never calls the model, repairs or grows twice; 409 busy while
  running. Phones on build 7 and older send no `requestId` and work as before.
- State 2026-10-22: merged to main (`69f5604`); 0009 applied to staging (backup first) and the
  staging Worker deployed; Midas Test 0.1.0 (8) uploaded to TestFlight. Live: not migrated, not
  deployed (rolled out 2026-10-23, section 6). Not yet seen on a device: the arrival and carousel feel (timings from the HTML mockup).
  Known: a plain repair whose repair fails stays grey (only "done" notices exist).
  Handoff 2026-10-22: the simulator checks in `docs/briefs/jess-workdesk-lead.md` §2b were not run
  before the build 8 upload (unit tests only); the founder tries them on build 8. Live: run
  `node scripts/migrate.mjs --env live` before deploying the live Worker (same order as staging).
- Next (founder, "a bit later"): one design doc every design agent reads first, starting from
  `docs/DESIGN.md`, adding components, spacing and sizes, screen layouts, animation timings.

**jess in the background, one result card, jess for everyone (founder, 2026-10-22):** the usual
flow is "can you set a reminder …" and then leaving the screen: jess keeps working in the background
(iOS background time) and the action is still applied. No iOS notification is ever sent for a jess
result. The result is shown only inside Midas, as one card at the top of the home page: green orb
core for done (the Sidekick's own line, e.g. "Added Call mom, tomorrow 9:00 AM"), red core with the
transcript and Try Again for not done. Both kinds stay until dismissed; the separate success banner
is replaced by this card. A result that finished while the app was closed shows on the next open.
jess is a Sidekick every user has by default (assigned to existing users and at sign-up): a home
tile that opens the same voice screen as the Action button; for now that screen is all it is.

**jess grows the Sidekick (founder, 2026-10-21; flagged, monitored):** when a spoken request does
not fit a Sidekick's tools (the page cannot do it yet, for example "every 3 weeks", or nothing
supports it, for example care "every 8 hours"), jess does not stop at Not Done: it stores the
request as a pending request, files a feature request to the repair agent with the transcript, and
shows "Sent to repair". When the repair is published to that user's copy, the backend (the repair
runner) runs the pending request again automatically against the new tools (with its original time and time zone) and its result is
shown. If the repair fails or the re-run still cannot act, the transcript card shows. The feature
sits behind a flag and every step is logged so the founder can review it after use. "That's how it's
supposed to work: malleable software."

**jess router review, founder 2026-10-21:** (1) the Action button entry (App Intent, App Shortcut
short title, control) is named "Ask jess"; Siri phrases unchanged. (2) Apple Reminders import stays
a page button, no voice tool. (3) Snooze is not a voice tool: it is a notification action, not a
page action; the `reminders.snooze` and `care-reminders.snooze` tools are removed. (4) Tool removal
is allowed: a repair that removes a feature removes its tool, `tools.js` handler and test together,
and the runner checks the page no longer offers it (CONCERNS §15). (5) The server reads each
Sidekick's manifest (the user's own copy version) for the agent block and tools; the phone no longer
sends them. (6) One sign-in check per `/voice` request. (7) Tools accept only what the page offers
(same repeat presets, alert steps, interval range and uncomplete window as the page). (8) Care
"every 8 hours" stays Not Done (the page supports 2, 3 or 4 hours).

**Voice reminders, founder 2026-10-15:** saves at once (no Add/Undo card): Action button, speak,
leave; a small banner at the top of Midas says added, or not done with the transcript. DeepSeek
only (eval 2026-10-16; integrated without a second run, founder 2026-10-17). Every
attempt (transcript, model reply, result) is logged to a separate D1 table `voice_logs` for
analysis, never mixed with people's data; later reduced to errors only (founder, 2026-10-19). The orb (jess) is Midas black and white; glow and violet core are
being prototyped. Plan: midas-intel `docs/plans/2026-10-13-voice-reminders-v1.md`.

**Order, founder 2026-10-13 (later):** the foundation first: **one stored data format for every
Sidekick**, the same format all agents use, so every Sidekick works with LLMs, Midas's own and
outside ones (Claude, OpenAI). Chosen for how easy it is to connect to Midas and to other systems.
Research first, then the founder decides. After that: the data rework and every doc updated to
it; then the Action button feature; then the voice router.

**Data format, decided by the founder 2026-10-13:** JSON records, one JSON Schema per record type
(option 1 of midas-intel `docs/research/agent-ready/data-format-interop-standards.md`). Chosen for
flexibility. Each user's Sidekick owns its schema and can change it freely, including after it is
shared (the copy belongs to the friend). What is shared and synced between people is only a
Sidekick's **core** data, marked when the Sidekick is built (Split: the amount owed and who owes
it). Everything else is personal. Scale is not a concern: each Sidekick serves a handful of
people. Harder cases (several people running different versions on one shared record) are handled
when a Sidekick needs them.

**Old formats retired (founder, 2026-10-20):** live and staging are converted to the unified data format (live dry run after the conversion: 0 writes). The upgrade-on-read code, the shell's epoch-millisecond and `body` fallbacks and the one-time migration tools are retired: no code reads or writes an old record shape. The migration scripts are kept only as history in `docs/legacy/code/` (not run, not tested). The server refuses every save that comes from a Sidekick version without schema types (the bundles from before the unified data rework, build 2 and older); it no longer lets them through unchecked (founder, 2026-10-20).

Held for when the voice work starts:

- The voice reminders plan, midas-intel `docs/plans/2026-10-13-voice-reminders-v1.md`, is not yet
  read by the founder. He reads it before implementation starts.
- Voice router: ask the founder for more details before building it or starting its agent.
- jess's look: the founder's design from his earlier project Job Autopilot (a circle with a blob
  inside), used at first and possibly converted to the Midas theme and `docs/DESIGN.md`. Remind
  him and take it from him then.

### Plan additions, 2026-10-23: repair UX upgrade, Make, push (founder)

**Repair UX upgrade, built and merged 2026-10-23** (founder: repair "is not part of our actual
Midas workflow, and that is not acceptable"; "I need this done right now"). Brief
`docs/briefs/repair-ux-upgrade.md`, mockup `docs/mockups/repair-feedback-2026-10-23.html`.

- **O4:** after the three-finger swipe, jess's orb pops out and drops into the left slot of the
  bottom bar. One orb on screen.
- **B3:** the bottom bar is a floating pill (orb, words, round send arrow); voice starts on its own,
  typing still works. Small Undo and Clear pills above it, **B+2**: frosted, active only when
  something is drawn; off, the words dim but stay readable.
- **V1 glow, then G+1:** a Volt rim on an ink line stays on from the swipe until Send or Cancel.
  G+1 (replaces L1): thicker and brighter, and it grows with the voice while the person speaks.
- **Repair tag:** drops out of the island while repair mode is on. **T1c Send:** the screenshot
  slips in under the tag, small swell, "Repair" becomes "Repairing". **S2:** the tag shows only on
  the Sidekick being repaired and shows the result there.
- **Fix live while on the Sidekick:** "Repair done. Tap to update"; tapping it updates the page,
  **U4** (the tag grows into the page). **Fix live while away:** the copy updates in the
  background; on return the page is already new and the tag shows "Fixed" for 1 second.
- **Results:** fixed, already there, couldn't fix, each with the runner's one-line summary. A
  runner `no_change` is now "Already there", never "failed" (migration `0010_repair_result.sql`:
  `result_kind`, `result_summary`; the status stays `failed` with reason "no change").
- **Voice in repair, fixed 2026-10-23:** the spoken words show live in the pill; the orb follows the
  voice level; word times are the recogniser's real ones; stale recogniser callbacks are dropped;
  listening starts again after the recogniser stops, and a voice error goes into the report
  (`voiceError`).
- **Colours:** tomato leaves Midas's own colours; Volt `#CEFF00` is the third colour, with black and
  white. Tomato stays a Sidekick tile colour. Details: `docs/DESIGN.md` §2.2.
- Builds 11 and 13 were set in Xcode only; build 12 carried the upgrade and live words, 14 the L1
  rim, **15 G+1 and B+2** (`052df5e`).

**Deploying (founder, 2026-10-23):** `docs/DEPLOY.md` is the step-by-step guide (order:
migrations, server, Sidekick pages, runner, app; staging first; live is the founder's). Every
command given to the founder starts with `cd` into its absolute folder (rule in `CLAUDE.md`).

**Make (working title, was "Build"; founder, 2026-10-23 and 24):** a default Sidekick for everyone,
like jess. Brief: `docs/briefs/make.md` (decisions, research, storage design); mockup
`docs/mockups/make-2026-10-23.html`.

- Built into the app (a native screen like jess), not a web page. Voice first, typing too; text
  only, no audio kept.
- One thread per request; Make's home is a list of requests, each with a status the founder sets
  by hand. Status shows only in the list.
- The thread uses repair's B3 pill bar. The founder's questions come as **T2 question cards**
  (carousel; tap selects, Send sends); the person can always answer in their own words. Cards are
  made by Claude skills later; the record format comes now.
- No repair on Make or on jess: the swipe there says "Repair not available for this Sidekick." and
  each try is logged.
- The founder has one inbox (staging and live) and gets a push for every message.
- The word "Repair" is not understood by everyone; a new word is being researched.

**Push notifications are built with Make** (founder, 2026-10-23 and 24): Midas has no remote push
yet. Push to the person only for a question card and for "built"; to the founder for every message.
The deferred repair notice "Your app has been repaired." (app closed) uses the same push.

### Plan additions, 2026-10-24: notification levels and layout (founder)

From repair `3365bd8a` (2026-10-24, "Even though they are time they don't come under time
sensitive"), which ended "unsupported": the shell books every notification at the default level.
Mockup: `docs/mockups/notification-levels-2026-10-24.html`. Options and iOS facts: midas-intel
`docs/research/ios-notifications-reference.md`. Open points in CONCERNS §17. **Built and merged
2026-10-25** (`fb6d946` Reminders Sidekick, `6e16ed9` shell; brief `docs/briefs/notification-levels.md`).
Restored here 2026-10-29 after the 2026-10-26 loss (`docs/concerns/2026-10-26-product-md-lost-lines.md`).

- **Layout A, subtitle = Sidekick:** title = the item, subtitle = the Sidekick's name, body = time,
  then notes. Every card has at least two lines and says which Sidekick sent it. "If it looks a
  bit clumsy, we can change it later."
- **Layout F, the Sidekick tile as the picture (communication-notification style), parked:**
  founder likes it; come back to it later. iOS crops the picture to a circle (tile colour and
  symbol, not the rounded square); needs the Communication Notifications capability and
  `INSendMessageIntent`; showing it on locally booked notifications is unverified.
- **Per-Sidekick stacks:** already built (`threadIdentifier` = Sidekick id).
- **Levels the shell builds, each reminder choosing its own** ("we need to have the capability to
  perform both L2 and L3"; every Sidekick gets the same choice). Stored in the reminder as
  `reminderType`: `"normal"` (L2), `"timeSensitive"` (L3), `"alarm"` (L5). **Every timed reminder is
  Time Sensitive unless the person picks otherwise**, including reminders saved before the change:
  - **L2 Active** (today's level).
  - **L3 Time Sensitive:** through Focus and the Scheduled Summary. Entitlement
    `com.apple.developer.usernotifications.time-sensitive`, self-serve.
  - **L5 Alarm (AlarmKit):** rings full screen through Silent and Focus until stopped.
  - **L7 Countdown card after an alarm's snooze** (AlarmKit countdown, a Live Activity).
- **Not built:** L4 Critical (needs Apple's approval), L6 Nag until done ("let's not build nag").
  L1 Passive: not built ("It should work as it is right now").
- **The subtitle is the Sidekick's name as the person sees it;** the person names their Sidekicks.


### Plan additions, 2026-10-25: every repair reaches test-guardian (founder)

Repairs `50ca5522` and `9c699df4` (staging, 2026-10-24, "I don't want the year to be shown")
ended unsupported: the test from the same user's earlier repair `e298466e` ("add year as well")
blocked them, and no repair run since 2026-10-19 had the Agent tool, because the runner denied
"Task" (the Agent tool's own name in Claude Code). Founder: a user reversing their own request is
a valid request and must work as a fix, through the guardian's rules and the sandbox rules, for
all repair jobs.

- **Only test-guardian changes or deletes a test in a user's copy**, unchanged. The runner no
  longer denies "Task"; it denies every other subagent by name (Explore, Plan, general-purpose,
  claude, statusline-setup).
- **The guardian's file gains "Inside a repair job"** (founder's one-time permission,
  2026-10-25): the user's report is the authority, the check command is the full suite, change a
  reversed behaviour's test rather than delete it, log every answer in the copy's
  `TEST_CHANGES.md`. The repair prompts hand the guardian the check command.
- **A test deletion the guardian logged passes the runner**, like a logged change (for a feature
  removed with its tool, 2026-10-21). An unlogged deletion still fails the job.
- **`check-sandbox --agent` also proves the guardian path:** the session has the Agent tool and
  lists test-guardian, the agent reaches the guardian, and Explore and claude are refused.

### Plan additions, 2026-10-30: a separate test guardian for Sidekicks (founder)

Repair `5700cf94` (staging, 2026-10-29, Reminders, add screenshots as reminders) ended
unsupported: the agent built a Photo Reminders list, but adding a list moved Today and Groceries
in the sidebar and `reminders-tools.test.ts` ("moves a list in the sidebar") expects Today to be
last after "after Groceries" and Groceries to be last. The guardian refused because the request
did not say where the list goes. Founder: lists are rearrangeable; "when I ask you to add a new
list, just add it", and tests that pin position or looks must not block a user's request. The
shell stays strict; a repair never touches it anyway (a job only gets `sidekick/` and `tests/`).

- **Two guardians.** `.claude/agents/test-guardian.md` guards the platform (shell, backend,
  runner, sync, auth, sandbox, record schema rules, the shared tests) with its rules unchanged,
  and no longer holds the repair-job sections. `runner/agents/sidekick-test-guardian.md` guards a
  user's copy inside a repair job: the user's request is the authority; accept a test that only
  pins placement, order, a growing count, colours, sizes or wording when the request shifts it,
  even when the request does not say where the new thing goes; refuse only when something the
  user did not ask to change breaks (a tool, saved data, the page, the widget, an earlier
  feature). The runner installs it in each job as `.claude/agents/test-guardian.md`, so the
  agent's session, the hook and the runner's checks keep the one name.
- **New tests check behaviour, not looks.** The repair prompts tell the agent so, and to tell the
  guardian when a blocking test only pins a detail the change shifts.
- **The shared Reminders sidebar tests check relative position** (`reminders-tools.test.ts`
  `create_list`, `move_list`): a new list goes after the list that was last, a moved list sits
  right after the one named. They still fail when a move breaks.
- **The Sidekick guardian is a guard file** (`.claude/hooks/guard_tests.py`): no agent edits it.
  The founder gave a one-time permission, 2026-10-30, for this change to the guard files.

### Plan additions, 2026-10-31: build 22, the public TestFlight build (founder, 2026-10-30/31)

Build 22 is one build with every fix below; it is also the public TestFlight build and the first
App Store submission. Full brief: `docs/briefs/build-22-2026-10-31.md`. Mockups:
`docs/mockups/repair-words-make-welcome-2026-10-31.html` (Final section),
`docs/mockups/settings-delete-2026-10-31.html`, `docs/mockups/water-zero-and-help-2026-10-27.html`.

- **"Repair" is "Edit"** everywhere a person sees it. Code names stay `repair`. After Send the tag
  says **"On it"**, then **"Editing"** (A2). The first 5 sends show the hint **"Close anytime. Edits
  finish on their own."** in a frosted speech bubble (F3) under the pill, fading after 3 s.
- **An edit that could not be made** (founder, 2026-11-01, replacing "Check back in some time."):
  the Edit tag says **"Taking a Deeper Look"** with its orb still spinning (L1; since 2026-11-22 it has the cancelling X, see "An X on the repair tag"), and
  stays until the founder's fix lands, then turns into "Edit done. Tap to update" ("Fixed" if the
  person was away). Goal: a person's first edit always lands, never ends as a failure. A repair
  jess sent says "Taking a Deeper Look" on its Workdesk card until the fix settles it as done. No
  Try Again. The founder gets a push and the job in the Make inbox (what was asked, why it failed,
  the job), fixes it by hand and publishes; the person then gets "The update you requested is
  done." Contract: `docs/briefs/edit-failed-contract.md`. Mockup:
  `docs/mockups/edit-deeper-look-2026-11-01.html`.
- **Make's sender name is "Make"** (push titles, `MAKE_SENDER_NAME`). Make's first open shows the
  C1 sheet once: "Built by Hand" / "I build your first version myself, so it arrives near perfect." /
  "Continue", signed "RJ" in the hand.
- **Voice:** in the Edit layer the keyboard stops listening (words heard stay; tapping the orb
  listens again). jess listening ends 2.5 s after the last word, 30 s at most.
- **Cards:** home shows only Not Done cards, until swiped away sideways; Workdesk cards swipe
  sideways to delete.
- **Work log entries are links** (founder, 2026-10-31, mockup
  `docs/mockups/jess-worklog-links-2026-10-31.html`; merged `5bb4016`): a done Workdesk card opens
  its Sidekick inside jess at the record it changed, marked with a Volt wash (the page asks the
  shell once, store op `focus`). Swipe from the left goes back to jess, a second one goes home. A
  record no longer there opens the page with "Already Deleted". Repair and grow cards stay as they
  are (not links). Pages with it: Reminders, Water, Care Reminders.
- **Settings and delete:** the person's initial top right of the home grid (E1) opens a pushed
  Settings page (S2) with no back arrow (swipe from the left goes home). Press and hold a tile to
  delete a Sidekick, iOS style, then the Midas sheet (C3); jess and Make cannot be deleted. A
  deleted Sidekick comes back through Make. Delete Account: alert A1, then "Your account will be
  deleted within 7 days." (X1); the server records the request and alerts the founder, who
  carries out the deletion. Migration `0013_settings_delete.sql`.
  **Carrying out a deletion (founder, 2026-11-02, "Go ahead and build"):** account deletion
  removes the person's rows for real, including their op log (`ops`), and their R2 files and
  Edit job folders on the runner: the one exception to "the op log is append only" (2026-10-04)
  and "the Worker never deletes" (no data loss, 2026-10-10). It runs only when the founder carries
  out a request the person made, through `backend/scripts/delete-account.mjs` and a founder-only
  token (`ACCOUNT_DELETION_TOKEN`); the founder's own account is never deleted this way. A daily
  cron re-sends an alert that reached no phone and reminds the founder on day 6. Cloudflare plan:
  Workers Free (D1 Time Travel keeps 7 days). Migration `0014_account_deletion.sql`; brief
  `docs/briefs/account-deletion-2026-11-02.md`.
- **Water:** the widget at 0 L shows a low tide (option A, `floor` 0.1); a drink can be removed
  from today or an earlier day (`hydration.remove`).
- **Reminders:** the Alert choice is also in the keyboard toolbar; an hourly time ticked early
  counts. Apple "Urgent" cannot import as Alarm: EventKit does not expose the flag.
- **Icons:** every Sidekick tile has a light and a dark variant (`icon.backgroundDark`); repair
  and Make's builder always write both (`docs/ICONS.md`, `docs/MAKE-BUILDER.md`).
- **New accounts** get jess, Make, Reminders, Water and To-Do (merged `e81e6cd`, 2026-11-02).
  Decided 2026-11-01 (founder: "every account gets a to do, reminders, hydration"): every account,
  new and existing, gets three Sidekicks besides jess and Make: `reminders`, `hydration` (Water)
  and `todo` (To-Do). Care Reminders is a form of Reminders and is not added. Sign-up assigns all
  five; existing accounts get the three through a one-off script that never gives back a Sidekick
  the person deleted (`removed_at`, migration 0013).
  Home order after jess and Make: Reminders, Water, To-Do (the order above).
- **App Store:** `/privacy` and `/support` on the live Worker, drafts in
  `docs/briefs/app-store-submission.md`. Contact `bhuvanrj73@gmail.com`.
  The founder's legal name is not on the privacy page (founder, 2026-11-02: "keep it out").
- **Onboarding** (built, merged `ea73251` and `abbc6b2`; brief `docs/briefs/onboarding-build.md`):
  "Touch and Hold", the first-open animation (black hole, icons into the grid), then the Midas
  popup with "The personal touch your apps need" typed out. **Sign-in is on that popup** (founder,
  2026-11-01, "We're merging 1 and 2 into one"): a name field, Get Started (passkey sheet, create)
  and Sign In (passkey sheet, existing account); the icons behind blur. There is no separate
  sign-in screen on a new install; `WelcomeView` shows only on a signed-out phone after that.
  Right after sign-in, a swipe-over of four cards, each a looping demo in the Add Widget demo
  style: "Edit Any Sidekick" (three-finger swipe down), "Go Back" (swipe from the left edge),
  "Make a Sidekick", "Delete a Sidekick" (press and hold). No Skip; "Next" between cards,
  "Continue" on the last. Animation, popup and cards show once per install (a `UserDefaults`
  flag), never to someone already signed in. Mockups
  `docs/mockups/onboarding-full-2026-11-01.html`, `docs/mockups/onboarding-teach-2026-10-31.html`
  (K4, T2).

### Plan additions, 2026-10-25: Water, a hydration Sidekick for Amogh (founder)

Plan: `docs/briefs/hydration-sidekick.md`. Look: "E. Tide" (`docs/mockups/hydration-2026-10-24.html`).
Research: midas-intel `docs/research/2026-10-24-hydration-apps.md`. Built and merged 2026-10-25
(`5ec5ac6`, `a3aa119`, `0355b13`). On staging since 2026-10-25 (accounts "test" and "R J"); not
live yet. The widget fix below is in build 17 (2026-10-26). Build 18 (2026-10-26) adds the
last-opened default, the "Add to Home Screen" sheet, the Glass icon and the Reminders widget on the
builder; Midas Test first, then live (founder, 2026-10-26). Build 19 fixes a crash found on
build 18 (2026-10-26 21:00): a notification button pressed with Midas in the background aborted
the app, because the notification callbacks answered iOS off the main thread (old code, since the
notification engine). Both now answer on the main actor (`ShellServices.swift`).
Build 20 (2026-10-27): the empty-day widget fix, Sidekicks first in the gallery, one Water
widget, and the Widget button on Water's Today (decisions below). Water deployed to staging.

**Widget builder: light and dark for every widget (founder, 2026-10-27, build 21).** Seen on build 20
in dark mode: Water's widget kept its light sand and sea while its text turned white (system
colour), white on light. Founder: "we forgot to build a dark mode for the widget builder itself...
add this [to the widget builder] cause every widget built should have these light and dark modes
and to be used as needed."
- Every explicit colour in a widget description (background, fill, text, button, symbol, chart) is a
  `{ light, dark }` pair; the builder draws the one that matches the phone's appearance.
- Text and symbols over a widget's own background never fall back to the system colour: the
  builder picks a readable ink for that background in each mode, so white on light cannot happen.
- A single colour from an older page still draws: the builder derives the dark one, so nothing
  already placed breaks; the checker and `docs/WIDGETS.md` tell every new or repaired widget to
  give both. Water sends its night Tide colours; Reminders gets pairs too.
- Tests render light and dark and check that text contrasts with what is behind it.

**Widget taps at once (founder, 2026-10-27: "clicking the button doesn't update it instantly. It
takes a couple of seconds").** The tap's intent runs in the app, which iOS wakes in the background
first. Build 21 runs it in the widget extension: the tap is queued and the widget redraws from the
tap preview (build 17); the app applies queued taps when it next runs. Reminder ticks the same.
Alarm and Live Activity buttons stay in the app. Until the app runs, a widget drink is not yet
backed up and Water can still remind inside its 45-minute quiet; the quiet then counts from the
tap's time.

Build 21 (2026-10-27): light and dark for every widget, and widget taps in the extension (both
above). Water and Reminders deployed to staging. Reminders deployed to live 2026-10-27
(`20261027T205201882Z-e848e5c7`); two live personal copies left as they are (below).

**Personal copies stay personal (founder, 2026-10-27).** "let each user have their own personal
changes in their personal copies and it should not affect anything else." A repaired copy (e.g. a
colour, the year on Today) is left by a base deploy and is not merged or reset unless the founder
asks; the deploy's "LEFT ... needs merge" line is expected, not an open item. Left on live:
`PrGgyZ7ZCO7mo3wKxuShcA` (year on Today) and Bhumi `Gp9BeoMrdPjuKLBHY4s2jg` (lilac Today, her
three-list copy); on staging R J's copy.

**Water's help menu replaces the title and the Widget button (founder, 2026-10-27,
`docs/mockups/water-zero-and-help-2026-10-27.html`, part 2, option C).** "I like the question mark.
Let it be a question mark... Add Widget and How Water Works. Those two... I like option C, the small
menu... but I don't need the red circle. Design should be subtle... I like the 1-day streak on the
top left instead of the water itself." The founder had already seen the how-to once and could not
get back to it.
- Today's top row: the streak chip on the left (the "Water" title goes), a quiet "?" on the right.
- "?" opens a small menu: Add Widget (the Add to Home Screen sheet; only on a build that has it)
  and How Water Works (a short screen). Always there, also after a widget is placed.
- The Widget button leaves the bottom bar: Log and Settings only. The page no longer asks the
  shell whether the widget is placed.
- Design language: controls that are there "if I want to" are quiet (`docs/DESIGN.md` 1a).

- **Water** (`sidekicks/hydration/`). Icon: "D · Glass", an ink tumbler on sand with the sea inside
  (founder, 2026-10-26; `docs/mockups/water-icon-2026-10-26.html`), drawn by the shell
  (`SidekickIcon.swift`); the catalog's Turquoise `drop.fill` is only the fallback.
  - Logging with presets, a custom amount and undo.
  - ml, L or oz. Everything is stored in ml; the unit is display only.
  - A streak: a day counts when the goal is met.
  - The Tide look: sand by day, the sea rising with the day's total; a night sea in dark mode.
  - On first open, Amogh sets the daily goal and the unit.
  - Screens: Today, Log, Settings.
  - 6 jess tools: `hydration.log`, `undo`, `today`, `set_goal`, `set_unit`, `set_reminders`.
- **Reminders that are right** (the research's top complaint was a reminder right after drinking
  or after the goal):
  - They fire only between a start and an end time (`endTime`).
  - Once the goal is met, they stop for the day; tomorrow's come back.
  - After any drink, logged on the page or on the widget, they stay quiet for 45 minutes (`listen`).
  - Defaults: 9:00–21:00, every 2 hours.
- **The widget logs water from the Home Screen**:
  - The Tide sea fills to the day's share.
  - Amount and goal show in the person's unit.
  - The streak, and preset buttons.
  - A week chart.
  - The day starts again at midnight without opening Water.
  - Fixed 2026-10-26 (founder: "+0.25 L saves but the widget does not change until Midas opens"):
    a tap that waits for the app now shows on the widget at once. The app publishes the records of
    every Sidekick with a widget; the widget refills itself with the waiting taps
    (`shell/Midas/SidekickWidgetTapPreview.swift`, `ba220e5`). General for every Sidekick widget.
  - Gallery order (founder, 2026-10-27: "lets get the folder things of all sidekicks to the front
    (in the list it should be the first)"): "Sidekicks" (the folder widget, small only) first, then
    "Sidekick" (`MidasWidgetsBundle.swift`). Adding the Sidekick widget swipes past the one
    Sidekicks page. Replaces "Sidekick first, no swipe" (2026-10-26).
  - One Water widget (founder, 2026-10-27: "in the water, there are still two options, like Water
    Today and Water Week, which should not be the case"): `widget:today`, named "Water"; small and
    medium show the day, large adds the week chart. The page deletes `widget:week`. The key stays
    `widget:today` so widgets already placed keep working.
  - Empty day fixed 2026-10-27 (`ac56453`): with nothing logged yet there is no `water:{today}`
    record; the fill's value resolved to nothing and the whole widget showed "Open Midas" (founder's
    phone, build 18). A missing fill value now draws an empty sea at "0 L".
- **Adding the widget, approved 2026-10-25/26, built 2026-10-26 (build 18):**
  - A newly added "Sidekick" widget shows the last Sidekick opened that has a widget (`745ec18`).
    A widget with nothing picked follows the last one opened; a picked one never changes.
  - An "Add to Home Screen" sheet in the iOS 26/27 look, the founder's chosen demo
    (`docs/mockups/widget-howto-demo-2026-10-25.html`) ported to SwiftUI
    (`shell/Midas/HomeScreenWidgetSheet*.swift`). It plays the steps, spotlights the Sidekick
    widget and lands the asking Sidekick's own small widget on the Home Screen (Water shows Water).
    No "pick the Sidekick" step: the last-opened default already picks it. Reduce Motion: the four
    steps as a still list. A Sidekicks folder version exists with no entry point yet.
  - Any Sidekick opens it by writing `request:<id>` `{ kind: "home-screen.widget", widget:
    "sidekick" }`; a page asks the shell (`{op:"shell"}`) which request kinds it supports and hides
    its entry on older builds. Rule for every Sidekick with a widget: `docs/WIDGETS.md`, reaches
    every repair agent through `{{WIDGETS}}`. Reminders has no entry yet.
  - Where it opens (founder, 2026-10-27, option A of
    `docs/mockups/water-add-widget-entry-2026-10-27.html`: "remove the add to home screen +" from
    Settings; "Let's go with A, but as soon as the widget is added, let's remove it. It should only
    be visible until the widget is added. Also, the log and settings should rearrange once the
    widget button is removed."): a "Widget" button in Water's bottom bar on Today, after Log and
    Settings. Shown only while no Water widget is on the Home Screen (the page asks the shell
    `{op:"widget-placed"}`, on open and on return); hidden, Log and Settings re-centre. Settings has
    no Add to Home Screen row. Builds 18 and 19 cannot answer, so they show no button.
  - Not possible: placing a widget for the person; iOS has no call for it (iOS 27 SDK, WidgetKit).
- **Shell additions (new app build), general for any Sidekick:**
  - Widget day keys `{today}`.
  - `format` (ml/L/oz) on text.
  - A streak source.
  - The `fill` piece and widget `background`.
  - `limit` on summed sources.
  - Reminder `endTime` and `listen`.
  - Syntax: `docs/WIDGETS.md`, `docs/NOTIFICATIONS.md`.
- **Repair: every personal Sidekick has a repair agent; only jess and Make have none.**
  `runner/agents/hydration.md`.
- **Limits as built:**
  - Widgets don't animate on iOS, so the wave on the widget is still.
  - An app build older than this one shows a plain widget: ring, amount in ml, buttons.
- **Ship:** staging (account "test") → Midas Test on the founder's phone → TestFlight (new build) →
  live, `assign-sidekick.mjs "Amogh" hydration --env live`.

### Plan additions, 2026-10-31: To-Do, a Sidekick from the to-do primitive (founder)

Founder, 2026-10-31: "I have added everything, my selections. Let's implement that. It's
primitives, so the user can change however he wants." Brief: `docs/briefs/todo-sidekick.md`.
Spec: `docs/primitives/todo/`. Reference: `docs/mockups/todo-primitive-2026-10-31.html`.
Built 2026-10-31, page only (no shell change); not deployed, not committed (the lead reviews).

- **To-Do** (`sidekicks/todo/`): Today, Upcoming, Someday, Logbook, Trash and own lists; natural
  language entry ("Call dad tomorrow at 5pm #personal every week"); repeats daily, weekdays,
  weekly, monthly, on schedule or after done; subtasks, icon, colour, deadline, part of day;
  swipes, long-press menu, drag between rows; Undo; Apple Reminders import. Icon
  `checklist.checked` on Chartreuse.
- **Make It Yours** (top-bar button): every option of the primitive, and the presets Mine, Paper,
  Notebook, Soft, Wallpaper, Heat. The start ("Mine") is the founder's own selections: Notebook
  look, check at the end, chimes, All Done, done ones stay, New Row, Tabs, Carry Over.
- **Records:** a to-do is `reminder:<id>` (`todo.item`), so a timed to-do notifies through the
  engine as built; it has `at` and `timeZone` only with a day and a time; an untimed one is valid
  and never notifies. Its repeat is `recur` (the engine's `repeat` has no weekday rule). Delete
  moves to the Trash (`deletedAt`) for 30 days. `list:<id>`, `settings:self`. Details:
  `docs/primitives/todo/records.md`.
- **10 jess tools:** `todo.add`, `complete`, `uncomplete`, `move`, `edit`, `delete`, `restore`,
  `search`, `today`, `set_setting`.
- **Repair:** `runner/agents/todo.md`.
- **Not built yet:** a widget (the shell's `reminder:` Today source lists only to-dos with a time
  today, so untimed and carried-over to-dos need a new source: shell work); voice tools for lists,
  subtasks, icon, colour and deadline; every N, yearly, chosen weekdays and end dates.

### Plan additions, 2026-11-02: every Sidekick ships a widget; worktrees cleared after merge (founder)

- **Every new Sidekick ships a widget**, at least the small size, next to the agent block and the
  repair agent. The blueprint is a spec table in the Sidekick's brief (one glance answers; sizes;
  states; records read; light and dark); the agent writes and builds it without sign-off, and the
  founder sees the renders after. jess and Make have none. Template and done checks:
  `docs/WIDGETS.md`, "Every Sidekick ships a widget"; short rule in `CLAUDE.md`.
- **Add Widget lives in a quiet "?" menu** (with "How <Sidekick> Works") for every Sidekick with a
  widget, as in Water (2026-10-27, option C). Replaces the bottom-bar Widget button rule.
- **Gaps** (To-Do's Today needs a new shell source; Reminders and care-reminders lack the "?"
  menu; no blueprint in older briefs): `docs/CONCERNS.md` §25.
- **Worktrees:** right after a merge and a passing suite the lead removes the worktree and branch
  without asking, when safe (merged, clean, agent finished, no simulator lease); otherwise it says
  why. Worktrees from before 2026-11-02 stay until the founder says. `docs/PARALLEL-AGENTS.md`.

### Plan additions, 2026-11-02: build 22 additions, privacy page, Cloudflare logs (founder)

Since "To-Do, a Sidekick from the to-do primitive" above: To-Do is merged and assigned to every
account (`e81e6cd`), and its widget is in build 22 (below).

**Settled 2026-11-01 (merged):**
- Every account gets Reminders, Water and To-Do besides jess and Make, home order after jess and
  Make: Reminders, Water, To-Do (`e81e6cd`; "New accounts" in build 22 above).
- Microphone text: "Midas listens when you speak a request or an edit." Dead-end sweep (guideline
  2.1) fixes merged (`8300bc7`): offline launch with a stored session shows "Can't Connect" +
  "Try Again"; Water's "Can't Open Water" gets "Try Again"; a failed Apple Reminders import shows
  "Import Failed". The sweep's leftover items 4-14 are the founder's call (list held by the
  build22-sweep session; not in a file).

**Build 22 additions (founder, 2026-11-02), each in its own worktree:**
- **AI consent screen** (Apple 5.1.2(i)): one tap before jess and Edit send anything to AI, part of
  onboarding. `agent/ai-consent`.
- **Small fixes** (§6): a jess request waiting on a failed edit stays Not Done after the founder's
  hand fix; a Workdesk card deleted while working comes back as a new card; `scripts/test-all.sh`
  default simulator. `agent/small-fixes`.
- **To-Do widget** is in build 22 (the gap in "To-Do" above and CONCERNS §25). `agent/todo-widget`.
- **Lost-passkey recovery by email** (CONCERNS 5). `agent/account-recovery`.
- **To-Do typed text**: a typed to-do is never lost. `agent/todo-add-fix`.
- **Account deletion paths** (what "deleted within 7 days" covers). `agent/account-deletion`.
- **"That name is taken"** for reviewers stays as is: the review notes tell them to type another
  name.

**Privacy page** (`/privacy`, `backend/src/public-pages.ts`; decided 2026-11-02, page text not
changed yet):
- Edit: "Edits are made by Anthropic's Claude coding assistant on a Midas server" (not "Midas's
  own computer").
- Voice audio never leaves the phone.
- The voice request text log is kept while the account exists and deleted with it.
- Cloudflare server logs are mentioned: they may include IP addresses and are kept 7 days.
- Account deletion: the paths are being built (`agent/account-deletion`).

**Cloudflare Workers Logs pricing** (noted 2026-11-02): from 2026-12-01 Workers Logs move to
Observability pricing. Free: 0.5 GB/day, kept 7 days, no overage. Paid: 50 GB/month included, then
$0.25/GB ingested and $0.10/GB-month stored. Midas's log volume is far below both.

**Order to the App Store (founder, 2026-11-02):** build work, then the founder tests build 22
(Midas Test), then deploys (staging, then live), right before App Store Connect. Steps:
`docs/briefs/public-testflight-prep.md`, "Sequence to public TestFlight".

### Plan additions, 2026-11-08: Money, and jess's camera keeps a receipt (founder)

Founder, 2026-11-08: "build it and make the jess connections and then publish it to staging".
Staging only; live and TestFlight not approved. Design: option **B "Calm"** in
`docs/mockups/money-options-2026-11-07.html`. Plan (parts outdated by the jess camera, build 23):
midas-intel `docs/plans/2026-10-25-money-manager-jess-camera-plan.md`.

- **Money** (`sidekicks/money/`, id `money`): US dollars only, integer cents. The month's total
  big, one bar split by category with percentages, the expenses below; an expense opens with its
  receipt picture and items; a keypad sheet adds or edits (amount, category chips, merchant, date,
  items, Add Receipt from the camera or the photo library via `<input type="file"
  accept="image/*">` and `store.putFile`, shrunk to 2048 px JPEG on the page); Delete with Undo;
  empty state "No Expenses" + Add Expense; quiet "?" menu with How Money Works. Light and dark.
  Icon: "C · Wallet" (founder, 2026-11-09), see "Plan additions, 2026-11-09".
- **Record** `expense:<id>` (`money.expense`) holds everything: `amountCents`, `currency` USD,
  `merchant`, `date`, `category`, `items`, `taxCents`, `tipCents`, `receipt` (`file:<id>`),
  `source` (page, jess, photo), `createdAt`, `updatedAt`. Totals are computed, never stored.
- **Categories:** Groceries, Dining, Transport, Shopping, Bills, Home, Health, Fun, Travel, Other.
  A user adds more through Edit (repair adds enum values, never removes or renames); shipped
  tests check the ten are offered, never that the list is exactly ten.
- **4 jess tools:** `money.add_expense`, `edit_expense`, `delete_expense`, `month_total`. The
  receipt rules live in Money's agent block and tool descriptions, not in jess: the amount is the
  final total paid (never the subtotal, a suggested tip, cash tendered or change), no invented
  date (null, then today), line items, US dates month first. jess is not rewired: a receipt photo
  lands on `money.add_expense` because the router offers every assigned Sidekick's tools.
- **A tool may keep the photo** (one generic mechanism): a tool's `_meta["midas/photo"]` names an
  input field that is not in `inputSchema` (the deploy gate checks it), so the model never sees or
  fills it. When that tool is chosen for a jess request with a photo, the server stores the photo
  as the user's file (R2 `FILES`, `<userId>/<fileId>`, as `POST /files` does) and puts
  `file:<id>` in that field. The phone shows it with `store.fileUrl`, which fetches a file the
  phone does not have from `GET /files/:id`. **No shell change, no new build.** Every other
  request keeps "the photo is never stored". The privacy page's Camera section says so.
- **Repair:** `runner/agents/money.md` and `money` in `TEMPLATE_BY_SIDEKICK`.
- **Not built:** a Money widget (every new Sidekick ships one, 2026-11-02); a sum check on the
  receipt (`check: "total"` in the old plan); the receipt eval set. A photo stored for a done
  answer the phone then does not apply (deleted card, write refused) stays in R2 with no record
  pointing to it (no `DELETE /files`).

### Plan additions, 2026-11-09: Money's Wallet icon, build 24 (founder)

Founder, 2026-11-09: "lets go with C and update the icon everywhere". Concept **C "Wallet"** in
`docs/mockups/money-icon-options-2026-11-09.html`: an ink wallet with a green bill standing out
of it, drawn by the shell like Water's Glass (`SidekickArtwork.moneyWallet`,
`MoneyWalletArtwork` in `shell/Shared/SidekickIcon.swift`), light and dark (`docs/ICONS.md`).

- **Tuned for 29 pt** (the mockup's C went muddy there): no ink outlines and no clasp dot, a
  bigger bill standing higher, a tile-colour gap between bill and wallet, the bill in Money's
  Groceries green pair (`#2E9E5B` by day, `#4CC97A` at night; at least 3:1 on the tile). Before
  and after: `docs/mockups/money-icon-wallet-29pt-2026-11-09.png`.
- **Where it shows:** every place that draws a Sidekick's tile through `SidekickIconView`: the
  home grid, the Sidekicks folder and the folder widget, Make's built screen, Settings' list and
  the delete sheet. The Add to Home Screen sheet draws tile colours, not icons; it takes
  Money's manifest tile, now the bill green (`#2E9E5B` / `#1F7A45`, also the fallback on builds
  before 24). jess's cards and the Workdesk show no Sidekick icons. Money has no widget yet.
- **Build 24** (`CURRENT_PROJECT_VERSION` 24). Tests: `MoneyIconTests` (shell),
  `money-icon.test.ts` (backend).

### Plan additions, 2026-11-07: Sounds, a personal soundboard Sidekick (founder)

The founder's own Sidekick (`sidekicks/soundboard/`, shown as "Sounds"; brief
`docs/briefs/soundboard-sidekick.md`): meme sound clips, each with its GIF as the tile picture,
three across, tap to play, search by name and tags. Page-only, no shell change.

- **Build and go live (founder, 2026-11-07):** "is it built - directly put it to my live - add fahh,
  bruh, and boom and also there is this audio of rahul gandhi - 'khatam, good bye tata' ... if they
  have gifs just add the gif frames as the main icon for that sound". Starters: Fahh, Bruh, Vine
  Boom, Khatam Tata Bye Bye, each with its GIF. Deployed to staging and live and assigned to R J.
- **No adding from the phone (founder, 2026-11-07):** about the "+" Add Sound flow (pick an audio
  file and a GIF): "remove that completely". The page has no add button, no add sheet and no file
  pickers; sounds are added by Midas as starters in the page. Edit (name, tags) and Delete stay.
- **Fifth starter (founder, 2026-11-07):** "add why are you gay to the sound board as well". Key
  `gay`, "Why Are You Gay", after Khatam. Phones already seeded with the first four copy in only
  this one.
- **Sixth starter (founder, 2026-11-08):** "just add the fkn sounds - hindhi one 'oh bhai maro
  mujhe maro'". Key `maro`, "Bhai Maro Mujhe Maro", tags bhai, maro, mujhe, pakistan, cricket,
  after Why Are You Gay: the 2019 World Cup Pakistan fan clip (4.5 s, checked by a Hindi
  transcript: "मारो मुझे मारो"), with the fan's GIF. Phones already seeded with the first five copy in
  only this one. More starters will come the same way ("we will add more later").
- **Seventh starter (founder, 2026-11-08):** "add the happy happy happy cat thing". Key `cat`,
  "Happy Happy Happy", tags happy, cat, dance, after Bhai Maro Mujhe Maro: the jumping kitten
  clip (4.9 s, transcript "Happy, Happy, Happy!") with the kitten's GIF.
- **Eighth starter (founder, 2026-11-08):** "add hindi 'Kuch Bhi' sound effect". Key `kuch`,
  "Kuch Bhi", tags kuch, bhi, arnab, whatever, after Happy Happy Happy: Arnab Goswami's "कुछ भी! कुछ
  भी!" (2.6 s, checked by a Hindi transcript) with his GIF.
- **Icon: A8 Bruh bubble (founder, 2026-11-08):** "lets go with a8 now". A white speech bubble
  saying BRUH on Teal, drawn by the shell (`SoundsBubbleArtwork` in `shell/Shared/SidekickIcon.swift`),
  so it ships in **build 24** (`CURRENT_PROJECT_VERSION` 24). The manifest tile moves to Teal
  `#30D5C8` / `#22958C` with `bubble.left.fill`, the fallback on builds before 24.
- Waiting on the founder: the old man "what the fuck is going on here" clip (source not
  identified).

### Plan additions, 2026-10-15: complaint first (founder)

Midas starts from the person's problem, not from an app request. The first thing Midas asks a
new user is **what their problem is and what they need to achieve**, and Midas works out the
solution; the person never has to describe or name an app. "Building apps" is not the poster;
solving the person's problem is.

Why (founder, 2026-10-15): everyone building personal software today is a developer (Kasey
Klimes's train app, Craig Mod, Lee Robinson, the daily Reddit "built it for myself" posts);
non-developers do not start from a blank prompt (the "Kuyda: 90% create nothing" figure in
the Wabi record could not be found in any source on 2026-10-15; unverified, do not cite). People cannot say what app they want; they can say exactly what bothers them (founding
essay, "people don't know what they want, but they know exactly what they don't want"). The
2026-10-13 repair feature already works this way inside a Sidekick (a bug said out loud, a change
shown on screen); this extends the same stance to the first contact.

What this touches, not yet decided:

- The opening question's exact wording (`docs/WRITING.md` applies). Candidates come from
  midas-intel `docs/research/2026-10-15-complaint-first-and-why-not-a-moment.md`.
- The generator's input: a problem statement plus a goal, not an app description. The generator
  (must land before Nov 2) and the knowledge bank's build recipes take the problem as input and
  choose the Sidekick shape.
- Tester outreach (X, Reddit, SHIP): the first message asks "what's your problem, what do you need
  to achieve", never "what app do you want". The request log records the problem in the person's
  words.
- Public copy: the App Store subtitle finalists ("Make the things only you need", "Ask for what
  only you need") and the pinned post are checked against this; not changed yet.

Research: midas-intel `docs/research/2026-10-15-complaint-first-and-why-not-a-moment.md` (why
personal software is not yet a mass moment; evidence for and against complaint-first; candidate
opening questions).

### Plan additions, 2026-11-13: repair lanes (founder)

From the review of all 46 repair jobs (2026-10-16 to 11-07; midas-intel
`docs/research/2026-11-08-repair-jobs-review.md`). Plan: `docs/mockups/repair-lanes-2026-11-08.html`;
asking back and the agent: `docs/mockups/repair-ask-back-2026-11-08.html`. Brief:
`docs/briefs/repair-lanes.md`. Founder approved the plan and said to build it on 2026-11-13.

- **Sort first, then the cheapest lane that can do it.** Lanes: ask back / answer (about 3 s),
  jess command, setting (under 5 s, writes `settings:self`, no code, no publish), look (under 30 s,
  a per-person style and words record), code (today's pipeline plus the shield). When the sort is
  unsure, a request goes up a lane, never down.
- **Sort model (founder, 2026-11-13):** Jev 1.14 (TypeSafe, through OpenRouter) on the words and
  the drawing outline, no picture; when Jev's confidence is below 0.7, Claude Haiku 5.5 through
  OpenRouter decides and writes the card guesses. Test on the 46 past requests: 45/46 right, typical
  0.28 s, slowest tenth 3 s. Both are paid per call through OpenRouter (about $0.00003 and $0.0001);
  the Claude Max subscription stays for the repair agent only.
- **D4 = A, asking back with cards (founder, 2026-11-13):** when the words and the drawing don't
  say what it should become, the phone shows one question card ("What should it be?") with 2–3
  guesses as Make's T2 cards; the person taps one or says it. Repair mode stays on (drawing, rim,
  pill); the answer joins the same request. Not a request ("How are you"): the pill says "Say or
  draw what to change." and keeps listening, no job. Shell can't: answered at once ("Water can't
  remind every hour yet. Sent to Midas.") and logged as a wish; the founder gets a push. A question
  left unanswered for 2 minutes is dropped and logged.
- **Send closes at once; vague words pick a setting (founder, 2026-11-22, amends D4):** "As soon
  as I click the arrow button or send button, it should send ... the edit is happening, you can do
  the processing later on." Every first Send closes repair mode at once and the "Editing…" tag takes
  the request; the sort and the setting lane run on the server after the reply. The tag follows the
  lane: setting → "Changed" with Undo; code → "Editing…"; jess command → jess does it; question →
  repair mode opens again by itself with the same glow from the top and the card comes up (founder,
  2026-11-22, after trying build 43; the "1 question" tag only when the person has left that
  Sidekick or the app); the card is in Midas's design language (DESIGN.md); not a request → the line, briefly. Repair mode no longer
  stays on waiting for the lane after a first Send, and Send on a question card's answer closes it
  at once too ("as soon as I click the arrow button or send button, it should send"). "The user cannot name the setting": when the
  words don't say which part, the setting lane changes the most visible one of that kind (a colour →
  main colour; bigger → main text; darker → background); empty only when no setting of that kind
  exists. Staging only until the founder says live; the runner's shield, notes and sort answer are
  per environment (off for live, on for staging).
- **T6 (a) and (b) decided, and Reminders list delete (founder, 2026-11-30):** (a) *Contrast of every visible
  colour:* when a repair (setting lane or code) changes any colour, every visible text and icon stays readable
  against what it sits on, in light and dark mode. Built in the setting lane (`backend/src/repair-setting-contrast.ts`,
  every Sidekick): each catalogue colour may say what it sits on (`on`), what fixed colours sit on it (`carries`) and
  `contrast` text 4.5:1 or graphic 3:1; without `on`, text colours sit on the main background. Defaults chosen
  2026-11-30: a stored colour applies to both modes, so both are checked; only pairs the write makes worse are
  fixed (parts as built stay); a colour the person names is kept as named at 2:1 or more ("orange title" stays
  orange, as Apple's own list titles), below that ("light yellow title" on white) it moves, same hue, to 4.5:1;
  a part not asked for moves first, then a surface under it (details sheet, sheet rows, lists panel), never the
  main background; when no colour reads at 4.5:1 in both modes, the best one reading at 3:1 in both, else the
  phone's mode wins. Reminders and its demo copy name every part (circles, main colour and its white labels, top
  button icons on the glass, Delete button label, switches) and get a new "Details sheet rows colour" setting
  (the rows under the sheet's text). (b) *Nearest setting:* a request the settings cannot do exactly takes the
  nearest setting, steadily, never a failure or a slow code run: the model is told the nearest (gradient or
  rainbow is one colour, "only in my groceries list" is the part everywhere, "my water app" said here is this
  app, "20 pixels" the nearest size, comic sans is chalkboard; "missing" only for what no setting comes near: a
  new button, list, feature, layout, sound, animation, widget), and other notations are read the same way every
  time (`repair-setting-nearest.ts`: "title.color", "#abc", "rgb()", colour names, "xxl", "20px", "150%", 700,
  "Times New Roman"). Plain size words ("huge") stay the model's to map. Asked for what it already is ("normal
  font please" when it is): "Already like that.", nothing goes to code. *List delete:* deleting a Reminders list
  hides the list and every reminder in it, open and completed, as `hidden:` records (data kept, no restore UI:
  "We don't need a way to bring back things that were hidden"); the page's ••• menu on a list has Delete List
  ("Delete “Groceries”?" / Cancel / Delete), jess has `reminders.delete_list`; the same in reminder-test.
- **Repair fixes from the 2026-11-28 break tests (founder, 2026-11-28, Reminders first):** two report-only agents
  broke build 47 (146 requests, 15 lifecycle cases). Founder picks: (a) and (b) decided 2026-11-30 (entry above: contrast of every visible colour;
  requests the settings cannot do exactly). (c) Multi-part requests: the agent makes a list of every asked change, builds all of them
  and checks each one is done before publishing; none is dropped silently. (d) Undo targets the right change:
  undo twice steps back, never re-applies; "undo the colour" undoes the colour; X after a change landed takes it
  back. (e) Delete means hide: when a person asks to delete something ("delete my groceries list"), it is hidden
  from them and the data is kept; hide is always the option, even where an old test blocks it. Founder: "in the
  POV of a user, delete means him not seeing it". (f) Bold reaches every text, including the title. (g) Simple
  vague words ("make it pop", "bigger", "lighter", "make it blue") pick a setting, steadily. (h) A repair is
  one thread until it is completed and published: follow-ups keep its context. (i) Answers lost offline: edge case, not
  fixed now. (j) A new
  Send never clears a waiting question or "Tap to update". (k) A rollback after "Edit done" is shown; a change
  made on the page never overwrites a repair's change; "Changed" only after the page redraws. Not fixed (founder):
  "hide everything", dictation word loss, upload failures, slow-call timing.
- **Guest accounts before the passkey (founder, 2026-11-28, first run):** the first-run playground is Reminders
  only: a guest (no passkey yet) can repair only Reminders, at most 5 repairs before the account is saved. Guest
  account creation is rate limited. A guest account never saved is cleaned up after 7 days. Flow: the person gets
  Reminders, changes whatever they want, then Skip or Continue goes to the page where a name and a passkey are
  required; there is no way into the app without saving the passkey. Saving it keeps the same account, so the
  edited Reminders is theirs (continuity, nothing lost).
- **Tests that pin taste are removed (founder, 2026-11-28):** "when I've added the number of sounds, should it not
  be a test? Is the thing dumb?" A test must check behaviour, not a count or list the person can change
  (Sounds starters 8 vs 14). test-guardian goes through the suites and removes or loosens redundant tests and
  tests that pin user-changeable content.
- **Recipes, Grocery, Daily Progress and Timer join the new repair line (founder, 2026-11-30):** "let's
  merge them and see if there are any problems. Fix them. Let me know what the problems are... Upgrade
  them, their data structure, everything, to the new repairer as well." The four built classic Sidekicks
  (agent/recipes, agent/grocery, agent/daily-progress, agent/study-timer) merge into the rollout line;
  merge problems are fixed and product problems go to the founder; then each gets what the other ten got
  on 2026-11-29 (settings engine and catalogue, delete means hide where it has no bin, the shared agent
  rules, tests) and is deployed to staging and assigned to every staging account. Staging only.
- **Every Sidekick moves to the new repair line, staging first (founder, 2026-11-29):** "now we can
  start upgrading all of the sidekicks to the new repair thing... every available sidekick... every
  sidekick will be assigned to everyone"; "only for staging, of course, but we'll push it to live once
  I've confirmed everything works". Reverses the 2026-11-29 hold (concerns repair-lanes 14) and ends
  Reminders-only. Scope: every Sidekick in build 47 plus Sounds (alarm, care-reminders, hydration,
  money, reminder-test, reminders, soundboard, split-bills, todo, voice-notes): current settings engine
  and catalogue, the repair rules every agent has, their tests; build 47 and the runner line made one
  line; each Sidekick deployed to staging and assigned to every staging account (guests stay
  Reminders only); the founder's copies refreshed. Live only after the founder confirms.
  Founder answers (2026-11-29): (1) one runner, both move: the Mac mini runner (serves live and
  staging) moves to the merged line, so live repairs get the new agent rules too; live pages and copies
  are not redeployed. (2) Delete means hide: To-Do (Trash), Voice Notes (Recently Deleted, delete now)
  and Split (keeps deleted expenses) keep their bins as they are; apps with no bin (Money, Care
  Reminders, Alarm, Sounds, Reminder Test, removing a drink in Water) hide like Reminders (a `hidden:`
  record). (3) To-Do keeps one Font option; its own choice gains the extra fonts (handwriting,
  typewriter, marker...), no second font setting. (4) On staging every Sidekick is assigned to all
  current non-guest accounts and to new accounts at sign-up; a Sidekick someone removed comes back;
  guests stay Reminders only. Tests that pin the engine copy inside Sidekick copies move to a platform
  test (a copy's own tests must not block a repair, 2026-11-23).
- **The repair tag follows the real stage (founder, 2026-11-29):** after a Reminders code repair
  showed "Finishing…" for about 3 minutes while the agent was still editing (the tag words were a
  2.5 s timer, 2026-11-23/26), the founder: "In terms of states, right now it should be something like
  repairing or editing... because it's making active code changes." The tag words now follow what the
  runner reports: Reading… (job picked up, reading the copy), Editing… (the agent's first code
  change), Checking… (the copy's tests run), Finishing… (publishing). No timer cycle. Settings,
  questions, "On it", "Taking longer" (10 min) and Changed / Couldn't fix keep their own words.
  Replaces the timed cycle of 2026-11-23 and 2026-11-26 (j).
- **Redundant code removed from build 47 (founder, 2026-11-29):** after a read-only audit of build 47
  (690f5a8), the founder picked: (A) the shell-request "finish" writer pasted 6 times becomes one helper;
  (B) small server helpers pasted across files (boundStatement, isPlainObject, readJsonBody, workerFetch,
  sha256Hex and others) move to one module; (C) duplicated script and runner tooling (eval-jess/eval-voice
  shared functions, option parsers, runner copies of bundle-tools); (D) declarations nothing uses; (E) first
  run's always-false madeSettingChange and the settingChanged chain behind it; (F) small shell duplicates;
  (G) the Metal build setting left from the deleted onboarding shader; (H) the question card's picture/icon
  code that never draws (cards are text only, 2026-11-26) and the unused CARD_ICONS; (I) production code
  used only by tests, keeping deliberate test seams (resetApnsTokenCache, EXPECTED_ORIGIN); (J) the retired
  Reminders widget clean-up (RetiredRemindersWidgetFiles) and the pre-sync store-file reader; (K) the
  duplicate Caveat-Bold.ttf. Tests that only pin removed code are removed or changed with it, through
  test-guardian. CrossSidekickGrantStore.revoke stays (no decision on a Settings switch). Process: a plan
  agent, a verify agent that checks nothing else breaks, then an implement agent. Rolling the repair work
  out to every app waits for a later build (docs/concerns/2026-11-13-repair-lanes.md 14).
- **Five repair rules (founder, 2026-11-26, picked in a question after the fix agents reported):**
  (1) an answer to a question card after it expires is still used: the request goes to code with that answer
  (was 410, dropped); (2) speech cut off to a bare fragment such as "Can you" is not_a_request (no card);
  (3) widget requests ("change the widget to blue") go to code, never the page colour; removing core parts
  ("get rid of the settings", "remove lists completely") gets a short "can't do that" (shell_cant), not a
  code run; (4) the Editing tag word cycles Reading… → Editing… → Checking… → Finishing… once and stays on
  Finishing… (replaces the 2026-11-23 looping); (5) X on "Editing 2" cancels only the newest edit; tap again
  for the next (amends 2026-11-22 "the tag goes at once" for several waiting edits).
- **Repair fixes from build 46 testing (founder, 2026-11-26, Reminders first):** founder: "great job on the
  repair... it works very fast"; "Let's get font as well"; "13 and 14 are really important"; "you can make all
  these changes". So: (a) one result tag per Sidekick: "Changed"+Undo stays 2.5 s then goes, and Send clears
  any old result at once; Undo only restores a value nothing has changed since. (b) The setting lane is told
  the phone's light/dark mode and the page's real current colours; a background change keeps text readable;
  one "all text colour" setting. (c) The phone sends what is under the circle; the tag names what changed
  ("Changed: List title colour"). (d) Font family and bold are settings (seconds, with Undo), not code.
  (e) The sort knows the last repair on this Sidekick (10 min): "undo that"/"go back" undo it; "even
  bigger"/"the other one" act on it. (f) "I hate this"/"this is ugly" get the question card; alarm-style
  reminders go to jess, not shell_cant. (g) A preference repair never adds a test. (h) Speed: find and remove
  the unaccounted server seconds before a repair is placed (per-step timing), and the phone checks every 2-3 s
  while an edit runs (was 15 s); each Send restarts the fast check. (i) Question card options are text only, no
  pictures, same layout. (j) Smaller: final dictation text is sent, setting writes never overwrite a newer
  one, X during a setting repair stops it, late card answers follow the server's expiry, offline Sends retry
  when the network returns, placed rows get a final status, a data-loss complaint alerts the founder, one
  word for each tag state everywhere.
- **One app at a time: Reminders first (founder, 2026-11-23):** the current round (cycling tag, unclear
  requests become a question, copy test fixes) finishes as it is. From the next round, repair work focuses
  on Reminders only: find all its problems, fix them until it is completely built, and record every decision
  and what went wrong or right as it happens. Then roll those fixes out to every other app, upgrade every
  app (and the founder's copies), and add tests so each app supports the same. No other app gets repair
  work until Reminders is done.
- **The Editing tag cycles its word (founder, 2026-11-23):** while a code repair runs, the tag word
  cycles Reading… → Editing… → Checking… → Finishing… (about 2.5 s each, looping); the orb and the X
  stay. A question, Changed, Couldn't fix and Tap to update keep their own words.
- **Unclear code requests become a question, never a refusal (founder, 2026-11-23):** job 08b4244b
  ("That I can move around everywhere") went to the code lane at confidence 0.26 and the agent answered
  unsupported because it could not tell what to move. When the repair agent cannot tell what to build, it
  returns 2 or 3 concrete choices instead, and the phone shows them as the question card (same glow and
  card as ask_back); the pick goes back to the code lane as a picked answer (never unclear). Unsupported
  stays only for what the page truly cannot do.
- **An add request with no drawing and no named place asks where (founder, 2026-11-23, job 844c1160):**
  "Can you add more emojis on the screen" (Reminders, nothing drawn) went to code and the agent refused it
  as unclear; founder: "then shouldn't it ask in the question". No-drawing add requests with no named place
  ("add emojis on the screen", "add some colour") sort to ask_back, with options naming concrete places
  ("Emoji on Each View Title", "An Emoji for Each Reminder"); if one still reaches the agent, it asks too.
- **A copy's own broken tests do not block an unrelated repair (founder, 2026-11-23):** job 3903900c
  (Reminders emojis) was fixed but failed the check on 7 copy tests that already failed before the change
  (the settings engine upgrade left `MidasSettings.watch` unguarded and the tool list test without
  `set_setting`). The copies are repaired, and the copy tests (Reminders, Care, To-Do, Water) are updated
  by the Sidekick test guardian for the engine.
- **Settings engine in Money, Reminder Test and Sounds (founder, 2026-11-22, extends D1):** the fast
  settings lane only worked on Reminders, Care, To-Do and Water ("again its only on the reminders
  app!?"). Money (50 settings), Reminder Test (45) and Sounds (36) now carry the engine, a catalogue and
  `set_setting`; each catalogue starts with background, main colour and text size. Staging only.
- **A picked card answer is never unclear (founder, 2026-11-22, job d82c7640):** To-Do "Make this
  different" + picked "Other layout" came back unsupported as unclear ("When I choose the option and
  it still fails, that looks like bullshit"). The repair agent's transcript carries, after the answer
  line, a rule: the answer was picked from Midas's choices, so make the most likely concrete change
  and say which; unsupported only when the page truly cannot do it. Card choices are concrete changes
  ("Checkbox at the start"), never categories ("Other layout"): Haiku writes 2–3 options for the
  circled part (one Haiku call even when Jev is sure of ask_back on a first sort); fixed fallbacks are
  concrete only: Smaller, Bigger, Remove, Move to the Top. Vague change words that name no result go
  to ask_back (tie-break rule in the sort).
- **An X on the repair tag cancels the repair (founder, 2026-11-22; to build):** every repair tag
  ("Editing…", "1 question", a "Couldn't fix" result) has an X. Tapping it cancels that repair: a
  request still on the phone is not sent; one on the server is marked cancelled and the runner
  drops it (a job already running is stopped, nothing is published); a result waiting to be shown
  is cleared. The tag goes at once; no confirm. Seen in build 42 testing: old "couldn't fix" results
  on To-Do and Reminders stayed on the phone with no way to clear them.
- **D5 = 1, one repair agent for every Sidekick (founder, 2026-11-13):** no hand-written agent file
  per Sidekick. The agent reads shared rules, the Sidekick's own manifest and the primitive it was
  built from, and this person's notes: a short log, written by each repair, of what this person's
  copy changed and why. "No repair agent for Sidekick X" no longer happens.
- **D1, "remove" means hide (founder, 2026-11-13):** a setting turns the feature off; its code and
  its jess tool stay (the tool answers "turned off"). Delete for good only when the person says so.
  The settings engine and `set_setting` are core in every Sidekick: the panel can be hidden, the
  engine cannot be removed. (Repair `42396937` deleted `todo.set_setting` with Make It Yours.)
- **D2, look lane (founder, 2026-11-13):** look changes no setting covers are a per-person style and
  words record on named page parts, without a code publish.
- **D3, the shield (founder, 2026-11-13):** core checks owned by Midas, kept outside the person's
  own check folder; no repair agent and no Sidekick guardian can change them. They check: the page
  opens in WebKit with the person's own records and every view draws without errors; every jess
  tool, run on a copy of the person's records before and after, gives the same answers unless the
  request names that tool, and its page control still exists; the settings engine is present;
  every stored record fits; the widget record is still written; the primitive's block checks pass.
  New features go in their own block; edits to core blocks are listed and need the guardian. A
  built feature is kept and reused by the next same request. Preferences (colour, wording,
  position, show or hide) never become checks.
- **Order (founder, 2026-11-13):** testing first (local: the full suite, the dev server, the
  simulator), then staging, then live. Nothing reaches live before staging has passed.
- **Repair facts live with each Sidekick (founder, 2026-11-13):** the facts a repair must not
  break that today sit only in `runner/agents/<id>.md` (Water's widget tap and 45-minute silence,
  Money's integer cents and kept categories, Care's `everyHours`, Reminders' packed history) move
  into a `repair` block in each base `sidekicks/<id>/manifest.json`. The one agent reads it from the
  platform checkout, never the person's copy, with the shared rules, as "What this Sidekick must
  keep". The shared rules also name the primitive blocks the Sidekick is built from and say not to
  change their core behaviour; a new feature goes in its own block. Instructions are the first line
  of defence; the shield stays as the backstop.
- **Publish first (founder, 2026-11-13):** the fixed copy reaches the person as fast as possible;
  only the checks that protect the person run before it (gate, records fit, settings engine, every
  jess tool before and after, primitive checks, the page opens). The upload runs alongside them and
  the person's pointer flips when they pass. Everything else runs after: the tap-through of every
  page control and the widget check (roll back to the previous version at once and push the founder
  if they fail), the person's notes, the summary, notices, jess re-run, logs. Jobs reach the runner
  without the 30 s poll. Brief: `docs/briefs/repair-lanes.md` W7.
- **Questions only when unsure (founder, 2026-11-13):** the repair card shows only when the words
  and the drawing do not say what to change; anything implied is acted on, never asked.
- **Set by the lead, 2026-11-13 (founder may change):** a command said in repair mode ("create a
  reminder for medicine") is handed to jess as if said to jess, and repair mode closes. Setting and
  look requests go through the code lane until those lanes are built.

### Plan additions, 2026-11-28: classic Sidekicks round; sharing; fewer clicks (founder)

Round brief: `docs/briefs/classic-sidekicks-2026-11-28.md` (7 agents: study timer, daily progress,
split bills, alarm, voice notes, recipes, grocery; each researched, primitive, clickable prototype,
then founder picks before build). The process becomes a `create-sidekick` skill after the round.

Founder decisions, 2026-11-28 (in the split-bills tab):

- **Fewer clicks.** "Reduce the number of clicks." A product and design rule for every Sidekick
  (section 4).
- **Multiplayer and shareable by default.** One general sharing protocol for the platform; each
  Sidekick may have its own way of sharing on top. First users: Split and Grocery. Later: chat
  between the founder and a friend, and people's agents chatting with each other.
- **Never show a link on screen.** The link is abstracted away.
- **Sharing works by voice too**, not only by typing.
- **Always a group underneath**, even for 2 people, but the word "group" never appears on screen.
  "Add people" is always there. Fluid: the same 2 people can start another one with a third.
- **Split: settling needs the receiver.** The payer marks paid, the receiver confirms "received";
  only then is it settled.

Protocol options and research: split-bills primitive `shell/people-protocol.md` (agreed with grocery).
Build touches backend (sync/ops), SDK and shell: its own worktree `agent/sharing`.

**Recipes, basic build (founder voice note, 2026-11-28).** Built on `agent/recipes` (dce179b), not
merged. Steps as cards one after another; a timer button on any card that mentions a time (alarm
reminder). No photos, no tags, no Cook Soon, no design picks: every left-off option is reachable
through repair (`docs/primitives/recipes/repair.md`, `runner/agents/recipes.md`). In: servings
scaling, Paste Text / Type It, Trash, Add to Groceries (writes `grocery-add:`, hand-off option A),
widget (running timer, else 3 most recently cooked), "?" menu (Add Widget, How Recipes Works).
Not in: Paste a Link (needs backend import, `shell/recipe-import.md`).

**Study timer: build approved (founder, 2026-11-28).** "I saw the primitives, and they look good."
Built from `docs/primitives/study-timer/` on `agent/study-timer`. Open: how tasks flow into the
timer (today tracks live only in the timer, no link to To-Do).

**Alarm: build approved (founder, 2026-11-28, after trying the prototype).** Decisions D1-D10 in
`docs/briefs/alarm-sidekick.md` (`agent/alarm`): Next Alarm card; one-time alarms delete after
ringing; no quick buttons; add/edit sheet laid out like Apple Clock; skip next; Plain look default;
snooze length and snooze off per alarm (`snoozeMinutes`, 0 = no Snooze button; **shell change
approved**); a sound per alarm: 8 built-in wake sounds composed in code (no licence) plus importing
your own sound (**shell change**, `shell/Midas/Sounds/*.caf`, ~5 MB); wake puzzle not now, but
repair must be able to build it on request (page-only). Shell: AlarmBooking, AlarmReminderShared,
AlarmCountdownActivity, ReminderRecord, SidekickStoreChannel (`alarms` permission state for the
page; request kinds `alarm.preview-sound`, `alarms.permission`). A shell change means a new app build.
Built on `agent/alarm` 54b471a (not merged; all suites passed). Wake-puzzle follow-up alarms, when
repair builds one, are `alarm.item` records with `role: "followup"`, not a separate type (one type
per prefix). Not yet checked on a phone: AlarmKit playing an imported sound from Library/Sounds, and
the skip-next path. Tile Amber `#FFBF00`.

**Groceries: build approved (founder, 2026-11-28, in its tab).** Cook + Paper start, integrated
scroll, repeat items, widget kept. Recipes hand-off stays option A (`grocery-add:` records grocery
reads). Built on `agent/grocery`, not deployed.

**Voice Notes: build approved (founder, 2026-11-28, in its tab: "you can start implementing").**
Recording option B from the start: the Midas app records, so recording continues when the phone is
locked or the page is closed, with a Live Activity and a Control Center "New Voice Note" control.
Same voice pipeline as the rest of Midas ("We have the pipeline for voice. Just use the same
pipeline."): the transcript comes from Apple's on-device recognizer (OnDeviceSpeechTranscriber);
the title is the first 6 words of the transcript, no model. Picks: accent orange `#F76B15`, skip
10 s (selectable), a playback speed menu 0.5x to 2x, swipe to delete. The page asks the shell to
record with a new request kind `audio.record` (start / pause / resume / stop / cancel), so
`ShellRequests.supportedKinds` gains `"audio.record"`, and it reads live state through a new store
op `{op:"recorder"}`. The microphone purpose string stays as decided 2026-11-01. Contract:
`docs/primitives/voice-notes/build-contract.md` (`agent/voice-notes`). A shell change means a new
app build.

**Daily Progress (founder, 2026-11-28, in its tab).** Daily Progress *reads* To-Do (`todo.item`)
and the timer, read-only: "Daily Progress is just like a recording... it should be read-only."
Tile colour Sage `#9CAF88` ("choose the basic color, and let us just send it out").

**Cross-Sidekick write on a human tap (founder, 2026-11-28; changes section 3).** "Let us build so
that other agents can also access and turn around data only when a human input is involved. As in,
I click the study timer, and it checks the task in to-do as well." A Sidekick may write another
Sidekick's record only as the direct result of a person's tap in it (a "shared writer"), never on
its own. First use: the study timer reads to-dos and can tick them; a tick in the timer is a tick
in To-Do. Background or agent-initiated cross-writes stay out. One shell piece (cross-read +
write-on-tap) serves daily-progress, timer, recipes and grocery: brief
`docs/primitives/daily-progress/shell/cross-sidekick-read.md` (`agent/daily-progress`).
Consent sheet (founder, 2026-11-28): title "Connect Timer to To-Do", no Privacy Policy link on the
sheet; Sidekick Access in Settings in Midas's own design with the real Sidekick icons; names never
split across lines, centred and aligned under their tiles. Built on `agent/cross-sidekick`.

**Split Bills: build approved (founder, 2026-11-29: "build the split bills now").** Prototype 2
picks locked (2026-11-28, "it looks good. Let's finalize that"): one line adds an expense (typed or
spoken); people, never "group", and the people named pick the tab; the net is the biggest thing on
screen; a payment counts only when the person paid confirms ("Got It"); invites go through
Messages, no link on screen; a web page for people without Midas; Undo, never a confirm; Kit A look.
jess adds and controls everything by voice ("I want Jess to also be able to add and control
stuff"): 15 tools, never moving money. Primitive `docs/primitives/split-bills/` (`agent/split-bills`
761e286).

**Invite links open Midas (founder, 2026-11-29: "Yes, put the two invite lines in").** The app's
Associated Domains gain `applinks:` for the live and staging servers (both entitlements files), so a
tapped invite opens the Midas app on the join screen instead of Safari. Needs a phone try.

### Plan additions, 2026-11-28: first run, edit first (founder, 2026-11-23 and 2026-11-28)

Replaces the "Onboarding" entry in "Plan additions, 2026-10-31: build 22" (Touch and Hold, the
popup sign-in, the four teach cards). Mockup: `docs/mockups/onboarding-edit-first-2026-11-23.html`
(final 2026-11-28). Approved to build for the next TestFlight build after 47 (founder, 2026-11-28:
"this is the finalized product we need to build"). Build guideline and product decisions:
`docs/briefs/first-run-edit-first.md`.

1. **Reminders first.** A new install opens on a real Reminders Sidekick (the person's own; they keep
   it). A card near the middle of the screen, where people look (founder, 2026-11-28): "Change This
   Sidekick", "Swipe down with three fingers.", a small Sign In.
2. **A real edit.** The three-finger swipe opens Edit; the ask is a font change ("Change the Font",
   three font chips, or say it), raised toward the middle above the pill, in the same card as "Make It
   Truly Yours": "Say", then "“Make the font handwritten”", big and bold, no "Change the Font" (founder,
   2026-11-28). "Handwritten" is the Midas hand, the same face as the wordmark; every other word follows
   `docs/DESIGN.md` (SF Pro, no gradients, no spring bounces; founder, 2026-11-28: "Use one design
   language"). The pill is the same glass as
   every other card (frosted, blurred, thin rule, soft shadow; founder, 2026-11-28: "Use the
   Midas-style pill ... the glassy-look pill that everything else uses"). Send makes the change for
   real.
3. **Two choices, in the middle.** After the change: "Make It Truly Yours", "Change how any Sidekick
   looks, what it says and what it does.", then two plain-text boxes side by side (no icons; founder,
   2026-11-28): **Personalize More** (opens
   Edit again; white, ink outline) and **Continue to Sign In** (black; founder, 2026-11-28: no "try it
   out", no "play around", no "it's yours"; two options, left and right; colours swapped later that day
   so Continue to Sign In is black everywhere).
   **Playing around** (founder, 2026-11-28): after Personalize More the card does not come back after
   later changes. A black **Continue to Sign In** button (same black as in the card) appears at the
   top right the moment Personalize More is tapped and stays there, Edit included, under the page's own
   top-right button; the three-finger hint plays once each time they return to the page. Tapping it goes to step 4. Not in `agent/first-run` yet (built before this decision).
4. **Midas.** On Continue to Sign In, Reminders shrinks into its tile on the home grid, then the
   Midas slab: "Midas", "Software with a personal touch".
5. **Name, on the same card.** Right under the line, no extra Continue (founder, 2026-11-28): the
   card hugs "Midas" and its line while it types (no empty space under it), then grows open and the
   ask rises in line by line, "What should we call you?" in the Midas hand (the font of the Midas wordmark), field "Your name",
   Continue, Sign In.
6. **Passkey.** Continue raises Apple's passkey sheet, nothing more ("Save a passkey" is enough;
   founder, 2026-11-28). "No passwords. Just passkey." is dropped: the sheet's words are Apple's.
7. **Home, Jess first.** Straight to the Midas home, modernised (soft background with a faint Volt
   glow, shadowed icons, glass initial). Jess and Make keep their own icons (founder, 2026-11-28:
   "Don't change the icon of Jess"). Once, the home blurs, Jess's tile lifts with a Volt glow and a
   glass card shows Jess doing things rather than saying so (founder, 2026-11-28: "I like this Jess
   thing. Love it."): requests type into a bubble ("Remind me to call Mom at 6", "I just drank two
   glasses", "Add milk to my list", "Make Reminders pink"), Jess thinks, the Sidekick that handles each
   lights up with its name and a Volt check lands in the bubble. The point: for any task, go to Jess; it is Siri for every
   Sidekick, never called Siri (founder, 2026-11-28). The line's key words carry the Volt
   underline (J1: "Ask for anything."). Line open between J1 "Ask for anything. Jess
   does it, in any Sidekick.", J2 "One place for everything you need done.", J3 "Say it once. Jess
   handles the rest." Then OK; no other tap until OK.
   Everywhere except the App Store listing, apps are called Sidekicks (founder, 2026-11-28).
8. **Make: the founder's own work (2026-11-28).** Left out of this first run and its mockup ("I'll work
   on it, but don't worry about make for now"). Earlier notes (remove the "Built by Hand" sheet; Make
   becomes the Sidekick being made, `docs/ENHANCEMENTS.md` section 2) stand as his notes, not tasks.

Final (founder, 2026-11-28): the choice card, the name ask, the passkey sheet and the Jess card.

Defaults stated 2026-11-23, not overruled: a guest account before sign-in (passkey attached at step
6); a font setting added to the fast settings lane; the AI consent sheet before the first Send; the
mic prompt at the first swipe; a slow code-lane edit lets the flow move on and lands later; no skip
except Sign In (VoiceOver gets a button); the Go Back, Make and Delete teach cards are dropped.

## 3. Scope for v0

In:

- Hand-written Sidekicks in build 1; generated and edited Sidekicks before Nov 2.
- Cross-app **read** between Sidekicks, with user consent (in as of 2026-10-04). It is the only
  cross-app connectivity that is in.
- Shell-owned notifications driven by `reminder:` records.
- Sharing to named people (fork and shared modes) in build 2.
- Offline-native storage in build 2.

Out (down the line, not v1 and not v2):

- Assistant-driven app actions. The assistant builds and edits Sidekicks; it does not drive
  them. The manifest's "actions the assistant may call" field is removed from v0.
  Changed 2026-10-13 (founder): jess drives Sidekicks by voice, Reminders first (section 2,
  "Plan additions, 2026-10-13").
- Cross-app writes or actions. The owning Sidekick is the only writer of its record types.
  Changed 2026-11-28 (founder): reads with consent are in, and a write into another Sidekick's
  records is in when it is the direct result of a person's tap (section 2, "Plan additions,
  2026-11-28: classic Sidekicks round").
- Siri exposure and MCP exposure of Sidekicks, and reaching the generator from an outside
  assistant. All need the manifest action layer first. Changed 2026-12-03 (founder): MCP exposure
  of Sidekicks to Claude is in (section 5, "Plan additions, 2026-12-03: Sidekicks in Claude").
  Siri and the generator from outside stay out.
- Outside service connectors (for example Gmail), device data connectors, widgets.
- A rollback interface for users (2026-10-04).
- Voice input (typed only; changed 2026-10-13: voice is in, Reminders first), metering and billing, any public directory or URL, capability
  prompts, per-member roles and member removal, generated icons in build 1, screenshot-to-fix
  (changed 2026-10-13: repair is in, section 2, "Plan additions, 2026-10-13: repair").
- Any feature that shows, exports or edits source code, or suggests a Sidekick can leave the
  shell as a standalone app.

## 4. Product principles (2026-10-06)

- **App lifespan is a spectrum.** Some Sidekicks are thrown away after their purpose (a trip
  planner), some need years of upkeep. Users never label an app disposable or durable; use
  decides. No new mechanism: an idle Sidekick is a row, upkeep is paid once at the SDK level,
  and the append-only log with versioned bundles lets a finished app come back.
- **Where a Sidekick lives is the user's choice** (home screen, messenger thread, agent chat or
  the shell). It should exist where the user wants it, not ask for attention, and do its job
  exactly the way the user wants.
- **Apps for persistent personal behaviour; agents for the one-off and cross-system glue.**
  Natural-language input inside an app ("remind me at 3pm tomorrow") is baseline behaviour, not
  an agent. Today the agent in Midas is the generator.
- **Personalizing an app must be as easy as installing one.** Growth is word of mouth: a
  Sidekick personal enough to one person gets shared with their friends.
- **The happy place:** the app the user asked for after the request plus one edit.
- **Fewest taps (founder, 2026-11-28: "reduce the number of fucking clicks").** For every Sidekick:
  every main action takes 3 taps or fewer; defaults pre-filled; no confirm screens, Undo instead of
  "are you sure".
- **Never a link on screen (2026-11-28).** No URL or link is ever shown; sharing is picking a person,
  and it goes through Messages.
- **Voice too (2026-11-28).** Every action is reachable by voice and by an agent tool, not by text only.
- **People, never "group" (2026-11-28).** Sharing always says "people", even for two; Add People is
  always there; fluid (the same two can start a new one with a third).
- **Midas flavour (2026-11-28).** Before designing a new Sidekick, study the built Sidekicks first.
- **Few words on screen (2026-10-10).** Say the action and stop: "Import Apple Reminders", not a
  title plus two lines explaining it. Rules for every screen in the shell and every Sidekick,
  generated ones included: `docs/WRITING.md`.

Falsifiers, checked Nov 1 (from tester data):

| Bet | Alive | Dead |
|---|---|---|
| Word of mouth is the growth mechanism | 10 Sidekicks shared or 10 users acquired through sharing (5 is the floor) | Not yet set (proposed: zero unprompted shares) |
| Apps, not agents, for persistent behaviour | Testers ask for trackers, lists, reminders, votes and edit them | Testers mostly ask for "do it for me" behaviour inside their apps |
| Two iterations reach the happy place | Median tester keeps using an app within one edit of the first generation | Most apps need 3+ edits or are abandoned after the first |

## 5. Architecture

**Shell (iPhone).** SwiftUI plus WKWebView. Sidekicks are HTML5 mini apps hosted under
guideline 4.7: the shell loads no native code and exposes no native platform APIs to them
(transport reversal, 2026-09-26). Store text, review notes and UI must not say app builder, app
maker, native iOS apps, code export or App Store submission; the vocabulary is Sidekicks.

**Transport.** Sidekicks call the backend with ordinary HTTPS fetch, carrying a short-lived
token issued by the shell. No WKWebView message-handler bridge. A leaked token is limited by
short expiry, shell-side reissue and server-side scope the client cannot widen.

**Shell vs separate native apps, research 2026-10-22** (midas-intel
`docs/research/2026-10-22-shell-vs-native/`): what the shell can and cannot do compared with one
native app per Sidekick, technical and App Store policy, with examples (walkie-talkie, location per
Sidekick). Fact recorded, no decision: guideline 4.7.2 bars a host from exposing native platform
APIs to mini apps "without prior permission from Apple" and names no transport, so request records
fall under it on its plain text; no public process for that permission was found.

**Contract enforcement.** The generator prompt forbids imports, script tags, frameworks and any
network call not made through the SDK (guidance). The deploy gate rejects `import`, `require`,
`script src` and `WebSocket`. At runtime, CSP pins `connect-src` to the platform origin and
`script-src` to a per-deploy sha256 hash.
The generator prompt also carries `docs/WRITING.md` in full, so every generated Sidekick's
words follow it; a hand-written Sidekick gets a before/after wording mockup the founder approves
before its words are built (Reminders, 2026-10-10).

**Backend** (confirmed 2026-10-04, live 2026-10-05). Hono on Cloudflare Workers. D1 holds the
op log and group membership: one database with a `group_id` column, not one database per
group. R2 holds Sidekick bundles and snapshots. The host may change later; Hono runs on any.
Rule from the infrastructure section: a Sidekick is a row, not a deployment, and the cost of an
idle Sidekick must approach zero.

**SDK v0** (nine calls, revised 2026-09-26): `store.get`, `store.set`, `store.query`,
`store.delete`, `store.claim`, `user.me`, `time.now` in build 1; `share.members`, `share.mode`
in build 2. Query is prefix or single-field equality only, no operators, sort or pagination;
tombstones are excluded. `time.now` is display only. `store.claim(key)` succeeds for exactly one
caller, decided server side by sequence order.

**Data model and store.** Every write is an op with a client-generated id, deduped server
side, applied last-write-wins per key, ordered by server-assigned sequence (client timestamps
are display only). The namespace key is the share-group id. One user-scoped store per person
with group namespaces inside it, never separate physical stores per app. The store is
eventually consistent. Every Sidekick keeps all its data through the SDK: no localStorage, no
IndexedDB. Records are keyed `type:id` with a plain JSON value, for example `birthday:7f3a`.

**Cross-app read** (2026-10-04). Each Sidekick has a manifest: id, name, icon (SF Symbol name
plus background color) and a `reads` list of record types it wants from other Sidekicks, for
example calendar `reads: ["reminder", "birthday"]`. The shell, never the Sidekick, shows the
consent screen, generated from that list, at the moment the access is first needed. A token's
scope is a list of grants, enforced outside the Sidekick's code. Editing a reminder shown on the
calendar opens the reminders Sidekick; reopened if that hand-off feels slow.

**Reversibility** (2026-10-04, architectural rule). The op log is append only; a delete is a
tombstone; undo is a new op; any past state can be rebuilt by replay to a sequence number.
Bundles are immutable and versioned; an edit creates a new version and the old one stays
launchable. Each bundle version records the op-log sequence it was deployed at, so code and
data roll back together. This is for operator recovery; there is no user-facing rollback.

**Where data lives** (2026-10-04). Direction is local first, with cloud as backup and a desktop
app for sync later. For build 1, data lives on the server. On-device persistence is build 2.
Nothing a later change does may damage data already stored.

**Private deploy and identity.** No public URL, no directory, no listing. A name plus a passkey
is the only identity (2026-10-08; it replaced Sign in with Apple); no Sidekick implements login. Build 1 users are named friends added as internal
TestFlight testers. In build 2, sharing reaches named people through a universal link that
resolves only for authorized members (also satisfying the 4.7.4 index requirement).

**Notifications.** No notification API in the SDK. A Sidekick writes
`store.set("reminder:<id>", { at, title })`; `reminder:` is a reserved prefix. Notifications show the record's
`notes` under the title (founder, 2026-10-20). The shell
watches these records and schedules local notifications (build 1). The server pushes to other
members of a shared group when the record appears (APNs, build 2). Notification authorization
belongs to the shell, is requested once and never delegated.

**Offline.** Build 2: ops written to local SQLite first, sent in the background, replayed. Build
1 is server-backed.

**Data export.** The Re-plan's snapshot-on-generate writes the bundle plus a data export to the
repo on every generation and edit. A user-facing data export feature: not decided.

**Usage metrics** (2026-10-04). Events carry no content: anonymous random id, Sidekick id, event
name (open, close), server time. Writes are a count per Sidekick per day. Derived: installs,
daily and weekly actives, days active per person per Sidekick, day 1 and day 7 retention,
opens per day, Sidekicks per person. The App Privacy answers must declare usage data.

**Architecture discussion, 2026-10-07** (full record: design doc, `## Architecture Discussion,
2026-10-07`). Native reach now: notifications and widgets; later location, haptics, camera;
permission prompts are acceptable. Mechanism open: direction is a bridge where the shell calls
native APIs and the Sidekick uses the resulting data, which reopens the 2026-09-26 transport
reversal. Rendering: free-form HTML and JS in a sandbox for now, with Midas-provided primitives
as the fallback if that becomes uncontrollable; an agent-categorized, check-backed component
layer is proposed. Storage: server-first stays, on-device later per Sidekick where it fits.
Deferred: prototype-first personalization (Midas mocks up directions, the user picks).
Later the same session: native features are reached by request records (the Sidekick writes a
request, the shell makes the native call and writes the result back; no function in the page),
as long as Apple has no objection; 4.7.3 consent per instance applies. Widgets are not in build
1; a calendar widget comes with the calendar Sidekick. Nobody, the operator included, can read a
user's data: it is encrypted, by an encryption engine whose design is deferred.
Security answers: user data never goes into prompts (tests and rebuilds included); no
cross-Sidekick read without consent; data protected anywhere between device and server (a
held phone is out of scope); Sidekicks may call outside APIs, how is open (5.1.2(i) disclosure
and permission apply to personal data sent to third parties); checks before a Sidekick runs
are deterministic first, agentic review on top. Down the line: a knowledge bank built by
dissecting the top 10 to 20 apps per category for what users love, starting with reminders.
Decided: outside APIs go through Midas (backend proxy: keys on the server, declared and consented
domains only, bodies never logged or stored). Checks are three layers a Sidekick must pass:
platform checks and a base set per kind of app, both written by Midas, plus extra checks from a
testing agent attached to the generator for the user's added requirements. Keep it simple; the
product evolves with use.
Design language: Midas opens as a folder of apps, with the feel of an iOS folder (guidelines
2.5.8 on alternate home screens and 5.2.5 on looking like Apple interfaces apply; a literal copy
of the iOS folder is what 5.2.5 names). The entry for making a Sidekick is not "Build an App";
its name, the name Sidekick itself, and the gesture back to the folder are open. A Sidekick
fills the whole screen.
Decided after precedent research (midas-intel `docs/research/2026-10-07-folder-home-precedents.md`):
build the folder home now and deal with any review problem later; the identified risk is 5.2.5
as applied to Mac grid launchers in 2025-26. Midas will also let a user pin a single Sidekick
to the real iOS home screen through Shortcuts "Add to Home Screen", as Kiln does; timing open.
End of 2026-10-07: encryption for build 1 is tier 1 on Cloudflare: a master key as a Worker
secret, a random data key per user stored wrapped in D1, record values encrypted before storage;
recovery always works, Midas could technically decrypt; tier 2 (passkey-wrapped, Midas cannot
read) is the upgrade path. Back to the folder: left-edge swipe, temporary. Focus is reminders
only. Reminders research for 20 apps: midas-intel `docs/research/reminders/ANALYSIS.md`.
Notifications and the iOS limit of 64 scheduled notifications per app (shared by all Sidekicks):
now, a simple internal engine in the shell keeps Midas's own unlimited queue, books the soonest
batch with iOS and tops it up whenever the app runs. Known issue, later: if the phone does not
run for days, reminders beyond the booked batch do not fire; the fix (server push for anything
past the phone's booking window) is deferred.
2026-10-08: Sidekicks start minimal and are rebuilt on request (build recipes from the knowledge
bank, followed by subagents), with the leave-reason basics in from day one and native shell
primitives built ahead. **Discovery through suggestions is Midas's key offering**: Midas offers
features as prototypes before the user asks. Planned for W3 (Oct 13 to 18); the item it displaces
is not yet named.
Strategy, 2026-10-08 (design doc, `### Which RFSs Midas sits on, and where the moat is`): Midas
combines Koomen's "A Cloud for Small Software", Schaad's consumer RFS and Koomen's "AI Horseless
Carriages"; it is private infrastructure sold to consumers, a wrapper like Supabase or early
Dropbox, whose moat is data gravity, sharing pull, compounding knowledge, trust and the phone
layer. Open: what Midas may learn from given the privacy rules, and whether on-device models
count as prompts.
2026-10-09: encryption (tier 1 and tier 2) is demoted to a later phase, revisited once Midas
has 5,000 users. Until then record values are stored unencrypted; the passkey sign-in gate
decides who can read an account's records but does not encrypt them.
2026-10-08: sign-in is a name plus a passkey (Apple passkeys), replacing Sign in with Apple
(D2). The shell asks once; the backend verifies passkeys with `@simplewebauthn/server` and keeps
only a hash of each session token. Passkeys on a phone need the Associated Domains capability
on the App ID and the backend's apple-app-site-association file live.
2026-10-10: the shell is signed by the paid team `ZQ2JPFYL98` (bhuvanrj83), not `YJ76245TM4`;
`DEVELOPMENT_TEAM` in `shell/project.yml` and the apple-app-site-association app ID
(`ZQ2JPFYL98.com.bhuvanrj.midas`, `backend/src/auth.ts`) follow it. The shell is installed on
the founder's iPhone 16 Pro.
2026-10-10, backend: **no user data may be lost, from now on** (nothing is stored yet, so nothing
is lost so far). **Only the founder runs database operations that delete**; agents never run
deleting statements against a remote database. Sidekicks are **assigned per person** (one small
assignments table; answers build 1 open question 3). Backend changes go to a **staging Worker**
before the live one. On the list, not built now: an independent copy of the data (backups beyond
Cloudflare's own, replication).
2026-10-10, records: **one record may hold at most 64 KB** (the record's JSON text), on the
phone and on the server, so every record the phone accepts can be backed up. Screenshots, images
and other large files do not go in records: they are planned as files stored in R2, with the
record holding a reference (`docs/CONCERNS.md`, concern 4; first user: a reminder that shows a
screenshot). Built 2026-10-15 in the unified data rework: files go to R2 (`midas-files`), the
record holds `file:<id>`, Sidekicks call `store.putFile` (midas-intel `docs/plans/2026-10-15-unified-data-v2.md`).
2026-10-10, import: **Apple Reminders are imported on the iPhone** (must ship before the
Reminders Sidekick goes to others; founder, 2026-10-09). The Sidekick writes a
`request:<id>` record `{kind: "import.apple-reminders"}`; the shell shows its own sheet and the
iOS Reminders permission, reads EventKit and writes the export back to that Sidekick only as
`import:<id>:<nnnn>` parts under 64 KB each; no native bridge. Reminders are matched on Apple's
`externalId`: the phone's version wins and updates what is there, Midas-only fields (snooze, last
done) stay, nothing is removed; a Mac export file only adds. The page deletes the `import:` parts
after bringing them in (their rows stay in the server's append-only history; accepted, about
100 KB per import). Built and merged 2026-10-10; not yet tried on a phone.

2026-10-10, wording: **the founder approved the whole wording mockup** (`docs/mockups/wording-2026-10-10.html`,
branch `agent/wording`) as shown, including the rows marked UNSURE at their proposed values, for
the shell and the Reminders Sidekick, following `docs/WRITING.md`. Welcome screen: "Get Started"
and **"Sign In"** (W5, replacing option B "I've used Midas before", chosen earlier the same day);
the line "What should we call you?" removed; field "Name". Import sheet: "Import Apple
Reminders" with "Continue" / "Not Now", no explaining lines.

2026-10-11, reminders: **This Week and This Month are replaced by a list stack** (founder; This
Week ran Monday to Sunday, so on a Sunday tomorrow's reminder was missing). Pulling past the bottom
of a list shows the next list's name, then the next list rises as a full page over it; pulling
down at the top goes back. Order: Today, then the drawer order. New built-in list **Next 7 Days**
(tomorrow to 7 days out, compact rows, time on the right). Removed: page dots, the red Past Due
button on Today. Circle colours: the reminder's list; with no list, blue today, Scheduled colour
another day, grey undated. Scheduled is orange, All green. Mockup
`docs/mockups/next-7-days-2026-10-11.html`. A day in Next 7 Days with no reminders shows only its
header. Defaults the founder accepted: a repeating reminder shows once, on its next occurrence (as
in Scheduled); day headers use the app's date style ("Tomorrow 12 Oct"); a reminder added in Next 7
Days is due tomorrow, all day. Reminders imported from Apple keep their Apple list and its colour,
so blue circles in Scheduled are usually Apple's "Reminders" list, not a missing rule. Commits
1baebbe, bb6fc41; tests `reminders-next7`, `reminders-circle-colour`, `reminders-next7-empty-days`.
Built 2026-10-11; not yet tried on a phone.

### Plan additions, 2026-12-19: a failed edit never sits on "Taking a Deeper Look" forever (founder)

Founder, 2026-12-19, after the Alarm edit of 2026-12-03 (bd7de442) sat on "Taking a Deeper Look"
for 16 days: its runner was blocked from editing (permission rules, fixed in the runner 2026-12-07)
and nothing ever re-ran it. A "Try Again" for the person was rejected ("how would resending it
make any impact if the permissions are that I technically cannot change it?"). Approved
("Yes, perfect"):

- **Our fault** (runner error, agent blocked, no outcome.json, crash): the founder gets an alert at
  once; the report stays queued for a re-run; when the runner starts or its code changes, every
  such report re-runs by itself. The person keeps seeing "Editing…", never a dead end, never a
  Try Again.
- **Not possible** (outcome `unsupported`): the person gets one plain line once (e.g. "Can't do
  that in Alarm yet") and the tag closes. Never "Taking a Deeper Look" forever.
- **Tried and couldn't** (checks fail after edits): stays "Taking a Deeper Look" (2026-11-01 rule)
  and the founder gets an alert to finish it by hand.
- A re-run of a job whose old job or log folder exists works (moves the old one aside), never
  "job folder already exists".

Staging only until the founder says live.

### Plan additions, 2026-12-03: Daily Planner Sidekick (founder)

Founder, 2026-12-03: "We have done research for daily planner, and all we need to do is build a
sidekick and publish it." Built from `docs/primitives/daily-planner/` (core set that runs on
today's shell; Structured is the main reference, midas-intel `docs/research/daily-planner/`).
Id `planner`, name Daily Planner. Staging first; assigned to every real staging account and every
new sign-up in the same deploy, with Recipes, Groceries, Timer and Daily Progress added to the
sign-up list too ("when I say assign all the sidekicks, that means all the sidekicks",
2026-12-03). Daily Progress stays a separate Sidekick (it reads To-Do and Timer).

### Plan additions, 2026-12-03: Sidekicks in Claude, a remote MCP connector (founder)

Founder, 2026-12-03: "Let's just fucking build it. Let's build the Claude ... connectors as well",
then "I just want it to be connected to Claude. Fuck ChatGPT. Yes, one allow covers all the
sidekicks." What is built (staging only until he says live):
- One remote MCP server on the Midas API (`/mcp`), OAuth by Cloudflare `workers-oauth-provider`,
  sign-in with the Midas passkey. One Allow covers every Sidekick, to see and change.
- Three tools: `list_sidekicks`, `describe_sidekick`, `run_action`. `run_action` runs the
  Sidekick's own `tools.js` on the server, in a sandbox, with the person's records, time zone and
  language; writes go through the same checked ops as the phone; the phone is told to sync.
- Claude only. ChatGPT is not a target.
- Sandbox: the Cloudflare account is on the free plan, so tools.js runs in QuickJS inside the
  Worker. Dynamic Worker Loader (Workers Paid, $5/month) stays a one-setting switch if QuickJS hits
  the free plan's CPU limit.
- Delete Account and Disconnect (Settings, Connected Apps) cut Claude off at once.
- Full plan and the 23 verify fixes: midas-intel `docs/plans/2026-12-03-connector.md`.

### Plan additions, 2026-12-03: every install sees the first run (founder)

Founder, 2026-12-03: "my account got carried over because of the passkey ... We have to remove that rule,
and every install sees the same thing." A fresh install clears the Keychain session left by a deleted
install (`InstallMarker`, `midas.install.marker`) and starts as a guest at step 1; signing in with the
passkey at the end brings the account back. Updates (other `midas.*` keys present) stay signed in. The
top-right Continue to Sign In stays as it is; no Skip button.

### Plan additions, 2026-11-30: build 47 fixes and picks (founder)

Founder, 2026-11-30: "Merge T1, T2, T3 to the main for build 47", "each sidekick should have a repair
agent on its own", and answers to the open list. All for build 47:

- **Home tiles stop jiggling** when arranging ends (CONCERNS 27). **Sidekick pages never zoom** on a
  double tap or fast taps: each page's viewport has `maximum-scale=1, user-scalable=no` and `html {
  touch-action: manipulation; }`; every repair agent and Make's builder keep it (CONCERNS 26b).
- **Every Sidekick has its own repair agent** (`runner/agents/<id>.md`), shared-data ones (Daily
  Progress, Groceries) included.
- **Daily Progress and Groceries ask for cross-Sidekick access after a tap**, like Timer.
- **Lead settles minor picks** ("only the necessary ones you give"): Groceries swipe and
  remove-recipe hide, Clear Cart stays a real delete; Groceries and Timer keep their own setting
  names, Recipes gets look keys only; Daily Progress gets the current settings engine; Recipes Cherry,
  Timer Tomato; Recipes' Add-to-Groceries records older than 30 days are cleared on open.
- **Reminders (a) and (b) are built** (contrast of every visible colour; nearest setting).
- **Deleting a Reminders list hides its reminders**, like Apple. No way to bring hidden things back.
- **Privacy page** states the IP hash kept for new accounts (guest sign-up limit).
- **Timer gets voice tools** for its break buttons.
- **Recipes Paste a Link does not work for now**; later a pipeline for pasted links (YouTube).
- **Migrations:** the second 0017 (`0017_spaces.sql`) becomes `0021_spaces.sql`.
- **The Midas app tells a page every request kind it handles:** `ShellRequests.supportedKinds` lists
  `space.invite`, `space.leave`, `space.report`, `space.remove` and `open.link` too.
- **Founder retests build 47 as a new person:** Midas Test removed from the phone, installed fresh, new
  account, first run from the start.

### Plan additions, 2026-11-30: Make builds the Sidekick itself; the create-sidekick skill (founder)

Founder, 2026-11-30: "can we do the whole skill of building a sidekick? Let's create a skill for that,
and for make, let's connect that skill. When a person asks for make, it is sort of an interactive chat
where it asks two or three questions ... and just builds the app for them ... We'll be running something
similar to the Claude Code setup we have now for repairs." Then: "It is straight up deployed once the
tests are written and the tests pass", "we'll get it onto staging only", "Let's get it onto build 47
right now", and asked to bring the build time from minutes toward 2 minutes.

- **create-sidekick skill** (`.claude/skills/create-sidekick/`): one skill, used by hand and by Make's
  build jobs. Written from `docs/process-notes/*.md`, `docs/MAKE-BUILDER.md`, `docs/ICONS.md`,
  `docs/WIDGETS.md`, `docs/WRITING.md` and CLAUDE.md's Sidekick rules (agent-connected, widget, own repair
  agent, unified records, no zoom).
- **Fast path, nothing the app does not need:** no web research, no primitive docs, no clickable
  prototype, no design pick rounds. A scaffold script stamps the shared plumbing (store, settings engine,
  CSP-ready page, no-zoom viewport, icon light/dark, a small widget, tools.js and test skeletons); the
  model writes only the Sidekick's own logic, starting from the closest existing Sidekick or primitive.
  Small first; it grows later through repair. Target: 2 minutes; measured on real runs.
- **Make flow:** the person says the problem in Make; the server asks 2-3 question cards (the existing
  T2 cards), generated by a model in seconds; after the answers a build job goes to the Mac mini runner,
  which runs Claude Code with the skill (like repair jobs). When its tests and the deploy gate pass, the
  Sidekick is deployed privately to that person and assigned to them, and the thread shows Built (the
  existing R2/R3). No founder approval step. A failed build tells the person and the founder.
- **Each made Sidekick has its own repair agent**, written by the build, used by repair from then on.
- **Staging only** (a per-environment switch, off on live) until the founder says live. No app change:
  build 47's Make screens are used as they are.
- **Delete Account removes a person's Make builds too** (`make_builds` rows, which name their Sidekick),
  as the privacy page promises for all their data (lead, 2026-11-30, under the founder's Make decision).

### Plan additions, 2026-12-01: Make fills a made Sidekick in after it ships; settings are checked; behaviour settings (founder)

Founder, 2026-12-01: "once you build and give the app, then do the research and then populate all these
features. There's a slight chance that the user may ask for repair immediately after ... that's a risk we
are willing to take ... spawn another agent to do this repair and populate everything, and, in the
background, connect the stuff for that immediately so that things do speed up." And: "it has to check
that it did. Setting should be given. And we need behavior settings ... Each sidekick should have
behavior-side settings."

- **Fill-in job after the build:** once Make's build is deployed and the person has it, the runner starts
  a second job on the same copy in the background: research what people ask of this kind of app, write the
  copy's primitives (every likely option with its fields, the plan/tool to add and the setting that covers
  it), add the settings below, wire the repair agent to read the primitives, run the check and publish a
  new version of the copy. The person is not told; the thread already says Built.
- **A repair that arrives during the fill-in** is the accepted risk: the fill-in publishes only on top of
  the copy it started from; if the copy moved (a repair landed), it redoes its work on the new copy once,
  otherwise it stops and logs.
- **Settings are checked, not hoped for:** the check fails when a part the page draws has no setting
  (colour and size at least, show/hide where it can be hidden), or when the Sidekick has no behaviour
  settings. Behaviour settings change what the Sidekick does or which way it does it (order, defaults,
  units, what counts, when it resets), not only how it looks; each one must be read by the logic and
  tested to change the result. They feed the setting lane, so those repairs need no code job.
- **Each Sidekick has behaviour settings**, made and built-in alike; the 14 built-in ones are a separate
  round (founder to say when).

### Plan additions, 2026-12-18/19: staging round, Photo Reel, Grounding, Journal, Habits, platform pieces (founder)

Brief: `docs/briefs/staging-round-2026-12-19.md`. Research and the founder's decisions: midas-intel
`docs/research/staging-round-2026-12-18-BRIEF.md`, `photo-feed/`, `grounding/`, `journal/`, `habits/`.
Founder said build 2026-12-19.

- **Every Sidekick opens offline** (founder, 2026-12-18): the shell keeps the last good bundle of each
  Sidekick on the phone and opens it when the server cannot be reached.
- **Face ID lock per Sidekick** (founder, 2026-12-18; CONCERNS §31). A page toggles it with the request
  `sidekick.lock` `{ locked }` (unlock asks Face ID); the shell lists the kind and a `locked` field in
  `{ op: "shell" }`. The shell sends the locked set to the server (`PUT /me/sidekick-locks`); server pushes
  for a locked Sidekick drop their body text, and connector calls into it are refused.
- **Haptics for pages** (founder, 2026-12-18, "build vibrations"): request kinds `haptics.play`
  `{ pattern }` and `haptics.stop`, listed in `{ op: "shell" }`.
- **No file size cap** (founder, 2026-12-18: "Let's not cap the video size"): a page's `putFile` takes
  any size; large files go from the page in parts to a file on disk and upload to R2 in parts. The
  20 MB page cap is removed.
- **Shared files:** a file referenced by a record in a space is readable by every member and that
  space's web guests. Guests sign in on the Midas website with a passkey made on their first visit.
- **Server reminder queue** (founder, 2026-12-19): the server sends any due reminder the phone did not
  book with iOS, so the 64-per-app limit no longer caps reminders.
- **Photo Reel:** private posts (photos, video) and 24 h Stories with friends; comments, no likes, no
  DMs, no follow requests (sharing = mutual follow); own name and look, Instagram's layout.
- **Grounding:** many grounding activities with full-screen visuals and haptics, breath holds included,
  calm modern palettes (no purple), no 988 button, wellness words only.
- **Journal:** guided questions, one at a time; month calendar with dots; no AI; day starts 4 am.
- **Habits:** a few habits at a time, added whenever he types one; shared with friends who can view.
- **Every Sidekick has light and dark built in** (founder, 2026-12-19), following the system with a
  manual switch.

## 6. Current state and next steps

### Open, 2026-12-03: Make builds and fills in Sidekicks, staging only (lead session)

State: Make's own build (6945a73) and the fill-in with checked settings and behaviour settings (bb8af7a)
are on main, staging only, no app change. Staging was updated 2026-12-02 (database, server, 14 Sidekick
pages, runner; `docs/checklists/build-47-test-2026-12-02.html`); the runner logs "staging Make builds on"
and "staging Make fill-ins on". No Make build has run yet.

Next (founder): make a Sidekick through Make in Midas Test and read the build and fill-in timings
(`docs/DEPLOY.md` 3.7, 3.7.1). Later, founder to say when: behaviour settings for the 14 built-in
Sidekicks. Leftovers: `docs/CONCERNS.md` §34.

### Open, 2026-11-30: build 47 on main (lead session)

State: the build 47 line (`agent/rollout-classic`) is merged into `main` with all suites green on the line:
guard 42, backend 3382 + typecheck, shell 1637, midas-intel 31. It holds everything of `agent/rollout-all`
(repair fixes of 2026-11-28, first run + guest limits, the 11-29 clean-up A-K, the real repair stage tag,
every Sidekick on the new repair line) plus Recipes, Groceries, Timer and Daily Progress, and the founder's
2026-11-30 decisions (section 2, "Plan additions, 2026-11-30: build 47 fixes and picks"): tiles stop
jiggling, pages never zoom, every Sidekick has its own repair agent (`progress.md` added), the classic four's
picks, T6 (a) and (b), Reminders list delete hides, the privacy page's IP-hash line, Timer's break voice tools,
the request kinds list, migration `0017_spaces.sql` renamed `0021_spaces.sql`.

Staging (deployed 2026-11-29/30, before today's changes): migrations up to 0020 and the old-named 0017_spaces
applied; Worker 7628792a; the 10 Sidekick bases deployed and assigned to every non-guest staging account.
Live pages, copies, server and starter sets are untouched until the founder confirms. The Mac mini runner
clone is on 02cce46 (serves live too).

Next (founder):
1. Before the next staging migrate, record the renamed migration as applied (`docs/DEPLOY.md` 3.1):
   `cd ~/Desktop/Midas/midas/backend && npx wrangler d1 execute midas-staging --remote --env staging --command "INSERT INTO d1_migrations (name) VALUES ('0021_spaces.sql')"`.
2. Deploy today's changes to staging (server, every Sidekick page incl. the four new ones, the runner
   clone to this line), per `docs/DEPLOY.md`. Done 2026-12-02 (checklist; runner clone on 983b742).
3. Archive Midas Test build 47 from `main`, upload, then retest as a new person: delete Midas Test from
   the phone, install fresh, new account, first run from the start.
4. Then set the minimum app build for Alarm, Voice Notes and Split, and try invite links on a phone.

Open, not decided or not built: Groceries' repeat-off on a waiting item still deletes (test-guardian kept it,
like Clear Cart); plain size words ("huge") are the model's to map; other Sidekicks get only the text
contrast check until their manifests say what each part sits on; a later Apple import may bring a hidden
list back; Timer's 5 prototype picks; Recipes' Paste a Link (later, a link pipeline); Groceries sharing
(shell side); personal copies made before today keep zooming until repaired; Boomi's Reminders copy in
`copies/` keeps its old viewport.

### Open, 2026-11-08: Money on staging (agent/money)

State: Money and the photo handover ("Plan additions, 2026-11-08") built on `agent/money`, on
staging only (server, Sidekick, runner clone, assigned to "R J"). No shell change: build 23 is
enough. Live is the founder's call (`docs/DEPLOY.md`, section 4: server, then
`deploy-sidekick.mjs money --env live`, then `assign-sidekick.mjs "<user>" money --env live`).
Open: Money's widget; the receipt accuracy measurement on real receipts.

2026-11-09: Money's Wallet icon is a shell change, build 24 ("Plan additions, 2026-11-09"). The
founder archives build 24 (Midas scheme) for TestFlight; the manifest's new tile colours are on
staging, live with the founder's `deploy-sidekick.mjs money --env live`.

### Open, 2026-10-31: build 22 (lead session; updated 2026-11-02)

State: build 22 merged to main (`36caec1`, all suites green: guard 42, backend 1249, shell 1088,
midas-intel 31), build number 22, decisions in "Plan additions, 2026-10-31" and "Plan additions,
2026-11-02". Agents' leftovers:
`docs/concerns/2026-10-31-{edit-voice,settings-delete,pages-icons,edit-failed-store}.md`.

Done since (2026-11-01/02):
- **Onboarding** built and merged (`ea73251`; sign-in on the popup `abbc6b2`).
- **Starter Sidekicks:** every account gets Reminders, Water and To-Do (`e81e6cd`).
- **Microphone text** "Midas listens when you speak a request or an edit." and the **dead-end
  sweep** (`8300bc7`). Leftover sweep items 4-14: founder's call.
- **Privacy manifest** (`shell/Midas/PrivacyInfo.xcprivacy`), the P1 look for `/privacy` and
  `/support` (`96a32e3`), `scripts/sim.sh` committed (`28524fb`).

Build (now), one worktree each (founder, 2026-11-02):
- **AI consent screen (Apple 5.1.2(i)):** `agent/ai-consent`; one tap before jess and Edit send
  anything to AI, in onboarding. Open founder pick: name the AI providers on it and on `/privacy`,
  or not. Guideline text says "disclose where"; developer reports say review asks who receives
  the data.
- **Small fixes:** `agent/small-fixes`; a jess request waiting on a failed edit stays Not Done
  after the founder's hand fix; a Workdesk card deleted while working comes back as a new card;
  `scripts/test-all.sh` default simulator "iPhone 17" no longer exists (agents run it as
  `scripts/sim.sh run zsh -c 'scripts/test-all.sh'`).
- **To-Do widget:** `agent/todo-widget`. **To-Do typed text:** `agent/todo-add-fix`.
- **Lost-passkey recovery by email:** `agent/account-recovery`.
- **Account deletion paths:** `agent/account-deletion`.
- **Privacy page words** (decided 2026-11-02, "Plan additions, 2026-11-02"): not in
  `backend/src/public-pages.ts` yet.
- "That name is taken" stays as is (the review notes cover it).
- **Housekeeping:** the simulator pool guard test (fails) untracked in the main checkout; old
  worktrees (`deploy-care`, `handoff-*`, `merge-build-22`, `privacy-manifest`, `repair-data`,
  `worklog-links`) and stale Herdr workspaces; staging repaired copy `9-GAkqjLqjvn6Hyr9-AbTg` left
  by deploy-sidekick, needs merge. Local main is behind `origin/main`, with unpushed `fad17e8`
  (WIDGETS rule) and uncommitted edits.

Order from here (founder, 2026-11-02): build work merged and `scripts/test-all.sh` green, then the
founder tests build 22 (Midas Test on his phone: onboarding, hint cloud, Make sheet, swipes, long
press in the grid), then the deploys, last, right before App Store Connect: staging (migrations
0011-0013, server, page deploys for Water, Reminders, To-Do, care-reminders and Boomi's copy,
`assign-make-to-everyone`, `assign-starter-sidekicks-to-everyone`), then live the same. care-reminders live
(founder): `cd ~/Desktop/Midas/midas-worktrees/deploy-care/backend && node
scripts/deploy-sidekick.mjs care-reminders --env live`. Founder: APNs key and `APNS_KEY_P8`,
`APNS_KEY_ID`, `APNS_TEAM_ID` on staging and live; Cloudflare plan check and budget alert (Workers
Logs pricing changes 2026-12-01).

Upload: 0.1.0 (22). Submit: privacy URL, Test Information, review notes, external group
(`docs/briefs/app-store-submission.md`; whole sequence `docs/briefs/public-testflight-prep.md`).

### Open, 2026-10-28

State: main `8ab63a0`, pushed. Water is on live for Amogh only (`20261027T205827773Z-5892cf52`;
his first live repairs ran on it 2026-10-28), with the ? menu and the streak chip at 0 days.
- **Build 21 to live (founder):** `cd ~/Desktop/Midas/midas/shell && xcodegen generate`, scheme
  **Midas**, Archive, upload 0.1.0 (21). Brings Water's widget, dark widgets, instant taps and the
  Add to Home Screen sheet to live.
- **Water widget at 0 L:** founder picked A (2026-10-30); built for build 22.
- **Not now:** tilt for Sidekicks (CONCERNS #18); Water's remove is hard to find (CONCERNS #19).

### Open tasks, 2026-10-24

State: main `5bc4692`, pushed (2026-10-24). Live and staging run main's server: migrations
0001-0010 on both (0010 `repair_result` on live since 2026-10-23), `midas-api` deployed. Midas
0.1.0 (15) uploaded to TestFlight (G+1 voice glow, B+2 Undo/Clear, the repair UX upgrade). Sidekick
pages on live: Reminders `20261023T073609661Z-57f3402b`, care-reminders
`20261023T073725671Z-d3e6d333`, with `tools.js`; jess assigned to every user. `JESS_GROW`: on for
staging; on live the founder's call. The repair runner on the Mac mini serves live and staging
from one process. Deploys follow `docs/DEPLOY.md`.

Next, in order:
1. **Make** (founder, 2026-10-24: "Docs are updated first, then building starts"): built into the
   app, one thread per request, T2 question cards, no repair on Make or jess, text only.
   Brief `docs/briefs/make.md`; section 2, "Plan additions, 2026-10-23".
2. **Push notifications, with Make:** only for question cards and "built" to the person, every
   message to the founder; then "Your app has been repaired." when the app is closed.
3. **The rest of public TestFlight, then the App Store (unlisted)** (founder, 2026-10-23): end-to-end
   test on live, a new account's first screen, privacy policy URL, Test Information, review notes,
   dead-end sweep, external group and Beta App Review, tester cap. Prep list and owners:
   `docs/briefs/public-testflight-prep.md`. Whether Make gates the public link is the founder's
   call.

Done 2026-10-26 (build 18), founder: "why are reminders their own widgets... we might need to fix
this":
- The Reminders widget is made with the widget builder: the Reminders Sidekick writes `widget:today`
  (small, medium, large). The builder gained late times (red once late, up to 24 extra looks a day),
  a "+N more" line instead of page arrows, and a reminder tick that shows at once. The native
  Reminders widget is removed from the gallery; a person who placed one re-adds it as a Sidekick
  widget. Merge `aa892ea`.

To do (founder, 2026-10-23), not started:
- Every Sidekick app icon has a light and a dark variant. Today the Reminders tile stays light when
  the phone is in dark mode.
- Repair runner uptime (`docs/concerns/2026-10-13-repair-runner.md` section 5): offline alert from
  the server, hourly health line and a free-disk check, stale-code warning; the founder's FileVault
  and automatic-update settings. "We will come back to it later."
- Daily-planner primitive (`docs/primitives/daily-planner/`, on the current record format since
  `7e6ab19`): the founder approves the type names (`planner.item`, `planner.settings`, ...) and the
  draft `repeat.moved` field, and decides the 9 patterns the current format cannot hold (its
  `records.md` section 12). Its guard check `test_daily_planner_primitive.py` passes and is not
  committed (guard files are the founder's).

Done 2026-10-26, build 16 (founder archives and uploads):
- **jess's logo from one place** (to do of 2026-10-25): the `JessTile` and `MakeTile` images live in
  `shell/Shared/Shared.xcassets`; `SidekickIconView` draws them for jess and Make on the home grid,
  in widget folders and in Make, never the catalog's `circle.circle.fill` / `plus` symbols. Controls
  keep `JessSymbol` (the same written word); the App Shortcut keeps `waveform` (iOS takes only SF
  Symbols there).
- **"Jess" with a capital J** (to do of 2026-10-23): the shell shows it whatever the catalog sends.
  The server's `JESS_LISTING.name` still says "jess": its test changes only through test-guardian.
- **The app installs on iOS 17 and up again:** `deploymentTarget` sat under `configs:` in
  `shell/project.yml` since 2026-10-07, where xcodegen ignores it, so each build needed the iOS of
  its SDK (iOS 27 with Xcode 27; phones on iOS 26 could not install). Guard test
  `tests/guard/test_deployment_target.py`.
- **Bhumi's Reminders:** her copy with Today, Next 7 Days and Scheduled only, in
  `copies/reminders/boomi/` (concerns: `docs/concerns/2026-10-25-boomi-reminders.md`). Live user
  `Gp9BeoMrdPjuKLBHY4s2jg`; assigning and deploying her copy is the founder's to run. Import Apple
  Reminders and Import File are back in her More menu (founder, 2026-10-26: "it's a reminders
  feature"); Apple's lists are left behind, since her copy has no lists.
- **jess and Make stay built into the shell** (founder, 2026-10-26): native screens, assigned at
  sign-up; not moved to web Sidekicks or manual assignment. So every shell change ships as a new
  build: raise `CURRENT_PROJECT_VERSION`, the founder archives in Xcode and uploads.

Done 2026-10-23: the repair UX upgrade and repair voice fixes, merged, build 15 uploaded, 0010 on
live (section 2, "Plan additions, 2026-10-23"); `docs/DEPLOY.md`; live rollout of the jess work;
the runner's token-file exposure closed (concerns section 4: agent file tools limited to the job folder, the agent's tests under
`sandbox-exec`); `agent/repair-data`, `agent/jess-look` and `agent/jess-workdesk` merged; the
daily-planner primitive moved to the current format and committed; midas-intel `docs/` (digests,
shell-vs-native research, X header drafts, YC draft) committed.

Later (founder, 2026-10-23: no router work soon): the jess router eval
(`backend/scripts/eval-jess.mjs`, 156 sentences, never run live) and any router revamp (Jev,
CONCERNS §14).

Later, already recorded elsewhere: Siri phrases ("Talk to jess in Midas"); repair notifications to
the founder (section 2, "Next build item"); Jev for the router (CONCERNS §14); tool removal history
(§15); relative times after a repair re-run (§16); voice logs reduced to errors (§12); staging test
accounts "Test" and "Voice Check …" look disposable (deletion is the founder's).

Worktrees left, all merged and safe to remove (2026-10-24): `care-repeat`, `jess-look`,
`jess-workdesk`, `repair-data`, `repair-polish`, `repair-ux`, `repair-voice`, `repair-words`,
`widget-app`, `widget-extension`, `widget-reminders`.

State on 2026-10-11 (lead session). Everything below is merged into `main` and pushed.

**Two servers** (`backend/wrangler.jsonc`; scripts take `--env staging|live`):

| | Live | Staging |
|---|---|---|
| Worker | `midas-api` (`midas-api.midas-backend.workers.dev`) | `midas-api-staging` (`midas-api-staging.midas-backend.workers.dev`) |
| D1 | `midas` | `midas-staging` |
| R2 bundles | `midas-bundles` | `midas-bundles-staging` |
| Used by | Release builds (TestFlight) | Debug builds (Xcode Run) |

- Migrations 0001 to 0004 applied on both (auth; unique names, case-insensitive; Sidekick
  assignments; append-only `ops` table with trigger `ops_are_never_updated`). Run them only with
  `node scripts/migrate.mjs --env ...`, which exports D1 first to `~/midas-backups/` and the R2
  bucket `midas-backups` (bound to no Worker). The founder approves every remote migrate, deploy
  and Sidekick deploy; the lead session's tool blocks it from deploying live, so the founder runs
  live commands.
- Routes: `/health`, `/auth/*` (name plus passkey; `RP_ID` per environment), `GET /sidekicks`
  (the signed-in person's assigned Sidekicks with name, SF Symbol and color from each manifest),
  bundles, `/sync/push` and `/sync/pull` (records, at most 64 KB each).
- Scripts in `backend/scripts/`: `migrate.mjs`, `backup-db.mjs`, `deploy-sidekick.mjs` (uploads a
  new immutable version and moves `current.json`; live refuses unless staging has the same page),
  `assign-sidekick.mjs`.
- Founder's accounts: "R J" on staging and "RJ" on live, each with a passkey on the iPhone 16 Pro;
  Reminders is assigned to both.
- Reminders page deployed with the approved wording: staging `20261011T065908559Z-1064a312`,
  live the same page (founder ran it, 2026-10-11).
- Reminders with Next 7 Days and the list stack (section 5, 2026-10-11, reminders): staging
  `20261011T195421796Z-0201ef16`; live is the founder's to run
  (`node scripts/deploy-sidekick.mjs reminders --env live`), not confirmed here.

**Shell** (`shell/`, xcodegen; signed by team `ZQ2JPFYL98`, bundle `com.bhuvanrj.midas`):

- **Midas Test, a second app on the same phone (founder, 2026-10-14):** "create a new bundle (for
  the shell midas test) so that I can have 2 installs on my phone at the same time", so the
  everyday Midas stays the same and updates are tried quickly in the test app. Build configuration
  `Test` and scheme "Midas Test": bundle `com.bhuvanrj.midas.test` (widgets
  `com.bhuvanrj.midas.test.widgets`), App Group `group.com.bhuvanrj.midas.test`, name "Midas Test",
  staging server, its own entitlements files `Midas-Test.entitlements` and
  `MidasWidgets-Test.entitlements` (same production-mode passkey domains, test App Group). Staging
  serves the test app ID in its apple-app-site-association. Debug and Release are unchanged.
  Founder, 2026-10-15: every build made to try something (simulator or iPhone) uses Midas Test,
  never Midas (rule in `CLAUDE.md`).

- Welcome: name field, "Get Started" (new account) and "Sign In" (existing passkey).
- Home is an icon grid of assigned Sidekicks (`SidekickHomeGrid.swift`); a Sidekick opens full
  screen in a WKWebView, swipe from the left edge to go home.
- Local record store with outbox; `RecordSync.swift` pushes and pulls; a fresh install shows the
  restoring screen before the grid.
- Notification engine for `reminder:` records (`docs/NOTIFICATIONS.md`).
- Apple Reminders import on the phone (section 5, 2026-10-10, import).
- Passkeys run in production mode on every build (2026-10-11): one entitlements file,
  `shell/Midas/Midas.entitlements`, no `?mode=developer`. Apple's CDN serves the AASA for live and
  staging (`ZQ2JPFYL98.com.bhuvanrj.midas`). The temporary Debug developer-mode file is removed.
- Version `0.1.0`; it stays 0.x until the founder calls a 1.0 (2026-10-11). The build number is
  `CURRENT_PROJECT_VERSION` in `shell/project.yml`; raise it by one before every upload.
  `tests/guard/test_release_config.py` checks both.

**Sidekicks:** `sidekicks/reminders/` (the founder's Reminders, built from the design process in
midas-intel `docs/process/sidekick-design-process.md`), `sidekicks/hydration/` (Water) and
`sidekicks/todo/` (To-Do, from the to-do primitive, 2026-10-31; not deployed yet).

**Rules files every agent reads:** `docs/WRITING.md` (words on screen), `docs/NOTIFICATIONS.md`,
`docs/CONCERNS.md` (open risks: 4 files larger than a record go to R2, 5 a lost passkey),
`docs/PARALLEL-AGENTS.md`, `docs/briefs/` (one brief per past agent; all those agents are
finished and closed as of 2026-10-11).

**Tried on a real phone, all pass** (founder, 2026-10-11, iPhone 16 Pro, TestFlight build 0.1.0
(1) against live):

1. Records come back: the founder deleted Midas, reinstalled from TestFlight and signed in; the
   records copied from staging were all there, unchanged. Server check: live "R J" holds 84
   lists, reminders and tasks, the same as staging, and no op was written by the reinstall.
2. Apple Reminders import on the phone: works (founder).
3. The new design: icon grid, full-screen Sidekick, left-edge swipe home, new wording: good
   (founder).
4. Reminders list stack and Next 7 Days, pulling down and up: works (founder).

**Next steps:**

0. Beta App Review, target Mon Oct 12 (founder, 2026-10-11). Needed before submitting:
   a privacy policy URL (required for external testing); a new account must not open to an
   empty home grid (today Reminders is assigned by hand with `assign-sidekick.mjs`; how it
   becomes automatic is to be discussed first); Test Information (description, feedback email,
   contact, What to Test) and review notes (sign-in not required: the reviewer taps Get Started,
   types a name, uses Face ID); an external group with the build added, public link on after
   approval. Later builds of 0.1.0 usually skip full review; a new version number is reviewed.
   Plan for Mon Oct 12 (discussed 2026-10-11, start tomorrow; not yet approved to build):
   - The generator is not needed for review. Automatic Reminders is enough: Beta App Review
     checks that the build works as described, is not empty or broken, and follows the guidelines.
   - Proposed design, automatic Reminders: account creation also inserts an `assignments` row
     for `reminders`, in the same sign-up step, on staging and live. `assign-sidekick.mjs` stays for
     other Sidekicks; existing accounts already have Reminders. New test: a fresh sign-up has
     Reminders assigned. Server only, so build 0.1.0 (1) can be submitted without a new upload.
   - Beta description and What to Test describe only what exists (Reminders, made for you,
     Apple Reminders import), never the not-yet-built "ask in your own words" flow.
   - Before submitting: check the shell and the Reminders page for dead ends (a button or screen
     that goes nowhere, placeholder text; guideline 2.1).
   - Known review risks: 4.7 and 2.5.2 (Sidekick pages loaded from the server; answer in the
     review notes: a closed web view, no other origins, no native code) and 2.5.8 (widget folders,
     founder's call to test it here).
   - Questions put to the founder on 2026-10-11, no answer recorded (handoff 2026-10-22; status
     since then not checked): build automatic Reminders as proposed; submit build 1 as is or a
     build with the widgets; privacy policy URL and whether the lead drafts the text; feedback and
     contact email; public link tester limit; the item this displaces before Nov 2.
1. Phone tests: done 2026-10-11 (above).
2. Backend phase 3 (not started): usage metrics, sign-out, a scheduled cleanup of expired
   sessions and challenges, scheduled D1 exports. Redo the backup plan at 100 users.
3. Internal TestFlight (developer-mode entitlements removed 2026-10-11; see the readiness list).
4. Cloudflare billing alerts (Workers Paid has no hard cap): how the founder wants to be told is
   open. Workers Logs pricing from 2026-12-01: "Plan additions, 2026-11-02".
5. Collect friends' Apple ID emails for internal TestFlight (D10). Two friends (founder, 2026-10-11)
   have the same Apple Reminders problem; each gets their own Reminders Sidekick, hand-written.

**Sidekicks outside the shell (founder, 2026-10-11).** Research: midas-intel
`docs/research/2026-10-11-sidekicks-outside-the-shell.md`. Mockups: widget folders artifact
(https://claude.ai/artifact/6BigRus6CmZAVKHdk5bbcK; small, medium, large, mixed; light, dark,
tinted, clear).

- **Now: widgets as folders.** A home screen widget holds Sidekick tiles like an iOS folder:
  small 4, medium 8, large 16; each tile opens its Sidekick (`Link` per tile into
  `router.open(sidekickId:)`). The user adds the widget themselves; that is fine. Guideline
  2.5.8 (alternate home screens) is a known risk; founder's call: use it on internal TestFlight,
  see what Beta App Review says, decide then. The person picks a widget's Sidekicks in its
  settings, in picked order (default: the first of the home grid); a tap on empty widget space
  opens the Midas home. Built and merged 2026-10-11.
  - Widget gallery name is "Sidekicks", not "Folder" (founder, 2026-10-11): no name that borrows
    an Apple Home Screen feature. A short row of tiles is centred (founder, 2026-10-11: one
    Sidekick sat in the top-left corner).
- **The native Reminders widget** (founder, 2026-10-11; replaced 2026-10-26 by the Reminders
  Sidekick's own `widget:today` on the widget builder, build 18): today's reminders only, small, medium and
  large, as in the mockup's second row. Tapping a circle marks the reminder done from the widget
  (founder, later the same day). Widgets cannot scroll (WidgetKit has no `ScrollView`), so when
  today has more than fits, arrow buttons page through them. "All done" when nothing is left,
  "Open Midas" when signed out. Brief: `docs/briefs/widget-reminders.md`. Today's order:
  reminders with a time first, earliest first, then untimed ones (founder, 2026-10-11); the
  Sidekick's Today follows. Built and merged 2026-10-12; count placement: layout D, "Today" and the
  count in a blue pill on one line across the top, rows full width (founder, 2026-10-12).
  A tick works like Apple's Reminders: the circle fills with a dot in the list's colour, the
  title greys, then the row leaves; no cross, no strikethrough (founder, 2026-10-12). All widget
  work is on main and pushed as build 0.1.0 (2) (`8bd3e89`); live on TestFlight and on the
  founder's iPhone (founder, 2026-10-12). Their worktrees are merged and safe to remove (section 6,
  "Open tasks, 2026-10-24").
- **Next week:** Control Center (open a Sidekick directly), App Shortcuts ("Open Reminders",
  "Open any Sidekick"), Spotlight, and `IndexedEntity` for Siri Suggestions.
- **Key feature, built and merged to `main` (`02bc0b4`): one widget any Sidekick fills** (founder, 2026-10-13: "one of
  the key features that needs to be built"; approved to build the same day: "Approve. You can start
  building". Version 2 chosen (layout described by the Sidekick). Displaces nothing before Nov 2
  (founder: "just build and add this to the doc as built"). Plan:
  https://claude.ai/artifact/UXKbkcZ4wkFUagH26rFd8m (`docs/mockups/sidekick-widget-plan-2026-10-13.html`);
  branch `agent/sidekick-widget`. One small/medium/large widget can be placed many times, each copy
  showing a different Sidekick or a different widget of the same Sidekick. The Sidekick saves
  `widget:<name>` records; they sync with the account; the shell fills `$` bindings from records
  and the widget draws fixed pieces. First user: care-reminders "Meds today".)
  Built 2026-10-13, 3 commits on `agent/sidekick-widget` (4cef4d4, 3e1f720, d375410): the
  `widget:` checker, filler, publisher, tap intent (tick, increment, toggle, set, open), two-step
  picker (Sidekick, then its widget), small/medium/large views; care-reminders "Meds today" and
  "Next up"; how to write one: `docs/WIDGETS.md`. 56 new shell tests; worktree shell suite 348/348.
  Not built from the plan: `page` taps and Lock Screen sizes. Renders of the real views:
  `docs/mockups/sidekick-widget-render-{light,dark}-2026-10-13.png`. Waiting on the founder: merge,
  then TestFlight 0.1.0 (3) to check on the phone. One widget named
  "Sidekick" in the gallery; the person adds it and picks a Sidekick in its settings (the list
  comes from the account at runtime, as in the Sidekicks folder widget, so a new Sidekick needs no
  new build). The Sidekick fills it; the shell draws it. Two versions (version 2 chosen):
  - Version 1, templates in the shell: the Sidekick names a template and sends data only. Drafted
    templates: List, Now & Next, Countdown, Progress, Counter, Actions, Number, Habit grid, Day,
    Stack (several Sidekicks in one widget), Card. A new template needs a new build; a new
    Sidekick using an existing template does not.
  - Version 2, layout described by the Sidekick: the shell knows a fixed set of pieces (stack,
    grid, text, symbol, tick circle, bar, ring, chart, timer, image, button) and draws the boxes
    the Sidekick sends. A new look needs no build if it uses known pieces.
  - Both: taps only run actions built into the shell (tick, increment, page, open); a new action
    or a new gallery entry needs a new build; no web view or Sidekick JavaScript in any widget.
  - Guideline 2.5.2 (checked 2026-10-13 on Apple's text): it bars downloaded code "which
    introduces or changes features or functionality"; DPLA 3.3.1(B) allows downloaded interpreted
    code that keeps the advertised purpose, stays in the sandbox and makes no app store. Version 1
    sends data only, so 2.5.2 does not apply (same as the Reminders widget now). Version 2: live
    App Store precedents go further (Widgy imports and shares widget designs as JSON with a public
    gallery; Scriptable runs user JavaScript to build widgets). 2.5.16 met; 4.7.2 answered as for
    the notification engine.
  - Mockups and how widgets and layouts work: https://claude.ai/artifact/T8uxN3REAU923UQsMUNQS3
    (`docs/mockups/widget-lab-2026-10-13.html`). Parked smaller limits:
    `docs/concerns/2026-10-13-glance-widget.md`. Same idea as option C in
    `docs/primitives/daily-planner/shell/planner-widget.md`. Research: midas-intel
    `docs/research/2026-10-13-one-widget-any-sidekick.md`.
- **Recorded, not worked on:** Action button, Lock Screen widgets and controls.
- **Siri App Intents for Reminders, parked (founder, 2026-10-19):** a typed `AddReminderIntent`
  plus `OpenIntent` on `SidekickEntity` would let Siri add reminders and open a Sidekick by voice
  today. Parked: the Action button stays the only voice door for now. Facts recorded: App
  Shortcut phrases cannot carry a free-text `String` parameter (only `AppEnum`/`AppEntity`), so
  "ask Midas to <sentence>" is two turns on classic Siri; whether Siri AI (iOS 27) fills a
  `String` parameter from the full utterance is untested. Research: midas-intel
  `docs/research/reports/App Intents agent access iOS 27.md`.
- Mission check (facts for the mission line above): Siri phrases for App Shortcuts must contain
  the app name (Xcode error, per Apple forum reports); the widget gallery, controls gallery and
  Spotlight list items under the app's name. Whether iOS 26 shows "Midas" under each home screen
  widget is to be checked on the iPhone.

**Internal TestFlight readiness (checked 2026-10-11):**

Ready:
- App icon in the asset catalog: 1024 px, no alpha, plus dark and tinted versions.
- A Release build for a device compiles. The built app has `CFBundleIconName` AppIcon, the live
  host, bundle `com.bhuvanrj.midas` and iOS 17.0.
- Export compliance is answered in Info.plist (`ITSAppUsesNonExemptEncryption` false).
- Passkey domains in production mode (`Midas.entitlements`), AASA served by Apple's CDN.
- Version 0.1.0, build 2 (build 1 uploaded 2026-10-11; build 2 adds the widgets, 2026-10-12); Info.plist reads both from `project.yml`.
- Privacy manifest: `shell/Midas/PrivacyInfo.xcprivacy` declares `UserDefaults` (reason CA92.1),
  build 22 (2026-10-31; replaces the earlier "no required-reason APIs" line, which was wrong).
- First build uploaded and processed (founder, 2026-10-11): App Store Connect shows it "Ready to
  Test" (Internal) in TestFlight. Friends internal group set up, founder added (2026-10-11).
  Next: invite friends, assignments.
- The founder uses the TestFlight build (live server) as their daily Midas from 2026-10-11;
  testing goes to the Simulator, or to a separate dev bundle ID if one is ever approved. Xcode Run
  and TestFlight share `com.bhuvanrj.midas`, so a Run on the phone replaces the TestFlight build
  and switches to staging, where accounts and records are separate.
- 2026-10-11: the founder's staging records (account "R J", 131 ops, Reminders) were copied by
  hand to their live "R J" account, in staging order with the same op_ids (live now holds 134 ops
  for them). Staging was only read.

Open:
- App Store Connect app record exists, renamed by the founder on 2026-10-11 to "Midas: Personal
  Software" (was "Midas: Apps Made for You"; "Midas" alone is taken; the name avoids "apps" in
  public copy). The home-screen name stays "Midas" (`CFBundleDisplayName`). Subtitle, for now
  (founder, 2026-10-11, to revisit later): "Make the things only you need" (29 of 30 characters;
  the other finalist was "Ask for what only you need"). TestFlight does not show the subtitle.
  Its bundle ID still to be confirmed as `com.bhuvanrj.midas` (App Information, General).
- Friends: each is added in Users and Access (role Marketing, Midas only), accepts that email,
  is then added to the internal group, and installs from the TestFlight email.
- A new account starts with no Sidekicks and the home grid is blank. The founder runs
  `assign-sidekick.mjs "<name>" reminders --env live` after each friend signs up.
- Done 2026-10-11: the Release build from TestFlight runs on the founder's phone against live
  (phone tests above).

**Brand and icon, 2026-10-11 (founder):** the record is `docs/DESIGN.md` (colour, type, mark, motion).
Short version: direction is handwritten. The wordmark "Midas" and a
lowercase signature "m" in a hand; the icon is either the small written word or the m on a square.
Colours: black and white plus one accent; no brown, no purple, no blue, no gradients. Opening
motion, chosen: Μίδας in Greek first, then each letter cycles through Greek capitals and locks into
the English letter, left to right ("cycle then lock"). Icon shortlist: centred written "Midas"
(leading), lowercase "midas", small "m" with underline bottom-right. Accent, chosen (2026-10-11, revised the same day; replaced 2026-10-23 by Volt `#CEFF00`, tomato stays
a tile colour, `docs/DESIGN.md` §2.2): Tomato light #FF6347, held in reserve; the shell is
black and white until the founder assigns the accent per use case. Sidekick tiles use a fixed
palette of eight (DESIGN.md 2.3). Dark mode defined now, ships later. App icon landed:
`shell/Midas/Assets.xcassets/AppIcon.appiconset/` (written "Midas", black on white, Caveat Bold
placeholder for the founder's hand), source in `shell/icon-source/`. Founder's
shortlist if it changes: cherry #C41E3A, tomato light #FF6347, tangerine #FF8A00, amber #FFBF00,
lemon #FFE600, turquoise #30D5C8, charcoal (no accent), chartreuse #C9F24D. The real mark is traced from the founder's handwriting (sheet
not yet written). Research and mockups: midas-intel `docs/research/2026-10-11-*.md`.

**Planned, not now (founder, 2026-10-11): the first-open touch screen.** Superseded: built as the
build 22 onboarding ("Plan additions, 2026-10-31: build 22", Onboarding; 2026-11-01). Before the public
TestFlight, not build 2. On first open (and sign-in) the screen says Midas and asks the user to
touch. Where the finger rests, the screen shakes and gathers energy, the app tiles are pulled in to
the touch point, and after a few seconds the energy bursts and the same tiles come floating back
out. Then one line: "The personal touch your apps needed." Still to be planned: duration, haptics,
reduced-motion fallback, skip on later opens, and how it hands over to sign-in.

**care-reminders Sidekick, 2026-10-12 (founder).** A Sidekick for one friend of a friend:
medicine, injections, water, appointments, meetings. Merged to `main` (`79333a1`).
Deployed to staging (account "test") and live, assigned on live to Amogh.
Decisions:
- Design: mockup B2 "Size by urgency" (`docs/mockups/med-reminders-b2-2026-10-12.html`). List
  colours, final: Butter, Slate, Cocoa, Sky, Charcoal, Stone, Sand, Clay, Lavender, Teal, Sage,
  Pistachio, Forest, Apricot. Calm rules: off-white/off-black, overdue soft amber "When you can",
  done sage, "N today" only. Midas brand palette rules do not apply inside a Sidekick.
- Build option A: Sidekick only, no shell change. No nag, alarm or live timer for now.
- Lists carry early alerts that every reminder in them inherits; a list may have none. Delete a
  list deletes its reminders, with Undo. Done on any early alert completes the whole event.
- Add/Edit Reminder (founder, 2026-10-12, change 1): title, Date, Time, Repeat only. No icon
  (a reminder shows its list's icon), no list field (added from inside a list), no own alerts,
  no several-times-a-day. Tests for the removed behaviour go.
- Custom repeat (founder, 2026-10-12, change 2): Repeat gains "Every 2 hours", "Every 3 hours",
  "Every 4 hours" only, around the clock from the reminder's Time. Built as one daily-repeat
  `reminder:` record per time (12, 8 or 6 notification slots).
- Icon (founder, 2026-10-12): mockup "2 · Size by urgency"
  (`docs/mockups/care-reminders-icon-2026-10-12.html`), drawn by the shell
  (`SidekickArtwork.careUrgencyTiles` in `shell/Shared/SidekickIcon.swift`), since a manifest holds
  only an SF Symbol and a colour. Needs a TestFlight build; until then phones show the pill on sage.
- Merged since (`05a0f45`). State 2026-10-12: change 2 and the icon are on `agent/care-repeat` (`ad42cbf`, `b99fb59`,
  `ebdd734`, handoff `a9b170b`), full suite passing, not merged. Live version
  `20261013T053859761Z-596a1d4c`. Next: merge, remove the worktree, TestFlight build with
  `CURRENT_PROJECT_VERSION` above 2. `main` not pushed to GitHub; mockups in `docs/mockups/` not
  committed; founder to say.
- Known limits of option A: a later early alert still fires after Done until the page is opened; a
  repeat gets early alerts for its next occurrence only; the over-48 warning counts this Sidekick's
  records only; not yet tried on a real phone. Open concerns:
  `docs/concerns/2026-10-12-care-reminders.md`.
- Open: display name (now "Reminders").

## 7. Success criteria (v1 Re-plan, 2026-09-25)

1. A non-founder installs the app, asks for an app in their own words and uses it on three
   separate days. Needs the generator, so testable only once it lands (2026-10-04).
2. At least five apps the founder did not hand-write. Needs the generator (2026-10-04).
3. At least one app edited after first use by the person who asked for it, data intact. App
   editing moved out of build 1 on 2026-10-04; when this becomes testable is not restated.
4. One link forked by someone who then asked for a change to their copy. Build 2; first to drop.
5. The pooler live with three members, and `store.claim` prevented a duplicate order. Build 2;
   second to drop.
6. Cost extrapolated from the Oct 21 to 27 probe, reported Oct 28. Ceilings: $0.15 per
   generation and $0.35 per app per 30 days (Apple membership excluded). Exceeding either
   re-opens metering before any further scope.

Founder plan, design history, essays and market intel live in the private repo BHUVAN-RJ/midas-intel.
