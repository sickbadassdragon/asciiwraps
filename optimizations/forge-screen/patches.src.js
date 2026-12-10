'use strict';
/* forge-screen: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/react-shell.js, the forge screen (smithing):
   "forge-clock"    the screen's own tick function, which its 100 ms timer
                    calls, is also called once a frame. The Heat and Cool
                    buttons were left disabled for up to 100 ms after each new
                    250 ms tick (clicks on them were lost); they now open within
                    a frame. offKey "forgeClock".
   "forge-keys"     the R (heat) and F (cool) keys, refused by that same
                    possibly stale tick, look at the current tick (the same
                    check the game makes before sending) instead. The message
                    sent is the game's own, built by its own code.
                    offKey "forgeKeys".
   "forge-portrait" the drawing of the piece is brought to the new markup in
                    place, node by node, instead of being parsed again. Same
                    markup. offKey "forgePortrait".

   Moved word for word from src/game-patches.js (FC_*, FORGE_CLOCK, FK_*, FP_*, FORGE_PORTRAIT). */
const { OFF, lines } = require('../patch-helpers.js');

// ---------------------------------------------------------------- react-shell.js, the forge screen
// The forge screen keeps the current 250 ms tick in its state, updated by
//     let e=setInterval(mt,100);return()=>clearInterval(e)
// and disables Heat, Cool and the hardening steps' buttons (and ignores R and F) while that
// state says the tick of the last action has not passed. The state can be up
// to 100 ms old, so a click just after a new tick began was lost, although
// the game's own check before sending (in ht(), with a fresh mt()) and the
// server would take it. mt() is the game's own: it works out the tick and
// cools the piece to it, and is called again by every action anyway.
const FC_FIND = 'let e=setInterval(mt,100);return()=>clearInterval(e)';
const FC_REPLACE = 'let e=setInterval(mt,100),asciilandsClock=window.__asciilandsForgeClock?.(mt);return()=>{clearInterval(e);asciilandsClock?.()}';
const FORGE_CLOCK = `
;(function () {
  'use strict';
  // asciiwraps "forge-clock": see game-patches.js. Calls the forge's own tick
  // function once a frame while the forge screen's timer runs; the returned
  // function stops it. Switched off, the frames pass without a call.
  var off = function () { var o = globalThis.__asciilandsPerfOff; return !!(o && (o.all || o.forgeClock)); };
  var stats = { started: 0, calls: 0 };
  window.__asciilandsForgeClock = function (tick) {
    if (typeof tick !== 'function' || typeof requestAnimationFrame !== 'function') return null;
    var raf = 0, live = true;
    var step = function () {
      if (!live) return;
      raf = requestAnimationFrame(step);
      if (off()) return;
      stats.calls++;
      try { tick(); } catch (e) {}      // the game's own timer still calls it and reports
    };
    stats.started++;
    raf = requestAnimationFrame(step);
    return function () { live = false; cancelAnimationFrame(raf); };
  };
  window.__asciilandsForgeClock.stats = stats;
})();
`;

// "forge-keys": the same state also gates R and F. Next to it, the same
// check with the tick as it is now (the one ht() makes before it sends);
// R and F are refused only when both say so. In file order.
const FK_GATE_FIND = 'et=z||$e||!!t&&!ue||Ge&&S<x.current.next,';
const FK_GATE_REPLACE = FK_GATE_FIND + 'asciilandsGate=()=>{let n=mt();return z||n>=ve||!!t&&!ue||Ge&&n<x.current.next},';
const FK_HEAT_FIND = 'if(et||!ht([`h`]))return;';
const FK_HEAT_REPLACE = `if(et&&(${OFF('forgeKeys')}||asciilandsGate())||!ht([\`h\`]))return;`;
const FK_COOL_FIND = 'if(et||!b.current.heat||!ht([`c`]))return;';
const FK_COOL_REPLACE = `if(et&&(${OFF('forgeKeys')}||asciilandsGate())||!b.current.heat||!ht([\`c\`]))return;`;

// "forge-portrait": the piece's drawing is BrowserlandsForgedBlades.portraitSVG()
// set with dangerouslySetInnerHTML. Every heat change recolours every cell, so
// React set new HTML (about 900 SVG nodes) many times a second while working.
// The portrait's element gets a ref; the helper gives that one element its own
// innerHTML setter, which parses the new markup into a template and brings the
// live nodes to it (attributes, text, added or removed nodes). The result is
// the same markup; nodes that did not change are left alone.
const FP_FIND = 'className:`smith-portrait`+(a.small?` is-small`:``),dangerouslySetInnerHTML:p(s)';
const FP_REPLACE = 'className:`smith-portrait`+(a.small?` is-small`:``),ref:window.__asciilandsPortraitRef,dangerouslySetInnerHTML:p(s)';
const FORGE_PORTRAIT = `
;(function () {
  'use strict';
  // asciiwraps "forge-portrait": see game-patches.js. Switched off (or for the
  // first content, or on any error) the browser's own innerHTML setter runs.
  var off = function () { var o = globalThis.__asciilandsPerfOff; return !!(o && (o.all || o.forgePortrait)); };
  var native = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  if (!native || !native.set || !native.get) return;
  var stats = { morphed: 0, native: 0, failed: 0 };
  var tpl = null;
  function syncAttrs(a, b) {
    var i, at;
    for (i = a.attributes.length - 1; i >= 0; i--) {
      at = a.attributes[i];
      if (!b.hasAttributeNS(at.namespaceURI, at.localName)) a.removeAttributeNS(at.namespaceURI, at.localName);
    }
    for (i = 0; i < b.attributes.length; i++) {
      at = b.attributes[i];
      if (a.getAttributeNS(at.namespaceURI, at.localName) !== at.value) a.setAttributeNS(at.namespaceURI, at.name, at.value);
    }
  }
  function same(a, b) {
    return a.nodeType === b.nodeType && (a.nodeType !== 1 || (a.namespaceURI === b.namespaceURI && a.localName === b.localName));
  }
  // Brings the children of the live node a to those of b (b's nodes may move into a).
  function sync(a, b) {
    var x = a.firstChild, y = b.firstChild, nx, ny;
    while (x && y) {
      nx = x.nextSibling; ny = y.nextSibling;
      if (!same(x, y)) a.replaceChild(y, x);
      else if (x.nodeType === 1) { syncAttrs(x, y); sync(x, y); }
      else if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue;
      x = nx; y = ny;
    }
    while (x) { nx = x.nextSibling; a.removeChild(x); x = nx; }
    while (y) { ny = y.nextSibling; a.appendChild(y); y = ny; }
  }
  function set(html) {
    if (off() || !this.firstChild) { stats.native++; native.set.call(this, html); return; }
    try {
      tpl = tpl || document.createElement('template');
      native.set.call(tpl, html);
      sync(this, tpl.content);
      native.set.call(tpl, '');
      stats.morphed++;
    } catch (e) {
      stats.failed++;
      native.set.call(this, html);
    }
  }
  window.__asciilandsPortraitRef = function (el) {
    if (!el || Object.prototype.hasOwnProperty.call(el, 'innerHTML')) return;
    Object.defineProperty(el, 'innerHTML', { configurable: true, get: function () { return native.get.call(this); }, set: set });
  };
  window.__asciilandsPortraitRef.stats = stats;
})();
`;

const FILE = 'browserlands/react-shell.js';
module.exports = [
  { id: 'forge-clock', file: FILE, edits: [{ find: FC_FIND, replace: FC_REPLACE }], append: FORGE_CLOCK },
  {
    id: 'forge-keys',
    file: FILE,
    // In file order.
    edits: [
      { find: FK_GATE_FIND, replace: FK_GATE_REPLACE },
      { find: FK_HEAT_FIND, replace: FK_HEAT_REPLACE },
      { find: FK_COOL_FIND, replace: FK_COOL_REPLACE },
    ],
  },
  { id: 'forge-portrait', file: FILE, edits: [{ find: FP_FIND, replace: FP_REPLACE }], append: FORGE_PORTRAIT },
];
