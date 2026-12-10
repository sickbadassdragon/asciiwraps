'use strict';
/* structure-updates: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   For every structure in a state message, game_web_app.js compares the old
   and new copy with
       JSON.stringify(previousStructure) !== JSON.stringify(st)
   which turns both into text every time. The patch asks a structural
   comparison instead (window.__asciilandsSameJson, appended to the same
   script). It only says "same" when the two would give exactly the same JSON
   (same keys in the same order, same values); anything unusual counts as
   "different", which is what the game did anyway. It has no off key: the
   comparison gives the game's own answer, and the patch goes at the next
   reload once the mod is off.

   Moved word for word from src/game-patches.js (SAME_JSON, "structure-compare"). */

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

module.exports = [
  {
    id: 'structure-compare',
    file: 'game_web_app.js',
    edits: [{
      find: 'JSON.stringify(previousStructure) !== JSON.stringify(st)',
      // Falls back to the game's own comparison if the helper is missing.
      replace: '!(window.__asciilandsSameJson ? window.__asciilandsSameJson(previousStructure, st) : JSON.stringify(previousStructure) === JSON.stringify(st))',
    }],
    append: SAME_JSON,
  },
];
