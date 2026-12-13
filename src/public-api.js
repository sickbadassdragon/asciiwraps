'use strict';
/* The game's public API, the one part of the game's own site a mod may
   reach, signed or not: GET https://asciilands.io/api/v1/public/<...>.
   Everything else on asciilands.io stays closed to mods (mod-policy.js
   forbiddenHost), and an unsigned mod still has no other network access.

   The broker (mod-broker.js) sends these requests on its own cookie-less
   session, so the player's game login never goes with them. This file is
   kept free of Electron so plain node can test it (scripts/public-api-tests.js).

   The address (checkPublicApi), refused at the first thing that fails:
     - text, at most 2048 characters, with no backslash, no ".." and no
       encoded "/", "\" or "." (%2f, %5c, %2e) anywhere, so no spelling of a
       path can climb out of /api/v1/public/
     - parses; https:; host exactly asciilands.io (no subdomain, no port,
       no user name or password)
     - the path starts with /api/v1/public/ and names something after it
   The fragment is dropped; the query is kept (it is part of the cache key).

   Requests (create().get):
     - GET only, no body, no headers but Accept; no redirects followed
     - answers up to 2 MB
     - a shared cache: an answer is kept 15 s by its full URL, and any mod
       asking for the same URL in that time gets the cached answer; a
       request already on its way is shared the same way
     - each mod may make 3 requests that are not answered from the cache
       (or a shared one on its way) in any 5 s; the 4th is refused, with
       how long to wait
     - the cache holds at most 64 MB in all; the oldest answers go first */

const HOST = 'asciilands.io';
const PREFIX = '/api/v1/public/';
const LIMITS = {
  url: 2048, response: 2 * 1024 * 1024, cacheBytes: 64 * 1024 * 1024,
  ttlMs: 15000, windowMs: 5000, perWindow: 3,
};

// Whether urlText is an address of the public API. Returns { ok: true, url,
// key } (key: the URL the cache keeps it under) or { ok: false, reason }.
function checkPublicApi(urlText) {
  if (typeof urlText !== 'string' || !urlText || urlText.length > LIMITS.url) return { ok: false, reason: `the URL must be text, at most ${LIMITS.url} characters` };
  if (/\\|\.\.|%2f|%5c|%2e/i.test(urlText)) return { ok: false, reason: 'the public API path may not contain "..", a backslash or an encoded "/", "\\" or "."' };
  let u;
  try { u = new URL(urlText); } catch { return { ok: false, reason: 'the URL does not parse' }; }
  if (u.protocol !== 'https:') return { ok: false, reason: 'the public API is only reachable over https://' };
  if (u.username || u.password) return { ok: false, reason: 'URLs with a user name or password are refused' };
  if (u.hostname.toLowerCase() !== HOST || u.port !== '') return { ok: false, reason: `only https://${HOST}${PREFIX} is reachable on the game's site` };
  if (!u.pathname.startsWith(PREFIX) || u.pathname.length === PREFIX.length) return { ok: false, reason: `only endpoints under https://${HOST}${PREFIX} are reachable` };
  u.hash = '';
  return { ok: true, url: u, key: u.href };
}
// Cheap test the broker uses to pick this route: any URL naming asciilands.io's /api/.
const isPublicApiAddress = urlText => {
  try { const u = new URL(String(urlText)); return u.hostname.toLowerCase() === HOST && u.pathname.toLowerCase().startsWith('/api/'); }
  catch { return false; }
};

// request(url) -> Promise<{ status, statusText, headers, text }> does the
// real GET (the broker's, with no redirects followed); now() -> ms.
function create({ request, now = () => Date.now() }) {
  const cache = new Map();          // key -> { at, value, bytes }, oldest first
  const pending = new Map();        // key -> Promise of the answer
  const recent = new Map();         // mod id -> [times of its requests that went out]
  let bytes = 0;
  const stats = { hits: 0, shared: 0, sent: 0, limited: 0, failed: 0 };

  const fresh = entry => entry && now() - entry.at < LIMITS.ttlMs;
  function drop(key) {
    const e = cache.get(key);
    if (e) { bytes -= e.bytes; cache.delete(key); }
  }
  function keep(key, value) {
    drop(key);
    const size = Buffer.byteLength(value.text || '') + 512;
    for (const [k, e] of cache) if (!fresh(e)) drop(k);
    while (bytes + size > LIMITS.cacheBytes && cache.size) drop(cache.keys().next().value);
    cache.set(key, { at: now(), value, bytes: size });
    bytes += size;
  }
  // The 3-in-5-s rule for one mod: null when it may send now, else the wait in ms.
  function waitFor(modId) {
    const t = now();
    const list = (recent.get(modId) || []).filter(at => t - at < LIMITS.windowMs);
    recent.set(modId, list);
    return list.length < LIMITS.perWindow ? null : LIMITS.windowMs - (t - list[0]);
  }

  // Returns { value } or { error }.
  async function get(modId, urlText, init = {}) {
    const method = String(init.method || 'GET').toUpperCase();
    if (method !== 'GET') return { error: 'the public API takes GET requests only' };
    if (init.body !== undefined && init.body !== null) return { error: 'the public API takes no request body' };
    const check = checkPublicApi(urlText);
    if (!check.ok) return { error: check.reason };
    const key = check.key;
    const hit = cache.get(key);
    if (fresh(hit)) { stats.hits++; return { value: { ...hit.value, url: key, cached: true } }; }
    if (pending.has(key)) {
      stats.shared++;
      try { return { value: { ...(await pending.get(key)), url: key, cached: true } }; }
      catch (err) { return { error: `the request failed: ${err && err.message || err}` }; }
    }
    const wait = waitFor(modId);
    if (wait !== null) {
      stats.limited++;
      return { error: `at most ${LIMITS.perWindow} public API requests every ${LIMITS.windowMs / 1000} seconds that are not in the cache; try again in ${Math.ceil(wait / 100) / 10} s` };
    }
    recent.get(modId).push(now());
    stats.sent++;
    const job = (async () => {
      const answer = await request(check.url.href);
      if (answer.redirect) throw new Error('the public API answered with a redirect, which is not followed');
      if (Buffer.byteLength(answer.text || '') > LIMITS.response) throw new Error(`the answer is larger than ${LIMITS.response / 1048576} MB`);
      const value = { status: answer.status, statusText: answer.statusText || '', headers: { ...(answer.headers || {}) }, text: answer.text || '' };
      keep(key, value);
      return value;
    })();
    pending.set(key, job);
    try { return { value: { ...(await job), url: key, cached: false } }; }
    catch (err) { stats.failed++; return { error: `the request failed: ${err && err.message || err}` }; }
    finally { pending.delete(key); }
  }
  return { get, stats: () => ({ ...stats, entries: cache.size, bytes }) };
}

module.exports = { HOST, PREFIX, LIMITS, checkPublicApi, isPublicApiAddress, create };
