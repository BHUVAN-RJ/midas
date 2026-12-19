# Block: posting

| Option | Core / on request | How |
|---|---|---|
| Pick 1-20 photos or videos | core | `<input type=file accept="image/*,video/*" multiple>`; no Photos permission prompt (picker only) |
| Shrink photo, drop metadata | core | `OffscreenCanvas` + `createImageBitmap` (keeps orientation), 2048 px JPEG 0.85; a phone without them keeps the original |
| Thumb for grids | core | 480 px JPEG per photo; video still when `createImageBitmap(video)` works |
| Video, no cap | core | `store.putFile(file)` as it is; the shell uploads in parts (media-guests agent) |
| Carousel order kept | core | `media` array order = picked order; remove one with ✕ before Share |
| Caption | core | ≤2200, kept while typing (redraws keep it) |
| Story | core | Post / Story switch on New; one item; 24 h |
| Edit caption | core | post's ⋯ menu → Edit Caption (own posts) |
| Delete post | core | ⋯ → Delete Post → `hidden:post-<id>` then delete in every space; Undo restores |
| Recently Deleted list | on request | `hidden:` records already keep them |
| Take a photo in the app | on request | `capture` attribute; shell camera text names jess only (lead-only Info.plist) |
| Post by voice | partial | the tool needs saved files; by voice without photos it answers Pick Photos First |
| Filters, edits, music, tags, location | out | not asked |
