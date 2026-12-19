# Staging round: Photo Reel, Grounding, Journal, Habits + platform pieces (founder, 2026-12-18/19)

Founder's go, 2026-12-19: "start implementing these apps", "you can also give prototypes for me to
select and choose from", no more questions ("just check"). Every open question below was settled by
the founder or by the lead's stated default, which the founder accepted. Do not ask the founder
product questions this brief answers. A real blocker (something that cannot be built as written)
goes to the lead in one line; everything else: pick a sensible default, write it in your
`docs/process-notes/<task>.md` and keep going.

Research (read your Sidekick's folder first; facts, quotes, checklists):
`~/code/midas-intel/docs/research/photo-feed/`, `grounding/`, `journal/`, `habits/`, and the round
brief with the founder's decisions `~/code/midas-intel/docs/research/staging-round-2026-12-18-BRIEF.md`.

Read first, always: `CLAUDE.md`, `docs/PRODUCT.md` sections 1-5, `docs/WRITING.md`, `docs/DESIGN.md`,
`docs/SHARING.md`, `docs/NOTIFICATIONS.md`, `docs/WIDGETS.md`, `docs/PARALLEL-AGENTS.md`,
`docs/SIDEKICK-REPAIR-READY.md` (Sidekick agents: its done checks are part of done), and a worked
Sidekick + primitive: `sidekicks/todo/`, `docs/primitives/todo/`, `sidekicks/split-bills/` (sharing),
`docs/primitives/split-bills/shell/people-protocol.md`. Never read `docs/legacy/`.

## 1. Agents

All branch from `agent/staging-round`. One worktree, one Herdr workspace each. Dev ports as listed.

| Agent | Port | Owns |
|---|---|---|
| `platform-shell` | 8840 | Shell: offline open for every Sidekick, Face ID lock per Sidekick, haptics request kind. Build bump. |
| `media-guests` | 8841 | Backend (+ shell `FileStore` only): shared files for space members and web guests, uploads with no size cap, guest passkey login on the Midas website (PWA). |
| `reminder-queue` | 8842 | Backend (+ shell notification engine only if needed): server reminder queue (section 4). |
| `photo-reel` | 8843 | `sidekicks/photo-reel/`, its primitive, prototype, repair agent, widget, tests. |
| `grounding` | 8844 | `sidekicks/grounding/`, same set. |
| `journal` | 8845 | `sidekicks/journal/`, same set. |
| `habits` | 8846 | `sidekicks/habits/`, same set. |

Sidekick agents never edit shell or backend code: they code against the contracts in section 3 and
degrade gracefully when an old shell answers "unknown kind". Platform agents never edit
`sidekicks/`. Shared files (`CLAUDE.md`, `docs/PRODUCT.md`, `docs/PARALLEL-AGENTS.md`,
`backend/package*.json`, `backend/wrangler.jsonc`) are the lead's: ask in one line.

## 2. Process for Sidekick agents

1. Read (above) and your research folder.
2. **Prototype for the founder to pick from:** `docs/mockups/<sidekick>-2026-12-19.html`,
   self-contained, no CDN, iPhone 16 Pro size, light and dark, picks as clickable rows (2-4
   variations only where the look is genuinely open: layout, motion, visuals). Open it for the founder
   (`open <file>`) and tell the lead it is ready. **Do not wait**: continue straight to the build with
   the default variation; apply the founder's picks when the lead relays them.
3. Primitive: `docs/primitives/<sidekick>/` (README, blocks/, records.md with unified `$type` records
   only, recipe.md, checklist.md from the research checklist).
4. Build `sidekicks/<sidekick>/`: page, `manifest.json` with full `agent` block, `tools.js`, widget
   (small at least, light + dark, Add Widget in "?" menu), repair agent per current rules on
   `main` (check how `planner`/`progress` do it), tests that can fail for the reason they exist.
5. `scripts/test-all.sh` (or at least `cd backend && npm test` plus your Sidekick's suites) green,
   commit on your branch, report. Never merge, never deploy.
6. Keep `docs/process-notes/<sidekick>.md`.

## 3. Contracts (fixed; platform agents implement, Sidekick agents use)

- **Haptics.** Page writes `request:<id>` `{ kind: "haptics.play", pattern: [{ at: <ms from start>,
  style: "light"|"medium"|"heavy"|"soft"|"rigid", intensity?: 0..1, durationMs?: <continuous> }],
  status: "pending" }`; `{ kind: "haptics.stop" }` cancels. Shell plays it with Core Haptics while the
  page is in front, stops when it leaves, sets `status: "done"|"failed"`. Listed in `supportedKinds`.
- **Offline open.** No page change. The shell keeps the last good bundle of every Sidekick on the
  phone and opens it when the server is unreachable; records already work offline.
- **Face ID lock.** No page change. Per Sidekick toggle in the Sidekick's "?" / settings sheet and in
  shell Settings. A locked Sidekick asks Face ID (passcode fallback) on open and after leaving the
  app; its widget shows a locked face and its notifications hide body text. jess/connector calls
  into a locked Sidekick are refused while locked (CONCERNS §31).
- **Shared files.** No page API change. A file referenced by a record inside a space
  (`~<spaceId>/...` value containing `file:<id>`) is readable by every joined member and by that
  space's web guests: `store.fileUrl` keeps working. Pages put photos/videos with `store.putFile`
  as today. **No size cap** (founder): the shell uploads large files in parts (R2 multipart); video
  allowed. Pages should still shrink photos to 2048 px JPEG and strip metadata (Money's
  `shrinkImage`).
- **Guests on the web.** Invite link opens the Sidekick on the Midas website for people without
  Midas; first visit makes a passkey there so the person stays signed in on later visits (PWA,
  Add to Home Screen). Same page, same `store`, guests can post and comment and upload files.
- **Sharing = mutual.** Use `docs/SHARING.md` spaces. No follow requests.

## 4. Platform tasks

**platform-shell:** offline open (cache last good bundle per Sidekick + version, open it on network
failure, refresh in background), Face ID lock (above), haptics (above). Bump the build, update
`docs/NOTIFICATIONS.md`/`WIDGETS.md` where touched, shell tests. Simulators only through
`scripts/sim.sh`; "Midas Test" scheme only.

**media-guests:** (a) shared file read for space members and guests (`GET /files/:id` and the guest
store path), with tests that a non-member is refused; (b) uploads with no cap: multipart through
the Worker to R2 (Workers refuse bodies over 100 MB), shell `FileStore` uploads in parts and resumes;
(c) guest passkey on the website (`/i/<token>` -> passkey create -> session; later visits sign in
with the passkey; PWA manifest). Migration if needed, numbered after the last on `main`.

**reminder-queue:** founder, 2026-12-19: "there's a reminder queue in the backend of the server that
is implemented, or gets to be implemented. Do that." First find what exists (backend `push.ts`,
`apns.ts`, cron triggers, NOTIFICATIONS.md, CONCERNS, branches). Goal: reminders no longer limited by
iOS's 64 per app (habits alone can need 50 of the 48 bookable slots): the server keeps every
reminder record (they already sync) and sends an APNs alert at due time for any reminder the phone
has not booked locally, with no duplicate when the phone did book it; Done/Snooze still work. Write
the design into `docs/NOTIFICATIONS.md` first (short), then build with tests. Cron/wrangler changes
go to the lead as a one-line request.

## 5. Sidekick decisions

**Photo Reel** (`photo-reel`; on screen "Photo Reel"). An intimate place to share photos and stuff
with friends: no ads, no Reels, no Explore, no suggestions, nothing time-absorbing. Own name, look
and icon; layout copies Instagram for muscle memory (bottom bar, feed, profile grid, story ring
row, post sheet). In: posts (photos and videos, carousel up to 20, caption), Stories (24 h, from
everyone you share with), comments with replies, visible to everyone who can see the post, profile
grid per person, chronological feed. Out: likes (none at all, no counts), DMs, follow requests,
public anything. Who sees whom: like Instagram: each person sees the people they shared with
(sharing = mutual follow); friends of a friend do not see you. Everyone posts. Push on new post /
story / comment on your post through `notify` (cap per SHARING.md). Report/block/filter: not now
(founder: "don't worry about all that"); log in process notes. Video: no cap.

**Grounding** (`grounding`). Great visuals are the point: full-screen, calm, animated breathing
shapes and guided 5-4-3-2-1. One tap starts; no login, paywall or choices in front of it. Exercises:
paced breathing (~6/min), cyclic sigh, box breathing (4-4-4-4) and 4-7-8 (breath holds in; one plain
note that holds can feel tight during panic), 5-4-3-2-1 senses. Haptics on every phase (contract),
works with eyes closed; sound optional. One "it passes" line before the exercise. Optional 0-10
after, nothing forced. No 988 button. No medical claims (wellness words only). Opens straight into the
last exercise from the widget if the shell supports a route; else one tap.

**Journal** (`journal`). Guided questions instead of a blank page, so habits form and he sees what is
worth handling. Default: an evening set (lead drafts in the prototype, founder edits in the app: the
person can add/remove/reorder questions), plus a weekly look-back. No AI anywhere. Calendar, no
streak. Day starts at 4 am (an entry before 4 am belongs to the previous day). On This Day in the
page. Long entries over 64 KB split across records. Face ID lock via the platform. Never lose an
entry: autosave every keystroke pause.

**Habits** (`habits`). A few habits at a time (founder: "few at once work better"). He adds a habit
whenever he wants, typing it himself; no weekly new-habit rule. Schedules: every day, chosen
weekdays, or N times a week. Progress: total days done (never resets) plus a soft streak with 2
skips a week. One daily reminder that stays quiet once all done, plus an "after <cue>" line per
habit. Pause (sick/travel), log yesterday, day starts 4 am. **Shared with friends for
accountability:** a friend can view my habits and check-ins (space, read-only for them on my habits;
they may share theirs back). Personal habits stay personal unless shared.

## 6. Status (lead updates)

| Agent | Status |
|---|---|
