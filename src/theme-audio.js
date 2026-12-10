/* Theme sounds and music, page half. Injected by mods.js into the game page's
   own script world only while a theme with sounds.json or music.json, or a
   sound pack (Mods > Sound pack), is active (the isolated world cannot see
   the game's sound objects). A sound pack changes nothing here but the table
   it is given: mods.js lays the pack's entries over the theme's, and names
   the pack's files "pack:<file>" (served under pack.packBase).

   What it reads: the id of each sound the game is about to play (the first
   argument of its public sound functions), the game's read-only music state
   (BrowserlandsMusic.state(): menu or world, region biome, town, fight, time
   of day, how many tracks the game has started, the Music slider), the
   volume settings (master, mute, Effects, Weather) and, only for a theme with
   an "underworld" section, the current zone's id and name (ak_wsState), to
   match against that section's patterns; and, only for a theme that maps a
   "zone:" key, the game's browserlands-zone-transfer event with the zone id,
   to play "zone:change" on arriving in another region; and, only for a theme
   that maps a "build:" key, the game's own state "change" event
   (Browserlands.state.subscribe) for the result of the building action the
   player just took (its kind, success, and whether a door is now open), to
   pick "build:<kind>" over plain "build"; and, only for a theme with a
   "sea" or "indoors" music rule, once a second, the player's surroundings:
   the terrain and water heights at 217 points within 32 m of the player
   (GetTerrainHeightAt, BrowserlandsWaterLevel, the same queries the game's
   own ambience makes), whether the player is aboard a boat or swimming
   (BrowserlandsSailing, akOwnSwim) and whether they stand in an enclosed
   room (BrowserlandsInterior). What it does: plays the
   theme's audio files. Nothing else: no input, no network messages, no game
   state or settings are written.

   Effects: BrowserlandsSfx.play is wrapped. For an id the theme maps, the
   theme's file plays into the game's own Effects bus (so the Effects slider,
   its limiter, master and mute apply) and the previous function is still
   called with volume 0, so the game's other wrappers (the hammer and quill
   gestures) and its "this click already made a sound" flag keep working while
   its synthesis stays silent. "denied" ignores volume, so it is not called
   through. Narrower entry points are wrapped the same way under their own
   keys: note:<voice>, thunder, spell:<phase>:<essence>, spell-cue:<kind>,
   title:blip. Unmapped ids go to the previous function untouched.
   zone:change (and zone:change:combat in a fight with another player) plays
   on arriving in another region; while it is mapped, the game's "ui_ready"
   chime is kept quiet during a crossing and for 2 s after such an arrival
   (it is heard there in play), so only the change-area sound plays.
   "build" with any "build:" key mapped is chosen a microtask later by the
   action behind it: build:toggle_door:open / :close, build:toggle_door,
   build:<kind>, then plain build (see core.buildSound).

   Music: the game's own tracks are answered with a silent clip by mods.js;
   this player follows the game's music state and plays the theme's track for
   where the player is, through its own gain node at the game's Music level.

   window.__themeAudio.set(pack) switches on or updates; .stop() puts every
   wrapped function back exactly as it was and stops all sound. */
(() => {
  'use strict';

  // ---------------------------------------------------------------- pure parts
  // No page access here, so these can be checked with plain node.
  const core = (() => {
    // A time of day without tracks borrows the nearest one, then "any".
    const PERIOD_ORDER = {
      dawn: ['dawn', 'day', 'any'], day: ['day', 'any'],
      dusk: ['dusk', 'night', 'day', 'any'], night: ['night', 'any'],
    };
    // The game plays these as another sound; a theme that maps only the
    // other one gets it for both.
    const ALIASES = { farm_tend: 'farm_plant', pickup: 'hit' };

    // The key that covers an id: the exact key, else the longest "prefix*".
    function matchKey(map, id) {
      if (Object.prototype.hasOwnProperty.call(map, id)) return id;
      let best = null;
      for (const key of Object.keys(map)) {
        if (key.endsWith('*') && id.startsWith(key.slice(0, -1)) && (best === null || key.length > best.length)) best = key;
      }
      return best;
    }
    // The entry for an id, or null for "leave the game's sound".
    function lookup(map, id) {
      if (!map) return null;
      let key = matchKey(map, id);
      if (key === null && ALIASES[id]) key = matchKey(map, ALIASES[id]);
      return key === null || !map[key] ? null : { key, entry: map[key] };
    }
    // An index into a list of n, never the one given as last (when n > 1).
    function pickIndex(n, last, random = Math.random) {
      if (n <= 1) return 0;
      if (!(Number.isInteger(last) && last >= 0 && last < n)) return Math.min(n - 1, Math.floor(random() * n));
      const i = Math.min(n - 2, Math.floor(random() * (n - 1)));
      return i >= last ? i + 1 : i;
    }
    // "order": "sequence": the position in usable (indices into the entry's
    // files, ascending) of the first file at or after the one due next,
    // round and round; -1 when none is usable.
    function sequencePick(usable, next) {
      if (!usable.length) return -1;
      const n = Number.isInteger(next) && next >= 0 ? next : 0;
      const at = usable.findIndex(i => i >= n);
      return at >= 0 ? at : 0;
    }
    const between = ([low, high], random = Math.random) => low + random() * (high - low);

    function periodFiles(slot, period) {
      if (!slot) return [];
      for (const p of PERIOD_ORDER[period] || PERIOD_ORDER.day) if (slot[p] && slot[p].length) return slot[p];
      return [];
    }
    // Which music fits the game's state. null: hold whatever is playing (the
    // game between screens). key names the situation; the time of day only
    // picks the files, so a change of period alone never changes key.
    // music.json's underworld patterns: "*" matches any run of characters,
    // case is ignored, the whole id or name must match.
    function globMatch(pattern, text) {
      if (typeof pattern !== 'string' || typeof text !== 'string' || !text) return false;
      const re = new RegExp('^' + pattern.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i');
      return re.test(text);
    }
    // Whether the player's zone (its id and the name the HUD shows) is in the
    // underworld, and on its deepest layer, by the theme's patterns.
    function placeOf(underworld, zoneId, zoneName) {
      const hit = list => (list || []).some(p => globMatch(p, zoneId) || globMatch(p, zoneName));
      if (!underworld) return { underworld: false, deepest: false };
      const deepest = hit(underworld.deepestZones);
      return { underworld: deepest || hit(underworld.zones), deepest };
    }
    // The tracks of music.json's "sea" rule: its own, else the biome slot it
    // names in "use".
    const seaSlot = music => music.sea ? (music.sea.tracks || (music.sea.use && music.biomes ? music.biomes[music.sea.use] : null) || null) : null;
    // place: { underworld, deepest } from placeOf, and { sea, indoors } from
    // the surroundings (true, false, or null when unknown). Top wins: fight,
    // underworld, indoors, sea, town, the region's biome, fallback.
    function chooseSlot(music, st, place) {
      if (!music || !st) return null;
      const period = st.period || 'day';
      if (st.mode === 'menu') {
        const files = periodFiles(music.menu, period);
        return { key: files.length ? 'menu' : 'none', files, backToBack: true };
      }
      if (st.mode !== 'world') return null;
      const p = place || {};
      const below = !!(p.underworld && music.underworld);
      const u = below ? music.underworld : null;
      // Candidates in order; a missing or empty one is passed over.
      const levels = [];
      if (st.fight === 'player-combat') {
        if (u) levels.push(['underworld-pvp', u.pvp]);
        levels.push(['pvp', music.pvp]);
      } else if (st.fight) levels.push(['boss', music.boss]);
      if (u) {
        if (p.deepest) levels.push(['underworld-deepest', u.deepest]);
        levels.push(['underworld', u.tracks]);
      }
      if (p.indoors === true && music.indoors) levels.push(['indoors', music.indoors.tracks]);
      if (p.sea === true && music.sea) levels.push(['sea', seaSlot(music)]);
      if (st.town) levels.push(['town', music.town]);
      // The underworld replaces the biome lookup. On dry land in a region
      // whose biome is the ocean (an island), the sea rule's "island" says
      // what plays: "ocean" keeps the region's slot, "fallback" or a biome id.
      if (!u && st.biome) {
        const island = p.sea === false && music.sea && st.biome === 'ocean' ? music.sea.island : null;
        if (island && island !== 'ocean') {
          if (island !== 'fallback' && music.biomes && music.biomes[island]) levels.push(['island:' + island, music.biomes[island]]);
        } else if (music.biomes && music.biomes[st.biome]) levels.push(['biome:' + st.biome, music.biomes[st.biome]]);
      }
      levels.push(['fallback', music.fallback]);
      for (const [key, slot] of levels) {
        const files = periodFiles(slot, period);
        if (files.length) return { key, files, backToBack: key === 'boss' || key === 'pvp' || key === 'underworld-pvp' };
      }
      return { key: 'none', files: [], backToBack: false };
    }
    // A shuffled play order that does not start with the track just heard.
    function shuffle(files, last, random = Math.random) {
      const order = files.slice();
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      if (order.length > 1 && order[0] === last) [order[0], order[order.length - 1]] = [order[order.length - 1], order[0]];
      return order;
    }
    // Two slots that resolve to the same tracks (in any order): a change
    // between them lets the track that is playing carry on.
    function sameTracks(a, b) {
      if (!Array.isArray(a) || !Array.isArray(b) || !a.length || !b.length) return false;
      const x = new Set(a), y = new Set(b);
      return x.size === y.size && [...x].every(f => y.has(f));
    }

    // ---- Surroundings: out at sea, indoors (music.json "sea", "indoors").
    // The water around the player: points on rings 4 m apart out to 32 m,
    // 6 more points on each ring (217 in all, about one per equal area). A
    // point is water where the game's water surface there is more than
    // WET_DEPTH above its terrain (heights in the game's vertical units;
    // sailing.js counts ground more than 2 above the water as dry land). The
    // share is wet points / points the terrain answered for; null when under
    // half answered (no terrain loaded).
    const SEA_RADIUS = 32;
    const SEA_STEP = 4;
    const WET_DEPTH = 2;
    const SEA_POINTS = (() => {
      const points = [[0, 0]];
      for (let r = SEA_STEP, ring = 1; r <= SEA_RADIUS; r += SEA_STEP, ring++) {
        const n = 6 * ring;
        for (let i = 0; i < n; i++) {
          const a = (i + (ring % 2) * 0.5) * 2 * Math.PI / n;
          points.push([Math.cos(a) * r, Math.sin(a) * r]);
        }
      }
      return points;
    })();
    function waterShare(x, y, ground, level) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      let wet = 0, seen = 0;
      for (const [dx, dy] of SEA_POINTS) {
        let g = NaN, w = NaN;
        try { g = Number(ground(x + dx, y + dy)); w = Number(level(x + dx, y + dy)); } catch {}
        if (!Number.isFinite(g) || !Number.isFinite(w)) continue;
        seen++;
        if (w - g > WET_DEPTH) wet++;
      }
      return seen * 2 >= SEA_POINTS.length ? wet / seen : null;
    }
    const SEA_DEFAULTS = { enter: 0.7, leave: 0.4, hold: 6, sailing: true, swimming: true, island: 'fallback' };
    const INDOORS_HOLD = 4;
    // Whether the player is out at sea by these readings: true, false, or
    // null when nothing can be told (keep what was decided). sig: { share,
    // boat, swim }; atSea: the state decided so far. Aboard a boat or
    // swimming counts as at sea straight away (when the rule says so) once
    // the share is at least halfway from "leave" to "enter" (0.55 with the
    // defaults: a river or pond up to about 30 m across stays land, and so
    // does a boat still at the waterline). Otherwise the share must reach
    // "enter" to go to sea and fall to "leave" to come back; in between
    // nothing changes, so walking along a shore never flaps.
    function seaWanted(sea, sig, atSea) {
      if (!sea || !sig) return null;
      const share = typeof sig.share === 'number' && Number.isFinite(sig.share) ? sig.share : null;
      const afloat = (sea.sailing && !!sig.boat) || (sea.swimming && !!sig.swim);
      if (afloat && (share === null || share >= (sea.enter + sea.leave) / 2)) return true;
      if (share === null) return null;
      if (share >= sea.enter) return true;
      if (share <= sea.leave) return false;
      return atSea === true;
    }
    // A state that changes only after the new reading has held for holdMs.
    // The first reading counts at once (joining the world, the theme coming
    // on); a reading of null changes nothing; a reading back to the state
    // already decided cancels a pending change (in and straight out of a
    // doorway). Readings come once a second, so a little slack is allowed.
    const holder = () => ({ state: null, want: null, since: 0 });
    function holdStep(h, wanted, now, holdMs) {
      if (wanted !== true && wanted !== false) return h.state;
      if (h.state === null || holdMs <= 0) { h.state = wanted; h.want = wanted; h.since = now; return h.state; }
      if (wanted === h.state) { h.want = wanted; h.since = now; return h.state; }
      if (h.want !== wanted) { h.want = wanted; h.since = now; }
      if (now - h.since >= holdMs - 150) h.state = wanted;
      return h.state;
    }
    // Region changes ("zone:change"). The game dispatches
    // browserlands-zone-transfer with { active, reason }: active true when a
    // crossing starts ("request:<to>" when this client asked, "load:<to>" when
    // the server moved it), false when it ends ("map-ready:<zone>" once the
    // new region is on screen, "request-failed" or "disconnect" otherwise).
    // Joining the world after loading or signing in sends neither. Events:
    //   settle  the zone seen while no crossing is under way (never fires)
    //   begin   a crossing starts; zone = the game's zone id at that moment
    //   end     a crossing ends; reason as the game gave it
    // Returns null, or { fire, from, to, why } for an arrival.
    const ZONE_GAP_MS = 1500;
    // The game's "ui_ready" chime is heard on region changes (seen in play,
    // Dec 2026; its call site is not in the crossing code). While a theme
    // maps zone:change, a ui_ready that
    // comes during a crossing, or within READY_QUIET_MS after arriving in
    // another region, is kept quiet so the change-area sound is the only one.
    const READY_QUIET_MS = 2000;
    const zoneTracker = () => ({ settled: '', from: '', lastAt: -Infinity, crossing: false, quietUntil: -Infinity });
    function zoneStep(t, ev, now, gap = ZONE_GAP_MS) {
      const zone = typeof ev.zone === 'string' ? ev.zone.trim() : '';
      const reason = String(ev.reason || '');
      if (ev.type === 'settle') { if (zone) t.settled = zone; return null; }
      if (ev.type === 'begin') {
        // A request leaves the game's zone id on the old region until the
        // server answers; an unrequested move has already changed it.
        t.from = (reason.startsWith('request:') && zone) || t.settled;
        t.crossing = true;
        return null;
      }
      if (ev.type !== 'end') return null;
      const from = t.from || t.settled;
      t.from = '';
      t.crossing = false;
      if (!reason.startsWith('map-ready:')) return null;
      const to = reason.slice('map-ready:'.length).trim() || zone;
      if (!to) return null;
      t.settled = to;
      if (!from) return { fire: false, from, to, why: 'no-origin' };
      if (from === to) return { fire: false, from, to, why: 'same-zone' };
      // A real change of region, played or not: the chime stays quiet.
      t.quietUntil = now + READY_QUIET_MS;
      if (now - t.lastAt < gap) return { fire: false, from, to, why: 'too-soon' };
      t.lastAt = now;
      return { fire: true, from, to, why: 'changed' };
    }
    // Whether a ui_ready at this moment belongs to a crossing.
    const readyQuiet = (t, now) => t.crossing || now < t.quietUntil;
    // The entry for a region change: "zone:change:combat" while another player
    // is fighting you (the music state's "player-combat"; a boss fight does not
    // count), when the theme maps it; else "zone:change". Only "zone:" keys
    // are considered, so a catch-all "*" never makes the app play one.
    function zoneSound(map, fight) {
      if (!map) return null;
      const own = {};
      for (const key of Object.keys(map)) if (key.startsWith('zone:')) own[key] = map[key];
      if (fight === 'player-combat') {
        const combat = lookup(own, 'zone:change:combat');
        if (combat) return combat;
      }
      return lookup(own, 'zone:change');
    }
    // Building actions ("build:<kind>"). The game plays one id, "build", for
    // every building action it is told succeeded, other than placing and
    // upgrading (game-sounds.js mount(), lines 620-624: the action is the
    // "action" of the state's "change" event, game_web_app.js
    // publishBrowserlandsState('action_ack:<kind>')). The game's kind without
    // its "build_" prefix names the key: build_toggle_door -> build:toggle_door.
    // The kind of building action, or '' when the game would not play "build"
    // for this action.
    function buildKind(action) {
      if (!action || typeof action !== 'object' || !action.ok) return '';
      const kind = typeof action.kind === 'string' ? action.kind : '';
      if (!kind.startsWith('build_') || kind.length <= 6 || kind === 'build_place' || kind === 'build_upgrade') return '';
      return kind;
    }
    // Which way a door went: the door as it is after the toggle
    // (msg.structure, which the game itself reads for "Door open" / "Door
    // closed" and for closing doors behind you). null when not stated.
    function doorOpen(action) {
      const s = action && action.structure;
      if (!s || typeof s !== 'object') return null;
      if (typeof s.open === 'boolean') return s.open;
      if (s.open === 1 || s.open === 0) return s.open === 1;
      return null;
    }
    // The keys to try for one "build", most specific first; the last is
    // always plain "build".
    function buildKeys(action) {
      const kind = buildKind(action);
      if (!kind) return ['build'];
      const sub = 'build:' + kind.slice('build_'.length);
      const keys = [];
      if (kind === 'build_toggle_door') {
        const open = doorOpen(action);
        if (open !== null) keys.push(sub + (open ? ':open' : ':close'));
      }
      keys.push(sub, 'build');
      return keys;
    }
    // The entry for a "build" with the action behind it (or null: none). Only
    // "build:" keys are considered for the specific ones, so "*" or "build*"
    // stands only for plain "build", as before. A specific key set to false
    // keeps the game's own sound for that action.
    function buildSound(map, action) {
      if (!map) return null;
      const keys = buildKeys(action);
      const own = {};
      for (const key of Object.keys(map)) if (key.startsWith('build:')) own[key] = map[key];
      for (const id of keys.slice(0, -1)) {
        const key = matchKey(own, id);
        if (key !== null) return own[key] ? { key, entry: own[key] } : null;
      }
      return lookup(map, 'build');
    }
    // Pairing a "build" call with the action behind it. The game's sound
    // listener runs inside the state's synchronous "change" dispatch, before
    // the app's listener (subscribed later); the call is held for a microtask,
    // by which time that dispatch has finished. A call pairs only with the
    // action of the first change event the app sees after it, only if that
    // action is one the game plays "build" for, and only the latest such
    // call; anything else stays plain "build".
    const buildPairer = () => ({ seq: 0, pending: [] });
    function buildCalled(p) {
      const record = { seq: p.seq, action: null };
      p.pending.push(record);
      return record;
    }
    function buildEvent(p, event) {
      const action = event && typeof event === 'object' ? event.action : null;
      let paired = null;
      if (buildKind(action)) {
        for (let i = p.pending.length - 1; i >= 0; i--) {
          const r = p.pending[i];
          if (r.seq === p.seq) { if (!r.action) { r.action = action; paired = r; } break; }
        }
      }
      p.seq++;
      return paired;
    }
    function buildSettle(p, record) {
      const i = p.pending.indexOf(record);
      if (i >= 0) p.pending.splice(i, 1);
      return record.action;
    }
    return { matchKey, lookup, pickIndex, sequencePick, between, periodFiles, chooseSlot, seaSlot, placeOf, globMatch, shuffle, sameTracks,
      waterShare, seaWanted, holder, holdStep, SEA_POINTS, SEA_RADIUS, WET_DEPTH, SEA_DEFAULTS, INDOORS_HOLD, zoneTracker, zoneStep, zoneSound, readyQuiet, buildKind, doorOpen, buildKeys, buildSound, buildPairer, buildCalled, buildEvent, buildSettle, PERIOD_ORDER, ALIASES, ZONE_GAP_MS, READY_QUIET_MS };
  })();

  if (typeof globalThis.__themeAudioCore === 'function') { globalThis.__themeAudioCore(core); return; }
  if (window.__themeAudio) return true;

  // ---------------------------------------------------------------- shared state
  const MAX_VOICES = 24;          // effects sounding at once; the oldest makes room
  const MAX_NOTES = 12;           // instrument notes, as the game's own limit
  const COLLAPSE_MS = 30;         // the same id again within this is one sound
  const MIN_GAP = { denied: 800 };   // the game rate-limits "denied" the same way
  const MUSIC_LEVEL = 0.26;       // the game's Music slider scale (game-music.js)
  const TICK_MS = 1000;
  const LOG = '[theme audio]';

  let pack = null;                // { rev, sounds, music, files: { sounds, music }, base, packBase }
  // Where the theme's files are read: the app's own scheme (pack.base), or,
  // if that ever fails, theme/... under the game's address, which the app
  // answers the same way. A file name starting with "pack:" belongs to the
  // sound pack the player chose (Mods > Sound pack) and is only served by the
  // app's scheme, under pack.packBase.
  let baseFailed = false;
  const PACK_FILE = 'pack:';
  const isPackFile = file => file.startsWith(PACK_FILE);
  const fileUrl = (folder, file) => (isPackFile(file)
    ? (pack && pack.packBase || '') + folder + '/' + file.slice(PACK_FILE.length)
    : (pack && pack.base && !baseFailed ? pack.base : 'theme/') + folder + '/' + file);
  let on = false;
  let timer = null;
  const logged = new Set();
  const history = [];             // recent events, for the dev harness's debug()
  const note = (event, detail) => {
    history.push({ t: Math.round(performance.now()), event, ...detail });
    if (history.length > 200) history.shift();
  };
  const warnOnce = message => {
    if (logged.has(message)) return;
    logged.add(message);
    console.warn(LOG + ' ' + message);
  };

  const sfx = () => window.BrowserlandsSfx;
  const settings = () => window.ak_settingsState;
  const masterLevel = () => {
    const s = settings();
    return s && s.audioMuted ? 0 : Math.max(0, (s && Number.isFinite(s.audioMasterPercent) ? s.audioMasterPercent : 100) / 100);
  };
  const clamp01 = v => Math.max(0, Math.min(1, Number.isFinite(Number(v)) ? Number(v) : 1));
  const effectsBus = () => { try { return sfx()?.effects?.bus?.() || null; } catch { return null; } };

  // ---------------------------------------------------------------- effect files
  // Fetched from theme/sounds/<file> (answered by mods.js from the theme's
  // folder) and decoded once. A file the app did not list as present is never
  // requested, so nothing reaches the game's server for it.
  const buffers = new Map();      // file -> Promise<AudioBuffer|null>
  const bad = new Set();
  let decoder = null;
  const decodeContext = () => effectsBus()?.context
    || (decoder = decoder || new OfflineAudioContext(1, 1, 48000));

  function buffer(file) {
    if (!buffers.has(file)) {
      const rev = pack && pack.rev;
      buffers.set(file, (async () => {
        if (!pack || !pack.files.sounds.includes(file)) throw new Error('not found in the assets\\theme\\sounds folder');
        let response;
        try { response = await fetch(fileUrl('sounds', file), { cache: 'no-store' }); }
        catch (err) {
          if (!pack || !pack.base || baseFailed || isPackFile(file)) throw err;
          baseFailed = true;
          note('file-scheme-failed', { file, error: String(err && err.message || err) });
          response = await fetch('theme/sounds/' + file, { cache: 'no-store' });
        }
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const bytes = await response.arrayBuffer();
        return await decodeContext().decodeAudioData(bytes);
      })().then(decoded => { note('decoded', { file, seconds: +decoded.duration.toFixed(2), rev }); return decoded; }, err => {
        bad.add(file);
        warnOnce(`sounds/${file} could not be used (${err && err.message || err}); the game's own sound plays instead, where it has one`);
        note('bad-file', { file });
        return null;
      }));
    }
    return buffers.get(file);
  }

  // Decode every mapped file shortly after the theme switches on, two at a
  // time, so the first use is not late.
  let preloadTimer = null;
  function preload() {
    clearTimeout(preloadTimer);
    preloadTimer = setTimeout(async () => {
      const files = [...new Set(Object.values(pack?.sounds?.sounds || {}).flatMap(e => (e ? e.files : [])))];
      const queue = files.slice();
      const worker = async () => { while (on && queue.length) await buffer(queue.shift()); };
      await Promise.all([worker(), worker()]);
    }, 1500);
  }

  // ---------------------------------------------------------------- voices
  const voices = [];              // { source, gain, kind: 'fx'|'note', key, started }
  function stopVoice(voice, at, fade = 0.02) {
    if (voice.done) return;
    voice.done = true;
    try {
      const g = voice.gain.gain;
      if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(at); else g.cancelScheduledValues(at);
      g.setTargetAtTime(0, at, fade / 3);
      voice.source.stop(at + fade + 0.05);
    } catch {}
  }
  function startVoice(buf, { context, destination, level, rate = 1, delay = 0, pan = 0, lowpass = 0, stopAfter = 0, kind = 'fx', key, id, file }) {
    const limit = kind === 'note' ? MAX_NOTES : MAX_VOICES;
    for (let i = voices.length - 1; i >= 0; i--) if (voices[i].done) voices.splice(i, 1);
    let live = voices.filter(v => v.kind === kind);
    while (live.length >= limit) { stopVoice(live[0], context.currentTime); live = live.slice(1); }
    const at = context.currentTime + Math.max(0, delay);
    const source = context.createBufferSource();
    source.buffer = buf;
    source.playbackRate.value = Math.max(0.0625, Math.min(16, rate));
    const gain = context.createGain();
    gain.gain.setValueAtTime(Math.max(0, level), at);
    let tail = source;
    const nodes = [source, gain];
    if (lowpass) {
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = lowpass; filter.Q.value = 0.7;
      tail.connect(filter); tail = filter; nodes.push(filter);
    }
    tail.connect(gain);
    let out = gain;
    if (pan && context.createStereoPanner) {
      const panner = context.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      gain.connect(panner); out = panner; nodes.push(panner);
    }
    out.connect(destination);
    const voice = { source, gain, kind, key, done: false, started: at };
    voices.push(voice);
    source.onended = () => { voice.done = true; for (const n of nodes) { try { n.disconnect(); } catch {} } };
    source.start(at);
    if (stopAfter > 0) stopVoice(voice, at + stopAfter, 0.06);
    note('play', { id, file, level: +level.toFixed(4), rate: +rate.toFixed(4), effectsBus: destination === effectsBus(), kind });
    return voice;
  }

  // Plays an entry's file; resolves false when no usable file was found.
  // "order": "sequence" takes the files in turn for each id (the turn moves
  // on when the call is made, so quick calls never repeat one); otherwise any
  // file but the one the key played last.
  const lastPick = new Map();     // key -> index of the file played last
  const nextInSequence = new Map();   // id -> index of the file due next
  async function playEntry(match, id, options) {
    const { key, entry } = match;
    const usable = entry.files.map((f, i) => i).filter(i => !bad.has(entry.files[i]));
    const sequence = entry.order === 'sequence';
    while (usable.length) {
      let at;
      if (sequence) {
        at = core.sequencePick(usable, nextInSequence.get(id));
        nextInSequence.set(id, (usable[at] + 1) % entry.files.length);
      } else {
        at = core.pickIndex(usable.length, usable.indexOf(lastPick.get(key)));
      }
      const index = usable[at];
      const file = entry.files[index];
      const buf = await buffer(file);
      if (!on) return true;
      if (buf) {
        lastPick.set(key, index);
        const bus = options.destination ? null : effectsBus();
        const destination = options.destination || bus;
        if (!destination) return false;
        const context = destination.context;
        const rate = core.between(entry.rate) * (options.rate || 1);
        const level = options.level * (pack.sounds.volume ?? 1) * (entry.volume ?? 1);
        const go = () => startVoice(buf, { ...options, context, destination, level, rate, id, file });
        if (context.state === 'running') go();
        else if (context.state === 'suspended') context.resume().then(() => { if (context.state === 'running' && on) go(); }).catch(() => {});
        return true;
      }
      usable.splice(at, 1);
    }
    return false;
  }
  const allBad = match => match.entry.files.every(f => bad.has(f));
  const soundMap = () => (pack && pack.sounds ? pack.sounds.sounds : null);

  // ---------------------------------------------------------------- wrappers
  // Each: where the function lives, and how to make the wrapper around the
  // function found there. Installed when the object exists (some appear
  // later, such as the spell effects), removed on stop.
  const lastFired = new Map();
  let deniedAt = -Infinity;

  function wrapPlay(prev) {
    return function themeAudioPlay(kind, volume = 1, size = 1) {
      const id = String(kind);
      // The chime that comes with a region change: kept quiet (the game's own
      // too, by calling through at volume 0) while zone:change is in use.
      if (on && id === 'ui_ready' && zone.listening) {
        const now = performance.now();
        const quiet = core.readyQuiet(zone.tracker, now);
        note(quiet ? 'ui-ready-quieted' : 'ui-ready', { site: callSite(), crossing: zone.tracker.crossing, msAfterArrival: Number.isFinite(zone.arrivedAt) ? Math.round(now - zone.arrivedAt) : null });
        if (quiet) return prev.call(this, kind, 0, size);
      }
      // "build" while the theme maps a "build:" key: chosen by the action
      // behind it, a microtask later (see playBuild).
      if (on && id === 'build' && build.listening && masterLevel() > 0) return playBuild(prev, this, arguments, volume, size);
      const match = on ? core.lookup(soundMap(), id) : null;
      // A menu click the game refused: the game's own "denied" would have
      // stopped the generic menu tick that follows it (its "this click
      // already made a sound" flag); ours is not called through, so the tick
      // that comes straight after is kept quiet here instead.
      if (on && id === 'ui_tick' && performance.now() - deniedAt < 40) {
        note('tick-after-denied', { id });
        return prev.call(this, kind, 0, size);
      }
      if (!match || allBad(match) || masterLevel() <= 0) return prev.apply(this, arguments);
      const now = performance.now();
      const gap = Math.max(COLLAPSE_MS, MIN_GAP[id] || 0);
      if (now - (lastFired.get(id) ?? -Infinity) < gap) {
        note('collapsed', { id });
        return id === 'denied' ? undefined : prev.call(this, kind, 0, size);
      }
      lastFired.set(id, now);
      if (id === 'denied') deniedAt = now;
      // Called through first, silently: other wrappers and the game's own
      // bookkeeping still see the sound, and its audio context is woken.
      // "denied" ignores volume in the game, so it is not called through.
      let result;
      if (id !== 'denied') result = prev.call(this, kind, 0, size);
      const level = masterLevel() * (id === 'denied' ? 1 : clamp01(volume)) * (id.startsWith('magic_') ? 0.75 : 1);
      const self = this;
      const args = arguments;
      playEntry(match, id, { level }).then(ok => {
        if (!ok && on) { note('fallback', { id }); prev.apply(self, args); }
      });
      return result;
    };
  }

  // One "build": the game's function is called at once with volume 0 (its
  // bookkeeping and the other wrappers see the sound as before); the choice
  // waits one microtask, until the state dispatch the call came from has
  // reached the app's listener (onBuildAction). Then the most specific key
  // the theme maps plays; with none, the game's own sound is played after all.
  function playBuild(prev, self, args, volume, size) {
    const record = core.buildCalled(build.pairer);
    const result = prev.call(self, args[0], 0, size);
    const level = masterLevel() * clamp01(volume);
    const calledAt = performance.now();
    queueMicrotask(() => {
      const action = core.buildSettle(build.pairer, record);
      if (!on) { prev.apply(self, args); return; }
      const match = core.buildSound(soundMap(), action);
      const open = action ? core.doorOpen(action) : null;
      note('build-choice', { action: action ? action.kind : null, open, key: match ? match.key : null });
      if (!match || allBad(match)) { prev.apply(self, args); return; }
      if (calledAt - (lastFired.get('build') ?? -Infinity) < COLLAPSE_MS) { note('collapsed', { id: 'build' }); return; }
      lastFired.set('build', calledAt);
      playEntry(match, 'build', { level }).then(ok => {
        if (!ok && on) { note('fallback', { id: 'build' }); prev.apply(self, args); }
      });
    });
    return result;
  }

  function wrapNote(prev) {
    return function themeAudioNote(voice, midi, options = {}) {
      const match = on ? core.lookup(soundMap(), 'note:' + voice) : null;
      if (!match || allBad(match) || !Number.isFinite(midi)) return prev.apply(this, arguments);
      const level = masterLevel() * clamp01(options && options.volume !== undefined ? options.volume : 1);
      if (level <= 0.002) return false;
      prev.call(this, voice, midi, { ...options, volume: 0 });
      const destination = effectsBus()?.context?.destination;
      if (!destination) return prev.apply(this, arguments);
      // Keyed notes (one flute at a time) end the last note with that key.
      if (options.key != null) for (const v of voices) if (v.kind === 'note' && v.key === options.key) stopVoice(v, destination.context.currentTime);
      const len = Math.max(50, Math.min(2000, options.len || 0)) / 1000;
      playEntry(match, 'note:' + voice, {
        destination, level, kind: 'note', key: options.key,
        rate: 2 ** ((Math.max(24, Math.min(96, midi)) - 60) / 12),
        delay: Math.max(0, Math.min(2000, options.delay || 0)) / 1000,
        pan: options.pan || 0,
        stopAfter: options.len ? len : 0,
      });
      return true;
    };
  }
  function wrapNoteOff(prev) {
    return function themeAudioNoteOff(key) {
      if (key != null) for (const v of voices) if (v.kind === 'note' && v.key === key) stopVoice(v, v.source.context.currentTime, 0.02);
      return prev.apply(this, arguments);
    };
  }
  function wrapThunder(prev) {
    return function themeAudioThunder(inside) {
      const match = on ? core.lookup(soundMap(), 'thunder') : null;
      if (!match || allBad(match)) return prev.apply(this, arguments);
      // The Weather slider with master, mute and window visibility, as the
      // game keeps it for its weather bus. Thunder has no volume argument, so
      // the game's own is not called.
      let weather = 0;
      try { weather = Number(sfx()?.ambienceState?.().weatherVolume) || 0; } catch {}
      const destination = effectsBus()?.context?.destination;
      if (!weather || !destination || destination.context.state !== 'running') return undefined;
      playEntry(match, 'thunder', {
        destination, level: weather * (inside ? 0.55 : 1), lowpass: inside ? 700 : 0, delay: 0.4 + Math.random() * 2.6,
      });
      return undefined;
    };
  }
  // Spells sit at 3/4 of the other effects in the game; so do ours.
  function wrapSpellSound(prev) {
    return function themeAudioSpell(phase, look, volume = 1, seconds = 0) {
      const id = 'spell:' + phase + ':' + (look && look.essence);
      const match = on ? core.lookup(soundMap(), id) : null;
      const handles = window.BrowserlandsSpellEffects?.handles;
      if (!match || allBad(match) || volume <= 0 || masterLevel() <= 0 || (typeof handles === 'function' && !handles(look))) return prev.apply(this, arguments);
      const result = prev.call(this, phase, look, 0, seconds);
      const level = 0.75 * masterLevel() * clamp01(volume) * (phase === 'charge' ? 0.8 : 1);
      playEntry(match, id, { level, stopAfter: phase === 'charge' ? Math.max(0.12, Math.min(3, seconds || 0)) : 0 });
      return result;
    };
  }
  function wrapSpellCue(prev) {
    return function themeAudioSpellCue(kind, volume = 1, n = 0) {
      const id = 'spell-cue:' + kind;
      const match = on ? core.lookup(soundMap(), id) : null;
      if (!match || allBad(match) || volume <= 0 || masterLevel() <= 0) return prev.apply(this, arguments);
      const result = prev.call(this, kind, 0, n);
      playEntry(match, id, { level: 0.75 * masterLevel() * clamp01(volume) });
      return result;
    };
  }
  function wrapBlip(prev) {
    return function themeAudioBlip(pitch = 1) {
      const match = on ? core.lookup(soundMap(), 'title:blip') : null;
      if (!match || allBad(match) || masterLevel() <= 0 || !effectsBus()) return prev.apply(this, arguments);
      // No volume argument: the game's blip is not called.
      playEntry(match, 'title:blip', { level: masterLevel(), rate: Number(pitch) || 1 });
      return undefined;
    };
  }

  const WRAPS = [
    { name: 'play', owner: () => window.BrowserlandsSfx, prop: 'play', make: wrapPlay },
    { name: 'note', owner: () => window.BrowserlandsSfx, prop: 'note', make: wrapNote },
    { name: 'noteOff', owner: () => window.BrowserlandsSfx, prop: 'noteOff', make: wrapNoteOff },
    { name: 'thunder', owner: () => window.BrowserlandsSfx, prop: 'thunder', make: wrapThunder },
    { name: 'spellSound', owner: () => window.BrowserlandsSpellEffects, prop: 'sound', make: wrapSpellSound },
    { name: 'spellCue', owner: () => window.BrowserlandsSpellEffects, prop: 'cue', make: wrapSpellCue },
    { name: 'blip', owner: () => window.BrowserlandsTitle, prop: 'blip', make: wrapBlip },
  ].map(w => ({ ...w, target: null, prev: null, fn: null }));

  // Only the entry points the theme maps something to are wrapped.
  function wanted(w) {
    const map = soundMap();
    if (!map) return false;
    const keys = Object.keys(map);
    const any = prefix => keys.some(k => k === '*' || k.startsWith(prefix) || (k.endsWith('*') && prefix.startsWith(k.slice(0, -1))));
    switch (w.name) {
      // Also for zone:change alone: the crossing's ui_ready is kept quiet there.
      case 'play': return keys.some(k => !/^(note|spell|spell-cue|title|zone):|^thunder$/.test(k)) || zoneWanted();
      case 'note': case 'noteOff': return any('note:');
      case 'thunder': return any('thunder');
      case 'spellSound': return any('spell:');
      case 'spellCue': return any('spell-cue:');
      case 'blip': return any('title:');
      default: return false;
    }
  }
  function install() {
    for (const w of WRAPS) {
      const owner = w.owner();
      if (!on || !wanted(w)) { uninstallOne(w); continue; }
      if (!owner || typeof owner[w.prop] !== 'function') continue;
      if (w.target === owner) continue;           // ours is in place (perhaps under someone else's)
      if (w.target) uninstallOne(w);              // the object was replaced
      w.prev = owner[w.prop];
      w.fn = w.make(w.prev);
      owner[w.prop] = w.fn;
      w.target = owner;
      note('wrapped', { name: w.name });
    }
    installZone();
    installBuild();
  }
  function uninstallOne(w) {
    if (!w.target) return;
    // Put back exactly the function that was there. If another script has
    // wrapped ours since, it is left in place: ours then passes every call
    // straight through, because "on" is false or the id is no longer mapped.
    if (w.target[w.prop] === w.fn) w.target[w.prop] = w.prev;
    else note('left-wrapped', { name: w.name });
    note('unwrapped', { name: w.name });
    w.target = w.prev = w.fn = null;
  }

  // ---------------------------------------------------------------- region changes
  // "zone:change": the game has no sound id of its own for walking into the
  // next region (the ui_ready chime heard then is kept quiet, see wrapPlay),
  // so there is nothing to replace. Only while the theme
  // maps a "zone:" key, the app listens to the game's
  // browserlands-zone-transfer event and reads its zone id (ak_wsState); it
  // plays the theme's file on arrival in a different region. At most
  // ZONE_VOICES sound at once: a further crossing while two still ring is
  // left silent rather than cutting one off.
  const ZONE_EVENT = 'browserlands-zone-transfer';
  const ZONE_VOICES = 2;
  const zone = { tracker: core.zoneTracker(), listening: false, pending: 0, arrivedAt: NaN };
  // Which game script called: the first stack frame outside this file, so a
  // ui_ready can be traced to its source in debug(). Only used for ui_ready.
  function callSite() {
    try {
      const lines = String(new Error().stack || '').split('\n').slice(1).map(s => s.trim());
      const i = lines.findIndex(s => s.includes('themeAudioPlay'));
      return (lines[i + 1] || lines[2] || '').replace(/^at /, '').replace(/https?:\/\/[^/]+\/play\//, '').slice(0, 160);
    } catch { return ''; }
  }
  const gameZone = () => { try { return String(window.ak_wsState?.currentZoneId || '').trim(); } catch { return ''; } };
  function zoneWanted() {
    const map = soundMap();
    return !!map && Object.keys(map).some(k => k.startsWith('zone:') && map[k]);
  }
  function settleZone() {
    if (!window.akZoneTransferActive) core.zoneStep(zone.tracker, { type: 'settle', zone: gameZone() }, performance.now());
  }
  function onZoneTransfer(event) {
    if (!on || !zone.listening) return;
    const detail = (event && event.detail) || {};
    const step = core.zoneStep(zone.tracker, { type: detail.active ? 'begin' : 'end', reason: detail.reason, zone: gameZone() }, performance.now());
    note('zone-transfer', { active: !!detail.active, reason: String(detail.reason || ''), from: step ? step.from : zone.tracker.from, to: step ? step.to : '', result: step ? step.why : '' });
    if (step) zone.arrivedAt = performance.now();
    if (step && step.fire) playZone();
  }
  function playZone() {
    let fight = null;
    try { fight = gameMusic()?.fight ?? null; } catch {}
    const match = core.zoneSound(soundMap(), fight);
    if (!match || allBad(match)) { note('zone-silent', { reason: match ? 'no usable file' : 'not mapped' }); return; }
    const level = masterLevel();
    if (level <= 0) { note('zone-silent', { reason: 'muted' }); return; }
    const ringing = voices.filter(v => v.kind === 'zone' && !v.done).length + zone.pending;
    if (ringing >= ZONE_VOICES) { note('zone-skipped', { key: match.key, ringing }); return; }
    zone.pending++;
    playEntry(match, match.key, { level, kind: 'zone' })
      .then(ok => { if (!ok && on) note('zone-silent', { reason: 'file could not be played', key: match.key }); })
      .finally(() => { zone.pending--; });
  }
  function installZone() {
    const want = on && zoneWanted();
    if (want && !zone.listening) {
      zone.tracker = core.zoneTracker();
      window.addEventListener(ZONE_EVENT, onZoneTransfer);
      zone.listening = true;
      note('zone-listen', {});
    } else if (!want && zone.listening) {
      window.removeEventListener(ZONE_EVENT, onZoneTransfer);
      zone.listening = false;
      note('zone-unlisten', {});
    }
    if (zone.listening) settleZone();
  }

  // ---------------------------------------------------------------- building actions
  // "build:<kind>": the game plays "build" for most building actions without
  // saying which. Only while the theme maps a "build:" key, the app listens
  // to the game's own state "change" event (Browserlands.state.subscribe, the
  // same event the game's sound code turns into "build") and reads the
  // result of the action the player just took: its kind, whether it
  // succeeded, and for a door whether it is now open. It only listens: it
  // publishes nothing and sends nothing.
  const build = { listening: false, state: null, unsubscribe: null, pairer: core.buildPairer(), seen: 0, paired: 0 };
  function buildWanted() {
    const map = soundMap();
    return !!map && Object.keys(map).some(k => k.startsWith('build:'));
  }
  function onBuildAction(event) {
    if (!on || !build.listening) return;
    build.seen++;
    const record = core.buildEvent(build.pairer, event);
    if (record) build.paired++;
    // A building action with no "build" before it in its dispatch: the game's
    // listener did not run first (or did not play); its sound stays plain.
    // (Muted, "build" is left to the game and never held, so not noted.)
    else if (core.buildKind(event && event.action) && masterLevel() > 0) note('build-unpaired', { action: event.action.kind });
  }
  const gameState = () => { try { const s = window.Browserlands && window.Browserlands.state; return s && typeof s.subscribe === 'function' ? s : null; } catch { return null; } };
  function unlistenBuild() {
    if (!build.listening) return;
    try { if (build.unsubscribe) build.unsubscribe(); } catch {}
    build.listening = false; build.state = null; build.unsubscribe = null;
    build.pairer = core.buildPairer();
    note('build-unlisten', {});
  }
  function installBuild() {
    const want = on && buildWanted();
    const state = want ? gameState() : null;
    if (build.listening && (!want || build.state !== state)) unlistenBuild();
    if (want && state && !build.listening) {
      const off = state.subscribe('change', onBuildAction);
      build.unsubscribe = typeof off === 'function' ? off : null;
      build.state = state;
      build.listening = true;
      build.pairer = core.buildPairer();
      note('build-listen', {});
    }
  }

  // ---------------------------------------------------------------- music player
  const music = {
    context: null, bus: null, current: null, fading: [],
    slotKey: null, files: [], order: [], last: null,
    waitUntil: 0, starts: null, mode: null, hiddenTimer: null,
  };
  const cfg = () => (pack && pack.music) || null;
  const gameMusic = () => { try { return window.BrowserlandsMusic?.state?.() || null; } catch { return null; } };

  function musicLevel(st) {
    if (document.hidden) return 0;
    const slider = st && Number.isFinite(st.music) ? st.music : 0.6;
    return masterLevel() * MUSIC_LEVEL * slider * (cfg()?.volume ?? 1);
  }
  function applyMusicVolume(immediate) {
    if (!music.bus) return;
    const target = musicLevel(gameMusic());
    const now = music.context.currentTime;
    if (immediate) { music.bus.gain.cancelScheduledValues(now); music.bus.gain.setValueAtTime(target, now); }
    else music.bus.gain.setTargetAtTime(target, now, 0.3);
  }
  function musicContext() {
    if (!music.context) {
      music.context = new AudioContext();
      music.bus = music.context.createGain();
      music.bus.gain.value = 0;
      music.bus.connect(music.context.destination);
      applyMusicVolume(true);
    }
    if (music.context.state === 'suspended') music.context.resume().catch(() => {});
    return music.context;
  }

  function fadeOutTrack(track, seconds) {
    if (!track || track.stopping) return;
    track.stopping = true;
    const ctx = music.context;
    const now = ctx.currentTime;
    const g = track.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + Math.max(0.05, seconds));
    music.fading.push(track);
    setTimeout(() => {
      try { track.audio.pause(); track.audio.removeAttribute('src'); track.audio.load(); } catch {}
      try { track.node.disconnect(); track.gain.disconnect(); } catch {}
      music.fading = music.fading.filter(t => t !== track);
    }, Math.max(0.05, seconds) * 1000 + 150);
    note('music-fade-out', { file: track.file, seconds });
  }

  function nextFile() {
    const files = music.files.filter(f => !bad.has('music/' + f));
    if (!files.length) return null;
    music.order = music.order.filter(f => files.includes(f));
    if (!music.order.length) music.order = core.shuffle(files, music.last);
    return music.order.shift();
  }

  function startTrack(reason) {
    const c = cfg();
    const file = nextFile();
    if (!c || !file) { music.waitUntil = 0; return; }
    if (!pack.files.music.includes(file)) {
      bad.add('music/' + file);
      warnOnce(`music/${file} is not in the assets\\theme\\music folder; skipped`);
      return startTrack(reason);
    }
    const ctx = musicContext();
    const audio = new Audio();
    const fromPack = isPackFile(file);
    const viaBase = fromPack || !!(pack && pack.base && !baseFailed);
    // Read by Web Audio, so asked for with CORS; the app's scheme allows it.
    if (viaBase) audio.crossOrigin = 'anonymous';
    audio.src = fileUrl('music', file);
    audio.preload = 'auto';
    // A single track for a fight or the menu loops without a gap.
    audio.loop = music.backToBack && music.files.length === 1;
    const node = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    node.connect(gain).connect(music.bus);
    const track = { file, audio, node, gain, slot: music.slotKey, stopping: false };
    if (music.current) fadeOutTrack(music.current, c.fade.out);
    music.current = track;
    music.last = file;
    music.waitUntil = 0;
    audio.onended = () => { if (music.current === track) trackEnded(track); };
    audio.onerror = () => {
      if (music.current !== track) return;
      if (viaBase && !baseFailed && !fromPack) {
        // The app's scheme failed: the same track again, the other way.
        baseFailed = true;
        note('file-scheme-failed', { file, error: audio.error ? 'code ' + audio.error.code : 'error' });
        music.current = null;
        try { node.disconnect(); gain.disconnect(); } catch {}
        music.last = null;
        startTrack('after-error');
        return;
      }
      bad.add('music/' + file);
      warnOnce(`music/${file} could not be played (${audio.error ? 'code ' + audio.error.code : 'error'}); skipped`);
      music.current = null;
      try { node.disconnect(); gain.disconnect(); } catch {}
      startTrack('after-error');
    };
    audio.play().then(() => {
      if (music.current !== track) return;
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(1, now + Math.max(0.05, c.fade.in));
    }).catch(err => {
      if (music.current !== track) return;
      note('music-play-refused', { file, error: String(err && err.name || err) });
      music.current = null;
      music.waitUntil = performance.now() + 5000;   // try again shortly (audio locked until a click)
    });
    note('music-start', { file, slot: music.slotKey, reason });
  }

  function trackEnded(track) {
    const c = cfg();
    music.current = null;
    try { track.node.disconnect(); track.gain.disconnect(); } catch {}
    note('music-end', { file: track.file, slot: track.slot });
    if (!c) return;
    if (music.backToBack) { startTrack('next'); return; }
    if (c.mode === 'game') return;               // the game decides when the next one starts
    const seconds = core.between(c.gap);
    music.waitUntil = performance.now() + seconds * 1000;
    note('music-gap', { seconds: +seconds.toFixed(2) });
  }

  function setSlot(slot) {
    music.slotKey = slot.key;
    music.files = slot.files.slice();
    music.order = [];
    music.backToBack = slot.backToBack;
  }

  // ---------------------------------------------------------------- surroundings
  // Only for a theme whose music.json has a "sea" or "indoors" rule, once a
  // second with the music tick: read-only questions to the game's own
  // functions, the same ones its ambience, sailing and room code ask.
  const surround = { sea: core.holder(), indoors: core.holder(), signals: null };
  function playerSpot() {
    try {
      const p = window.ak_wsState?.lastPose;
      if (p && Number.isFinite(Number(p.posX)) && Number.isFinite(Number(p.posY))) return { x: Number(p.posX), y: Number(p.posY) };
      const c = window.readCameraPoseSafe?.();
      if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) return { x: c.x, y: c.y };
    } catch {}
    return null;
  }
  function seaSignals() {
    let share = null, boat = false, swim = false;
    try {
      const p = playerSpot();
      const ground = window.GetTerrainHeightAt, level = window.BrowserlandsWaterLevel;
      if (p && typeof ground === 'function') {
        const base = Number(window.ak_wsState?.zonePlayBounds?.water_level ?? 55);
        share = core.waterShare(p.x, p.y, (x, y) => ground(x, y), typeof level === 'function' ? (x, y) => level(x, y) : () => base);
      }
    } catch {}
    try {
      const s = window.BrowserlandsSailing;
      boat = !!(s && ((typeof s.aboardKind === 'function' && s.aboardKind()) || (typeof s.passenger === 'function' && s.passenger())));
      swim = !!window.akOwnSwim || !!(s && typeof s.floating === 'function' && s.floating());
    } catch {}
    return { share: share === null ? null : +share.toFixed(3), boat, swim };
  }
  // In an enclosed room by the game's own rule (interiors.js). The game only
  // keeps the room while its Interior view setting is not "Off"; then the
  // app asks the game's room finder itself, with the same structures and
  // position the game would use. That answer is kept for as long as the
  // game's own room key stays the same (zone, number of structures and the
  // position in half-cells, the key interiors.js keeps its room by), and at
  // most ROOM_KEEP_MS, so standing still costs nothing and a build edit that
  // keeps the structure count still shows within a few seconds.
  const ROOM_KEEP_MS = 5000;
  const room = { key: null, at: 0, inside: null };
  function indoorsSignal() {
    try {
      const I = window.BrowserlandsInterior;
      if (!I || typeof I.state !== 'function') return null;
      if (typeof I.mode === 'function' && I.mode() === 'off') {
        if (typeof I.resolve !== 'function') return null;
        const p = window.readCameraPoseSafe?.();
        if (!p) return null;
        const rows = window.akStructureRows?.() || Object.values(window.ak_wsState?.authoritativeState?.structures || {});
        let zone = '';
        try { zone = window.Browserlands?.state?.snapshot?.(['currentZoneId'])?.currentZoneId ?? ''; } catch {}
        const key = [zone, rows.length, Math.round(p.x * 2), Math.round(p.y * 2), Math.round((p.z || 0) * 2)].join(':');
        const now = performance.now();
        if (key !== room.key || now - room.at > ROOM_KEEP_MS || room.inside === null) {
          room.inside = !!I.resolve(rows, p);
          room.key = key;
          room.at = now;
        }
        return room.inside;
      }
      room.key = null;
      return !!I.state().active;
    } catch { room.key = null; return null; }
  }
  function readSurroundings(c, st, place) {
    if (!c.sea && !c.indoors) return;
    // Outside the world the next arrival starts afresh (its first reading
    // counts at once); during a region crossing nothing is read.
    if (st.mode !== 'world') { surround.sea = core.holder(); surround.indoors = core.holder(); surround.signals = null; return; }
    const reading = !window.akZoneTransferActive;
    const now = performance.now();
    const signals = {};
    if (c.sea) {
      const sig = reading ? seaSignals() : null;
      signals.sea = sig;
      place.sea = core.holdStep(surround.sea, core.seaWanted(c.sea, sig, surround.sea.state), now, c.sea.hold * 1000);
    }
    if (c.indoors) {
      const inside = reading ? indoorsSignal() : null;
      signals.indoors = inside;
      place.indoors = core.holdStep(surround.indoors, inside, now, c.indoors.hold * 1000);
    }
    surround.signals = signals;
  }

  // Once a second while the theme is on: the game's music state is only
  // available by asking (BrowserlandsMusic.state() has no event), so it is
  // polled, slowly, and only while a theme with music is active.
  function musicTick() {
    const c = cfg();
    if (!c) return;
    const st = gameMusic();
    if (!st) return;
    applyMusicVolume(false);
    // Only for a theme with an underworld section: the zone's id and the
    // name the HUD shows, matched against the theme's patterns.
    const place = { underworld: false, deepest: false, sea: null, indoors: null };
    if (c.underworld) {
      const ws = window.ak_wsState || {};
      Object.assign(place, core.placeOf(c.underworld, String(ws.currentZoneId || ''), String(ws.currentZoneName || '')));
    }
    readSurroundings(c, st, place);
    music.place = place;
    const slot = core.chooseSlot(c, st, place);
    const startsMoved = music.starts !== null && st.starts > music.starts;
    music.starts = st.starts;
    music.mode = st.mode;
    if (!slot) return;                           // between screens: hold
    const fightish = key => key === 'boss' || key === 'pvp' || key === 'underworld-pvp' || key === 'menu';
    if (slot.key !== music.slotKey) {
      const before = music.slotKey;
      const beforeFiles = music.files;
      setSlot(slot);
      // Another place with the very same tracks (biomes sharing one list,
      // the sea borrowing the ocean's): what is playing carries on, and a
      // pause between tracks runs its course.
      const carry = before !== null && core.sameTracks(beforeFiles, slot.files);
      note('slot', { from: before, to: slot.key, period: st.period, carried: carry, sea: place.sea, indoors: place.indoors });
      if (carry) {
        if (music.current) {
          music.current.slot = slot.key;
          music.current.audio.loop = music.backToBack && music.files.length === 1;
        }
        return;
      }
      // music.json was edited: a track still listed for where the player is
      // plays on.
      if (before === null && music.current && music.current.slot === slot.key && slot.files.includes(music.current.file)) return;
      if (!slot.files.length) { if (music.current) fadeOutTrack(music.current, c.fade.out); music.current = null; return; }
      if (c.mode === 'game' && !fightish(slot.key)) {
        // The game's schedule: a track already playing carries on into the
        // new place (as the game's own does), except fight or menu music,
        // which stops when the fight or the menu ends.
        if (music.current && fightish(music.current.slot)) { fadeOutTrack(music.current, c.fade.out); music.current = null; }
        if (startsMoved) startTrack('game-start');
        return;
      }
      startTrack('slot-change');
      return;
    }
    // Same situation. A new time of day applies from the next track.
    const same = slot.files.length === music.files.length && slot.files.every((f, i) => f === music.files[i]);
    if (!same) { music.files = slot.files.slice(); music.order = []; note('period-files', { period: st.period }); }
    if (!slot.files.length) return;
    if (c.mode === 'game' && !fightish(slot.key)) {
      if (startsMoved) startTrack('game-start');
      return;
    }
    if (!music.current && performance.now() >= music.waitUntil) startTrack(music.waitUntil ? 'after-gap' : 'start');
  }

  function stopMusic(seconds = 0.3) {
    if (music.current) fadeOutTrack(music.current, seconds);
    music.current = null;
    music.slotKey = null; music.files = []; music.order = []; music.starts = null; music.waitUntil = 0;
    const ctx = music.context;
    if (ctx) {
      music.context = null;
      const bus = music.bus;
      music.bus = null;
      setTimeout(() => { try { bus.disconnect(); } catch {} ctx.close().catch(() => {}); }, seconds * 1000 + 300);
    }
  }

  // Settings changes reach the music at once, not on the next tick. Only
  // listened to; nothing is changed.
  const onInput = event => {
    const id = event.target && event.target.id;
    if (['settings-audio-master', 'settings-audio-mute', 'music-volume'].includes(id)) setTimeout(() => applyMusicVolume(true), 0);
  };
  const onVisibility = () => {
    applyMusicVolume(false);
    clearTimeout(music.hiddenTimer);
    const playing = [music.current, ...music.fading].filter(Boolean);
    if (document.hidden) music.hiddenTimer = setTimeout(() => { if (document.hidden) for (const t of playing) t.audio.pause(); }, 700);
    else for (const t of playing) t.audio.play().catch(() => {});
  };
  const onGesture = () => { if (music.context && music.context.state === 'suspended') music.context.resume().catch(() => {}); };

  // ---------------------------------------------------------------- on and off
  function tick() {
    if (!on) return;
    install();
    if (cfg()) musicTick();
  }

  function set(next) {
    if (!next || (!next.sounds && !next.music)) return stop();
    // rev.sounds / rev.music change when that json file or one of its audio
    // files changes, or another theme comes on.
    const soundsChanged = !pack || pack.rev.sounds !== next.rev.sounds;
    const musicChanged = !pack || pack.rev.music !== next.rev.music;
    const hadMusic = !!cfg();
    pack = next;
    if (soundsChanged) {
      // Start from fresh copies of the files. Problems already reported in
      // this page are not reported again.
      buffers.clear(); lastPick.clear(); nextInSequence.clear();
      for (const f of [...bad]) if (!f.startsWith('music/')) bad.delete(f);
    }
    if (musicChanged) for (const f of [...bad]) if (f.startsWith('music/')) bad.delete(f);
    if (!on) {
      on = true;
      document.addEventListener('input', onInput, true);
      document.addEventListener('change', onInput, true);
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('pointerdown', onGesture, true);
      window.addEventListener('keydown', onGesture, true);
      timer = setInterval(tick, TICK_MS);
      note('on', { rev: next.rev });
    }
    install();
    if (!cfg() && hadMusic) stopMusic();
    if (cfg() && musicChanged) {
      // New settings: the slot is chosen again; a track that is no longer
      // listed for it gives way at once (see musicTick).
      music.slotKey = null;
      music.order = [];
      musicTick();
    }
    if (pack.sounds && soundsChanged) preload();
    return true;
  }

  function stop() {
    const was = on;
    on = false;
    clearInterval(timer); timer = null;
    clearTimeout(preloadTimer);
    for (const w of WRAPS) uninstallOne(w);
    installZone();                                // on is false: the listener goes
    installBuild();                               // and the state subscription
    for (const v of voices) { try { stopVoice(v, v.source.context.currentTime); } catch {} }
    voices.length = 0;
    stopMusic(0.3);
    surround.sea = core.holder(); surround.indoors = core.holder(); surround.signals = null;
    document.removeEventListener('input', onInput, true);
    document.removeEventListener('change', onInput, true);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
    pack = null;
    buffers.clear(); bad.clear(); lastPick.clear(); nextInSequence.clear(); lastFired.clear();
    if (decoder) decoder = null;
    if (was) note('off', {});
    return true;
  }

  // For the development harness: what is wrapped, playing and loaded.
  function debug() {
    return {
      on, rev: pack && pack.rev,
      wraps: Object.fromEntries(WRAPS.map(w => [w.name, !!w.target && w.target[w.prop] === w.fn])),
      voices: voices.filter(v => !v.done).length,
      zone: { listening: zone.listening, settled: zone.tracker.settled, from: zone.tracker.from, ringing: voices.filter(v => v.kind === 'zone' && !v.done).length, pending: zone.pending },
      build: { listening: build.listening, seen: build.seen, paired: build.paired, pending: build.pairer.pending.length },
      buffers: [...buffers.keys()], bad: [...bad],
      music: {
        slot: music.slotKey, files: music.files, mode: music.mode, starts: music.starts, place: music.place || null,
        surroundings: { signals: surround.signals, sea: { ...surround.sea }, indoors: { ...surround.indoors } },
        current: music.current && { file: music.current.file, gain: +music.current.gain.gain.value.toFixed(3), time: +music.current.audio.currentTime.toFixed(2), paused: music.current.audio.paused, loop: music.current.audio.loop },
        fading: music.fading.map(t => ({ file: t.file, gain: +t.gain.gain.value.toFixed(3) })),
        bus: music.bus ? +music.bus.gain.value.toFixed(4) : null,
        target: +musicLevel(gameMusic()).toFixed(4),
        context: music.context ? music.context.state : null,
        waitMs: music.waitUntil ? Math.max(0, Math.round(music.waitUntil - performance.now())) : 0,
      },
      history: history.slice(),
      logged: [...logged],
    };
  }

  window.__themeAudio = { set, stop, debug, tick };
  return true;
})();
