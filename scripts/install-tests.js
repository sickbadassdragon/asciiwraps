'use strict';
/* Tests for installing themes and sound packs (src/pack-install.js), the
   sounds.json "order" field, the sound pack layering and the page's
   sequence pick. Run by scripts/check.js (npm run check).

   The test zips are made with web/shared/zip.js, the writer the web editors
   use, so this also proves the app reads what they write. Broken and hostile
   zips are made from good ones by changing their bytes. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const installer = require('../src/pack-install.js');
const audioConfig = require('../src/theme-audio-config.js');
const soundPacks = require('../src/sound-packs.js');

let zipjs = null;
async function loadZipWriter() {
  // A data: URL, so it loads as a module whatever package.json says.
  const source = fs.readFileSync(path.join(ROOT, 'web', 'shared', 'zip.js'), 'utf8');
  zipjs = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

const results = { passed: 0, failed: 0 };
async function test(name, fn) {
  try { await fn(); results.passed++; }
  catch (err) { results.failed++; console.error(`FAIL ${name}\n  ${err && err.stack || err}`); }
}
function assert(ok, message) { if (!ok) throw new Error(message || 'assertion failed'); }
async function refused(promise, pattern) {
  try { await promise; } catch (err) {
    assert(err instanceof installer.InstallError, 'not an InstallError: ' + (err && err.stack || err));
    if (pattern) assert(pattern.test(err.message), `message "${err.message}" does not match ${pattern}`);
    return err.message;
  }
  throw new Error('was not refused');
}

let scratch;
let counter = 0;
async function writeZip(entries, ext = '.zip', name) {
  const blob = await zipjs.makeZip(entries);
  const file = path.join(scratch, (name || `test-${++counter}`) + ext);
  fs.writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
  return file;
}
// Every local and central header of a zip: { local, central } byte offsets.
function headers(buf) {
  let eocd = buf.length - 22;
  while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    const nameLength = buf.readUInt16LE(p + 28);
    out.push({ central: p, local: buf.readUInt32LE(p + 42), name: buf.toString('utf8', p + 46, p + 46 + nameLength) });
    p += 46 + nameLength + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return { list: out, eocd };
}
// The same zip with fix(buf, header) applied to the entry called name.
function patch(file, name, fix) {
  const buf = fs.readFileSync(file);
  const h = headers(buf).list.find(e => e.name === name);
  assert(h, 'no entry ' + name);
  fix(buf, h);
  const out = file.replace(/(\.\w+)$/, `-patched-${++counter}$1`);
  fs.writeFileSync(out, buf);
  return out;
}
// A name swapped for another of the same length, in both headers.
function rename(file, from, to) {
  assert(Buffer.byteLength(from) === Buffer.byteLength(to), 'names must be the same length');
  return patch(file, from, (buf, h) => {
    buf.write(to, h.central + 46, 'utf8');
    buf.write(to, h.local + 30, 'utf8');
  });
}

const THEME_JSON = JSON.stringify({ format: 1, id: 'test-theme', name: 'Test Theme', author: 'tester', version: '1.0.0' });
const PACK_JSON = JSON.stringify({ format: 1, id: 'test-pack', name: 'Test Pack', author: 'tester', version: '2' });
const SOUNDS_JSON = JSON.stringify({ sounds: { ui_tick: { files: ['a.ogg', 'b.ogg', 'c.ogg'], order: 'sequence' } } });
const CSS = 'html:root { --hud-accent: #7fd4ff; }\n'.repeat(40);
const bytes = n => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 255; return b; };

async function run() {
  await loadZipWriter();
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-install-test-'));
  try {
    await tests();
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return results;
}

async function tests() {
  // ---------------------------------------------------------------- reading what zip.js writes
  await test('stored and deflated entries from web/shared/zip.js install byte for byte', async () => {
    const png = bytes(5000);
    const file = await writeZip([
      { name: 'theme.json', data: THEME_JSON },
      { name: 'custom.css', data: CSS, deflate: true },
      { name: 'assets/theme/logo.png', data: png },
      { name: 'assets/theme/sounds/über.ogg', data: bytes(300) },
    ], '.theme');
    const plan = await installer.inspect(file);
    assert(plan.kind === 'theme' && plan.id === 'test-theme' && plan.name === 'Test Theme', 'manifest: ' + JSON.stringify(plan));
    assert(plan.files.length === 4 && plan.skipped.length === 0, 'files');
    const buf = fs.readFileSync(file);
    const methods = headers(buf).list.map(h => buf.readUInt16LE(h.central + 10));
    assert(methods.includes(0) && methods.includes(8), 'expected one stored and one deflated entry, got ' + methods);
    const parent = path.join(scratch, 'themes');
    const result = await installer.install(plan, parent);
    assert(fs.readFileSync(path.join(result.target, 'custom.css'), 'utf8') === CSS, 'css differs');
    assert(Buffer.compare(fs.readFileSync(path.join(result.target, 'assets', 'theme', 'logo.png')), Buffer.from(png)) === 0, 'png differs');
    assert(fs.existsSync(path.join(result.target, 'assets', 'theme', 'sounds', 'über.ogg')), 'UTF-8 name');
    assert(!fs.readdirSync(parent).some(n => n.startsWith('.')), 'temporary folder left behind');
  });

  await test('replacing keeps nothing of the old folder and leaves no backup', async () => {
    const parent = path.join(scratch, 'themes');
    const file = await writeZip([{ name: 'theme.json', data: THEME_JSON }, { name: 'README.txt', data: 'new' }], '.theme');
    fs.writeFileSync(path.join(parent, 'test-theme', 'old.txt'), 'old');
    const result = await installer.install(await installer.inspect(file), parent);
    assert(result.replaced, 'should say it replaced');
    assert(!fs.existsSync(path.join(result.target, 'old.txt')) && fs.existsSync(path.join(result.target, 'README.txt')), 'contents');
    assert(fs.readdirSync(parent).join() === 'test-theme', 'left: ' + fs.readdirSync(parent).join());
  });

  // ---------------------------------------------------------------- what it is
  await test('a sound pack at the top of an .asciisound', async () => {
    const file = await writeZip([
      { name: 'pack.json', data: PACK_JSON }, { name: 'sounds.json', data: SOUNDS_JSON },
      { name: 'assets/theme/sounds/a.ogg', data: bytes(10) }, { name: 'assets/theme/sounds/b.ogg', data: bytes(10) },
    ], '.asciisound');
    const plan = await installer.inspect(file);
    assert(plan.kind === 'pack' && plan.id === 'test-pack' && plan.label === 'Sound pack', JSON.stringify(plan));
    const result = await installer.install(plan, path.join(scratch, 'sounds'));
    assert(result.warnings.some(w => /c\.ogg/.test(w)), 'expected a warning for the missing c.ogg: ' + result.warnings.join(' | '));
    const listed = soundPacks.listPacks(path.join(scratch, 'sounds'));
    assert(listed.length === 1 && listed[0].id === 'test-pack' && listed[0].name === 'Test Pack', 'listPacks: ' + JSON.stringify(listed));
  });

  await test('a pack or theme inside one top-level folder of a plain .zip (system leftovers ignored)', async () => {
    const pack = await writeZip([
      { name: 'My Pack/pack.json', data: JSON.stringify({ format: 1, name: 'Folder pack' }) },
      { name: 'My Pack/sounds.json', data: SOUNDS_JSON },
      { name: '__MACOSX/My Pack/._pack.json', data: 'x' },
    ], '.zip', 'folder-pack');
    const plan = await installer.inspect(pack);
    // "My Pack" is not a usable id; the file's name is.
    assert(plan.kind === 'pack' && plan.id === 'folder-pack' && plan.files.length === 2, JSON.stringify(plan));
    const theme = await writeZip([{ name: 'neon/theme.json', data: '{}' }, { name: 'neon/custom.css', data: 'a{}' }], '.zip', 'Neon Theme');
    const t = await installer.inspect(theme);
    assert(t.kind === 'theme' && t.id === 'neon', 'theme from the top folder name: ' + JSON.stringify(t));
  });

  await test('both manifests: the extension decides, a plain .zip is refused', async () => {
    const entries = [{ name: 'theme.json', data: THEME_JSON }, { name: 'pack.json', data: PACK_JSON }, { name: 'sounds.json', data: SOUNDS_JSON }];
    await refused(installer.inspect(await writeZip(entries, '.zip')), /both theme\.json and pack\.json/);
    assert((await installer.inspect(await writeZip(entries, '.asciisound'))).kind === 'pack', 'asciisound');
    assert((await installer.inspect(await writeZip(entries, '.theme'))).kind === 'theme', 'theme');
  });

  await test('no manifest, a pack without audio, unusable ids', async () => {
    await refused(installer.inspect(await writeZip([{ name: 'custom.css', data: 'a{}' }], '.zip')), /no theme\.json or pack\.json/);
    await refused(installer.inspect(await writeZip([{ name: 'pack.json', data: PACK_JSON }], '.asciisound')), /no sounds\.json or music\.json/);
    await refused(installer.inspect(await writeZip([{ name: 'theme.json', data: '{"id":"none"}' }], '.theme', 'original')), /no usable id/);
    await refused(installer.inspect(await writeZip([{ name: 'theme.json', data: 'not json' }], '.theme')), /not valid JSON/);
    assert(!installer.isInstallId('none') && !installer.isInstallId('Original') && !installer.isInstallId('con') && !installer.isInstallId('a.'), 'reserved ids');
    assert(installer.isInstallId('my-theme_2.0'), 'a good id');
  });

  // ---------------------------------------------------------------- refusals
  await test('zip slip: "..", absolute paths, drive letters, backslashes, colons', async () => {
    const base = await writeZip([{ name: 'theme.json', data: THEME_JSON }, { name: 'xx/evil.css', data: 'a{}' }], '.theme');
    await refused(installer.inspect(rename(base, 'xx/evil.css', '../evil.css')), /climbs out/);
    await refused(installer.inspect(rename(base, 'xx/evil.css', '/x/evil.css')), /absolute path/);
    await refused(installer.inspect(rename(base, 'xx/evil.css', 'C:/evil.css')), /drive letter/);
    await refused(installer.inspect(rename(base, 'xx/evil.css', 'xx\\evil.css')), /backslash/);
    await refused(installer.inspect(rename(base, 'xx/evil.css', 'xx/e:il.css')), /colon/);
    await refused(installer.inspect(rename(base, 'xx/evil.css', 'xx/./il.css')), /climbs out/);
    await refused(installer.inspect(rename(base, 'xx/evil.css', 'xx/NUL.c.ss')), /devices/);
  });

  await test('duplicate names (case ignored) and a file that is also a folder', async () => {
    await refused(installer.inspect(await writeZip([{ name: 'theme.json', data: THEME_JSON }, { name: 'a.css', data: '1' }, { name: 'A.css', data: '2' }], '.theme')), /twice/);
    await refused(installer.inspect(await writeZip([{ name: 'theme.json', data: THEME_JSON }, { name: 'a.css', data: '1' }, { name: 'a.css/b.css', data: '2' }], '.theme')), /both a file and a folder/);
  });

  await test('encrypted entries and other compression methods', async () => {
    const base = await writeZip([{ name: 'theme.json', data: THEME_JSON }, { name: 'custom.css', data: CSS, deflate: true }], '.theme');
    await refused(installer.inspect(patch(base, 'custom.css', (b, h) => b.writeUInt16LE(b.readUInt16LE(h.central + 8) | 1, h.central + 8))), /encrypted/);
    await refused(installer.inspect(patch(base, 'custom.css', (b, h) => b.writeUInt16LE(12, h.central + 10))), /method/);
  });

  await test('more than 2,000 entries', async () => {
    const entries = [{ name: 'theme.json', data: THEME_JSON }];
    for (let i = 0; i < 2000; i++) entries.push({ name: `assets/theme/f${i}.txt`, data: 'x' });
    await refused(installer.inspect(await writeZip(entries, '.theme')), /2,000/);
  });

  await test('declared size over 300 MB', async () => {
    const base = await writeZip([{ name: 'theme.json', data: THEME_JSON }, { name: 'big.png', data: bytes(10) }], '.theme');
    await refused(installer.inspect(patch(base, 'big.png', (b, h) => b.writeUInt32LE(301 * 1024 * 1024, h.central + 24))), /300\.0 MB/);
  });

  await test('an entry that unpacks to more than it declares is stopped while unpacking', async () => {
    const zeros = new Uint8Array(200000);
    const base = await writeZip([{ name: 'theme.json', data: THEME_JSON }, { name: 'bomb.txt', data: zeros, deflate: true }], '.theme');
    const bomb = patch(base, 'bomb.txt', (b, h) => { b.writeUInt32LE(1000, h.central + 24); b.writeUInt32LE(1000, h.local + 22); });
    const plan = await installer.inspect(bomb);
    const parent = path.join(scratch, 'bomb');
    await refused(installer.install(plan, parent), /more than the size the zip declares/);
    assert(!fs.existsSync(path.join(parent, 'test-theme')) && fs.readdirSync(parent).length === 0, 'nothing may be left: ' + fs.readdirSync(parent).join());
  });

  await test('a damaged entry fails its checksum and nothing is installed', async () => {
    const base = await writeZip([{ name: 'theme.json', data: THEME_JSON }, { name: 'logo.png', data: bytes(100) }], '.theme');
    const bad = patch(base, 'logo.png', (b, h) => { const at = h.local + 30 + 8 + 50; b[at] ^= 0xff; });
    await refused(installer.install(await installer.inspect(bad), path.join(scratch, 'crc')), /checksum/);
  });

  await test('types outside the allowlist are skipped, never written', async () => {
    const file = await writeZip([
      { name: 'theme.json', data: THEME_JSON }, { name: 'custom.css', data: 'a{}' },
      { name: 'evil.js', data: 'alert(1)' }, { name: 'page.html', data: '<b>' }, { name: 'logo.svg', data: '<svg/>' },
      { name: 'run.exe', data: 'MZ' }, { name: 'mod.wasm', data: 'x' }, { name: 'LICENSE', data: 'text' },
    ], '.theme');
    const plan = await installer.inspect(file);
    assert(plan.skipped.length === 6 && plan.files.length === 2, 'skipped: ' + plan.skipped.map(s => s.name).join());
    const result = await installer.install(plan, path.join(scratch, 'types'));
    assert(fs.readdirSync(result.target).sort().join() === 'custom.css,theme.json', 'written: ' + fs.readdirSync(result.target).join());
  });

  await test('a folder installs with the same checks', async () => {
    const src = path.join(scratch, 'src-folder', 'folder-pack');
    fs.mkdirSync(path.join(src, 'assets', 'theme', 'sounds'), { recursive: true });
    fs.writeFileSync(path.join(src, 'pack.json'), JSON.stringify({ format: 1, id: 'folder-pack' }));
    fs.writeFileSync(path.join(src, 'sounds.json'), JSON.stringify({ sounds: { ui_tick: 'a.ogg' } }));
    fs.writeFileSync(path.join(src, 'assets', 'theme', 'sounds', 'a.ogg'), bytes(20));
    fs.writeFileSync(path.join(src, 'tool.bat'), 'echo');
    const plan = await installer.inspect(src);
    assert(plan.kind === 'pack' && plan.sourceType === 'folder' && plan.files.length === 3 && plan.skipped.length === 1, JSON.stringify(plan));
    const result = await installer.install(plan, path.join(scratch, 'sounds'));
    assert(fs.existsSync(path.join(result.target, 'assets', 'theme', 'sounds', 'a.ogg')) && !fs.existsSync(path.join(result.target, 'tool.bat')), 'folder copy');
    await refused(installer.install(await installer.inspect(result.target), path.join(scratch, 'sounds')), /installed copy itself/);
  });

  await test('installablePath takes only those files and folders', async () => {
    const theme = await writeZip([{ name: 'theme.json', data: THEME_JSON }], '.theme');
    const txt = path.join(scratch, 'note.txt');
    fs.writeFileSync(txt, 'x');
    assert(installer.installablePath(theme) && installer.installablePath(scratch), 'theme file and folder');
    assert(!installer.installablePath(txt) && !installer.installablePath('relative.theme') && !installer.installablePath(42)
      && !installer.installablePath(path.join(scratch, 'missing.zip')), 'others');
  });

  // ---------------------------------------------------------------- sounds.json "order"
  await test('sounds.json "order": sequence kept, random is the default, anything else warned', async () => {
    const warnings = [];
    const out = audioConfig.normalizeSounds({ sounds: {
      ui_tick: { files: ['a.ogg', 'b.ogg'], order: 'sequence' },
      ui_open: { files: ['a.ogg', 'b.ogg'], order: 'random' },
      ui_close: { files: ['a.ogg'] },
      ui_slot: { files: ['a.ogg'], order: 'shuffle' },
    } }, m => warnings.push(m));
    assert(out.sounds.ui_tick.order === 'sequence', 'sequence');
    assert(!out.sounds.ui_open.order && !out.sounds.ui_close.order && !out.sounds.ui_slot.order, 'random stays the default');
    assert(warnings.length === 1 && /"order" must be "random" or "sequence"/.test(warnings[0]), warnings.join(' | '));
  });

  await test('the page takes "sequence" files in turn, skipping unusable ones', async () => {
    let core = null;
    globalThis.__themeAudioCore = c => { core = c; };
    try { new Function(fs.readFileSync(path.join(ROOT, 'src', 'theme-audio.js'), 'utf8'))(); }
    finally { delete globalThis.__themeAudioCore; }
    assert(core && typeof core.sequencePick === 'function', 'core.sequencePick');
    const files = ['a', 'b', 'c'];
    const play = (usable, times) => {
      const order = [];
      let next;
      for (let i = 0; i < times; i++) {
        const index = usable[core.sequencePick(usable, next)];
        order.push(files[index]);
        next = (index + 1) % files.length;
      }
      return order.join('');
    };
    assert(play([0, 1, 2], 7) === 'abcabca', play([0, 1, 2], 7));
    assert(play([0, 2], 4) === 'acac', play([0, 2], 4));
    assert(core.sequencePick([], 0) === -1, 'none usable');
  });

  // ---------------------------------------------------------------- pack over theme
  await test('a pack replaces the theme\'s entries for the ids it covers, and its music', async () => {
    const theme = {
      sounds: { volume: 0.5, sounds: { ui_tick: { files: ['t.ogg'], volume: 1, rate: [1, 1] }, beast_roar: { files: ['roar.ogg'], volume: 1, rate: [1, 1] }, wood: { files: ['w.ogg'], volume: 1, rate: [1, 1] } } },
      music: { menu: { any: ['theme-menu.m4a'] }, biomes: {} },
    };
    const pack = {
      sounds: { volume: 2, sounds: { ui_tick: { files: ['p.ogg'], volume: 0.5, rate: [1, 1], order: 'sequence' }, 'beast_*': { files: ['b.ogg'], volume: 1, rate: [1, 1] }, denied: false } },
      music: null,
    };
    const out = audioConfig.layer(theme, pack, 'pack:');
    const s = out.sounds.sounds;
    assert(s.ui_tick.files[0] === 'pack:p.ogg' && s.ui_tick.volume === 1 && s.ui_tick.order === 'sequence', 'ui_tick from the pack');
    assert(!s.beast_roar && s['beast_*'].files[0] === 'pack:b.ogg', 'beast_roar covered by beast_*');
    assert(s.wood.files[0] === 'w.ogg' && s.wood.volume === 0.5, 'wood stays the theme\'s');
    assert(s.denied === false && out.sounds.volume === 1, 'false kept, volumes folded in');
    assert(out.music === theme.music, 'no pack music: the theme\'s stays');
    const withMusic = audioConfig.layer(theme, { sounds: null, music: { menu: { any: ['m.m4a'] }, biomes: { forest: { day: ['f.m4a'] } } } }, 'pack:');
    assert(withMusic.music.menu.any[0] === 'pack:m.m4a' && withMusic.music.biomes.forest.day[0] === 'pack:f.m4a', 'pack music replaces');
    assert(withMusic.sounds.sounds.ui_tick.files[0] === 't.ogg', 'theme sounds kept');
    assert(audioConfig.layer(null, null, 'pack:') === null && audioConfig.layer(theme, null, 'pack:') === theme, 'no pack');
  });
}

module.exports = { run };
if (require.main === module) {
  run().then(r => { console.log(`install tests: ${r.passed} passed, ${r.failed} failed`); process.exit(r.failed ? 1 : 0); });
}
