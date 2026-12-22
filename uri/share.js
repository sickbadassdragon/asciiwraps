// Share links: the pure part (no DOM), so it can be tested under node.
//
//   web link  https://asciiwraps.com/uri/<route>/#<data>, or for something on the map
//             https://asciiwraps.com/uri/<route>/<realm>/<q>_<r>/#<data>
//   app link  asciiwraps://uri/<route>/<data>
//
// The data goes after a "#" so uri/<route>/ can be a real page: chat apps then
// show its preview (the region's own, for uri/waypoints), and the data never reaches the web server. The older
// /uri/<route>/<data> is still read (GitHub Pages serves 404.html for it).
//
// <data> is base64url (no padding) of UTF-8 JSON {"v":1,"from":"<name>","d":{...}}.
// Which mods can be shared, and what their fields are, comes only from the
// signed mod index (index/mods.json, an entry's optional "share" object).
// Everything in a link is untrusted: it is checked here and only ever shown
// as text.

export const INDEX_URL = 'https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/mods.json';
export const RELEASES_URL = 'https://github.com/sickbadassdragon/asciiwraps/releases';
// The public half of the key the index is signed with (src/mod-signing-key.js),
// as the raw 32-byte Ed25519 key: the last 32 bytes of that SPKI DER.
export const PUBLIC_KEY_SPKI_B64 = 'MCowBQYDK2VwAyEAcIhQa7RDj4ei0sn513a/UDyY3Na4PtelGmPTq30ghgo=';
// The signed text of an index file: this prefix, its kind ('mods', 'uri'), a newline, its bytes.
export const signedPrefix = kind => `asciiwraps-index-v1\n${kind}\n`;

export const LIMITS = { data: 1500, from: 32, fields: 12, noun: 24, button: 24, label: 32, text: 200, options: 32, index: 1024 * 1024, depth: 3, nodes: 64 };
export const MOD_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
// A link's name for a mod (index/uri.json maps it to the mod's id, which never changes).
export const ROUTE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const DATA = /^[A-Za-z0-9_-]+$/;
// The part of an address that only picks the preview; the page goes by the data.
const PLACE = /^((eu|na|ap)\/)?-?\d{1,3}_-?\d{1,3}$/;
const FIELD_KEY = /^[a-z][a-zA-Z0-9]{0,23}$/;
// Same as the loader (src/share-link.js): Latin letters, digits, space, _ and -.
const FROM = /^[\p{Script=Latin}0-9 _-]{1,32}$/u;   // the game's names: Latin letters only, accents too (NFC), so no look-alikes from other alphabets
// Same as the loader (src/share-link.js): controls, bidi marks that could reorder what is shown, invisible characters,
// halves of a character pair, and stacks of accents that spill over the lines around them.
const CONTROL = /[\x00-\x1f\x7f-\x9f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff9-\ufffb\p{Cs}\p{Co}\u{e0000}-\u{e0fff}]|\p{M}{4}/u;
const SEEN = /[\p{L}\p{N}\p{P}\p{S}]/u;      // at least one character that shows
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// The site's base path: "/asciiwraps/" on <user>.github.io (a project site),
// "/" anywhere else (a local server).
export function basePath(hostname, pathname) {
  if (/\.github\.io$/i.test(hostname)) {
    const m = /^\/[^/]+\//.exec(pathname);
    if (m) return m[0];
  }
  return '/';
}

// What a path asks for: { kind: 'share', name (the route), data } | { kind: 'bare' }
// (just /uri/) | { kind: 'empty' } (a mod's page without the data) | { kind: 'broken' } (under uri/ but not a share link) |
// { kind: 'notfound' }.
export function route(hostname, pathname, hash = '') {
  const base = basePath(hostname, pathname);
  if (!pathname.startsWith(base)) return { kind: 'notfound', base };
  const rest = pathname.slice(base.length);
  if (rest === 'uri' || rest === 'uri/') return { kind: 'bare', base };
  if (!rest.startsWith('uri/')) return { kind: 'notfound', base };
  let place = '';
  const parts = rest.slice(4).replace(/\/(index\.html)?$/, '').split('/');
  if (parts.length === 1 || PLACE.test(parts.slice(1).join('/'))) {   // uri/<route>/[<realm>/<q>_<r>/]#<data>
    if (hash.length < 2) return { kind: ROUTE.test(parts[0]) ? 'empty' : 'broken', base };
    place = parts.slice(1).join('/');
    parts.splice(1, 2, hash.slice(1));
  }
  if (parts.length !== 2 || !ROUTE.test(parts[0]) || !parts[1] || parts[1].length > LIMITS.data || !DATA.test(parts[1])) {
    return { kind: 'broken', base };
  }
  return { kind: 'share', base, name: parts[0], data: parts[1], place };
}
// Does the place in the address say the same as the data? (It picks the preview chat apps show, so one that differs is
// a doctored link.) No place in the address is fine.
export function placeMatches(place, map, d) {
  if (!place) return true;
  if (!map) return false;
  const spot = `${d[map.q]}_${d[map.r]}`;
  return place === spot || (!!map.realm && place === `${d[map.realm]}/${spot}`);
}

export const appLink = (name, data) => `asciiwraps://uri/${name}/${data}`;

function base64urlToBytes(s) {
  if (!s || s.length > LIMITS.data || !DATA.test(s) || s.length % 4 === 1) return null;
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  let bin;
  try { bin = atob(b64); } catch { return null; }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  // Only the one canonical spelling (no stray bits in the last character), as the loader.
  let back = '';
  for (let i = 0; i < out.length; i++) back += String.fromCharCode(out[i]);
  if (btoa(back).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== s) return null;
  return out;
}

// Depth and size of a parsed JSON value, checked before anything reads it.
function withinShape(v, depth, budget) {
  if (--budget.nodes < 0) return false;
  if (v === null || typeof v !== 'object') return true;
  if (depth >= LIMITS.depth) return false;
  for (const k of Object.keys(v)) if (!withinShape(v[k], depth + 1, budget)) return false;
  return true;
}

// The link's payload, decoded and checked for shape only (the fields are
// checked against the mod's share declaration by checkValues). null if broken.
export function decodeData(data) {
  const bytes = base64urlToBytes(data);
  if (!bytes) return null;
  let text, value;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return null; }
  try { value = JSON.parse(text); } catch { return null; }
  if (!isPlainObject(value) || !withinShape(value, 0, { nodes: LIMITS.nodes })) return null;
  for (const k of Object.keys(value)) if (k !== 'v' && k !== 'from' && k !== 'd') return null;
  if (value.v !== 1 || !isPlainObject(value.d)) return null;
  let from = '';
  if (own(value, 'from')) {
    const f = value.from;
    if (typeof f !== 'string' || f.length > LIMITS.from || !FROM.test(f) || !f.trim()) return null;
    from = f.trim();
  }
  return { from, d: value.d };
}

const shortText = (v, most) => typeof v === 'string' && v.trim() !== '' && SEEN.test(v) && v.length <= most && !CONTROL.test(v);

// An index entry's "share" declaration, checked. null if it is missing or
// malformed (a malformed one counts as none).
export function checkShare(share) {
  if (!isPlainObject(share)) return null;
  if (!shortText(share.noun, LIMITS.noun) || !shortText(share.button, LIMITS.button)) return null;
  if (!Array.isArray(share.fields) || share.fields.length < 1 || share.fields.length > LIMITS.fields) return null;
  const keys = new Set();
  const fields = [];
  for (const f of share.fields) {
    if (!isPlainObject(f) || typeof f.key !== 'string' || !FIELD_KEY.test(f.key) || keys.has(f.key)) return null;
    keys.add(f.key);
    if (!shortText(f.label, LIMITS.label)) return null;
    if (own(f, 'optional') && typeof f.optional !== 'boolean') return null;
    const field = { key: f.key, label: f.label, type: f.type, optional: f.optional === true };
    // As the loader: a text field's max defaults to the limit; min and max of
    // a number are each optional.
    if (f.type === 'text') {
      const max = f.max === undefined ? LIMITS.text : f.max;
      if (!Number.isSafeInteger(max) || max < 1 || max > LIMITS.text) return null;
      field.max = max;
      if (own(f, 'options')) {             // the only values it may have
        const o = f.options;
        if (!Array.isArray(o) || !o.length || o.length > LIMITS.options || !o.every(v => shortText(v, max))) return null;
        field.options = o;
      }
    } else if (f.type === 'int' || f.type === 'number') {
      const ok = f.type === 'int' ? Number.isSafeInteger : Number.isFinite;
      if (f.min !== undefined) { if (!ok(f.min)) return null; field.min = f.min; }
      if (f.max !== undefined) { if (!ok(f.max)) return null; field.max = f.max; }
      if (field.min !== undefined && field.max !== undefined && field.min > field.max) return null;
    } else if (f.type !== 'bool') {
      return null;
    }
    fields.push(field);
  }
  const out = { noun: share.noun, button: share.button, fields };
  if (own(share, 'map')) {                // as the loader (src/share-link.js validateMap); a bad one counts as no share
    out.map = checkMap(share.map, fields);
    if (!out.map) return null;
  }
  return out;
}

// "share.map": which fields place the item on the world map. q, r: the region
// (axial hex coordinates); x, y: metres from its centre, east and north.
// Optional realm: a text field holding one of REALMS.
const MAP_KEYS = ['q', 'r', 'x', 'y'];
export const REALMS = { eu: 'Europe', na: 'North America', ap: 'Asia Pacific' };
function checkMap(map, fields) {
  if (!isPlainObject(map)) return null;
  const keys = Object.keys(map);
  if (!MAP_KEYS.every(k => keys.includes(k)) || keys.some(k => !MAP_KEYS.includes(k) && k !== 'realm')) return null;
  const out = {};
  for (const k of keys.includes('realm') ? [...MAP_KEYS, 'realm'] : MAP_KEYS) {
    const f = fields.find(x => x.key === map[k]);
    if (!f || f.optional) return null;
    const want = k === 'realm' ? 'text' : k === 'q' || k === 'r' ? 'int' : 'number';
    if (want === 'number' ? f.type !== 'int' && f.type !== 'number' : f.type !== want) return null;
    out[k] = f.key;
  }
  return out;
}

// ---- the world map (the game's region grid; see builtin-mods/far-terrain/TILES.md)
// Pointy-top hexes, inradius 736 m. The terrain picture (uri/world/<tx>_<ty>.webp,
// 128-pixel tiles) is the wiki's world relief at the game's World atlas
// resolution, 32 m a pixel, with the atlas's daylight lift baked in.
export const MAP = { inradius: 736, metresPerPx: 32, tile: 128, originX: -23104, originY: 59664 };
// Is a spot (metres from the centre) inside its region's hexagon? One metre over is let through, for a spot on the
// border rounded to whole metres (as the loader).
export const insideRegion = (x, y) => Math.max(Math.abs(x), Math.abs(x) / 2 + Math.abs(y) * Math.sqrt(3) / 2) <= MAP.inradius + 1;
export const HEX_R = MAP.inradius * 2 / Math.sqrt(3);         // centre to corner
export const regionCentre = (q, r) => [MAP.inradius * 2 * (q + r / 2), -MAP.inradius * Math.sqrt(3) * r];
// World metres (x east, y north) to picture pixels (y down).
export const toPx = (x, y) => [(x - MAP.originX) / MAP.metresPerPx, (MAP.originY - y) / MAP.metresPerPx];
// The six corners of region (q, r), in picture pixels.
export function hexCorners(q, r) {
  const [cx, cy] = regionCentre(q, r), out = [];
  for (let k = 0; k < 6; k++) {
    const a = Math.PI / 180 * (60 * k - 90);
    out.push(toPx(cx + HEX_R * Math.cos(a), cy + HEX_R * Math.sin(a)));
  }
  return out;
}

// The link's values against a checked share declaration: the rows to show,
// [{ label, value }] with value already a string, or null if they don't fit.
export function checkValues(share, d) {
  if (!isPlainObject(d)) return null;
  const byKey = new Map(share.fields.map(f => [f.key, f]));
  for (const k of Object.keys(d)) if (!byKey.has(k)) return null;
  const rows = [];
  for (const f of share.fields) {
    if (!own(d, f.key)) { if (f.optional) continue; return null; }
    const v = d[f.key];
    let shown;
    if (f.type === 'text') {
      if (typeof v !== 'string' || v.length > f.max || CONTROL.test(v)) return null;
      if (f.options && !f.options.includes(v)) return null;
      if (!v.trim() || !SEEN.test(v)) return null;          // empty text: an optional field is left out instead (as the loader)
      shown = v;
    } else if (f.type === 'int' || f.type === 'number') {
      if (f.type === 'int' ? !Number.isSafeInteger(v) : typeof v !== 'number' || !Number.isFinite(v)) return null;
      if ((f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)) return null;
      shown = String(v);
    } else {
      if (typeof v !== 'boolean') return null;
      shown = v ? 'Yes' : 'No';
    }
    rows.push({ key: f.key, label: f.label, value: shown });
  }
  if (share.map && share.map.realm && !own(REALMS, d[share.map.realm])) return null;
  if (share.map && !insideRegion(d[share.map.x], d[share.map.y])) return null;
  return rows;
}

// index/uri.json: which mod a link's name stands for. The mod's id, or null
// (no such name). Throws if the file is not in the expected format.
export function resolveRoute(uriIndex, name) {
  if (!isPlainObject(uriIndex) || uriIndex.format !== 1 || uriIndex.kind !== 'uri' || !isPlainObject(uriIndex.routes)) {
    throw new Error('The link names file is not in the expected format.');
  }
  if (!ROUTE.test(name) || !own(uriIndex.routes, name)) return null;
  const id = uriIndex.routes[name];
  return typeof id === 'string' && MOD_ID.test(id) ? id : null;
}

// The entry for modId in a parsed mods.json, with its share declaration
// checked: { name, share } or null (not listed, or nothing to share).
export function findShareable(index, modId) {
  if (!isPlainObject(index) || index.format !== 1 || index.kind !== 'mods' || !Array.isArray(index.mods)) {
    throw new Error('The mod index is not in the expected format.');
  }
  const entry = index.mods.find(e => isPlainObject(e) && e.id === modId);
  if (!entry || !MOD_ID.test(entry.id)) return null;
  if (!shortText(entry.name, 80)) return null;
  const share = checkShare(entry.share);
  return share ? { name: entry.name, share } : null;
}

export const article = noun => (/^[aeiou]/i.test(noun) ? 'an' : 'a');
export const heading = (from, noun) => `${from || 'Someone'} shared ${article(noun)} ${noun} with you!`;

// ---------------------------------------------------------------- signature

function b64ToBytes(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// The verify key, or null when this browser's WebCrypto has no Ed25519.
export async function importKey(subtle) {
  if (!subtle) return null;
  const raw = b64ToBytes(PUBLIC_KEY_SPKI_B64).slice(-32);
  try { return await subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']); } catch { return null; }
}

// Does sigText (base64) sign mods.json's exact bytes?
export async function verifyIndex(subtle, key, bytes, sigText, kind = 'mods') {
  const text = String(sigText || '').trim();
  if (!/^[A-Za-z0-9+/]{86}==$/.test(text)) return false;
  const sig = b64ToBytes(text);
  const prefix = new TextEncoder().encode(signedPrefix(kind));
  const msg = new Uint8Array(prefix.length + bytes.length);
  msg.set(prefix, 0);
  msg.set(bytes, prefix.length);
  try { return await subtle.verify({ name: 'Ed25519' }, key, sig, msg); } catch { return false; }
}

// Fetches the index (and its signature when the browser can check it) and
// returns the parsed JSON plus how it was trusted: 'signed' or 'https'.
// unsignedOk: a local test index without a .sig is accepted (localhost only).
export async function loadIndex(url, { kind = 'mods', fetch: doFetch = fetch, subtle = globalThis.crypto && globalThis.crypto.subtle, unsignedOk = false } = {}) {
  const get = async (u) => {
    const res = await doFetch(u, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) { const e = new Error(`HTTP ${res.status}`); e.status = res.status; throw e; }
    return res;
  };
  const bytes = new Uint8Array(await (await get(url)).arrayBuffer());
  if (bytes.length > LIMITS.index) throw new Error('The mod index is too large.');
  let trust = 'https';
  const key = await importKey(subtle);
  if (key) {
    let sigText = null;
    try { sigText = await (await get(url + '.sig')).text(); } catch (err) { if (!unsignedOk) throw err; }
    if (sigText !== null) {
      if (!(await verifyIndex(subtle, key, bytes, sigText, kind))) throw Object.assign(new Error('The mod index signature does not verify.'), { badSignature: true });
      trust = 'signed';
    } else {
      trust = 'unsigned-local';
    }
  }
  let index;
  try { index = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new Error('The mod index could not be read.'); }
  return { index, trust };
}
