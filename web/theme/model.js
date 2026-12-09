// The theme being made: its info, colour and font choices, picked-element
// edits, palette and game colour swaps, the player's own CSS, and its files. Builds custom.css and
// the .theme zip, and reads a .theme back.
import { makeZip, readZip } from '../shared/zip.js';
import { normalizePalette, HUE_FIELDS } from './css.js';

// ---------------------------------------------------------------- catalogue
// The game's CSS variables worth changing, with plain names.
export const COLOR_GROUPS = [
  { name: 'HUD panels in the world', note: 'Zone panel, minimap, hotbar, notices.', vars: [
    ['--hud-bg', 'Panel background'], ['--hud-bg-strong', 'Panel background, solid'], ['--hud-bg-soft', 'Panel background, soft'],
    ['--hud-line', 'Panel border'], ['--hud-line-strong', 'Panel border, strong'], ['--hud-ink', 'Text'],
    ['--hud-muted', 'Dim text'], ['--hud-accent', 'Accent'], ['--hud-good', 'Good (green)'], ['--hud-bad', 'Bad (red)'], ['--hud-blue', 'Blue'],
  ] },
  { name: 'Game menu', note: 'The big menu: Pack, Map, Options and the rest.', vars: [
    ['--menu-surface', 'Header background'], ['--menu-paper', 'Text'], ['--menu-muted', 'Dim text'],
    ['--menu-gold', 'Accent'], ['--menu-edge', 'Borders'], ['--menu-ink', 'Text on accent'],
  ] },
  { name: 'Menu pages', note: 'The pixel look inside the menu: tiles, tabs, frame.', vars: [
    ['--g-panel', 'Menu background'], ['--g-ink', 'Text'], ['--g-muted', 'Dim text'], ['--g-dim', 'Faint text'],
    ['--g-gold', 'Gold'], ['--g-gold-deep', 'Gold, deep (frame)'], ['--g-leaf', 'Green'], ['--g-warn', 'Warning'],
    ['--g-tile', 'Tile'], ['--g-tile-hi', 'Tile, highlighted'], ['--g-tile-edge', 'Tile border'], ['--g-edge', 'Lines'],
  ] },
  { name: 'Shared interface', note: 'Older panels, the chat and some buttons.', vars: [
    ['--ui-bg', 'Background'], ['--ui-bg-soft', 'Background, soft'], ['--ui-bg-solid', 'Background, solid'],
    ['--ui-line', 'Border'], ['--ui-line-strong', 'Border, strong'], ['--ui-ink', 'Text'], ['--ui-ink-dim', 'Dim text'],
    ['--ui-accent', 'Accent'], ['--ui-accent-warm', 'Accent, warm'], ['--ui-success', 'Success'], ['--ui-danger', 'Danger'],
  ] },
  { name: 'Items and Pack', note: 'Item cards, the item details card.', vars: [
    ['--bl-bg', 'Background'], ['--bl-bg-raised', 'Background, raised'], ['--bl-bg-soft', 'Background, soft'],
    ['--bl-line', 'Border'], ['--bl-line-strong', 'Border, strong'], ['--bl-ink', 'Text'], ['--bl-ink-muted', 'Dim text'],
    ['--bl-accent', 'Accent'], ['--bl-good', 'Good'], ['--bl-danger', 'Danger'],
  ] },
  { name: 'Title screen', vars: [
    ['--title-paper', 'Text'], ['--title-muted', 'Dim text'], ['--title-gold', 'Gold'], ['--title-gold-hi', 'Gold, light'],
    ['--title-gold-lo', 'Gold, dark'], ['--title-panel', 'Panel'], ['--title-panel-hi', 'Panel, highlighted'], ['--title-edge', 'Borders'],
  ] },
  { name: 'Stations', note: 'Set inside the smithing station, not on the page.', vars: [
    ['--sf-gold', 'Smithing gold'], ['--sf-ink', 'Smithing text'], ['--sf-muted', 'Smithing dim text'], ['--sf-edge', 'Smithing borders'],
  ] },
];
// Variables the game sets on an element inside the page instead of :root.
export const VAR_SCOPES = { '--sf-gold': '.smith-practice', '--sf-ink': '.smith-practice', '--sf-muted': '.smith-practice', '--sf-edge': '.smith-practice' };

// [variable, plain name, fallback fonts kept after the chosen one]
export const FONT_VARS = [
  ['--menu-font', 'Menu text', '"Segoe UI", sans-serif'],
  ['--g-pixel', 'Menu labels, tabs and buttons', '"Asciilands Pixel", "VT323", Consolas, monospace'],
  ['--ui-font-ui', 'HUD and older panels', '"HudRoboto", "Trebuchet MS", Verdana, sans-serif'],
  ['--ui-font-display', 'Display titles', '"Cinzel", serif'],
  ['--ui-font-title', 'Big titles', '"Press Start 2P", monospace'],
  ['--bl-font-ui', 'Item panels', 'var(--ui-font-ui, sans-serif)'],
  ['--bl-font-display', 'Item panel titles', '"Cinzel", Georgia, serif'],
  ['--g-mono', 'Small plain text', 'Consolas, monospace'],
];
const FONT_FALLBACK = Object.fromEntries(FONT_VARS.map(([v, , f]) => [v, f]));

export const IMAGE_TYPES = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
export const FONT_TYPES = ['ttf', 'otf', 'woff', 'woff2'];
const TEXT_TYPES = ['json', 'css', 'txt', 'md', 'svg'];
export const extOf = name => (/\.([a-z0-9]+)$/i.exec(name) || [, ''])[1].toLowerCase();
export const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', json: 'application/json', css: 'text/css', txt: 'text/plain' };
const FONT_FORMAT = { ttf: 'truetype', otf: 'opentype', woff: 'woff', woff2: 'woff2' };

// ---------------------------------------------------------------- state
export function blankState() {
  return {
    info: { format: 1, id: 'my-theme', name: 'My Theme', author: '', version: '1.0.0', description: '', license: '' },
    idTouched: false,
    vars: {},          // '--hud-accent': '#7fd4ff'
    fontVars: {},      // '--menu-font': 'Alagard'
    fonts: [],         // [{ file: 'alagard.ttf', family: 'Alagard' }]  (assets/modfonts/<file>)
    elements: [],      // [{ sel, props: {...} }]
    palette: null,     // palette.json's hue fields, or null for none
    colors: {},        // palette.json's "colors": '#111c16': '#1d1630' (game colour -> replacement)
    userCss: '',
    extra: {},         // other text files kept from an import: path -> text
  };
}

export function validateId(id) {
  if (!id) return 'Give the theme an id.';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) return 'Use letters, digits, . _ and - only, starting with a letter or digit.';
  if (id.toLowerCase() === 'original') return '"original" means "no theme". Pick another id.';
  if (id.length > 64) return 'Keep the id under 64 characters.';
  return '';
}

export function idFromName(name) {
  const id = String(name || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').replace(/-+$/, '').slice(0, 48);
  return id && id !== 'original' ? id : 'my-theme';
}

export function familyFromFile(file) {
  const base = file.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return base.replace(/\b\w/g, c => c.toUpperCase()) || 'Theme Font';
}

// A safe file name inside assets/.
export function cleanFileName(name) {
  const ext = extOf(name);
  let base = String(name).replace(/\\/g, '/').split('/').pop().replace(/\.[^.]+$/, '');
  base = base.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'file';
  return base.slice(0, 60) + (ext ? '.' + ext : '');
}

// ---------------------------------------------------------------- custom.css
const START = '/* == Theme creator: start ==';
const END = '/* == Theme creator: end == */';

const q = s => '"' + String(s).replace(/["\\]/g, '\\$&') + '"';
const assetUrl = path => 'url(' + q(path.replace(/^assets\//, '')) + ')';

export function fontStack(family, fallback) {
  const known = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/;
  const first = known.test(family) ? family : q(family);
  return fallback ? first + ', ' + fallback : first;
}

// CSS declarations for one picked element.
export function elementDecls(props) {
  const p = props || {};
  const out = [];
  const add = (prop, value) => out.push([prop, value]);
  if (p.hide) add('display', 'none');
  if (p.color) add('color', p.color);
  if (p.bgImage && p.bgImage.file) {
    add('background-image', assetUrl(p.bgImage.file));
    add('background-size', p.bgImage.size || 'cover');
    add('background-repeat', p.bgImage.repeat || 'no-repeat');
    add('background-position', p.bgImage.position || 'center');
    if (p.bg) add('background-color', p.bg);
  } else if (p.bg) add('background', p.bg);
  if (p.borderImage && p.borderImage.file) {
    const b = p.borderImage, slice = Math.max(0, +b.slice || 0), width = Math.max(0, +b.width || slice);
    add('border-style', 'solid');
    add('border-width', width + 'px');
    add('border-image', `${assetUrl(b.file)} ${slice}${b.fill ? ' fill' : ''} / ${width}px / 0 ${b.repeat || 'stretch'}`);
  } else {
    if (p.borderWidth !== undefined && p.borderWidth !== '') { add('border-style', 'solid'); add('border-width', (+p.borderWidth) + 'px'); }
    if (p.borderColor) add('border-color', p.borderColor);
  }
  if (p.borderRadius !== undefined && p.borderRadius !== '') add('border-radius', (+p.borderRadius) + 'px');
  if (p.fontFamily) add('font-family', /^var\(/.test(p.fontFamily) ? p.fontFamily : fontStack(p.fontFamily, 'sans-serif'));
  if (p.fontSize) add('font-size', (+p.fontSize) + 'px');
  if (p.opacity !== undefined && p.opacity !== '' && +p.opacity !== 1) add('opacity', String(+p.opacity));
  if (p.shadow && p.shadow.color) {
    const s = p.shadow;
    add('box-shadow', `${s.inset ? 'inset ' : ''}${+s.x || 0}px ${+s.y || 0}px ${+s.blur || 0}px ${+s.spread || 0}px ${s.color}`);
  }
  if (p.glow && p.glow.color) add('text-shadow', `0 0 ${+p.glow.blur || 0}px ${p.glow.color}`);
  if ((+p.dx || 0) || (+p.dy || 0)) add('translate', `${+p.dx || 0}px ${+p.dy || 0}px`);
  if (p.scale !== undefined && p.scale !== '' && +p.scale !== 1) add('scale', String(+p.scale));
  return out;
}

// The generated part of custom.css.
export function generatedCss(s) {
  const data = { v: 1, vars: s.vars, fontVars: s.fontVars, fonts: s.fonts, elements: s.elements };
  const json = JSON.stringify(data).replace(/\*\//g, '*\\/');
  const lines = [START,
    '   Made with the Asciilands theme creator. It rewrites this part each time;',
    '   put your own rules after the end marker.',
    '   tc-data: ' + json + ' */'];
  for (const f of s.fonts) {
    const ext = extOf(f.file);
    lines.push('@font-face {', `  font-family: ${q(f.family)};`,
      `  src: ${assetUrl('assets/modfonts/' + f.file)}${FONT_FORMAT[ext] ? ` format(${q(FONT_FORMAT[ext])})` : ''};`,
      '  font-display: swap;', '}');
  }
  const root = [];
  const scoped = {};
  for (const [name, value] of Object.entries(s.vars)) {
    if (!value) continue;
    if (VAR_SCOPES[name]) (scoped[VAR_SCOPES[name]] = scoped[VAR_SCOPES[name]] || []).push(`  ${name}: ${value} !important;`);
    else root.push(`  ${name}: ${value};`);
  }
  for (const [name, family] of Object.entries(s.fontVars)) {
    if (family) root.push(`  ${name}: ${fontStack(family, FONT_FALLBACK[name] || 'sans-serif')};`);
  }
  if (root.length) lines.push('html:root {', ...root, '}');
  for (const [sel, decls] of Object.entries(scoped)) lines.push(`html body ${sel} {`, ...decls, '}');
  for (const el of s.elements) {
    const decls = elementDecls(el.props);
    if (!decls.length || !el.sel) continue;
    lines.push(`${el.sel} {`, ...decls.map(([p, v]) => `  ${p}: ${v} !important;`), '}');
  }
  lines.push(END);
  return lines.join('\n');
}

export function customCss(s) {
  const user = String(s.userCss || '').replace(/^\s+/, '');
  return generatedCss(s) + '\n' + (user ? '\n' + user.replace(/\s*$/, '\n') : '');
}

// Splits a custom.css read from a theme: the creator's part (if any) and the rest.
export function readCustomCss(text) {
  text = String(text || '').replace(/^\ufeff/, '');
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a < 0 || b < a) return { data: null, userCss: text };
  const head = text.slice(a, b);
  let data = null;
  const m = /tc-data: (\{.*\}) \*\//.exec(head);
  if (m) { try { data = JSON.parse(m[1]); } catch { data = null; } }
  const userCss = (text.slice(0, a) + text.slice(b + END.length)).replace(/^\s+/, '');
  return { data, userCss };
}

// ---------------------------------------------------------------- palette.json
// What palette.json holds: the hue fields (when the Palette tab has them) and
// the game colour swaps. Without hue fields the app only swaps colours.
// null: no palette.json.
export function paletteJson(s) {
  const colors = s.colors && Object.keys(s.colors).length ? { ...s.colors } : null;
  if (!s.palette && !colors) return null;
  const out = s.palette ? { ...s.palette } : {};
  delete out.colors;
  if (colors) out.colors = colors;
  return out;
}

// palette.json read back: { palette, colors } for the state.
export function readPaletteJson(json, notes = []) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) { notes.push('palette.json is not an object; it is left out.'); return { palette: null, colors: {} }; }
  const warnings = [];
  const normal = normalizePalette(json, m => warnings.push(m));
  if (warnings.length) notes.push('palette.json: ' + warnings.join(' '));
  const { colors, ...rest } = json;
  // Hue fields stay with the Palette tab; a palette.json of colour swaps only has none.
  const hue = HUE_FIELDS.some(k => k in rest) || rest.hue === true || colors === undefined;
  return { palette: hue ? rest : null, colors: normal.colors ? { ...normal.colors } : {} };
}

// ---------------------------------------------------------------- .theme files
export function themeJson(s) {
  const i = s.info;
  const out = { format: 1, id: i.id, name: i.name || i.id, author: i.author || '', version: i.version || '1.0.0', description: i.description || '' };
  if (i.license) out.license = i.license;
  return JSON.stringify(out, null, 2) + '\n';
}

// files: Map(path -> Blob). Returns a Blob.
export async function exportTheme(s, files) {
  const entries = [
    { name: 'theme.json', data: themeJson(s), deflate: true },
    { name: 'custom.css', data: customCss(s), deflate: true },
  ];
  const palette = paletteJson(s);
  if (palette) entries.push({ name: 'palette.json', data: JSON.stringify(palette, null, 2) + '\n', deflate: true });
  for (const [path, text] of Object.entries(s.extra || {})) {
    if (['theme.json', 'custom.css', 'palette.json'].includes(path)) continue;
    entries.push({ name: path, data: text, deflate: true });
  }
  for (const [path, blob] of files) {
    const ext = extOf(path);
    entries.push({ name: path, data: blob, deflate: TEXT_TYPES.includes(ext) || ext === 'ttf' || ext === 'otf' });
  }
  return makeZip(entries);
}

// Reads a .theme / .zip, or a list of { path, file } from a dropped folder.
// Returns { state, files: Map, notes: [] }.
export async function importTheme(source) {
  const notes = [];
  let list = [];   // [{ path, read: () => Promise<Uint8Array>, size }]
  if (source instanceof Blob && !Array.isArray(source)) {
    const zip = await readZip(source);
    for (const [name, entry] of zip) list.push({ path: name, size: entry.size, read: () => entry.bytes() });
  } else {
    list = source.map(({ path, file }) => ({ path: path.replace(/\\/g, '/'), size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) }));
  }
  // A zip of the folder (one top folder holding theme.json): use what is inside it.
  if (!list.some(e => e.path === 'theme.json' || e.path === 'custom.css')) {
    const tops = new Set(list.map(e => e.path.split('/')[0]));
    if (tops.size === 1) {
      const top = [...tops][0] + '/';
      list = list.filter(e => e.path.startsWith(top)).map(e => ({ ...e, path: e.path.slice(top.length) }));
    }
  }
  const dec = new TextDecoder();
  const text = async path => { const e = list.find(x => x.path === path); return e ? dec.decode(await e.read()) : null; };
  const state = blankState();
  const files = new Map();
  const tj = await text('theme.json');
  if (tj != null) {
    try {
      const j = JSON.parse(tj.replace(/^\ufeff/, ''));
      for (const k of ['id', 'name', 'author', 'description', 'license']) if (typeof j[k] === 'string') state.info[k] = j[k];
      if (typeof j.version === 'string' || typeof j.version === 'number') state.info.version = String(j.version);
      state.idTouched = true;
    } catch { notes.push('theme.json could not be read; its fields are blank.'); }
  } else notes.push('No theme.json in it; fill in the info.');
  const css = await text('custom.css');
  if (css != null) {
    const { data, userCss } = readCustomCss(css);
    state.userCss = userCss;
    if (data) {
      state.vars = data.vars || {};
      state.fontVars = data.fontVars || {};
      state.fonts = Array.isArray(data.fonts) ? data.fonts : [];
      state.elements = Array.isArray(data.elements) ? data.elements : [];
    }
  }
  const pj = await text('palette.json');
  if (pj != null) {
    let json;
    try { json = JSON.parse(pj.replace(/^\ufeff/, '')); } catch { notes.push('palette.json could not be read.'); }
    if (json !== undefined) Object.assign(state, readPaletteJson(json, notes));
  }
  for (const e of list) {
    if (['theme.json', 'custom.css', 'palette.json'].includes(e.path)) continue;
    const ext = extOf(e.path);
    if (e.path.startsWith('assets/')) {
      files.set(e.path, new Blob([await e.read()], { type: MIME[ext] || 'application/octet-stream' }));
    } else if (TEXT_TYPES.includes(ext) || e.path.startsWith('licences/') || /^readme/i.test(e.path)) {
      state.extra[e.path] = dec.decode(await e.read());
    } else notes.push(`Left out ${e.path}: only theme files, assets and text files are kept.`);
  }
  // Fonts in assets/modfonts/ that the creator does not list yet: list them,
  // without @font-face when the CSS already names them.
  const known = new Set(state.fonts.map(f => f.file));
  for (const path of files.keys()) {
    const m = /^assets\/modfonts\/([^/]+)$/.exec(path);
    if (m && FONT_TYPES.includes(extOf(m[1])) && !known.has(m[1]) && !state.userCss.includes('modfonts/' + m[1])) {
      state.fonts.push({ file: m[1], family: familyFromFile(m[1]) });
    }
  }
  return { state, files, notes };
}
