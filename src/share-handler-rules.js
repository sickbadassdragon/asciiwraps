'use strict';
/* Share handlers, the rules (no Electron, so scripts/share-link-tests.js
   checks them with plain node). The host is share-handler.js; its page's
   preload is share-handler-preload.js.

   A mod that declares "share.handler" (share-link.js) gets that file run
   when the player accepts one of its links: once per accepted link, in a
   hidden page of its own that is never shown and is destroyed when the
   handler finishes, fails, or runs past LIMITS.timeoutMs.

   The page (PAGE_URL): an empty data: document whose Content Security Policy
   allows nothing (no scripts of its own, no fetch, no images, no frames, no
   workers, no eval). The app puts BOOT and then the handler's file in with
   executeJavaScript, which that policy does not stop. Every request its
   session makes is cancelled but the page itself (allowRequest: data: only),
   and the session's proxy is a closed local port, so nothing that slips past
   both (WebRTC) reaches the network either.

   What the handler may send back to the game (asciiwraps.game.post): JSON
   text of at most LIMITS.post bytes (checkPost), at most LIMITS.posts per
   run. */

const LIMITS = { timeoutMs: 5000, post: 64 * 1024, posts: 32, logLines: 50, logText: 500, error: 300 };

const CSP = "default-src 'none'; base-uri 'none'; form-action 'none'";
const PAGE = '<!doctype html><meta charset="utf-8">'
  + `<meta http-equiv="Content-Security-Policy" content="${CSP}"><title>share handler</title>`;
const PAGE_URL = 'data:text/html;charset=utf-8,' + encodeURIComponent(PAGE);

// The only requests the handler's session lets through: the page itself.
const allowRequest = url => typeof url === 'string' && url.slice(0, 5).toLowerCase() === 'data:';

// Run in the page before the handler: what the policy and the session's
// request block already stop is taken away as well, and so is what they do
// not cover (WebRTC, WebTransport). A frame's window would bring these back
// untouched, so frames give none (a frame reached some other way still has
// the page's policy, the session's block and its dead proxy).
const BOOT = `(() => {
  'use strict';
  const g = globalThis;
  const blocked = name => function () { throw new TypeError(name + ' is not available to share handlers'); };
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'Worker', 'SharedWorker',
    'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport', 'open', 'importScripts']) {
    if (!(name in g)) continue;
    try { Object.defineProperty(g, name, { value: blocked(name), writable: false, configurable: false }); } catch {}
  }
  try { Object.defineProperty(g.navigator, 'sendBeacon', { value: blocked('navigator.sendBeacon'), writable: false, configurable: false }); } catch {}
  for (const C of [g.HTMLIFrameElement, g.HTMLFrameElement, g.HTMLObjectElement, g.HTMLEmbedElement]) {
    if (!C) continue;
    for (const prop of ['contentWindow', 'contentDocument', 'getSVGDocument']) {
      if (!(prop in C.prototype)) continue;
      try { Object.defineProperty(C.prototype, prop, { get() { return null; }, configurable: false }); } catch {}
    }
  }
})();
void 0;
`;

// The handler's file as it is run: its own text, then a name for errors and
// the console, and nothing as the result (executeJavaScript sends the last
// value back, which may not be cloneable).
const wrapSource = (source, label) => String(source) + `\n;void 0;\n//# sourceURL=${label}\n`;

// asciiwraps.game.post's message, as the preload sends it (JSON text):
// { ok: true } or { ok: false, error }.
function checkPost(json, sent = 0) {
  if (typeof json !== 'string' || !json.length) return { ok: false, error: 'the message must be a JSON value' };
  if (Buffer.byteLength(json, 'utf8') > LIMITS.post) return { ok: false, error: `the message is larger than ${LIMITS.post / 1024} KB` };
  if (sent >= LIMITS.posts) return { ok: false, error: `at most ${LIMITS.posts} messages can be posted` };
  try { JSON.parse(json); } catch { return { ok: false, error: 'the message must be a JSON value' }; }
  return { ok: true };
}

const shortError = text => {
  const s = String(text === undefined || text === null || text === '' ? 'the handler failed' : text).replace(/[\x00-\x1f\x7f]+/g, ' ').trim();
  return s.length > LIMITS.error ? s.slice(0, LIMITS.error - 3) + '...' : s;
};

// One run: settles once, with { ok: true } or { ok: false, error, timedOut? }
// (whichever comes first: the handler's answer, a failure, or the timeout).
function createJob({ timeoutMs = LIMITS.timeoutMs, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let settle;
  const promise = new Promise(resolve => { settle = resolve; });
  let settled = false;
  let timer = null;
  const finish = result => {
    if (settled) return false;
    settled = true;
    if (timer !== null) clearTimer(timer);
    settle(result);
    return true;
  };
  timer = setTimer(() => finish({ ok: false, timedOut: true, error: `it did not finish within ${Math.round(timeoutMs / 1000)} s` }), timeoutMs);
  return {
    promise,
    ok: () => finish({ ok: true }),
    fail: error => finish({ ok: false, error: shortError(error) }),
    get settled() { return settled; },
    posts: 0,
  };
}

// What becomes of an accepted item after its handler ran: a handler that did
// not finish (failed, timed out, never listened) leaves it to the inbox, so
// the in-game mod still gets it (asciiwraps.share.onReceive).
const afterRun = result => (result && result.ok === true ? { inbox: false } : { inbox: true });

// The handler page's command line argument (read by share-handler-preload.js).
const ARG = '--asciiwraps-share-handler=';
const handlerArg = ({ id, gameOpen }) => ARG + encodeURIComponent(JSON.stringify({ id: String(id), gameOpen: gameOpen === true }));

module.exports = { LIMITS, CSP, PAGE_URL, BOOT, ARG, allowRequest, wrapSource, checkPost, shortError, createJob, afterRun, handlerArg };
