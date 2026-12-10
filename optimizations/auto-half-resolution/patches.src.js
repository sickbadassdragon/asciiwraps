'use strict';
/* auto-half-resolution (CHANGES.md, Experimental optimizations fix 2): the source of
   patches.json (node scripts/build-optimizations.js writes it; never edit
   patches.json by hand). Experimental, off by default.

   browserlands/render-resolution.js: while the player has never picked a
   Resolution (no browserlands.canvasScale key at all), ratio() draws as if
   Half were picked when the drawing buffer is taller than 1600 px, or when
   the game's own WebGL context (window.ak_ctx; no second context is made)
   names an integrated GPU. The game's own Half step then decides as always:
   where the cell is already the smallest (6 px), Half does nothing and Full
   stays. The key is never written, the `scale` getter (which the game's
   frame-rate report reads) still says what the player stored, and the rule is
   worked out again on every resize, so nothing is remembered between loads.
   A player's own choice (Full or Half under Video > Resolution) always wins.
   browserlands/game-menu.js: the Resolution select shows Half while that
   applies, so picking Full there is one step and stores Full as the player's
   choice. render-resolution.js also keeps that select in step on a resize.
   offKey "autoHalf": set, ratio() is the game's own again from the next
   resize (or reload). */
const { OFF } = require('../patch-helpers.js');

// Integrated GPUs by their WebGL renderer string (Chromium wraps it as
// "ANGLE (Intel, Intel(R) UHD Graphics 620 ...)"). Separate cards that share
// a brand (Intel Arc A, Radeon RX/Pro/R9/VII, any NVIDIA) are ruled out first.
// Unknown strings count as not integrated. Exported for the tests.
const INTEGRATED = String.raw`name => {
    const s = String(name || '');
    if (/\b(?:nvidia|geforce|rtx|gtx|quadro)\b/i.test(s)) return false;
    if (/\barc\s*(?:\(tm\)|™)?\s+(?:pro\s+)?[ab]\d{2,3}/i.test(s)) return false;
    if (/\bradeon\s*(?:\(tm\)|™)?\s+(?:rx|pro|r9|vii)\b/i.test(s)) return false;
    return /\b(?:u?hd|iris)\b[^,]*graphics|\bintel\s*(?:\(r\)|®)?\s+graphics\b|\bradeon\s*(?:\(tm\)|™)?\s+graphics\b|\bvega\s*\d{1,2}\s+graphics\b|\badreno\b/i.test(s);
  }`;

const RR_STATE_FIND = "  try { scale = localStorage.getItem(scaleKey) === 'half' ? 'half' : 'full'; } catch {}";
const RR_STATE_REPLACE = [
  RR_STATE_FIND,
  '  // asciiwraps auto-half-resolution: Half while no Resolution was ever picked and the',
  '  // buffer is over 1600 px tall or the GPU is integrated. Never stored.',
  `  const asciiwrapsIntegrated = ${INTEGRATED};`,
  '  let asciiwrapsGpu = null;',
  '  const asciiwrapsUnchosen = () => { try { return localStorage.getItem(scaleKey) === null; } catch { return false; } };',
  '  const asciiwrapsAutoHalf = bufferHeight => {',
  `    if (${OFF('autoHalf')} || !asciiwrapsUnchosen()) return false;`,
  '    if (bufferHeight > 1600) return true;',
  '    if (asciiwrapsGpu === null) {',
  '      const gl = window.ak_ctx;',
  "      if (!gl || typeof gl.getExtension !== 'function' || gl.isContextLost()) return false;",
  "      let name = '';",
  "      try { const info = gl.getExtension('WEBGL_debug_renderer_info'); name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || ''); } catch {}",
  '      asciiwrapsGpu = asciiwrapsIntegrated(name);',
  '    }',
  '    return asciiwrapsGpu;',
  '  };',
  '  const asciiwrapsShow = auto => {',
  '    if (!asciiwrapsUnchosen()) return;',
  "    const select = document.getElementById('canvas-scale'), want = auto ? 'half' : 'full';",
  '    if (select && select.value !== want) select.value = want;',
  '  };',
].join('\n');

const RR_RATIO_FIND = "      if (scale !== 'half') return deviceRatio;";
const RR_RATIO_REPLACE = [
  "      const asciiwrapsAuto = scale !== 'half' && asciiwrapsAutoHalf(height * deviceRatio);",
  '      asciiwrapsShow(asciiwrapsAuto);',
  "      if (scale !== 'half' && !asciiwrapsAuto) return deviceRatio;",
].join('\n');

const RR_GETTER_FIND = '    get scale() { return scale; },';
const RR_GETTER_REPLACE = [
  RR_GETTER_FIND,
  "    get asciiwrapsAuto() { return scale !== 'half' && asciiwrapsAutoHalf(innerHeight * (window.akNativePixelRatio || window.devicePixelRatio || 1)); },",
].join('\n');

const GM_FIND = "    scaleSelect.value=renderScale?.scale==='half'?'half':'full';";
const GM_REPLACE = `    scaleSelect.value=renderScale?.scale==='half'||(!${OFF('autoHalf')}&&renderScale?.asciiwrapsAuto===true)?'half':'full';`;

module.exports = [
  {
    id: 'auto-half',
    file: 'browserlands/render-resolution.js',
    edits: [
      { find: RR_STATE_FIND, replace: RR_STATE_REPLACE },
      { find: RR_RATIO_FIND, replace: RR_RATIO_REPLACE },
      { find: RR_GETTER_FIND, replace: RR_GETTER_REPLACE },
    ],
  },
  {
    id: 'auto-half-menu',
    file: 'browserlands/game-menu.js',
    edits: [{ find: GM_FIND, replace: GM_REPLACE }],
  },
];
// For scripts/optimizations-tests.js (not part of patches.json).
Object.defineProperty(module.exports, 'INTEGRATED', { value: INTEGRATED, enumerable: false });
