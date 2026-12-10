'use strict';
/* Recolours the game's own stylesheets. Takes the CSS the game ships and
   returns an override sheet: the same selectors, holding the colour rules with
   the palette applied: first its colour map (exact game colours swapped for
   others, see "colour map" below), then the greens moved to the palette's hue.
   See "stylesheet" below for how the copy is kept faithful to the game's own
   rule order.

   web/theme/css.js has a port of the colour rules (the theme creator's
   preview); scripts/recolor-tests.js checks that the two agree. */
const csstree = require('css-tree');

const SKIPPED_AT_RULES = new Set([
  'keyframes', 'font-face', 'property', 'page', 'counter-style', 'import',
  'charset', 'namespace', 'font-feature-values', 'font-palette-values', 'view-transition',
]);

const DEFAULT_PALETTE = {
  enabled: true,
  panelHue: 252,          // what the game's dark greens, sage greys and browns become
  panelSaturation: 1.3,   // multiplier on their saturation
  panelMinSaturation: 0.22,
  panelLightness: 1,      // multiplier on their lightness
  brightHue: 165,         // what bright greens (success, leaf) become
};

// ---------------------------------------------------------------- colour maths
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
  const channel = t => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)].map(v => Math.round(v * 255));
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// The game's palette is dark green panels, sage text, gold accents. Greens and
// murky darks move to the panel hue. Gold, cream, reds and blues stay.
function mapColor([r, g, b], palette) {
  const [h, s, l] = rgbToHsl(r, g, b);
  if (l < 0.03 || l > 0.97) return null;                      // black and white: shadows, highlights
  const green = h >= 62 && h <= 185 && s >= 0.04;
  const warmDark = h >= 12 && h < 62 && l < 0.16 && s < 0.45; // bark and wood panel backgrounds
  const greyDark = s < 0.12 && l < 0.25;                      // near-neutral dark panels
  if (green && s >= 0.4 && l >= 0.5) {
    return hslToRgb(palette.brightHue, s, l);
  }
  if (green || warmDark || greyDark) {
    const hue = palette.panelHue + (l - 0.3) * 14;            // slight drift so depth reads
    const sat = clamp(s * palette.panelSaturation + 0.06, palette.panelMinSaturation, 0.62);
    return hslToRgb(hue, sat, clamp(l * palette.panelLightness, 0, 1));
  }
  return null;
}

// ---------------------------------------------------------------- colour literals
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
  if (parts.some(p => !/^[+-]?(\d+\.?\d*|\.\d+)(%|deg)?$/.test(p))) return null;
  const num = p => parseFloat(p);
  const hasAlpha = parts[3] !== undefined;
  const alpha = clamp(!hasAlpha ? 1 : parts[3].endsWith('%') ? num(parts[3]) / 100 : num(parts[3]), 0, 1);
  if (m[1].toLowerCase().startsWith('hsl')) {
    return { rgb: hslToRgb(num(parts[0]), num(parts[1]) / 100, num(parts[2]) / 100), alpha, hasAlpha };
  }
  const channel = p => clamp(Math.round(p.endsWith('%') ? num(p) * 2.55 : num(p)), 0, 255);
  return { rgb: parts.slice(0, 3).map(channel), alpha, hasAlpha };
}

function format([r, g, b], alpha) {
  if (alpha >= 1) return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  return `rgba(${r},${g},${b},${+alpha.toFixed(3)})`;
}

// ---------------------------------------------------------------- colour map
// palette.json's "colors": { "<game colour>": "<replacement>" }. A key matches
// every way the game writes that colour: by its red, green and blue only, so
// #111c16, #111c16eb and rgba(17,28,22,.92) are all "#111c16". The colour
// keeps its own alpha unless the replacement gives one. A swapped colour is
// not hue-shifted afterwards. Fully transparent colours are left alone (they
// draw nothing; a replacement's alpha would make them show).
// Colour syntax read: #rgb #rgba #rrggbb #rrggbbaa, rgb()/rgba() and
// hsl()/hsla() with commas or spaces (and "/ alpha"), and named colours
// (those only in colour properties, not in custom properties, where a name
// could be anything).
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

// { rgb, alpha, hasAlpha } for one colour written any of the ways above, or null.
function parseColor(text) {
  const t = String(text).trim();
  const named = NAMED.get(t.toLowerCase());
  const color = t[0] === '#' ? parseHex(t) : named ? parseHex('#' + named) : parseFunction(t);
  return color && color.rgb.every(Number.isFinite) && Number.isFinite(color.alpha) ? color : null;
}

const rgbKey = rgb => '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');

// The colour map of a normalised palette, parsed once per palette object.
const parsedMaps = new WeakMap();
function colourMap(palette) {
  if (!palette || !palette.colors || typeof palette.colors !== 'object') return null;
  let map = parsedMaps.get(palette);
  if (!map) {
    map = new Map();
    for (const [key, value] of Object.entries(palette.colors)) {
      const from = parseColor(key), to = parseColor(value);
      if (from && to) map.set(rgbKey(from.rgb), to);
    }
    parsedMaps.set(palette, map);
  }
  return map.size ? map : null;
}

// What one colour becomes: the map's swap, else the hue rule (when on), else null.
function recolour(color, palette, map) {
  if (color.alpha === 0) return null;
  const swap = map && map.get(rgbKey(color.rgb));
  if (swap) return format(swap.rgb, swap.hasAlpha ? swap.alpha : color.alpha);
  if (palette.hue === false) return null;
  const mapped = mapColor(color.rgb, palette);
  return mapped ? format(mapped, color.alpha) : null;
}

const TOKEN = /url\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)]*)\s*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^()]*\)/gi;
// The same, also taking bare words (named colours). Used only when a colour
// map is in force, in colour properties.
const TOKEN_NAMED = /url\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)]*)\s*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^()]*\)|(?<![\w#.-])[a-z]+(?![\w(-])/gi;

// A relative url() is relative to the stylesheet it came from. The copy is
// served from the page, so it has to be made absolute.
function absoluteUrl(token, base) {
  if (!base) return token;
  let inner = token.slice(4, -1).trim();
  const quoted = /^(["'])([\s\S]*)\1$/.exec(inner);
  if (quoted) inner = quoted[2];
  if (!inner || /^(data:|https?:|blob:|about:|#)/i.test(inner)) return token;
  try { return 'url("' + new URL(inner, base).href + '")'; } catch { return token; }
}

// Colour properties, where a bare word can be a named colour.
const NAMED_PROPS = /^(color|background|border|outline|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration|column-rule|scrollbar-color|-webkit-text-fill-color|-webkit-text-stroke|filter)(-|$)/;

// property: the declaration's property (lower case), or '' when unknown.
function remapValue(value, palette, base, property = '') {
  const map = colourMap(palette);
  const named = !!map && NAMED_PROPS.test(property);
  return value.replace(named ? TOKEN_NAMED : TOKEN, token => {
    const first = token[0];
    if (first === '"' || first === "'") return token;
    if (/^url\(/i.test(token)) return absoluteUrl(token, base);
    let color;
    if (first === '#') color = parseHex(token);
    else if (token.endsWith(')')) color = parseFunction(token);
    else color = NAMED.has(token.toLowerCase()) ? parseHex('#' + NAMED.get(token.toLowerCase())) : null;
    if (!color) return token;
    return recolour(color, palette, map) || token;
  });
}

// ---------------------------------------------------------------- stylesheet
// The override is a copy of the game's colour rules with the colours changed.
// It has to behave exactly like the original, or the game's own states break
// (overlays that fade, things that hide, hover and selected looks). So:
//
//   - It is a page-level sheet, like the game's. Inline styles the game sets
//     from script, and its animations, keep the priority they always had.
//   - Every declaration that can compete with a recoloured one is copied too,
//     changed or not, with its original !important flag.
//   - Every copied selector gets the same small boost, :not(#m0d), which is
//     one ID's worth of specificity. Copies therefore always beat the rule
//     they were copied from, and keep their order relative to each other.
//   - Sheets are processed in the order the page lists them.
const BOOST = ':not(#m0d)';

const FAMILY = /^(color|background|border|outline|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration|column-rule|scrollbar-color|-webkit-text-fill-color|-webkit-text-stroke|filter|backdrop-filter)(-|$)/;
const NOT_FAMILY = /^border-(radius|collapse|spacing|(top|bottom|start|end)-(left|right|start|end)-radius)/;
const PSEUDO_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter']);

function inFamily(property) {
  return FAMILY.test(property) && !NOT_FAMILY.test(property);
}
// background-color and background compete with each other, border-color and
// border-top-color too: they share a family.
const familyOf = property => FAMILY.exec(property)[1];

function rawValue(node) {
  return node.value.type === 'Raw' ? node.value.value : csstree.generate(node.value);
}

function parse(css) {
  return csstree.parse(css, {
    parseValue: false,
    parseCustomProperty: false,
    parseAtrulePrelude: false,
    positions: false,
    onParseError() {},
  });
}

const boostNode = () => csstree.clone(csstree.parse(BOOST, { context: 'selector' }).children.first);

// Adds the boost to each selector of a rule, before any pseudo-element.
// Returns false when the selector could not be read; the rule is then left out.
function boost(prelude) {
  if (!prelude || prelude.type !== 'SelectorList') return false;
  let ok = true;
  prelude.children.forEach(selector => {
    if (selector.type !== 'Selector') { ok = false; return; }
    const list = selector.children;
    let target = null;
    for (let item = list.tail; item; item = item.prev) {
      const node = item.data;
      if (node.type === 'Combinator') break;
      const pseudoElement = node.type === 'PseudoElementSelector'
        || (node.type === 'PseudoClassSelector' && PSEUDO_ELEMENTS.has(String(node.name).toLowerCase()));
      if (pseudoElement) target = item;
    }
    const item = list.createItem(boostNode());
    if (target) list.insert(item, target); else list.append(item);
  });
  return ok;
}

// What is recoloured anywhere in the page:
//   variables  custom properties that hold a recoloured value: every
//              declaration of those names is copied, for the same ordering
//              reason
//   families   property families (see familyOf) with at least one recoloured
//              declaration. Only in these do unchanged declarations have to
//              be copied: in any other family no copy competes with them, so
//              they keep winning as they did. This keeps the copy small.
function analyse(asts, palette, into = { variables: new Set(), families: new Set() }) {
  for (const ast of asts) {
    csstree.walk(ast, {
      visit: 'Declaration',
      enter(node) {
        const custom = node.property.startsWith('--');
        const property = custom ? node.property : node.property.toLowerCase();
        if (!custom && !inFamily(property)) return;
        const value = rawValue(node);
        if (remapValue(value, palette, '', property) === value) return;
        if (custom) into.variables.add(property); else into.families.add(familyOf(property));
      },
    });
  }
  return into;
}

function prune(block, context, insideRule) {
  let changed = 0;
  block.children.forEach((node, item, list) => {
    if (node.type === 'Declaration') {
      const custom = node.property.startsWith('--');
      const property = custom ? node.property : node.property.toLowerCase();
      if (!(custom ? context.variables.has(property) : inFamily(property))) return list.remove(item);
      const source = rawValue(node);
      const mapped = remapValue(source, context.palette, context.base, property);
      if (remapValue(source, context.palette, '', property) !== source) changed++;
      else if (!custom && !context.families.has(familyOf(property))) return list.remove(item);
      node.value = { type: 'Raw', value: mapped };
    } else if (node.type === 'Rule') {
      if (!insideRule && !boost(node.prelude)) return list.remove(item);
      changed += prune(node.block, context, true);
      if (node.block.children.isEmpty) list.remove(item);
    } else if (node.type === 'Atrule') {
      const name = node.name.toLowerCase().replace(/^-[a-z]+-/, '');
      if (!node.block || SKIPPED_AT_RULES.has(name)) return list.remove(item);
      changed += prune(node.block, context, insideRule);
      if (node.block.children.isEmpty) list.remove(item);
    } else {
      list.remove(item);
    }
  });
  return changed;
}

// sheets: [{ css, base, media }] in the order the page lists them. Each is
// parsed once. With a context ({ variables, families } from an earlier full
// build), only these sheets are copied, using that context widened by what
// these sheets themselves recolour: a sheet the page added later.
// Returns { css, changed, sizes (copy length per sheet), variables, families }.
function buildDetailed(sheets, palette, context = null) {
  const asts = sheets.map(sheet => parse(sheet.css));
  const seed = context
    ? { variables: new Set(context.variables || []), families: new Set(context.families || []) }
    : undefined;
  const { variables, families } = analyse(asts, palette, seed);
  let changed = 0;
  const parts = [];
  const sizes = [];
  sheets.forEach((sheet, i) => {
    const ast = asts[i];
    changed += prune(ast, { palette, variables, families, base: sheet.base }, false);
    const css = csstree.generate(ast);
    sizes.push(css.length);
    if (!css) return;
    const media = (sheet.media || '').trim();
    parts.push(media && media.toLowerCase() !== 'all' ? '@media ' + media + '{' + css + '}' : css);
  });
  return {
    css: changed ? parts.join('\n') : '',
    changed,
    sizes: changed ? sizes : sizes.map(() => 0),
    variables: [...variables],
    families: [...families],
  };
}

function buildOverride(sheets, palette) {
  return buildDetailed(sheets, palette).css;
}

// The player's stylesheet gets the same boost, so its plain rules still meet
// the game's rules (now the boosted copies) on equal terms.
function boostCss(css) {
  try {
    const ast = parse(css);
    const visit = block => block.children.forEach(node => {
      if (node.type === 'Rule') boost(node.prelude);
      else if (node.type === 'Atrule' && node.block && !SKIPPED_AT_RULES.has(node.name.toLowerCase().replace(/^-[a-z]+-/, ''))) visit(node.block);
    });
    visit(ast);
    return csstree.generate(ast);
  } catch {
    return css;
  }
}

// A theme's or the player's stylesheet, ready to insert once:
//   author  the whole sheet, boosted (see boostCss), without its !important
//           declarations. Plain rules compete with the game's on equal terms.
//   user    only the !important declarations, in their rules and at-rules,
//           plus the sheet's @keyframes when there are any, for a user-level
//           sheet: there they beat every rule the game has, including its own
//           !important ones. Empty when the sheet marks nothing !important.
// Together they apply exactly what inserting the whole sheet at both levels
// did: a user-level plain declaration never beats an author-level one, and
// an author-level !important never beats a user-level one.
function splitForOrigins(css) {
  let ast;
  try { ast = parse(css); } catch { return { author: boostCss(css), user: css }; }
  const userAst = csstree.clone(ast);
  let important = 0;
  // In the author copy: drop !important declarations; boost the rules.
  // Nested rules are not boosted again (boostCss does the same).
  const authorVisit = (block, insideRule) => block.children.forEach((node, item, list) => {
    if (node.type === 'Declaration') { if (node.important) list.remove(item); return; }
    if (node.type === 'Rule') {
      if (!insideRule) boost(node.prelude);
      authorVisit(node.block, true);
      if (node.block.children.isEmpty) list.remove(item);
    } else if (node.type === 'Atrule' && node.block) {
      const name = node.name.toLowerCase().replace(/^-[a-z]+-/, '');
      if (SKIPPED_AT_RULES.has(name)) return;           // @font-face, @keyframes... as they are
      authorVisit(node.block, insideRule);
      if (node.block.children.isEmpty) list.remove(item);
    }
  });
  // In the user copy: keep only !important declarations (and keyframes).
  const keyframes = [];
  const userVisit = block => block.children.forEach((node, item, list) => {
    if (node.type === 'Declaration') { if (!node.important) list.remove(item); else important++; return; }
    if (node.type === 'Rule') {
      userVisit(node.block);
      if (node.block.children.isEmpty) list.remove(item);
    } else if (node.type === 'Atrule' && node.block) {
      const name = node.name.toLowerCase().replace(/^-[a-z]+-/, '');
      if (name === 'keyframes') { keyframes.push(csstree.generate(node)); list.remove(item); return; }
      if (SKIPPED_AT_RULES.has(name)) { list.remove(item); return; }
      userVisit(node.block);
      if (node.block.children.isEmpty) list.remove(item);
    } else if (node.type === 'Atrule') {
      list.remove(item);                                // @import, @charset: author copy only
    }
  });
  try {
    authorVisit(ast, false);
    userVisit(userAst);
    const user = important ? keyframes.join('\n') + (keyframes.length ? '\n' : '') + csstree.generate(userAst) : '';
    return { author: csstree.generate(ast), user };
  } catch {
    return { author: boostCss(css), user: css };
  }
}

// ---------------------------------------------------------------- theme stylesheet filter
// A theme's stylesheet (not the player's own custom.css) may only load files
// the app answers from disk: data: URLs, references inside the page (#id),
// and addresses under the two folders a theme's assets are served at,
//   https://asciilands.io/play/theme/...      (assets\theme\ )
//   https://asciilands.io/play/modfonts/...   (assets\modfonts\ )
// written in full or relative to the page (theme/..., modfonts/...).
// Everything else is taken out: every @import, and each declaration that
// names any other address in url() or image-set(). Unreadable parts of the
// sheet that mention an address go too. Returns { css, stripped } where
// stripped lists what was taken out (empty: css is the text as given).
const LOCAL_ROOT = 'https://asciilands.io/play/';
const LOCAL_ORIGIN = new URL(LOCAL_ROOT).origin;
const LOCAL_PATHS = ['/play/theme/', '/play/modfonts/'];

function localUrl(ref) {
  const text = ref.trim();
  if (/^data:/i.test(text) || /^#[^\s]*$/.test(text)) return true;
  let u;
  try { u = new URL(text, LOCAL_ROOT); } catch { return false; }
  return u.origin === LOCAL_ORIGIN && LOCAL_PATHS.some(p => u.pathname.startsWith(p));
}

// CSS escapes (\75rl, \69mport) read as the characters they stand for, so an
// escaped name is seen the way the browser sees it.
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

// Every address a piece of CSS text can load. A url( inside an address
// already read (an SVG data: URL naming its own filter) is part of it.
function urlRefs(raw) {
  const text = unescapeCss(raw.replace(/\/\*[\s\S]*?\*\//g, ' '));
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

function filterThemeCss(css) {
  let ast;
  try { ast = parse(css); } catch { return { css: '', stripped: ['the whole stylesheet (it could not be read)'] }; }
  const stripped = [];
  const remove = [];
  const short = text => (text.length > 120 ? text.slice(0, 117) + '...' : text);
  csstree.walk(ast, {
    enter(node, item, list) {
      if (node.type === 'Atrule' && unescapeCss(node.name).toLowerCase().replace(/^-[a-z]+-/, '') === 'import') {
        stripped.push('@import ' + short(node.prelude ? csstree.generate(node.prelude) : ''));
        if (list) remove.push([list, item]);
        return csstree.walk.skip;
      }
      if (node.type === 'Declaration') {
        const value = node.value.type === 'Raw' ? node.value.value : csstree.generate(node.value);
        const bad = urlRefs(value).filter(ref => !localUrl(ref));
        if (bad.length) {
          for (const ref of bad) stripped.push(`${node.property}: ${short(ref)}`);
          if (list) remove.push([list, item]);
        }
        return csstree.walk.skip;
      }
      // Text the parser could not read may still be read by the browser.
      if (node.type === 'Raw' && list) {
        const bad = urlRefs(node.value).filter(ref => !localUrl(ref));
        if (bad.length || /@\s*import/i.test(unescapeCss(node.value))) {
          stripped.push('unreadable CSS naming ' + (bad.length ? short(bad[0]) : '@import'));
          remove.push([list, item]);
        }
      }
      return undefined;
    },
  });
  if (!stripped.length) return { css, stripped };
  for (const [list, item] of remove) list.remove(item);
  return { css: csstree.generate(ast), stripped };
}

// The hue rule's own fields. A palette.json that has none of them but has a
// "colors" map only swaps colours; "hue": true or false says so outright.
const HUE_FIELDS = ['panelHue', 'panelSaturation', 'panelMinSaturation', 'panelLightness', 'brightHue'];
const MAX_COLOURS = 1000;

// palette.json's "colors", checked: { '#rrggbb': replacement } with every key
// written as #rrggbb and every replacement as #rrggbb, or as rgba() when it
// gives its own alpha. Entries that cannot be read are reported to warn() and
// left out. Returns null when nothing usable is left.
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
    const from = parseColor(key);
    if (!from) { warn(`"colors": "${String(key).slice(0, 40)}" is not a colour the app can read (use #rrggbb, rgb() or a colour name); it is skipped.`); continue; }
    const to = typeof value === 'string' ? parseColor(value) : null;
    if (!to) { warn(`"colors": the replacement for "${key}" is not a colour the app can read; it is skipped.`); continue; }
    if (++count > MAX_COLOURS) { warn(`"colors": only the first ${MAX_COLOURS} entries are used.`); break; }
    const id = rgbKey(from.rgb);
    if (seen.has(id)) warn(`"colors": "${seen.get(id)}" and "${key}" are the same colour (${id}); the later one is used.`);
    seen.set(id, key);
    out[id] = to.hasAlpha ? `rgba(${to.rgb.join(',')},${+to.alpha.toFixed(3)})` : rgbKey(to.rgb);
  }
  return Object.keys(out).length ? out : null;
}

// palette.json read into what the recolour uses. Unknown or mistyped fields
// fall back to the defaults (and are reported to warn()).
//   hue     whether the hue rule runs (see HUE_FIELDS)
//   colors  the colour map, or null
function normalizePalette(input, warn = message => console.warn('palette.json: ' + message)) {
  const palette = { ...DEFAULT_PALETTE, hue: true, colors: null };
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    if (input !== undefined && input !== null) warn('it must be a JSON object; the default palette is used.');
    return palette;
  }
  for (const key of Object.keys(DEFAULT_PALETTE)) {
    if (!(key in input)) continue;
    if (typeof input[key] === typeof DEFAULT_PALETTE[key] && (typeof input[key] !== 'number' || Number.isFinite(input[key]))) {
      palette[key] = input[key];
    } else warn(`"${key}" must be a ${typeof DEFAULT_PALETTE[key]}; the default is used.`);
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

// Whether a normalised palette changes anything.
const paletteActive = palette => !!palette && palette.enabled !== false && (palette.hue !== false || !!colourMap(palette));

module.exports = {
  buildOverride, buildDetailed, boostCss, splitForOrigins, filterThemeCss, normalizePalette, paletteActive, remapValue, mapColor,
  parseColor, DEFAULT_PALETTE, HUE_FIELDS,
};
