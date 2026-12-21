# media-guests: process notes (staging round, 2026-12-19)

Brief: `docs/briefs/staging-round-2026-12-19.md`, row `media-guests`, section 3 (Shared files,
Guests on the web), section 4 (a), (b), (c). Branch `agent/media-guests`, dev port 8841.

## Built

| Piece | Where | Tests |
|---|---|---|
| Migration `0026_shared_files_guest_passkeys.sql`: `space_files`, `file_uploads`, `file_upload_parts`, `space_guest_passkeys` | `backend/migrations/` | every suite runs on it |
| (a) Shared file read: a `file:<id>` anywhere in a shared record's value is noted as the writer's file in that space; `GET /files/:id` and the guest's `GET /_midas/files/:id` serve the caller's own file, else one shared with them through a space they are in. Only the writer's own R2 prefix is looked up, so a reference can never expose another person's file. One file may be referenced from many spaces (Photo Reel: one space per friendship) | `backend/src/file-access.ts`, `files.ts`, `spaces.ts` (planSpaceOps) | `shared-files-2026-12-19.test.ts` |
| (b) No size cap: `/files/uploads` (phone) and `/_midas/files/uploads` (guest): start → `PUT parts/<n>` → `complete`; resume by starting the same file id again (answers the open upload and the parts held). One request still carries at most 20 MB; over that `POST /files` answers 413 `{parts: true}` | `file-access.ts` | `file-uploads-in-parts-2026-12-19.test.ts` (R2 stand-in enforces R2's multipart rules) |
| (b) Shell: `RemoteFileTransfer.upload` sends a file over 20 MB in 8 MB parts, only the parts the server lacks | `shell/Midas/FileStore.swift` | `FileUploadPartsTests.swift` |
| (b) Web guests: the script added to the guest page wraps `store.putFile`; over 20 MB goes in parts | `backend/src/guest-web-pages.ts` | `guest-web-put-file-in-parts-2026-12-19.test.ts` |
| (c) Guest passkey: the guest page gets a manifest link, Apple web-app tags and a "Stay Signed In / Save Passkey / Not Now" sheet; `/g` with no session is a Sign In page; `/g/passkey/*` register (needs the guest cookie) and sign in (new guest session); `/g/manifest.webmanifest` | `backend/src/guest-web.ts`, `guest-web-pages.ts`, `spaces.ts` | `guest-passkeys-2026-12-19.test.ts` |
| Photo Reel server rule (lead's requests): `post:`/`story:` written, changed, deleted only by their `by`; `comment:` by its own `by`, deletable by the post's author; a mirrored comment (`copyOf: {space, key}`) may carry the friend's `by` when the writer is the post's author in that space | `spaces.ts` (SIDEKICK_RULES, FOREIGN_BY_RULES) | `shared-files-2026-12-19.test.ts`, `photo-reel-mirrored-comments-2026-12-19.test.ts` |

## Defaults picked (brief says pick and note)

1. **Guest files live under `spaces/<spaceId>/<personId>/<fileId>`** in the FILES bucket (a person,
   not a cookie, so a new session after a passkey sign-in keeps its files).
2. **Part size**: phone and web ask for 8 MiB; the server takes 5 to 50 MiB parts (R2 minimum, and
   well under the Worker's 100 MB body limit), max 10,000 parts.
3. **Abandoned uploads are left alone** (no-data-loss rule: no delete in the Worker); R2 drops
   unfinished multipart uploads by its own lifecycle. The D1 rows stay.
4. **The comment's post**: the comment's `post` field (`"<postId>"` or `"post:<postId>"`), else the
   key shape `comment:<postId>:<commentId>`. Sent to the lead for photo-reel.
5. **Guest passkey name** shown by iOS: `<person name> (<space name>)`; at most 10 passkeys a
   person.
6. **Sign In page words**: title "Sign In", button "Sign In"; on failure "Can't Sign In", line "Ask
   for a new invite.", button "Try Again" (WRITING.md).
7. **Passkey sheet "Not Now"** is remembered in the browser (localStorage) and not asked again there.
8. **Manifest** has no icons yet (iOS uses a page screenshot); name is the space's name.
9. **The SDK (`shell/sdk/midas-store.js`) is unchanged**: every bundle test pins it byte for byte.
   Large guest uploads come from the server-added script wrapping `store.putFile` on the web.
10. **Removed or left person**: their passkey no longer signs in; members who left stop reading
    shared files.

## Left / needs others

- **Page-side cap in the shell is still 20 MB** (`FileStore.maxFileBytes`, enforced in
  `SidekickStoreChannel.swift`, platform-shell's file, pinned by `SidekickFilesChannelTests`).
  Server and `RemoteFileTransfer` take any size now, but a page's `putFile` over 20 MB is refused by
  the channel until platform-shell raises it. The page's bytes arrive in memory through the
  WKWebView body, so a real "no cap" for video needs a streamed path (file on disk) rather than a
  bigger number; told the lead. Lead, 2026-12-19: platform-shell takes it (streamed parts from
  the page to a file on disk, then `RemoteFileTransfer`). Note for them: `RemoteFileTransfer.upload`
  takes `Data`; a file-on-disk path can pass `Data(contentsOf:options: .alwaysMapped)` so parts
  are read from disk, not held in memory.
- Existing test `spaces-sharing.test.ts` asserted the guest page equals the bundle byte for byte;
  the page now carries the web app bits. Change requested through test-guardian.
- Report / block / filter for Photo Reel: not now (founder, "don't worry about all that").
- Universal links: on a phone with Midas, `/i/<token>` still opens the app (AASA unchanged); the
  passkey flow is only for browsers.
- `docs/DEPLOY.md`: migration 0025 goes to staging with the usual `migrate.mjs --env staging`; no
  wrangler change (FILES binding already exists; R2 multipart needs nothing new).
