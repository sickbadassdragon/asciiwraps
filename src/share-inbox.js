'use strict';
/* The share inbox: what the player accepted from share links
   (share-receive.js) and the mod has not taken yet. One small file,
   userData\share-inbox.json:
     { format: 1, mods: { <id>: [{ from?, d, at }] } }
   written whole to a temporary file and renamed, so it is never half
   written. At most CAP items wait per mod: one more is refused, not swapped
   for the oldest. A mod takes its items (take) when it runs and listens
   (asciiwraps.share.onReceive); they leave the file then. Kept free of
   Electron for scripts/share-link-tests.js. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const shareLink = require('./share-link.js');

const CAP = 50;

function create({ file, cap = CAP, log = () => {} }) {
  let mods = null;                  // id -> [{ from?, d, at }]
  function load() {
    if (mods) return mods;
    mods = new Map();
    let saved = null;
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err) { if (err.code !== 'ENOENT') log(`share inbox: ${path.basename(file)} not read: ${err.message}`); }
    if (saved && saved.format === 1 && saved.mods && typeof saved.mods === 'object') {
      for (const [id, list] of Object.entries(saved.mods)) {
        if (!shareLink.isModId(id) || !Array.isArray(list)) continue;
        const items = list.filter(x => x && typeof x === 'object' && x.d && typeof x.d === 'object' && !Array.isArray(x.d)
          && (x.from === undefined || shareLink.isFrom(x.from))).slice(0, cap)
          .map(x => ({ ...(x.from ? { from: x.from } : {}), d: x.d, at: typeof x.at === 'string' ? x.at.slice(0, 40) : '' }));
        if (items.length) mods.set(id, items);
      }
    }
    return mods;
  }
  function save() {
    const out = { format: 1, mods: Object.fromEntries([...mods].filter(([, l]) => l.length)) };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const temp = file + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
      fs.writeFileSync(temp, JSON.stringify(out, null, 2));
      fs.renameSync(temp, file);
      return true;
    } catch (err) {
      log(`share inbox: could not save: ${err.message}`);
      return false;
    }
  }
  // { ok: true } or { ok: false, full: true } or { ok: false, error }.
  function add(id, { from, d }) {
    if (!shareLink.isModId(id)) return { ok: false, error: 'bad id' };
    const list = load().get(id) || [];
    if (list.length >= cap) return { ok: false, full: true };
    list.push({ ...(from ? { from } : {}), d, at: new Date().toISOString() });
    mods.set(id, list);
    if (!save()) { list.pop(); return { ok: false, error: 'it could not be saved' }; }
    return { ok: true };
  }
  // Everything waiting for id, oldest first, taken out of the inbox.
  function take(id) {
    const list = load().get(id);
    if (!list || !list.length) return [];
    mods.delete(id);
    if (!save()) { mods.set(id, list); return []; }
    return list.map(x => ({ from: x.from || null, d: x.d }));
  }
  const count = id => (load().get(id) || []).length;
  const ids = () => [...load().keys()];
  function removeMod(id) {
    if (!load().has(id)) return;
    mods.delete(id);
    save();
  }
  return { add, take, count, ids, removeMod, cap };
}

module.exports = { create, CAP };
