'use strict';
/* Tests for Recommended settings (src/recommend.js): recommend(), the pure
   rule table, and classifyGpu(), which reads app.getGPUInfo('complete').
   Plain node, no Electron (the writer is never called). Run by
   scripts/check.js (npm run check). */
const { recommend, withEtched, classifyGpu, physical, rows, describe, KEYS } = require('../src/recommend.js');

const results = { passed: 0, failed: 0 };
function test(name, fn) {
  try { fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function assert(ok, message) { if (!ok) throw new Error(message || 'assertion failed'); }
function eq(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const GB = 1024 ** 3;
const NVIDIA = { integrated: false, vendorId: 0x10de, deviceString: 'NVIDIA GeForce RTX 3070' };
const INTEL = { integrated: true, vendorId: 0x8086, deviceString: 'Intel(R) UHD Graphics 620' };
const UNKNOWN = { integrated: null, vendorId: 0x1234, deviceString: '' };
const D1080 = { width: 1920, height: 1080, scaleFactor: 1 };
const D1440 = { width: 2560, height: 1440, scaleFactor: 1 };
const D4K = { width: 3840, height: 2160, scaleFactor: 1 };
const v = (r, key) => r.values['browserlands.' + key];

function run() {
  test('High: discrete, 8 cores, 16 GB -> custom on high with density 1', () => {
    const r = recommend({ cores: 8, memBytes: 16 * GB, gpu: NVIDIA, display: D1440 });
    eq(r.preset, 'high', 'preset');
    eq(v(r, 'quality'), 'custom', 'quality');
    eq(v(r, 'qualityBase'), 'high', 'qualityBase');
    eq(v(r, 'qualityCustom'), '{"density":"1"}', 'qualityCustom');
    eq(JSON.parse(v(r, 'qualityCustom')).density, '1', 'density in custom');
    eq(v(r, 'graphicsDetail'), '1', 'graphicsDetail');
    eq(v(r, 'waterReflections'), '1', 'water');
    eq(v(r, 'terrainSmoothLight'), '1', 'smooth light');
    eq(v(r, 'canvasScale'), 'full', 'canvasScale at 1440p discrete');
    eq(r.hardware, '8 cores, 16 GB, NVIDIA GeForce RTX 3070 (discrete), 2560×1440 at 100%', 'hardware line');
  });
  test('an "16 GB" PC reporting 15.9 GiB still counts as 16 GB', () => {
    eq(recommend({ cores: 8, memBytes: 15.9 * GB, gpu: NVIDIA, display: D1080 }).preset, 'high', 'preset');
  });
  test('Medium: discrete but 6 cores', () => {
    const r = recommend({ cores: 6, memBytes: 32 * GB, gpu: NVIDIA, display: D1080 });
    eq(r.preset, 'medium', 'preset');
    eq(v(r, 'quality'), 'medium', 'quality');
    eq(v(r, 'qualityBase'), 'medium', 'qualityBase');
    eq(v(r, 'qualityCustom'), '{}', 'qualityCustom');
    eq(v(r, 'graphicsDetail'), '1', 'density');
    eq(v(r, 'waterReflections'), '1', 'water');
    eq(v(r, 'terrainSmoothLight'), '0', 'smooth light');
    assert(/6 cores/.test(r.reasons['browserlands.quality']), 'reason names the cores');
  });
  test('Medium: discrete, 8 cores but 8 GB', () => {
    eq(recommend({ cores: 8, memBytes: 8 * GB, gpu: NVIDIA, display: D1080 }).preset, 'medium', 'preset');
  });
  test('Medium: integrated with 8 cores and 16 GB (never High)', () => {
    eq(recommend({ cores: 8, memBytes: 16 * GB, gpu: INTEL, display: D1080 }).preset, 'medium', 'preset');
  });
  test('Low: integrated and 4 cores', () => {
    const r = recommend({ cores: 4, memBytes: 16 * GB, gpu: INTEL, display: D1080 });
    eq(r.preset, 'low', 'preset');
    eq(v(r, 'quality'), 'low', 'quality');
    eq(v(r, 'qualityBase'), 'low', 'qualityBase');
    eq(v(r, 'waterReflections'), '0', 'water');
    eq(v(r, 'terrainSmoothLight'), '0', 'smooth light');
    eq(v(r, 'graphicsDetail'), '1', 'density');
  });
  test('Low: integrated and under 8 GB; 7.8 GiB counts as 8 GB', () => {
    eq(recommend({ cores: 8, memBytes: 6 * GB, gpu: INTEL, display: D1080 }).preset, 'low', 'preset 6 GB');
    eq(recommend({ cores: 8, memBytes: 7.8 * GB, gpu: INTEL, display: D1080 }).preset, 'medium', 'preset 7.8 GiB');
  });
  test('discrete with 4 cores is Medium, not Low', () => {
    eq(recommend({ cores: 4, memBytes: 4 * GB, gpu: NVIDIA, display: D1080 }).preset, 'medium', 'preset');
  });
  test('unknown GPU counts as discrete and says so', () => {
    const r = recommend({ cores: 8, memBytes: 16 * GB, gpu: UNKNOWN, display: D1080 });
    eq(r.preset, 'high', 'preset');
    assert(/GPU type unknown/.test(r.reasons['browserlands.quality']), 'reason says unknown');
    assert(/GPU type unknown/.test(r.hardware), 'hardware says unknown');
    eq(v(r, 'canvasScale'), 'full', 'canvasScale');
  });
  test('Half: 4K screen, discrete', () => {
    const r = recommend({ cores: 8, memBytes: 16 * GB, gpu: NVIDIA, display: D4K });
    eq(v(r, 'canvasScale'), 'half', 'canvasScale');
    assert(/3840×2160/.test(r.reasons['browserlands.canvasScale']), 'reason names the screen');
  });
  test('Half: 1440p at 150% is 2160 physical pixels', () => {
    eq(v(recommend({ cores: 8, memBytes: 16 * GB, gpu: NVIDIA, display: { width: 2560, height: 1440, scaleFactor: 1.5 } }), 'canvasScale'), 'half', 'canvasScale');
  });
  test('Full: exactly 1600 physical pixels, discrete', () => {
    eq(v(recommend({ cores: 8, memBytes: 16 * GB, gpu: NVIDIA, display: { width: 2560, height: 1600, scaleFactor: 1 } }), 'canvasScale'), 'full', 'canvasScale');
  });
  test('Half: integrated GPU at 1080p', () => {
    const r = recommend({ cores: 8, memBytes: 16 * GB, gpu: INTEL, display: D1080 });
    eq(v(r, 'canvasScale'), 'half', 'canvasScale');
    assert(/integrated/.test(r.reasons['browserlands.canvasScale']), 'reason names the GPU');
  });
  test('Full: integrated but the cell is already the smallest (6 px)', () => {
    const r = recommend({ cores: 4, memBytes: 4 * GB, gpu: INTEL, display: { width: 1280, height: 720, scaleFactor: 1 } });
    eq(v(r, 'canvasScale'), 'full', 'canvasScale at 720p');
    assert(/smallest/.test(r.reasons['browserlands.canvasScale']), 'reason says smallest');
    // 744 px: ceil(744/124) = 6, still the smallest; 745 px is 7.
    eq(v(recommend({ cores: 4, memBytes: 4 * GB, gpu: INTEL, display: { width: 1000, height: 744, scaleFactor: 1 } }), 'canvasScale'), 'full', '744');
    eq(v(recommend({ cores: 4, memBytes: 4 * GB, gpu: INTEL, display: { width: 1000, height: 745, scaleFactor: 1 } }), 'canvasScale'), 'half', '745');
  });
  test('only the known keys, all strings', () => {
    const r = recommend({ cores: 2, memBytes: 2 * GB, gpu: INTEL, display: D1080 });
    const known = new Set(KEYS.map(([k]) => k));
    for (const [k, value] of Object.entries(r.values)) {
      assert(known.has(k), 'unknown key ' + k);
      eq(typeof value, 'string', k);
      assert(typeof r.reasons[k] === 'string' && r.reasons[k], 'reason for ' + k);
    }
    eq(Object.keys(r.values).length, KEYS.length, 'every key');
    assert(typeof r.summary === 'string' && r.summary, 'summary');
  });
  test('bad input does not throw', () => {
    const r = recommend({});
    eq(r.preset, 'medium', 'preset');
    eq(v(r, 'canvasScale'), 'full', 'canvasScale');
    recommend(null);
  });
  test('rows: before/after and which change', () => {
    const r = recommend({ cores: 8, memBytes: 16 * GB, gpu: NVIDIA, display: D1080 });
    const t = rows(r, { 'browserlands.quality': 'custom', 'browserlands.canvasScale': 'half' });
    const q = t.find(x => x.key === 'browserlands.quality');
    eq(q.changes, false, 'quality unchanged');
    const c = t.find(x => x.key === 'browserlands.canvasScale');
    eq(c.before, 'half', 'before');
    eq(c.after, 'full', 'after');
    eq(c.changes, true, 'canvasScale changes');
    eq(t.find(x => x.key === 'browserlands.graphicsDetail').before, null, 'missing is null');
  });

  test('Etched: its own copy is set too, only when the game has made it', () => {
    const key = 'browserlands.etched';
    const r = recommend({ cores: 4, memBytes: 4 * GB, gpu: INTEL, display: D1080 });
    for (const none of [{}, null, { [key]: null }, { [key]: 'broken{' }, { [key]: '3' }, { [key]: '[]' }]) {
      const w = withEtched(r, none);
      assert(!Object.hasOwn(w.values, key), 'not made for ' + JSON.stringify(none));
      eq(rows(w, none || {}).length, KEYS.length, 'no row');
    }
    const saved = '{"quality":"ultra","base":"ultra","custom":{},"reflections":true,"smooth":true,"density":"2","glyphs":0.5}';
    const w = withEtched(r, { [key]: saved });
    eq(w.values[key], '{"quality":"low","base":"low","custom":{},"reflections":false,"smooth":false,"density":"1","glyphs":0.5}', 'Low, World glyphs kept');
    const row = rows(w, { [key]: saved }).find(x => x.key === key);
    eq(row.changes, true, 'changes');
    eq(describe(key, row.before), 'Ultra, glyph density Finest, water reflections On, smooth lighting On', 'before');
    eq(describe(key, row.after), 'Low, glyph density Standard, water reflections Off, smooth lighting Off', 'after');
    // Already as recommended: unchanged, and the first recommendation is not altered.
    eq(withEtched(w, { [key]: w.values[key] }).values[key], w.values[key], 'the same text');
    assert(!Object.hasOwn(r.values, key), 'the recommendation itself is left alone');
    const high = withEtched(recommend({ cores: 8, memBytes: 16 * GB, gpu: NVIDIA, display: D1440 }), { [key]: saved });
    eq(high.values[key], '{"quality":"custom","base":"high","custom":{"density":"1"},"reflections":true,"smooth":true,"density":"1","glyphs":0.5}', 'High');
    eq(describe(key, high.values[key]), 'Custom on High, glyph density Standard, water reflections On, smooth lighting On', 'High named');
  });

  test('describe: values as the game names them', () => {
    eq(describe('browserlands.quality', 'custom'), 'Custom', 'custom');
    eq(describe('browserlands.qualityCustom', '{"density":"1"}'), 'Glyph density Standard', 'custom density');
    eq(describe('browserlands.qualityCustom', '{}'), 'None', 'empty custom');
    eq(describe('browserlands.graphicsDetail', '1.5'), 'Fine', 'fine');
    eq(describe('browserlands.canvasScale', null), 'Not set (game default)', 'missing');
    eq(describe('browserlands.canvasScale', 'weird'), 'weird', 'unknown value shown as is');
  });

  test('physical: DIP sizes back to screen pixels', () => {
    eq(physical(2195, 1.75), 3840, '4K at 175% width');
    eq(physical(1235, 1.75), 2160, '4K at 175% height');
    eq(physical(2194, 1.75), 3840, '4K at 175%, rounded down');
    eq(physical(1707, 1.5), 2560, '1440p at 150%');
    eq(physical(960, 1.5), 1440, '1440p at 150% height');
    eq(physical(1536, 1.25), 1920, '1080p at 125%');
    eq(physical(864, 1.25), 1080, '1080p at 125% height');
    eq(physical(1080, 1), 1080, '100%');
    eq(physical(1081, 1), 1081, 'odd size at 100% kept');
    eq(physical(0, 2), 0, 'none');
    const r = recommend({ cores: 8, memBytes: 16 * GB, gpu: NVIDIA, display: { width: 2195, height: 1235, scaleFactor: 1.75 } });
    assert(/3840×2160 at 175%/.test(r.hardware), r.hardware);
  });

  // ---- classifyGpu
  const dev = (vendorId, deviceString, active = false) => ({ vendorId, deviceId: 1, deviceString, active });
  test('classifyGpu: Intel active is integrated', () => {
    eq(classifyGpu({ gpuDevice: [dev(0x8086, 'Intel(R) Iris(R) Xe Graphics', true)] }).integrated, true, 'intel');
  });
  test('classifyGpu: NVIDIA active is discrete, even beside Intel', () => {
    const g = classifyGpu({ gpuDevice: [dev(0x8086, 'Intel(R) UHD Graphics'), dev(0x10de, 'NVIDIA GeForce RTX 3060 Laptop GPU', true)] });
    eq(g.integrated, false, 'nvidia');
    eq(g.deviceString, 'NVIDIA GeForce RTX 3060 Laptop GPU', 'name');
  });
  test('classifyGpu: the active device is used, not the first', () => {
    eq(classifyGpu({ gpuDevice: [dev(0x10de, 'NVIDIA'), dev(0x8086, 'Intel(R) UHD Graphics', true)] }).integrated, true, 'intel active');
  });
  test('classifyGpu: AMD APU names are integrated', () => {
    for (const name of ['AMD Radeon(TM) Graphics', 'AMD Radeon(TM) Vega 8 Graphics', 'AMD Radeon 780M Graphics', 'AMD Radeon(TM) 680M']) {
      eq(classifyGpu({ gpuDevice: [dev(0x1002, name, true)] }).integrated, true, name);
    }
  });
  test('classifyGpu: AMD discrete names are discrete', () => {
    for (const name of ['AMD Radeon RX 7900 XTX', 'AMD Radeon RX 6600M', 'Radeon RX Vega 56']) {
      eq(classifyGpu({ gpuDevice: [dev(0x1002, name, true)] }).integrated, false, name);
    }
  });
  test('classifyGpu: AMD APU name with a discrete GPU present is not called integrated', () => {
    eq(classifyGpu({ gpuDevice: [dev(0x1002, 'AMD Radeon(TM) Graphics', true), dev(0x10de, 'NVIDIA GeForce RTX 4060')] }).integrated, false, 'apu + nvidia');
  });
  test('classifyGpu: Qualcomm is integrated, others unknown', () => {
    eq(classifyGpu({ gpuDevice: [dev(0x4d4f4351, 'Qualcomm(R) Adreno(TM) X1-85 GPU', true)] }).integrated, true, 'qualcomm');
    eq(classifyGpu({ gpuDevice: [dev(0x5143, 'Adreno', true)] }).integrated, true, 'qualcomm 5143');
    eq(classifyGpu({ gpuDevice: [dev(0x1414, 'Microsoft Basic Render Driver', true)] }).integrated, null, 'unknown vendor');
    eq(classifyGpu({}).integrated, null, 'no info');
    eq(classifyGpu(null).integrated, null, 'null');
  });
  return results;
}

module.exports = { run };
if (require.main === module) {
  const r = run();
  console.log(`recommend tests: ${r.passed} passed, ${r.failed} failed`);
  process.exit(r.failed ? 1 : 0);
}
