'use strict';
/* Recolours the game's own stylesheets. Takes the CSS the game ships and
   returns an override sheet: the same selectors, holding the colour rules with
   the greens moved to the palette's hue. See "stylesheet" below for how the
   copy is kept faithful to the game's own rule order. */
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
  return { rgb: [n(0), n(2), n(4)], alpha: hex.length === 8 ? n(6) / 255 : 1 };
}

function parseFunction(text) {
  const m = /^(rgba?|hsla?)\(\s*([^()]*)\)$/i.exec(text);
  if (!m) return null;
  const parts = m[2].trim().split(/\s*[,/]\s*|\s+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  if (parts.some(p => !/^[+-]?(\d+\.?\d*|\.\d+)(%|deg)?$/.test(p))) return null;
  const num = p => parseFloat(p);
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? num(parts[3]) / 100 : num(parts[3]);
  if (m[1].toLowerCase().startsWith('hsl')) {
    return { rgb: hslToRgb(num(parts[0]), num(parts[1]) / 100, num(parts[2]) / 100), alpha };
  }
  const channel = p => clamp(Math.round(p.endsWith('%') ? num(p) * 2.55 : num(p)), 0, 255);
  return { rgb: parts.slice(0, 3).map(channel), alpha };
}

function format([r, g, b], alpha) {
  if (alpha >= 1) return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  return `rgba(${r},${g},${b},${+alpha.toFixed(3)})`;
}

const TOKEN = /url\(\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)]*)\s*\)|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^()]*\)/gi;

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

function remapValue(value, palette, base) {
  return value.replace(TOKEN, token => {
    const first = token[0];
    if (first === 'u' || first === 'U') return absoluteUrl(token, base);
    if (first === '"' || first === "'") return token;
    const color = first === '#' ? parseHex(token) : parseFunction(token);
    if (!color || color.alpha === 0) return token;
    const mapped = mapColor(color.rgb, palette);
    return mapped ? format(mapped, color.alpha) : token;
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
        if (remapValue(value, palette) === value) return;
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
      const mapped = remapValue(source, context.palette, context.base);
      if (remapValue(source, context.palette) !== source) changed++;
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

function normalizePalette(input) {
  const palette = { ...DEFAULT_PALETTE };
  if (input && typeof input === 'object') {
    for (const key of Object.keys(DEFAULT_PALETTE)) {
      if (typeof input[key] === typeof DEFAULT_PALETTE[key] && (typeof input[key] !== 'number' || Number.isFinite(input[key]))) {
        palette[key] = input[key];
      }
    }
  }
  return palette;
}

module.exports = {
  buildOverride, buildDetailed, boostCss, splitForOrigins, filterThemeCss, normalizePalette, remapValue, mapColor, DEFAULT_PALETTE,
};
