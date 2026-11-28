# Process notes: split-bills (classic Sidekicks round, 2026-11-28)

What worked, what did not, what took long, what to change. Feeds the `create-sidekick` skill.

## Step 1: read first

- Worked: brief lists every doc by absolute path. PRODUCT.md is 109 KB; reading headings first,
  then only sections 1-5, the To-Do and widget additions, was enough.
- Found by grep, not in the brief: prior split research already exists
  (midas-intel `docs/research/split-user-research-2026-10-25.md`, 556 lines, 2,637 reviews;
  `money-manager-user-research-2026-10-25.md`). The skill should say: grep midas-intel
  `docs/research/` for the category name before starting research, and brief the researchers to
  extend it, not repeat it.
- Found: sharing between people is NOT built (backend has per-user ops, no groups/members table;
  APNs push exists). The old plan (fork mode, shared mode, `share.members`, report/block for
  4.7.1) is in PRODUCT.md section 2 "Build 2" and section 5. Any Sidekick that involves other
  people needs this checked first.

## Step 2: research

- Two Opus researchers in parallel: (a) apps, love/hate, settle-up links; (b) how apps add
  people + iOS mechanisms (universal links, App Clips, iMessage apps, CKShare).
