# Primitive: Photo Reel (private photo feed with friends)

Founder, 2026-12-18 and 2026-12-19 (midas-intel `docs/research/staging-round-2026-12-18-BRIEF.md`,
"Founder decisions after research"; midas `docs/briefs/staging-round-2026-12-19.md` section 5).
Built: `sidekicks/photo-reel/` (2026-12-19). Research: midas-intel `docs/research/photo-feed/APPS.md`
(the apps) and `ANALYSIS.md` (completeness, what Midas has).

## The founder's decisions

| Decision | What it means here |
|---|---|
| "An intimate place to share photos and stuff with friends", nothing time-absorbing | No ads, Reels, Explore, suggestions, algorithm. Feed is newest first. |
| Layout copies Instagram for muscle memory; own name and look | Bottom bar (Home, New, Profile), stories row on top, post = name row, photo, Comment, caption, comments; profile grid 3 across. Name "Photo Reel", tomato on paper, icon `photo.stack`. |
| Posts and Stories | Posts: 1-20 photos or videos, caption. Stories: one photo or video, 24 h. |
| No likes at all, no counts; no DMs | Not built, not a setting. A repair that asks for them is `unsupported` until the founder decides. |
| Comments kept and visible to everyone who sees the post | Comments with replies; my page copies comments on my posts into my other friend spaces. |
| Sharing = mutual follow, no requests; friends of a friend do not see you | One space of two people per friendship (`blocks/people.md`). |
| Friends join by a unique link; the website keeps them signed in with a passkey | `space.invite` through Messages; guests use the same page on the web (media-guests agent). |
| Video, no size cap | Videos are put as they are; the shell uploads large files in parts (media-guests agent). |
| Report, block, filter: not now ("don't worry about all that") | Not built; logged in `docs/process-notes/photo-reel.md`. |
| Light and dark built in, follow the system, plus a switch (2026-12-19) | `page.theme` auto / light / dark, in the ? menu. |
| Face ID lock per Sidekick (2026-12-18) | ? menu "Lock With Face ID" through the shell's `sidekick.lock`; no tool unlocks. |

## Blocks

| Block | File | Core |
|---|---|---|
| Posting (pick, shrink, carousel, caption, story, edit, delete) | `blocks/post.md` | core |
| Feed, stories, profile, comments, new markers, widget | `blocks/feed.md` | core |
| People (pair spaces, invites, guests, remove, notify) | `blocks/people.md` | core |

Records: `records.md`. Build order and look: `recipe.md`. Checklist: `checklist.md`.
Prototype: `docs/mockups/photo-reel-2026-12-19.html` (built with its first row of each pick: Paper,
edge to edge, round faces, bold title; the founder's later changes come through repair).
