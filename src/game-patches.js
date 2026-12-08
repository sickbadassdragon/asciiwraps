'use strict';
/* Game performance patches (Performance > Game performance patches, on by
   default). Small, local speed-ups to the official client's own code, applied
   as it loads. Each one:
     - finds its target by exact text or by name, and when the target is not
       there (the game changed) does nothing at all, with one console note;
     - only changes work the page does for itself. Nothing that is sent to the
       game's server, and no game state, is changed.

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

const PATCHES = [
  {
    id: 'structure-compare',
    file: 'game_web_app.js',
    match: /\/play\/game_web_app\.js(\?|$)/,
    find: 'JSON.stringify(previousStructure) !== JSON.stringify(st)',
    // Falls back to the game's own comparison if the helper is missing.
    replace: '!(window.__asciilandsSameJson ? window.__asciilandsSameJson(previousStructure, st) : JSON.stringify(previousStructure) === JSON.stringify(st))',
    append: SAME_JSON,
  },
];

const count = (text, find) => {
  let n = 0;
  for (let i = text.indexOf(find); i !== -1; i = text.indexOf(find, i + find.length)) n++;
  return n;
};

// URL patterns (for the request interception) of every script a patch changes.
const scriptPatterns = root => [...new Set(PATCHES.map(p => root + p.file + '*'))];

const forUrl = url => PATCHES.find(p => p.match.test(String(url).split('#')[0])) || null;

// Applies one patch to a script's text. The target must occur exactly once.
function apply(patch, text) {
  const found = count(text, patch.find);
  if (found !== 1) {
    return {
      found, applied: false, text,
      note: `${patch.id}: target ${found ? 'found ' + found + ' times' : 'not found'} in ${patch.file}; left as it is`,
    };
  }
  const out = text.replace(patch.find, () => patch.replace) + (patch.append || '');
  return { found, applied: true, text: out, note: `${patch.id}: applied` };
}

module.exports = { PATCHES, scriptPatterns, forUrl, apply, SAME_JSON };
