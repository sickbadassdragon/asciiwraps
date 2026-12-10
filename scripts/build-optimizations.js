'use strict';
/* The game optimizations (optimizations\<id>\): their generated patches.json.

     node scripts/build-optimizations.js           writes each patches.json from
                                                   its patches.src.js
     node scripts/build-optimizations.js --check   changes nothing; fails when a
                                                   patches.json is not what its
                                                   patches.src.js makes, or an
                                                   optimization cannot be read
                                                   (run by npm run check and the build)

   Each folder holds manifest.json, patches.src.js (readable JS exporting the
   patch list, with optimizations/patch-helpers.js), the generated
   patches.json and an optional page.js / style.css. patches.src.js and
   patch-helpers.js are not shipped (package.json build.files); the app reads
   only what the manifest names (src/optimizations.js). */
const fs = require('fs');
const path = require('path');
const { validatePatches } = require('../src/game-patches.js');
const optimizations = require('../src/optimizations.js');

const ROOT = optimizations.DIR;
const SOURCE = 'patches.src.js';
const rel = file => path.relative(path.join(__dirname, '..'), file).replace(/\\/g, '/');

const dirs = () => {
  let entries = [];
  try { entries = fs.readdirSync(ROOT, { withFileTypes: true }); } catch { return []; }
  return entries.filter(e => e.isDirectory()).map(e => path.join(ROOT, e.name)).sort();
};

// The patches.json text a folder's patches.src.js makes, or null without one.
function generated(dir) {
  const src = path.join(dir, SOURCE);
  if (!fs.existsSync(src)) return null;
  delete require.cache[require.resolve(src)];
  const clean = validatePatches(require(src), rel(src));
  return JSON.stringify(clean, null, 2) + '\n';
}

function patchesFile(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  return manifest.patches || null;
}

function generate() {
  const written = [];
  for (const dir of dirs()) {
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

// { problems: [...], count }
function check() {
  const problems = [];
  const patchIds = new Map();
  for (const dir of dirs()) {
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
          if (have !== text) problems.push(`${where}/${name} is not what ${SOURCE} makes: run node scripts/build-optimizations.js`);
        }
      }
      info = optimizations.readOne(dir);
    } catch (err) {
      problems.push(`${where}: ${err.message}`);
      continue;
    }
    if (info.type !== 'Game Optimization') problems.push(`${where}: type "${info.type}", not "Game Optimization"`);
    for (const p of info.patches) {
      if (patchIds.has(p.id)) problems.push(`${where}: patch id "${p.id}" is also used by ${patchIds.get(p.id)}`);
      patchIds.set(p.id, info.id);
    }
  }
  return { problems, count: dirs().length };
}

module.exports = { generate, check, ROOT };

if (require.main === module) {
  try {
    if (process.argv.includes('--check')) {
      const { problems, count } = check();
      for (const p of problems) console.error('build-optimizations: ' + p);
      if (problems.length) process.exit(1);
      console.log(`build-optimizations: ${count} optimization(s) up to date`);
    } else {
      const written = generate();
      for (const f of written) console.log('build-optimizations: wrote ' + f);
      if (!written.length) console.log('build-optimizations: every patches.json is up to date');
    }
  } catch (err) {
    console.error('build-optimizations: ' + (err && err.stack || err));
    process.exit(1);
  }
}
