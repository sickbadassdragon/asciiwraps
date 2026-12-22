'use strict';
/* Tests for how src/mods.js puts scripts into the game page, and for the
   small files the app replaces whole (themes.replaceFile). Plain node, with
   a stand-in for Electron: its executeJavaScript waits for the page to stop
   loading, with a listener of its own for every call, as Electron's does.
   Run by scripts/check.js (npm run check). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');

const results = { passed: 0, failed: 0 };
async function test(name, fn) {
  try { await fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function eq(actual, expected, what) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${what}: expected ${e}, got ${a}`);
}
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

class FakePage extends EventEmitter {
  constructor() { super(); this.loading = false; this.ran = []; this.most = 0; this.id = 1; this.setMaxListeners(0); }
  isDestroyed() { return false; }
  getURL() { return 'https://asciilands.io/play/'; }
  isLoadingMainFrame() { return this.loading; }
  async wait() {
    if (!this.loading) return;
    await new Promise(resolve => { this.once('did-stop-loading', resolve); this.count(); });
  }
  count() { this.most = Math.max(this.most, this.listenerCount('did-stop-loading')); }
  async executeJavaScript(code) { await this.wait(); this.ran.push(code); }
  async executeJavaScriptInIsolatedWorld(world, scripts) { await this.wait(); this.ran.push(...scripts.map(s => s.code)); }
  async insertCSS() { return 'key'; }
  async removeInsertedCSS() {}
  start() { this.loading = true; this.emit('dom-ready'); this.count(); }
  stop() { this.loading = false; this.emit('did-stop-loading'); }
}

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-page-tests-'));
  const names = ['ASCIILANDS_THEMES_DIR', 'ASCIILANDS_MODS_DIR', 'ASCIILANDS_SOUNDS_DIR'];
  const env = names.map(n => process.env[n]);
  for (const n of names) process.env[n] = path.join(dir, n);
  const loadedBefore = new Set(Object.keys(require.cache));
  const originalLoad = Module._load;
  const fakeElectron = { app: { isPackaged: false, getPath: () => dir, on() {} }, net: {}, protocol: {}, session: {} };
  Module._load = function (request, ...rest) { return request === 'electron' ? fakeElectron : originalLoad.call(this, request, ...rest); };
  for (const f of ['mods.js', 'paths.js']) delete require.cache[require.resolve('../src/' + f)];
  try {
    const mods = require('../src/mods.js');
    const page = new FakePage();
    mods.track(page);
    const on = {};
    const expected = [];
    for (let i = 0; i < 12; i++) {
      const id = 'mod' + i;
      on[id] = true;
      mods.addInjection({
        id, always: true, gameOnly: false, main: 'main ' + id, isolated: [`first ${id}`, `second ${id}`], stopMain: 'stop ' + id,
        enabled: () => on[id],
      });
      expected.push('main ' + id, `first ${id}`, `second ${id}`);
    }
    await settle();
    page.ran = [];

    await test('a page load with a dozen mods adds one listener, and they run in order', async () => {
      page.start();
      await settle();
      eq(page.ran, [], 'nothing before the page has loaded');
      eq(page.most, 1, 'did-stop-loading listeners');
      page.stop();
      await settle();
      eq(page.ran, expected, 'what ran');
      eq(page.listenerCount('did-stop-loading'), 0, 'listeners left');
    });
    await test('a page loaded again before it had finished gets every script once', async () => {
      page.ran = [];
      page.start();
      await settle();
      page.start();
      page.stop();
      await settle();
      eq(page.ran, expected, 'what ran');
    });
    await test('switched off while the page is open: the stop code runs, once', async () => {
      page.ran = [];
      on.mod3 = false;
      await mods.updateInjection('mod3');
      await mods.updateInjection('mod3');
      eq(page.ran, ['stop mod3'], 'what ran');
    });
  } finally {
    Module._load = originalLoad;
    for (const key of Object.keys(require.cache)) if (!loadedBefore.has(key)) delete require.cache[key];
    names.forEach((n, i) => { if (env[i] === undefined) delete process.env[n]; else process.env[n] = env[i]; });
  }

  await test('replaceFile: the new text, nothing left beside it, and in place when a rename is refused', () => {
    const { replaceFile } = require('../src/themes.js');
    const file = path.join(dir, 'state.json');
    replaceFile(file, 'one');
    replaceFile(file, 'two');
    eq(fs.readFileSync(file, 'utf8'), 'two', 'text');
    const rename = fs.renameSync;
    fs.renameSync = () => { throw Object.assign(new Error('held'), { code: 'EPERM' }); };
    try { replaceFile(file, 'three'); } finally { fs.renameSync = rename; }
    eq(fs.readFileSync(file, 'utf8'), 'three', 'text after a refused rename');
    eq(fs.readdirSync(dir).filter(n => n.includes('state.json')), ['state.json'], 'files');
  });
  fs.rmSync(dir, { recursive: true, force: true });
  return results;
}

module.exports = { run };
if (require.main === module) {
  run().then(r => {
    console.log(`page script tests: ${r.passed} passed, ${r.failed} failed`);
    process.exit(r.failed ? 1 : 0);
  });
}
