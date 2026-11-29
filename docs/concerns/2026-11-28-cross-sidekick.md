# Cross-Sidekick read and write on tap: open items (2026-11-28)

Out of the brief or found while building `agent/cross-sidekick`. Contract: `docs/CROSS-SIDEKICK.md`.

1. **VoiceOver and Full Keyboard Access.** The human-input check is a native touch on the page. A
   VoiceOver double tap or a keyboard activation may not reach the recognizer, so Timer's Done
   would not tick To-Do for those users. Fix idea: also count an accessibility activation; needs
   testing on a phone with VoiceOver.
2. **A page could spend a tap.** Any tap on the page (not only on "Done") allows one change within
   1.5 s. A page's code decides which button makes the change. Accepted by the lead's plan
   (2026-11-28); tighter would need the shell to know which element was tapped.
3. **No SDK wrapper.** `store.read` / `store.updateShared` are not in `shell/sdk/midas-store.js`;
   adding them means re-pasting the helper into every Sidekick page and redeploying all. Pages use
   the raw op. Add when the helper next changes for another reason.
4. **Grants are per phone.** A reinstall or a second phone asks "Connect" once again (lead, 2026-11-28:
   local only).
5. **Widgets** cannot show another Sidekick's records (brief proposal 8): not built.
6. **Two copies of a source** (e.g. two To-Do copies): `read` returns both, each with its
   `sidekick`; one sheet per source.
7. **Timer tile colour** `#E8590C` is not one of the eight tile colours (DESIGN.md 2.3).
8. **Visual check on a phone** of the sheet and the Settings rows (light, dark, long names) is
   still to do; the mockup was checked with a WKWebView snapshot only.
