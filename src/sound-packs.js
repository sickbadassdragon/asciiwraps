'use strict';
/* Sound packs: the sounds folder (userData\sounds; paths.js finds it), one
   folder per pack, read here; mods.js lays the active one over the theme's
   audio. Kept free of Electron so it can be checked with plain node.

     sounds\<id>\pack.json                  { "format": 1, "id", "name", "author",
                                              "version", "description", "license" }
     sounds\<id>\sounds.json                as a theme's (theme-audio-config.js)
     sounds\<id>\music.json                 optional, as a theme's
     sounds\<id>\assets\theme\sounds\...    the files sounds.json names
     sounds\<id>\assets\theme\music\...     the files music.json names

   See docs/sound-pack-format.md. */
const fs = require('fs');
const path = require('path');

const MANIFEST = 'pack.json';
const AUDIO_FILES = ['sounds.json', 'music.json'];
// The same ids as themes; never "none" (the menu's "no pack") or "original".
const PACK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const RESERVED = new Set(['none', 'original']);
const isPackId = id => typeof id === 'string' && id.length <= 64 && PACK_ID.test(id) && !RESERVED.has(id.toLowerCase());
const FILE_NAME = /^[A-Za-z0-9._\-/]+$/;

const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };
function names(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return null; }
}

// The file of a pack at a relative path ("sounds.json"), or null.
function file(soundsDir, id, rel) {
  if (!soundsDir || !isPackId(id) || String(rel).split(/[\\/]/).includes('..')) return null;
  const full = path.join(soundsDir, id, ...String(rel).split('/'));
  return isFile(full) ? full : null;
}

// A folder is a pack when it has pack.json, sounds.json or music.json.
function packInfo(soundsDir, id) {
  const meta = readJson(path.join(soundsDir, id, MANIFEST));
  const info = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
  const text = v => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
  return {
    id,
    name: text(info.name) || id,
    author: text(info.author),
    version: text(info.version),
    description: text(info.description),
  };
}

function isPack(soundsDir, id) {
  return isPackId(id) && [MANIFEST, ...AUDIO_FILES].some(name => isFile(path.join(soundsDir, id, name)));
}

function listPacks(soundsDir) {
  if (!soundsDir) return [];
  return names(soundsDir)
    .filter(id => isPack(soundsDir, id))
    .map(id => packInfo(soundsDir, id))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

// The audio files a pack has, by folder: name relative to
// assets\theme\sounds\ (or \music\) -> file.
function audioFiles(soundsDir, id, folder) {
  const out = new Map();
  if (!isPackId(id)) return out;
  const walk = (dir, prefix) => {
    for (const name of names(dir)) {
      const full = path.join(dir, name);
      const rel = prefix + name;
      if (isDir(full)) walk(full, rel + '/');
      else if (FILE_NAME.test(rel)) out.set(rel, full);
    }
  };
  walk(path.join(soundsDir, id, 'assets', 'theme', folder), '');
  return out;
}

// ---------------------------------------------------------------- change detection
// Which paths inside the sounds folder can change what plays. rel: relative
// to the sounds folder, with "/" or "\". isDirectory as in themes.isRelevant.
function isRelevant(rel, isDirectory = null) {
  const p = String(rel).replace(/\\/g, '/').split('/').filter(Boolean);
  if (!p.length) return true;
  if (p.some(name => name.startsWith('.') || name.startsWith('_'))) return false;
  if (p.length === 1) return isDirectory !== false;              // a pack folder appeared or went
  const inside = p.slice(1).map(name => name.toLowerCase());
  if (inside.length === 1) return isDirectory !== true && (inside[0] === MANIFEST || AUDIO_FILES.includes(inside[0]));
  if (inside[0] !== 'assets') return false;
  if (inside.length === 2) return isDirectory !== false;
  if (inside[1] !== 'theme') return false;
  if (inside.length === 3) return isDirectory !== false;
  return inside[2] === 'sounds' || inside[2] === 'music';
}

// Path, size and modified time of every relevant file, as themes.fingerprint.
function fingerprint(soundsDir) {
  if (!soundsDir) return '';
  const out = [];
  const walk = (dir, prefix) => {
    for (const name of names(dir)) {
      const full = path.join(dir, name);
      const rel = prefix + name;
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) {
        if (isRelevant(rel, true)) { out.push('sounds|' + rel + '/'); walk(full, rel + '/'); }
      } else if (isRelevant(rel, false)) {
        out.push('sounds|' + rel + ':' + st.size + ':' + Math.round(st.mtimeMs));
      }
    }
  };
  walk(soundsDir, '');
  return out.join('\n');
}

// The sounds folder's README, written when the app makes the folder, and
// shipped in the release (scripts/build.js).
const README = `ASCIILANDS DESKTOP: SOUNDS FOLDER
================================

Sound packs, one folder each (sounds\\<id>\\). Choose one in
Alt > Mods > Sound pack; "None" turns it off. A pack replaces the game's
(and the theme's) sounds for the ids it lists; when it has music.json, its
music replaces the theme's too.

To install a pack, use Alt > Mods > Install theme or sound pack..., or drop
an .asciisound file onto the game window. You can also unzip one here
yourself: the folder needs pack.json and sounds.json (or music.json) at its
top.

Make your own with the sound editor (Alt > Mods > Open sound editor). The
format is described at
https://github.com/sickbadassdragon/asciiwraps/blob/main/docs/sound-pack-format.md

Ctrl+Shift+M opens the app's menu anywhere.
`.replace(/\r?\n/g, '\r\n');

module.exports = { MANIFEST, isPackId, isPack, file, packInfo, listPacks, audioFiles, isRelevant, fingerprint, README };
