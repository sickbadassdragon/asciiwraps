'use strict';
/* Share links: small data one player hands another through a link, for a
   Verified mod that says what it shares (a waypoint, say). Kept free of
   Electron, so the manifest checks (scriptmod-format.js), the mod index
   (mod-index.js, build-index.js), the app's side (share-receive.js, the
   broker) and plain-node tests (scripts/share-link-tests.js) share exactly
   the same code. The web page that opens the app reads the same rules.

   The links:
     https://asciiwraps.com/uri/<route>/#<data>
     https://asciiwraps.com/uri/<route>/<realm>/<q>_<r>/#<data>
                                   what players pass around; the page shows
                                   what it is and has a button that opens
                                   (the second for a mod whose share.map has
                                   a realm: the place picks the page's
                                   preview in chat apps, the page itself goes
                                   only by the data)
     asciiwraps://uri/<route>/<data>
                                   which Windows hands to the app (main.js
                                   registers the scheme)
   <route>  /^[a-z0-9][a-z0-9-]{0,31}$/: the link's name for a mod. The
            signed index/uri.json (mod-index.js, kind "uri") maps each route
            to one mod id; the id never changes (updates go by id), so a
            link stays good across versions. A mod with no route can't make
            links. Mod ids that share: /^[a-z0-9][a-z0-9-]{0,63}$/ (so a mod
            whose id holds "_" cannot share; its "share" is refused in the
            manifest)
   <data>   base64url, no padding, of the UTF-8 JSON
            { "v": 1, "from": "<name>", "d": { <field values> } }, at most
            1500 characters. "from" is optional: 1 to 32 Latin letters, digits,
            spaces, "_" or "-", not only spaces. No other keys.

   A mod declares what it shares in its manifest ("share", signed with the
   rest of it):
     { "noun": "waypoint", "button": "Add waypoint",
       "fields": [{ "key": "name", "label": "Name", "type": "text", "max": 40 },
                  { "key": "x", "label": "X", "type": "int", "min": -100000, "max": 100000 },
                  { "key": "note", "label": "Note", "type": "text", "max": 120, "optional": true }] }
   noun and button: 1 to 24 characters; 1 to 12 fields, each with a key
   (/^[a-z][a-zA-Z0-9]{0,23}$/, once), a label (1 to 32 characters) and a
   type: "text" (max 1 to 200, default 200; optional "options": the 1 to
   32 values it may have, nothing else then), "int" or "number" (optional
   min and max), "bool"; "optional": true lets a link leave it out. No other
   fields. Data must hold exactly the declared keys (the optional ones may be
   missing), each of its type and within its limits; text is 1 to max
   characters with no control characters and no bidirectional overrides
   (the confirmation shows it as it is).
   Optional "handler": a .js file of the mod (named like "main": letters,
   digits, "_" or "-", at the top of the mod), which the app runs in a
   locked-down background page when the player accepts (share-handler.js);
   the manifest check makes sure it is a file of its own and signed with the
   rest. */

const WEB_BASE = 'https://asciiwraps.com/uri/';
const SCHEME = 'asciiwraps';
const APP_BASE = SCHEME + '://uri/';
const MOD_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ROUTE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const HANDLER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}\.js$/;
const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const DATA = /^[A-Za-z0-9_-]+$/;
const KEY = /^[a-z][a-zA-Z0-9]{0,23}$/;
const FROM = /^[\p{Script=Latin}0-9 _-]{1,32}$/u;   // the game's names: Latin letters only, accents too (NFC), so no look-alikes from other alphabets
const TYPES = ['text', 'int', 'number', 'bool'];
const LIMITS = { data: 1500, fields: 12, text: 200, noun: 24, button: 24, label: 32, from: 32, routes: 500, options: 32 };
// Control characters, line and paragraph separators, and the bidirectional
// marks and overrides that could make a value read as something else; then
// invisible characters, halves of a character pair, and stacks of accents
// that spill over the lines around them.
const BAD_TEXT = /[\x00-\x1f\x7f-\x9f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff9-\ufffb\p{Cs}\p{Co}\u{e0000}-\u{e0fff}]|\p{M}{4}/u;
const SEEN = /[\p{L}\p{N}\p{P}\p{S}]/u;      // at least one character that shows

class ShareError extends Error {}
const refuse = message => { throw new ShareError(message); };
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isModId = id => typeof id === 'string' && MOD_ID.test(id);
const isRoute = name => typeof name === 'string' && ROUTE.test(name);
const isHandlerName = name => typeof name === 'string' && HANDLER.test(name) && !DEVICE.test(name.slice(0, -3));

// ---------------------------------------------------------------- the declaration
const label = (v, what, most) => {
  if (typeof v !== 'string') refuse(`${what} must be text.`);
  const s = v.trim();
  if (!s || s.length > most) refuse(`${what} must be 1 to ${most} characters.`);
  if (BAD_TEXT.test(s)) refuse(`${what} holds control characters.`);
  return s;
};
const bound = (v, what, int) => {
  if (int ? !Number.isSafeInteger(v) : typeof v !== 'number' || !Number.isFinite(v)) refuse(`${what} must be ${int ? 'a whole number' : 'a number'}.`);
  return v;
};

// The manifest's "share", checked: a clean copy, or throws ShareError.
function validateShare(value) {
  if (!isObject(value)) refuse('"share" must be an object.');
  for (const k of Object.keys(value)) if (!['noun', 'button', 'fields', 'map', 'handler'].includes(k)) refuse(`"share" has a field this app does not know: "${String(k).slice(0, 40)}".`);
  const out = {
    noun: label(value.noun, '"share.noun"', LIMITS.noun),
    button: label(value.button, '"share.button"', LIMITS.button),
    fields: [],
  };
  if (!Array.isArray(value.fields) || !value.fields.length || value.fields.length > LIMITS.fields) refuse(`"share.fields" must be a list of 1 to ${LIMITS.fields} fields.`);
  const keys = new Set();
  value.fields.forEach((f, i) => {
    const at = `"share.fields" ${i + 1}`;
    if (!isObject(f)) refuse(`${at} must be an object.`);
    for (const k of Object.keys(f)) if (!['key', 'label', 'type', 'min', 'max', 'options', 'optional'].includes(k)) refuse(`${at} has a field this app does not know: "${String(k).slice(0, 40)}".`);
    if (typeof f.key !== 'string' || !KEY.test(f.key)) refuse(`${at}: "key" must be 1 to 24 letters and digits, starting with a lower-case letter.`);
    if (keys.has(f.key)) refuse(`"share.fields" has the key "${f.key}" twice.`);
    keys.add(f.key);
    if (!TYPES.includes(f.type)) refuse(`${at}: "type" must be one of ${TYPES.map(t => `"${t}"`).join(', ')}.`);
    if (f.optional !== undefined && typeof f.optional !== 'boolean') refuse(`${at}: "optional" must be true or false.`);
    if (f.options !== undefined && f.type !== 'text') refuse(`${at}: only a text field has "options".`);
    const field = { key: f.key, label: label(f.label, `${at}: "label"`, LIMITS.label), type: f.type };
    if (f.type === 'text') {
      if (f.min !== undefined) refuse(`${at}: a text field has no "min".`);
      const max = f.max === undefined ? LIMITS.text : f.max;
      if (!Number.isSafeInteger(max) || max < 1 || max > LIMITS.text) refuse(`${at}: "max" must be a whole number from 1 to ${LIMITS.text}.`);
      field.max = max;
      if (f.options !== undefined) {
        const o = f.options;
        if (!Array.isArray(o) || !o.length || o.length > LIMITS.options || new Set(o).size !== o.length) refuse(`${at}: "options" must be a list of 1 to ${LIMITS.options} different texts.`);
        if (!o.every(v => typeof v === 'string' && v.length <= max && !BAD_TEXT.test(v) && SEEN.test(v))) refuse(`${at}: each of "options" must be text of 1 to ${max} characters.`);
        field.options = o.slice();
      }
    } else if (f.type === 'bool') {
      if (f.min !== undefined || f.max !== undefined) refuse(`${at}: a bool field has no "min" or "max".`);
    } else {
      const int = f.type === 'int';
      if (f.min !== undefined) field.min = bound(f.min, `${at}: "min"`, int);
      if (f.max !== undefined) field.max = bound(f.max, `${at}: "max"`, int);
      if (field.min !== undefined && field.max !== undefined && field.min > field.max) refuse(`${at}: "min" is more than "max".`);
    }
    field.optional = f.optional === true;
    out.fields.push(field);
  });
  if (value.map !== undefined) out.map = validateMap(value.map, out.fields);
  if (value.handler !== undefined) {
    if (!isHandlerName(value.handler)) refuse('"share.handler" must name a .js file at the top of the mod (letters, digits, "_" or "-").');
    out.handler = value.handler;
  }
  return out;
}

// "share.map" (optional): which fields place the item on the world map, so
// the share page can show it. q, r: the region (axial hex coordinates, as in
// the game's region ids); x, y: metres from the region's centre (east, north).
// Each names a required number field; q and r whole numbers. Optional realm:
// a required text field whose value must be one of REALMS (the game's realms:
// Europe, North America, Asia Pacific).
const MAP_KEYS = ['q', 'r', 'x', 'y'];
// A region is a point-up hexagon: INRADIUS metres from its centre to each
// side (the game's seam_radius), so 850 m to a corner. One metre over is let
// through, for a spot on the border rounded to whole metres. Whether the
// region exists is for the web page to say: it has the list of regions, and
// a list in here would refuse new lands until the app's next release.
const INRADIUS = 736;
const insideRegion = (x, y) => Math.max(Math.abs(x), Math.abs(x) / 2 + Math.abs(y) * Math.sqrt(3) / 2) <= INRADIUS + 1;
const REALMS = ['eu', 'na', 'ap'];
function validateMap(map, fields) {
  if (!isObject(map)) refuse('"share.map" must be an object.');
  const keys = Object.keys(map);
  if (!MAP_KEYS.every(k => keys.includes(k)) || keys.some(k => !MAP_KEYS.includes(k) && k !== 'realm')) refuse('"share.map" must name "q", "r", "x" and "y", and may name "realm".');
  const out = {};
  for (const k of keys.includes('realm') ? [...MAP_KEYS, 'realm'] : MAP_KEYS) {
    const f = fields.find(x => x.key === map[k]);
    if (!f) refuse(`"share.map.${k}" must be the key of one of the fields.`);
    if (f.optional) refuse(`"share.map.${k}": the field "${f.key}" must not be optional.`);
    const want = k === 'realm' ? 'text' : k === 'q' || k === 'r' ? 'int' : 'number';
    const fits = want === 'number' ? f.type === 'int' || f.type === 'number' : f.type === want;
    if (!fits) refuse(`"share.map.${k}": the field "${f.key}" must be ${want === 'int' ? 'an int' : `a ${want}`}.`);
    out[k] = f.key;
  }
  return out;
}

// ---------------------------------------------------------------- the data
// d (the link's "d") against a checked declaration: a clean copy (keys in
// the declaration's order), or throws ShareError.
function validateData(share, d) {
  if (!isObject(d)) refuse('the shared data must be an object.');
  const fields = new Map(share.fields.map(f => [f.key, f]));
  for (const k of Object.keys(d)) if (!fields.has(k)) refuse(`"${String(k).slice(0, 40)}" is not something this mod shares.`);
  const out = {};
  for (const f of share.fields) {
    if (!Object.prototype.hasOwnProperty.call(d, f.key)) {
      if (!f.optional) refuse(`${f.label} is missing.`);
      continue;
    }
    const v = d[f.key];
    if (f.type === 'text') {
      if (typeof v !== 'string' || !v.length) refuse(`${f.label} must be text.`);
      if (!v.trim() || !SEEN.test(v)) refuse(`${f.label} is empty.`);
      if (v.length > f.max) refuse(`${f.label} is longer than ${f.max} characters.`);
      if (BAD_TEXT.test(v)) refuse(`${f.label} holds characters that can't be shown.`);
      if (f.options && !f.options.includes(v)) refuse(`${f.label} is not one this mod has.`);
    } else if (f.type === 'bool') {
      if (typeof v !== 'boolean') refuse(`${f.label} must be true or false.`);
    } else {
      if (f.type === 'int' ? !Number.isSafeInteger(v) : typeof v !== 'number' || !Number.isFinite(v)) refuse(`${f.label} must be ${f.type === 'int' ? 'a whole number' : 'a number'}.`);
      if (f.min !== undefined && v < f.min) refuse(`${f.label} is less than ${f.min}.`);
      if (f.max !== undefined && v > f.max) refuse(`${f.label} is more than ${f.max}.`);
    }
    out[f.key] = v;
  }
  const realmKey = share.map && share.map.realm;
  if (realmKey && !REALMS.includes(out[realmKey])) refuse(`${share.fields.find(f => f.key === realmKey).label} must be ${REALMS.map(r => `"${r}"`).join(', ')}.`);
  if (share.map && !insideRegion(out[share.map.x], out[share.map.y])) refuse('the spot is outside its region.');
  return out;
}

const isFrom = v => typeof v === 'string' && v.length <= LIMITS.from && FROM.test(v) && v.trim().length > 0;

// { from?, d } -> the <data> part. Throws ShareError past 1500 characters.
function encodeData({ from, d }) {
  if (from !== undefined && from !== null && !isFrom(from)) refuse('"from" must be 1 to 32 Latin letters, digits, spaces, "_" or "-".');
  const json = JSON.stringify({ v: 1, ...(from ? { from } : {}), d });
  const data = Buffer.from(json, 'utf8').toString('base64url');
  if (data.length > LIMITS.data) refuse(`the link would be too long (${data.length} of at most ${LIMITS.data} characters).`);
  return data;
}

const decoder = new TextDecoder('utf-8', { fatal: true });
// The <data> part -> { from (or null), d } (d not yet checked against a
// declaration), or throws ShareError.
function decodeData(data) {
  if (typeof data !== 'string' || !data.length || data.length > LIMITS.data || !DATA.test(data)) refuse('the link is damaged.');
  const bytes = Buffer.from(data, 'base64url');
  // Only the one canonical spelling (no stray bits in the last character).
  if (bytes.toString('base64url') !== data) refuse('the link is damaged.');
  let value;
  try { value = JSON.parse(decoder.decode(bytes)); } catch { return refuse('the link is damaged.'); }
  if (!isObject(value)) refuse('the link is damaged.');
  for (const k of Object.keys(value)) if (!['v', 'from', 'd'].includes(k)) refuse('the link was made by a newer version of the app.');
  if (value.v !== 1) refuse('the link was made by a newer version of the app.');
  if (value.from !== undefined && !isFrom(value.from)) refuse('the link is damaged.');
  if (!isObject(value.d)) refuse('the link is damaged.');
  return { from: value.from === undefined ? null : value.from.trim(), d: value.d };
}

// ---------------------------------------------------------------- the addresses
// An asciiwraps:// address as Windows hands it to the app -> { route, data },
// or null. Strict: the scheme (any case), the host "uri", then exactly the
// route and the data; one trailing "/" (some browsers add it) is allowed.
// No query, fragment, user, port or anything else.
function parseAppUrl(text) {
  if (typeof text !== 'string' || text.length > APP_BASE.length + 32 + 1 + LIMITS.data + 1) return null;
  if (text.slice(0, APP_BASE.length).toLowerCase() !== APP_BASE) return null;
  const m = /^([a-z0-9][a-z0-9-]{0,31})\/([A-Za-z0-9_-]{1,1500})\/?$/.exec(text.slice(APP_BASE.length));
  return m ? { route: m[1], data: m[2] } : null;
}
// Whether a command-line argument looks like one (it is then only ever parsed
// as above, never read as an option).
const looksLikeAppUrl = arg => typeof arg === 'string' && arg.slice(0, SCHEME.length + 1).toLowerCase() === SCHEME + ':';

// share, d (checked): the place in the address, for a mod whose map has a realm.
const placeOf = ({ map }, d) => (map && map.realm ? `${d[map.realm]}/${d[map.q]}_${d[map.r]}/` : '');
const webLink = (route, data, share, d) => WEB_BASE + route + '/' + placeOf(share, d) + '#' + data;
const appLink = (route, data) => APP_BASE + route + '/' + data;

// A mod's own link, under its route (routeOf): d checked against its
// declaration, then encoded. Returns { web, app, data } or throws ShareError.
function makeLink(route, share, d, from = null) {
  if (!isRoute(route)) refuse('this mod has no link name yet (it is not in the app\'s list of share links).');
  const clean = validateData(share, d);
  const data = encodeData({ from, d: clean });
  return { web: webLink(route, data, share, clean), app: appLink(route, data), data };
}

// ---------------------------------------------------------------- routes
// routes: the checked "routes" of uri.json (mod-index.js validateIndex),
// { <route>: <mod id> }, or null. Own keys only.
function resolveRoute(routes, route) {
  if (!routes || typeof routes !== 'object' || !isRoute(route) || !Object.prototype.hasOwnProperty.call(routes, route)) return null;
  const id = routes[route];
  return isModId(id) ? id : null;
}
// The route that names modId, or null.
function routeOf(routes, modId) {
  if (!routes || typeof routes !== 'object' || !isModId(modId)) return null;
  for (const [route, id] of Object.entries(routes)) if (id === modId && isRoute(route)) return route;
  return null;
}

// A received link, fully checked: { modId, from, d } or throws ShareError.
function readLink(modId, data, share) {
  if (!isModId(modId)) refuse('the link is damaged.');
  const { from, d } = decodeData(data);
  return { modId, from, d: validateData(share, d) };
}

// How a value is shown in the confirmation.
function showValue(field, v) {
  if (field.type === 'bool') return v ? 'Yes' : 'No';
  return String(v);
}
// The lines of the confirmation, [{ label, value }], for checked data: the
// fields in their order, but the ones that place it on the map (share.map)
// together at the end, readable (region ids and realm codes are not).
const REALM_NAMES = { eu: 'Europe', na: 'North America', ap: 'Asia Pacific' };
function describe(share, d) {
  const has = f => Object.prototype.hasOwnProperty.call(d, f.key);
  const { map } = share;
  const placed = new Set(map ? Object.values(map) : []);
  const rows = share.fields.filter(f => has(f) && !placed.has(f.key)).map(f => ({ label: f.label, value: showValue(f, d[f.key]) }));
  if (map) {
    rows.push({ label: 'Region', value: `${d[map.q]}, ${d[map.r]}` });
    rows.push({ label: 'Spot', value: `x ${d[map.x]}, y ${d[map.y]} (metres from the region's centre)` });
    if (map.realm) rows.push({ label: 'Realm', value: REALM_NAMES[d[map.realm]] });
  }
  return rows;
}

module.exports = {
  WEB_BASE, SCHEME, APP_BASE, LIMITS, TYPES, REALMS, ShareError, isModId, isRoute, isHandlerName, isFrom,
  validateShare, validateData, encodeData, decodeData, parseAppUrl, looksLikeAppUrl, webLink, appLink, makeLink, readLink, showValue, describe, insideRegion,
  resolveRoute, routeOf,
};
