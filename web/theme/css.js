// CSS tools for the theme creator: a small tolerant parser, the app's rule for
// which url()s a theme may load, the preview's copy of how the app applies a
// theme (boosted rules, !important winning), the palette recolour (colour map
// and hue rule), the list of the game's own colours, and the performance
// check. No dependencies.

// ---------------------------------------------------------------- parser
// Nodes:
//   { type: 'rule', selector, decls: [decl], rules: [node] }   (rules: CSS nesting)
//   { type: 'at', name, prelude, decls?: [decl], rules?: [node] }
//   { type: 'stmt', name, prelude }                            (@import ...;)
//   decl: { prop, value, important }
const GROUP_AT = new Set(['media', 'supports', 'layer', 'container', 'document', '-moz-document', 'scope', 'starting-style']);

// Index of the next stop character at depth 0, skipping strings, comments and
// anything in brackets. Returns text.length when there is none.
function scan(text, i, stops) {
  let depth = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === '"' || c === "'") { i = skipString(text, i); continue; }
    if (c === '\\') { i += 2; continue; }
    if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && depth > 0) depth--;
    else if (depth === 0 && stops.includes(c)) return i;
    i++;
  }
  return n;
}

function skipString(text, i) {
  const q = text[i];
  i++;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') { i += 2; continue; }
    if (c === q || c === '\n') return i + 1;
    i++;
  }
  return i;
}

// Index just after the } that closes the { at i.
function matchBrace(text, i) {
  let depth = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === '"' || c === "'") { i = skipString(text, i); continue; }
    if (c === '\\') { i += 2; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i + 1; }
    i++;
  }
  return n;
}

const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '');

function parseDecl(text) {
  const t = stripComments(text).trim();
  if (!t) return null;
  const colon = scan(t, 0, ':');
  if (colon >= t.length) return null;
  let prop = t.slice(0, colon).trim();
  if (!prop.startsWith('--')) prop = prop.toLowerCase();
  let value = t.slice(colon + 1).trim();
  let important = false;
  const m = /!\s*important\s*$/i.exec(value);
  if (m) { important = true; value = value.slice(0, m.index).trim(); }
  return { prop, value, important };
}

// Parses a block body. inRule: declarations allowed (a rule or @font-face body).
function parseBody(text, start, end, inRule) {
  const decls = [], rules = [];
  let i = start;
  while (i < end) {
    // skip whitespace and comments
    const c = text[i];
    if (/\s/.test(c) || c === ';') { i++; continue; }
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? end : e + 2; continue; }
    if (c === '}') { i++; continue; }
    if (c === '@') {
      const m = /^@([\w-]+)/.exec(text.slice(i, i + 64));
      const name = m ? m[1].toLowerCase() : '';
      const stop = Math.min(scan(text, i, '{;}'), end);
      const prelude = stripComments(text.slice(i + 1 + name.length, stop)).trim();
      if (stop >= end || text[stop] !== '{') {
        rules.push({ type: 'stmt', name, prelude });
        i = stop + 1;
        continue;
      }
      const close = Math.min(matchBrace(text, stop), end);
      const bare = name.replace(/^-[a-z]+-(?=keyframes)/, '');
      if (GROUP_AT.has(name) || bare === 'keyframes') {
        const body = parseBody(text, stop + 1, close - 1, bare !== 'keyframes');
        rules.push({ type: 'at', name, prelude, rules: body.rules, decls: body.decls.length ? body.decls : undefined });
      } else {
        const body = parseBody(text, stop + 1, close - 1, true);
        rules.push({ type: 'at', name, prelude, decls: body.decls, rules: body.rules.length ? body.rules : undefined });
      }
      i = close;
      continue;
    }
    const stop = Math.min(scan(text, i, inRule ? '{;}' : '{}'), end);
    if (stop < end && text[stop] === '{') {
      const close = Math.min(matchBrace(text, stop), end);
      const selector = stripComments(text.slice(i, stop)).trim().replace(/\s+/g, ' ');
      const body = parseBody(text, stop + 1, close - 1, true);
      rules.push({ type: 'rule', selector, decls: body.decls, rules: body.rules });
      i = close;
      continue;
    }
    if (inRule) {
      const d = parseDecl(text.slice(i, stop));
      if (d) decls.push(d);
    }
    i = stop + 1;
  }
  return { decls, rules };
}

export function parseCss(text) {
  return parseBody(String(text || ''), 0, String(text || '').length, false).rules;
}

// ---------------------------------------------------------------- printing
function declText(d, indent) {
  return indent + d.prop + ': ' + d.value + (d.important ? ' !important' : '') + ';';
}

export function printCss(nodes, indent = '') {
  const out = [];
  for (const n of nodes) {
    if (n.type === 'stmt') { out.push(indent + '@' + n.name + (n.prelude ? ' ' + n.prelude : '') + ';'); continue; }
    const head = n.type === 'rule' ? n.selector : '@' + n.name + (n.prelude ? ' ' + n.prelude : '');
    const inner = [];
    for (const d of n.decls || []) inner.push(declText(d, indent + '  '));
    if (n.rules && n.rules.length) inner.push(printCss(n.rules, indent + '  '));
    out.push(indent + head + ' {' + (inner.length ? '\n' + inner.join('\n') + '\n' + indent : '') + '}');
  }
  return out.join('\n');
}

// Compact form for the preview (much smaller for the game's sheets).
export function minifyCss(nodes) {
  let s = '';
  for (const n of nodes) {
    if (n.type === 'stmt') { s += '@' + n.name + (n.prelude ? ' ' + n.prelude : '') + ';'; continue; }
    s += (n.type === 'rule' ? n.selector : '@' + n.name + (n.prelude ? ' ' + n.prelude : '')) + '{';
    for (const d of n.decls || []) s += d.prop + ':' + d.value + (d.important ? '!important' : '') + ';';
    if (n.rules && n.rules.length) s += minifyCss(n.rules);
    s += '}';
  }
  return s;
}

// Splits a selector list at top-level commas.
export function splitSelectors(sel) {
  const out = [];
  let i = 0, start = 0;
  while (i <= sel.length) {
    const stop = scan(sel, i, ',');
    out.push(sel.slice(start, stop).trim());
    i = start = stop + 1;
    if (stop >= sel.length) break;
  }
  return out.filter(Boolean);
}

// ---------------------------------------------------------------- url rules
// The same rule as the app (src/recolor.js, filterThemeCss): a theme may load
// data: URLs, #ids, and files under /play/theme/ and /play/modfonts/, written
// in full or relative to the page. Anything else is left out by the app.
export const GAME_ROOT = 'https://asciilands.io/play/';
const LOCAL_PATHS = ['/play/theme/', '/play/modfonts/'];

export function localUrl(ref) {
  const text = String(ref).trim();
  if (/^data:/i.test(text) || /^#[^\s]*$/.test(text)) return true;
  let u;
  try { u = new URL(text, GAME_ROOT); } catch { return false; }
  return u.origin === new URL(GAME_ROOT).origin && LOCAL_PATHS.some(p => u.pathname.startsWith(p));
}

// Which theme file a local url() names: 'assets/theme/x.png' or 'assets/modfonts/x.ttf', or ''.
export function assetPathOf(ref) {
  const text = String(ref).trim();
  if (/^(data:|#)/i.test(text)) return '';
  let u;
  try { u = new URL(text, GAME_ROOT); } catch { return ''; }
  if (u.origin !== new URL(GAME_ROOT).origin) return '';
  for (const p of LOCAL_PATHS) {
    if (u.pathname.startsWith(p)) {
      let rest = u.pathname.slice(p.length);
      try { rest = decodeURIComponent(rest); } catch {}
      return 'assets/' + p.slice(6) + rest;
    }
  }
  return '';
}

function unescapeCss(text) {
  return text.replace(/\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\([^\n\r\f0-9a-fA-F])/g, (_m, hex, ch) => {
    if (!hex) return ch;
    const code = parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '�';
  });
}

const URL_FN = /url\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|([^"'()\s]*))\s*\)/iy;
const URL_START = /(?<![\w-])url\(/gi;
const IMAGE_SET = /(?<![\w-])(?:-webkit-)?image-set\(/i;
const QUOTED = /(type\(\s*)?(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)')/gi;

// Every address a value can load.
export function urlRefs(raw) {
  const text = unescapeCss(String(raw).replace(/\/\*[\s\S]*?\*\//g, ' '));
  const refs = [];
  let m, end = 0;
  URL_START.lastIndex = 0;
  while ((m = URL_START.exec(text))) {
    if (m.index < end) continue;
    URL_FN.lastIndex = m.index;
    const hit = URL_FN.exec(text);
    if (!hit) { refs.push('url( that could not be read'); continue; }
    refs.push(hit[1] ?? hit[2] ?? hit[3] ?? '');
    end = URL_FN.lastIndex;
  }
  if (IMAGE_SET.test(text)) {
    QUOTED.lastIndex = 0;
    while ((m = QUOTED.exec(text))) if (!m[1]) refs.push(m[2] ?? m[3] ?? '');
  }
  return refs;
}

// Walks every declaration: fn(decl, where, parentList, index). where is the
// selector, or '@font-face' and the like.
function walkDecls(nodes, fn, where = '') {
  for (const n of nodes) {
    if (n.type === 'stmt') continue;
    const here = n.type === 'rule' ? n.selector : '@' + n.name + (n.prelude ? ' ' + n.prelude : '');
    const label = n.type === 'rule' ? here : (n.decls ? here : where);
    if (n.decls) for (let i = 0; i < n.decls.length; i++) fn(n.decls[i], n.type === 'rule' ? here : label, n);
    if (n.rules) walkDecls(n.rules, fn, n.type === 'rule' ? here : where);
  }
}

// What the app leaves out of a theme's custom.css. Returns
// { nodes (filtered copy), stripped: [{ where, what }] }.
export function filterThemeNodes(nodes) {
  const stripped = [];
  const short = t => (t.length > 100 ? t.slice(0, 97) + '...' : t);
  const visit = (list, where) => list.filter(n => {
    if (n.type === 'stmt') {
      if (n.name.replace(/^-[a-z]+-/, '') === 'import') { stripped.push({ where: '@import', what: short('@import ' + n.prelude) }); return false; }
      return true;
    }
    const here = n.type === 'rule' ? n.selector : '@' + n.name + (n.prelude ? ' ' + n.prelude : '');
    if (n.decls) {
      n.decls = n.decls.filter(d => {
        const bad = urlRefs(d.value).filter(ref => !localUrl(ref));
        for (const ref of bad) stripped.push({ where: n.type === 'rule' || n.decls ? here : where, what: d.prop + ': url(' + short(ref) + ')' });
        return !bad.length;
      });
    }
    if (n.rules) n.rules = visit(n.rules, n.type === 'rule' ? here : where);
    return true;
  });
  const copy = JSON.parse(JSON.stringify(nodes));
  return { nodes: visit(copy, ''), stripped };
}

// Rewrites each url() in a value: map(ref) returns the new address, or null to keep it.
export function mapUrls(value, map) {
  return String(value).replace(/(?<![\w-])url\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|([^"'()\s]*))\s*\)/gi, (all, a, b, c) => {
    const ref = a ?? b ?? c ?? '';
    const next = map(ref);
    return next == null ? all : 'url("' + next.replace(/"/g, '%22') + '")';
  });
}

export function mapNodeUrls(nodes, map) {
  walkDecls(nodes, d => { if (/url\(/i.test(d.value)) d.value = mapUrls(d.value, map); });
  return nodes;
}

// ---------------------------------------------------------------- how the app applies a theme
// The app adds :not(#m0d) to each selector of the theme (one ID's worth), so
// plain rules meet the game's on equal terms, and puts the !important
// declarations in a user-level sheet where they beat everything the game has.
// The preview does the same with a cascade layer: an !important declaration
// in a layer beats every unlayered !important one.
const BOOST = ':not(#m0d)';
const PSEUDO_EL = /::|:(before|after|first-line|first-letter)\b/i;

export function boostSelector(sel) {
  return splitSelectors(sel).map(s => {
    // last compound: after the last top-level combinator
    let depth = 0, start = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (depth === 0 && (c === ' ' || c === '>' || c === '+' || c === '~')) start = i + 1;
    }
    const last = s.slice(start);
    const m = PSEUDO_EL.exec(last);
    if (m) return s.slice(0, start + m.index) + BOOST + s.slice(start + m.index);
    return s + BOOST;
  }).join(', ');
}

const NO_BOOST_AT = new Set(['font-face', 'keyframes', 'property', 'page', 'counter-style', 'font-feature-values', 'font-palette-values']);

// Returns { normal, important } CSS text for the preview.
export function splitForPreview(nodes) {
  const pick = (list, wantImportant, top) => {
    const out = [];
    for (const n of list) {
      if (n.type === 'stmt') { if (!wantImportant && n.name !== 'import') out.push(n); continue; }
      const bare = n.type === 'at' ? n.name.replace(/^-[a-z]+-/, '') : '';
      if (n.type === 'at' && NO_BOOST_AT.has(bare)) { if (!wantImportant) out.push(n); continue; }
      const decls = (n.decls || []).filter(d => d.important === wantImportant)
        .map(d => ({ prop: d.prop, value: d.value, important: d.important }));
      const rules = n.rules ? pick(n.rules, wantImportant, n.type === 'at' && top) : [];
      if (!decls.length && !rules.length) continue;
      const copy = { ...n, decls, rules };
      if (n.type === 'rule' && top) copy.selector = boostSelector(n.selector);
      out.push(copy);
    }
    return out;
  };
  const normal = minifyCss(pick(nodes, false, true));
  const imp = pick(nodes, true, true);
  return { normal, important: imp.length ? '@layer tc-theme-important{' + minifyCss(imp) + '}' : '' };
}

// ---------------------------------------------------------------- palette (the app's recolour, for the preview)
// The same colour rules as src/recolor.js: the colour map ("colors" in
// palette.json, exact game colours swapped) first, then the hue rule
// (mapColor) for the rest. scripts/recolor-tests.js checks that the two
// agree. The preview copies every colour declaration in a family that has a
// recoloured one, boosted, so the copies win over the game's rules in the
// same order.
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const ch = t => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [ch(h + 1 / 3), ch(h), ch(h - 1 / 3)].map(v => Math.round(v * 255));
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Where the editor's Palette tab starts a new palette.
export const DEFAULT_PALETTE = { enabled: true, panelHue: 208, panelSaturation: 1, panelMinSaturation: 0.22, panelLightness: 1, brightHue: 165 };
// What the app uses for a field palette.json leaves out (src/recolor.js DEFAULT_PALETTE).
const APP_PALETTE = { enabled: true, panelHue: 252, panelSaturation: 1.3, panelMinSaturation: 0.22, panelLightness: 1, brightHue: 165 };
export const HUE_FIELDS = ['panelHue', 'panelSaturation', 'panelMinSaturation', 'panelLightness', 'brightHue'];
const MAX_COLOURS = 1000;

function mapColor([r, g, b], p) {
  const [h, s, l] = rgbToHsl(r, g, b);
  if (l < 0.03 || l > 0.97) return null;
  const green = h >= 62 && h <= 185 && s >= 0.04;
  const warmDark = h >= 12 && h < 62 && l < 0.16 && s < 0.45;
  const greyDark = s < 0.12 && l < 0.25;
  if (green && s >= 0.4 && l >= 0.5) return hslToRgb(p.brightHue, s, l);
  if (green || warmDark || greyDark) {
    const hue = p.panelHue + (l - 0.3) * 14;
    const sat = clamp(s * p.panelSaturation + 0.06, p.panelMinSaturation, 0.62);
    return hslToRgb(hue, sat, clamp(l * p.panelLightness, 0, 1));
  }
  return null;
}
function parseHex(text) {
  let hex = text.slice(1);
  if (![3, 4, 6, 8].includes(hex.length) || /[^0-9a-f]/i.test(hex)) return null;
  if (hex.length <= 4) hex = hex.replace(/./g, c => c + c);
  const n = i => parseInt(hex.slice(i, i + 2), 16);
  return { rgb: [n(0), n(2), n(4)], alpha: hex.length === 8 ? n(6) / 255 : 1, hasAlpha: hex.length === 8 };
}
function parseFunction(text) {
  const m = /^(rgba?|hsla?)\(\s*([^()]*)\)$/i.exec(text);
  if (!m) return null;
  const parts = m[2].trim().split(/\s*[,/]\s*|\s+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  if (parts.some(x => !/^[+-]?(\d+\.?\d*|\.\d+)(%|deg)?$/.test(x))) return null;
  const num = x => parseFloat(x);
  const hasAlpha = parts[3] !== undefined;
  const alpha = clamp(!hasAlpha ? 1 : parts[3].endsWith('%') ? num(parts[3]) / 100 : num(parts[3]), 0, 1);
  if (m[1].toLowerCase().startsWith('hsl')) return { rgb: hslToRgb(num(parts[0]), num(parts[1]) / 100, num(parts[2]) / 100), alpha, hasAlpha };
  const channel = x => clamp(Math.round(x.endsWith('%') ? num(x) * 2.55 : num(x)), 0, 255);
  return { rgb: parts.slice(0, 3).map(channel), alpha, hasAlpha };
}
function formatColor([r, g, b], alpha) {
  if (alpha >= 1) return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  return `rgba(${r},${g},${b},${+alpha.toFixed(3)})`;
}

// The CSS named colours (transparent and currentColor are not colours here).
const NAMED = new Map((
  'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 '
  + 'blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 '
  + 'chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b '
  + 'darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f '
  + 'darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f '
  + 'darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 '
  + 'dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff '
  + 'gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 '
  + 'indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 '
  + 'lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 '
  + 'lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa '
  + 'lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 '
  + 'magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db '
  + 'mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 '
  + 'midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 '
  + 'olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 '
  + 'paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd '
  + 'powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 '
  + 'salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd '
  + 'slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 '
  + 'tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32'
).split(' ').reduce((pairs, word, i, all) => (i % 2 ? pairs : pairs.concat([[word, all[i + 1]]])), []));

// { rgb, alpha, hasAlpha } for a colour written as the app reads it, or null.
export function parseColorText(text) {
  const t = String(text).trim();
  const named = NAMED.get(t.toLowerCase());
  const color = t[0] === '#' ? parseHex(t) : named ? parseHex('#' + named) : parseFunction(t);
  return color && color.rgb.every(Number.isFinite) && Number.isFinite(color.alpha) ? color : null;
}
export const rgbKey = rgb => '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');

// palette.json's "colors", checked as the app checks it (src/recolor.js normalizeColors).
function normalizeColors(input, warn) {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) {
    warn('"colors" must be an object like { "#111c16": "#1d1630" }; it is ignored.');
    return null;
  }
  const out = {};
  const seen = new Map();
  let count = 0;
  for (const [key, value] of Object.entries(input)) {
    const from = parseColorText(key);
    if (!from) { warn(`"colors": "${String(key).slice(0, 40)}" is not a colour the app can read (use #rrggbb, rgb() or a colour name); it is skipped.`); continue; }
    const to = typeof value === 'string' ? parseColorText(value) : null;
    if (!to) { warn(`"colors": the replacement for "${key}" is not a colour the app can read; it is skipped.`); continue; }
    if (++count > MAX_COLOURS) { warn(`"colors": only the first ${MAX_COLOURS} entries are used.`); break; }
    const id = rgbKey(from.rgb);
    if (seen.has(id)) warn(`"colors": "${seen.get(id)}" and "${key}" are the same colour (${id}); the later one is used.`);
    seen.set(id, key);
    out[id] = to.hasAlpha ? `rgba(${to.rgb.join(',')},${+to.alpha.toFixed(3)})` : rgbKey(to.rgb);
  }
  return Object.keys(out).length ? out : null;
}

// palette.json read the way the app reads it (src/recolor.js normalizePalette).
export function normalizePalette(input, warn = () => {}) {
  const palette = { ...APP_PALETTE, hue: true, colors: null };
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    if (input !== undefined && input !== null) warn('it must be a JSON object; the default palette is used.');
    return palette;
  }
  for (const key of Object.keys(APP_PALETTE)) {
    if (!(key in input)) continue;
    if (typeof input[key] === typeof APP_PALETTE[key] && (typeof input[key] !== 'number' || Number.isFinite(input[key]))) palette[key] = input[key];
    else warn(`"${key}" must be a ${typeof APP_PALETTE[key]}; the default is used.`);
  }
  const hasColors = input.colors !== undefined;
  palette.colors = normalizeColors(input.colors, warn);
  if (typeof input.hue === 'boolean') palette.hue = input.hue;
  else {
    if (input.hue !== undefined) warn('"hue" must be true or false; it is ignored.');
    palette.hue = HUE_FIELDS.some(key => key in input) || !hasColors;
  }
  return palette;
}

const parsedMaps = new WeakMap();
function colourMap(p) {
  if (!p || !p.colors || typeof p.colors !== 'object') return null;
  let map = parsedMaps.get(p);
  if (!map) {
    map = new Map();
    for (const [key, value] of Object.entries(p.colors)) {
      const from = parseColorText(key), to = parseColorText(value);
      if (from && to) map.set(rgbKey(from.rgb), to);
    }
    parsedMaps.set(p, map);
  }
  return map.size ? map : null;
}

export const paletteActive = p => !!p && p.enabled !== false && (p.hue !== false || !!colourMap(p));

// The preview writes a swapped colour as a reference to two variables, so a
// new replacement needs only those variables set again (swapVarsCss):
//   --tc-swap-<rrggbb>    "r,g,b" of the replacement
//   --tc-swap-<rrggbb>-a  the replacement's own alpha, when it gives one
// The colour it gives is the one the app writes.
const swapVar = key => '--tc-swap-' + key.slice(1);

function recolour(color, p, map, vars) {
  if (color.alpha === 0) return null;
  const key = map ? rgbKey(color.rgb) : '';
  const swap = map && map.get(key);
  if (swap) {
    if (vars) return `rgba(var(${swapVar(key)}),var(${swapVar(key)}-a,${+color.alpha.toFixed(3)}))`;
    return formatColor(swap.rgb, swap.hasAlpha ? swap.alpha : color.alpha);
  }
  if (p.hue === false) return null;
  const mapped = mapColor(color.rgb, p);
  return mapped ? formatColor(mapped, color.alpha) : null;
}

const COLOR_TOKEN = /url\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)]*)\s*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^()]*\)/gi;
const COLOR_TOKEN_NAMED = /url\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)]*)\s*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^()]*\)|(?<![\w#.-])[a-z]+(?![\w(-])/gi;
const NAMED_PROPS = /^(color|background|border|outline|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration|column-rule|scrollbar-color|-webkit-text-fill-color|-webkit-text-stroke|filter)(-|$)/;

function tokenColor(token) {
  const first = token[0];
  if (first === '"' || first === "'" || /^url\(/i.test(token)) return null;
  if (first === '#') return parseHex(token);
  if (token.endsWith(')')) return parseFunction(token);
  const hex = NAMED.get(token.toLowerCase());
  return hex ? parseHex('#' + hex) : null;
}

// p: a palette (normalizePalette's result; a plain hue palette works too).
// prop: the declaration's property, for named colours. vars: write swaps as
// variable references (the preview).
export function remapValue(value, p, prop = '', vars = false) {
  const map = colourMap(p);
  const named = !!map && NAMED_PROPS.test(prop);
  return value.replace(named ? COLOR_TOKEN_NAMED : COLOR_TOKEN, token => {
    const color = tokenColor(token);
    return (color && recolour(color, p, map, vars)) || token;
  });
}

// The variables for the swapped colours (see swapVar).
export function swapVarsCss(p) {
  const map = colourMap(p);
  if (!map || !paletteActive(p)) return '';
  let s = '';
  for (const [key, to] of map) {
    s += `${swapVar(key)}:${to.rgb.join(',')};`;
    if (to.hasAlpha) s += `${swapVar(key)}-a:${+to.alpha.toFixed(3)};`;
  }
  return 'html:root{' + s + '}';
}

const FAMILY = /^(color|background|border|outline|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration|column-rule|scrollbar-color|-webkit-text-fill-color|-webkit-text-stroke|filter|backdrop-filter)(-|$)/;
const NOT_FAMILY = /^border-(radius|collapse|spacing|(top|bottom|start|end)-(left|right|start|end)-radius)/;
const familyOf = prop => (prop.startsWith('--') ? prop : (FAMILY.test(prop) && !NOT_FAMILY.test(prop) ? FAMILY.exec(prop)[1] : ''));

// sheets: parsed game sheets in page order. palette: normalizePalette's
// result. Returns override CSS text, with swapped colours as variable
// references (so it depends on which colours are swapped, not on what to).
export function paletteOverride(sheets, palette) {
  const p = palette;
  if (!paletteActive(p)) return '';
  const changed = new Set();
  const pass = fn => sheets.forEach(nodes => walkDecls(nodes, fn));
  pass(d => {
    const fam = familyOf(d.prop);
    if (fam && !changed.has(fam) && remapValue(d.value, p, d.prop) !== d.value) changed.add(fam);
  });
  if (!changed.size) return '';
  const copy = (list, top) => {
    const out = [];
    for (const n of list) {
      if (n.type === 'stmt') continue;
      if (n.type === 'at' && NO_BOOST_AT.has(n.name.replace(/^-[a-z]+-/, ''))) continue;
      const decls = (n.decls || []).filter(d => changed.has(familyOf(d.prop)))
        .map(d => ({ prop: d.prop, value: remapValue(d.value, p, d.prop, true), important: d.important }));
      const rules = n.rules ? copy(n.rules, n.type === 'at' && top) : [];
      if (!decls.length && !rules.length) continue;
      const c = { ...n, decls, rules };
      if (n.type === 'rule' && top) c.selector = boostSelector(n.selector);
      out.push(c);
    }
    return out;
  };
  return sheets.map(nodes => minifyCss(copy(nodes, true))).join('\n');
}

// The key paletteOverride's text depends on: the hue fields when the hue rule
// runs, and which colours are swapped.
export function overrideKey(p) {
  if (!paletteActive(p)) return '';
  const map = colourMap(p);
  return JSON.stringify([p.hue ? HUE_FIELDS.map(k => p[k]) : 0, map ? [...map.keys()].sort() : 0]);
}

// ---------------------------------------------------------------- the game's colours
// Every colour the game's stylesheets name, merged by red, green and blue:
// Map('#rrggbb' -> { key, rgb, rules, uses: { role: n }, subjects: Map, forms: Set, vars: Set }).
// rules counts the rules (and @-blocks) naming it; uses counts declarations by
// role: background, border, text, shadow, glow, icon, control, other, or
// 'variable' for a custom property.
const ROLE = [
  [/^background/, 'background'], [/^(border|outline|column-rule)/, 'border'],
  [/^(color|-webkit-text-fill-color|caret-color|text-decoration|-webkit-text-stroke)/, 'text'],
  [/^box-shadow|^filter/, 'shadow'], [/^text-shadow/, 'glow'], [/^(fill|stroke)/, 'icon'], [/^(accent-color|scrollbar-color)/, 'control'],
];
const VAR_ROLE = [
  [/(^|-)(bg|background|surface|panel|tile|fill|card|wash|plate|glass|shade|backdrop)(-|$)/, 'background'],
  [/(^|-)(line|edge|border|frame|rule|stroke|outline|ring)(-|$)/, 'border'],
  [/(^|-)(ink|text|fg|paper|muted|dim|label|title)(-|$)/, 'text'],
  [/(^|-)(shadow|glow)(-|$)/, 'shadow'],
];
const SUBJECTS = [
  [/hotbar/, 'hotbar'], [/minimap|\bmap\b|-map\b/, 'map'], [/chat/, 'chat'], [/tooltip|-tip\b/, 'tooltip'],
  [/btn|button|toggle/, 'button'], [/tab\b|tabs\b|-tab-/, 'tab'], [/slot|tile|cell/, 'slot'],
  [/hp|health|stamina|mana|vital|bar\b|-bar|meter|progress/, 'bar'], [/input|field|select|textarea|search/, 'input'],
  [/badge|pill|chip|tag\b/, 'badge'], [/title|heading|head\b|-head/, 'title'], [/item|gear|equip/, 'item'],
  [/menu/, 'menu'], [/panel|card|dock|box\b|frame|modal|dialog|window|sheet|plate|popup|toast|notice/, 'panel'],
];
// What a selector styles, in a word: the commonest subject among the parts
// of its list (inner lists such as :is() included), judged by their last
// compound selector.
export function subjectOf(selector) {
  const tally = new Map();
  for (const part of selector.toLowerCase().split(/[,()]/)) {
    const last = part.trim().split(/[\s>+~]+/).pop() || '';
    for (const [re, name] of SUBJECTS) if (re.test(last)) { tally.set(name, (tally.get(name) || 0) + 1); break; }
  }
  let best = '', most = 0;
  for (const [name, n] of tally) if (n > most) { best = name; most = n; }
  return best;
}

export function colourUsage(sheets) {
  const out = new Map();
  const visit = (nodes, where) => {
    for (const n of nodes) {
      if (n.type === 'stmt') continue;
      if (n.type === 'at' && /keyframes$/.test(n.name)) continue;
      const sel = n.type === 'rule' ? n.selector : where;
      const seenHere = new Set();
      for (const d of n.decls || []) {
        const custom = d.prop.startsWith('--');
        if (!custom && !familyOf(d.prop)) continue;
        const re = !custom && NAMED_PROPS.test(d.prop) ? COLOR_TOKEN_NAMED : COLOR_TOKEN;
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(d.value))) {
          const color = tokenColor(m[0]);
          if (!color || color.alpha === 0) continue;
          const key = rgbKey(color.rgb);
          let u = out.get(key);
          if (!u) out.set(key, u = { key, rgb: color.rgb, rules: 0, uses: {}, subjects: new Map(), forms: new Set(), vars: new Set() });
          let role = 'other';
          if (custom) {
            role = 'variable';
            u.vars.add(d.prop);
            for (const [r, name] of VAR_ROLE) if (r.test(d.prop)) { role = name; break; }
          } else for (const [r, name] of ROLE) if (r.test(d.prop)) { role = name; break; }
          u.uses[role] = (u.uses[role] || 0) + 1;
          if (u.forms.size < 6) u.forms.add(m[0]);
          const subject = custom ? '' : subjectOf(sel || '');
          const pair = subject + '|' + role;
          u.subjects.set(pair, (u.subjects.get(pair) || 0) + 1);
          if (!seenHere.has(key)) { seenHere.add(key); u.rules++; }
        }
      }
      if (n.rules) visit(n.rules, sel);
    }
  };
  for (const nodes of sheets) visit(nodes, '');
  return out;
}

// A plain name for a colour: "gold", "dark green", "pale grey".
export function colourName([r, g, b]) {
  const [h, s, l] = rgbToHsl(r, g, b);
  if (l < 0.08) return 'black';
  if (l > 0.95) return 'white';
  if (s < 0.12) return l < 0.3 ? 'dark grey' : l > 0.75 ? 'pale grey' : 'grey';
  let name = h < 15 || h >= 345 ? 'red' : h < 38 ? (l < 0.35 ? 'brown' : 'orange') : h < 52 ? 'gold' : h < 68 ? 'yellow'
    : h < 160 ? 'green' : h < 195 ? 'teal' : h < 250 ? 'blue' : h < 290 ? 'purple' : 'pink';
  if (name === 'gold' && l > 0.78) name = 'cream';
  if (l < 0.25 && name !== 'brown') name = 'dark ' + name;
  else if (l > 0.82 && name !== 'cream') name = 'pale ' + name;
  return name;
}

const PLURAL = { background: 'backgrounds', border: 'borders', text: 'text', shadow: 'shadows', glow: 'text glow', icon: 'icons', control: 'controls', other: 'other uses' };
// "panel backgrounds, menu borders, gold text": a colour's commonest uses,
// each with what it is most often on (when that is clear).
// subjects: Map('subject|role' -> n); defaults to the colour's uses in the CSS.
export function usageLabel(u, subjects = u.subjects) {
  const roles = new Map();
  for (const [pair, n] of subjects) {
    const [subject, role] = pair.split('|');
    if (role === 'variable') continue;
    if (!roles.has(role)) roles.set(role, { n: 0, subjects: new Map() });
    const r = roles.get(role);
    r.n += n;
    if (subject) r.subjects.set(subject, (r.subjects.get(subject) || 0) + n);
  }
  const parts = [...roles].sort((a, b) => b[1].n - a[1].n).slice(0, 3).map(([role, r]) => {
    const [subject, n] = [...r.subjects].sort((a, b) => b[1] - a[1])[0] || ['', 0];
    const on = n * 4 >= r.n && subject !== 'title' ? subject + ' ' : '';
    return role === 'text' ? on + colourName(u.rgb) + ' text' : on + PLURAL[role];
  });
  if (!parts.length && u.vars && u.vars.size) parts.push('variable ' + [...u.vars][0]);
  return parts.join(', ') || 'other uses';
}

// How much a colour matters to the look: its uses, with backgrounds and borders counting double.
export function usageScore(u) {
  let n = 0;
  for (const [role, count] of Object.entries(u.uses)) n += count * (role === 'background' || role === 'border' ? 2 : 1);
  return n;
}

// ---------------------------------------------------------------- performance check
const LAYOUT_PROPS = /^(width|height|min-width|min-height|max-width|max-height|top|left|right|bottom|inset|margin|padding|font-size|font|line-height|border-width|border|letter-spacing|flex|flex-basis|grid-template-columns|grid-template-rows|gap)(-|$)/;
const COSTLY_PROPS = /^(box-shadow|filter|backdrop-filter|text-shadow)$/;

function keyframeProps(nodes) {
  const out = new Map();
  const visit = list => list.forEach(n => {
    if (n.type === 'at' && /keyframes$/.test(n.name)) {
      const props = new Set();
      (n.rules || []).forEach(r => (r.decls || []).forEach(d => props.add(d.prop)));
      out.set(n.prelude.trim().replace(/^["']|["']$/g, ''), props);
    } else if (n.rules) visit(n.rules);
  });
  visit(nodes);
  return out;
}

function blurPx(value) {
  let max = 0;
  const re = /blur\(\s*([\d.]+)(px|em|rem)?\s*\)/gi;
  let m;
  while ((m = re.exec(value))) max = Math.max(max, parseFloat(m[1]) * (m[2] && m[2] !== 'px' ? 16 : 1));
  return max;
}

// Broad :has(): attached to html, body, :root, * or nothing, or to a bare tag.
function broadHas(selector) {
  const out = [];
  for (const s of splitSelectors(selector)) {
    const re = /(^|[\s>+~(,])([a-z*]*|:root)(:has\()/gi;
    let m;
    while ((m = re.exec(s))) {
      const subject = m[2].toLowerCase();
      if (!subject || subject === '*' || subject === 'html' || subject === 'body' || subject === ':root' || /^[a-z]+$/.test(subject)) { out.push(s); break; }
    }
  }
  return out;
}

const short = (t, n = 80) => (t.length > n ? t.slice(0, n - 3) + '...' : t);

// Returns [{ level: 'warn' | 'note', text, where }].
export function checkCss(nodes, stripped = []) {
  const out = [];
  const frames = keyframeProps(nodes);
  for (const s of stripped) out.push({ level: 'warn', text: 'The app leaves this out (it loads a file from outside the theme): ' + s.what, where: s.where });
  walkDecls(nodes, (d, where) => {
    const v = d.value.toLowerCase();
    if (d.prop === 'backdrop-filter' || d.prop === '-webkit-backdrop-filter') {
      if (v !== 'none' && v !== 'initial' && v !== 'unset') out.push({ level: 'warn', text: 'backdrop-filter re-blurs everything behind the element every frame the world moves.', where });
    }
    if (d.prop === 'filter' || d.prop.startsWith('--')) {
      const px = blurPx(v);
      if (px >= 6) out.push({ level: 'warn', text: `filter: blur(${px}px) is a large blur. Keep blurs small or off things that move.`, where });
    }
    if (d.prop === 'animation' || d.prop === 'animation-iteration-count') {
      if (/\binfinite\b/.test(v)) {
        const names = d.prop === 'animation' ? v.split(',').map(a => a.trim().split(/\s+/)) : [];
        let costly = [];
        for (const parts of names) for (const part of parts) {
          const props = frames.get(part);
          if (props) costly.push(...[...props].filter(p => COSTLY_PROPS.test(p) || LAYOUT_PROPS.test(p)));
        }
        costly = [...new Set(costly)];
        if (costly.length) out.push({ level: 'warn', text: `Endless animation of ${costly.join(', ')}: it repaints every frame. Animate opacity or transform instead.`, where });
        else if (d.prop === 'animation') out.push({ level: 'note', text: 'Endless animation. Fine if it only moves opacity or transform.', where });
      }
    }
    if (d.prop === 'transition' || d.prop === 'transition-property') {
      const props = v.split(',').map(t => t.trim().split(/\s+/)[0]);
      const costly = props.filter(p => p === 'all' || COSTLY_PROPS.test(p) || LAYOUT_PROPS.test(p));
      if (costly.length) out.push({ level: 'note', text: `Transition on ${costly.join(', ')}: costs a little on every hover. Opacity and transform are cheaper.`, where });
    }
  });
  const visitSel = list => list.forEach(n => {
    if (n.type === 'rule') {
      for (const s of broadHas(n.selector)) out.push({ level: 'warn', text: ':has() on a broad element makes the browser recheck it on many page changes. Put it on an id.', where: s });
    }
    if (n.rules) visitSel(n.rules);
  });
  visitSel(nodes);
  return out.map(o => ({ ...o, where: short(o.where || '') }));
}

// Every url() the sheet names that points at a theme file, as asset paths.
export function usedAssets(nodes) {
  const used = new Set();
  walkDecls(nodes, d => { for (const ref of urlRefs(d.value)) { const p = assetPathOf(ref); if (p) used.add(p); } });
  return used;
}
