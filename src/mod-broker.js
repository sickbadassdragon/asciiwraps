'use strict';
/* The broker: the only way a script mod reaches the network, and the
   backstop on the game window.

   Requests come from the game page's preload (preload.js) over IPC, one
   bridge per mod world with the mod's id built in. Each is checked, in this
   order, and refused (logged, and returned to the mod as an error) at the
   first thing that fails:
     1. the sender is the game window's own page (its main frame, on the
        game's URL)
     2. the mod is installed, switched on, approved in its current form,
        and signed with a signature that verifies (unsigned mods: every call
        refused)
     3. the URL parses, is https: (net.fetch) or wss: (net.socket), and its
        origin is exactly one its signed manifest lists
     4. the host is not the game's own (asciilands.io/.com and their
        subdomains), not local, not a private, loopback or link-local IP
        (mod-policy.js), and every address it resolves to (dns lookup, and
        the session's own resolver where Electron has one) is public too
   The one exception (public-api.js): any mod, signed or not, may GET
   https://api.asciilands.io/v1/public/<...> (and the same on api-na. and
   api-ap.), nothing else on the game's servers and nothing else at all for
   an unsigned mod. Every fetch to those three hosts (and to the old
   asciilands.io/api/ address, refused with the right one) takes that route,
   whatever the mod's manifest lists, so a signed mod gets the same rules
   (GET, no body, no headers, no cookies); its manifest cannot list them
   (check 4), and sockets to them are refused. Checks 1 and 2 (minus the
   signature) still apply; answers are shared through a cache of 15 to 60 s,
   each mod may send 3 requests that miss it in any 5 s, all mods together 8
   in 10 s and 25 in 60 s, and a 429 stops requests to that host for 10 s.
   Fetches go through net.request on their own in-memory session
   ("asciimod-broker", nothing kept on disk, never the game's), with
   credentials omitted and no cookies, redirects followed by hand only to
   declared origins (at most 5, each checked as above), a 10 MB answer cap
   and 30 s in all. Sockets use Node's WebSocket in this process, relayed
   over IPC, with the same checks and a 1 MB cap per message.
   Storage (asciimod:storage, storageCall): any mod that runs, signed or
   not, may use its own storage (mod-storage.js through scriptmods.js);
   checks 1 and 2 (minus the signature) apply, and the id is always the one
   built into the calling world's bridge, so a mod reaches only its own data.
   Share links (asciimod:share-take, asciimod:share-link; share-receive.js
   does the work, setShare): checks 1 and 2, and the mod must be signed with
   the official key (not this PC's own) and declare "share"; the id is the
   bridge's, so a mod takes only its own items and makes only its own links.
   Left open: the name is resolved again by the network stack after the
   check, so a host that changes its DNS answer in between (rebinding)
   could still reach a private address; the session resolver check narrows
   that window.

   The backstop (installBackstop): on the game window's session,
   webRequest.onBeforeRequest looks at every request the game window makes.
   Allowed: the game's own hosts, Cloudflare's page insights the game loads
   (static.cloudflareinsights.com, cloudflareinsights.com), Discord
   (discord.com, discordapp.com) only as a top-level GET navigation for
   signing in, and anything that is not http(s)/ws(s) (the app's own
   asciiwraps-theme: scheme, data:, blob:, devtools). The list was made by
   loading the game's title screen and Discord's sign-in page and logging
   every host they asked for. Anything else is cancelled while at least
   one script mod is running, and only logged (once per host) while none
   is, so a change in the game's own hosts can never break the game for
   players without script mods. This is what still holds when a mod gets
   around its prelude (an <img src>, a <script> put into the page). */
const { ipcMain, net, session } = require('electron');
const nodeNet = require('net');
const dns = require('dns');
const policy = require('./mod-policy.js');
const publicApi = require('./public-api.js');

const LIMITS = {
  response: 10 * 1024 * 1024, timeoutMs: 30000, body: 1024 * 1024, redirects: 5,
  inFlight: 8, socketsPerMod: 4, socketMessage: 1024 * 1024,
};
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const short = text => { const s = String(text); return s.length > 120 ? s.slice(0, 117) + '...' : s; };

let ctx = null;                     // { scriptmods, getGameContents, isGamePage, themeId }
let brokerSession = null;
function sessionFor() {
  if (!brokerSession) {
    brokerSession = session.fromPartition('asciimod-broker', { cache: false });
    brokerSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    brokerSession.setPermissionCheckHandler(() => false);
  }
  return brokerSession;
}

function refusal(modId, what, url, reason) {
  console.warn(`scriptmods: refused ${what} from ${modId}: ${short(url)}: ${reason}`);
  return { error: reason };
}

// 1. Only the game window's own page.
function senderOk(event) {
  const contents = ctx && ctx.getGameContents();
  if (!contents || contents.isDestroyed() || event.sender !== contents) return false;
  const frame = event.senderFrame;
  return !!frame && frame === contents.mainFrame && ctx.isGamePage(frame.url);
}

// 2. The mod may use the network at all.
function modOk(modId) {
  const r = ctx.scriptmods.runnable(modId);
  if (!r.ok) return { reason: r.reason };
  if (!r.mod.signed) return { reason: 'unsigned mods have no network access' };
  return { mod: r.mod };
}

// The public API: runnable is enough, signed or not.
function modRuns(modId) {
  const r = ctx.scriptmods.runnable(modId);
  return r.ok ? { mod: r.mod } : { reason: r.reason };
}
let publicApiCache = null;
function publicApiFor() {
  if (!publicApiCache) {
    publicApiCache = publicApi.create({
      request: async url => {
        const dnsWhy = await resolvedOk(new URL(url).hostname);
        if (dnsWhy) throw new Error(dnsWhy);
        return requestOnce(url, 'GET', { Accept: 'application/json' }, null, Date.now() + LIMITS.timeoutMs);
      },
    });
  }
  return publicApiCache;
}
async function publicApiFetch(modId, urlText, init) {
  const { mod, reason } = modRuns(modId);
  if (!mod) return refusal(modId, 'fetch', urlText, reason);
  const result = await publicApiFor().get(modId, urlText, init);
  if (result.error) return refusal(modId, 'fetch', urlText, result.error);
  return result;
}

// 4. After DNS.
async function resolvedOk(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (nodeNet.isIP(host)) return policy.isPrivateAddress(host) ? `${host} is a private or local address` : null;
  let addresses;
  try { addresses = await dns.promises.lookup(host, { all: true, verbatim: true }); }
  catch (err) { return `the host could not be resolved (${err.code || err.message})`; }
  const why = policy.checkResolved(addresses);
  if (why) return why;
  const ses = sessionFor();
  if (typeof ses.resolveHost === 'function') {
    try {
      const result = await ses.resolveHost(host);
      const list = (result && result.endpoints || []).map(e => e.address);
      if (list.length) { const again = policy.checkResolved(list); if (again) return again; }
    } catch {}
  }
  return null;
}

// One request, no redirects followed: { status, statusText, headers, text }
// or { redirect: url, status }.
function requestOnce(url, method, headers, body, deadline) {
  return new Promise((resolve, reject) => {
    const request = net.request({
      url, method, session: sessionFor(), credentials: 'omit', useSessionCookies: false,
      redirect: 'manual', cache: 'no-store', referrerPolicy: 'no-referrer',
    });
    let done = false;
    const finish = (fn, value) => { if (done) return; done = true; clearTimeout(timer); fn(value); };
    const timer = setTimeout(() => { try { request.abort(); } catch {} finish(reject, new Error('no answer within 30 seconds')); }, Math.max(1, deadline - Date.now()));
    for (const [name, value] of Object.entries(headers)) {
      try { request.setHeader(name, value); } catch {}
    }
    request.on('redirect', (status, _method, redirectUrl) => {
      try { request.abort(); } catch {}
      finish(resolve, { redirect: redirectUrl, status });
    });
    request.on('response', response => {
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > LIMITS.response) {
          try { request.abort(); } catch {}
          finish(reject, new Error('the answer is larger than 10 MB'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        const out = {};
        for (const [name, value] of Object.entries(response.headers || {})) {
          if (/^set-cookie2?$/i.test(name)) continue;
          out[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
        }
        finish(resolve, { status: response.statusCode, statusText: response.statusMessage || '', headers: out, text: Buffer.concat(chunks).toString('utf8') });
      });
      response.on('error', err => finish(reject, err));
    });
    request.on('error', err => finish(reject, err));
    request.on('abort', () => finish(reject, new Error('the request was stopped')));
    if (body !== null) request.write(body);
    request.end();
  });
}

const inFlight = new Map();         // mod id -> number of fetches running
async function brokerFetch(event, modId, urlText, init) {
  if (!senderOk(event)) return refusal(modId, 'fetch', urlText, 'not from the game page');
  if (publicApi.isPublicApiAddress(urlText)) return publicApiFetch(modId, String(urlText), init && typeof init === 'object' ? init : {});
  const { mod, reason } = modOk(modId);
  if (!mod) return refusal(modId, 'fetch', urlText, reason);
  const i = init && typeof init === 'object' ? init : {};
  let method = String(i.method || 'GET').toUpperCase();
  if (!METHODS.has(method)) return refusal(modId, 'fetch', urlText, `the method ${short(method)} is not allowed`);
  let body = i.body === undefined || i.body === null ? null : String(i.body);
  if (body !== null && Buffer.byteLength(body) > LIMITS.body) return refusal(modId, 'fetch', urlText, 'the request body is larger than 1 MB');
  if (body !== null && (method === 'GET' || method === 'HEAD')) body = null;
  const { headers, dropped } = policy.cleanHeaders(i.headers);
  if (dropped.length) console.warn(`scriptmods: ${modId}: request headers dropped: ${dropped.join(', ')}`);
  if ((inFlight.get(modId) || 0) >= LIMITS.inFlight) return refusal(modId, 'fetch', urlText, `at most ${LIMITS.inFlight} requests at a time`);
  inFlight.set(modId, (inFlight.get(modId) || 0) + 1);
  const deadline = Date.now() + LIMITS.timeoutMs;
  try {
    let current = urlText;
    for (let hop = 0; ; hop++) {
      const check = policy.checkRequest(current, 'fetch', mod.network);
      if (!check.ok) return refusal(modId, 'fetch', current, hop ? `redirected: ${check.reason}` : check.reason);
      const dnsWhy = await resolvedOk(check.url.hostname);
      if (dnsWhy) return refusal(modId, 'fetch', current, dnsWhy);
      // The mod may have been switched off while this waited.
      if (!modOk(modId).mod) return refusal(modId, 'fetch', current, 'the mod was switched off');
      const answer = await requestOnce(check.url.href, method, headers, body, deadline);
      if (!answer.redirect) return { value: { ...answer, url: check.url.href } };
      if (hop >= LIMITS.redirects) return refusal(modId, 'fetch', current, `more than ${LIMITS.redirects} redirects`);
      let next;
      try { next = new URL(answer.redirect, check.url).href; } catch { return refusal(modId, 'fetch', current, 'a redirect to an address that does not parse'); }
      if (answer.status === 303 || ((answer.status === 301 || answer.status === 302) && method === 'POST')) { method = 'GET'; body = null; }
      current = next;
    }
  } catch (err) {
    return refusal(modId, 'fetch', urlText, `the request failed: ${short(err && err.message || err)}`);
  } finally {
    inFlight.set(modId, inFlight.get(modId) - 1);
  }
}

// ---------------------------------------------------------------- sockets
const sockets = new Map();          // socket id -> { ws, modId, contents }
let nextSocket = 1;
const watched = new WeakSet();

function closeAll(filter) {
  for (const [id, s] of sockets) {
    if (filter && !filter(s)) continue;
    sockets.delete(id);
    try { s.ws.close(1001, 'closed by the app'); } catch {}
  }
}
function watchContents(contents) {
  if (watched.has(contents)) return;
  watched.add(contents);
  // A new page (a reload, leaving the game) ends the mods and their sockets.
  contents.on('did-start-navigation', (event, _url, isInPlace, isMainFrame) => {
    if ((event.isMainFrame ?? isMainFrame) && !(event.isSameDocument ?? isInPlace)) closeAll(s => s.contents === contents);
  });
  contents.once('destroyed', () => closeAll(s => s.contents === contents));
}
const sendEvent = (s, id, ev) => {
  if (s.contents.isDestroyed()) return;
  s.contents.send('asciimod:socket-event', s.modId, { id, ...ev });
};

async function socketOpen(event, modId, urlText) {
  if (!senderOk(event)) return refusal(modId, 'socket', urlText, 'not from the game page');
  const { mod, reason } = modOk(modId);
  if (!mod) return refusal(modId, 'socket', urlText, reason);
  const check = policy.checkRequest(urlText, 'socket', mod.network);
  if (!check.ok) return refusal(modId, 'socket', urlText, check.reason);
  if ([...sockets.values()].filter(s => s.modId === modId).length >= LIMITS.socketsPerMod) return refusal(modId, 'socket', urlText, `at most ${LIMITS.socketsPerMod} sockets at a time`);
  const dnsWhy = await resolvedOk(check.url.hostname);
  if (dnsWhy) return refusal(modId, 'socket', urlText, dnsWhy);
  if (typeof globalThis.WebSocket !== 'function') return refusal(modId, 'socket', urlText, 'sockets are not available in this version of the app');
  const contents = event.sender;
  watchContents(contents);
  const id = nextSocket++;
  let ws;
  try { ws = new globalThis.WebSocket(check.url.href); }
  catch (err) { return refusal(modId, 'socket', urlText, `could not connect: ${short(err.message)}`); }
  ws.binaryType = 'arraybuffer';
  const s = { ws, modId, contents };
  sockets.set(id, s);
  ws.addEventListener('open', () => sendEvent(s, id, { type: 'open' }));
  ws.addEventListener('message', e => {
    const binary = typeof e.data !== 'string';
    const data = binary ? Buffer.from(e.data).toString('base64') : e.data;
    if (data.length > LIMITS.socketMessage * (binary ? 4 / 3 : 1) + 4) {
      console.warn(`scriptmods: ${modId}: socket message over 1 MB; closing the socket`);
      try { ws.close(1009, 'message too large'); } catch {}
      return;
    }
    sendEvent(s, id, { type: 'message', data, binary });
  });
  ws.addEventListener('error', e => sendEvent(s, id, { type: 'error', message: short(e && e.message || 'socket error') }));
  ws.addEventListener('close', e => { sockets.delete(id); sendEvent(s, id, { type: 'close', code: e.code, reason: short(e.reason || '') }); });
  return { value: { id } };
}

function socketSend(event, modId, id, data) {
  if (!senderOk(event)) return refusal(modId, 'socket send', '', 'not from the game page');
  const s = sockets.get(id);
  if (!s || s.modId !== modId) return { error: 'no such socket' };
  const { mod, reason } = modOk(modId);
  if (!mod) { closeAll(x => x === s); return refusal(modId, 'socket send', '', reason); }
  const text = String(data);
  if (Buffer.byteLength(text) > LIMITS.socketMessage) return refusal(modId, 'socket send', '', 'the message is larger than 1 MB');
  try { s.ws.send(text); } catch (err) { return { error: short(err.message) }; }
  return { value: true };
}

function socketClose(event, modId, id, code, reason) {
  if (!senderOk(event)) return { error: 'not from the game page' };
  const s = sockets.get(id);
  if (!s || s.modId !== modId) return { error: 'no such socket' };
  const c = Number(code);
  try { s.ws.close(c === 1000 || (c >= 3000 && c <= 4999) ? c : 1000, String(reason || '').slice(0, 120)); } catch {}
  return { value: true };
}

// ---------------------------------------------------------------- storage
// asciiwraps.storage (mod-storage.js): every mod that runs, signed or not,
// from the game page only; the id is the one built into the mod's bridge.
function storageCall(event, modId, op, key, json) {
  if (!senderOk(event)) return { error: 'not from the game page' };
  const { mod, reason } = modRuns(modId);
  if (!mod) return { error: reason };
  if (!['get', 'set', 'remove', 'keys', 'clear'].includes(op)) return { error: 'no such storage call' };
  return ctx.scriptmods.storageCall(mod.id, op, typeof key === 'string' ? key : undefined, typeof json === 'string' ? json : undefined);
}

// ---------------------------------------------------------------- share links
let share = null;                   // share-receive.js (main.js setShare)
const setShare = service => { share = service; };
function shareMod(event, modId) {
  if (!senderOk(event)) return { reason: 'not from the game page' };
  if (!share) return { reason: 'share links are not ready' };
  const r = modRuns(modId);
  if (!r.mod) return { reason: r.reason };
  const declared = ctx.scriptmods.shareFor(modId);
  if (!declared) return { reason: 'share links are for Verified mods whose manifest declares "share"' };
  return { mod: r.mod, declared };
}
function shareTake(event, modId) {
  const { mod, declared, reason } = shareMod(event, modId);
  if (!mod) return { error: reason };
  return { value: share.take(mod.id, declared) };
}
function shareLink(event, modId, data, copy) {
  const { mod, declared, reason } = shareMod(event, modId);
  if (!mod) return { error: reason };
  return share.link(mod.id, declared, data, copy === true);
}

// ---------------------------------------------------------------- register
let registered = false;
function register(context) {
  ctx = context;
  if (registered) return;
  registered = true;
  const safe = fn => async (event, ...args) => {
    try { return await fn(event, ...args); }
    catch (err) { console.error('scriptmods: broker failed:', err && err.stack || err); return { error: 'the app could not do that' }; }
  };
  ipcMain.handle('asciimod:fetch', safe((event, modId, url, init) => brokerFetch(event, String(modId), String(url), init)));
  ipcMain.handle('asciimod:socket-open', safe((event, modId, url) => socketOpen(event, String(modId), String(url))));
  ipcMain.handle('asciimod:socket-send', safe((event, modId, id, data) => socketSend(event, String(modId), Number(id), data)));
  ipcMain.handle('asciimod:socket-close', safe((event, modId, id, code, reason) => socketClose(event, String(modId), Number(id), code, reason)));
  ipcMain.handle('asciimod:theme', event => (senderOk(event) ? ctx.themeId() : null));
  ipcMain.handle('asciimod:storage', safe((event, modId, op, key, json) => storageCall(event, String(modId), String(op), key, json)));
  ipcMain.handle('asciimod:share-take', safe((event, modId) => shareTake(event, String(modId))));
  ipcMain.handle('asciimod:share-link', safe((event, modId, data, copy) => shareLink(event, String(modId), data, copy)));
}

// ---------------------------------------------------------------- backstop
const backstopNoted = new Set();
const backstopSessions = new WeakSet();
const backstopStats = { cancelled: 0, wouldCancel: 0 };
function installBackstop(contents) {
  const ses = contents.session;
  if (backstopSessions.has(ses)) return;
  backstopSessions.add(ses);
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const game = ctx && ctx.getGameContents();
    if (!game || game.isDestroyed() || details.webContentsId !== game.id) return callback({});
    if (policy.backstopAllows(details.url, details.resourceType, details.method)) return callback({});
    // Only while the game page itself is shown: a mod runs nowhere else.
    const active = ctx.isGamePage(game.getURL()) && ctx.scriptmods.anyRunning();
    let host = '';
    try { host = new URL(details.url).host; } catch {}
    const key = (active ? 'cancel ' : 'note ') + host + ' ' + details.resourceType;
    if (!backstopNoted.has(key)) {
      backstopNoted.add(key);
      console.warn(active
        ? `scriptmods: backstop cancelled a request from the game window to ${host} (${details.resourceType}); further ones to it are cancelled quietly`
        : `scriptmods: backstop: the game window asked for ${host} (${details.resourceType}), which is not on its list; allowed, since no script mod is on`);
    }
    if (active) { backstopStats.cancelled++; return callback({ cancel: true }); }
    backstopStats.wouldCancel++;
    return callback({});
  });
}

module.exports = { storageCall, register, setShare, installBackstop, backstopStats, LIMITS, publicApiStats: () => (publicApiCache ? publicApiCache.stats() : null) };
