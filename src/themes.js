'use strict';
/* Themes and the folders a look is read from. Only files are read and
   written here; mods.js applies the result. Kept free of Electron so it can be
   checked with plain node.

   The themes folders (paths.js finds them), lowest first:
     bundled   the themes shipped with the app (read-only)
     installed the player's installed themes (userData\themes)
   each one folder per theme, as it was installed:
                 <id>\theme.json, custom.css, palette.json,
                 sounds.json, music.json, assets\..., licences\...
   An installed theme takes the place of a bundled one with the same id
   (the whole folder: none of the bundled theme's files are used).
   Then the mods folder (userData\mods), the player's own layer and overrides:
                 custom.css, palette.json, assets\   on top of any theme
                 active-theme.json                   which theme is on
                 themes\<id>\<same path>             replaces that file of a theme
                 themes\<id>\ (only here)            a theme of its own

   Relative paths below always use "/" and look like the mods folder's
   layout: "custom.css", "assets/...", "themes/<id>/custom.css". A path under
   themes/ is answered by the mods folder first, then by the themes folders
   (installed before bundled); any other path only by the mods folder.

   store = { themes: <themes folder> or [<themes folders>, lowest first],
             over: <mods folder> } (any may be missing on disk). */
const fs = require('fs');
const path = require('path');

const ACTIVE_FILE = 'active-theme.json';
const MANIFEST = 'theme.json';
// Folder names that can be themes. Not "original" (the built-in no-theme
// choice); nothing starting with "_" or "." (work in progress, system files).
const THEME_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const FONT_TYPES = new Set(['.woff', '.woff2', '.ttf', '.otf']);

const isThemeId = id => typeof id === 'string' && THEME_ID.test(id) && id.toLowerCase() !== 'original';
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isFile = p => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// These files are meant to be edited by hand, and some editors start them
// with a byte-order mark that JSON.parse rejects.
function readJson(file) {
  if (!file) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return null; }
}

// ---------------------------------------------------------------- the two folders
const parts = rel => String(rel).split('/').filter(Boolean);
const safeRel = rel => !parts(rel).includes('..');

// Absolute candidates for a relative path, lowest first (the themes folders,
// then the mods folder, which wins).
function roots(store, rel) {
  const p = parts(rel);
  const out = [];
  if (p[0] === 'themes') {
    const dirs = [].concat(store.themes || []).filter(Boolean);
    if (p.length === 1) out.push(...dirs);
    else {
      // Only the top-most themes folder that has this theme answers for it.
      let top = null;
      for (const dir of dirs) if (isDir(path.join(dir, p[1]))) top = dir;
      if (top) out.push(path.join(top, ...p.slice(1)));
    }
  }
  if (store.over) out.push(path.join(store.over, ...p));
  return out;
}

// The file that answers a relative path: the mods folder's, else the
// installed theme's, else the bundled one's.
function resolve(store, rel) {
  if (!safeRel(rel)) return null;
  const candidates = roots(store, rel);
  for (let i = candidates.length - 1; i >= 0; i--) if (isFile(candidates[i])) return candidates[i];
  return null;
}

function names(dir) {
  try { return fs.readdirSync(dir); } catch { return []; }
}

// Every file under a relative folder, from every folder, as
// relative-inside-the-folder -> file. The mods folder's file wins.
function listTree(store, relDir, keep = () => true) {
  const map = new Map();
  const walk = (dir, prefix) => {
    for (const name of names(dir)) {
      const full = path.join(dir, name);
      const rel = prefix + name;
      if (isDir(full)) walk(full, rel + '/');
      else if (keep(rel)) map.set(rel, full);
    }
  };
  if (!safeRel(relDir)) return map;
  for (const root of roots(store, relDir)) walk(root, '');   // mods folder last: it wins
  return map;
}

// ---------------------------------------------------------------- discovery
// theme.json (all fields optional; see docs/making-mods/themes.md):
//   { "id": "arcane", "name": "Arcane Moonlight", "author": "...",
//     "version": "1.2.0" or 3, "description": "...", "format": 1 }
// The folder name is the theme's id; an "id" that differs is only noted.
function themeInfo(store, id) {
  const meta = readJson(resolve(store, `themes/${id}/${MANIFEST}`));
  const info = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
  const text = v => (typeof v === 'string' ? v.trim() : '');
  const version = typeof info.version === 'number' && Number.isFinite(info.version) ? String(info.version) : text(info.version);
  return {
    id,
    name: text(info.name) || id,
    author: text(info.author),
    version,
    description: text(info.description),
    declaredId: text(info.id) || null,
    hasMeta: !!meta,
  };
}

function themeExists(store, id) {
  return isThemeId(id) && roots(store, `themes/${id}`).some(isDir);
}

function listThemes(store) {
  const ids = new Set();
  for (const dir of roots(store, 'themes')) {
    for (const id of names(dir)) if (isThemeId(id) && isDir(path.join(dir, id))) ids.add(id);
  }
  return [...ids]
    .map(id => themeInfo(store, id))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id));
}

// The active theme's id, or null for Original.
//   no saved choice (no file, or not readable)  -> fallback (the default theme)
//                                                  when it is installed, else Original
//   "original"                                  -> null
//   a theme that is not there                   -> null, so removing a theme is safe
function readActive(store, fallback) {
  const data = store.over ? readJson(path.join(store.over, ACTIVE_FILE)) : null;
  const saved = data && typeof data === 'object' && typeof data.theme === 'string' ? data.theme : null;
  if (saved === null) return themeExists(store, fallback) ? fallback : null;
  return themeExists(store, saved) ? saved : null;
}

// Written beside the file first (a name the folder watcher does not count),
// then put in its place, so a write cut off half-way never leaves a broken file.
function replaceFile(file, text) {
  const temp = path.join(path.dirname(file), '.' + path.basename(file) + '.tmp');
  fs.writeFileSync(temp, text);
  try { fs.renameSync(temp, file); }
  catch {                           // held by a virus scanner, say: straight into it instead
    try { fs.rmSync(temp, { force: true }); } catch {}
    fs.writeFileSync(file, text);
  }
}

// Original is written out as "original", so it stays distinct from "never chosen".
function writeActive(overDir, id) {
  const theme = isThemeId(id) ? id : 'original';
  fs.mkdirSync(overDir, { recursive: true });
  replaceFile(path.join(overDir, ACTIVE_FILE), JSON.stringify({ theme }, null, 2) + '\n');
}

// ---------------------------------------------------------------- layering
// Relative folders a look is built from, lowest first: the theme, then the
// player's own files, so the player's custom.css, palette.json and assets win.
function layers(themeId) {
  return themeId ? [`themes/${themeId}/`, ''] : [''];
}

// The palette in force: the top-most layer that has a palette.json.
function paletteFile(store, layerDirs) {
  for (let i = layerDirs.length - 1; i >= 0; i--) {
    const file = resolve(store, layerDirs[i] + 'palette.json');
    if (file) return file;
  }
  return null;
}

// Override path -> file that answers it. keep(rel) picks the files that can
// be served; a later layer replaces an earlier one's file.
function assetMap(store, layerDirs, keep) {
  const map = new Map();
  for (const dir of layerDirs) {
    for (const [rel, file] of listTree(store, dir + 'assets', keep)) map.set(rel, file);
  }
  return map;
}

// Fonts load again when the stylesheet that names them is put back, so they
// switch live. So do files under assets\theme\ : the game never asks for
// /play/theme/..., only a theme's own custom.css does (a logo swapped in with
// content: url(...)), and that stylesheet is put back on every switch.
// Anything else the page already has (the game's title banner, a glyph
// sheet) only changes on a reload.
const LIVE_DIR = 'theme/';
function imagesDiffer(before, after) {
  const live = rel => FONT_TYPES.has(path.extname(rel).toLowerCase()) || rel.toLowerCase().startsWith(LIVE_DIR);
  const pick = map => [...map].filter(([rel]) => !live(rel));
  const a = pick(before);
  const b = pick(after);
  return a.length !== b.length || a.some(([rel, file]) => after.get(rel) !== file);
}

// ---------------------------------------------------------------- change detection
// Which files can change the look or sound. Anything else in these folders
// (READMEs, licences, backups, saved copies of things) is ignored by the
// watcher. rel: a path relative to the folder that changed, with "/".
const RELEVANT_TOP = new Set(['custom.css', 'palette.json', ACTIVE_FILE]);
const THEME_FILES = new Set([MANIFEST, 'custom.css', 'palette.json', 'sounds.json', 'music.json']);
// isDirectory: true for a folder, false for a file, null when not known (a
// watcher event names a path that may already be gone): then a name without
// an extension under assets\ counts, since it may be a folder of assets.
function isRelevant(rel, keepAsset, inThemesFolder = false, isDirectory = null) {
  const p = parts(String(rel).replace(/\\/g, '/'));
  if (!p.length) return true;                      // the folder itself: look again
  if (p.some(name => name.startsWith('.') || name.startsWith('_'))) return false;
  const lower = p.map(name => name.toLowerCase());
  const asset = rest => {
    if (isDirectory === true) return true;
    if (keepAsset(rest.join('/'))) return true;
    return isDirectory === null && !path.extname(rest[rest.length - 1]);
  };
  const themePart = inThemesFolder ? lower : (lower[0] === 'themes' ? lower.slice(1) : null);
  if (themePart) {
    if (themePart.length <= 1) return isDirectory !== false;   // a theme folder appeared or went
    const inside = themePart.slice(1);
    if (inside[0] === 'assets') return inside.length === 1 ? isDirectory !== false : asset(p.slice(p.length - inside.length + 1));
    return inside.length === 1 && isDirectory !== true && THEME_FILES.has(inside[0]);
  }
  if (lower[0] === 'assets') return lower.length === 1 ? isDirectory !== false : asset(p.slice(1));
  if (lower.length === 1) return lower[0] === 'themes' ? isDirectory !== false : (isDirectory !== true && RELEVANT_TOP.has(lower[0]));
  return false;
}

// A cheap fingerprint of every relevant file: path, size and modified time.
// Reading a file (which can update its last-access time) changes nothing here.
function fingerprint(dirs, keepAsset) {
  const out = [];
  const walk = (root, dir, prefix, inThemes) => {
    for (const name of names(dir)) {
      const full = path.join(dir, name);
      const rel = prefix + name;
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.isDirectory()) {
        if (isRelevant(rel, keepAsset, inThemes, true)) { out.push(root + '|' + rel + '/'); walk(root, full, rel + '/', inThemes); }
      } else if (isRelevant(rel, keepAsset, inThemes, false)) {
        out.push(root + '|' + rel + ':' + st.size + ':' + Math.round(st.mtimeMs));
      }
    }
  };
  for (const { dir, themes } of dirs) if (dir) walk(dir, dir, '', !!themes);
  return out.join('\n');
}

module.exports = {
  ACTIVE_FILE, MANIFEST, isThemeId, resolve, listTree, listThemes, themeInfo, themeExists, readActive, writeActive, replaceFile,
  layers, paletteFile, assetMap, imagesDiffer, isRelevant, fingerprint,
};
