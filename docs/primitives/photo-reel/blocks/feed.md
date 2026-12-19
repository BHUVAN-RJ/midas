# Block: feed, stories, profile, comments

| Option | Core / on request | How |
|---|---|---|
| Feed newest first, mine and friends' | core | `view().posts`, one entry per post id |
| New label | core | friend's post newer than `seen:self.feedAt`; feed marked seen when the page leaves the screen |
| Stories row | core | me first ("Story" + to add, "My Story" to watch), unseen friends next, seen grey |
| Story viewer | core | 5 s per item, tap right / left, ✕; marks seen; goes on to the next person |
| Comments sheet | core | all comments, replies under their thread, Reply, Delete (mine, or any on my post) |
| Comments under a post | core | 2 newest (setting `comments.preview`), "View all N comments" |
| Profile grid | core | 3 across, 3:4; ❐ for carousels, ▶ for video; tap opens the post with comments |
| Friend's profile | core | tap a name; shows their posts in our space |
| Live updates | core (page) | the page reads the store every 4 s while on screen and redraws on change (the shell's space pull brings new ops) |
| Widget | core | small: latest 2 friends' posts (name, caption or "3 photos"), "N new"; medium 3; empty "No New Posts" |
| Likes, counts, saves | out | founder, 2026-12-18 |
| Search, Explore, suggestions | out | founder |
| Mute a friend | on request | a personal `muted:` list read by `view` |
