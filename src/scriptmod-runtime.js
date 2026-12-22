'use strict';
/* What a script mod runs with, in the game page. scriptmods.js puts two
   scripts into the mod's own isolated world (never the game's own world),
   one after the other:

     1. the prelude (prelude() below, with the mod's settings), which
        - takes the bridge preload.js exposed into this world
          (__asciimodBridge(), bound to this mod's id; it hands the bridge
          over only once, so the mod itself gets null from it)
        - replaces fetch, XMLHttpRequest, WebSocket, EventSource,
          navigator.sendBeacon, Worker, SharedWorker, RTCPeerConnection,
          WebTransport, window.open, Cache.add/addAll and service worker
          registration in this world with functions that throw
        - defines the one object a mod gets, asciiwraps:
            state.get()            a frozen copy of { inWorld, region, x, y, theme,
                                   worldTime, dayPeriod, camera, indoors, menuOpen, viewport }
            state.subscribe(fn)    fn(copy) on every change; returns an unsubscribe function
            net.fetch(url, { method, headers, body })
                                   -> { status, statusText, headers, text }
            net.socket(url)        -> { send(text), close(), readyState,
                                        onopen, onmessage, onclose, onerror }
                                   (both: signed mods only, and only to the
                                   addresses their signed manifest lists; the
                                   app's broker decides, see mod-broker.js)
            storage.get(key) / set(key, value) / remove(key) / keys() / clear()
                                   the mod's own saved data (mod-storage.js,
                                   through the broker), every mod, signed or not
            share.onReceive(fn)    fn({ from, data }) for each thing a player
                                   accepted from a share link for this mod
                                   (share-receive.js keeps them until the mod
                                   takes them); returns an unsubscribe function
            share.onMessage(fn)    fn(message) for each JSON value the mod's
                                   share handler (manifest "share.handler",
                                   share-handler.js) posts with
                                   asciiwraps.game.post while the game is
                                   open; ones that come before a listener
                                   wait (at most 16); returns an unsubscribe
                                   function
            share.link(data) / share.copyLink(data)
                                   the https share link for data under the
                                   mod's route (checked against the
                                   manifest's "share" by the app), or put on
                                   the clipboard by the app
                                   (share: official mods that declare "share"
                                   only; the broker checks again)
            worker()               starts the mod's worker file (manifest
                                   "worker") and returns the Worker
            ui.panel()             a new element on the page with a closed
                                   shadow root, owned by the mod; returns the root
     2. the mod's main file, wrapped in a function given asciiwraps. It is a
        separate script, so nothing in it runs before the prelude has
        finished, whatever it contains.

   The worker is made from a blob: a worker prelude (workerPrelude below)
   that removes the same network functions inside the worker, then the
   worker file. Its asciiwraps.net posts each request over a private
   MessageChannel to the mod's world, which sends it through the same bridge
   to the same broker; its asciiwraps.storage goes the same way, to the
   same storage as the main script's.

   The state feed reads only what the player can see on screen: the
   position readout's attribute (position-reader.js, the game's own world),
   the same reader's data-asciiwraps-view attribute (camera view, interior
   view), the world clock the game shows (#zone-clock), whether the game's
   menu is open (body.game-menu-open) and the window's size. Nothing about
   other players, and no health, inventory or other stats.

   LIMITS (why unsigned mods need the player's explicit approval):
   an isolated world has its own JavaScript globals but shares the page's
   DOM. A mod can therefore read and change what the page shows, create
   synthetic (untrusted) clicks and key events, and put a <script> element
   or an inline event handler into the page, which then runs in the game's
   own world, with the game's own functions. What stops data leaving to a
   new place is then not this prelude but the game's own Content Security
   Policy and the app's backstop (mod-broker.js), which cancels requests
   from the game window to hosts outside the game's own while a script mod
   is on. Neither stops a mod from acting in the game itself. */

// Runs in the mod's isolated world. config: { id, name, signed, share,
// hasWorker, workerSource, workerPrelude }. Must not use anything from this file's scope.
function prelude(config) {
  'use strict';
  const g = globalThis;
  // A second injection into the same document (switched off and on again
  // without a reload) does nothing: the mod is already running.
  if (Object.prototype.hasOwnProperty.call(g, '__asciimodLoaded')) return false;
  Object.defineProperty(g, '__asciimodLoaded', { value: true });

  // preload.js hands the bridge over once; the global it leaves behind
  // (contextBridge's globals cannot be deleted) gives null from now on.
  let bridge = null;
  try { bridge = typeof g.__asciimodBridge === 'function' ? g.__asciimodBridge() : null; } catch { bridge = null; }
  try { delete g.__asciimodBridge; } catch {}

  const freeze = Object.freeze;
  const defineProperty = Object.defineProperty;
  const RealWorker = g.Worker;
  const RealBlob = g.Blob;
  const RealMessageChannel = g.MessageChannel;
  const createObjectURL = URL.createObjectURL.bind(URL);
  const revokeObjectURL = URL.revokeObjectURL.bind(URL);
  const doc = g.document;
  const root = doc.documentElement;
  const log = (...args) => { try { console.warn('[asciimod ' + config.id + ']', ...args); } catch {} };

  // ------------------------------------------------------------ network globals
  const blocked = name => function () {
    throw new TypeError(name + ' is not available to script mods; use asciiwraps.net (signed mods only).');
  };
  const NETWORK = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'Worker', 'SharedWorker',
    'RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport', 'importScripts', 'open'];
  for (const name of NETWORK) {
    if (!(name in g)) continue;
    try { defineProperty(g, name, { value: blocked(name), writable: false, configurable: false }); }
    catch { try { g[name] = blocked(name); } catch {} }
  }
  const stubMethod = (proto, name, label) => {
    if (!proto || !(name in proto)) return;
    try { defineProperty(proto, name, { value: blocked(label), writable: false, configurable: false }); } catch {}
  };
  stubMethod(g.Navigator && g.Navigator.prototype, 'sendBeacon', 'navigator.sendBeacon');
  try { defineProperty(g.navigator, 'sendBeacon', { value: blocked('navigator.sendBeacon'), writable: false, configurable: false }); } catch {}
  stubMethod(g.ServiceWorkerContainer && g.ServiceWorkerContainer.prototype, 'register', 'serviceWorker.register');
  stubMethod(g.Cache && g.Cache.prototype, 'add', 'Cache.add');
  stubMethod(g.Cache && g.Cache.prototype, 'addAll', 'Cache.addAll');
  // A frame's window would come with its own, untouched network functions.
  for (const C of [g.HTMLIFrameElement, g.HTMLFrameElement, g.HTMLObjectElement, g.HTMLEmbedElement]) {
    if (!C) continue;
    for (const prop of ['contentWindow', 'contentDocument', 'getSVGDocument']) {
      if (!(prop in C.prototype)) continue;
      try { defineProperty(C.prototype, prop, { get() { return null; }, configurable: false }); } catch {}
    }
  }

  // ------------------------------------------------------------ state feed
  const ATTR = 'data-position-readout';
  const VIEW_ATTR = 'data-asciiwraps-view';
  const CAMERAS = ['play', 'telescope', 'freecam'];
  const PERIODS = ['Day', 'Dawn', 'Dusk', 'Night'];
  const REALMS = ['eu', 'na', 'ap'];
  let theme = null;
  let last = null;
  const listeners = new Set();
  const readJson = name => { try { return JSON.parse(root.getAttribute(name) || 'null'); } catch { return null; } };
  // The world clock as the game shows it between the region name and the
  // compass (a sun or moon glyph and "14:05", its title "Day, world time"), or nulls while hidden.
  function clock() {
    const node = doc.getElementById('zone-clock');
    if (!node || node.hidden) return { worldTime: null, dayPeriod: null };
    const m = /(\d{2}):(\d{2})/.exec(node.textContent || '');
    const p = /^(\w+)/.exec(node.title || '');
    return { worldTime: m ? m[1] + ':' + m[2] : null, dayPeriod: p && PERIODS.includes(p[1]) ? p[1] : null };
  }
  function snapshot() {
    const pos = readJson(ATTR);
    const inWorld = !!pos && typeof pos === 'object';
    const view = readJson(VIEW_ATTR);
    const { worldTime, dayPeriod } = clock();
    const body = doc.body;
    return freeze({
      inWorld,
      region: inWorld && typeof pos.zone === 'string' ? pos.zone : null,
      x: inWorld && Number.isFinite(pos.x) ? pos.x : null,
      y: inWorld && Number.isFinite(pos.y) ? pos.y : null,
      realm: view && REALMS.includes(view.realm) ? view.realm : null,
      theme,
      worldTime,
      dayPeriod,
      camera: view && CAMERAS.includes(view.camera) ? view.camera : null,
      indoors: !!(view && view.indoors === true),
      menuOpen: !!body && body.classList.contains('game-menu-open'),
      viewport: freeze({ width: Math.round(g.innerWidth) || 0, height: Math.round(g.innerHeight) || 0 }),
    });
  }
  const same = (a, b) => a.inWorld === b.inWorld && a.region === b.region && a.x === b.x && a.y === b.y && a.realm === b.realm && a.theme === b.theme
    && a.worldTime === b.worldTime && a.dayPeriod === b.dayPeriod && a.camera === b.camera && a.indoors === b.indoors
    && a.menuOpen === b.menuOpen && a.viewport.width === b.viewport.width && a.viewport.height === b.viewport.height;
  function changed() {
    const now = snapshot();
    if (last && same(last, now)) return;
    last = now;
    for (const fn of [...listeners]) { try { fn(now); } catch (err) { log('state listener failed:', err); } }
  }
  new MutationObserver(changed).observe(root, { attributes: true, attributeFilter: [ATTR, VIEW_ATTR] });
  // The clock, the menu and the window size are looked at 4 times a second,
  // only while someone subscribes; a change of any of them counts.
  let poll = 0;
  const follow = () => {
    if (listeners.size && !poll) { last = snapshot(); poll = setInterval(changed, 250); }
    if (!listeners.size && poll) { clearInterval(poll); poll = 0; }
  };
  last = snapshot();
  const setTheme = id => { theme = typeof id === 'string' ? id : null; changed(); };
  if (bridge) {
    try { bridge.onTheme(setTheme); } catch {}
    try { Promise.resolve(bridge.theme()).then(setTheme, () => {}); } catch {}
  }

  // ------------------------------------------------------------ network
  const noNet = () => new Error(config.signed
    ? 'the app has no bridge for this mod yet; restart the app to give it network access'
    : 'unsigned mods have no network access, except GET https://api.asciilands.io/v1/public/... (or api-na., api-ap.)');
  // Any mod may GET the game's public API (the app checks the address again;
  // the old asciilands.io/api/ address goes to the app too, which names the right one).
  const publicApiUrl = url => { try { const u = new URL(String(url)); const h = u.hostname.toLowerCase(); return u.protocol === 'https:' && (/^api(-na|-ap)?\.asciilands\.io$/.test(h) || (/^(www\.)?asciilands\.io$/.test(h) && u.pathname.startsWith('/api/'))); } catch { return false; } };
  const unwrap = result => {
    if (!result || typeof result !== 'object') throw new Error('no answer from the app');
    if (result.error) throw new Error(String(result.error));
    return result.value;
  };
  async function netFetch(url, init) {
    if (!bridge || (!config.signed && !publicApiUrl(url))) throw noNet();
    const i = init && typeof init === 'object' ? init : {};
    const request = {
      method: i.method === undefined ? 'GET' : String(i.method),
      headers: i.headers && typeof i.headers === 'object' ? { ...i.headers } : {},
      body: i.body === undefined || i.body === null ? null : String(i.body),
    };
    const value = unwrap(await bridge.fetch(String(url), request));
    return freeze({ status: value.status, statusText: value.statusText, headers: freeze({ ...value.headers }), text: value.text, url: value.url, cached: !!value.cached });
  }

  // Sockets: the app holds the real connection; events come back by id.
  const sockets = new Map();
  if (bridge) {
    try {
      bridge.onSocketEvent(event => {
        const s = event && sockets.get(event.id);
        if (s) s._event(event);
      });
    } catch {}
  }
  function netSocket(url) {
    if (!config.signed || !bridge) throw noNet();
    const handlers = { onopen: null, onmessage: null, onclose: null, onerror: null };
    let state = 0;   // 0 connecting, 1 open, 2 closing, 3 closed
    let id = null;
    const fire = (name, event) => { const fn = handlers['on' + name]; if (typeof fn === 'function') { try { fn(event); } catch (err) { log('socket handler failed:', err); } } };
    const socket = {
      get readyState() { return state; },
      get url() { return String(url); },
      send(data) {
        if (state !== 1) throw new Error('the socket is not open');
        bridge.socketSend(id, String(data)).then(unwrap).catch(err => fire('error', { message: err.message }));
      },
      close(code, reason) {
        if (state >= 2) return;
        state = 2;
        if (id !== null) bridge.socketClose(id, code === undefined ? 1000 : Number(code), String(reason || '')).catch(() => {});
      },
    };
    for (const name of Object.keys(handlers)) {
      defineProperty(socket, name, { get: () => handlers[name], set: fn => { handlers[name] = typeof fn === 'function' ? fn : null; } });
    }
    const internal = {
      _event(event) {
        if (event.type === 'open') { state = 1; fire('open', {}); }
        else if (event.type === 'message') fire('message', { data: event.data, binary: !!event.binary });
        else if (event.type === 'error') fire('error', { message: event.message || 'socket error' });
        else if (event.type === 'close') { state = 3; sockets.delete(id); fire('close', { code: event.code, reason: event.reason || '' }); }
      },
    };
    Promise.resolve(bridge.socketOpen(String(url))).then(result => {
      try { id = unwrap(result).id; }
      catch (err) { state = 3; fire('error', { message: err.message }); fire('close', { code: 1006, reason: err.message }); return; }
      sockets.set(id, internal);
      if (state === 2) bridge.socketClose(id, 1000, '').catch(() => {});
    }, err => { state = 3; fire('error', { message: String(err && err.message || err) }); });
    return socket;
  }

  // ------------------------------------------------------------ storage
  // The mod's own saved data, kept by the app (mod-storage.js): JSON values,
  // keys of 1 to 128 characters, 256 KB per mod. Every call is async.
  const noStorage = () => new Error('the app has no bridge for this mod yet; restart the app to use storage');
  const storageKey = key => {
    if (typeof key !== 'string' || !key.length || key.length > 128) throw new TypeError('a storage key is text of 1 to 128 characters');
    return key;
  };
  async function storageOp(op, key, value) {
    if (!bridge || typeof bridge.storage !== 'function') throw noStorage();
    let json;
    if (op === 'set') {
      try { json = JSON.stringify(value); } catch (err) { throw new TypeError('the value must be JSON: ' + (err && err.message)); }
      if (json === undefined) throw new TypeError('the value must be JSON (not undefined or a function)');
    }
    return unwrap(await bridge.storage(op, key, json));
  }
  const storage = freeze({
    async get(key) { const v = await storageOp('get', storageKey(key)); return typeof v === 'string' ? JSON.parse(v) : undefined; },
    async set(key, value) { await storageOp('set', storageKey(key), value); },
    async remove(key) { await storageOp('remove', storageKey(key)); },
    async keys() { const v = await storageOp('keys'); return Array.isArray(v) ? v.slice() : []; },
    async clear() { await storageOp('clear'); },
  });

  // ------------------------------------------------------------ share links
  // What players accepted from share links waits in the app until a listener
  // is here; then the prelude takes it all (it leaves the app's inbox) and
  // hands each item to every listener. The app says when more arrives.
  const noShare = () => new Error(config.share
    ? 'the app has no bridge for this mod yet; restart the app to use share links'
    : 'share links are for Verified mods whose manifest declares "share"');
  const shareListeners = new Set();
  let taking = false;
  let takeAgain = false;
  const freezeDeep = v => { if (v && typeof v === 'object') { for (const k of Object.keys(v)) freezeDeep(v[k]); freeze(v); } return v; };
  async function takeShared() {
    if (!config.share || !bridge || typeof bridge.shareTake !== 'function' || !shareListeners.size) return;
    if (taking) { takeAgain = true; return; }
    taking = true;
    try {
      do {
        takeAgain = false;
        const items = unwrap(await bridge.shareTake());
        for (const item of Array.isArray(items) ? items : []) {
          const given = freeze({ from: typeof item.from === 'string' ? item.from : null, data: freezeDeep(item.data) });
          for (const fn of [...shareListeners]) { try { fn(given); } catch (err) { log('share listener failed:', err); } }
        }
      } while (takeAgain && shareListeners.size);
    } catch (err) { log('shared items not received:', err && err.message || err); }
    finally { taking = false; }
  }
  if (config.share && bridge && typeof bridge.onShare === 'function') {
    try { bridge.onShare(() => { takeShared(); }); } catch {}
  }
  // Messages from the mod's share handler: JSON text, parsed and frozen here.
  const messageListeners = new Set();
  const waitingMessages = [];
  const deliverMessage = json => {
    let value;
    try { value = freezeDeep(JSON.parse(json)); } catch { return; }
    if (!messageListeners.size) { if (waitingMessages.length < 16) waitingMessages.push(value); return; }
    for (const fn of [...messageListeners]) { try { fn(value); } catch (err) { log('share message listener failed:', err); } }
  };
  if (config.share && bridge && typeof bridge.onShareMessage === 'function') {
    try { bridge.onShareMessage(json => { if (typeof json === 'string') deliverMessage(json); }); } catch {}
  }
  async function shareLinkOf(data, copy) {
    if (!config.share || !bridge || typeof bridge.shareLink !== 'function') throw noShare();
    return unwrap(await bridge.shareLink(data, copy));
  }
  const share = freeze({
    onReceive(fn) {
      if (typeof fn !== 'function') throw new TypeError('onReceive takes a function');
      if (!config.share) throw noShare();
      shareListeners.add(fn);
      Promise.resolve().then(takeShared);
      return () => { shareListeners.delete(fn); };
    },
    onMessage(fn) {
      if (typeof fn !== 'function') throw new TypeError('onMessage takes a function');
      if (!config.share) throw noShare();
      messageListeners.add(fn);
      const waiting = waitingMessages.splice(0);
      if (waiting.length) Promise.resolve().then(() => { for (const v of waiting) for (const f of [...messageListeners]) { try { f(v); } catch (err) { log('share message listener failed:', err); } } });
      return () => { messageListeners.delete(fn); };
    },
    async link(data) { return String(await shareLinkOf(data, false)); },
    async copyLink(data) { await shareLinkOf(data, true); },
  });

  // ------------------------------------------------------------ worker
  function startWorker() {
    if (!config.hasWorker) throw new Error('this mod has no worker (manifest "worker")');
    const url = createObjectURL(new RealBlob([config.workerPrelude + '\n;' + config.workerSource + '\n'], { type: 'text/javascript' }));
    let worker;
    try { worker = new RealWorker(url, { name: 'asciimod-' + config.id }); }
    finally { setTimeout(() => revokeObjectURL(url), 10000); }
    const channel = new RealMessageChannel();
    const port = channel.port1;
    const workerSockets = new Map();
    port.onmessage = async event => {
      const m = event.data;
      if (!m || typeof m !== 'object') return;
      if (m.op === 'fetch') {
        try { port.postMessage({ reply: m.id, value: await netFetch(m.url, m.init) }); }
        catch (err) { port.postMessage({ reply: m.id, error: String(err && err.message || err) }); }
      } else if (m.op === 'socket') {
        let s;
        try { s = netSocket(m.url); }
        catch (err) { port.postMessage({ socket: m.id, type: 'error', message: err.message }); port.postMessage({ socket: m.id, type: 'close', code: 1006, reason: err.message }); return; }
        workerSockets.set(m.id, s);
        s.onopen = () => port.postMessage({ socket: m.id, type: 'open' });
        s.onmessage = e => port.postMessage({ socket: m.id, type: 'message', data: e.data, binary: e.binary });
        s.onerror = e => port.postMessage({ socket: m.id, type: 'error', message: e.message });
        s.onclose = e => { workerSockets.delete(m.id); port.postMessage({ socket: m.id, type: 'close', code: e.code, reason: e.reason }); };
      } else if (m.op === 'send') {
        const s = workerSockets.get(m.socket);
        try { if (!s) throw new Error('no such socket'); s.send(m.data); }
        catch (err) { port.postMessage({ socket: m.socket, type: 'error', message: err.message }); }
      } else if (m.op === 'close') {
        const s = workerSockets.get(m.socket);
        if (s) s.close(m.code, m.reason);
      } else if (m.op === 'storage') {
        try {
          const fn = storage[m.method];
          if (typeof fn !== 'function') throw new Error('no such storage call');
          port.postMessage({ reply: m.id, value: await fn(...(Array.isArray(m.args) ? m.args : [])) });
        } catch (err) { port.postMessage({ reply: m.id, error: String(err && err.message || err) }); }
      }
    };
    worker.postMessage({ __asciimodInit: true }, [channel.port2]);
    return worker;
  }

  // ------------------------------------------------------------ panel
  function panel() {
    const host = doc.createElement('div');
    host.setAttribute('data-asciimod', config.id);
    host.style.cssText = 'all: initial; position: fixed; left: 0; top: 0; width: 0; height: 0; z-index: 2147483000;';
    const shadow = host.attachShadow({ mode: 'closed' });
    root.appendChild(host);
    return shadow;
  }

  const api = freeze({
    id: config.id,
    signed: !!config.signed,
    state: freeze({
      get: () => snapshot(),
      subscribe(fn) {
        if (typeof fn !== 'function') throw new TypeError('subscribe takes a function');
        listeners.add(fn);
        follow();
        return () => { listeners.delete(fn); follow(); };
      },
    }),
    net: freeze({ fetch: netFetch, socket: netSocket }),
    storage,
    share,
    worker: startWorker,
    ui: freeze({ panel }),
  });
  defineProperty(g, 'asciiwraps', { value: api, writable: false, configurable: false, enumerable: false });
  // The mod's main script calls this once.
  defineProperty(g, '__asciimodRun', {
    configurable: true,
    value: fn => {
      try { delete g.__asciimodRun; } catch {}
      try { fn.call(undefined, api); }
      catch (err) { console.error('[asciimod ' + config.id + '] failed to start:', err); }
      return true;
    },
  });
  return true;
}

// Runs first in the mod's worker. Must not use anything from this file's scope.
function workerPrelude() {
  'use strict';
  const g = self;
  const defineProperty = Object.defineProperty;
  let port = null;
  const queue = [];
  const pending = new Map();
  const sockets = new Map();
  let next = 1;
  const post = m => { if (port) port.postMessage(m); else queue.push(m); };

  const onInit = event => {
    const d = event.data;
    if (port || !d || d.__asciimodInit !== true || !event.ports || !event.ports[0]) return;
    event.stopImmediatePropagation();
    port = event.ports[0];
    port.onmessage = e => {
      const m = e.data || {};
      if (m.reply !== undefined) {
        const p = pending.get(m.reply);
        if (!p) return;
        pending.delete(m.reply);
        if (m.error) p.reject(new Error(m.error)); else p.resolve(m.value);
      } else if (m.socket !== undefined) {
        const s = sockets.get(m.socket);
        if (s) s._event(m);
      }
    };
    for (const m of queue.splice(0)) port.postMessage(m);
    g.removeEventListener('message', onInit);
  };
  g.addEventListener('message', onInit);

  const blocked = name => function () {
    throw new TypeError(name + ' is not available to script mods; use asciiwraps.net (signed mods only).');
  };
  for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'importScripts', 'WebTransport',
    'Worker', 'SharedWorker', 'RTCPeerConnection']) {
    if (!(name in g)) continue;
    try { defineProperty(g, name, { value: blocked(name), writable: false, configurable: false }); }
    catch { try { g[name] = blocked(name); } catch {} }
  }
  if (g.Cache) for (const m of ['add', 'addAll']) { try { defineProperty(g.Cache.prototype, m, { value: blocked('Cache.' + m), writable: false, configurable: false }); } catch {} }

  const netFetch = (url, init) => new Promise((resolve, reject) => {
    const id = next++;
    pending.set(id, { resolve, reject });
    const i = init && typeof init === 'object' ? init : {};
    post({ op: 'fetch', id, url: String(url), init: { method: i.method, headers: i.headers ? { ...i.headers } : undefined, body: i.body === undefined || i.body === null ? undefined : String(i.body) } });
  });
  const netSocket = url => {
    const id = next++;
    const handlers = { onopen: null, onmessage: null, onclose: null, onerror: null };
    let state = 0;
    const fire = (name, event) => { const fn = handlers['on' + name]; if (typeof fn === 'function') fn(event); };
    const socket = {
      get readyState() { return state; },
      send(data) { if (state !== 1) throw new Error('the socket is not open'); post({ op: 'send', socket: id, data: String(data) }); },
      close(code, reason) { if (state >= 2) return; state = 2; post({ op: 'close', socket: id, code, reason }); },
    };
    for (const name of Object.keys(handlers)) {
      defineProperty(socket, name, { get: () => handlers[name], set: fn => { handlers[name] = typeof fn === 'function' ? fn : null; } });
    }
    sockets.set(id, {
      _event(m) {
        if (m.type === 'open') { state = 1; fire('open', {}); }
        else if (m.type === 'message') fire('message', { data: m.data, binary: !!m.binary });
        else if (m.type === 'error') fire('error', { message: m.message });
        else if (m.type === 'close') { state = 3; sockets.delete(id); fire('close', { code: m.code, reason: m.reason }); }
      },
    });
    post({ op: 'socket', id, url: String(url) });
    return socket;
  };
  // The same storage as the mod's main script, through its world.
  const storageCall = (method, args) => new Promise((resolve, reject) => {
    const id = next++;
    pending.set(id, { resolve, reject });
    post({ op: 'storage', id, method, args });
  });
  const storage = Object.freeze({
    get: key => storageCall('get', [key]),
    set: (key, value) => storageCall('set', [key, value]),
    remove: key => storageCall('remove', [key]),
    keys: () => storageCall('keys', []),
    clear: () => storageCall('clear', []),
  });
  defineProperty(g, 'asciiwraps', {
    value: Object.freeze({ worker: true, net: Object.freeze({ fetch: netFetch, socket: netSocket }), storage }),
    writable: false, configurable: false, enumerable: false,
  });
}

// The two scripts for one mod: [prelude, main].
function build({ id, name, signed, share = false, main, worker }) {
  const config = {
    id, name, signed: !!signed, share: !!share,
    hasWorker: typeof worker === 'string',
    workerSource: typeof worker === 'string' ? worker : '',
    workerPrelude: '(' + workerPrelude.toString() + ')();',
  };
  const first = '(' + prelude.toString() + ')(' + JSON.stringify(config) + ');';
  const second = '(globalThis.__asciimodRun || function () { console.warn("[asciimod ' + id + '] already running; reload the game to start it again"); })'
    + '(function (asciiwraps) {\n' + main + '\n});';
  return [first, second];
}

module.exports = { build, prelude, workerPrelude };
