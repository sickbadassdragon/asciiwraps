'use strict';
/* Tests for the docs and examples. Every relative link and #anchor in
   README.md, docs/ and examples/ points at something that is there (GitHub's
   anchor rules); every example loads with the app's own parsers (script mods:
   src/scriptmod-format.js, signed with a throw-away key and zipped into a
   temporary .asciimod; themes and sound packs: src/pack-install.js, themes.js,
   sound-packs.js); the JSON and JavaScript shown in docs/making-mods is valid;
   and the sound and biome ids listed there are the app's. Plain node, no
   Electron, no network. Run by scripts/check.js. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const format = require('../src/scriptmod-format.js');
const packInstall = require('../src/pack-install.js');
const themes = require('../src/themes.js');
const soundPacks = require('../src/sound-packs.js');
const audio = require('../src/theme-audio-config.js');
const recolor = require('../src/recolor.js');
const catalog = require('../src/audio-catalog.js');
const { signFolder } = require('./mod-signing.js');
const { zipEntries } = require('./zip.js');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; }
  catch (err) { failed++; failures.push(`${name}: ${err && err.message || err}`); }
}
const assert = (ok, msg) => { if (!ok) throw new Error(msg || 'assertion failed'); };

const read = file => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const rel = file => path.relative(ROOT, file).replace(/\\/g, '/');
function markdownFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? markdownFiles(full) : /\.md$/i.test(e.name) ? [full] : [];
  });
}

// ---------------------------------------------------------------- markdown
// The text outside fenced code blocks, and the blocks themselves.
function split(text) {
  const prose = [], blocks = [];
  let block = null;
  text.split('\n').forEach((line, i) => {
    const fence = /^\s*(```+|~~~+)\s*([\w-]*)/.exec(line);
    if (block) {
      if (fence && fence[1].startsWith(block.fence) && !fence[2]) { blocks.push(block); block = null; }
      else block.lines.push(line);
    } else if (fence) block = { fence: fence[1], lang: fence[2], line: i + 1, lines: [] };
    else prose.push(line);
  });
  return { prose, blocks };
}

// GitHub's anchor for a heading: the shown text, lower case, punctuation
// dropped, spaces to "-"; a repeat gets -1, -2, ...
function anchors(file) {
  const seen = new Map(), out = new Set();
  const text = read(file);
  for (const line of split(text).prose) {
    const heading = /^ {0,3}#{1,6}\s+(.*?)(\s+#+)?\s*$/.exec(line);
    if (!heading) continue;
    const slug = heading[1]
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
      .replace(/ /g, '-');
    const n = seen.get(slug) || 0;
    seen.set(slug, n + 1);
    out.add(n ? `${slug}-${n}` : slug);
  }
  for (const m of text.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) out.add(m[1]);
  return out;
}

// Link and image targets: [a](b), [a]: b, src="b", href="b".
function targets(file) {
  const prose = split(read(file)).prose.join('\n').replace(/`[^`\n]*`/g, '``');
  return [
    ...[...prose.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)].map(m => m[1]),
    ...[...prose.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)/gm)].map(m => m[1]),
    ...[...prose.matchAll(/\b(?:src|href|srcset)="([^"]+)"/g)].map(m => m[1]),
  ];
}

// Each part of the path must exist with the same capitals (GitHub cares).
function existsExactly(full) {
  const inside = path.relative(ROOT, full);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return false;
  let dir = ROOT;
  for (const part of inside.split(path.sep).filter(Boolean)) {
    let names;
    try { names = fs.readdirSync(dir); } catch { return false; }
    if (!names.includes(part)) return false;
    dir = path.join(dir, part);
  }
  return true;
}

function checkLinks(file) {
  const bad = [];
  for (const target of targets(file)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;   // another site
    const [where, anchor] = target.split('#');
    const full = where ? path.resolve(path.dirname(file), decodeURIComponent(where)) : file;
    if (!existsExactly(full)) bad.push(`${target} (no such file)`);
    else if (anchor !== undefined && /\.md$/i.test(full) && !anchors(full).has(anchor)) bad.push(`${target} (no such heading)`);
  }
  assert(!bad.length, 'broken: ' + bad.join(', '));
}

// ---------------------------------------------------------------- examples: script mods
function checkScripts(info) {
  const m = info.manifest;
  const source = name => info.scripts[name].toString('utf8');
  if (m.main) vm.compileFunction(source(m.main), ['asciiwraps'], { filename: m.main });
  for (const name of [m.worker, m.page, m.share && m.share.handler]) if (name) new vm.Script(source(name), { filename: name });
  if (m.pageOff) new vm.Script(m.pageOff, { filename: 'pageOff' });
}

async function checkMod(folder, key, scratch) {
  // Unsigned first: the parser and, for the mods that need no signature, the rule about game code.
  const plain = format.readFolder(folder, [], {});
  checkScripts(plain);
  const needsSignature = plain.manifest.changesGameCode || !!plain.manifest.share;
  assert(!!format.gameCodeProblem(plain) === !!plain.manifest.changesGameCode, 'the game code rule');
  const signed = signFolder(folder, key);
  const entries = [
    { name: format.MANIFEST, data: fs.readFileSync(path.join(folder, format.MANIFEST)) },
    ...Object.entries(signed.info.scripts).map(([name, data]) => ({ name, data })),
    ...(needsSignature ? [{ name: format.SIGNATURE, data: Buffer.from(signed.signature + '\n') }] : []),
  ];
  // Only what an .asciimod may hold is in the folder.
  const extra = fs.readdirSync(folder).filter(n => !entries.some(e => e.name === n));
  assert(!extra.length, 'files the manifest does not name: ' + extra.join(', '));
  const file = path.join(scratch, plain.manifest.id + '.asciimod');
  zipEntries(entries, file);
  const info = await format.readPackage(file, [key.publicPem]);
  assert(info.verified === needsSignature && !format.gameCodeProblem(info), 'the package did not load as expected');
}

// ---------------------------------------------------------------- examples: themes and sound packs
async function checkLook(folder, scratch) {
  const plan = await packInstall.inspect(folder);
  assert(plan.id === path.basename(folder), `its id is ${plan.id}`);
  const parent = fs.mkdtempSync(path.join(scratch, plan.kind + '-'));
  const done = await packInstall.install(plan, parent);
  const said = [...plan.warnings, ...done.warnings, ...done.skipped.map(s => `${s.name}: ${s.why}`)];
  assert(!said.length, said.join('; '));
  if (plan.kind === 'theme') {
    assert(themes.listThemes({ themes: [parent] }).some(t => t.id === plan.id), 'the app does not list the theme');
  } else {
    assert(soundPacks.listPacks(parent).some(p => p.id === plan.id), 'the app does not list the pack');
    assert(soundPacks.audioFiles(parent, plan.id, 'sounds').size > 0, 'the pack has no sounds');
  }
}

// ---------------------------------------------------------------- the code shown in the docs
function checkBlock(block, file) {
  const text = block.lines.join('\n');
  if (block.lang === 'js') {
    new vm.Script(`(async function () {\n${text}\n})`, { filename: `${rel(file)}:${block.line}` });
    return;
  }
  const value = JSON.parse(text);
  const warnings = [];
  const warn = w => warnings.push(w);
  if (Array.isArray(value)) format.validatePatches(value, 'patches.json');
  else if (value.sounds) audio.normalizeSounds(value, warn);
  else if (value.menu || value.biomes || value.indoors || value.underworld || value.gap) {
    // The short examples name tracks only for what they show.
    audio.normalizeMusic(value, warn);
  } else if (value.panelHue !== undefined || value.colors) recolor.normalizePalette(value, warn);
  else if (value.format !== undefined && (value.main || value.patches || value.page || value.css)) format.validateManifest(value);
  else assert(value.format === 1 && value.id && value.name, 'JSON of a kind this test does not know');
  assert(!warnings.length, warnings.join('; '));
}

async function run() {
  passed = 0; failed = 0; failures.length = 0;
  const docs = [path.join(ROOT, 'README.md'), ...markdownFiles(path.join(ROOT, 'docs')), ...markdownFiles(path.join(ROOT, 'examples'))];
  for (const file of docs) await test(`links in ${rel(file)}`, () => checkLinks(file));

  for (const file of markdownFiles(path.join(ROOT, 'docs', 'making-mods'))) {
    for (const block of split(read(file)).blocks) {
      if (block.lang === 'json' || block.lang === 'js') await test(`${block.lang} at ${rel(file)}:${block.line}`, () => checkBlock(block, file));
    }
  }

  await test('every sound and biome id is listed in sound-packs.md', () => {
    const page = read(path.join(ROOT, 'docs', 'making-mods', 'sound-packs.md'));
    const missing = [...catalog.groups, ...catalog.extra].flatMap(g => g.ids)
      .filter(id => !id.startsWith('spell:') && !page.includes('`' + id + '`'));
    missing.push(...catalog.biomes.filter(b => !page.includes(`| \`${b.id}\` | ${b.label} |`)).map(b => b.id));
    assert(!missing.length, 'missing: ' + missing.join(', '));
  });

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'asciiwraps-docs-'));
  try {
    const pair = crypto.generateKeyPairSync('ed25519');
    const key = {
      privateKey: pair.privateKey,
      publicPem: pair.publicKey.export({ type: 'spki', format: 'pem' }),
    };
    const examples = path.join(ROOT, 'examples');
    const has = (dir, name) => fs.existsSync(path.join(dir, name));
    for (const name of fs.readdirSync(examples)) {
      const folder = path.join(examples, name);
      if (!fs.statSync(folder).isDirectory()) continue;
      await test(`example ${name}`, () => {
        if (has(folder, 'manifest.json')) return checkMod(folder, key, scratch);
        assert(has(folder, 'theme.json') || has(folder, 'pack.json'), 'neither a mod, a theme nor a sound pack');
        return checkLook(folder, scratch);
      });
    }
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }

  for (const f of failures) console.log('FAIL docs: ' + f);
  return { passed, failed };
}

module.exports = { run };
if (require.main === module) run().then(r => { console.log(`docs tests: ${r.passed} passed, ${r.failed} failed`); process.exit(r.failed ? 1 : 0); });
