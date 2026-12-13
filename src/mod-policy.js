'use strict';
/* Which addresses a script mod's network requests may go to. Kept free of
   Electron so plain node can test it (scripts/scriptmod-tests.js); the
   broker (mod-broker.js) and the manifest check (scriptmod-format.js) use it.

   A request is allowed only when all of these hold:
     - the URL parses and has no user name or password in it
     - its scheme is https: for net.fetch, wss: for net.socket
     - its origin (scheme, host, port; the default port left out) is exactly
       one the mod's signed manifest lists
     - the host is not the game's own (asciilands.io, asciilands.com or any
       subdomain of them; the game's public API on api., api-na. and
       api-ap.asciilands.io is reached only through public-api.js, which
       the broker picks before this check, never through a manifest entry
       or a socket), not localhost or a .localhost/.local/.internal
       name, and not an IP address in a private, loopback, link-local,
       shared, multicast or reserved range
     - every address the host resolves to (checked by the broker after DNS)
       is not in one of those ranges either */
const net = require('net');

const GAME_HOST = /(^|\.)asciilands\.(io|com)$/;
const PUBLIC_API_HOST = /^api(-na|-ap)?\.asciilands\.io$/;
const LOCAL_NAME = /(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/;

const hostOf = hostname => String(hostname || '').toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');

// ---------------------------------------------------------------- IP ranges
function ipv4Parts(ip) {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every(n => Number.isInteger(n) && n >= 0 && n <= 255) ? parts : null;
}
function privateV4(ip) {
  const p = ipv4Parts(ip);
  if (!p) return true;                       // not readable: treat as unsafe
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)    // shared address space (CGNAT)
    || (a === 169 && b === 254)              // link-local
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && (p[2] === 0 || p[2] === 2))   // IETF protocol assignments, TEST-NET-1
    || (a === 198 && (b === 18 || b === 19)) // benchmarking
    || (a === 198 && b === 51 && p[2] === 100)
    || (a === 203 && b === 0 && p[2] === 113)
    || a >= 224;                             // multicast, reserved, broadcast
}
// An IPv6 address as 8 numbers, or null.
function ipv6Words(ip) {
  let text = ip.toLowerCase();
  const zone = text.indexOf('%');
  if (zone >= 0) text = text.slice(0, zone);
  // A dotted IPv4 tail ("::ffff:127.0.0.1") becomes two hex groups.
  const v4 = /(?:^|:)(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4) {
    const p = ipv4Parts(v4[1]);
    if (!p) return null;
    text = text.slice(0, -v4[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const read = s => (s ? s.split(':').map(h => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN)) : []);
  const head = read(halves[0]);
  const back = halves.length === 2 ? read(halves[1]) : [];
  if ([...head, ...back].some(Number.isNaN)) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - back.length;
  if (fill < 1) return null;
  return [...head, ...new Array(fill).fill(0), ...back];
}
function privateV6(ip) {
  const w = ipv6Words(ip);
  if (!w) return true;
  const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  if (w.every(x => x === 0)) return true;                                     // ::
  if (w.slice(0, 7).every(x => x === 0) && w[7] === 1) return true;          // ::1
  if (w.slice(0, 5).every(x => x === 0) && (w[5] === 0xffff || w[5] === 0)) return privateV4(v4(w[6], w[7]));   // mapped / compatible
  if (w[0] === 0x64 && w[1] === 0xff9b) return privateV4(v4(w[6], w[7]));    // NAT64
  if (w[0] === 0x2002) return privateV4(v4(w[1], w[2]));                      // 6to4
  if ((w[0] & 0xfe00) === 0xfc00) return true;                                // unique local fc00::/7
  if ((w[0] & 0xffc0) === 0xfe80) return true;                                // link-local fe80::/10
  if ((w[0] & 0xffc0) === 0xfec0) return true;                                // site-local (old)
  if ((w[0] & 0xff00) === 0xff00) return true;                                // multicast
  if (w[0] === 0x2001 && w[1] === 0x0db8) return true;                        // documentation
  if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true; // discard
  return false;
}
// True for any address a mod must never reach (also for text that is not an address).
function isPrivateAddress(ip) {
  const s = hostOf(ip);
  const kind = net.isIP(s);
  if (kind === 4) return privateV4(s);
  if (kind === 6) return privateV6(s);
  return true;
}

// ---------------------------------------------------------------- hosts
// Why a host name can never be reached by a mod, or null.
function forbiddenHost(hostname) {
  const host = hostOf(hostname);
  if (!host) return 'no host';
  if (PUBLIC_API_HOST.test(host)) return 'the game\'s public API needs no network entry: any mod may GET https://' + host + '/v1/public/... with net.fetch, and nothing else on that host';
  if (GAME_HOST.test(host)) return 'the game\'s own servers are never reachable by mods';
  if (LOCAL_NAME.test(host) || !host.includes('.') && !net.isIP(host)) return 'local names are never reachable by mods';
  if (net.isIP(host) && isPrivateAddress(host)) return 'private, loopback and link-local addresses are never reachable by mods';
  return null;
}

// "https://Example.com:443/" -> "https://example.com"; null when it is not an
// https: or wss: URL. Only the origin is kept.
function normaliseOrigin(text) {
  let u;
  try { u = new URL(String(text)); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'wss:') return null;
  if (u.username || u.password || !u.hostname) return null;
  // URL.origin is "null" for wss: in some runtimes; build it the same way.
  return `${u.protocol}//${u.host}`.toLowerCase();
}

// A manifest's network entry: it must already be an origin, written the way
// normaliseOrigin writes it, with nothing after it. Returns { origin } or
// { error }.
function checkDeclaredOrigin(text) {
  if (typeof text !== 'string' || !text || text.length > 200) return { error: 'must be text like "https://api.example.com"' };
  const origin = normaliseOrigin(text);
  if (!origin) return { error: 'must start with https:// or wss:// and name a host' };
  if (text.replace(/\/$/, '') !== origin) return { error: `must be just the origin, written "${origin}"` };
  const why = forbiddenHost(new URL(origin).hostname);
  if (why) return { error: why };
  return { origin };
}

// Whether a mod may make this request. kind: 'fetch' or 'socket'. declared:
// the origins in its signed manifest. Returns { ok: true, url } or { ok:
// false, reason }.
function checkRequest(urlText, kind, declared) {
  if (typeof urlText !== 'string' || urlText.length > 8192) return { ok: false, reason: 'the URL must be text, at most 8192 characters' };
  let u;
  try { u = new URL(urlText); } catch { return { ok: false, reason: 'the URL does not parse' }; }
  const scheme = kind === 'socket' ? 'wss:' : 'https:';
  if (u.protocol !== scheme) return { ok: false, reason: `${kind === 'socket' ? 'net.socket' : 'net.fetch'} only takes ${scheme}// URLs` };
  if (u.username || u.password) return { ok: false, reason: 'URLs with a user name or password are refused' };
  const why = forbiddenHost(u.hostname);
  if (why) return { ok: false, reason: why };
  const origin = normaliseOrigin(u.href);
  const list = Array.isArray(declared) ? declared.map(normaliseOrigin).filter(Boolean) : [];
  if (!list.includes(origin)) return { ok: false, reason: `${origin} is not one of the addresses the mod's signed manifest lists` };
  u.hash = '';
  return { ok: true, url: u };
}

// After DNS: every address the host resolves to must be public. addresses:
// [{ address }] or [string]. Returns a reason, or null.
function checkResolved(addresses) {
  const list = (addresses || []).map(a => (typeof a === 'string' ? a : a && a.address)).filter(Boolean);
  if (!list.length) return 'the host did not resolve';
  const bad = list.find(isPrivateAddress);
  return bad ? `the host resolves to ${bad}, a private or local address` : null;
}

// Request headers a mod may set. Cookies (and the headers the network stack
// owns) are dropped; Authorization and other ordinary headers are kept.
const DROPPED_HEADERS = /^(cookie|cookie2|host|connection|content-length|transfer-encoding|keep-alive|te|trailer|upgrade|expect|via|origin|referer|dnt|proxy-.*|sec-.*)$/i;
function cleanHeaders(headers) {
  const out = {};
  const dropped = [];
  if (!headers || typeof headers !== 'object') return { headers: out, dropped };
  let count = 0;
  for (const [name, value] of Object.entries(headers)) {
    if (++count > 50) break;
    const key = String(name).trim();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/.test(key) || DROPPED_HEADERS.test(key)) { dropped.push(key); continue; }
    const text = String(value);
    if (text.length > 8192 || /[\r\n\0]/.test(text)) { dropped.push(key); continue; }
    out[key] = text;
  }
  return { headers: out, dropped };
}

// ---------------------------------------------------------------- backstop
// What the game window may request while a script mod runs (mod-broker.js
// installBackstop). Built by loading the game's title screen and Discord's
// sign-in page from a fresh profile and logging every host they asked for:
//   asciilands.io (page, scripts, styles, images, fonts, api)
//   api.asciilands.io (xhr; the game's CSP also lists api-na., api-ap. and
//     www., with wss: for the game's own servers)
//   static.cloudflareinsights.com (script), cloudflareinsights.com (beacon)
//   discord.com (the sign-in page, as a top-level navigation)
// The game's CSP also lists *.discordsays.com (Discord Activities); that is
// left out on purpose, since an Activity proxy can forward to any server.
const BACKSTOP_ANY = /(^|\.)asciilands\.(io|com)$/;
const BACKSTOP_HOSTS = new Set(['cloudflareinsights.com', 'static.cloudflareinsights.com']);
const BACKSTOP_SIGN_IN = /(^|\.)(discord\.com|discordapp\.com)$/;
function backstopAllows(urlText, resourceType, method) {
  let u;
  try { u = new URL(urlText); } catch { return false; }
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return true;   // data:, blob:, the app's own schemes
  const host = hostOf(u.hostname);
  if (u.protocol === 'https:' || u.protocol === 'wss:') {
    if (BACKSTOP_ANY.test(host) || BACKSTOP_HOSTS.has(host)) return true;
    if (BACKSTOP_SIGN_IN.test(host) && resourceType === 'mainFrame' && String(method || 'GET').toUpperCase() === 'GET') return true;
  }
  return false;
}

module.exports = {
  backstopAllows,
  isPrivateAddress, forbiddenHost, normaliseOrigin, checkDeclaredOrigin, checkRequest, checkResolved, cleanHeaders, ipv6Words,
};
