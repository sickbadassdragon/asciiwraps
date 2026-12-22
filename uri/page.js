// The share-link page (loaded by uri/<route>/index.html, and by 404.html, which
// GitHub Pages serves for every path that has no file). Everything from the link is untrusted: it is only
// ever put on the page with textContent / createElement, never as HTML.
import {
  INDEX_URL, RELEASES_URL, route, appLink, decodeData, findShareable, resolveRoute, checkValues, heading, loadIndex,
  MAP, REALMS, placeMatches, regionCentre, toPx, hexCorners,
} from './share.js';
import { COLORS, DEFAULT_COLOR, SPRITES, SPRITE_FOOT, spritePaths } from './marks.js';
import './topbar.js';                   // the top bar's "Get Modloader" link

const main = document.getElementById('main');

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') node.className = v;
      else if (k === 'href') node.setAttribute('href', v);
      else node[k] = v;
    }
  }
  for (const c of children) node.append(c);   // strings become text nodes
  return node;
}

function show(...nodes) {
  main.replaceChildren(...nodes);
}

function message(base, title, text, extra) {
  document.title = `${title} · asciiwraps`;
  show(el('h1', null, title), el('p', null, text), ...(extra || []));
}

// ?index=<url> is honoured only on a local server, for testing.
function indexUrl() {
  const h = location.hostname;
  if (h === 'localhost' || h === '127.0.0.1') {
    const o = new URLSearchParams(location.search).get('index');
    if (o) return { url: new URL(o, location.href).href, local: true };
  }
  return { url: INDEX_URL, local: false };
}

const BROKEN = 'This link is broken or incomplete.';
const NOT_REAL = "This link doesn't hold anything real from the game, so there's nothing to show.";
const NOT_SIGNED = "This link is for a mod that isn't a signed mod in the asciiwraps index, so it can't be opened here.";

let turn = 0;                          // the newest link's: an older one still loading then draws nothing
async function showShare(r, payload) {
  const mine = ++turn;
  document.title = 'Loading… · asciiwraps';
  show(el('p', { class: 'muted' }, 'Loading…'));
  const { url, local } = indexUrl();
  // mods.json and, beside it, uri.json (link names to mod ids); both signed.
  let index, routes;
  try {
    const NO_ROUTES = { index: { format: 1, kind: 'uri', routes: {} } };   // no uri.json published yet
    [{ index }, { index: routes }] = await Promise.all([
      loadIndex(url, { unsignedOk: local }),
      loadIndex(new URL('uri.json', url).href, { kind: 'uri', unsignedOk: local })
        .catch(err => { if (err && err.status === 404) return NO_ROUTES; throw err; }),
    ]);
  } catch (err) {
    if (mine !== turn) return;
    const why = err && err.badSignature
      ? "The asciiwraps mod index didn't pass its signature check, so this link can't be shown right now."
      : "Couldn't load the asciiwraps mod index, so this link can't be shown right now. Check your connection and try again.";
    const retry = el('button', { type: 'button', class: 'button' }, 'Try again');
    retry.addEventListener('click', () => showShare(r, payload));
    message(r.base, 'Something went wrong', why, [el('p', null, retry)]);
    return;
  }
  if (mine !== turn) return;
  let mod;
  try { const id = resolveRoute(routes, r.name); mod = id ? findShareable(index, id) : null; } catch { mod = null; }
  if (!mod) return message(r.base, "Can't open this link", NOT_SIGNED);
  const rows = checkValues(mod.share, payload.d);
  if (!rows || !placeMatches(r.place, mod.share.map, payload.d)) return message(r.base, 'Broken link', NOT_REAL);
  // Only a region the game has.
  let names = null;
  if (mod.share.map) {
    names = await loadRegionNames(r.base);
    if (mine !== turn) return;
    if (!names) {
      const again = el('button', { type: 'button', class: 'button' }, 'Try again');
      again.addEventListener('click', () => showShare(r, payload));
      return message(r.base, 'Something went wrong', "Couldn't load the list of regions, so this link can't be shown right now. Check your connection and try again.", [el('p', null, again)]);
    }
    if (!names.has(payload.d[mod.share.map.q] + ',' + payload.d[mod.share.map.r])) return message(r.base, 'Broken link', NOT_REAL);
  }

  document.title = `Shared ${mod.share.noun} · asciiwraps`;
  // The sharer's name comes from the link, so it carries a red asterisk that says
  // it isn't verified: as a tooltip, and under the heading once pressed (phones, keyboards).
  // The sharer's name big, the rest of the sentence smaller on the line under it.
  const rest = el('span', { class: 'rest' }, heading('', mod.share.noun).replace(/^Someone /, ''));
  const why = `"${payload.from}" was written by whoever made this link. It isn't verified.`;
  const note = el('p', { class: 'muted small', hidden: true }, why);
  const star = el('button', { type: 'button', class: 'unverified', title: why, ariaLabel: 'Name not verified', ariaExpanded: 'false' }, '*');
  star.addEventListener('click', () => { note.hidden = !note.hidden; star.ariaExpanded = String(!note.hidden); });
  const title = payload.from ? el('h1', null, payload.from, star, rest) : el('h1', null, 'Someone', rest);
  const parts = [el('span', { class: 'chip' }, mod.name), title, note];
  const look = markLook(mod.share.map, payload.d);
  const map = mapView(mod.share.map, payload.d, r.base, mod.share.noun, look);
  if (map) parts.push(el('div', { class: 'map-frame' }, map));
  // A placed item gets a card: its name with its icon, then where it is. Its icon and colour are drawn, so they need no
  // row. Other fields, and an item with no place, are plain rows.
  const placed = new Set([...(mod.share.map ? Object.values(mod.share.map) : []), ...look.drawn]);
  const shown = rows.filter(row => !placed.has(row.key));
  if (mod.share.map) {
    const first = shown.findIndex(row => typeof row.value === 'string');
    const name = first < 0 ? null : shown.splice(first, 1)[0].value;
    parts.push(placeCard(mod.share.map, payload.d, names, look, name));
  }
  if (shown.length) {
    const list = el('dl', { class: 'fields' });
    for (const row of shown) list.append(el('div', null, el('dt', null, row.label), el('dd', null, row.value)));
    parts.push(list);
  }

  const open = el('a', { class: 'button primary', href: appLink(r.name, r.data) }, mod.share.button);
  const hint = el('p', { class: 'hint', hidden: true },
    `Nothing opened? You need the asciiwraps modloader with ${mod.name} installed. `,
    el('a', { href: (document.getElementById('get-asciiwraps') || {}).href || RELEASES_URL }, 'Get the modloader'));
  let timer = 0;
  open.addEventListener('click', () => {
    left = false;
    hint.hidden = true;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!left && document.visibilityState === 'visible') hint.hidden = false; }, 2500);
  });
  // The button right under the details, with what it needs beside it.
  parts.push(el('div', { class: 'actions' }, open, el('span', { class: 'modname' }, 'Requires the', el('br'), el('b', null, mod.name), ' mod')), hint);
  show(...parts);
}

// Whether the page was left since the button was pressed: the app opened.
let left = false;
window.addEventListener('blur', () => { left = true; });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') left = true; });

// ---- the map above the details: the item's region as the game's World atlas
// draws it (pixelated terrain, region borders), cut off at the edges so the
// neighbouring regions show in part, and the game's waypoint mark on the spot.
const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, String(v));
  return node;
}
// A placed item's "color" and "icon" fields (the Waypoint Notebook mod's names): how its mark is drawn. Without them it
// is the mod's own default, a light blue pin.
function markLook(map, d) {
  const named = (list, v) => typeof v === 'string' && Object.hasOwn(list, v), has = { color: map && named(COLORS, d.color), icon: map && named(SPRITES, d.icon) };
  return { color: has.color ? COLORS[d.color] : DEFAULT_COLOR, icon: has.icon ? d.icon : 'pin', drawn: ['color', 'icon'].filter(k => has[k]) };
}
function markIcon(look, className) {
  const node = svg('svg', { class: className, viewBox: '0 0 13 13', 'shape-rendering': 'crispEdges', 'aria-hidden': 'true' });
  for (const [fill, d] of spritePaths(look.icon, look.color)) node.append(svg('path', { fill, d }));
  return node;
}

const VIEW_W = 140, VIEW_H = 70;          // picture pixels shown (a region is 53 tall)
function mapView(map, d, base, noun, look) {
  if (!map) return null;
  const q = d[map.q], r = d[map.r];
  const [cx, cy] = regionCentre(q, r);
  const [hx, hy] = toPx(cx, cy), [px, py] = toPx(cx + d[map.x], cy + d[map.y]);
  const x0 = Math.round(hx - VIEW_W / 2), y0 = Math.round(hy - VIEW_H / 2);
  const box = el('div', { class: 'map' });
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', `Map of the ${noun}'s region (${q}, ${r}), with the ${noun} marked`);

  // Terrain: the picture tiles under the view, drawn pixel for pixel.
  const canvas = el('canvas', { width: VIEW_W, height: VIEW_H });
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const T = MAP.tile;
  for (let ty = Math.floor(y0 / T); ty <= Math.floor((y0 + VIEW_H - 1) / T); ty++) {
    for (let tx = Math.floor(x0 / T); tx <= Math.floor((x0 + VIEW_W - 1) / T); tx++) {
      if (tx < 0 || ty < 0) continue;
      const img = new Image();
      img.onload = () => ctx.drawImage(img, tx * T - x0, ty * T - y0);
      img.src = `${base}uri/world/${tx}_${ty}.webp`;     // a tile of open sea has no file
    }
  }

  // Region borders, as the atlas draws them: 1.5 px, round ends; this region
  // in the "selected region" colour, 2.5 px, on top.
  const lines = svg('svg', { class: 'hexes', viewBox: `${x0} ${y0} ${VIEW_W} ${VIEW_H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const hexPath = (hq, hr) => 'M' + hexCorners(hq, hr).map(p => p[0].toFixed(2) + ',' + p[1].toFixed(2)).join(' L') + ' Z';
  const others = [];
  for (let dq = -2; dq <= 2; dq++) for (let dr = -2; dr <= 2; dr++) {
    if ((dq || dr) && Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)) <= 2) others.push(hexPath(q + dq, r + dr));
  }
  const line = (dPath, colour, width) => svg('path', { d: dPath, fill: 'none', stroke: colour, 'stroke-width': width,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke' });
  lines.append(line(others.join(' '), '#c4d29e', 1.5), line(hexPath(q, r), '#8ed1dd', 2.5));

  // The waypoint's own icon: a pin or flag stands on the spot, any other sits centred on it.
  const pin = markIcon(look, 'pin'), [fx, fy] = SPRITE_FOOT[look.icon] || [6.5, 6.5];
  pin.style.transform = `translate(${-fx / 13 * 100}%, ${-fy / 13 * 100}%)`;
  pin.style.left = ((px - x0) / VIEW_W * 100).toFixed(3) + '%';
  pin.style.top = ((py - y0) / VIEW_H * 100).toFixed(3) + '%';

  box.append(canvas, lines, pin);
  return box;
}

// ---- the card of a placed item: its icon and name, then the region (its
// realm small under it) beside the spot ("x 552 · y -137", "569 m E of the
// centre", with the wiki's little hex). The labels are there for screen readers only.
let regionNames = null;
async function loadRegionNames(base) {
  if (!regionNames) {
    regionNames = fetch(`${base}uri/regions.json`).then(res => (res.ok ? res.json() : null)).then(j => {
      const names = new Map();
      for (const row of (j && Array.isArray(j.regions) ? j.regions : [])) {
        if (Array.isArray(row) && typeof row[2] === 'string') names.set(row[0] + ',' + row[1], row[2]);
      }
      return names.size ? names : null;
    }).catch(() => null).then(names => { if (!names) regionNames = null; return names; });   // a failure isn't kept
  }
  return regionNames;
}

const COMPASS = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
function placeCard(map, d, names, look, name) {
  const x = d[map.x], y = d[map.y], metres = Math.round(Math.hypot(x, y));
  const where = metres < 1 ? 'At the centre'
    : `${metres} m ${COMPASS[(Math.round(Math.atan2(y, x) / (Math.PI / 4)) + 8) % 8]} of the centre`;
  const cell = (label, value, small) => el('div', null, el('dt', { class: 'unseen' }, label), el('dd', null, value), small ? el('dd', { class: 'sub' }, small) : '');
  const hex = svg('svg', { viewBox: '-900 -900 1800 1800', 'aria-hidden': 'true' });
  hex.append(svg('polygon', { points: '0,-850 736,-425 736,425 0,850 -736,425 -736,-425' }),
    svg('path', { d: 'M-90 0H90M0-90V90' }),
    svg('circle', { cx: x, cy: -y, r: 150 }));
  const spot = cell('Location', `x ${x} · y ${y}`, where);
  spot.className = 'spot';
  spot.title = `x ${x}, y ${y}: metres from the region centre, north up`;
  spot.children[1].prepend(hex);
  const card = el('div', { class: 'card' });
  if (name) card.append(el('h2', null, markIcon(look, 'mark'), el('span', null, name)));
  card.append(el('dl', { class: 'where' },
    cell('Region', names.get(d[map.q] + ',' + d[map.r]), map.realm ? REALMS[d[map.realm]] : ''),
    spot));
  return card;
}

function start() {
  turn++;
  const r = route(location.hostname, location.pathname, location.hash);
  if (r.kind === 'notfound') return message(r.base, 'Page not found', "There's nothing at this address.");
  if (r.kind === 'bare') return message(r.base, 'Shared links', 'Open a shared link to see it here.');
  if (r.kind === 'empty') return message(r.base, 'Part of the link is missing', 'Open the whole link from the message it was shared in.');
  if (r.kind === 'broken') return message(r.base, 'Broken link', BROKEN);
  const payload = decodeData(r.data);
  if (!payload) return message(r.base, 'Broken link', BROKEN);
  showShare(r, payload);
}

window.addEventListener('hashchange', start);   // another link pasted into the same tab
start();
