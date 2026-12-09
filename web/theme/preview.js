// The preview frame: loads the game's live stylesheets into preview.html,
// shows one screen at a time (a capture of the game's real interface from
// captures/, or a stand-in from screens.js), applies the theme the way the
// app does, and does the element picking.
import { GAME_ROOT, mapUrls, parseCss, paletteOverride, normalizePalette, paletteActive, overrideKey, swapVarsCss, rgbKey, subjectOf } from './css.js';

// Used when the game page itself cannot be read: the stylesheets it links.
const FALLBACK_SHEETS = ['fonts.css', 'ui-foundation.css', 'react-shell.css', 'game-menu.css', 'ui-system.css', 'ui-game.css', 'title-screen.css']
  .map(f => GAME_ROOT + 'browserlands/' + f);

const absolutize = (css, base) => mapUrls(css, ref => {
  if (!ref || /^(data:|#|https?:|blob:|about:)/i.test(ref)) return null;
  try { return new URL(ref, base).href; } catch { return null; }
});

// Classes that say what state something is in, not what it is.
const STATE_CLASS = /^(is-|has-|tc-)|^(active|selected|equipped|hidden|open|focus|hover|current|disabled|checked)$/;
const KEY_ATTRS = ['data-section', 'data-settings-tab', 'data-inventory-tab', 'data-inventory-filter', 'data-sort', 'data-vital', 'data-mode', 'data-kind', 'data-category'];
const stableId = id => !!id && !/^(setting-\d+|tc-)/.test(id) && !/\d{4,}/.test(id);

// The sheets the creator adds after the game's: palette copy, swap variables, theme.
const ADDED_SHEETS = ['tc-palette', 'tc-colours', 'tc-theme', 'tc-theme-imp'];

// Pictures of the world (the world canvas and the title scene) fill the
// window like the game's own canvas: cover-fitted and centred on the
// picture's centre, where the player stands. Other captured canvases
// (portraits, the grinding views) keep their own size.
const fillsWindow = c => c.id === 'browserlands_canvas' || c.id === 'title-scene';

// Computed colours, as the browser writes them: rgb(), rgba() or color(srgb ...).
const COMPUTED_COLOUR = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)|color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)/g;
export function computedColours(value) {
  const out = [];
  if (!value || value === 'none') return out;
  COMPUTED_COLOUR.lastIndex = 0;
  let m;
  while ((m = COMPUTED_COLOUR.exec(value))) {
    const srgb = m[5] !== undefined;
    const ch = srgb ? [m[5], m[6], m[7]].map(v => Math.round(parseFloat(v) * 255)) : [m[1], m[2], m[3]].map(v => Math.round(parseFloat(v)));
    const a = m[srgb ? 8 : 4];
    const alpha = a === undefined ? 1 : a.endsWith('%') ? parseFloat(a) / 100 : parseFloat(a);
    if (alpha > 0 && ch.every(v => v >= 0 && v <= 255)) out.push(rgbKey(ch));
  }
  return out;
}

// The colour properties that show on an element, by role. A border colour
// counts only with a border, a text colour only where there is text, and so on.
const SIDES = ['top', 'right', 'bottom', 'left'];
// [[role, prop, value]] of the colour properties that show on an element.
function shownValues(el, cs, pseudoText) {
  const out = [];
  const add = (role, prop) => { const v = cs.getPropertyValue(prop); if (v && v !== 'none') out.push([role, prop, v]); };
  add('background', 'background-color');
  add('background', 'background-image');
  for (const side of SIDES) {
    if (parseFloat(cs.getPropertyValue(`border-${side}-width`)) > 0 && cs.getPropertyValue(`border-${side}-style`) !== 'none') add('border', `border-${side}-color`);
  }
  if (parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none') add('border', 'outline-color');
  add('shadow', 'box-shadow');
  const text = pseudoText !== undefined ? pseudoText
    : /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName) || [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim());
  if (text) {
    add('text', 'color');
    if (cs.getPropertyValue('-webkit-text-fill-color') !== cs.color) add('text', '-webkit-text-fill-color');
    if (cs.textDecorationLine && cs.textDecorationLine !== 'none') add('text', 'text-decoration-color');
    add('glow', 'text-shadow');
  }
  if (el instanceof el.ownerDocument.defaultView.SVGElement) { add('icon', 'fill'); add('icon', 'stroke'); }
  return out;
}
// [[key, role, prop]]: the same, as game colours.
function shownColours(el, cs, pseudoText) {
  const out = [];
  for (const [role, prop, value] of shownValues(el, cs, pseudoText)) for (const key of computedColours(value)) out.push([key, role, prop]);
  return out;
}
const PSEUDOS = ['::before', '::after'];
const pseudoShown = ps => !!ps.content && ps.content !== 'none' && ps.content !== 'normal' && ps.display !== 'none';
const pseudoText = ps => /^["'].+["']$/.test(ps.content);

export class Preview {
  constructor(iframe, hooks = {}) {
    this.iframe = iframe;
    this.hooks = hooks;
    this.sheets = [];       // [{ kind: 'style', text, base } | { kind: 'link', href }]
    this.nodes = null;      // parsed game sheets, for the palette
    this.picking = false;
    this.marked = '';
    this.status = { mode: 'loading', failed: [] };
    this.paletteKey = '';
    this.captures = null;   // captures/index.json, when there are captures
    this.captureBase = '';  // absolute URL of the captures folder
    this.markup = new Map();
    this.pictures = new Map();
    this.screenToken = 0;
    this.current = null;
  }

  // ------------------------------------------------------------ captures
  setCaptures(index, base) { this.captures = index; this.captureBase = base; }

  async sharedSvg() {
    if (!this.svgList) {
      this.svgList = (async () => {
        if (!this.captures?.sharedSvg) return [];
        const res = await fetch(this.captureBase + this.captures.sharedSvg);
        if (!res.ok) throw new Error(res.status);
        return (await res.json()).svg || [];
      })().catch(() => { this.svgList = null; return []; });
    }
    return this.svgList;
  }

  // The captured markup of a screen, its header comment taken off and its shared icons put back.
  async captureMarkup(screen) {
    if (!this.markup.has(screen.file)) {
      this.markup.set(screen.file, (async () => {
        const [res, svg] = await Promise.all([fetch(this.captureBase + screen.file), this.sharedSvg()]);
        if (!res.ok) throw new Error(res.status);
        const text = (await res.text()).replace(/^\s*<!--[\s\S]*?-->\s*/, '');
        return text.replace(/<!--tc-svg:(\d+)-->/g, (all, n) => svg[+n] ?? '');
      })());
      this.markup.get(screen.file).catch(() => this.markup.delete(screen.file));
    }
    return this.markup.get(screen.file);
  }

  picture(file) {
    if (!this.pictures.has(file)) {
      this.pictures.set(file, new Promise(resolve => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => { this.pictures.delete(file); resolve(null); };
        img.src = this.captureBase + file;
      }));
    }
    return this.pictures.get(file);
  }

  // The canvases of a captured screen show the pictures saved with it.
  async drawCaptures() {
    const token = this.screenToken;
    const win = this.doc.defaultView;
    for (const c of this.doc.querySelectorAll('canvas[data-tc-capture]')) {
      const img = await this.picture(c.dataset.tcCapture);
      if (!img || token !== this.screenToken || !c.isConnected) continue;
      const g = c.getContext('2d');
      if (fillsWindow(c)) {
        const w = Math.max(1, Math.round(c.clientWidth || win.innerWidth)), h = Math.max(1, Math.round(c.clientHeight || win.innerHeight));
        if (c.width !== w) c.width = w;
        if (c.height !== h) c.height = h;
        const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
        const dw = img.naturalWidth * scale, dh = img.naturalHeight * scale;
        g.clearRect(0, 0, w, h);
        g.imageSmoothingEnabled = true;
        g.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
        continue;
      }
      if (!c.width || !c.height) { c.width = img.naturalWidth; c.height = img.naturalHeight; }
      g.clearRect(0, 0, c.width, c.height);
      g.imageSmoothingEnabled = !/^(character|grind)-/.test(c.dataset.tcCapture);
      g.drawImage(img, 0, 0, c.width, c.height);
    }
  }

  // Sizes the game sets from its scripts (browserlands/ui-size.js and the
  // station area in ui-game.js), worked out again for the preview's size.
  refit() {
    const doc = this.doc, win = doc.defaultView, root = doc.documentElement;
    if (!this.current?.capture) return;
    const W = win.innerWidth, H = win.innerHeight;
    // The game sizes its world canvas to the window from script.
    for (const c of doc.querySelectorAll('canvas#browserlands_canvas')) {
      c.style.width = W + 'px';
      c.style.height = H + 'px';
    }
    const room = Math.min(W / 1600, H / 900);
    let f = 0.85;
    for (const step of [0.85, 1, 1.2, 1.4, 1.6]) if (step <= room * 1.1 + 0.001) f = Math.max(f, step);
    root.style.setProperty('--ui-size', String(f));
    root.style.setProperty('--menu-scale', Math.min(f, (W - 16) / 1160, (H - 16) / 760).toFixed(3));
    let title = Math.min(f, (H - 120) / 800);
    root.style.setProperty('--title-scale', title.toFixed(3));
    const panel = doc.getElementById('entry-panel');
    if (panel && win.getComputedStyle(panel).position === 'fixed') {
      for (let i = 0; i < 4 && panel.scrollHeight > panel.clientHeight && title > 0.6; i++) {
        title = Math.max(0.6, title * (panel.clientHeight - 4) / panel.scrollHeight);
        root.style.setProperty('--title-scale', title.toFixed(3));
      }
    }
    const pages = doc.getElementById('game-menu-pages');
    if (pages && pages.offsetParent) {
      const cs = win.getComputedStyle(pages);
      const inner = pages.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      let head = 0;
      for (const node of pages.querySelectorAll('.frontier-station-context, .framed-head')) {
        if (!node.offsetParent || node.closest('[hidden]')) continue;
        const m = win.getComputedStyle(node);
        head = Math.max(head, node.getBoundingClientRect().height + parseFloat(m.marginTop) + parseFloat(m.marginBottom));
      }
      root.style.setProperty('--page-h', Math.max(0, Math.floor(inner)) + 'px');
      root.style.setProperty('--station-h', Math.max(0, Math.floor(inner - head)) + 'px');
    }
    if (!this.analysis) this.drawCaptures();
    this.colourIndex = null;
  }

  get doc() { return this.iframe.contentDocument; }

  ready() {
    return new Promise(resolve => {
      const done = () => { this.installEvents(); resolve(); };
      const d = this.iframe.contentDocument;
      if (d && d.readyState === 'complete' && d.getElementById('tc-base')) done();
      else this.iframe.addEventListener('load', done, { once: true });
    });
  }

  // ------------------------------------------------------------ game styles
  async loadGame() {
    let list = null;
    try {
      const res = await fetch(GAME_ROOT, { mode: 'cors', credentials: 'omit', cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status);
      const page = new DOMParser().parseFromString(await res.text(), 'text/html');
      list = [];
      for (const el of page.head.querySelectorAll('link[rel~="stylesheet"], style')) {
        if (el.tagName === 'STYLE') list.push({ kind: 'style', text: el.textContent, base: GAME_ROOT });
        else list.push({ kind: 'link', href: new URL(el.getAttribute('href'), GAME_ROOT).href });
      }
      if (!list.length) list = null;
    } catch { list = null; }
    const fromPage = !!list;
    if (!list) list = FALLBACK_SHEETS.map(href => ({ kind: 'link', href }));
    // The captured screens also need the sheets the game links and writes from its
    // scripts: those links come from the game, the written rules from captures/.
    if (this.captures) {
      for (const href of this.captures.links || []) list.push({ kind: 'link', href: new URL(href, GAME_ROOT).href });
      if (this.captures.css) list.push({ kind: 'link', href: this.captureBase + this.captures.css, base: GAME_ROOT, local: true });
    }
    // Read each linked sheet as text (the game's server allows it), so the
    // palette preview can recolour it. A sheet that cannot be read is linked.
    const sheets = await Promise.all(list.map(async s => {
      if (s.kind === 'style') return { kind: 'style', text: absolutize(s.text, s.base), base: s.base };
      try {
        const res = await fetch(s.href, { mode: 'cors', credentials: 'omit' });
        if (!res.ok) throw new Error(res.status);
        const base = s.base || s.href;
        return { kind: 'style', text: absolutize(await res.text(), base), base, href: s.href, local: s.local };
      } catch { return s; }
    }));
    this.sheets = sheets;
    const failed = await this.insertSheets(sheets);
    const read = sheets.filter(s => s.kind === 'style').length;
    const mode = !sheets.length || failed.length === sheets.length ? 'none' : read === sheets.length ? (fromPage ? 'live' : 'fallback') : 'links';
    this.refit();
    this.status = { mode, failed, fromPage, count: sheets.length };
    return this.status;
  }

  // Puts the game's sheets into the page, then the creator's own (empty).
  // Returns the addresses of linked sheets that failed to load.
  async insertSheets(sheets) {
    this.sheets = sheets;
    this.nodes = null;
    const failed = [];
    const head = this.doc.head;
    const before = this.doc.getElementById('tc-base').nextSibling;
    const waits = [];
    for (const s of sheets) {
      let el;
      if (s.kind === 'style') {
        el = this.doc.createElement('style');
        el.textContent = s.text;
      } else {
        el = this.doc.createElement('link');
        el.rel = 'stylesheet';
        el.href = s.href;
        waits.push(new Promise(r => { el.onload = r; el.onerror = () => { failed.push(s.href); r(); }; }));
      }
      el.dataset.game = '1';
      head.insertBefore(el, before);
    }
    await Promise.all(waits);
    for (const id of ADDED_SHEETS) {
      const el = this.doc.createElement('style');
      el.id = id;
      head.appendChild(el);
    }
    this.colourIndex = null;
    return failed;
  }

  gameNodes() {
    if (!this.nodes) this.nodes = this.sheets.filter(s => s.kind === 'style').map(s => parseCss(s.text));
    return this.nodes;
  }

  // ------------------------------------------------------------ theme
  setTheme({ normal = '', important = '' }) {
    const a = this.doc.getElementById('tc-theme'), b = this.doc.getElementById('tc-theme-imp');
    if (!a) return;
    if (a.textContent !== normal) a.textContent = normal;
    if (b.textContent !== important) b.textContent = important;
    this.redraw();
  }

  // palette: what palette.json holds (hue fields, "colors"), or null for none.
  // The recoloured copy of the game's rules is rebuilt only when the hue
  // settings or the set of swapped colours change; a new replacement for a
  // colour already swapped only sets its variables (see css.js swapVarsCss).
  setPalette(palette) {
    const copy = this.doc.getElementById('tc-palette'), vars = this.doc.getElementById('tc-colours');
    if (!copy) return;
    const p = palette ? normalizePalette(palette) : null;
    const key = paletteActive(p) ? overrideKey(p) : '';
    if (key !== this.paletteKey) {
      this.paletteKey = key;
      copy.textContent = key ? paletteOverride(this.gameNodes(), p) : '';
    }
    const text = key ? swapVarsCss(p) : '';
    if (vars.textContent !== text) vars.textContent = text;
    this.redraw();
  }

  canRecolour() { return this.sheets.some(s => s.kind === 'style'); }

  // Runs fn with only the game's own styles (theme and palette left out).
  withGameStyles(fn) {
    const els = ADDED_SHEETS.map(id => this.doc.getElementById(id)).filter(el => el && el.sheet && !el.sheet.disabled);
    els.forEach(el => { el.sheet.disabled = true; });
    try { return fn(); } finally { els.forEach(el => { el.sheet.disabled = false; }); }
  }

  // The game's own value of each variable (theme and palette left out).
  defaults(names) {
    return this.withGameStyles(() => {
      const cs = this.doc.defaultView.getComputedStyle(this.doc.documentElement);
      const out = {};
      for (const n of names) out[n] = cs.getPropertyValue(n).trim();
      return out;
    });
  }

  // ------------------------------------------------------------ the game's colours on screen
  // Every element of the screen that shows, with the colours it shows
  // (the game's own: theme and palette left out). [{ el, colours: [[key, role, prop]] }]
  shownElements(root = this.doc.body) {
    const win = this.doc.defaultView;
    const out = [];
    for (const el of root.querySelectorAll('*')) {
      if (el.closest('tc-layer') || /^(SCRIPT|STYLE|LINK|META|TEMPLATE|BR)$/.test(el.tagName)) continue;
      if (!el.getClientRects().length) continue;
      const cs = win.getComputedStyle(el);
      if (cs.visibility === 'hidden') continue;
      const colours = shownColours(el, cs);
      for (const pseudo of PSEUDOS) {
        const ps = win.getComputedStyle(el, pseudo);
        if (pseudoShown(ps)) colours.push(...shownColours(el, ps, pseudoText(ps)).map(([k, role, prop]) => [k, role, pseudo + ' ' + prop]));
      }
      if (colours.length) out.push({ el, colours });
    }
    return out;
  }

  // Map(key -> Set of elements) of the game's colours on this screen, and
  // with it .weight: Map(key -> how much of the screen shows it: each element
  // counts, a background or border more) and .subjects: Map(key ->
  // Map('subject|role' -> n)), what it is on here. Kept until the screen, its
  // size or the game's styles change.
  screenColours() {
    if (!this.colourIndex) {
      this.colourIndex = this.withGameStyles(() => {
        const index = new Map(), weight = new Map(), subjects = new Map();
        for (const { el, colours } of this.shownElements()) {
          const seen = new Set();
          let subject = null;
          for (const [key, role] of colours) {
            if (!index.has(key)) index.set(key, new Set());
            index.get(key).add(el);
            if (seen.has(key + role)) continue;
            seen.add(key + role);
            weight.set(key, (weight.get(key) || 0) + (role === 'background' ? 3 : role === 'border' ? 2 : 1));
            if (subject === null) subject = subjectOf((el.id ? '#' + el.id : '') + [...el.classList].map(c => '.' + c).join(''));
            if (!subjects.has(key)) subjects.set(key, new Map());
            const pair = subject + '|' + role, m = subjects.get(key);
            m.set(pair, (m.get(pair) || 0) + 1);
          }
        }
        index.weight = weight;
        index.subjects = subjects;
        return index;
      });
    }
    return this.colourIndex;
  }

  // The game's colours one element shows ({ key, roles }), and those of the
  // boxes around it (backgrounds and borders of up to five ancestors).
  coloursOf(el) {
    const win = this.doc.defaultView;
    const collect = (node, pseudoToo, rolesWanted) => {
      const found = new Map();
      const cs = win.getComputedStyle(node);
      const list = shownColours(node, cs);
      if (pseudoToo) {
        for (const pseudo of PSEUDOS) {
          const ps = win.getComputedStyle(node, pseudo);
          if (pseudoShown(ps)) list.push(...shownColours(node, ps, pseudoText(ps)));
        }
      }
      for (const [key, role] of list) {
        if (rolesWanted && !rolesWanted.includes(role)) continue;
        if (!found.has(key)) found.set(key, new Set());
        found.get(key).add(role);
      }
      return found;
    };
    return this.withGameStyles(() => {
      const own = collect(el, true);
      const around = new Map();
      let node = el.parentElement;
      for (let i = 0; node && node !== this.doc.body && i < 5; i++, node = node.parentElement) {
        for (const [key, roles] of collect(node, false, ['background', 'border'])) {
          if (own.has(key)) continue;
          if (!around.has(key)) around.set(key, new Set());
          roles.forEach(r => around.get(key).add(r));
        }
      }
      const list = m => [...m].map(([key, roles]) => ({ key, roles: [...roles] }));
      return { own: list(own), around: list(around) };
    });
  }

  // Outlines the elements of this screen that show a game colour ('' for none).
  markColour(key) {
    if ((key || '') === (this.colourMark || '')) return;
    this.colourMark = key || '';
    this.redraw();
  }

  // ------------------------------------------------------------ screens
  // Shows a screen. A captured one is fetched first; if that fails the
  // stand-in given as screen.fallback is shown instead.
  async setScreen(screen) {
    const token = ++this.screenToken;
    let markup = null;
    if (screen.capture) {
      try { markup = await this.captureMarkup(screen); } catch { markup = null; }
      if (token !== this.screenToken) return false;
      if (markup == null) {
        if (!screen.fallback) return false;
        screen = screen.fallback;
      }
    }
    const doc = this.doc, root = doc.documentElement, body = doc.body;
    this.current = screen;
    for (const el of [root, body]) for (const a of [...el.attributes]) el.removeAttribute(a.name);
    root.lang = 'en';
    const standin = doc.getElementById('tc-standin');
    if (standin) standin.disabled = !!screen.capture;
    if (screen.capture) {
      for (const [k, v] of Object.entries(screen.html || {})) root.setAttribute(k, v);
      for (const [k, v] of Object.entries(screen.body || {})) body.setAttribute(k, v);
      body.innerHTML = markup;
      const local = v => new URL(v, this.captureBase).href;
      for (const el of doc.querySelectorAll('[data-tc-src]')) el.setAttribute('src', local(el.getAttribute('data-tc-src')));
      for (const el of doc.querySelectorAll('[data-tc-href]')) el.setAttribute('href', local(el.getAttribute('data-tc-href')));
    } else {
      root.className = ('game-menu-style-ready ' + (screen.html || '')).trim();
      body.className = screen.body || '';
      body.innerHTML = screen.markup();
    }
    if (this.picking) root.style.cursor = 'crosshair';
    this.layer = doc.createElement('tc-layer');
    this.styleLayer(this.layer);
    body.appendChild(this.layer);
    const wordmark = doc.querySelector('img[data-tc-wordmark]');
    if (wordmark) {
      wordmark.onerror = () => { wordmark.replaceWith(doc.createTextNode('ASCIILANDS')); };
      wordmark.src = GAME_ROOT + 'media/asciilands-wordmark-cut.webp';
    }
    const modal = doc.querySelector('dialog[data-tc-modal]');
    if (modal) { try { modal.showModal(); } catch { modal.setAttribute('open', ''); } }
    this.raiseLayer();
    this.drawWorlds();
    this.colourIndex = null;
    if (screen.capture) this.refit();
    this.redraw();
    return true;
  }

  // The marks layer stays above everything, a modal dialog included.
  styleLayer(layer) {
    const s = layer.style;
    for (const [k, v] of [['position', 'fixed'], ['inset', '0'], ['width', '100%'], ['height', '100%'], ['margin', '0'], ['padding', '0'], ['border', '0'],
      ['background', 'transparent'], ['overflow', 'visible'], ['pointer-events', 'none'], ['z-index', '2147483647'], ['display', 'block'], ['filter', 'none'], ['opacity', '1']]) s.setProperty(k, v, 'important');
  }

  raiseLayer() {
    const layer = this.layer;
    if (!layer || !layer.showPopover) return;
    try { layer.popover = 'manual'; if (layer.matches(':popover-open')) layer.hidePopover(); layer.showPopover(); } catch {}
  }

  drawWorlds() {
    const win = this.doc.defaultView;
    for (const c of this.doc.querySelectorAll('canvas[data-tc-world], canvas[data-tc-portrait]')) {
      if (c.dataset.tcPortrait) { drawPortrait(c, +c.dataset.tcPortrait); continue; }
      c.width = win.innerWidth;
      c.height = win.innerHeight;
      drawWorld(c, c.dataset.tcWorld === 'title');
    }
  }

  // ------------------------------------------------------------ picking
  installEvents() {
    const doc = this.doc, win = doc.defaultView;
    doc.addEventListener('mousemove', e => {
      if (!this.picking) return;
      const el = this.pickable(e.target);
      if (el !== this.hoverEl) { this.hoverEl = el; this.drawHover(); }
    }, true);
    doc.addEventListener('click', e => {
      const el = this.pickable(e.target);
      e.preventDefault();
      if (!this.picking || !el) return;
      e.stopPropagation();
      this.hoverEl = null;
      this.hooks.onPick?.(el);
    }, true);
    doc.addEventListener('keydown', e => { if (e.key === 'Escape' && this.picking) { e.preventDefault(); this.hooks.onCancel?.(); } }, true);
    doc.addEventListener('submit', e => e.preventDefault(), true);
    doc.addEventListener('cancel', e => e.preventDefault(), true);   // keep the dialog open on Esc
    doc.addEventListener('mouseleave', () => { this.hoverEl = null; this.drawHover(); });
    win.addEventListener('resize', () => { this.drawWorlds(); this.refit(); this.redraw(); });
    doc.addEventListener('scroll', () => this.redraw(), true);
  }

  pickable(el) {
    while (el && el.nodeType === 1 && el.tagName.toLowerCase().startsWith('tc-')) el = el.parentElement;
    if (!el || el.nodeType !== 1 || el === this.doc.documentElement) return null;
    return el;
  }

  setPicking(on) {
    this.picking = on;
    this.hoverEl = null;
    this.doc.documentElement.style.cursor = on ? 'crosshair' : '';
    this.drawHover();
  }

  box(rect, color, fill, label) {
    const b = this.doc.createElement('tc-box');
    const s = b.style;
    for (const [k, v] of [['position', 'fixed'], ['left', rect.left + 'px'], ['top', rect.top + 'px'], ['width', rect.width + 'px'], ['height', rect.height + 'px'],
      ['outline', '2px solid ' + color], ['outline-offset', '-1px'], ['background', fill], ['box-sizing', 'border-box'], ['pointer-events', 'none'], ['display', 'block'], ['margin', '0'], ['padding', '0'], ['border', '0']]) s.setProperty(k, v, 'important');
    if (label) {
      const t = this.doc.createElement('tc-tag');
      t.textContent = label;
      const ts = t.style;
      const above = rect.top > 22;
      for (const [k, v] of [['position', 'absolute'], ['left', '-2px'], [above ? 'bottom' : 'top', above ? '100%' : '100%'], ['margin', above ? '0 0 2px' : '2px 0 0'], ['background', color], ['color', '#08121a'],
        ['font', '600 12px/1.4 system-ui, sans-serif'], ['padding', '1px 6px'], ['white-space', 'nowrap'], ['border-radius', '3px'], ['display', 'block'], ['letter-spacing', '0'], ['text-transform', 'none'], ['text-shadow', 'none']]) ts.setProperty(k, v, 'important');
      b.appendChild(t);
    }
    return b;
  }

  drawHover() {
    if (!this.layer) return;
    this.layer.querySelectorAll('tc-box[data-hover]').forEach(b => b.remove());
    const el = this.hoverEl;
    if (!el || !this.picking) return;
    const r = el.getBoundingClientRect();
    const b = this.box(r, '#ffd166', 'rgba(255, 209, 102, 0.14)', this.describe(el));
    b.dataset.hover = '1';
    this.layer.appendChild(b);
  }

  // Outlines everything the selector matches (the element being edited).
  mark(selector) { this.marked = selector || ''; this.redraw(); }

  redraw() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => {
      if (!this.layer) return;
      this.layer.querySelectorAll('tc-box:not([data-hover])').forEach(b => b.remove());
      if (this.colourMark) {
        const els = [...(this.screenColours().get(this.colourMark) || [])];
        for (const el of els.slice(0, 150)) {
          const r = el.getBoundingClientRect();
          if (!r.width && !r.height) continue;
          this.layer.appendChild(this.box(r, '#ff4fd8', 'rgba(255, 79, 216, 0.12)', ''));
        }
      }
      if (!this.marked) return;
      let els = [];
      try { els = [...this.doc.querySelectorAll(this.marked)]; } catch { return; }
      for (const el of els.slice(0, 80)) {
        const r = el.getBoundingClientRect();
        if (!r.width && !r.height) continue;
        this.layer.appendChild(this.box(r, '#7fd4ff', 'rgba(127, 212, 255, 0.10)', ''));
      }
    });
  }

  count(selector) {
    try { return this.doc.querySelectorAll(selector).length; } catch { return -1; }
  }

  describe(el) {
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    const cls = [...el.classList].filter(c => !c.startsWith('tc-')).slice(0, 3);
    if (cls.length) s += '.' + cls.join('.');
    return s;
  }

  // Selectors for a picked element: { general (all like it), specific (just this one) }.
  selectorsFor(el) {
    const esc = CSS.escape;
    if (stableId(el.id)) { const s = '#' + esc(el.id); return { general: s, specific: s }; }
    const compound = (node, withAttrs) => {
      const tag = node.tagName.toLowerCase();
      const cls = [...node.classList].filter(c => !STATE_CLASS.test(c));
      let s = cls.length ? cls.map(c => '.' + esc(c)).join('') : tag;
      if (withAttrs) for (const a of KEY_ATTRS) if (node.hasAttribute(a)) { s = (cls.length ? s : tag) + `[${a}="${node.getAttribute(a)}"]`; break; }
      return s;
    };
    const chain = [];
    let cur = el.parentElement, anchor = '';
    while (cur && cur !== this.doc.body && cur !== this.doc.documentElement) {
      if (stableId(cur.id)) { anchor = '#' + esc(cur.id); break; }
      if (chain.length < 2 && [...cur.classList].some(c => !STATE_CLASS.test(c))) chain.unshift(compound(cur, false));
      cur = cur.parentElement;
    }
    const join = last => [anchor, ...chain, last].filter(Boolean).join(' ');
    const general = join(compound(el, false));
    let specific = join(compound(el, true));
    if (specific === general && this.count(general) > 1) {
      const same = [...el.parentElement.children].filter(c => c.tagName === el.tagName);
      if (same.length > 1) specific = general + `:nth-of-type(${same.indexOf(el) + 1})`;
    }
    return { general, specific };
  }
}

// ---------------------------------------------------------------- which variables the game uses
// The colour variables that change how any of the given screens looks. Runs
// in a hidden copy of the preview with the same game styles. Each variable
// gets its own loud colour at once, applied the way a theme applies it
// (themeFor(vars) returns the preview's theme CSS); a shown colour property
// that turns into one of them names its variable. A change no loud colour
// explains (a variable mixed into another colour) is traced by trying the
// remaining variables in halves.
const loudColour = i => `rgb(3, ${10 + i}, 251)`;
const nextFrame = win => new Promise(r => win.setTimeout(r, 0));

export async function variableUsage(source, screens, names, themeFor, onProgress) {
  const iframe = document.createElement('iframe');
  iframe.src = source.iframe.src;
  iframe.tabIndex = -1;
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;left:-30000px;top:0;width:1600px;height:900px;border:0;visibility:hidden;pointer-events:none';
  document.body.append(iframe);
  const used = new Set();
  try {
    const p = new Preview(iframe);
    p.analysis = true;
    await p.ready();
    p.setCaptures(source.captures, source.captureBase);
    p.markup = source.markup;
    await p.insertSheets(source.sheets);
    const win = p.doc.defaultView;
    const readAll = els => {
      const out = new Map();
      for (const el of els) {
        const cs = win.getComputedStyle(el);
        for (const [, prop, value] of shownValues(el, cs)) out.set(el, (out.get(el) || []).concat([[prop, value, '']]));
        for (const pseudo of PSEUDOS) {
          const ps = win.getComputedStyle(el, pseudo);
          if (pseudoShown(ps)) for (const [, prop, value] of shownValues(el, ps, pseudoText(ps))) out.set(el, (out.get(el) || []).concat([[prop, value, pseudo]]));
        }
      }
      return out;
    };
    const value = (el, prop, pseudo) => win.getComputedStyle(el, pseudo || null).getPropertyValue(prop);
    const loud = list => themeFor(Object.fromEntries(list.map(n => [n, loudColour(names.indexOf(n))])));
    let done = 0;
    for (const screen of screens) {
      if (await p.setScreen(screen)) {
        p.setTheme({ normal: '', important: '' });
        const els = p.shownElements().map(x => x.el);
        const base = readAll(els);
        // Rounds: the variables not found yet, all loud. A variable the game
        // reads only through another one the theme also sets shows in a later
        // round, once that one is found and left alone.
        for (let round = 0; round < 6; round++) {
          const rest = names.filter(n => !used.has(n));
          if (!rest.length) break;
          p.setTheme(loud(rest));
          const before = used.size;
          const unexplained = [];
          for (const [el, list] of base) {
            for (const [prop, was, pseudo] of list) {
              const now = value(el, prop, pseudo);
              if (now === was) continue;
              let named = false;
              for (const key of computedColours(now)) {
                const r = parseInt(key.slice(1, 3), 16), g = parseInt(key.slice(3, 5), 16), b = parseInt(key.slice(5, 7), 16);
                if (r === 3 && b === 251 && rest.includes(names[g - 10])) { used.add(names[g - 10]); named = true; }
              }
              if (!named) unexplained.push([el, prop, pseudo, was]);
            }
          }
          if (unexplained.length) {
            const changes = group => {
              p.setTheme(loud(group));
              return unexplained.some(([el, prop, pseudo, was]) => value(el, prop, pseudo) !== was);
            };
            const split = group => {
              if (!group.length || !changes(group)) return;
              if (group.length === 1) { used.add(group[0]); return; }
              split(group.slice(0, group.length >> 1));
              split(group.slice(group.length >> 1));
            };
            split(rest.filter(n => !used.has(n)));
          }
          if (used.size === before) break;
        }
        p.setTheme({ normal: '', important: '' });
      }
      onProgress?.(++done, screens.length);
      await nextFrame(window);
    }
    return used;
  } finally {
    iframe.remove();
  }
}

// ---------------------------------------------------------------- drawing
// A made-up landscape of text glyphs, so filters and overlays have something to show on.
function noise(x, y) {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}
function smooth(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const a = noise(xi, yi), b = noise(xi + 1, yi), c = noise(xi, yi + 1), d = noise(xi + 1, yi + 1);
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function drawWorld(c, title) {
  const g = c.getContext('2d');
  const w = c.width, h = c.height, cw = 11, ch = 18;
  g.fillStyle = title ? '#070a08' : '#0c120c';
  g.fillRect(0, 0, w, h);
  g.font = '15px Consolas, "Courier New", monospace';
  g.textBaseline = 'top';
  for (let y = 0; y < h / ch; y++) {
    for (let x = 0; x < w / cw; x++) {
      const n = smooth(x / 9, y / 7) * 0.7 + smooth(x / 3, y / 3) * 0.3;
      const river = Math.abs(y - (h / ch) * 0.62 - Math.sin(x / 11) * 4) < 1.6;
      let glyph, color;
      if (river) { glyph = noise(x, y) > 0.5 ? '~' : '≈'; color = '#3f7fb5'; }
      else if (n > 0.66) { glyph = noise(x, y) > 0.4 ? '♣' : '♠'; color = '#2f7a3c'; }
      else if (n > 0.55) { glyph = '"'; color = '#5d9c48'; }
      else if (n < 0.2) { glyph = '^'; color = '#8d8a7c'; }
      else { glyph = noise(x, y) > 0.7 ? ',' : '.'; color = '#40583a'; }
      if (noise(x + 3, y + 7) > 0.995) { glyph = '*'; color = '#ffcf5a'; }
      g.fillStyle = title ? color + '99' : color;
      g.fillText(glyph, x * cw, y * ch);
    }
  }
  if (!title) {
    g.fillStyle = '#ffe9a8';
    g.font = 'bold 18px Consolas, monospace';
    g.fillText('@', Math.round(w / 2 / cw) * cw, Math.round(h / 2 / ch) * ch);
  }
}
function drawPortrait(c, n) {
  const g = c.getContext('2d');
  g.clearRect(0, 0, c.width, c.height);
  g.font = 'bold 15px Consolas, monospace';
  g.textAlign = 'center';
  g.fillStyle = n === 1 ? '#e7c992' : '#c8a2e0';
  ['  o  ', ' /|\\ ', '  |  ', ' / \\ '].forEach((line, i) => g.fillText(line, c.width / 2, 22 + i * 16));
}
