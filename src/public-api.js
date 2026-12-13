'use strict';
/* The game's public API, the one part of the game's servers a mod may
   reach, signed or not: GET https://<host>/v1/public/<...> on one of three
   hosts, one per region (the game's own list, https://asciilands.io/api):
     api.asciilands.io      Europe
     api-na.asciilands.io   North America
     api-ap.asciilands.io   Asia Pacific
   Everything else on asciilands.io and its other subdomains stays closed to
   mods (mod-policy.js forbiddenHost), a signed mod cannot list these hosts
   in its manifest's network entries either, so this route is the only way
   to them, and an unsigned mod still has no other network access.

   The broker (mod-broker.js) sends these requests on its own cookie-less
   session, so the player's game login never goes with them. This file is
   kept free of Electron so plain node can test it (scripts/public-api-tests.js).

   The address (checkPublicApi), refused at the first thing that fails:
     - text, at most 2048 characters, with no backslash, no ".." and no
       encoded "/", "\" or "." (%2f, %5c, %2e) anywhere, so no spelling of a
       path can climb out of /v1/public/
     - parses; https:; no user name or password; no port
     - the old address (asciilands.io/api/v1/public/...) is refused with a
       message naming the right one; it is never rewritten
     - host exactly one of the three above
     - the path starts with /v1/public/ and names something after it
   The fragment is dropped; the query is kept (it is part of the cache key).

   Requests (create().get):
     - GET only, no body, no headers but Accept; no redirects followed
     - answers up to 2 MB
     - a shared cache keyed by the full URL, host included (the same path
       on api and api-na are two entries, never mixed): any mod asking for
       the same URL while it is fresh gets the cached answer; a request
       already on its way is shared the same way. An answer is kept for its
       Cache-Control max-age (else the body's cache_seconds), at least 15 s
       and at most 60 s; 15 s when it says neither
     - each mod may make 3 requests that are not answered from the cache
       (or a shared one on its way) in any 5 s
     - all mods together may make 8 such requests in any 10 s and 25 in any
       60 s, under the game's own limits (10 per 10 s per IP, 30 a minute
       per network); counted over all three hosts, as the game counts per IP
     - an answer of 429 (too many requests) stops requests to that host
       only, for all mods, for 10 s (or the Retry-After, at most 60 s); it
       is not cached
     - a request refused by a limit or a back-off gets an error, never an
       answer for another URL or host
     - the cache holds at most 64 MB in all; the oldest answers go first */

const HOSTS = Object.freeze({ 'api.asciilands.io': 'Europe', 'api-na.asciilands.io': 'North America', 'api-ap.asciilands.io': 'Asia Pacific' });
const HOST = 'api.asciilands.io';           // the default (Europe), for messages
const PREFIX = '/v1/public/';
const OLD_HOST = /^(www\.)?asciilands\.(io|com)$/;
const LIMITS = {
  url: 2048, response: 2 * 1024 * 1024, cacheBytes: 64 * 1024 * 1024,
  ttlMs: 15000, maxTtlMs: 60000, windowMs: 5000, perWindow: 3,
  global: [{ windowMs: 10000, max: 8 }, { windowMs: 60000, max: 25 }],
  backoffMs: 10000, maxBackoffMs: 60000,
};
const hostList = () => Object.keys(HOSTS).join(', ');

// Whether urlText is an address of the public API. Returns { ok: true, url,
// key } (key: the URL the cache keeps it under) or { ok: false, reason }.
function checkPublicApi(urlText) {
  if (typeof urlText !== 'string' || !urlText || urlText.length > LIMITS.url) return { ok: false, reason: `the URL must be text, at most ${LIMITS.url} characters` };
  if (/\\|\.\.|%2f|%5c|%2e/i.test(urlText)) return { ok: false, reason: 'the public API path may not contain "..", a backslash or an encoded "/", "\\" or "."' };
  let u;
  try { u = new URL(urlText); } catch { return { ok: false, reason: 'the URL does not parse' }; }
  if (u.protocol !== 'https:') return { ok: false, reason: 'the public API is only reachable over https://' };
  if (u.username || u.password) return { ok: false, reason: 'URLs with a user name or password are refused' };
  const host = u.hostname.toLowerCase();
  if (OLD_HOST.test(host) && u.pathname.toLowerCase().startsWith('/api/')) {
    const rest = u.pathname.startsWith('/api/v1/public/') ? u.pathname.slice('/api/v1/public/'.length) + u.search : '<endpoint>';
    return { ok: false, reason: `the game's public API is not at ${host}/api/; use https://${HOST}${PREFIX}${rest} (Europe), or api-na.asciilands.io (North America) or api-ap.asciilands.io (Asia Pacific)` };
  }
  if (!HOSTS[host] || u.port !== '') return { ok: false, reason: `only https://<host>${PREFIX}... is reachable on the game's servers, with <host> one of ${hostList()}` };
  if (!u.pathname.startsWith(PREFIX) || u.pathname.length === PREFIX.length) return { ok: false, reason: `only endpoints under https://${host}${PREFIX} are reachable` };
  u.hash = '';
  return { ok: true, url: u, key: u.href };
}
// Cheap test the broker uses to pick this route: any URL on the three API
// hosts (any path, scheme or port), and any asciilands.io /api/ address (the
// old one), so all of them are refused here with the reason, never sent on.
const isPublicApiAddress = urlText => {
  try {
    const u = new URL(String(urlText));
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    return !!HOSTS[host] || (OLD_HOST.test(host) && u.pathname.toLowerCase().startsWith('/api/'));
  } catch { return false; }
};

// How long to keep an answer: Cache-Control max-age (else the body's
// cache_seconds), within 15..60 s.
function ttlFor(value) {
  let seconds = null;
  const cc = String(value.headers && value.headers['cache-control'] || '');
  const m = /(?:^|[,\s])max-age\s*=\s*"?(\d+)/i.exec(cc);
  if (m) seconds = Number(m[1]);
  else {
    try { const body = JSON.parse(value.text); if (body && Number.isFinite(body.cache_seconds)) seconds = body.cache_seconds; } catch {}
  }
  if (seconds === null) return LIMITS.ttlMs;
  return Math.min(LIMITS.maxTtlMs, Math.max(LIMITS.ttlMs, seconds * 1000));
}
// Retry-After in seconds (the date form is ignored), within 10..60 s.
function backoffFor(headers) {
  const n = Number(String(headers && headers['retry-after'] || '').trim());
  return Number.isFinite(n) && n > 0 ? Math.min(LIMITS.maxBackoffMs, Math.max(LIMITS.backoffMs, n * 1000)) : LIMITS.backoffMs;
}

// request(url) -> Promise<{ status, statusText, headers, text }> does the
// real GET (the broker's, with no redirects followed); now() -> ms.
function create({ request, now = () => Date.now() }) {
  const cache = new Map();          // key -> { at, ttl, value, bytes }, oldest first
  const pending = new Map();        // key -> Promise of the answer
  const recent = new Map();         // mod id -> [times of its requests that went out]
  let sentTimes = [];               // times of every request that went out, all mods and hosts
  const backoff = new Map();        // host -> time requests to it may start again
  let bytes = 0;
  const stats = { hits: 0, shared: 0, sent: 0, limited: 0, failed: 0, backedOff: 0 };

  const fresh = entry => entry && now() - entry.at < entry.ttl;
  function drop(key) {
    const e = cache.get(key);
    if (e) { bytes -= e.bytes; cache.delete(key); }
  }
  function keep(key, value) {
    drop(key);
    const size = Buffer.byteLength(value.text || '') + 512;
    for (const [k, e] of cache) if (!fresh(e)) drop(k);
    while (bytes + size > LIMITS.cacheBytes && cache.size) drop(cache.keys().next().value);
    cache.set(key, { at: now(), ttl: ttlFor(value), value, bytes: size });
    bytes += size;
  }
  // The 3-in-5-s rule for one mod: null when it may send now, else the wait in ms.
  function waitFor(modId) {
    const t = now();
    const list = (recent.get(modId) || []).filter(at => t - at < LIMITS.windowMs);
    recent.set(modId, list);
    return list.length < LIMITS.perWindow ? null : LIMITS.windowMs - (t - list[0]);
  }
  // The limits for all mods together: null, or { wait, rule }.
  function globalWait() {
    const t = now();
    const longest = Math.max(...LIMITS.global.map(g => g.windowMs));
    sentTimes = sentTimes.filter(at => t - at < longest);
    for (const g of LIMITS.global) {
      const inWindow = sentTimes.filter(at => t - at < g.windowMs);
      if (inWindow.length >= g.max) return { wait: g.windowMs - (t - inWindow[inWindow.length - g.max]), rule: g };
    }
    return null;
  }
  const seconds = ms => Math.ceil(ms / 100) / 10;
  const errText = err => { const m = String(err && err.message || err); return /\(429\)/.test(m) ? m : `the request failed: ${m}`; };

  // Returns { value } or { error }.
  async function get(modId, urlText, init = {}) {
    const method = String(init.method || 'GET').toUpperCase();
    if (method !== 'GET') return { error: 'the public API takes GET requests only' };
    if (init.body !== undefined && init.body !== null) return { error: 'the public API takes no request body' };
    const check = checkPublicApi(urlText);
    if (!check.ok) return { error: check.reason };
    const key = check.key;
    const host = check.url.hostname.toLowerCase();
    // Only a fresh answer for this exact URL (host included) is ever served.
    const hit = cache.get(key);
    if (fresh(hit)) { stats.hits++; return { value: { ...hit.value, url: key, cached: true } }; }
    if (pending.has(key)) {
      stats.shared++;
      try { return { value: { ...(await pending.get(key)), url: key, cached: true } }; }
      catch (err) { return { error: errText(err) }; }
    }
    const until = backoff.get(host) || 0;
    if (now() < until) {
      stats.backedOff++;
      return { error: `${host} answered "too many requests" (429); no requests go to it for ${seconds(until - now())} s` };
    }
    const wait = waitFor(modId);
    if (wait !== null) {
      stats.limited++;
      return { error: `at most ${LIMITS.perWindow} public API requests every ${LIMITS.windowMs / 1000} seconds that are not in the cache; try again in ${seconds(wait)} s` };
    }
    const shared = globalWait();
    if (shared) {
      stats.limited++;
      return { error: `all mods together may send at most ${shared.rule.max} public API requests every ${shared.rule.windowMs / 1000} seconds that are not in the cache, to stay under the game's own limit; try again in ${seconds(shared.wait)} s` };
    }
    recent.get(modId).push(now());
    sentTimes.push(now());
    stats.sent++;
    const job = (async () => {
      const answer = await request(check.url.href);
      if (answer.redirect) throw new Error('the public API answered with a redirect, which is not followed');
      if (Buffer.byteLength(answer.text || '') > LIMITS.response) throw new Error(`the answer is larger than ${LIMITS.response / 1048576} MB`);
      const value = { status: answer.status, statusText: answer.statusText || '', headers: { ...(answer.headers || {}) }, text: answer.text || '' };
      if (value.status === 429) {
        const ms = backoffFor(value.headers);
        backoff.set(host, Math.max(backoff.get(host) || 0, now() + ms));
        throw new Error(`${host} answered "too many requests" (429); no requests go to it for ${seconds(ms)} s`);
      }
      keep(key, value);
      return value;
    })();
    pending.set(key, job);
    try { return { value: { ...(await job), url: key, cached: false } }; }
    catch (err) { stats.failed++; return { error: errText(err) }; }
    finally { pending.delete(key); }
  }
  return { get, stats: () => ({ ...stats, entries: cache.size, bytes }) };
}

module.exports = { HOSTS, HOST, PREFIX, LIMITS, checkPublicApi, isPublicApiAddress, create };
