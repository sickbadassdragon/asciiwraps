'use strict';
/* Theme audio settings: reads and checks a theme's (or a sound pack's)
   sounds.json and music.json (described in the mods folder's README.txt and
   docs/making-mods/sound-packs.md), and lays a sound pack over the theme's audio
   (layer). Only files are read here;
   mods.js sends the result to theme-audio.js in the page. Kept free of
   Electron so it can be checked with plain node.

   Nothing here throws on a bad file. A file that is not valid JSON counts as
   missing; a bad field or entry is left out and the rest is used. Every
   problem is reported through warn(message), which mods.js prints once. */
const fs = require('fs');
const path = require('path');
const catalog = require('./audio-catalog.js');

const SOUND_IDS = new Set([...catalog.groups, ...catalog.extra].flatMap(group => group.ids));
const BIOMES = new Set(catalog.biomes.map(biome => biome.id));
const PERIODS = ['dawn', 'day', 'dusk', 'night', 'any'];
const AUDIO_TYPES = new Set(['.ogg', '.mp3', '.wav', '.m4a', '.aac', '.opus', '.flac']);
// A file name relative to assets\theme\sounds\ or \music\ : sub-folders are
// fine, climbing out of the folder is not.
const FILE_NAME = /^[A-Za-z0-9._\-]+(\/[A-Za-z0-9._\-]+)*$/;
// Sound ids and the extra namespaces (note:pluck, spell:impact:fire, ...),
// optionally ending in one * .
const SOUND_KEY = /^[a-z0-9_:\-]+\*?$|^\*$/;
// Played only from inside the game's sound code (the jump on Space, the
// character creator's clicks), never through the function the app wraps.
const UNREACHABLE = new Set(['jump', 'ui_click']);

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);

function readJson(file, warn) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return undefined; }   // no file
  try { return JSON.parse(text.replace(/^﻿/, '')); }
  catch (err) { warn(`${path.basename(file)} is not valid JSON, so it is ignored: ${err.message}`); return null; }
}

function fileName(value, where, warn) {
  if (typeof value === 'string' && FILE_NAME.test(value) && !value.split('/').includes('..')
    && AUDIO_TYPES.has(path.extname(value).toLowerCase())) return value;
  warn(`${where}: "${String(value)}" is not an audio file name (ogg, mp3, wav, m4a, aac, opus or flac, inside the folder); left out`);
  return null;
}

// A volume multiplier: 0 to 4.
function volume(value, where, warn, fallback = 1) {
  if (value === undefined) return fallback;
  if (finite(value) && value >= 0 && value <= 4) return value;
  warn(`${where}: volume must be a number from 0 to 4; using ${fallback}`);
  return fallback;
}

// A number or a [min, max] pair within limits, returned as [min, max].
function range(value, where, warn, low, high, fallback) {
  if (finite(value) && value >= low && value <= high) return [value, value];
  if (Array.isArray(value) && value.length === 2 && value.every(v => finite(v) && v >= low && v <= high) && value[0] <= value[1]) {
    return [value[0], value[1]];
  }
  warn(`${where}: must be a number or [min, max] from ${low} to ${high}; using ${JSON.stringify(fallback)}`);
  return fallback;
}

function unknownFields(object, known, where, warn) {
  for (const key of Object.keys(object)) if (!known.includes(key)) warn(`${where}: unknown field "${key}" ignored`);
}

// ---------------------------------------------------------------- sounds.json
function knownKey(key) {
  if (!key.endsWith('*')) return SOUND_IDS.has(key);
  const prefix = key.slice(0, -1);
  return [...SOUND_IDS].some(id => id.startsWith(prefix));
}

function soundEntry(value, key, warn) {
  const where = `sounds.json "${key}"`;
  if (value === false || value === null) return false;
  if (typeof value === 'string') {
    const file = fileName(value, where, warn);
    return file ? { files: [file], volume: 1, rate: [1, 1] } : undefined;
  }
  if (!isObject(value)) { warn(`${where}: must be a file name, an object or false; left out`); return undefined; }
  unknownFields(value, ['file', 'files', 'volume', 'rate', 'order'], where, warn);
  let list = [];
  if (value.files !== undefined) {
    if (Array.isArray(value.files)) list = value.files;
    else warn(`${where}: "files" must be a list`);
  }
  if (value.file !== undefined) list = [value.file, ...list];
  const files = [...new Set(list.map(item => fileName(item, where, warn)).filter(Boolean))];
  if (!files.length) { warn(`${where}: no usable file; the game's own sound stays`); return undefined; }
  const entry = {
    files,
    volume: volume(value.volume, where, warn),
    rate: value.rate === undefined ? [1, 1] : range(value.rate, where + ' rate', warn, 0.25, 4, [1, 1]),
  };
  if (order(value.order, where, warn) === 'sequence') entry.order = 'sequence';
  return entry;
}

// How the files of one entry take turns: "random" (the default: any file but
// the one just played) or "sequence" (the listed order, round and round).
const ORDERS = ['random', 'sequence'];
function order(value, where, warn) {
  if (value === undefined) return 'random';
  if (ORDERS.includes(value)) return value;
  warn(`${where}: "order" must be "random" or "sequence"; using "random"`);
  return 'random';
}

function normalizeSounds(raw, warn) {
  if (!isObject(raw)) { warn('sounds.json must be an object like { "sounds": { ... } }; ignored'); return null; }
  unknownFields(raw, ['version', 'volume', 'sounds'], 'sounds.json', warn);
  const sounds = {};
  if (raw.sounds !== undefined && !isObject(raw.sounds)) warn('sounds.json: "sounds" must be an object; ignored');
  for (const [key, value] of Object.entries(isObject(raw.sounds) ? raw.sounds : {})) {
    if (!SOUND_KEY.test(key)) { warn(`sounds.json: "${key}" is not a sound id (lower-case letters, digits, _ : - and an optional * at the end); left out`); continue; }
    if (!knownKey(key)) warn(`sounds.json: "${key}" is not a sound the game is known to play; kept in case it does`);
    if (UNREACHABLE.has(key)) warn(`sounds.json: the game plays "${key}" without going through its sound function, so the app cannot replace it`);
    const entry = soundEntry(value, key, warn);
    if (entry !== undefined) sounds[key] = entry;
  }
  return { volume: volume(raw.volume, 'sounds.json', warn), sounds };
}

// ---------------------------------------------------------------- music.json
// A slot: a list of files, or tracks by time of day. Always returned as an
// object { dawn?, day?, dusk?, night?, any? } of non-empty lists, or null.
function slot(value, where, warn) {
  if (value === undefined || value === null) return null;
  const list = items => {
    const array = typeof items === 'string' ? [items] : Array.isArray(items) ? items : null;
    if (!array) { warn(`${where}: must be a list of file names`); return []; }
    return [...new Set(array.map(item => fileName(item, where, warn)).filter(Boolean))];
  };
  if (typeof value === 'string' || Array.isArray(value)) {
    const any = list(value);
    return any.length ? { any } : null;
  }
  if (!isObject(value)) { warn(`${where}: must be a list of file names or an object by time of day; left out`); return null; }
  unknownFields(value, PERIODS, where, warn);
  const out = {};
  for (const period of PERIODS) {
    if (value[period] === undefined) continue;
    const files = list(value[period]);
    if (files.length) out[period] = files;
  }
  return Object.keys(out).length ? out : null;
}

// The underworld section. The game client (Dec 2026) has no underworld id,
// depth or flag of its own, so the theme says which zones count, by zone id
// or by the zone name the HUD shows: "zones" for any layer, "deepestZones"
// for the bottom one. Without patterns the section never applies.
function patterns(value, where, warn) {
  if (value === undefined) return [];
  const array = typeof value === 'string' ? [value] : Array.isArray(value) ? value : null;
  if (!array) { warn(`${where}: must be a list of zone id or name patterns`); return []; }
  return array.filter(p => {
    const ok = typeof p === 'string' && p.trim() && p.length <= 200 && p !== '*';
    if (!ok) warn(`${where}: "${String(p)}" is not a usable pattern (text, * for any characters, not * alone); left out`);
    return ok;
  });
}
function underworld(value, warn) {
  if (value === undefined || value === null) return null;
  const where = 'music.json "underworld"';
  if (!isObject(value)) { warn(`${where}: must be an object; ignored`); return null; }
  unknownFields(value, ['zones', 'deepestZones', 'tracks', 'deepest', 'pvp'], where, warn);
  const out = {
    zones: patterns(value.zones, where + ' zones', warn),
    deepestZones: patterns(value.deepestZones, where + ' deepestZones', warn),
    tracks: slot(value.tracks, where + ' tracks', warn),
    deepest: slot(value.deepest, where + ' deepest', warn),
    pvp: slot(value.pvp, where + ' pvp', warn),
  };
  if (!out.zones.length && !out.deepestZones.length) {
    warn(`${where}: no "zones" patterns, so it never applies (the game does not mark underworld zones itself; name them by zone id or name)`);
  }
  return out;
}

// The "sea" and "indoors" rules (theme-audio.js seaWanted, holdStep): music
// for where the player actually is, read from their surroundings once a
// second, rather than from the region's biome.
const SEA_DEFAULTS = { enter: 0.7, leave: 0.4, hold: 6, sailing: true, swimming: true, island: 'fallback' };
const INDOORS_HOLD = 4;
function bounded(value, where, warn, low, high, fallback, unit = '') {
  if (value === undefined) return fallback;
  if (finite(value) && value >= low && value <= high) return value;
  warn(`${where}: must be a number from ${low} to ${high}${unit}; using ${fallback}`);
  return fallback;
}
function flag(value, where, warn, fallback) {
  if (value === undefined) return fallback;
  if (typeof value === 'boolean') return value;
  warn(`${where}: must be true or false; using ${fallback}`);
  return fallback;
}
function seaRule(value, biomes, warn) {
  if (value === undefined || value === null) return null;
  const where = 'music.json "sea"';
  if (!isObject(value)) { warn(`${where}: must be an object like { "use": "ocean" }; ignored`); return null; }
  unknownFields(value, ['use', 'tracks', 'enter', 'leave', 'hold', 'sailing', 'swimming', 'island'], where, warn);
  const D = SEA_DEFAULTS;
  const rule = {
    use: null,
    tracks: slot(value.tracks, where + ' tracks', warn),
    enter: bounded(value.enter, where + ' enter', warn, 0, 1, D.enter),
    leave: bounded(value.leave, where + ' leave', warn, 0, 1, D.leave),
    hold: bounded(value.hold, where + ' hold', warn, 0, 120, D.hold, ' seconds'),
    sailing: flag(value.sailing, where + ' sailing', warn, D.sailing),
    swimming: flag(value.swimming, where + ' swimming', warn, D.swimming),
    island: D.island,
  };
  if (rule.leave >= rule.enter) {
    warn(`${where}: "leave" must be below "enter"; using ${D.enter} and ${D.leave}`);
    rule.enter = D.enter; rule.leave = D.leave;
  }
  if (value.use !== undefined) {
    if (typeof value.use !== 'string' || !value.use) warn(`${where}: "use" must be a biome id, such as "ocean"; ignored`);
    else {
      rule.use = value.use;
      if (rule.tracks) warn(`${where}: both "tracks" and "use" given; "tracks" is used`);
      else if (!biomes[value.use]) warn(`${where}: "use" names "${value.use}", which has no tracks under "biomes"`);
    }
  }
  if (value.island !== undefined) {
    const island = value.island;
    if (typeof island !== 'string' || !island) warn(`${where}: "island" must be "fallback", "ocean" or a biome id; using "${D.island}"`);
    else {
      rule.island = island;
      if (island !== 'fallback' && !biomes[island]) warn(`${where}: "island" names "${island}", which has no tracks under "biomes"; "fallback" plays there`);
    }
  }
  if (!rule.tracks && !(rule.use && biomes[rule.use])) {
    warn(`${where}: nothing to play (no "tracks", and "use" names no biome with tracks), so it is not used`);
    return null;
  }
  return rule;
}
function indoorsRule(value, warn) {
  if (value === undefined || value === null) return null;
  const where = 'music.json "indoors"';
  if (typeof value === 'string' || Array.isArray(value)) value = { tracks: value };
  if (!isObject(value)) { warn(`${where}: must be an object like { "tracks": ["hearth.m4a"] }; ignored`); return null; }
  unknownFields(value, ['tracks', 'hold'], where, warn);
  const rule = {
    tracks: slot(value.tracks, where + ' tracks', warn),
    hold: bounded(value.hold, where + ' hold', warn, 0, 120, INDOORS_HOLD, ' seconds'),
  };
  if (!rule.tracks) { warn(`${where}: no "tracks", so it is not used`); return null; }
  return rule;
}

function normalizeMusic(raw, warn) {
  if (!isObject(raw)) { warn('music.json must be an object; ignored'); return null; }
  const SLOTS = ['menu', 'fallback', 'town', 'boss', 'pvp'];
  unknownFields(raw, ['version', 'volume', 'mode', 'gap', 'fade', 'biomes', 'underworld', 'sea', 'indoors', ...SLOTS], 'music.json', warn);
  let mode = 'continuous';
  if (raw.mode !== undefined) {
    if (raw.mode === 'continuous' || raw.mode === 'game') mode = raw.mode;
    else warn('music.json: "mode" must be "continuous" or "game"; using "continuous"');
  }
  const fade = { in: 4, out: 3 };
  if (raw.fade !== undefined) {
    if (isObject(raw.fade)) {
      unknownFields(raw.fade, ['in', 'out'], 'music.json fade', warn);
      for (const side of ['in', 'out']) {
        if (raw.fade[side] === undefined) continue;
        if (finite(raw.fade[side]) && raw.fade[side] >= 0 && raw.fade[side] <= 60) fade[side] = raw.fade[side];
        else warn(`music.json fade.${side}: must be 0 to 60 seconds; using ${fade[side]}`);
      }
    } else if (finite(raw.fade) && raw.fade >= 0 && raw.fade <= 60) {
      fade.in = fade.out = raw.fade;
    } else warn('music.json: "fade" must be { "in": seconds, "out": seconds }; using the default');
  }
  const out = {
    volume: volume(raw.volume, 'music.json', warn),
    mode,
    gap: raw.gap === undefined ? [20, 60] : range(raw.gap, 'music.json gap', warn, 0, 3600, [20, 60]),
    fade,
    biomes: {},
  };
  for (const name of SLOTS) out[name] = slot(raw[name], `music.json "${name}"`, warn);
  out.underworld = underworld(raw.underworld, warn);
  if (raw.biomes !== undefined && !isObject(raw.biomes)) warn('music.json: "biomes" must be an object; ignored');
  for (const [biome, value] of Object.entries(isObject(raw.biomes) ? raw.biomes : {})) {
    if (!BIOMES.has(biome)) warn(`music.json: "${biome}" is not a biome the game is known to have; kept in case it does`);
    const tracks = slot(value, `music.json biome "${biome}"`, warn);
    if (tracks) out.biomes[biome] = tracks;
  }
  out.sea = seaRule(raw.sea, out.biomes, warn);
  out.indoors = indoorsRule(raw.indoors, warn);
  return out;
}

// ---------------------------------------------------------------- one theme
// The active theme's audio, or null when it has neither file. Only the
// theme's own files are read (there is no personal layer for audio yet).
// fileFor(name) gives the file that answers the theme's sounds.json or
// music.json (the override folder's copy, else the built-in one), or null.
function load(fileFor, warn) {
  if (typeof fileFor !== 'function') return null;
  const read = name => { const file = fileFor(name); return file ? readJson(file, warn) : undefined; };
  const soundsRaw = read('sounds.json');
  const musicRaw = read('music.json');
  const sounds = soundsRaw === undefined || soundsRaw === null ? null : normalizeSounds(soundsRaw, warn);
  const music = musicRaw === undefined || musicRaw === null ? null : normalizeMusic(musicRaw, warn);
  return sounds || music ? { sounds, music } : null;
}

// Every file name a configuration refers to, by folder.
function referencedFiles(config) {
  const sounds = new Set();
  const music = new Set();
  for (const entry of Object.values(config?.sounds?.sounds || {})) if (entry) entry.files.forEach(f => sounds.add(f));
  const m = config?.music;
  if (m) {
    const u = m.underworld || {};
    for (const s of [m.menu, m.fallback, m.town, m.boss, m.pvp, u.tracks, u.deepest, u.pvp, m.sea && m.sea.tracks, m.indoors && m.indoors.tracks, ...Object.values(m.biomes)]) {
      for (const files of Object.values(s || {})) files.forEach(f => music.add(f));
    }
  }
  return { sounds: [...sounds], music: [...music] };
}

// ---------------------------------------------------------------- sound pack over a theme
// Whether every id that sound key a matches is also matched by key b
// ("beast_roar" and "beast_r*" are covered by "beast_*"; everything by "*").
function covers(b, a) {
  if (b === a) return true;
  if (!b.endsWith('*')) return false;
  const prefix = b.slice(0, -1);
  return a.startsWith(prefix);
}

// A music configuration with every file name passed through rename.
function renameMusic(music, rename) {
  if (!music) return null;
  const slotOf = s => (s ? Object.fromEntries(Object.entries(s).map(([period, files]) => [period, files.map(rename)])) : s);
  const out = { ...music, biomes: {} };
  for (const name of ['menu', 'fallback', 'town', 'boss', 'pvp']) out[name] = slotOf(music[name]);
  for (const [biome, s] of Object.entries(music.biomes || {})) out.biomes[biome] = slotOf(s);
  if (music.underworld) out.underworld = { ...music.underworld, tracks: slotOf(music.underworld.tracks), deepest: slotOf(music.underworld.deepest), pvp: slotOf(music.underworld.pvp) };
  if (music.sea) out.sea = { ...music.sea, tracks: slotOf(music.sea.tracks) };
  if (music.indoors) out.indoors = { ...music.indoors, tracks: slotOf(music.indoors.tracks) };
  return out;
}

// The audio the page gets when a sound pack is on: the pack's sounds.json
// entries replace the theme's for every id they cover, and the pack's
// music.json, when it has one, replaces the theme's music. Each side's
// overall "volume" is folded into its own entries. The pack's file names
// get prefix, so the page asks for them where the pack's files are served.
// theme and pack: results of load(), either may be null.
function layer(theme, pack, prefix) {
  if (!pack) return theme;
  const sounds = {};
  const scaled = (entry, v, rename) => (entry ? { ...entry, files: entry.files.map(rename), volume: (entry.volume ?? 1) * v } : entry);
  const packKeys = Object.keys(pack.sounds?.sounds || {});
  if (theme && theme.sounds) {
    const v = theme.sounds.volume ?? 1;
    for (const [key, entry] of Object.entries(theme.sounds.sounds)) {
      if (!packKeys.some(k => covers(k, key))) sounds[key] = scaled(entry, v, f => f);
    }
  }
  if (pack.sounds) {
    const v = pack.sounds.volume ?? 1;
    for (const [key, entry] of Object.entries(pack.sounds.sounds)) sounds[key] = scaled(entry, v, f => prefix + f);
  }
  const anySounds = !!(theme && theme.sounds) || !!pack.sounds;
  const music = pack.music ? renameMusic(pack.music, f => prefix + f) : (theme && theme.music) || null;
  if (!anySounds && !music) return null;
  return { sounds: anySounds ? { volume: 1, sounds } : null, music };
}

module.exports = { load, normalizeSounds, normalizeMusic, referencedFiles, layer, covers, SOUND_IDS, BIOMES, AUDIO_TYPES, SEA_DEFAULTS, INDOORS_HOLD };
