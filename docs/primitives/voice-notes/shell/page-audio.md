# Shell brief: audio in a Sidekick page (needed by both shapes)

Brief only, not built. From midas-intel `docs/research/voice-notes/recording-in-webview.md` §1, §5.
2026-11-28.

1. **CSP `media-src blob:`.** `SidekickContentSecurityPolicy.swift` has no `media-src`, so it falls
   back to `default-src 'none'` and `<audio src=blob:…>` (what `store.fileUrl` returns) is
   blocked. Add `media-src blob:`. Test: the policy string contains it; a blob `<audio>` plays.
   Every Sidekick that plays sound needs this (soundboard, alarm preview too).
2. **Mic grant for the page.** Sidekick web views have no `uiDelegate`. Set one; answer
   `webView(_:requestMediaCapturePermissionFor:initiatedByFrame:type:decisionHandler:)` (iOS 15+)
   with `.grant` for `.microphone` when the origin is the Sidekick's own `sidekick://<id>` and the
   app already has mic permission; `.deny` for camera. Without it WebKit prompts on every page
   load (non-persistent data store). Verify on device that `getUserMedia` resolves on
   `sidekick://<id>` (secure context) on iOS 26/27.
3. **Mic purpose string.** Today "Midas uses the microphone for voice features." WRITING rule 10
   wants the use named: e.g. "Midas records voice notes and hears what you ask jess." (Info.plist
   is a lead-only file.)
4. **20 MB file cap.** ≈ 83 min at 32 kbps. Raise for `audio/*`, or the page rolls into a second note.
5. **File delete.** The SDK has `putFile` but no delete; Recently Deleted after 30 days and joined
   `parts` leave orphan files in R2. Add `store.deleteFile(ref)` or server cleanup of unreferenced files.
6. **Share a file.** Check `navigator.share({ files })` in WKWebView; if missing, a `share.file`
   request kind that opens the iOS share sheet.
7. **Background audio mode** (`audio` in `UIBackgroundModes`; `project.yml`, `Info.plist` are
   lead-only): only if locked recording in the page (shape A) or locked playback is wanted. Reports
   are mixed; verify on device.
