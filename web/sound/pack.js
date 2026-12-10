// The .asciisound format: pack.json, sounds.json and the audio files, written
// and read without any DOM, so it can be checked from node as well.
//
//   pack.json     {"format":1,"id","name","author","version","description","license"}
//   sounds.json   {"volume", "sounds": {id: false | "file" | {file|files, volume, rate, order}}}
//   music.json    optional; kept as it was imported
//   assets/theme/sounds/<files>, assets/theme/music/<files>

export const SOUNDS_DIR = 'assets/theme/sounds/';
export const MUSIC_DIR = 'assets/theme/music/';
export const AUDIO_TYPES = ['.ogg', '.mp3', '.wav', '.m4a', '.aac', '.opus', '.flac'];
// The same rules as the desktop app (src/theme-audio-config.js).
export const FILE_NAME = /^[A-Za-z0-9._\-]+(\/[A-Za-z0-9._\-]+)*$/;
export const SOUND_KEY = /^[a-z0-9_:\-]+\*?$|^\*$/;
export const PACK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const LIMITS = { volume: [0, 4], rate: [0.25, 4] };
export const BIG_EFFECT = 2 * 1024 * 1024;

export const extOf = name => { const m = /\.[^./]+$/.exec(name); return m ? m[0].toLowerCase() : ''; };
export const isAudioName = name => AUDIO_TYPES.includes(extOf(name));
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = v => typeof v === 'number' && Number.isFinite(v);
const round = v => Math.round(v * 1000) / 1000;

// A file name the app accepts: the last part of a path, other characters
// replaced by "_". Returns '' when nothing usable is left.
export function cleanFileName(name) {
  const base = String(name).split(/[\\/]/).pop();
  const ext = extOf(base);
  let stem = base.slice(0, base.length - ext.length).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[._]+|[._]+$/g, '');
  if (!stem) stem = 'sound';
  return stem + ext;
}

// A name not in `taken` (a Set of lower-case names): a.ogg, a_2.ogg, a_3.ogg...
export function uniqueName(name, taken) {
  if (!taken.has(name.toLowerCase())) return name;
  const ext = extOf(name), stem = name.slice(0, name.length - ext.length);
  for (let n = 2; ; n++) {
    const next = `${stem}_${n}${ext}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

export function checkPackInfo(info) {
  const problems = [];
  if (!info.id) problems.push('The pack needs an id.');
  else if (!PACK_ID.test(info.id)) problems.push('The id may use letters, digits, ".", "_" and "-", and must start with a letter or digit.');
  if (!String(info.name || '').trim()) problems.push('The pack needs a name.');
  return problems;
}

export function packJson(info) {
  const version = Number.isInteger(+info.version) && +info.version > 0 ? +info.version : 1;
  return {
    format: 1,
    id: info.id,
    name: String(info.name || '').trim(),
    author: String(info.author || '').trim(),
    version,
    description: String(info.description || '').trim(),
    license: String(info.license || '').trim(),
  };
}

// ---------------------------------------------------------------- entries
// An event in the editor: { mode: 'game' | 'replace' | 'silent', clips: [library id],
// volume, rate: [min, max], order: 'random' | 'sequence' }. Clips stay when
// the mode goes back to 'game', so switching back and forth loses nothing.
export function newEntry() {
  return { mode: 'game', clips: [], volume: 1, rate: [1, 1], order: 'random' };
}

// The sounds.json value for one entry, or undefined when the game's own
// sound stays. nameOf(libraryId) gives the clip's file name, or null.
export function entryJson(entry, nameOf) {
  if (!entry || entry.mode === 'game') return undefined;
  if (entry.mode === 'silent') return false;
  const files = [...new Set(entry.clips.map(nameOf).filter(Boolean))];
  if (!files.length) return undefined;
  const out = files.length === 1 ? { file: files[0] } : { files };
  if (files.length > 1 && entry.order === 'sequence') out.order = 'sequence';
  if (round(entry.volume) !== 1) out.volume = round(entry.volume);
  const [lo, hi] = entry.rate.map(round);
  if (lo !== 1 || hi !== 1) out.rate = lo === hi ? lo : [lo, hi];
  return Object.keys(out).length === 1 && out.file ? out.file : out;
}

export function soundsJson(state, nameOf) {
  const sounds = {};
  for (const key of Object.keys(state.events).sort()) {
    const value = entryJson(state.events[key], nameOf);
    if (value !== undefined) sounds[key] = value;
  }
  return { volume: round(state.volume), sounds };
}

// A number or a [min, max] pair within limits, as [min, max]; null if not.
function readRange(value, [low, high]) {
  if (finite(value) && value >= low && value <= high) return [value, value];
  if (Array.isArray(value) && value.length === 2 && value.every(v => finite(v) && v >= low && v <= high) && value[0] <= value[1]) return [value[0], value[1]];
  return null;
}

// Reads a sounds.json object into editor entries. clipFor(fileName) gives a
// library id for a file name, or null when the file is not in the pack.
// Returns { volume, events, warnings }.
export function readSoundsJson(raw, clipFor) {
  const warnings = [];
  const events = {};
  if (!isObject(raw)) return { volume: 1, events, warnings: ['sounds.json is not an object; nothing read from it.'] };
  let volume = 1;
  if (raw.volume !== undefined) {
    if (finite(raw.volume) && raw.volume >= 0 && raw.volume <= 4) volume = raw.volume;
    else warnings.push('sounds.json: the pack volume must be 0 to 4; using 1.');
  }
  for (const [key, value] of Object.entries(isObject(raw.sounds) ? raw.sounds : {})) {
    if (!SOUND_KEY.test(key)) { warnings.push(`"${key}" is not a sound id; left out.`); continue; }
    const entry = newEntry();
    if (value === false || value === null) { entry.mode = 'silent'; events[key] = entry; continue; }
    let list = [];
    if (typeof value === 'string') list = [value];
    else if (isObject(value)) {
      if (Array.isArray(value.files)) list = value.files.slice();
      if (value.file !== undefined) list.unshift(value.file);
      if (value.volume !== undefined) {
        if (finite(value.volume) && value.volume >= 0 && value.volume <= 4) entry.volume = value.volume;
        else warnings.push(`"${key}": volume must be 0 to 4; using 1.`);
      }
      if (value.rate !== undefined) {
        const rate = readRange(value.rate, LIMITS.rate);
        if (rate) entry.rate = rate;
        else warnings.push(`"${key}": pitch must be a number or [min, max] from 0.25 to 4; using 1.`);
      }
      if (value.order === 'sequence') entry.order = 'sequence';
      else if (value.order !== undefined && value.order !== 'random') warnings.push(`"${key}": order must be "random" or "sequence"; using random.`);
      for (const field of Object.keys(value)) {
        if (!['file', 'files', 'volume', 'rate', 'order'].includes(field)) warnings.push(`"${key}": unknown field "${field}" left out.`);
      }
    } else { warnings.push(`"${key}": not a file name, an object or false; left out.`); continue; }
    for (const name of list) {
      if (typeof name !== 'string' || !FILE_NAME.test(name) || !isAudioName(name)) { warnings.push(`"${key}": "${name}" is not an audio file name; left out.`); continue; }
      const id = clipFor(name);
      if (!id) { warnings.push(`"${key}": ${name} is not in the pack; left out.`); continue; }
      if (!entry.clips.includes(id)) entry.clips.push(id);
    }
    if (!entry.clips.length) { warnings.push(`"${key}": no usable file, so the game's sound stays.`); continue; }
    entry.mode = 'replace';
    events[key] = entry;
  }
  return { volume, events, warnings };
}

// ---------------------------------------------------------------- bulk drop
// "ui_tick.ogg", "ui_tick_2.ogg", "UI-Tick (3).wav" -> "ui_tick";
// "spell_impact_fire.ogg" -> "spell:impact:fire". ids: every known id.
const norm = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
export function matchFileToId(fileName, ids) {
  const base = String(fileName).split(/[\\/]/).pop();
  const stem = norm(base.slice(0, base.length - extOf(base).length));
  const byNorm = new Map(ids.map(id => [norm(id), id]));
  if (byNorm.has(stem)) return { id: byNorm.get(stem), n: 0 };
  const m = /^(.*?)_?(\d+)$/.exec(stem);
  if (m && byNorm.has(m[1])) return { id: byNorm.get(m[1]), n: +m[2] };
  return null;
}
