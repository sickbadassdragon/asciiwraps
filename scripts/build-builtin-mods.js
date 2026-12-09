'use strict';
/* The bundled mods (builtin-mods\<id>\): their generated patches.json and
   their signatures.

     node scripts/build-builtin-mods.js           writes each patches.json from
                                                  its patches.src.js
     node scripts/build-builtin-mods.js --sign    the same, then signs every
                                                  bundled mod (npm run sign-builtin-mods)
     node scripts/build-builtin-mods.js --check   changes nothing; fails when a
                                                  patches.json is not what its
                                                  patches.src.js makes, or a
                                                  signature is missing or does
                                                  not match (run by npm run check)

   Each bundled mod folder holds manifest.json (format 2), patches.src.js
   (readable JS exporting the patch list, with builtin-mods/patch-helpers.js),
   the generated patches.json, optional page.js / style.css, and
   signature.txt. patches.src.js and patch-helpers.js are not shipped
   (package.json build.files); the app reads only what the manifest names.

   --sign uses the same key and code as scripts/sign-mod.js
   (scripts/mod-signing.js: ASCIIWRAPS_MOD_KEY, else
   %USERPROFILE%\.asciiwraps\mod-signing-key.pem).

   --check verifies each signature against the app's own public key
   (src/mod-signing-key.js) only. While the bundled mods are not signed yet
   (development), ASCIIWRAPS_ALLOW_UNSIGNED_BUILTINS=1 turns a missing or
   stale signature into a warning; generated files must still be up to date. */
const fs = require('fs');
const path = require('path');
const format = require('../src/scriptmod-format.js');
const { PUBLIC_KEY_PEM } = require('../src/mod-signing-key.js');

const ROOT = path.join(__dirname, '..', 'builtin-mods');
const SOURCE = 'patches.src.js';
const rel = file => path.relative(path.join(__dirname, '..'), file).replace(/\\/g, '/');

const modDirs = () => {
  let entries = [];
  try { entries = fs.readdirSync(ROOT, { withFileTypes: true }); } catch { return []; }
  return entries.filter(e => e.isDirectory() && format.isModId(e.name)).map(e => path.join(ROOT, e.name)).sort();
};

// The patches.json text a mod's patches.src.js makes, or null without one.
function generated(dir) {
  const src = path.join(dir, SOURCE);
  if (!fs.existsSync(src)) return null;
  delete require.cache[require.resolve(src)];
  const list = require(src);
  const clean = format.validatePatches(list, rel(src));
  return JSON.stringify(clean, null, 2) + '\n';
}

function patchesFile(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, format.MANIFEST), 'utf8'));
  return manifest.patches || null;
}

function generate() {
  const written = [];
  for (const dir of modDirs()) {
    const text = generated(dir);
    if (text === null) continue;
    const name = patchesFile(dir);
    if (!name) throw new Error(`${rel(dir)} has ${SOURCE}, but its manifest names no "patches"`);
    const file = path.join(dir, name);
    let old = null;
    try { old = fs.readFileSync(file, 'utf8'); } catch {}
    if (old !== text) { fs.writeFileSync(file, text); written.push(rel(file)); }
  }
  return written;
}

function sign() {
  const signing = require('./mod-signing.js');
  const key = signing.loadKey();
  const official = format.verifySignature(Buffer.from('x'), format.sign(Buffer.from('x'), key.privateKey), [PUBLIC_KEY_PEM]);
  const out = [];
  for (const dir of modDirs()) {
    const { info, signature } = signing.signFolder(dir, key);
    fs.writeFileSync(path.join(dir, format.SIGNATURE), signature + '\n');
    out.push(`${info.manifest.id} ${info.manifest.version}`);
  }
  return { signed: out, official };
}

// { problems: [...], warnings: [...] }
function check({ allowUnsigned = process.env.ASCIIWRAPS_ALLOW_UNSIGNED_BUILTINS === '1' } = {}) {
  const problems = [];
  const warnings = [];
  const patchIds = new Map();
  for (const dir of modDirs()) {
    const where = rel(dir);
    let info;
    try {
      const text = generated(dir);
      const name = patchesFile(dir);
      if (text !== null) {
        if (!name) problems.push(`${where} has ${SOURCE}, but its manifest names no "patches"`);
        else {
          let have = null;
          try { have = fs.readFileSync(path.join(dir, name), 'utf8'); } catch {}
          if (have !== text) problems.push(`${where}/${name} is not what ${SOURCE} makes: run node scripts/build-builtin-mods.js (then npm run sign-builtin-mods)`);
        }
      }
      info = format.readFolder(dir, [PUBLIC_KEY_PEM]);
    } catch (err) {
      problems.push(`${where}: ${err.message}`);
      continue;
    }
    const m = info.manifest;
    if (m.id !== path.basename(dir)) problems.push(`${where}: its manifest says id "${m.id}"`);
    if (m.format !== 2) problems.push(`${where}: a bundled mod's manifest must be format 2`);
    for (const p of info.patches || []) {
      if (patchIds.has(p.id)) problems.push(`${where}: patch id "${p.id}" is also used by ${patchIds.get(p.id)}`);
      patchIds.set(p.id, m.id);
    }
    if (!info.verified) {
      const why = info.signed
        ? `${where}: signature.txt does not match its files (or was made with another key than the app's): run npm run sign-builtin-mods`
        : `${where}: signature.txt is missing: run npm run sign-builtin-mods`;
      (allowUnsigned ? warnings : problems).push(why);
    }
  }
  return { problems, warnings, mods: modDirs().length };
}

module.exports = { generate, sign, check, ROOT };

if (require.main === module) {
  const args = new Set(process.argv.slice(2));
  try {
    if (args.has('--check')) {
      const { problems, warnings, mods } = check();
      for (const w of warnings) console.warn('build-builtin-mods: warning (ASCIIWRAPS_ALLOW_UNSIGNED_BUILTINS=1): ' + w);
      for (const p of problems) console.error('build-builtin-mods: ' + p);
      if (problems.length) process.exit(1);
      console.log(`build-builtin-mods: ${mods} bundled mod(s) up to date${warnings.length ? ' (unsigned allowed)' : ' and signed'}`);
    } else {
      const written = generate();
      for (const f of written) console.log('build-builtin-mods: wrote ' + f);
      if (!written.length) console.log('build-builtin-mods: every patches.json is up to date');
      if (args.has('--sign')) {
        const { signed, official } = sign();
        for (const s of signed) console.log('build-builtin-mods: signed ' + s);
        console.log(official
          ? 'build-builtin-mods: signed with the official key (src/mod-signing-key.js)'
          : 'build-builtin-mods: NOT signed with the official key: these verify only where that key is trusted (a test key, run from source)');
      }
    }
  } catch (err) {
    console.error('build-builtin-mods: ' + (err instanceof format.ModError ? err.message : err && err.stack || err));
    process.exit(1);
  }
}
