'use strict';
/* The game optimizations: optimizations\<id>\, one folder each, all always
   on. One whose manifest names a "flag" (none does now) would be loaded only
   when the app is started with --<flag>. No Electron here, so the checks and
   tests read them the same way.

   Each folder holds manifest.json (name, description, details, and which of
   its files are used: "patches", "page", "css"), the patches.json that
   scripts/build-optimizations.js makes from its patches.src.js (the source,
   not shipped), and an optional page.js / style.css. The app uses:
     patches   edits to the game's own scripts, applied as they load
               (game-patches.js's engine; game-page.js intercepts them)
     page      a script put into the game page's own world at every load
     css       a stylesheet put into the game page at every load
   Every patch finds its target by exact text and is skipped, with one
   console note, when the game has changed (game-patches.js). */
const fs = require('fs');
const path = require('path');
const { validatePatches } = require('./game-patches.js');

const DIR = path.join(__dirname, '..', 'optimizations');
const ID = /^[a-z0-9][a-z0-9_-]{1,47}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}\.(js|json|css)$/;
const FLAG = /^[a-z][a-z0-9-]{1,31}$/;

// One optimization's folder: { id, name, description, details, offKeys,
// flag: text|null, patches: [...], page: text|null, css: text|null }.
// Throws with what is wrong.
function readOne(dir) {
  const id = path.basename(dir);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8').replace(/^﻿/, ''));
  if (manifest.id !== id) throw new Error(`${id}: its manifest says id "${manifest.id}"`);
  const read = kind => {
    const name = manifest[kind];
    if (name === undefined) return null;
    if (typeof name !== 'string' || !FILE.test(name)) throw new Error(`${id}: "${kind}" must name a file in its folder`);
    return fs.readFileSync(path.join(dir, name), 'utf8');
  };
  const patchesText = read('patches');
  const patches = patchesText === null ? [] : validatePatches(JSON.parse(patchesText), `${id}/${manifest.patches}`);
  const page = read('page');
  const css = read('css');
  if (!patches.length && !page && !css) throw new Error(`${id}: it names no patches, page or css`);
  const offKeys = manifest.offKey === undefined ? [] : [].concat(manifest.offKey);
  if (manifest.flag !== undefined && (typeof manifest.flag !== 'string' || !FLAG.test(manifest.flag))) throw new Error(`${id}: "flag" must be a short lower-case name`);
  return {
    id,
    name: String(manifest.name || id),
    description: String(manifest.description || ''),
    details: String(manifest.details || ''),
    offKeys,
    flag: manifest.flag === undefined ? null : manifest.flag,
    patches,
    page,
    css,
  };
}

// Every optimization, sorted by id. A folder that cannot be read is left out,
// with a line in errors. One with a "flag" is left out unless argv has
// --<flag> (argv null: every one, for the checks and the build).
function load(dir = DIR, errors = [], argv = process.argv) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && ID.test(e.name)).map(e => e.name).sort(); }
  catch (err) { errors.push(`${dir}: ${err.message}`); return []; }
  const out = [];
  for (const id of names) {
    try {
      const one = readOne(path.join(dir, id));
      if (one.flag && argv && !argv.includes('--' + one.flag)) continue;
      out.push(one);
    }
    catch (err) { errors.push(err.message); }
  }
  return out;
}

// Every patch, in the order they are applied: optimizations in id order,
// each one's patches in its own order. Each carries its optimization's id.
const patchesOf = list => list.flatMap(o => o.patches.map(p => ({ ...p, optimization: o.id })));

module.exports = { DIR, load, readOne, patchesOf };
