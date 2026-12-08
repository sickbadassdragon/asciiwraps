'use strict';
/* Small, local changes to the official client's own code, applied as it
   loads. Each belongs to one switch in the Performance menu (its group), and
   each one:
     - finds its target by exact text or by name, and when the target is not
       there (the game changed) does nothing at all, with one console note;
     - only changes work the page does for itself. Nothing that is sent to the
       game's server, and no game state, is changed.

   Game performance patches (group gamePatches, on by default):
   1. game_web_app.js, structure updates. For every structure in a state
      message the client compares the old and new copy with
          JSON.stringify(previousStructure) !== JSON.stringify(st)
      which turns both into text every time. The patch asks a structural
      comparison instead (window.__asciilandsSameJson, appended to the same
      script). It only says "same" when the two would give exactly the same
      JSON (same keys in the same order, same values); anything unusual
      counts as "different", which is what the game did anyway.
   2. page/hud-dedup.js: Module.hudOverlay display setters called again with
      exactly the arguments of their last call, while what they show is still
      as they left it, are skipped. Pure display setters only; see that file.

   Open panels instantly (group instantPanels, on by default):
   3. game_web_app.js, using a chest, crafting station or market stall. The
      game asks the server first (station_visit) and opens the window only on
      its answer. Two one-line hooks tell page/instant-panels.js when that
      question has been sent and when its answer has been handled, after the
      game's own code in both places; that script shows a "loading" copy of
      the game's menu window in between. Both hooks or neither: one without
      the other is never applied.
   Nothing else is patched. */

const SAME_JSON = `
;(function () {
  'use strict';
  // True only when JSON.stringify(a) === JSON.stringify(b) is certain.
  function same(a, b, depth) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || depth > 64) return false;
    var arr = Array.isArray(a);
    if (arr !== Array.isArray(b)) return false;
    if (arr) {
      if (a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) if (!same(a[i], b[i], depth + 1)) return false;
      return true;
    }
    var pa = Object.getPrototypeOf(a), pb = Object.getPrototypeOf(b);
    if (pa !== Object.prototype || pb !== Object.prototype) return false;
    if (typeof a.toJSON === 'function' || typeof b.toJSON === 'function') return false;
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (var k = 0; k < ka.length; k++) {
      if (ka[k] !== kb[k]) return false;
      if (!same(a[ka[k]], b[ka[k]], depth + 1)) return false;
    }
    return true;
  }
  window.__asciilandsSameJson = function (a, b) { return same(a, b, 0); };
})();
`;

// The page half of instant panels (page/instant-panels.js) defines this. When
// it is missing or switched off, the hooks do nothing; an error in it never
// reaches the game's code.
const PANEL_HOOK = name => `if (window.__asciilandsPanelOpen) try { window.__asciilandsPanelOpen.${name}; } catch (panelHookErr) {}`;

const GAME_WEB_APP = /\/play\/game_web_app\.js(\?|$)/;

const PATCHES = [
  {
    id: 'structure-compare',
    group: 'gamePatches',
    file: 'game_web_app.js',
    match: GAME_WEB_APP,
    edits: [{
      find: 'JSON.stringify(previousStructure) !== JSON.stringify(st)',
      // Falls back to the game's own comparison if the helper is missing.
      replace: '!(window.__asciilandsSameJson ? window.__asciilandsSameJson(previousStructure, st) : JSON.stringify(previousStructure) === JSON.stringify(st))',
    }],
    append: SAME_JSON,
  },
  {
    id: 'instant-panels',
    group: 'instantPanels',
    file: 'game_web_app.js',
    match: GAME_WEB_APP,
    edits: [
      // openTargetedFrontierStation: the open request (station_visit) has just
      // been sent and the game has noted it as pending. The hook comes after.
      {
        find: 'pendingStationOpen = {id:String(station.id), at:Date.now()};',
        replace: 'pendingStationOpen = {id:String(station.id), at:Date.now()}; ' + PANEL_HOOK('sent(station)'),
      },
      // handleActionAck: the server's answer to it. The game opens the window
      // (or says why not) first; the hook runs after, even if that throws.
      {
        find: "if (kind === 'station_visit') finishStationOpen(msg);",
        replace: "if (kind === 'station_visit') try { finishStationOpen(msg); } finally { " + PANEL_HOOK('settled(msg)') + ' }',
      },
    ],
  },
];

const count = (text, find) => {
  let n = 0;
  for (let i = text.indexOf(find); i !== -1; i = text.indexOf(find, i + find.length)) n++;
  return n;
};

// isOn(group) says whether a group of patches is switched on.
const active = isOn => PATCHES.filter(p => !isOn || isOn(p.group));

// URL patterns (for the request interception) of every script a patch that
// is switched on changes.
const scriptPatterns = (root, isOn) => [...new Set(active(isOn).map(p => root + p.file + '*'))];

// The patches (switched on) for a script URL, in order.
const forUrl = (url, isOn) => active(isOn).filter(p => p.match.test(String(url).split('#')[0]));

// Applies one patch to a script's text. Every target must occur exactly once,
// or nothing of the patch is applied.
function apply(patch, text) {
  const counts = patch.edits.map(edit => count(text, edit.find));
  const bad = counts.findIndex(n => n !== 1);
  if (bad !== -1) {
    const n = counts[bad];
    return {
      found: counts, applied: false, text,
      note: `${patch.id}: target ${patch.edits.length > 1 ? (bad + 1) + ' ' : ''}${n ? 'found ' + n + ' times' : 'not found'} in ${patch.file}; left as it is`,
    };
  }
  let out = text;
  for (const edit of patch.edits) out = out.replace(edit.find, () => edit.replace);
  return { found: counts, applied: true, text: out + (patch.append || ''), note: `${patch.id}: applied` };
}

// Applies several patches in turn; each one is applied or skipped on its own.
function applyAll(patches, text) {
  const results = [];
  for (const patch of patches) {
    const out = apply(patch, text);
    results.push({ id: patch.id, found: out.found, applied: out.applied, note: out.note });
    text = out.text;
  }
  return { text, applied: results.some(r => r.applied), results };
}

module.exports = { PATCHES, scriptPatterns, forUrl, apply, applyAll, SAME_JSON };
