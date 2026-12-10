'use strict';
/* forge-screen: the source of patches.json (node scripts/build-optimizations.js
   writes it; never edit patches.json by hand).

   browserlands/react-shell.js, the forge screen (smithing):
   "forge-portrait" the drawing of the piece is brought to the new markup in
                    place, node by node, instead of being parsed again. Same
                    markup. offKey "forgePortrait".

   "forge-clock" and "forge-keys" were here until the game made both changes
   itself (the tick is called once a frame, and R and F no longer look at the
   stored tick). */

// ---------------------------------------------------------------- react-shell.js, the forge screen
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
  { id: 'forge-portrait', file: FILE, edits: [{ find: FP_FIND, replace: FP_REPLACE }], append: FORGE_PORTRAIT },
];
