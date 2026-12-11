'use strict';
/* far-terrain buildings: the app half (far-terrain 1.5.0; the page half is
   builtin-mods/far-terrain/page.js, the format BUILDINGS.md there).

   The telescope's far land shows the players' buildings of other regions,
   from the Asciilands wiki's map feed (https://wiki.asciilands.io/api/map,
   one realm a request, about 2.6 MB compressed, new data about hourly).
   Script mods have no network and page scripts must not reach the wiki, so
   the app fetches it here, for the far-terrain mod only: this is not a
   capability any other mod can use.

   - Which realm: the game page's own (window.BROWSERLANDS_RUNTIME.realm).
     page.js asks for asciiwraps-theme://mod/far-terrain/buildings/<realm>.bin
     (mods.js serveModData -> request()); that request names the realm. The
     last realm asked for is kept (state.json) for the next start.
   - When: once at start if the realm's last good check is older than an
     hour, then at most once an hour while the app runs (one timer). A
     check sends ?since=<recordedAt> of the cached feed; 204 means nothing
     new. After a failure (network, HTTP error, a feed that does not bake)
     the wait doubles: 1, 2, 4, then 8 hours. Never while far-terrain's game
     code is not running (off, or not Verified).
   - The request: a plain generic User-Agent, no cookies, nothing about the
     player (Node's fetch: no session, no cookie jar).
   - Cache (userData\far-buildings\): <realm>.json.br (the feed, brotli),
     <realm>.ftb (baked, FTB1), state.json. Offline, or the wiki failing: the
     cache is served. No cache: nothing is served (no buildings).
   - Bake: in a worker thread (far-buildings-bake.js), never on the main
     thread. A cache baked by another bake version or from other tiles is
     baked again from the cached feed, without a download.
   - Torches (far-terrain 1.7.0; BUILDINGS.md, Torches): the bake predicts
     which torches are lit. For that the app also fetches the wiki's towns
     feed (https://wiki.asciilands.io/api/towns, all realms in one, about
     32 KB compressed) inside a map check, after the map answered (200 or
     204), when the cached copy is older than its max-age: so never more often
     than the map feed. Same User-Agent, no cookies, its own back-off (1, 2, 4,
     8 h) after failures. Cached as towns.json; offline or failing, that copy
     is used; with none the wire model has no halls. The first-seen record of
     each realm's torches, torches-<realm>.json, is folded with every feed
     the worker bakes (trackTorches) and kept across restarts; a gap with the
     app off is handled by the record itself (FORMULA.md). The lights are lit
     for the bake's time (litAt), so a 204 still bakes again from the cached
     feed when the towns changed or the lights are an hour old (young torches
     burn out). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const URL_BASE = 'https://wiki.asciilands.io/api/map?realm=';
const TOWNS_URL = 'https://wiki.asciilands.io/api/towns';
const MAX_TOWNS = 8 * 1024 * 1024;
const USER_AGENT = 'Mozilla/5.0 (compatible; far-terrain)';
const HOUR = 3600 * 1000;
const MAX_WAIT = 8 * HOUR;
const START_DELAY = 15 * 1000;        // after start, let the game load first
const MAX_BODY = 64 * 1024 * 1024;
const REALM = /^[a-z]{2,8}$/;

// The wait after the last attempt: an hour, doubled for each failure in a row, at most 8 hours.
const waitAfter = failures => Math.min(MAX_WAIT, HOUR * 2 ** Math.max(0, failures - 1));
// When a realm's next check may run (ms since the epoch).
function dueAt(rec) {
  if (!rec) return 0;
  return Math.max((rec.attemptAt || 0) + (rec.attemptAt ? waitAfter(rec.failures || 0) : 0), (rec.okAt || 0) + (rec.okAt ? HOUR : 0));
}

// The max-age of a response (ms), 0 if none.
function maxAgeOf(res) {
  const cc = String(res && res.headers && res.headers.get && res.headers.get('cache-control') || '');
  const m = /(?:^|[,\s])max-age\s*=\s*(\d+)/i.exec(cc);
  return m ? Math.min(7 * 24 * HOUR, Number(m[1]) * 1000) : 0;
}
// Whether the towns feed may be fetched (inside a map check): its copy older than its max-age, and not within the
// back-off after a failure.
function townsDue(T, t) {
  if (!T) return true;
  if (T.failures && t < (T.attemptAt || 0) + waitAfter(T.failures)) return false;
  return !T.okAt || t >= T.okAt + (T.maxAge || 0);
}
// A short fingerprint of one realm's towns (a re-bake when they change).
function townsKeyOf(towns, realm) {
  return towns && Array.isArray(towns[realm]) ? crypto.createHash('sha1').update(JSON.stringify([towns.f, towns[realm]])).digest('hex').slice(0, 16) : '';
}

// options: dir (cache folder), runs() (far-terrain's game code runs), tiles() -> { index: Buffer, file(name) -> Buffer|null } | null,
// and for the tests: fetch, now, setTimer, clearTimer, bake (async ({ body | raw, index, tiles, towns, record, now }) -> { bytes, raw?, recordedAt, realm, stats, record? }), log.
function create(options) {
  const o = options;
  const now = o.now || Date.now;
  const setTimer = o.setTimer || ((fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); return t; });
  const clearTimer = o.clearTimer || clearTimeout;
  const doFetch = o.fetch || ((...a) => fetch(...a));
  const log = o.log || ((...a) => console.log('far-buildings:', ...a));
  const bake = o.bake || workerBake;
  let state = { realm: '', realms: {}, towns: null };
  let timer = null, timerAt = 0, busy = false, started = false;
  const served = new Map();     // realm -> { bytes, etag } | null (nothing usable)
  const stats = { checks: 0, fetched: 0, notModified: 0, failed: 0, baked: 0, rebaked: 0, served: 0, lastError: '', lastBake: null,
    townsFetched: 0, townsFailed: 0, townsError: '' };

  const file = name => path.join(o.dir, name);
  function load() {
    try {
      const s = JSON.parse(fs.readFileSync(file('state.json'), 'utf8'));
      if (s && typeof s === 'object') state = { realm: REALM.test(s.realm) ? s.realm : '', realms: s.realms && typeof s.realms === 'object' ? s.realms : {}, towns: s.towns && typeof s.towns === 'object' ? s.towns : null };
    } catch {}
  }
  function save() {
    try { fs.mkdirSync(o.dir, { recursive: true }); writeAtomic(file('state.json'), JSON.stringify(state, null, 1)); } catch (err) { log('state not saved:', err.message); }
  }
  function writeAtomic(target, bytes) {
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, target);
  }
  const rec = realm => (state.realms[realm] = state.realms[realm] || { recordedAt: 0, okAt: 0, attemptAt: 0, failures: 0, bakeVersion: 0, tiles: '', litAt: 0, townsKey: '' });
  const readOr = name => { try { return fs.readFileSync(file(name)); } catch { return null; } };
  // The cached towns feed (Buffer of its JSON, and parsed) or nulls.
  function townsCache() {
    const bytes = readOr('towns.json');
    if (!bytes) return { bytes: null, towns: null };
    try { return { bytes, towns: JSON.parse(bytes.toString('utf8')) }; } catch { return { bytes: null, towns: null }; }
  }
  // The inputs of a bake besides the feed: towns, the realm's first-seen record, the time.
  function torchInputs(realm) {
    const tc = townsCache();
    return { towns: tc.bytes, record: readOr('torches-' + realm + '.json'), now: now(), townsKey: townsKeyOf(tc.towns, realm) };
  }
  // After a bake: its record (torches-<realm>.json) and what the lights were made from.
  function keepTorches(realm, r, res, inp) {
    if (typeof res.record === 'string') { try { writeAtomic(file('torches-' + realm + '.json'), res.record); } catch (err) { log('torch record not saved:', err.message); } }
    r.litAt = inp.now; r.townsKey = inp.townsKey;
  }

  // The tiles' fingerprint (index.json): a bake from other tiles is baked again.
  function tilesKey(t) { return t && t.index ? crypto.createHash('sha1').update(t.index).digest('hex').slice(0, 16) : ''; }
  function tileSet() {
    const t = o.tiles ? o.tiles() : null;
    if (!t || !t.index) return null;
    let index;
    try { index = JSON.parse(Buffer.from(t.index).toString('utf8')); } catch { return null; }
    const tiles = {};
    for (const [id, e] of Object.entries(index.regions || {})) {
      if (e && e.sea) continue;
      const b = t.file(id + '.bin');
      if (b) tiles[id + '.bin'] = b;
    }
    return { index: t.index, tiles, key: tilesKey(t) };
  }
  const bakeVersion = () => require('./far-buildings-bake.js').BAKE_VERSION;

  // The baked file for a realm, from memory or disk; null if none (or it needs baking again).
  function cached(realm) {
    if (served.has(realm)) return served.get(realm);
    let out = null;
    const r = state.realms[realm];
    try {
      const bytes = fs.readFileSync(file(realm + '.ftb'));
      if (r && r.bakeVersion === bakeVersion()) out = { bytes, etag: '"' + r.recordedAt + '-' + r.bakeVersion + '-' + r.tiles + '-' + (r.litAt || 0) + '"', recordedAt: r.recordedAt };
    } catch {}
    served.set(realm, out);
    return out;
  }

  // From the protocol handler: the page wants this realm's buildings. Returns { bytes, etag } or null.
  function request(realm) {
    if (!REALM.test(String(realm)) || !o.runs()) return null;
    if (state.realm !== realm) { state.realm = realm; save(); }
    schedule();
    const c = cached(realm);
    if (c) stats.served++;
    return c;
  }

  function schedule() {
    if (!started || !state.realm) return;
    const realm = state.realm, r = state.realms[realm];
    let at = dueAt(r);
    // A stale bake (other bake version or tiles) with the feed on disk: bake again now, no download.
    const t = now();
    if (r && r.recordedAt && (r.bakeVersion !== bakeVersion() || (r.tiles && o.tiles && r.tiles !== currentTilesKey())) && fs.existsSync(file(realm + '.json.br'))) at = t;
    const wait = Math.max(at - t, 0);
    if (timer && timerAt <= t + wait) return;
    if (timer) clearTimer(timer);
    timerAt = t + wait;
    timer = setTimer(() => { timer = null; timerAt = 0; run().catch(err => log('check failed:', err && err.message || err)); }, wait);
  }
  let tilesKeyMemo = null;
  function currentTilesKey() {
    if (tilesKeyMemo === null) { const t = o.tiles ? o.tiles() : null; tilesKeyMemo = tilesKey(t); }
    return tilesKeyMemo;
  }

  async function run() {
    if (busy) return;
    const realm = state.realm;
    if (!realm || !o.runs()) { if (started) { timerAt = now() + HOUR; timer = setTimer(() => { timer = null; timerAt = 0; run().catch(() => {}); }, HOUR); } return; }
    busy = true;
    try {
      const r = rec(realm);
      const stale = r.recordedAt && (r.bakeVersion !== bakeVersion() || (r.tiles && r.tiles !== currentTilesKey()));
      if (stale && fs.existsSync(file(realm + '.json.br'))) { await rebake(realm); return; }
      if (now() < dueAt(r)) return;
      await check(realm);
    } finally {
      busy = false;
      schedule();
    }
  }

  async function rebake(realm) {
    const r = rec(realm), set = tileSet();
    if (!set) return;
    try {
      const raw = fs.readFileSync(file(realm + '.json.br'));
      const inp = torchInputs(realm);
      const res = await bake({ raw, index: set.index, tiles: set.tiles, towns: inp.towns, record: inp.record, now: inp.now });
      writeAtomic(file(realm + '.ftb'), Buffer.from(res.bytes));
      Object.assign(r, { bakeVersion: bakeVersion(), tiles: set.key });
      keepTorches(realm, r, res, inp);
      stats.rebaked++; stats.lastBake = res.stats || null;
      served.delete(realm);
      save();
    } catch (err) {
      stats.lastError = 'rebake: ' + (err && err.message || err);
      // The cached feed does not bake: drop it, so the next check downloads the whole feed.
      try { fs.unlinkSync(file(realm + '.json.br')); } catch {}
      r.recordedAt = 0; save();
    }
  }

  // One request to the wiki for the realm; bakes a new feed.
  async function check(realm) {
    const r = rec(realm), t = now();
    r.attemptAt = t; stats.checks++;
    const hasCache = r.recordedAt > 0 && !!cached(realm) && fs.existsSync(file(realm + '.json.br'));
    const url = URL_BASE + encodeURIComponent(realm) + (hasCache ? '&since=' + encodeURIComponent(String(r.recordedAt)) : '');
    const fail = msg => { r.failures = (r.failures || 0) + 1; stats.failed++; stats.lastError = msg; log(`${realm}: ${msg} (next try in ${Math.round(waitAfter(r.failures) / 60000)} min)`); save(); };
    let res;
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const abort = ac ? setTimer(() => ac.abort(), 120 * 1000) : null;
    try {
      res = await doFetch(url, { method: 'GET', credentials: 'omit', redirect: 'follow', signal: ac ? ac.signal : undefined,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Accept-Encoding': 'br, gzip' } });
      if (res.status === 204) {
        if (abort) clearTimer(abort);
        r.okAt = now(); r.failures = 0; stats.notModified++; save();
        // Nothing new on the map; the lights still change with the towns and the hours (young torches burn out).
        await checkTowns();
        const k = torchInputs(realm).townsKey;
        if ((k !== (r.townsKey || '') || now() - (r.litAt || 0) >= HOUR) && fs.existsSync(file(realm + '.json.br'))) await rebake(realm);
        return;
      }
      if (res.status !== 200) { if (abort) clearTimer(abort); fail('HTTP ' + res.status); return; }
      const len = Number(res.headers && res.headers.get && res.headers.get('content-length'));
      if (len > MAX_BODY) { if (abort) clearTimer(abort); fail('feed too large'); return; }
      const body = Buffer.from(await res.arrayBuffer());
      if (abort) clearTimer(abort);
      if (body.length > MAX_BODY) { fail('feed too large'); return; }
      const set = tileSet();
      if (!set) { fail('no tiles'); return; }
      await checkTowns();
      const inp = torchInputs(realm);
      const out = await bake({ body, index: set.index, tiles: set.tiles, towns: inp.towns, record: inp.record, now: inp.now });
      if (out.realm && out.realm !== realm) { fail('feed for another realm'); return; }
      fs.mkdirSync(o.dir, { recursive: true });
      writeAtomic(file(realm + '.ftb'), Buffer.from(out.bytes));
      if (out.raw) writeAtomic(file(realm + '.json.br'), Buffer.from(out.raw));
      Object.assign(r, { recordedAt: out.recordedAt || 0, okAt: now(), failures: 0, bakeVersion: bakeVersion(), tiles: set.key });
      keepTorches(realm, r, out, inp);
      stats.fetched++; stats.baked++; stats.lastBake = out.stats || null;
      served.delete(realm);
      log(`${realm}: buildings of ${new Date(out.recordedAt || 0).toISOString()} baked` + (out.stats ? ` (${out.stats.runs} runs, ${out.stats.torchLights} torches lit, ${out.stats.bytes} bytes, ${out.stats.ms} ms)` : ''));
      save();
    } catch (err) {
      if (abort) clearTimer(abort);
      fail(String(err && err.message || err));
    }
  }

  // The towns feed (all realms), inside a map check that got an answer: when its copy is older than its max-age and not
  // backing off. Failures keep the old copy.
  async function checkTowns() {
    const t = now();
    if (!townsDue(state.towns, t)) return;
    const T = state.towns = Object.assign({ okAt: 0, attemptAt: 0, failures: 0, maxAge: 0 }, state.towns);
    T.attemptAt = t;
    const fail = msg => { T.failures = (T.failures || 0) + 1; stats.townsFailed++; stats.townsError = msg; log(`towns: ${msg} (next try in ${Math.round(waitAfter(T.failures) / 60000)} min)`); save(); };
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const abort = ac ? setTimer(() => ac.abort(), 60 * 1000) : null;
    try {
      const res = await doFetch(TOWNS_URL, { method: 'GET', credentials: 'omit', redirect: 'follow', signal: ac ? ac.signal : undefined,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Accept-Encoding': 'br, gzip' } });
      if (res.status !== 200) { fail('HTTP ' + res.status); return; }
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length > MAX_TOWNS) { fail('towns too large'); return; }
      let towns = null;
      try { towns = JSON.parse(body.toString('utf8')); } catch {}
      if (!towns || !Array.isArray(towns.f) || !['zone', 'x', 'y', 'residents'].every(k => towns.f.includes(k))) { fail('not a towns feed'); return; }
      fs.mkdirSync(o.dir, { recursive: true });
      writeAtomic(file('towns.json'), body);
      Object.assign(T, { okAt: now(), failures: 0, maxAge: maxAgeOf(res) });
      stats.townsFetched++;
      save();
    } catch (err) {
      fail(String(err && err.message || err));
    } finally { if (abort) clearTimer(abort); }
  }

  function start() {
    if (started) return;
    started = true;
    load();
    // Once at start (if due), a little after the game starts loading.
    if (state.realm) {
      const due = dueAt(state.realms[state.realm]);
      timerAt = Math.max(due, now() + START_DELAY);
      timer = setTimer(() => { timer = null; timerAt = 0; run().catch(err => log('check failed:', err && err.message || err)); }, timerAt - now());
    }
  }
  function stop() { started = false; if (timer) clearTimer(timer); timer = null; timerAt = 0; if (worker) { try { worker.terminate(); } catch {} worker = null; } }

  // The bake, in a worker thread (the bake module's own source, so it also runs from the app archive).
  let worker = null, jobs = 0;
  const waiting = new Map();
  function workerBake(job) {
    if (!worker) {
      const { Worker } = require('worker_threads');
      const src = fs.readFileSync(path.join(__dirname, 'far-buildings-bake.js'), 'utf8');
      worker = new Worker(`(function (module, exports) {\n${src}\n;module.exports.workerMain();\n})({ exports: {} }, {});`, { eval: true });
      worker.unref();
      worker.on('message', m => { const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id); if (m.ok) w.resolve(m); else w.reject(new Error(m.error)); });
      worker.on('error', err => { for (const w of waiting.values()) w.reject(err); waiting.clear(); worker = null; });
      worker.on('exit', () => { for (const w of waiting.values()) w.reject(new Error('bake worker stopped')); waiting.clear(); worker = null; });
    }
    const id = ++jobs;
    const ab = b => { const u = new Uint8Array(b.length); u.set(b); return u.buffer; };
    const tiles = {};
    for (const [k, v] of Object.entries(job.tiles)) tiles[k] = ab(v);
    const msg = { id, body: job.body ? ab(job.body) : null, raw: job.raw ? ab(job.raw) : null, index: ab(job.index), tiles,
      towns: job.towns ? ab(job.towns) : null, record: job.record ? ab(job.record) : null, now: job.now || 0 };
    const moved = [msg.index, msg.body, msg.raw, msg.towns, msg.record].filter(Boolean);
    return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); worker.postMessage(msg, [...moved, ...Object.values(tiles)]); });
  }

  return { start, stop, request, stats, state: () => state, _run: run, _check: check };
}

module.exports = { create, dueAt, waitAfter, townsDue, maxAgeOf, townsKeyOf, HOUR, URL_BASE, TOWNS_URL, USER_AGENT, REALM };
