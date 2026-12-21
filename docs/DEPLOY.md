# Deploying Midas

For the founder and for any agent asked to deploy (founder, 2026-10-23). Written so each step can
later become a CI/CD job. Every command starts with `cd` into its folder: copy the whole line.

Who runs what: **staging** may be deployed by an agent when the founder asks for it. **Live** is
run by the founder only (deploys, migrations, secrets, user data on live). An agent working on live
writes out the commands for the founder; it does not run them.

## 0. The parts and where they go

| Part | Source | Goes to | Tool |
|---|---|---|---|
| Database changes | `backend/migrations/NNNN_*.sql` | D1 `midas-staging` / `midas` | `scripts/migrate.mjs` |
| Server (incl. the jess Sidekick) | `backend/src/` | Worker `midas-api-staging` / `midas-api` | `npx wrangler deploy` |
| Sidekick pages | `sidekicks/<id>/` (`index.html`, `manifest.json`, `tools.js`) | R2 bundles bucket | `scripts/deploy-sidekick.mjs` |
| Repair runner | `runner/` | the Mac mini clone `~/Library/Application Support/midas-runner/midas` | `git pull` + launchd restart |
| iPhone app | `shell/` | TestFlight ("Midas Test" = staging, "Midas" = live) | Xcode archive |

Environment names, and the one trap:

| | Staging | Live |
|---|---|---|
| Repo scripts (`node scripts/...`) | `--env staging` | `--env live` |
| Plain `npx wrangler ...` | `--env staging` | **no `--env` at all** (live is the top-level config; `--env live` fails) |
| Worker URL | `midas-api-staging.midas-backend.workers.dev` | `midas-api.midas-backend.workers.dev` |

## 1. Before any deploy

```
cd ~/Desktop/Midas/midas && git checkout main && git pull && git status --short
cd ~/Desktop/Midas/midas && scripts/test-all.sh
cd ~/Desktop/Midas/midas/backend && npx wrangler whoami
```

- `git status` must show nothing you did not mean to ship. Deploy from `main` only.
- All suites must pass. Do not deploy on a red suite.
- `whoami` must show the founder's account. If a later step says `Authentication error [code: 10000]`
  or `code: 7403`: `cd ~/Desktop/Midas/midas/backend && npx wrangler logout && npx wrangler login`.

## 2. Order (always this order)

1. **Migrations** (database first: a new server writes columns that must already exist).
2. **Server.**
3. **Sidekick pages** (only the ones that changed).
4. **Runner** (after the server: a new runner posts statuses only the new server accepts).
   Always when step 3 brings a new Sidekick (next section).
5. **App build** (only when `shell/` changed).

Staging first, try it, then live in the same order. Sidekick pages refuse to go live unless
staging already runs exactly the same page.

### No Sidekick ships without its repair agent (founder, 2026-11-02)

Every personal Sidekick can be repaired from its first deploy, on staging as well as live. Only
jess and Make have no repair agent.

- Before a Sidekick's first deploy, `main` has its repair agent: `runner/agents/<id>.md` and its
  entry in `TEMPLATE_BY_SIDEKICK` (`runner/lib/prompt.mjs`). No agent, no deploy.
- A deploy that brings a new Sidekick, or changes `runner/agents/<id>.md` or `runner/lib/prompt.mjs`,
  always includes step 4 (Runner, 3.4) in the same deploy. A page in R2 without the runner update
  is not a finished deploy.
- Before saying the deploy is done, check that the runner clone has the agent (3.4, last command).

Why: 2026-11-01/02, To-Do went to staging and the runner clone was not pulled. Six repair
requests from the founder failed with `runner error: no repair agent for Sidekick "todo"`.

## 3. Staging

### 3.1 Migrations

```
cd ~/Desktop/Midas/midas/backend && npx wrangler d1 migrations list midas-staging --remote --env staging
cd ~/Desktop/Midas/midas/backend && node scripts/migrate.mjs --env staging
cd ~/Desktop/Midas/midas/backend && npx wrangler d1 migrations list midas-staging --remote --env staging
```

- The first line shows what is waiting. "No migrations to apply" means skip to 3.2.
- `migrate.mjs` backs up the database to `~/midas-backups/` (and R2) first, then applies; if the
  backup fails nothing is applied. Wrangler asks before applying: answer yes.
- The last line must say no migrations are waiting. If one is still listed, it did not apply:
  stop and do not deploy the server (2026-10-23: the server went out without `0010` and staging
  repairs returned 500 until it was applied).

**One-off, staging only, before the first `migrate.mjs` after the sharing migration rename
(founder, 2026-11-30).** The sharing migration was `0017_spaces.sql`; it is now `0021_spaces.sql`
(two migrations had number 0017). Wrangler remembers applied migrations by file name, in the
`d1_migrations` table, and staging already applied it as `0017_spaces.sql`. Without this step,
wrangler would run it again as `0021_spaces.sql` and stop at `table spaces already exists`.

```
cd ~/Desktop/Midas/midas/backend && npx wrangler d1 execute midas-staging --remote --env staging --command "SELECT name FROM d1_migrations WHERE name IN ('0017_spaces.sql', '0021_spaces.sql')"
cd ~/Desktop/Midas/midas/backend && npx wrangler d1 execute midas-staging --remote --env staging --command "INSERT INTO d1_migrations (name) VALUES ('0021_spaces.sql')"
```

- Run the second line only if the first shows `0017_spaces.sql` and not `0021_spaces.sql`.
- Then the 3.1 commands as usual; `0021_spaces.sql` is no longer listed as waiting.
- Live needs nothing: it never applied `0017_spaces.sql`, so it applies `0017_repair_cancel.sql`
  to `0021_spaces.sql` in number order.

### 3.2 Server

```
cd ~/Desktop/Midas/midas/backend && npx wrangler deploy --env staging
```

Ends with the URL `midas-api-staging...` and a version id. Note the version id (for rollback).

### 3.3 Sidekick pages (only if `sidekicks/<id>/` changed)

```
cd ~/Desktop/Midas/midas && git diff --stat <last-deployed-commit> HEAD -- sidekicks/
cd ~/Desktop/Midas/midas/backend && node scripts/deploy-sidekick.mjs reminders --env staging
cd ~/Desktop/Midas/midas/backend && node scripts/deploy-sidekick.mjs care-reminders --env staging
cd ~/Desktop/Midas/midas/backend && node scripts/deploy-sidekick.mjs money --env staging
```

Money (2026-11-08) also needs the server from 3.2 deployed first: its receipt photos from jess
are stored by the server (`_meta["midas/photo"]`, `backend/src/jess-route.ts`). Without that
server the expense is still added, without its receipt.

Each prints the new version and which user copies moved with it. Repaired user copies are left
alone and listed by name. A closing `✘ The specified key does not exist.` for a user with no
copy is harmless.

A Sidekick deployed here for the first time: 3.4 is not optional. Do it now, in this deploy.

### 3.4 Runner (if `runner/` changed, a Sidekick is new, or after a server change it depends on)

```
cd ~/Library/Application\ Support/midas-runner/midas && git status --short && git pull --ff-only origin main && git log --oneline -1
# While the build line is not on main yet (2026-11-30: agent/rollout-all), follow that branch instead:
# cd ~/Library/Application\ Support/midas-runner/midas && git fetch ~/Desktop/Midas/midas-worktrees/<worktree> <branch> && git merge --ff-only FETCH_HEAD && git log --oneline -1
launchctl kickstart -k gui/$(id -u)/com.midas.repair-runner
tail -20 ~/Library/Logs/midas-runner/runner.log
cd ~/Library/Application\ Support/midas-runner/midas && ls runner/agents/ && grep -n '<id>' runner/lib/prompt.mjs
```

- The last line must list `<id>.md` and show the `<id>` entry in `TEMPLATE_BY_SIDEKICK`
  for every Sidekick deployed in 3.3. A Sidekick with no file of its own is repaired by the one
  shared agent (`runner/agents/repair.md`, 2026-11-13 D5), so check that is what was meant.

- The clone must have no local changes (`git status` empty), or the pull stops.
- One runner serves live and staging. After the restart the log shows
  `serving live ... (publish: wrangler)` and `serving staging ... (publish: first)` and, a minute
  later, no `claim failed: 500`.
- If live still runs an older server than the runner expects, a live job can get stuck. Update
  live soon after, or hold the runner restart until live is deployed too.
- Repair-lanes switches, one per environment in `~/.midas-runner/env` (founder, 2026-11-22). Live
  defaults keep the 1a55606 behaviour; staging gets repair lanes. Only the founder's go for live
  changes a live value.
  - `MIDAS_<ENV>_RUNNER_PUBLISH`: `first` or `wrangler` (live `wrangler`, staging `first`).
  - `MIDAS_<ENV>_REPAIR_AGENT`: `per-sidekick` or `shared` (both `per-sidekick`).
  - `MIDAS_<ENV>_RUNNER_SHIELD`: `on` or `off`, the core checks (live `off`, staging `on`).
  - `MIDAS_<ENV>_RUNNER_NOTES`: `on` or `off`, this person's notes line (live `off`, staging `on`).
  - `MIDAS_<ENV>_RUNNER_SORT_ANSWER`: `on` or `off`, the ask-back answer in the agent's transcript
    (live `off`, staging `on`).
  - `MIDAS_<ENV>_RUNNER_SELF_HEAL`: `on` or `off`, a job that broke on our side is posted as
    our_fault and re-queued when the runner starts or its code changes (live `off`, staging `on`;
    3.8). After the restart the log shows `runner: re-runs of our-fault failures on staging`.
  - After the restart the log shows one `runner: <env> shield on|off, notes on|off, sort answer
    on|off` line per environment.

### 3.5 App (only if `shell/` changed)

```
cd ~/Desktop/Midas/midas/shell && xcodegen generate
```

- The Xcode project is generated from `project.yml` and not kept in git: run `xcodegen generate`
  after every pull, or new files are missing from the build (2026-10-23: 43 tests never ran).
- In Xcode: scheme **Midas Test** (staging server). Run on the phone to try, or Product → Archive →
  Distribute → TestFlight.
- Every TestFlight upload needs a higher build number: `CURRENT_PROJECT_VERSION` in
  `shell/project.yml`, then `xcodegen generate` again. Both apps share it.

### 3.6 Check staging

- Open Midas Test, open a Sidekick, try what changed.
- Repair: three-finger swipe, send, and watch the runner log for
  `job <id> on staging` then `deployed_live` or `no_change`. For a new Sidekick, send one repair
  from it; `failed: runner error` means the runner step (3.4) was skipped.

### 3.7 Make builds the Sidekick itself (staging only, founder 2026-11-30)

Make asks 2-3 question cards, then the runner builds the Sidekick with the create-sidekick skill,
deploys it to that person only and the thread shows Built (`backend/src/make-build.ts`,
`runner/lib/make-build.mjs`). Staging only: live keeps the founder-by-hand flow. No app change.

Needs, in this order:

1. The create-sidekick skill and `backend/scripts/check-sidekick.mjs` on `main` (the other build
   agent's work) before the runner clone is pulled: a build job without them fails with
   "agent could not build it" or "check failed".
2. Migration `0022_make_builds.sql` (3.1 applies it):

   ```
   cd ~/Desktop/Midas/midas/backend && node scripts/migrate.mjs --env staging
   cd ~/Desktop/Midas/midas/backend && npx wrangler d1 migrations list midas-staging --remote --env staging
   ```

3. The Worker switch: `"MAKE_AUTO_BUILD": "on"` in the **staging** `vars` of
   `backend/wrangler.jsonc` (the lead adds it on merge; never in the top-level, live `vars`). Check,
   then deploy the server (3.2):

   ```
   cd ~/Desktop/Midas/midas/backend && grep -n MAKE_AUTO_BUILD wrangler.jsonc
   cd ~/Desktop/Midas/midas/backend && npx wrangler secret list --env staging
   cd ~/Desktop/Midas/midas/backend && npx wrangler deploy --env staging
   ```

   - The grep must show it once, on the `staging` vars line.
   - The secret list must show `OPENROUTER_API_KEY` (the question cards' model; repair's sort
     already uses it). Without it Make skips the cards and builds from the person's words alone.
4. The runner (3.4): pull the clone and restart. Nothing to add to `~/.midas-runner/env`:
   `MIDAS_STAGING_RUNNER_MAKE` defaults to `on`, `MIDAS_LIVE_RUNNER_MAKE` to `off`. Leave
   `MIDAS_LIVE_RUNNER_MAKE` unset until the founder says live.

   ```
   cd ~/Library/Application\ Support/midas-runner/midas && git status --short && git pull --ff-only origin main && git log --oneline -1
   cd ~/Library/Application\ Support/midas-runner/midas && ls .claude/skills/create-sidekick/SKILL.md backend/scripts/new-sidekick.mjs backend/scripts/check-sidekick.mjs
   launchctl kickstart -k gui/$(id -u)/com.midas.repair-runner
   tail -30 ~/Library/Logs/midas-runner/runner.log
   ```

   - The `ls` line must list all three files.
   - The log must show `runner: staging Make builds on` and `runner: live Make builds off`.
5. Try it in Midas Test: Make, New Request, say a problem. Within seconds a question card; answer
   each; the request turns Building, then Built with the new tile. The runner log shows
   `build <id> on staging` and `build <id> built` (or `failed: <reason>`).
6. Where the time went: the runner's table, and the server's stored timings (`questionsMs`,
   `queueWaitMs`, `setupMs`, `agentMs`, `checkMs`, `deployMs`, `runnerTotalMs`, `reportMs`):

   ```
   cd ~/Library/Application\ Support/midas-runner && cat log/build-<id>/timings.md
   cd ~/Desktop/Midas/midas/backend && npx wrangler d1 execute midas-staging --remote --env staging --command "SELECT name, status, fail_reason, timings, created_at FROM make_builds ORDER BY created_at DESC LIMIT 5"
   ```

A failed build: the person reads "Couldn't build this yet. Check back in some time." in the
thread, the request goes back to Looking, and the founder gets an Inbox push
(`<name>: <Sidekick> build failed: <reason>`); the runner's `log/build-<id>/failure.json` has the
detail. The founder takes it from there by hand, as before.

Turning it off on staging: remove `MAKE_AUTO_BUILD` from the staging vars and deploy the server
(3.2), or set `MIDAS_STAGING_RUNNER_MAKE=off` in `~/.midas-runner/env` and restart the runner (jobs
then wait, queued). Live: migration 0022 is applied there by 4's `migrate.mjs` like any other
(the table stays empty); nothing else changes until the founder says live.

#### 3.7.1 The fill-in after the build (staging only, founder 2026-12-01)

Once a build is Built, the runner fills the same copy in, in the background: a few web searches on
what people ask of this kind of app, the copy's primitives (`tests/PRIMITIVES.md`), every part's
settings, 1-3 behaviour settings, its repair agent sent to the primitives, tests, the check, then a
new version of the copy (`backend/src/make-fill.ts`, `runner/lib/make-fill.mjs`,
`.claude/skills/create-sidekick/FILL-IN.md`). The person is not told. It publishes only on top of
the version it started from: a repair that lands meanwhile makes it start again once on the new
copy, a second one stops it (logged). Builds and repairs never wait for it: it runs beside the
runner's job loop, one at a time. The check now also fails a made Sidekick whose parts have no
settings or which has no behaviour setting (`backend/scripts/sidekick-settings-check.mjs`).

Needs, in this order:

1. Migration `0023_make_fill_in.sql` (adds the fill-in columns to `make_builds`; 3.1 applies it).
   Before it, Built still works and no fill-in is queued:

   ```
   cd ~/Desktop/Midas/midas/backend && node scripts/migrate.mjs --env staging
   cd ~/Desktop/Midas/midas/backend && npx wrangler d1 migrations list midas-staging --remote --env staging
   ```

2. Deploy the server (3.2): the new `/make/fills/*` routes.

   ```
   cd ~/Desktop/Midas/midas/backend && npx wrangler deploy --env staging
   ```

3. The runner (3.4): pull and restart. Nothing to add to `~/.midas-runner/env`:
   `MIDAS_STAGING_RUNNER_MAKE_FILL` defaults to `on`, `MIDAS_LIVE_RUNNER_MAKE_FILL` to `off` (and a
   fill-in runs only where Make builds are on too). Optional: `MIDAS_RUNNER_FILL_TIMEOUT_MS`
   (default 25 minutes).

   ```
   cd ~/Library/Application\ Support/midas-runner/midas && git pull --ff-only origin main && ls .claude/skills/create-sidekick/FILL-IN.md backend/scripts/sidekick-settings-check.mjs
   launchctl kickstart -k gui/$(id -u)/com.midas.repair-runner
   tail -30 ~/Library/Logs/midas-runner/runner.log
   ```

   - The `ls` line must list both files.
   - The log must show `runner: staging Make fill-ins on` and `runner: live Make fill-ins off`.
4. Try it: a Make request in Midas Test as in 3.7. After `build <id> built` the log shows
   `fill-in <id> on staging`, then `fill-in <id> published` (or `stopped` / `failed: <reason>`)
   several minutes later. What it did and where the time went:

   ```
   cd ~/Library/Application\ Support/midas-runner && cat log/fill-<id>/result.json log/fill-<id>/timings.md
   cd ~/Desktop/Midas/midas/backend && npx wrangler d1 execute midas-staging --remote --env staging --command "SELECT name, fill_status, fill_from_version, fill_version, fill_detail, fill_timings FROM make_builds ORDER BY created_at DESC LIMIT 5"
   ```

Turning only the fill-in off on staging: `MIDAS_STAGING_RUNNER_MAKE_FILL=off` in
`~/.midas-runner/env`, then restart the runner; builds go on as before and report Built without
queueing a fill-in. Live: migration 0023 goes on with 4's `migrate.mjs` (the columns stay empty).

### 3.8 A failed edit never sits on "Taking a Deeper Look" (staging only, founder 2026-12-19)

Every failed edit is one of three kinds (`backend/src/repairs.ts` FAIL_KINDS): our_fault (runner
error, agent blocked or crashed, timed out, no outcome.json) keeps the person on "Editing", pushes
the founder ("Edit Stuck") and re-runs by itself; unsupported shows the person "<Sidekick> can't do
that yet. Sent to Midas." once and the tag closes; couldnt_fix is unchanged. A re-run of a report
whose `jobs/<id>` or `log/<id>` exists moves the old ones to `<id>.attempt-<n>`.

1. Migration `0025_repair_fail_kind.sql` (3.1) before the server: the server writes `fail_kind`, so
   without it every failed status post returns 500.
2. The server (3.2): the new `POST /repairs/jobs/rerun`.
3. The runner (3.4). On start it asks staging to re-queue its our_fault reports. To see them:

   ```
   cd ~/Desktop/Midas/midas/backend && npx wrangler d1 execute midas-staging --remote --env staging --command "SELECT id, sidekick_id, status, fail_kind, fail_reason, reruns FROM repair_reports WHERE fail_kind IS NOT NULL ORDER BY updated_at DESC LIMIT 10"
   ```

Live: the migration goes on with 4's `migrate.mjs`. A live server deploy also turns live's
unsupported answers into the one line (the server tells them by their reason); live our_fault and
re-runs stay off until `MIDAS_LIVE_RUNNER_SELF_HEAL=on`.

## 4. Live (founder)

Same order, after staging is tried.

```
cd ~/Desktop/Midas/midas/backend && npx wrangler d1 migrations list midas --remote
cd ~/Desktop/Midas/midas/backend && node scripts/migrate.mjs --env live
cd ~/Desktop/Midas/midas/backend && npx wrangler d1 migrations list midas --remote
cd ~/Desktop/Midas/midas/backend && npx wrangler deploy
cd ~/Desktop/Midas/midas/backend && node scripts/deploy-sidekick.mjs reminders --env live
cd ~/Desktop/Midas/midas/backend && node scripts/deploy-sidekick.mjs care-reminders --env live
cd ~/Desktop/Midas/midas/backend && node scripts/deploy-sidekick.mjs money --env live
cd ~/Desktop/Midas/midas/backend && node scripts/assign-sidekick.mjs "<user name>" money --env live
```

Money on live (founder only): the server (`npx wrangler deploy`) before the Sidekick, as on
staging; then assign it to each person who gets it. No app build is needed (build 23 has the
camera).

- No `--env` on plain wrangler commands for live (table in section 0).
- Runner: already updated in 3.4 (one runner for both). Check its log shows no live errors.
- App: scheme **Midas**, archive, upload to TestFlight. Internal testing first.

One-off steps that come with some releases (check the release's brief):

```
cd ~/Desktop/Midas/midas/backend && node scripts/assign-jess-to-everyone.mjs --env live
cd ~/Desktop/Midas/midas/backend && node scripts/assign-starter-sidekicks-to-everyone.mjs --env live
cd ~/Desktop/Midas/midas/backend && node scripts/assign-sidekick.mjs "<user name>" <sidekick-id> --env live
cd ~/Desktop/Midas/midas/backend && npx wrangler secret put JESS_GROW
```

Secrets: `wrangler secret put <NAME>` (add `--env staging` for staging) asks for the value.
Never put a secret in a file, a command line, a commit or a chat.

## 5. If something goes wrong

| Problem | Do |
|---|---|
| Server deploy broke something | `cd ~/Desktop/Midas/midas/backend && npx wrangler rollback --env staging` (live: no `--env`) goes back to the previous version |
| A migration was applied by mistake | Do not try to undo it with SQL. Stop and tell the founder; the backup from `migrate.mjs` is in `~/midas-backups/`. Restoring a database is the founder's call |
| A Sidekick page is broken | Old versions stay in R2. Check out the last good commit's `sidekicks/<id>/` and deploy it again with `deploy-sidekick.mjs`. One user's repaired copy back to the base: `deploy-sidekick.mjs <id> --env <env> --user <user-id> --from-base` |
| `Cannot find module '.../shell/scripts/...'` | You are in the wrong folder. Use the full line with `cd ~/Desktop/Midas/midas/backend &&` |
| `Authentication error [code: 10000]` / `7403` | `npx wrangler logout && npx wrangler login` (in `backend/`) |
| Runner `claim failed: 500` | The server it talks to is failing: check that environment's migrations (3.1) and deploy |
| New app files not in the build | `cd ~/Desktop/Midas/midas/shell && xcodegen generate` |

## 6. Toward CI/CD

Each numbered step above is one job. What a pipeline needs:

- **Test job:** `scripts/test-all.sh` on a macOS runner (the shell suite needs Xcode and a
  simulator).
- **Cloudflare token** with D1, Workers and R2 write as a CI secret (replaces `wrangler login`).
- **Migrations job:** `migrate.mjs` asks before applying; CI needs a non-interactive form, and the
  backup's `~/midas-backups/` copy must go somewhere CI can keep.
- **Gate:** staging jobs run on push to `main`; live jobs run only on the founder's manual approval.
- **Runner:** stays a manual step, or a scheduled `git pull` + restart on the Mac mini.
- **App:** `xcodebuild archive` + upload needs the signing certificate and an App Store Connect API
  key in CI.
