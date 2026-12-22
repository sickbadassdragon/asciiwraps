// ---- the player's state, from the mod API (the game's own data isn't visible to a mod) ----
// state.get() gives { inWorld, region, x, y, realm, theme }: region is the hex, x and y are metres from its centre (east and north positive),
// realm is "eu", "na" or "ap" (null until the game is ready).
let S = asciiwraps.state.get();
asciiwraps.state.subscribe(s => { S = s; });
const SEAM_R = 736;                    // metres from a zone's centre to each side of its hexagon (the Local map and minimap draw dots there)
// The region comes back as the game's id ("explore-p19-m12") or as plain numbers ("19,-12"): either way make it the id the World map uses
function zoneId(region) {
  if (typeof region !== 'string' || !region) return null;
  if (/^explore-[pm]\d+-[pm]\d+$/.test(region)) return region;
  const m = /(-?\d+)\D+?(-?\d+)/.exec(region);
  if (m) { const a = +m[1], b = +m[2]; return 'explore-' + (a < 0 ? 'm' : 'p') + Math.abs(a) + '-' + (b < 0 ? 'm' : 'p') + Math.abs(b); }
  return region;
}
const curZone = () => (S && S.inWorld) ? zoneId(S.region) : null;
const zoneNameFor = zone => {
  const n = zone && zoneNameFromMap(zone);
  if (n) return n;
  const w = items.find(x => x.zone === zone && x.zoneName);
  return w ? w.zoneName : '';
};

// ---- settings ----
const MARKER_FILL = '#9fe0ff';   // my markers (the game's own are yellow)
const SYNC_MS = 1000;            // how often markers and the panel are refreshed
const CALIB_MS = 3000;           // how often the map fit is re-measured from the drawn hexes

// ---- icons and colours (each waypoint can have its own; none chosen = the default look for that map) ----
// icons:start (the same lines are in the mod's mod.js and the website's uri/marks.js; waypoint-sharing/check.mjs compares them)
// Pixel art, 11 wide: h light, o the waypoint's colour, s shade, w glint, n wood or stone, d dark. A dark outline is added around it.
const SPRITES = {
  flag: '.n........./.nhhh..hhh./.nhoohhooo./.nhooooooo./.noooooooo./.nooossooo./.nsss..sss./.n........./.n........./.n........./.n.........',
  pin: '...hhhhh.../..hhoooos../.hhodddoos./.hoodddoos./.hoodddoos./..hooooos../...hooos.../....hos..../....hos..../.....o...../.....s.....',
  star: '.....h...../.....h...../....hoo..../....hoo..../hhhhhoooooo/.hhoooooos./..hoooooo../..hoooooo../..hoo.oos../.hoo...oos./.s.......s.',
  heart: '..hh...oo../.hhhh.oooo./hhwhooooooo/hhoooooooos/hooooooooos/.hooooooos./..hooooos../...hooos.../....oos..../.....s.....',
  cross: '.hh.....oo./hhoo...oooo/.hooo.oooo./..hooooos../...hooos.../..hooooos../.hooo.ooos./hooo...ooos/.ss.....ss.',
  gem: '..hhhhhhh../.hwhooooos./hhhhooooooo/.hooooooos./..hooooos../...hooos.../....hos..../.....s.....',
  home: '.....h...../....hho..../...hhooo.../..hhooooo../.hhooooooo./hhooooooooo/.nnnnnnnnn./.nnndddnnn./.nnndddnnn./.nnndddnnn.',
  shop: '...h.h.h.../....hoo..../....nnn..../...hhooo.../..hhoooos../.hhoooooos./.hooooooos./.hooooooos./.hooooooos./..sssssss..',
  chest: '.hhhhhhhhh./hhoooooooos/hooooooooos/ddddnnndddd/hooonnnooos/hoooonoooos/hooooooooos/hooooooooos/sssssssssss',
  skull: '..hhhhhhh../.hhoooooos./.hooooooos./.hddooodds./.hddooodds./.hooodooos./..hooooos../...ododo.../...ododo...',
  sword: '.....h...../....hos..../....hos..../....hos..../....hos..../....hos..../....hos..../..nnnnnnn../.....n...../.....n...../....nnn....',
  pickaxe: '..hhhhhhh../.hoooooooo./hoo..n..oos/ho...n...os/o....n....s/.....n...../.....n...../.....n...../.....n...../.....n...../.....n.....',
  tree: '.....h...../....hoo..../...hhooo.../....hoo..../...hhooo.../..hhoooos../...hhooo.../..hhoooos../.hhoooooos./....nnn..../....nnn....',
  herb: '....hho..../....hoo..../.hhhwwwooo./.hoowwwoos./.ooowwwsss./....oos..../....oss..../.....n...../..nn.n...../...nnn...../.....n.....',
  fish: '...hhhh...h/..hooooo.ho/.hdoooooooo/hoooooooooo/.oooooooooo/..sssoo..so/....ss....s',
  campfire: '.....h...../....hh...../....hoh..../..h.hooh.../..hhooooh../..hoowwoo../..hoowwoo../...oowwo.../.nn.....nn./..nnnnnnn../.nn.....nn.',
  boat: '.....n...../.....nh..../.....nho.../.....nhoo../.....nhooo./.....nhoooo/.....n...../nnnnnnnnnnn/.nnnnnnnnn./..nnnnnnn..',
  cave: '...hhhhh.../..hhooooo../.hhoooooos./.hoodddoos./hoodddddoos/hoodddddoos/hoodddddoos/hoodddddoos/oodddddddss',
  circle: '...hhhhh.../..hhoooos../.hhoooooos./.hooooooos./.hooooooos./.hooooooos./.oooooosss./..oooosss../...sssss...',
  square: '.hhhhhhhhh./.hooooooos./.hooooooos./.hooooooos./.hooooooos./.hooooooos./.hooooooos./.hooooooos./.sssssssss.',
  triangle: '.....h...../....hoo..../....hoo..../...hooos.../...hooos.../..hooooos../..hooooos../.hooooooos./.sssssssss.',
};
const OLD_ICONS = ['circle', 'square', 'triangle'];   // from before the pixel art: still drawn, no longer offered
const SPRITE_FOOT = { pin: [6.5, 12], flag: [2.5, 12] };   // the point of the drawing that marks the spot, else its middle
const spriteMix = (c, to, a) => '#' + [1, 3, 5].map(i => Math.round(parseInt(c.slice(i, i + 2), 16) * (1 - a) + to * a).toString(16).padStart(2, '0')).join('');
const spriteShapes = {};
// One icon in one colour, as [[fill, path data], ...] to draw in this order on a 13 x 13 grid.
function spritePaths(name, colour) {
  if (!Object.hasOwn(SPRITES, name)) name = 'pin';
  if (!spriteShapes[name]) {
    const rows = SPRITES[name].split('/'), top = 1 + Math.floor((11 - rows.length) / 2);
    const at = (x, y) => (rows[y] || '')[x] || '.', near = (x, y) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => at(x + a, y + b) !== '.');
    const path = has => {
      let d = '';
      for (let y = -1; y <= rows.length; y++) for (let x = -1; x < 12; x++) {
        let n = 0;
        while (x + n < 12 && has(x + n, y)) n++;
        if (n) { d += `M${x + 1} ${y + top}h${n}v1h-${n}z`; x += n; }
      }
      return d;
    };
    // The outline and the colour lie under the rest, so no gap shows between two tones at any size.
    spriteShapes[name] = [['line', path(near)], ['o', path((x, y) => at(x, y) !== '.')], ...['h', 's', 'w', 'n', 'd'].map(t => [t, path((x, y) => at(x, y) === t)])].filter(s => s[1]);
  }
  const fill = { line: '#0a140e', o: colour, h: spriteMix(colour, 255, .45), s: spriteMix(colour, 0, .32), w: '#fffbe6', n: '#d9c9a0', d: '#17201a' };
  return spriteShapes[name].map(([t, d]) => [fill[t], d]);
}
// icons:end
const COLORS = ['#ff6b6b', '#ffa94d', '#ffe066', '#8ce99a', '#4dabf7', '#b197fc', '#f783ac', '#f1f3f5'];
const colorOf = w => /^#[0-9a-f]{6}$/i.test(w.color || '') ? w.color : MARKER_FILL;
const iconName = w => (Object.hasOwn(SPRITES, w.icon || '') ? w.icon : 'pin');   // 'pin' when none is chosen
// The drawing itself, 13 x 13, and a whole picture of it.
const iconArt = (w, colour) => spritePaths(iconName(w), colour || colorOf(w)).map(([f, d]) => '<path fill="' + f + '" d="' + d + '"/>').join('');
const iconSvg = (w, size, colour) => '<svg viewBox="0 0 13 13" width="' + size + '" height="' + size + '" shape-rendering="crispEdges" aria-hidden="true">' + iconArt(w, colour) + '</svg>';
// The same for a map: size across in the map's units, the spot at 0,0.
const iconMark = (w, size) => {
  const [x, y] = SPRITE_FOOT[iconName(w)] || [6.5, 6.5], k = size / 13;
  return '<g class="art" shape-rendering="crispEdges" transform="scale(' + k + ') translate(' + -x + ' ' + -y + ')">' + iconArt(w) + '</g>';
};

const ac = new AbortController();
const NS = 'http://www.w3.org/2000/svg';

// ---- storage ----
const ls = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
const mem = {};
const storageOk = (() => { try { localStorage.setItem('wpProbe', '1'); const ok = localStorage.getItem('wpProbe') === '1'; localStorage.removeItem('wpProbe'); return ok; } catch { return false; } })();
if (!storageOk) {   // keep working in memory so the notebook is still usable this session
  ls.get = (k, d) => (k in mem ? mem[k] : d);
  ls.set = (k, v) => { mem[k] = v; return true; };
}
const validWp = w => !!w && typeof w.id === 'string' && typeof w.name === 'string' &&
  typeof w.zone === 'string' && Number.isFinite(w.x) && Number.isFinite(w.y);
const raw = ls.get('myWaypoints', []);
// The rest is optional text: anything else there (a backup edited by hand) is dropped, so it can't trip the list
const tidyWp = w => { for (const k of ['zoneName', 'color', 'icon', 'group', 'realm']) if (k in w && typeof w[k] !== 'string') delete w[k]; return w; };
let items = Array.isArray(raw) ? raw.filter(validWp).map(tidyWp) : [];
// Groups: each waypoint can belong to one group; a hidden group's waypoints disappear from every map and the compass
const validGroup = g => !!g && typeof g.id === 'string' && typeof g.name === 'string';
const rawGroups = ls.get('myWaypointGroups', []);
let groups = Array.isArray(rawGroups) ? rawGroups.filter(validGroup).map(g => ({ id: g.id, name: g.name, hidden: !!g.hidden })) : [];
let groupTarget = ls.get('myWaypointGroupTarget', null);   // new waypoints go into this group (null = none)
const groupOf = w => (w && w.group) ? groups.find(g => g.id === w.group) || null : null;
const isShown = w => { const g = groupOf(w); return !g || !g.hidden; };  // a waypoint whose group is gone counts as ungrouped
const targetGroup = () => (groupTarget && groups.some(g => g.id === groupTarget)) ? groupTarget : undefined;
const save = () => { const ok = ls.set('myWaypoints', items); ls.set('myWaypointGroups', groups); ls.set('myWaypointGroupTarget', groupTarget); return ok; };   // whether the waypoints are kept
let showMine = ls.get('myWaypointsShow', true) !== false;
const HEX_R = SEAM_R * 2 / Math.sqrt(3);   // metres from the centre to a corner: 850
let calib = null;   // { m: [a,b,c,d] }: map offset = [[a,b],[c,d]] * (x,y), from the size the hexes are drawn at

let ctx = null;          // where you last right-clicked on the World map
let pollTimer = null;
let mapSvg = null, layer = null, lastScale = 0, lastCalib = 0, scaleRef = null, mapWasSeen = false;
let dlgId = null;
let collapsed = new Set(ls.get('myWaypointCollapsed', []));   // 'general' or a group id: sections folded shut
let editGroup = null;        // id of the group being renamed, or null when the box adds a new one
let confirmDel = null, confirmTimer = null;
const expand = key => { if (collapsed.delete(key || 'general')) ls.set('myWaypointCollapsed', [...collapsed]); };
const markers = new Map(); // id -> { g, x, y }

const newId = () => { try { return crypto.randomUUID(); } catch { return 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); } };
const round2 = n => Math.round(n * 100) / 100;
const isVis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };

// ---- panel and dialog (inside one shadow root so the game's styles can't touch them) ----
const root = asciiwraps.ui.panel();
const host = root.host;
root.innerHTML = `
<style>
  * { box-sizing: border-box; }
  .box, .d { background: rgba(10,20,14,.95); border: 1px solid #e0c070; color: #e0c070; font: 12px monospace; }
  .box { position: fixed; right: 20px; top: 480px; width: 280px; }
  .bar { display: flex; justify-content: space-between; gap: 10px; padding: 4px 8px; border-bottom: 1px solid #e0c070; cursor: move; user-select: none; font-size: 13px; }
  .x { cursor: pointer; opacity: .6; padding: 0 5px; font-size: 14px; line-height: 14px; }
  .box.min { width: 200px; }
  .title { white-space: nowrap; }
  .box.min > :not(.bar) { display: none !important; }
  .box.min .bar { border-bottom: 0; }
  .title { cursor: pointer; }
  .x:hover { opacity: 1; }
  .save { display: flex; gap: 6px; padding: 6px 8px; }
  div.field { display: block; min-width: 0; }
  .save div.field { flex: 1; height: 26px; }
  button { background: rgba(0,0,0,.4); color: #e0c070; border: 1px solid #e0c070; font: 12px monospace; padding: 3px 8px; cursor: pointer; white-space: nowrap; }
  button:hover { background: rgba(224,192,112,.15); }
  .list { max-height: 56vh; overflow: auto; border-top: 1px solid rgba(224,192,112,.3); }
  .grp { border-top: 1px solid rgba(224,192,112,.3); }
  .gadd { display: flex; gap: 6px; padding: 5px 8px 3px; }
  .gadd div.field { flex: 1; height: 24px; }
  .gnote { display: flex; justify-content: space-between; gap: 8px; padding: 0 8px 5px; font-size: 10px; opacity: .55; }
  .sec { border-top: 1px solid rgba(224,192,112,.3); }
  .sh { display: flex; align-items: center; gap: 6px; padding: 4px 8px; font-size: 12px; background: rgba(224,192,112,.08); user-select: none; }
  .sh .car { cursor: pointer; width: 10px; flex: none; }
  .sh .sn { flex: 1; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sh .eye { flex: none; width: 20px; padding: 0; text-align: center; }
  .sh .tgb { flex: none; padding: 0 5px; font-size: 10px; opacity: .6; }
  .sh.tg .tgb { color: #9fe0ff; border-color: #9fe0ff; opacity: 1; }
  .sh.off .sn { opacity: .45; text-decoration: line-through; }
  .sh .lk { font-size: 10px; opacity: .75; }
  .sec .empty { padding: 5px 8px; }
  .item.off { opacity: .45; }
  .item { padding: 5px 8px; border-bottom: 1px solid rgba(224,192,112,.15); cursor: pointer; }
  .item:hover, .item.hl { background: rgba(159,224,255,.18); }
  .sub { font-size: 10px; opacity: .6; }
  .empty { padding: 10px 8px; opacity: .55; }
  .foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 8px; padding: 3px 8px 5px; font-size: 10px; border-top: 1px solid rgba(224,192,112,.25); opacity: .65; }
  .lk { cursor: pointer; text-decoration: underline; font-weight: normal; }
  .d { position: fixed; display: none; width: 310px; padding: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.6); }
  .d div.field { width: 100%; height: 32px; margin-top: 6px; }
  .d .sub { margin: 5px 0 8px; }
  .d .lbl { font-size: 10px; opacity: .6; margin: 2px 0 3px; }
  .d .pick { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; }
  .d .pick button { flex: none; padding: 0; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; }
  .d .pick.ip { gap: 2px; }
  .d .pick.ip button { width: 30px; height: 30px; }
  .d .pick.ip svg { display: block; }
  .d .pick button.on { outline: 2px solid #fff; outline-offset: 1px; }
  .d .pick .sw { width: 20px; height: 20px; border-radius: 50%; }
  .item .top { display: flex; align-items: center; gap: 6px; }
  .item .top svg { flex: none; display: block; }
  .d .pick.gp button { width: auto; height: 22px; padding: 0 7px; font-size: 11px; }
  .d .b { display: flex; gap: 6px; }
  .d .dm { font-size: 11px; margin-top: 7px; color: #9fe0ff; }
  .d .dm:empty { display: none; }
  .d button { flex: 1; padding: 5px 6px; }
</style>
<div class="box">
  <div class="bar"><span class="title">My waypoints</span><span class="x"></span></div>
  <div class="save"><div class="field nm"></div><button class="sv">Save here</button></div>
  <div class="grp">
    <div class="gadd"><div class="field gn"></div><button class="gb">Add group</button></div>
    <div class="gnote"><span>"+" on a group: new waypoints go in it</span><b class="lk sa" title="Show every group">show all</b></div>
  </div>
  <div class="list"></div>
  <div class="imp" style="display:none;padding:6px 8px;border-top:1px solid rgba(224,192,112,.3)">
    <div class="sub impnote" style="margin-bottom:5px"></div>
    <div style="display:flex;gap:6px"><div class="field ib" style="flex:1;height:26px"></div><button class="ig">Import</button><button class="ic">Close</button></div>
  </div>
  <div class="foot"><span class="status"></span><span><b class="lk ex">export</b> &middot; <b class="lk im">import</b></span></div>
</div>
<div class="d">
  <div>My waypoint</div>
  <div class="field dn"></div>
  <div class="sub dz"></div>
  <div class="lbl">Colour</div><div class="pick cp"></div>
  <div class="lbl">Icon</div><div class="pick ip"></div>
  <div class="lbl">Group</div><div class="pick gp"></div>
  <div class="b"><button class="ds">Save</button><button class="dh" title="Copy a link to this waypoint">Share</button><button class="dr">Remove</button><button class="dc">Close</button></div>
  <div class="dm"></div>
</div>`;

const $ = s => root.querySelector(s);

// Text boxes. The game listens for keys on the whole page and can't tell that a box inside this panel is a text box (the panel
// is a shadow root, so the game only sees the panel itself), which made typing set off its keybinds. So each text box is a real
// <input> placed straight on the page, laid over an empty slot in the panel and kept lined up with it. The game already
// ignores keys typed into its own inputs, and these are the same thing. It behaves like an <input>.
const overlays = [];
(() => {
  const st = document.createElement('style');
  st.textContent = 'input[data-wp-input]::placeholder{color:#e0c070;opacity:.5}input[data-wp-input]::selection{background:rgba(224,192,112,.35)}';
  (document.head || document.documentElement).appendChild(st);
})();
function inputFrame(slot, placeholder, size, pad) {
  const input = document.createElement('input');
  input.setAttribute('data-wp-input', '1');
  input.spellcheck = false; input.autocomplete = 'off'; input.placeholder = placeholder;
  input.style.cssText = 'position:fixed;display:none;box-sizing:border-box;margin:0;outline:none;background:rgba(0,0,0,.55);color:#e0c070;' +
    'border:1px solid #e0c070;border-radius:0;font:' + size + 'px monospace;padding:' + pad + ';z-index:2147483001;';
  document.documentElement.appendChild(input);
  for (const t of ['keydown', 'keyup', 'keypress']) input.addEventListener(t, e => e.stopPropagation());
  overlays.push({ slot, input });
  return {
    input,
    get value() { return input.value; },
    set value(v) { input.value = v; },
    focus() { input.focus(); },
    select() { input.select(); },
    blur() { input.blur(); },
    addEventListener(type, fn) { input.addEventListener(type, fn); },
  };
}
// The boxes are measured only for a moment after something may have moved them, not on every frame of the game
let followUntil = 0;
const followInputs = () => { followUntil = performance.now() + 500; };
for (const t of ['pointerdown', 'mousedown', 'mouseup', 'click', 'wheel', 'keydown']) host.addEventListener(t, followInputs, { capture: true, passive: true });
window.addEventListener('resize', followInputs);
function syncInputs() {                       // keep every text box exactly over its slot (hidden when the slot is hidden)
  const d = dlgId ? dlgEl.getBoundingClientRect() : null;
  for (const o of overlays) {
    const r = o.slot.getBoundingClientRect(), st = o.input.style;
    // The boxes lie over everything of mine, so one the dialog covers has to go while it is open
    const covered = d && !dlgEl.contains(o.slot) && r.left < d.right && r.right > d.left && r.top < d.bottom && r.bottom > d.top;
    if (r.width > 0 && r.height > 0 && !covered) {
      st.display = 'block';
      st.left = r.left + 'px'; st.top = r.top + 'px'; st.width = r.width + 'px'; st.height = r.height + 'px';
    } else if (st.display !== 'none') st.display = 'none';
  }
}

const box = $('.box'), bar = $('.bar'), title = $('.title');
const listEl = $('.list'), status = $('.status'), dlgEl = $('.d'), dSub = $('.dz');
const nm = inputFrame($('.nm'), 'Name (optional)', 12, '4px 6px');
const dName = inputFrame($('.dn'), '', 13, '6px 8px');
const gName = inputFrame($('.gn'), 'New group name', 12, '3px 6px');
const iBox = inputFrame($('.ib'), 'paste the backup here', 12, '4px 6px');
// The x shrinks the panel to its title bar (still draggable); the + on the bar, a double-click on the title or Alt+M opens it again.
// The choice is remembered, and the bar is always on screen, so the panel can't get lost.
let minimised = !!ls.get('wpMin', false);
function setMin(v, init) {
  minimised = !!v;
  box.classList.toggle('min', minimised);
  followInputs();
  $('.x').textContent = minimised ? '+' : '\u2013';
  $('.x').title = minimised ? 'open the panel (Alt+M)' : 'shrink to a bar (Alt+M toggles)';
  if (init) return;
  if (minimised) closeDialog();
  ls.set('wpMin', minimised);
}
setMin(minimised, true);
$('.x').addEventListener('click', () => setMin(!minimised));
$('.title').addEventListener('dblclick', () => setMin(!minimised));
window.addEventListener('keydown', e => {                      // Alt+M shrinks or opens the panel
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (e.altKey && !e.shiftKey && e.code === 'KeyM') { e.preventDefault(); setMin(!minimised); }
}, { capture: true, signal: ac.signal });

// Keep clicks and keys on the panel and dialog away from the game (mouseup is NOT blocked, so drags can end)
for (const el of [box, dlgEl]) {
  for (const t of ['mousedown', 'click', 'dblclick', 'contextmenu', 'wheel', 'keydown', 'keyup', 'keypress']) {
    el.addEventListener(t, e => e.stopPropagation());
  }
}

// Drag the panel by its title bar (position is remembered)
const sp = ls.get('wpPanelPos', null);
if (sp && sp.left) { box.style.left = sp.left; box.style.top = sp.top; box.style.right = 'auto'; }
let drag = null;
const endDrag = () => { if (drag) { drag = null; ls.set('wpPanelPos', { left: box.style.left, top: box.style.top }); } };
bar.addEventListener('mousedown', e => {
  if (e.button !== 0) return;
  drag = { x: e.clientX - box.offsetLeft, y: e.clientY - box.offsetTop };
  e.preventDefault();
});
window.addEventListener('mousemove', e => {
  if (!drag) return;
  if (!(e.buttons & 1)) { endDrag(); return; }
  box.style.left = e.clientX - drag.x + 'px';
  box.style.top = e.clientY - drag.y + 'px';
  followInputs();
  box.style.right = 'auto';
}, { capture: true, signal: ac.signal });
window.addEventListener('mouseup', endDrag, { capture: true, signal: ac.signal });
window.addEventListener('blur', endDrag, { signal: ac.signal });


// If the panel ends up off screen (a saved position from a bigger window, or a drag that went too far), put it back
function keepOnScreen() {
  if (box.style.display === 'none') return;
  const r = box.getBoundingClientRect();
  if (!(r.width > 0)) return;
  const off = r.right < 60 || r.left > innerWidth - 60 || r.bottom < 30 || r.top > innerHeight - 30 || r.top < 0;
  if (!off) return;
  box.style.left = Math.max(8, innerWidth - r.width - 20) + 'px';
  box.style.top = '80px';
  box.style.right = 'auto';
  followInputs();
  ls.set('wpPanelPos', { left: box.style.left, top: box.style.top });
}
keepOnScreen();

// ---- status line ----
let stTimer = null;
function foot() {
  if (stTimer) return;
  const z = S && S.inWorld && S.region ? zoneId(S.region) : null;
  status.textContent = !storageOk ? 'storage unavailable: waypoints are not kept after a reload'
    : (z && !parseZone(z)) ? 'unknown region format: ' + S.region
    : calib ? 'map placed by hex size' : 'open the World map once';
}
function say(msg) {
  followInputs();
  status.textContent = msg;
  clearTimeout(stTimer);
  stTimer = setTimeout(() => { stTimer = null; foot(); }, 3500);
}

// ---- position ----
function posNow() {
  if (!S || !S.inWorld || !Number.isFinite(S.x) || !Number.isFinite(S.y)) return null;
  const zone = zoneId(S.region);
  if (!zone) return null;
  return { zone, x: S.x, y: S.y };
}
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const bearing = (dx, dy) => DIRS[Math.round(((Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360) / 45) % 8]; // north is +y

const REALMS = { eu: 'Europe', na: 'North America', ap: 'Asia Pacific' };
const curRealm = () => (S && REALMS[S.realm]) ? S.realm : undefined;
const otherRealm = w => !!(REALMS[w.realm] && curRealm() && w.realm !== curRealm());   // saved or shared on another realm than this one
// The region's name, or its place on the hex grid until the World map has been open (that is where names come from)
const placeName = w => { const h = parseZone(w.zone); return w.zoneName || (h ? 'Region ' + h[0] + ', ' + h[1] : w.zone); };

function subText(w, p) {
  if (otherRealm(w)) return REALMS[w.realm] + ' \u00B7 ' + placeName(w);
  if (p && p.zone === w.zone) {
    const dx = w.x - p.x, dy = w.y - p.y;
    return 'here \u00B7 ' + Math.round(Math.hypot(dx, dy)) + ' m ' + bearing(dx, dy);
  }
  return placeName(w);
}

// ---- the list ----
const rows = new Map(); // id -> { row, n, s, w }
let listZone = null;

function updateSubs() {
  const p = posNow();
  for (const r of rows.values()) {
    const sub = subText(r.w, p);
    if (r.s.textContent !== sub) r.s.textContent = sub;
    if (r.n.textContent !== r.w.name) r.n.textContent = r.w.name;
    r.row.classList.toggle('off', !isShown(r.w));
  }
}
function renderList() {
  followInputs();
  const p = posNow();
  const dist = w => (p && w.zone === p.zone && !otherRealm(w)) ? Math.hypot(w.x - p.x, w.y - p.y) : Infinity;
  const cmp = (a, b) => (dist(a) - dist(b)) || (a.zoneName || '').localeCompare(b.zoneName || '') || a.name.localeCompare(b.name);
  listEl.textContent = '';
  rows.clear();
  listZone = p ? p.zone : null;
  const tgt = targetGroup();
  const sections = [{ key: 'general', name: 'General', g: null }, ...groups.map(g => ({ key: g.id, name: g.name, g }))];
  for (const sec of sections) {
    const mine = items.filter(w => sec.g ? w.group === sec.g.id : !groupOf(w)).sort(cmp); // a waypoint whose group is gone falls back to General
    const open = !collapsed.has(sec.key);
    const isTgt = sec.g ? tgt === sec.g.id : !tgt;
    const wrap = document.createElement('div');
    wrap.className = 'sec';
    const head = document.createElement('div');
    head.className = 'sh' + (sec.g && sec.g.hidden ? ' off' : '') + (isTgt ? ' tg' : '');
    head.dataset.k = sec.key;
    head.innerHTML = '<span class="car" data-a="col"></span>' + (sec.g ? '<button class="eye" data-a="eye"></button>' : '') +
      '<span class="sn" data-a="col"></span><button class="tgb" data-a="tg"></button>' +
      (sec.g ? '<b class="lk" data-a="ed">edit</b><b class="lk" data-a="x"></b>' : '');
    head.querySelector('.car').textContent = open ? '▾' : '▸';
    head.querySelector('.sn').textContent = sec.name + ' (' + mine.length + ')';
    head.querySelector('.tgb').textContent = isTgt ? 'new here' : '+';
    head.querySelector('.tgb').title = isTgt ? 'New waypoints go in this section' : 'Put new waypoints in this section';
    if (sec.g) {
      head.querySelector('.eye').textContent = sec.g.hidden ? '○' : '●';
      head.querySelector('.eye').title = sec.g.hidden ? 'Show this group on the maps' : 'Hide this group from the maps';
      head.querySelector('[data-a="x"]').textContent = confirmDel === sec.g.id ? 'sure?' : 'x';
      head.querySelector('[data-a="x"]').title = 'Delete the group (its waypoints move to General)';
    }
    wrap.appendChild(head);
    if (open) {
      const body = document.createElement('div');
      if (!mine.length) {
        const d = document.createElement('div');
        d.className = 'empty';
        d.textContent = sec.g ? 'Empty. Assign waypoints from their dialog, or use "new here".' : (items.length ? 'Nothing here.' : 'Nothing saved. Right-click a hex on the World map, or press "Save here".');
        body.appendChild(d);
      }
      for (const w of mine) {
        const row = document.createElement('div');
        row.className = 'item';
        const top = document.createElement('div');
        top.className = 'top';
        const ic = document.createElement('span');
        ic.innerHTML = iconSvg(w, 13);
        const n = document.createElement('div');
        top.append(ic, n);
        const s = document.createElement('div');
        s.className = 'sub';
        row.append(top, s);
        row.addEventListener('click', e => openDialog(w.id, e.clientX, e.clientY));
        body.appendChild(row);
        rows.set(w.id, { row, n, s, w });
      }
      wrap.appendChild(body);
    }
    listEl.appendChild(wrap);
  }
  $('.sa').style.display = groups.some(g => g.hidden) ? '' : 'none';
  $('.gb').textContent = editGroup ? 'Rename' : 'Add group';
  updateSubs();
  title.textContent = 'My waypoints (' + items.length + ')';
}
function highlight(id) {
  const r = rows.get(id);
  if (!r) return;
  r.row.classList.add('hl');
  r.row.scrollIntoView({ block: 'nearest' });
  setTimeout(() => r.row.classList.remove('hl'), 1500);
}
function commit() { save(); renderList(); syncMarkers(); }

// ---- the name dialog (rename or remove) ----
function openDialog(id, cx, cy) {
  const w = items.find(x => x.id === id);
  if (!w) return;
  dlgId = id;
  dName.value = w.name;
  dSub.textContent = (otherRealm(w) ? REALMS[w.realm] + ' \u00B7 ' : '') + placeName(w) + '  x ' + w.x + ' \u00B7 y ' + w.y;
  dlgSay('');
  dlgEl.style.display = 'block';
  refreshPickers();
  dlgEl.style.left = Math.max(8, Math.min(cx + 10, innerWidth - 322)) + 'px';
  dlgEl.style.top = Math.max(8, Math.min(cy + 10, innerHeight - 395)) + 'px';
  syncInputs();
  followInputs();
  setTimeout(() => { dName.focus(); dName.select(); }, 0);
}
// colour and icon pickers: a change applies straight away; clicking the chosen one again goes back to the default
const cp = $('.cp'), ip = $('.ip');
const dflt = document.createElement('button');
dflt.className = 'sw'; dflt.title = 'default colour'; dflt.style.background = MARKER_FILL; dflt.dataset.c = '';
cp.appendChild(dflt);
for (const c of COLORS) {
  const b = document.createElement('button');
  b.className = 'sw'; b.style.background = c; b.dataset.c = c; b.title = c;
  cp.appendChild(b);
}
for (const k of Object.keys(SPRITES)) {
  const b = document.createElement('button');
  b.dataset.k = k; b.title = k;
  ip.appendChild(b);
}
const gp = $('.gp');
function renderDlgGroups(w) {
  gp.textContent = '';
  const mk = (label, id) => {
    const b = document.createElement('button');
    b.textContent = label; b.dataset.g = id;
    b.classList.toggle('on', (w && w.group || '') === id);
    gp.appendChild(b);
  };
  mk('General', '');
  for (const g of groups) mk(g.name, g.id);
}
gp.addEventListener('click', e => {
  const b = e.target.closest('button'); const w = items.find(x => x.id === dlgId);
  if (!b || !w) return;
  if (b.dataset.g) w.group = b.dataset.g; else delete w.group;
  expand(w.group);
  commit(); refreshPickers();
});
function refreshPickers() {
  const w = items.find(x => x.id === dlgId);
  renderDlgGroups(w);
  const c = w && colorOf(w) !== MARKER_FILL ? colorOf(w).toLowerCase() : '';
  cp.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.c === c));
  ip.querySelectorAll('button').forEach(b => {
    const k = b.dataset.k, on = !!w && w.icon === k, colour = w ? colorOf(w) : MARKER_FILL;
    b.classList.toggle('on', on);
    b.style.display = OLD_ICONS.includes(k) && !on ? 'none' : '';
    if (b.dataset.c !== colour) { b.dataset.c = colour; b.innerHTML = iconSvg({ icon: k }, 26, colour); }   // in the waypoint's own colour
  });
}
cp.addEventListener('click', e => {
  const b = e.target.closest('button'); const w = items.find(x => x.id === dlgId);
  if (!b || !w) return;
  if (b.dataset.c && w.color !== b.dataset.c) w.color = b.dataset.c; else delete w.color;
  commit(); refreshPickers();
});
ip.addEventListener('click', e => {
  const b = e.target.closest('button'); const w = items.find(x => x.id === dlgId);
  if (!b || !w) return;
  if (w.icon !== b.dataset.k) w.icon = b.dataset.k; else delete w.icon;
  commit(); refreshPickers();
});
function closeDialog() { dlgId = null; dlgEl.style.display = 'none'; dName.blur(); followInputs(); }
$('.ds').addEventListener('click', () => {
  const w = items.find(x => x.id === dlgId);
  if (w && dName.value.trim()) { w.name = dName.value.trim(); commit(); }
  closeDialog();
});
$('.dr').addEventListener('click', () => {
  if (dlgId) { items = items.filter(x => x.id !== dlgId); commit(); }
  closeDialog();
});
$('.dc').addEventListener('click', closeDialog);
dName.addEventListener('keydown', e => {
  if (e.key === 'Enter') $('.ds').click();
  else if (e.key === 'Escape') closeDialog();
});
window.addEventListener('mousedown', e => {
  const path = e.composedPath();                                  // the text boxes are not inside the panel's own element
  if (dlgId && !path.includes(host) && !overlays.some(o => path.includes(o.input))) closeDialog(); // a click outside closes it
}, { capture: true, signal: ac.signal });

// ---- sharing: a link to one waypoint ----
// The link holds the name, the spot in whole metres, the realm, and the colour and icon by name (manifest "share"). Someone who opens
// it is asked by the app first; on-share.js then leaves the waypoint in this mod's own storage, one entry each ('shared:...'), and
// it is moved into the list here: at once when the game is open, else at the next start.
const COLOR_NAMES = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'white'];   // same order as COLORS
const NAME_MAX = 60;
const share = asciiwraps.share;      // missing in apps from before share links
const HIDDEN = /[\x00-\x1f\x7f-\x9f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff9-\ufffb\p{Cs}\p{Co}\u{e0000}-\u{e0fff}]+/gu;   // what a link may not hold
function cleanName(s) {
  let out = '';
  for (const c of String(s).replace(HIDDEN, ' ').replace(/(\p{M}{3})\p{M}+/gu, '$1').trim()) { if (out.length + c.length > NAME_MAX) break; out += c; }
  return out.trim();
}
function dlgSay(msg) { $('.dm').textContent = msg; }

function shareData(w) {               // what the link holds, or a text saying why it can't be shared
  const h = parseZone(w.zone);
  if (!h) return 'Only waypoints on the World map can be shared.';
  const realm = REALMS[w.realm] ? w.realm : curRealm();   // older waypoints don't say which realm they are on
  if (!realm) return 'Enter the world once, then share it.';
  const d = { name: cleanName(w.name) || 'Waypoint', q: h[0], r: h[1], x: Math.round(w.x) || 0, y: Math.round(w.y) || 0, realm };
  const c = COLORS.indexOf(colorOf(w).toLowerCase());
  if (c >= 0) d.color = COLOR_NAMES[c];
  if (Object.hasOwn(SPRITES, w.icon || '')) d.icon = w.icon;
  return d;
}
$('.dh').addEventListener('click', async () => {
  const w = items.find(x => x.id === dlgId);
  if (!w) return;
  if (dName.value.trim() && dName.value.trim() !== w.name) { w.name = dName.value.trim(); commit(); }   // share it under the name you see
  const d = shareData(w);
  let msg = d;
  if (typeof d !== 'string') {
    try { await share.copyLink(d); msg = 'Link copied. Paste it to a friend.'; }
    catch (e) { msg = /one link a second/.test(e && e.message) ? 'One moment, then press Share again.' : 'Could not make a link: ' + (e && e.message || e); }
  }
  if (dlgId === w.id) dlgSay(msg);
});
if (!share || typeof share.copyLink !== 'function') $('.dh').style.display = 'none';

// A waypoint from a link, into the list. Returns it, or null when it is already there. Colour and icon count only if they are known names.
function addShared(d) {
  const zone = 'explore-' + (d.q < 0 ? 'm' : 'p') + Math.abs(d.q) + '-' + (d.r < 0 ? 'm' : 'p') + Math.abs(d.r);
  const there = items.find(w => w.zone === zone && Math.round(w.x) === d.x && Math.round(w.y) === d.y && w.name === d.name && (!w.realm || w.realm === d.realm));
  if (there) return null;
  const w = { id: newId(), name: d.name, zone, zoneName: zoneNameFor(zone), x: d.x, y: d.y, realm: d.realm, t: Date.now() };
  const c = COLOR_NAMES.indexOf(d.color);
  if (c >= 0) w.color = COLORS[c];
  if (typeof d.icon === 'string' && Object.hasOwn(SPRITES, d.icon)) w.icon = d.icon;
  const g = groups.find(x => x.id === targetGroup());
  if (g && !g.hidden) w.group = g.id;                      // a hidden group would swallow it: General then
  expand(w.group);
  items.push(w);
  return validWp(w) ? w : (items.pop(), null);
}
function tellShared(added, seen) {
  if (!added.length && !seen) return;
  if (minimised) setMin(false);
  if (added.length) highlight(added[added.length - 1].id);
  say(added.length > 1 ? 'added ' + added.length + ' shared waypoints' : added.length ? 'added "' + added[0].name + '"' : 'you already have that waypoint');
}
let taking = null;
async function takeShared() {
  const added = []; let seen = 0;
  for (const key of (await asciiwraps.storage.keys()).filter(k => k.startsWith('shared:')).sort()) {
    const entry = await asciiwraps.storage.get(key);
    try { const w = addShared(entry.data); if (w) added.push(w); else seen++; } catch {}
    const kept = !added.length || save();
    if (storageOk && kept) await asciiwraps.storage.remove(key);   // only once it is kept in the list
  }
  if (added.length) commit();
  tellShared(added, seen);
}
const takeSoon = () => { taking = (taking || Promise.resolve()).then(takeShared).catch(e => console.warn('waypoint-notebook: shared waypoints not read:', e)); };

// ---- save here, backup ----
function saveHere() {
  const p = posNow();
  if (!p) { say('position unavailable'); return; }
  const zoneName = zoneNameFor(p.zone);
  const name = nm.value.trim() || ((zoneName || 'Waypoint') + ' ' + (items.length + 1));
  const w = { id: newId(), name, zone: p.zone, zoneName, x: round2(p.x), y: round2(p.y), realm: curRealm(), t: Date.now() };
  const tg = targetGroup();
  if (tg) w.group = tg;
  expand(w.group);
  items.push(w);
  nm.value = '';
  commit();
  say('saved "' + name + '"');
}
$('.sv').addEventListener('click', saveHere);
nm.addEventListener('keydown', e => { if (e.key === 'Enter') { saveHere(); nm.blur(); } });

// Backup: the clipboard is tried first. If the app won't let a mod use it, a small box takes over: it shows the backup to copy
// (Ctrl+C), or takes a pasted backup (Ctrl+V) to import.
const impEl = $('.imp');
function showBox(note, text) {
  impEl.style.display = '';
  followInputs();
  $('.impnote').textContent = note;
  iBox.value = text || '';
  $('.ig').style.display = text ? 'none' : '';
  setTimeout(() => { iBox.focus(); if (text) iBox.select(); }, 0);
}
function hideBox() { followInputs(); impEl.style.display = 'none'; iBox.value = ''; iBox.blur(); }
$('.ic').addEventListener('click', hideBox);

function doImport(text) {
  let data;
  try { data = JSON.parse(String(text).trim()); } catch { say('that is not a backup (could not read it)'); return false; }
  const list = Array.isArray(data) ? data : (data && Array.isArray(data.waypoints) ? data.waypoints : null); // older backups are a plain list
  if (!list) { say('that is not a backup (no waypoints in it)'); return false; }
  const haveG = new Set(groups.map(g => g.id));
  if (data && Array.isArray(data.groups)) {
    for (const g of data.groups) if (validGroup(g) && !haveG.has(g.id)) { groups.push({ id: g.id, name: g.name, hidden: !!g.hidden }); haveG.add(g.id); }
  }
  const have = new Set(items.map(w => w.id));
  let n = 0, bad = 0;
  for (const w of list) { if (!validWp(w)) bad++; else if (!have.has(w.id)) { items.push(tidyWp(w)); have.add(w.id); n++; } }
  commit();
  const here = list.length - n - bad, more = [here && here + ' already here', bad && bad + ' unreadable'].filter(Boolean).join(', ');
  say('imported ' + n + ' new' + (more ? ' (' + more + ')' : ''));
  return true;
}
$('.ig').addEventListener('click', () => { if (doImport(iBox.value)) hideBox(); });
iBox.addEventListener('keydown', e => { if (e.key === 'Enter' && $('.ig').style.display !== 'none') $('.ig').click(); else if (e.key === 'Escape') hideBox(); });
iBox.addEventListener('paste', () => setTimeout(() => { if ($('.ig').style.display !== 'none' && iBox.value.trim()) $('.ig').click(); }, 0)); // import as soon as it is pasted

$('.ex').addEventListener('click', async () => {
  const text = JSON.stringify({ waypoints: items, groups });
  try { await navigator.clipboard.writeText(text); say('copied ' + items.length + ' to clipboard'); hideBox(); }
  catch { showBox('The app blocks the clipboard: press Ctrl+C now to copy your ' + items.length + ' waypoints.', text); }
});
$('.im').addEventListener('click', async () => {
  try {
    const t = await navigator.clipboard.readText();
    if (t && doImport(t)) return;
  } catch {}
  showBox('Click the box and press Ctrl+V to paste your backup.', '');
});

// ---- groups: the controls on each section header ----
listEl.addEventListener('click', e => {
  const el = e.target.closest('[data-a]'), head = e.target.closest('.sh');
  if (!el || !head) return;
  const key = head.dataset.k, g = groups.find(x => x.id === key) || null, a = el.dataset.a;
  if (a === 'col') {
    if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key);
    ls.set('myWaypointCollapsed', [...collapsed]);
    renderList();
  } else if (a === 'tg') {
    groupTarget = g && groupTarget !== g.id ? g.id : null;     // General, or clicking the current target again, means no group
    save(); renderList();
  } else if (!g) {
    return;
  } else if (a === 'eye') {
    g.hidden = !g.hidden; commit();
  } else if (a === 'ed') {
    editGroup = g.id; gName.value = g.name; renderList(); gName.focus(); gName.select();
  } else if (a === 'x') {
    if (confirmDel !== g.id) {                                  // first click asks, second click deletes
      confirmDel = g.id;
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(() => { confirmDel = null; renderList(); }, 3000);
      renderList();
      return;
    }
    confirmDel = null;
    for (const w of items) if (w.group === g.id) delete w.group;
    groups = groups.filter(x => x.id !== g.id);
    collapsed.delete(g.id);
    if (editGroup === g.id) { editGroup = null; gName.value = ''; }
    if (groupTarget === g.id) groupTarget = null;
    commit();
    say('deleted group "' + g.name + '"');
  }
});
$('.sa').addEventListener('click', e => { e.stopPropagation(); for (const g of groups) g.hidden = false; commit(); });

function submitGroup() {
  const name = gName.value.trim();
  if (!name) { say('type a group name first'); return; }
  if (editGroup) {
    const g = groups.find(x => x.id === editGroup);
    if (g) g.name = name;
    editGroup = null;
  } else {
    const id = newId();
    groups.push({ id, name, hidden: false });
    groupTarget = id;                                           // the group you just made is where new waypoints go
  }
  gName.value = '';
  gName.blur();
  commit();
}
$('.gb').addEventListener('click', submitGroup);
gName.addEventListener('keydown', e => {
  if (e.key === 'Enter') submitGroup();
  else if (e.key === 'Escape') { editGroup = null; gName.value = ''; gName.blur(); renderList(); }
});

function zoneNameFromMap(zone) {
  const g = document.querySelector('#travel-worldmap svg:not(#local-map-svg) g[data-zone-id="' + cssEsc(zone) + '"]');
  return g ? (g.getAttribute('aria-label') || '').split('. ')[0] : '';
}

// ---- the World map ----
function cssEsc(s) { try { return CSS.escape(s); } catch { return String(s).replace(/"/g, '\\"'); } }

function hexCenter(g) {
  const poly = g.querySelector('polygon');
  if (!poly) return null;
  const nums = (poly.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
  if (nums.length < 6 || nums.some(n => !Number.isFinite(n))) return null;
  let sx = 0, sy = 0, n = 0;
  for (let i = 0; i + 1 < nums.length; i += 2) { sx += nums[i]; sy += nums[i + 1]; n++; }
  const x = sx / n, y = sy / n;
  return { x, y, r: Math.hypot(nums[0] - x, nums[1] - y) };
}

// Map offset from a hex centre back to in-region (x, y): the reverse of the fit
function toRegionXY(dx, dy) {
  if (!calib) return null;
  const [a, b, c, d] = calib.m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return null;
  return { x: (d * dx - b * dy) / det, y: (-c * dx + a * dy) / det };
}

// Same on-screen size as the game's own markers (they scale with zoom)
// The atlas holds some 23,000 elements and stays in the page when the map is closed, so it is only searched while it can be
// seen (it is in the game's menu), once a second (syncMarkers), and never from the frame loop.
const mapSeen = () => !!S && S.menuOpen === true;
function markerScale(svg) {
  if (scaleRef && scaleRef.isConnected) {
    const m = /scale\(\s*([-\d.eE+]+)/.exec(scaleRef.getAttribute('transform') || '');
    const v = m ? parseFloat(m[1]) : NaN;
    if (Number.isFinite(v) && v > 0) return v;
  }
  const vb = svg.viewBox && svg.viewBox.baseVal;
  const r = svg.getBoundingClientRect();
  if (vb && vb.width > 0 && r.width > 0) return vb.width / r.width;
  return 0.07;
}

function makeLayer() {
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('id', 'my-waypoints-layer');
  const style = document.createElementNS(NS, 'style');
  style.textContent = '.mine-wp { cursor: pointer; } .mine-wp:hover .art { filter: brightness(1.25); }';
  g.appendChild(style);
  g.style.display = showMine ? '' : 'none';
  return g;
}

function makeMarker(w) {
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('class', 'mine-wp');
  g.innerHTML = iconMark(w, 26) + '<title></title>';
  const [ax, ay] = SPRITE_FOOT[iconName(w)] || [6.5, 6.5], hit = document.createElementNS(NS, 'rect');   // the whole square can be clicked
  for (const [k, v] of Object.entries({ x: -2 * ax, y: -2 * ay, width: 26, height: 26, fill: 'transparent' })) hit.setAttribute(k, v);
  g.prepend(hit);
  g.querySelector('title').textContent = w.name;
  g.addEventListener('mousedown', e => e.stopPropagation());
  g.addEventListener('dblclick', e => e.stopPropagation());
  g.addEventListener('click', e => { e.stopPropagation(); highlight(w.id); openDialog(w.id, e.clientX, e.clientY); });
  return g;
}

function applyScale(force) {
  if (!mapSvg || !layer) return;
  const s = markerScale(mapSvg);
  if (!force && Math.abs(s - lastScale) < 1e-9) return;
  lastScale = s;
  for (const mk of markers.values()) {
    mk.g.setAttribute('transform', 'translate(' + mk.x + ' ' + mk.y + ') scale(' + s + ')');
  }
}

function syncMarkers() {
  mapWasSeen = mapSeen();
  if (!mapWasSeen) { if (mapSvg && !mapSvg.isConnected) { mapSvg = null; layer = null; scaleRef = null; markers.clear(); } return; }
  const svg = document.querySelector('#travel-worldmap svg:not(#local-map-svg)');
  if (!svg) { mapSvg = null; layer = null; scaleRef = null; markers.clear(); return; }
  if (svg !== mapSvg) { mapSvg = svg; layer = null; markers.clear(); }
  if (!layer || !layer.isConnected) { layer = makeLayer(); markers.clear(); svg.appendChild(layer); }
  else if (svg.lastElementChild !== layer) svg.appendChild(layer); // keep my markers on top
  scaleRef = svg.querySelector('g[data-world-waypoint][data-kind="note"]') || svg.querySelector('g[data-world-waypoint]');

  const nodes = new Map();
  svg.querySelectorAll('g[data-zone-id]').forEach(g => nodes.set(g.getAttribute('data-zone-id'), g));

  let named = false;
  for (const w of items) {
    if (w.zoneName) continue;
    const n = nodes.get(w.zone), nmv = n && (n.getAttribute('aria-label') || '').split('. ')[0];
    if (nmv) { w.zoneName = nmv; named = true; }
  }
  if (named) { save(); renderList(); }

  if (Date.now() - lastCalib > CALIB_MS) {
    lastCalib = Date.now();
    // One hex corner is HEX_R metres from the centre and y points north (up the screen), so the scale is just the hex's drawn size
    for (const n of nodes.values()) {
      const c = hexCenter(n);
      if (c && c.r > 0) { const k = c.r / HEX_R; calib = { m: [k, 0, 0, -k] }; break; }
    }
  }

  const live = new Set();
  if (calib) {
    const [a, b, c, d] = calib.m;
    for (const w of items) {
      if (!isShown(w) || otherRealm(w)) continue;             // another realm is another world: listed, not on these maps
      const node = nodes.get(w.zone);
      const ctr = node && hexCenter(node);
      if (!ctr) continue;
      let mk = markers.get(w.id);
      const look = colorOf(w) + '|' + (w.icon || '');
      if (mk && mk.look !== look) { mk.g.remove(); markers.delete(w.id); mk = null; lastScale = 0; }
      if (!mk) { mk = { g: makeMarker(w), x: 0, y: 0, look }; layer.appendChild(mk.g); markers.set(w.id, mk); }
      mk.x = ctr.x + a * w.x + b * w.y;
      mk.y = ctr.y + c * w.x + d * w.y;
      const t = mk.g.querySelector('title');
      if (t && t.textContent !== w.name) t.textContent = w.name;
      live.add(w.id);
    }
  }
  for (const [id, mk] of markers) if (!live.has(id)) { mk.g.remove(); markers.delete(id); }
  layer.style.display = showMine ? '' : 'none';
  applyScale(true);
}

// A "Mine" button next to the game's Places and Notes buttons
function ensureToggle() {
  const group = document.getElementById('waypoint-filters');
  if (!group) return;
  let btn = document.getElementById('waypoint-show-mine');
  if (!btn) {
    const src = document.getElementById('waypoint-show-note');
    btn = src ? src.cloneNode(false) : document.createElement('button');
    btn.id = 'waypoint-show-mine';
    btn.type = 'button';
    btn.textContent = 'Mine';
    btn.setAttribute('aria-label', 'Show my own waypoints');
    btn.addEventListener('click', e => {
      e.stopPropagation();
      showMine = !showMine;
      ls.set('myWaypointsShow', showMine);
      btn.setAttribute('aria-pressed', String(showMine));
      if (layer) layer.style.display = showMine ? '' : 'none';
    });
    group.appendChild(btn);
  }
  btn.setAttribute('aria-pressed', String(showMine));
}

// ---- the game's right-click menu ----
function findCreateBtn() {
  for (const b of document.querySelectorAll('button')) {
    if (/^\s*Create waypoint/i.test(b.textContent || '') && isVis(b)) return b;
  }
  return null;
}

// Add "Add to my waypoints" under the game's own entries, cloned so it looks the same
function injectItem() {
  const create = findCreateBtn();
  if (!create || !create.parentElement) return false;
  const menu = create.parentElement;
  if (menu.querySelector('[data-mine-add]')) return true;

  const src = [...menu.querySelectorAll('button')].find(b => !b.disabled) || create;
  const btn = src.cloneNode(false);
  [...btn.attributes].forEach(a => { if (/^data-/.test(a.name)) btn.removeAttribute(a.name); });
  btn.removeAttribute('id');
  btn.removeAttribute('disabled');
  btn.removeAttribute('aria-disabled');
  btn.disabled = false;
  btn.classList.remove('disabled');
  btn.setAttribute('data-mine-add', '1');
  btn.textContent = 'Add to my waypoints';
  for (const t of ['mousedown', 'mouseup', 'pointerdown', 'pointerup']) btn.addEventListener(t, e => e.stopPropagation());
  btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); addFromMenu(); });
  menu.appendChild(btn);
  return true;
}

function startPoll() {
  if (pollTimer) clearInterval(pollTimer);
  let n = 0;
  pollTimer = setInterval(() => {
    n++;
    try { injectItem(); } catch {}
    if (n > 40) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }, 50);
}

function addFromMenu() {
  const cancel = document.getElementById('waypoint-cancel');       // the game's own way to close its menu
  if (cancel) cancel.click();

  if (!ctx) { say('right-click the map first'); return; }
  const xy = ctx.gx !== undefined ? { x: ctx.gx, y: ctx.gy } : toRegionXY(ctx.dx, ctx.dy);
  if (!xy) { say('still calibrating, try again in a moment'); return; }
  const w = {
    id: newId(),
    name: (ctx.zoneName || 'Waypoint') + ' ' + (items.length + 1),
    zone: ctx.zone, zoneName: ctx.zoneName,
    x: round2(xy.x), y: round2(xy.y), realm: curRealm(), t: Date.now(),
  };
  if (targetGroup()) w.group = targetGroup();
  expand(w.group);
  items.push(w);
  commit();
  openDialog(w.id, ctx.clientX, ctx.clientY);
}

// Right-click on the Local map: the spot is read straight off the map, using the same fit the markers use
function localClick(e) {
  const svg = document.getElementById('local-map-svg');
  if (!svg || !(e.target instanceof Node) || !svg.contains(e.target)) return false;
  const zone = curZone();
  const base = svg.querySelector(':scope > g');
  const fit = base && zone ? miniFit(base) : null;
  const m = base && base.getScreenCTM();
  if (!fit || !m) return true;
  const pt = svg.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  const p = pt.matrixTransform(m.inverse());
  ctx = {
    zone: String(zone), zoneName: zoneNameFor(zone),
    clientX: e.clientX, clientY: e.clientY,
    gx: (p.x - fit.cx) / fit.k, gy: -(p.y - fit.cy) / fit.k,
    at: Date.now(),
  };
  startPoll();
  return true;
}

// Remember which hex, and where inside it, you right-clicked
window.addEventListener('contextmenu', e => {
  closeDialog();
  ctx = null;
  if (localClick(e)) return;
  const svg = document.querySelector('#travel-worldmap svg:not(#local-map-svg)');
  if (!svg || !(e.target instanceof Node) || !svg.contains(e.target)) return;

  let hex = null;
  for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
    const h = el.closest && el.closest('g[data-zone-id]');
    if (h && svg.contains(h)) { hex = h; break; }
  }
  const ctr = hex && hexCenter(hex);
  const m = svg.getScreenCTM();
  if (!ctr || !m) return;

  const pt = svg.createSVGPoint();
  pt.x = e.clientX;
  pt.y = e.clientY;
  const p = pt.matrixTransform(m.inverse());
  ctx = {
    zone: hex.getAttribute('data-zone-id'),
    zoneName: (hex.getAttribute('aria-label') || '').split('. ')[0],
    clientX: e.clientX, clientY: e.clientY,
    dx: p.x - ctr.x, dy: p.y - ctr.y,
    at: Date.now(),
  };
  startPoll();
}, { capture: true, signal: ac.signal });

// ---- the minimap ----
// The minimap is an SVG: one group holds the zone image, the hexagon and a dot in the middle of each side. The zone is a
// square of metres and the hexagon's corners sit HEX_R from its centre, so I read where the
// hexagon is drawn and place my markers by it (by the dots, SEAM_R out, if it is missing: a region at the edge has fewer). Zooming moves the whole picture. The game draws the zone, then the
// buildings, then what moves (you, players): mine go between the last two, over the buildings and under your arrow.
const miniViews = new Map(); // svg element -> { layer, sig }
let lastMini = 0;

function miniFit(base) {
  const hex = base.querySelector('[data-region-boundary]');
  const n = hex ? (hex.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number) : [];
  if (n.length === 12 && n.every(Number.isFinite)) {
    const cx = (n[0] + n[2] + n[4] + n[6] + n[8] + n[10]) / 6, cy = (n[1] + n[3] + n[5] + n[7] + n[9] + n[11]) / 6;
    const r = Math.hypot(n[0] - cx, n[1] - cy);
    if (r > 0) return { cx, cy, k: r / HEX_R };
  }
  const dots = [...base.querySelectorAll('circle')]
    .map(c => ({ x: parseFloat(c.getAttribute('cx')), y: parseFloat(c.getAttribute('cy')) }))
    .filter(d => Number.isFinite(d.x) && Number.isFinite(d.y));
  if (dots.length < 6) return null;
  const xs = dots.map(d => d.x), ys = dots.map(d => d.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const r = dots.reduce((a, d) => a + Math.hypot(d.x - cx, d.y - cy), 0) / dots.length;
  return r > 0 ? { cx, cy, k: r / SEAM_R } : null; // hexagon centre in svg units, svg units per metre
}


function drawMini(svg, kind) {
  const zone = curZone();
  const base = svg.querySelector(':scope > g');
  let view = miniViews.get(svg);
  if (!base || !zone) { if (view) { view.layer.remove(); miniViews.delete(svg); } return; }
  const fit = miniFit(base);
  if (!fit) return;

  const moving = svg.querySelector(':scope > [data-map-dynamic]');
  const home = moving ? svg : base;
  if (!view || view.layer.parentNode !== home) {
    if (view) view.layer.remove();
    const layer = document.createElementNS(NS, 'g');
    layer.setAttribute('data-mine-mini', kind);
    layer.style.pointerEvents = 'none';
    home.insertBefore(layer, moving);
    view = { layer, sig: '' };
    miniViews.set(svg, view);
  } else if (view.layer.nextElementSibling !== moving) home.insertBefore(view.layer, moving);
  view.layer.style.display = showMine ? '' : 'none';

  let px = 1;                                              // keep markers a steady size on screen at any zoom
  try { const m = base.getScreenCTM(); if (m) px = Math.hypot(m.a, m.b) || 1; } catch {}
  const mine = items.filter(w => w.zone === String(zone) && isShown(w) && !otherRealm(w));
  const sig = [fit.cx.toFixed(2), fit.cy.toFixed(2), fit.k.toFixed(5), px.toFixed(3), mine.map(w => w.id + w.x + w.y + w.name + colorOf(w) + (w.icon || '')).join('|')].join('~');
  if (sig === view.sig) return;
  view.sig = sig;

  const layer = view.layer;
  while (layer.firstChild) layer.removeChild(layer.firstChild);
  for (const w of mine) {
    const x = fit.cx + w.x * fit.k, y = fit.cy - w.y * fit.k; // north is +y, up the screen
    if (kind === 'local') {                                // big map: the icon, with the name beside it
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + (1.1 / px) + ')');
      g.innerHTML = iconMark(w, 26 / 1.1);                 // 26 px on screen, after the scale above
      const t = document.createElementNS(NS, 'text');
      t.setAttribute('x', '14'); t.setAttribute('y', '4');
      t.setAttribute('fill', colorOf(w));
      t.setAttribute('stroke', '#0b130e'); t.setAttribute('stroke-width', '3');
      t.setAttribute('paint-order', 'stroke');
      t.setAttribute('font-family', 'monospace'); t.setAttribute('font-size', '11');
      t.textContent = w.name;
      g.appendChild(t);
      layer.appendChild(g);
    } else {                                               // small corner map: the icon alone
      const d = document.createElementNS(NS, 'g');
      d.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + (1 / px) + ')');
      d.innerHTML = iconMark(w, 13);
      layer.appendChild(d);
    }
  }
}

function syncMini() {
  const now = performance.now();
  if (now - lastMini < 120) return;
  lastMini = now;
  for (const [svg, v] of miniViews) if (!svg.isConnected) { v.layer.remove(); miniViews.delete(svg); }
  for (const [id, kind] of [['minimap-svg', 'mini'], ['local-map-svg', 'local']]) {
    const svg = document.getElementById(id);
    if (svg) { try { drawMini(svg, kind); } catch {} }
  }
}

// ---- the compass ----
// The game puts a small diamond on the compass bar for each of its waypoints, in a strip it hides when you have none.
// Mine are in a strip of their own on the same bar. Where a waypoint sits on the bar comes from its compass bearing from you; the
// bearing between two zones uses the world's hex grid (pointy-top, HEX_R metres corner to centre), as the
// game's own pins do. The bar shows 240 degrees: 100/240 % per degree.
const BAR_K = 100 / 240;
const compassEls = new Map(); // waypoint id -> { el, look }
let compassBox = null;

function parseZone(id) {
  const m = /^explore-([pm])(\d+)-([pm])(\d+)$/.exec(id || '');
  return m ? [(m[1] === 'p' ? 1 : -1) * +m[2], (m[3] === 'p' ? 1 : -1) * +m[4]] : null;
}
const hexXY = h => [Math.sqrt(3) * HEX_R * (h[0] + 0.5 * h[1]), -1.5 * HEX_R * h[1]]; // y is north

// Which way you face, read off the bar's own focus tick (the nearest 15 degree tick and where it sits), else the yaw text
function headingDeg() {
  const ticks = [...document.querySelectorAll('#ingame-compass-track .ingame-compass-tick')];
  const f = ticks.find(t => t.classList.contains('focus') && !t.hidden && t.style.left);
  const L = f ? parseFloat(f.style.left) : NaN;
  if (f && ticks.length === 24 && Number.isFinite(L)) return 15 * ticks.indexOf(f) - (L - 50) / BAR_K;
  const el = document.getElementById('ingame-compass-yaw');
  const y = el ? parseFloat(el.textContent) : NaN;
  return Number.isFinite(y) ? y : null;
}

function syncCompass() {
  const bar = document.getElementById('ingame-compass-ribbon');
  if (!bar) { for (const c of compassEls.values()) c.el.remove(); compassEls.clear(); return; }
  if (!compassBox) {
    compassBox = document.createElement('span');
    compassBox.setAttribute('data-mine-compass', '');
    compassBox.setAttribute('aria-hidden', 'true');
    compassBox.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:2';   // the game's own are at 3
  }
  const box = compassBox;
  if (box.parentNode !== bar) bar.appendChild(box);
  const p = posNow(), H = headingDeg(), ph = p && parseZone(p.zone);
  const live = new Set();
  if (p && ph && H !== null && showMine) {
    const [px, py] = hexXY(ph);
    for (const w of items) {
      if (!isShown(w) || otherRealm(w)) continue;             // another realm is another world: listed, not on these maps
      const wh = parseZone(w.zone);
      if (!wh) continue;
      const [cx, cy] = hexXY(wh);
      const dx = cx + w.x - (px + p.x), dy = cy + w.y - (py + p.y);
      if (Math.hypot(dx, dy) < 1) continue;
      let d = (Math.atan2(dx, dy) * 180 / Math.PI - H) % 360;
      if (d > 180) d -= 360; else if (d < -180) d += 360;
      const pct = 50 + BAR_K * d;
      if (pct < 10 || pct > 90) continue; // off the bar
      live.add(w.id);
      const look = colorOf(w) + '|' + (w.icon || '');
      let c = compassEls.get(w.id);
      if (!c || c.look !== look || !c.el.isConnected) {
        if (c) c.el.remove();
        const el = document.createElement('span');
        el.setAttribute('data-mine-bearing', w.id);
        el.style.cssText = 'position:absolute;bottom:0;height:25px;transform:translateX(-50%);display:flex;align-items:center';   // as the game's
        el.innerHTML = iconSvg(w, 13);
        c = { el, look };
        compassEls.set(w.id, c);
        box.appendChild(el);
      } else if (c.el.parentNode !== box) box.appendChild(c.el);
      c.el.style.left = pct.toFixed(3) + '%';
    }
  }
  for (const [id, c] of compassEls) if (!live.has(id)) { c.el.remove(); compassEls.delete(id); }
}

// ---- main loop ----
function tick() {
  try {
    const p = posNow();
    if ((p ? p.zone : null) !== listZone) renderList(); else updateSubs();
    keepOnScreen();
    syncInputs();
    syncMarkers();
    ensureToggle();
    foot();
    if (ctx && Date.now() - ctx.at < 120000) injectItem();
  } catch (e) { /* keep going */ }
}

function loop() {
  try { if (performance.now() < followUntil) syncInputs(); } catch {}
  try { if (mapSeen() !== mapWasSeen) syncMarkers(); if (mapWasSeen) applyScale(false); } catch {}
  try { syncMini(); } catch {}
  try { syncCompass(); } catch {}
  requestAnimationFrame(loop);
}

renderList();
takeSoon();
// onMessage: on-share.js says one has just come. onReceive: the app hands one over itself when on-share.js could not run.
try {
  share.onMessage(takeSoon);
  share.onReceive(({ data }) => { const w = addShared(data); commit(); tellShared(w ? [w] : [], w ? 0 : 1); });
} catch {}   // only the Verified copy of the mod gets shared waypoints
setInterval(tick, SYNC_MS);
requestAnimationFrame(loop);
tick();
