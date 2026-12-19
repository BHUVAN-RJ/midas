// What a web guest sees around the Sidekick page (staging round, founder 2026-12-19;
// docs/briefs/staging-round-2026-12-19.md, media-guests (c)). No imports: plain text only.
//
// 1. The Sidekick page gets the web app bits in its head (a manifest and the Apple tags, so Add to
//    Home Screen opens it full screen) and one small script: the first time, a sheet offers to save
//    a passkey so the person stays signed in ("Stay Signed In" / "Save Passkey" / "Not Now").
// 2. /g with no session in this browser (a later visit, or the Home Screen web app, which keeps its
//    own cookies) shows the sign-in page: one "Sign In" button that uses the saved passkey.
// Words follow docs/WRITING.md: say the action, stop.

export const GUEST_WEB_CSP = "default-src 'self' 'unsafe-inline' blob: data:; connect-src 'self'";

export const GUEST_MANIFEST_PATH = "/g/manifest.webmanifest";
export const LATER_STORAGE_KEY = "midas-passkey-later";
// One request's limit (backend/src/files.ts MAX_FILE_BYTES) and the part size a browser sends.
const SINGLE_REQUEST_BYTES = 20 * 1024 * 1024;
const WEB_PART_BYTES = 8 * 1024 * 1024;

// base64url <-> bytes, and the WebAuthn JSON both pages send. Older Safari has no
// PublicKeyCredential.parseCreationOptionsFromJSON, so this is done by hand.
const WEBAUTHN_HELPERS = `
function midasFromB64(text) {
  var base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) { base64 += '='; }
  var binary = atob(base64);
  var bytes = new Uint8Array(binary.length);
  for (var index = 0; index < binary.length; index += 1) { bytes[index] = binary.charCodeAt(index); }
  return bytes.buffer;
}
function midasToB64(buffer) {
  var bytes = new Uint8Array(buffer);
  var binary = '';
  for (var index = 0; index < bytes.length; index += 1) { binary += String.fromCharCode(bytes[index]); }
  return btoa(binary).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
}
async function midasPost(path, body) {
  var response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  var reply = await response.json();
  if (!response.ok) { throw new Error(reply.error || 'failed'); }
  return reply;
}
`;

const SHEET_SCRIPT = `
(function midasGuestPasskeySheet() {
${WEBAUTHN_HELPERS}
  function laterChosen() {
    try { return window.localStorage.getItem('${LATER_STORAGE_KEY}') === '1'; } catch (error) { return false; }
  }
  function chooseLater() {
    try { window.localStorage.setItem('${LATER_STORAGE_KEY}', '1'); } catch (error) { }
  }
  async function savePasskey(button, sheet) {
    button.disabled = true;
    button.textContent = 'Saving\\u2026';
    try {
      var start = await midasPost('/g/passkey/register/options');
      var options = start.options;
      var publicKey = {
        rp: options.rp,
        user: { id: midasFromB64(options.user.id), name: options.user.name, displayName: options.user.displayName },
        challenge: midasFromB64(options.challenge),
        pubKeyCredParams: options.pubKeyCredParams,
        timeout: options.timeout,
        attestation: options.attestation,
        authenticatorSelection: options.authenticatorSelection,
        excludeCredentials: [],
      };
      var credential = await navigator.credentials.create({ publicKey: publicKey });
      var response = credential.response;
      var transports = typeof response.getTransports === 'function' ? response.getTransports() : [];
      await midasPost('/g/passkey/register/verify', {
        challengeId: start.challengeId,
        credential: {
          id: credential.id,
          rawId: midasToB64(credential.rawId),
          type: credential.type,
          clientExtensionResults: {},
          response: { clientDataJSON: midasToB64(response.clientDataJSON), attestationObject: midasToB64(response.attestationObject), transports: transports },
        },
      });
      sheet.remove();
    } catch (error) {
      button.disabled = false;
      button.textContent = 'Try Again';
    }
  }
  function showSheet() {
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var sheet = document.createElement('div');
    sheet.setAttribute('data-midas-passkey-sheet', '');
    sheet.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:2147483647;padding:16px;border-radius:16px;font-family:-apple-system,system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.25);' + (dark ? 'background:#1C1C1E;color:#FFFFFF' : 'background:#FFFFFF;color:#111111');
    var title = document.createElement('div');
    title.textContent = 'Stay Signed In';
    title.style.cssText = 'font-size:17px;font-weight:600;margin-bottom:12px';
    var save = document.createElement('button');
    save.textContent = 'Save Passkey';
    save.style.cssText = 'width:100%;height:44px;border:0;border-radius:12px;font-size:17px;font-weight:600;background:#111111;color:#FFFFFF;' + (dark ? 'background:#FFFFFF;color:#111111' : '');
    var later = document.createElement('button');
    later.textContent = 'Not Now';
    later.style.cssText = 'width:100%;height:44px;border:0;background:transparent;font-size:17px;margin-top:4px;color:inherit';
    function onSave() { savePasskey(save, sheet); }
    function onLater() { chooseLater(); sheet.remove(); }
    save.addEventListener('click', onSave);
    later.addEventListener('click', onLater);
    sheet.appendChild(title);
    sheet.appendChild(save);
    sheet.appendChild(later);
    document.body.appendChild(sheet);
  }
  async function offerPasskey() {
    if (!window.PublicKeyCredential || laterChosen()) { return; }
    try {
      var status = await midasPost('/g/passkey/status');
      if (!status.hasPasskey) { showSheet(); }
    } catch (error) { }
  }
  // Files over one request's limit go up in parts (no size cap, founder 2026-12-19). The page's
  // own store (shell/sdk/midas-store.js, pasted unchanged into every bundle) sends one request, so
  // its putFile is wrapped here, on the web only, once the page's scripts have run.
  var singleRequestBytes = ${SINGLE_REQUEST_BYTES};
  var partBytes = ${WEB_PART_BYTES};
  function newFileId() {
    var bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    var text = '';
    for (var index = 0; index < bytes.length; index += 1) { text += bytes[index].toString(16).padStart(2, '0'); }
    return text;
  }
  async function putFileInParts(blob) {
    var start = await midasPost('/_midas/files/uploads', { fileId: newFileId(), contentType: blob.type || 'application/octet-stream', partSize: partBytes });
    if (start.done) { return start.ref; }
    var received = {};
    for (var listed = 0; listed < start.parts.length; listed += 1) { received[start.parts[listed].partNumber] = true; }
    var partCount = Math.ceil(blob.size / start.partSize);
    for (var partNumber = 1; partNumber <= partCount; partNumber += 1) {
      if (received[partNumber]) { continue; }
      var slice = blob.slice((partNumber - 1) * start.partSize, partNumber * start.partSize);
      var sent = await fetch('/_midas/files/uploads/' + start.uploadId + '/parts/' + partNumber, { method: 'PUT', body: await slice.arrayBuffer() });
      if (!sent.ok) { throw new Error('upload failed'); }
    }
    var finished = await midasPost('/_midas/files/uploads/' + start.uploadId + '/complete');
    return finished.ref;
  }
  function wrapPutFile() {
    var pageStore = window.store;
    if (!pageStore || typeof pageStore.putFile !== 'function' || pageStore.putFile.midasParts) { return; }
    var onePut = pageStore.putFile;
    function putFile(blob) {
      if (blob && blob.size > singleRequestBytes) { return putFileInParts(blob); }
      return onePut(blob);
    }
    putFile.midasParts = true;
    pageStore.putFile = putFile;
  }
  function onReady() {
    wrapPutFile();
    offerPasskey();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onReady);
  } else {
    onReady();
  }
})();
`;

const HEAD_BITS = [
  `<link rel="manifest" href="${GUEST_MANIFEST_PATH}">`,
  `<meta name="apple-mobile-web-app-capable" content="yes">`,
  `<meta name="mobile-web-app-capable" content="yes">`,
  `<meta name="apple-mobile-web-app-status-bar-style" content="default">`,
  `<script data-midas-guest>${SHEET_SCRIPT}</script>`,
].join("");

// The page with the web app bits added: before </head> when the page has one, else at the start
// (after the doctype), which a browser reads as the head too.
export function withGuestWebBits(pageHtml: string): string {
  const headEnd = pageHtml.search(/<\/head>/i);
  if (headEnd >= 0) {
    return pageHtml.slice(0, headEnd) + HEAD_BITS + pageHtml.slice(headEnd);
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(pageHtml);
  if (doctype !== null) {
    const afterDoctype = doctype[0].length;
    return pageHtml.slice(0, afterDoctype) + HEAD_BITS + pageHtml.slice(afterDoctype);
  }
  return HEAD_BITS + pageHtml;
}

const SIGN_IN_SCRIPT = `
(function midasGuestSignIn() {
${WEBAUTHN_HELPERS}
  var button = document.getElementById('sign-in');
  var title = document.getElementById('title');
  var line = document.getElementById('line');
  async function signIn() {
    button.disabled = true;
    button.textContent = 'Signing In\\u2026';
    try {
      var start = await midasPost('/g/passkey/login/options');
      var options = start.options;
      var credential = await navigator.credentials.get({ publicKey: { challenge: midasFromB64(options.challenge), rpId: options.rpId, timeout: options.timeout, userVerification: options.userVerification, allowCredentials: [] } });
      var response = credential.response;
      await midasPost('/g/passkey/login/verify', {
        challengeId: start.challengeId,
        credential: {
          id: credential.id,
          rawId: midasToB64(credential.rawId),
          type: credential.type,
          clientExtensionResults: {},
          response: {
            clientDataJSON: midasToB64(response.clientDataJSON),
            authenticatorData: midasToB64(response.authenticatorData),
            signature: midasToB64(response.signature),
            userHandle: response.userHandle ? midasToB64(response.userHandle) : undefined,
          },
        },
      });
      window.location.replace('/g');
    } catch (error) {
      title.textContent = "Can't Sign In";
      line.hidden = false;
      button.disabled = false;
      button.textContent = 'Try Again';
    }
  }
  button.addEventListener('click', signIn);
})();
`;

export const GUEST_SIGN_IN_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<link rel="manifest" href="${GUEST_MANIFEST_PATH}">
<meta name="apple-mobile-web-app-capable" content="yes">
<title>Sign In</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; font-family: -apple-system, system-ui, sans-serif; background: #FFFFFF; color: #111111; }
  main { width: 100%; max-width: 360px; padding: 24px; text-align: center; }
  h1 { font-size: 28px; margin: 0 0 24px; }
  p { color: #6B6B6B; margin: -12px 0 24px; }
  button { width: 100%; height: 50px; border: 0; border-radius: 14px; font-size: 17px; font-weight: 600; background: #111111; color: #FFFFFF; }
  @media (prefers-color-scheme: dark) {
    body { background: #000000; color: #FFFFFF; }
    p { color: #9A9A9A; }
    button { background: #FFFFFF; color: #111111; }
  }
</style>
</head>
<body>
<main>
<h1 id="title">Sign In</h1>
<p id="line" hidden>Ask for a new invite.</p>
<button id="sign-in" type="button">Sign In</button>
</main>
<script>${SIGN_IN_SCRIPT}</script>
</body>
</html>`;

export function guestManifest(name: string): Record<string, unknown> {
  return {
    name,
    short_name: name.slice(0, 12),
    start_url: "/g",
    scope: "/",
    display: "standalone",
    background_color: "#FFFFFF",
    theme_color: "#FFFFFF",
  };
}
