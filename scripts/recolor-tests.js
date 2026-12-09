'use strict';
/* Tests for the palette recolour (src/recolor.js): palette.json's "colors"
   map (reading colours, keeping alpha, swaps before the hue rule, bad
   entries), and that the theme creator's port of it (web/theme/css.js)
   recolours exactly as the app does. Run by scripts/check.js. */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const recolor = require('../src/recolor.js');

const results = { passed: 0, failed: 0 };
async function test(name, fn) {
  try { await fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function assert(ok, message) { if (!ok) throw new Error(message || 'assertion failed'); }
function equal(a, b, what = '') { assert(a === b, `${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }

async function loadWeb() {
  // A data: URL, so it loads as a module whatever package.json says.
  const source = fs.readFileSync(path.join(ROOT, 'web', 'theme', 'css.js'), 'utf8');
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

async function run() {
  const web = await loadWeb();
  const quiet = () => {};

  await test('colour keys and values are read in every syntax the game uses', () => {
    const warnings = [];
    const p = recolor.normalizePalette({ colors: {
      '#111c16eb': '#1d1630', 'rgb(89 102 74 / 50%)': 'rgba(106, 79, 138, .5)', '#abc': 'hsl(270, 40%, 50%)',
      gold: 'white', 'RGBA(1,2,3,.4)': '#0a0b0c80', 'hsla(0 100% 50% / 1)': '#00f',
    } }, m => warnings.push(m));
    equal(warnings.length, 0, 'warnings');
    equal(JSON.stringify(p.colors), JSON.stringify({
      '#111c16': '#1d1630', '#59664a': 'rgba(106,79,138,0.5)', '#aabbcc': '#7f4db3', '#ffd700': '#ffffff',
      '#010203': 'rgba(10,11,12,0.502)', '#ff0000': '#0000ff',
    }), 'normalised map');
    equal(p.hue, false, 'colour map only: no hue rule');
  });

  await test('bad entries are warned about and skipped', () => {
    const warnings = [];
    const p = recolor.normalizePalette({ colors: { notacolour: '#fff', '#12345': '#fff', '#111c16': 'oklch(50% 0.1 30)', '#222': 7, 'rgb(34,34,34)': '#333', '#555': '#666', 'rgb(85 85 85)': '#777' } }, m => warnings.push(m));
    equal(warnings.length, 5, 'warnings: ' + warnings.join(' | '));
    assert(/same colour \(#555555\); the later one is used/.test(warnings[4]), warnings[4]);
    equal(JSON.stringify(p.colors), JSON.stringify({ '#222222': '#333333', '#555555': '#777777' }), 'kept');
    const w2 = [];
    equal(recolor.normalizePalette({ colors: ['#fff'] }, m => w2.push(m)).colors, null, 'array');
    equal(w2.length, 1, 'array warned');
    const w3 = [];
    recolor.normalizePalette({ panelHue: 'blue', hue: 'yes' }, m => w3.push(m));
    equal(w3.length, 2, 'mistyped fields warned');
  });

  await test('keys match by red, green and blue; the game colour keeps its alpha', () => {
    const p = recolor.normalizePalette({ colors: { '#111c16': '#1d1630' } }, quiet);
    const cases = [
      ['#111c16', '#1d1630'], ['#111C16EB', 'rgba(29,22,48,0.922)'], ['rgba(17,28,22,.92)', 'rgba(29,22,48,0.92)'],
      ['rgb(17 28 22 / 40%)', 'rgba(29,22,48,0.4)'], ['rgba(17,28,22,0)', 'rgba(17,28,22,0)'], ['#111c17', '#111c17'],
      ['linear-gradient(#111c16 0,rgba(17,28,22,.5) 100%)', 'linear-gradient(#1d1630 0,rgba(29,22,48,0.5) 100%)'],
      ['url(#111c16) "#111c16"', 'url(#111c16) "#111c16"'],
    ];
    for (const [from, to] of cases) equal(recolor.remapValue(from, p, '', 'background'), to, from);
  });

  await test('a replacement with its own alpha uses that alpha', () => {
    const p = recolor.normalizePalette({ colors: { '#111c16': 'rgba(29,22,48,.5)', '#ffffff': '#00000080' } }, quiet);
    equal(recolor.remapValue('rgba(17,28,22,.92)', p, '', 'color'), 'rgba(29,22,48,0.5)', 'rgba');
    equal(recolor.remapValue('#fff', p, '', 'color'), 'rgba(0,0,0,0.502)', 'hex alpha');
    const opaque = recolor.normalizePalette({ colors: { '#111c16': 'rgba(29,22,48,1)' } }, quiet);
    equal(recolor.remapValue('rgba(17,28,22,.92)', opaque, '', 'color'), '#1d1630', 'explicit alpha 1');
  });

  await test('named colours are swapped in colour properties only', () => {
    const p = recolor.normalizePalette({ colors: { gold: '#c9a2ff' } }, quiet);
    equal(recolor.remapValue('1px solid gold', p, '', 'border'), '1px solid #c9a2ff', 'border');
    equal(recolor.remapValue('Gold', p, '', 'color'), '#c9a2ff', 'colour');
    equal(recolor.remapValue('gold', p, '', '--accent'), 'gold', 'custom property');
    equal(recolor.remapValue('gold-pulse 1s', p, '', 'animation'), 'gold-pulse 1s', 'animation');
    equal(recolor.remapValue('var(--gold) url(gold.png)', p, '', 'background'), 'var(--gold) url(gold.png)', 'var and url');
  });

  await test('swaps come before the hue rule and are not hue-shifted again', () => {
    // #2c4130 is a game green the hue rule moves; #1d1630 is not green.
    const both = recolor.normalizePalette({ panelHue: 30, colors: { '#2c4130': '#3a5f3a' } }, quiet);
    equal(both.hue, true, 'hue on with a hue field');
    equal(recolor.remapValue('#2c4130', both, '', 'color'), '#3a5f3a', 'swapped, not shifted');
    const shifted = recolor.remapValue('#1b2a20', both, '', 'color');
    assert(shifted !== '#1b2a20', 'other greens still shifted');
    // A swap whose result is green stays as given.
    const green = recolor.normalizePalette({ hue: true, colors: { '#111c16': '#2c4130' } }, quiet);
    equal(recolor.remapValue('#111c16', green, '', 'color'), '#2c4130', 'green replacement kept');
    const only = recolor.normalizePalette({ colors: { '#111c16': '#1d1630' } }, quiet);
    equal(recolor.remapValue('#1b2a20', only, '', 'color'), '#1b2a20', 'colours only: no hue shift');
    const forced = recolor.normalizePalette({ hue: true, colors: { '#111c16': '#1d1630' } }, quiet);
    assert(recolor.remapValue('#1b2a20', forced, '', 'color') !== '#1b2a20', '"hue": true with colours');
  });

  await test('old palettes keep the hue rule; "enabled": false and empty maps do nothing', () => {
    equal(recolor.normalizePalette({}, quiet).hue, true, 'empty');
    equal(recolor.normalizePalette({ enabled: true, panelHue: 208 }, quiet).hue, true, 'hue fields');
    assert(recolor.paletteActive(recolor.normalizePalette({}, quiet)), 'default active');
    assert(!recolor.paletteActive(recolor.normalizePalette({ enabled: false, colors: { '#fff': '#000' } }, quiet)), 'disabled');
    assert(!recolor.paletteActive(recolor.normalizePalette({ colors: {} }, quiet)), 'empty map, no hue');
    assert(!recolor.paletteActive(recolor.normalizePalette({ hue: false }, quiet)), 'hue off, no map');
  });

  await test('the override copies the !important rules that name a swapped colour', () => {
    const css = 'html body :is(#zone-panel,#minimap-panel){background:#111c16eb!important;border:2px solid #56654a!important;color:#e4e9dd}'
      + '#zone-panel{background:#222}#other{color:#d6bd72}@keyframes k{from{background:#111c16}}';
    const p = recolor.normalizePalette({ colors: { '#111c16': '#1d1630', '#56654a': '#6a4f8a' } }, quiet);
    const out = recolor.buildDetailed([{ css, base: 'https://asciilands.io/play/x.css' }], p).css;
    assert(out.includes('html body :is(#zone-panel,#minimap-panel):not(#m0d){background:rgba(29,22,48,0.922)!important;border:2px solid #6a4f8a!important}'), out);
    assert(out.includes('#zone-panel:not(#m0d){background:#222}'), 'same-family rule copied for order: ' + out);
    assert(!out.includes('d6bd72') && !out.includes('e4e9dd') && !out.includes('keyframes'), 'nothing else copied: ' + out);
  });

  await test('the theme creator reads palette.json as the app does', () => {
    const inputs = [
      {}, { panelHue: 30 }, { colors: { '#111c16eb': '#1d1630', bad: '#000', gold: 'rgba(1 2 3 / .25)' } },
      { hue: true, colors: { '#abc': '#def' } }, { enabled: false }, { colors: 5 }, { panelHue: '3', panelLightness: 1.2 },
    ];
    for (const input of inputs) {
      const a = [], b = [];
      equal(JSON.stringify(web.normalizePalette(input, m => b.push(m))), JSON.stringify(recolor.normalizePalette(input, m => a.push(m))), JSON.stringify(input));
      equal(JSON.stringify(b), JSON.stringify(a), 'warnings for ' + JSON.stringify(input));
    }
  });

  await test('the theme creator recolours every value of the captured game CSS as the app does', () => {
    const css = fs.readFileSync(path.join(ROOT, 'web', 'theme', 'captures', 'game-runtime.css'), 'utf8');
    const values = new Set(['#111c16eb', 'rgba(17 28 22 / .5)', 'hsl(120 30% 20%)', '1px solid gold', 'gold', 'rgba(17,28,22,0)']);
    for (const m of css.matchAll(/([\w-]+)\s*:\s*([^;{}]+)/g)) values.add(m[1].toLowerCase() + '\u0000' + m[2].trim());
    // A palette with both rules, swapping some colours the sheet uses.
    const used = [...new Set(css.match(/#[0-9a-f]{6}\b/gi) || [])].slice(0, 24);
    const colors = Object.fromEntries(used.map((c, i) => [c, i % 3 ? '#' + ((i * 0x2468ac) & 0xffffff).toString(16).padStart(6, '0') : 'rgba(200,100,50,.5)']));
    colors.gold = '#123456';
    let compared = 0;
    for (const input of [{ panelHue: 300, panelSaturation: 1.1, colors }, { colors }, { panelHue: 40 }]) {
      const a = recolor.normalizePalette(input, quiet), b = web.normalizePalette(input, quiet);
      for (const entry of values) {
        const [prop, value] = entry.includes('\u0000') ? entry.split('\u0000') : ['background', entry];
        equal(web.remapValue(value, b, prop), recolor.remapValue(value, a, '', prop), `${prop}: ${value}`);
        compared++;
      }
    }
    assert(compared > 300, 'too few values compared: ' + compared);
  });

  await test('the preview\'s variable form of a swap gives the colour the app writes', () => {
    const p = web.normalizePalette({ colors: { '#111c16': '#1d1630', '#ffffff': 'rgba(0,0,0,.5)' } }, quiet);
    equal(web.remapValue('#111c16eb', p, 'background', true), 'rgba(var(--tc-swap-111c16),var(--tc-swap-111c16-a,0.922))', 'reference');
    equal(web.swapVarsCss(p), 'html:root{--tc-swap-111c16:29,22,48;--tc-swap-ffffff:0,0,0;--tc-swap-ffffff-a:0.5;}', 'variables');
  });

  return results;
}

module.exports = { run };
if (require.main === module) {
  run().then(r => { console.log(`recolour tests: ${r.passed} passed, ${r.failed} failed`); process.exit(r.failed ? 1 : 0); });
}
