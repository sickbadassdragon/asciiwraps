/* Position readout. Runs on the game page in the app's own isolated script
   world, so it shares the page's elements but none of the game's code.

   It READS data-position-readout on <html>, which position-reader.js writes
   (the player's own region id and position, nothing else), and the minimap
   panel's place on screen, to sit just under it.
   It WRITES one element, div#position-readout, a short line such as
       Region 19, -12 · x 312 y -45
   and a <style> with its default look. Every default rule is wrapped in
   :where(), so any rule in a theme's or the player's custom.css wins.

   It never clicks, presses keys, sends anything or changes the game's state,
   and it points at nothing: no targets, no distances.
   Running it again restarts it; globalThis.__positionReadout.stop() removes
   it. */
(() => {
  const self = globalThis;
  if (self.__positionReadout) { self.__positionReadout.start(); return true; }

  const ATTR = 'data-position-readout';
  const ID = 'position-readout';
  const STYLE_ID = 'position-readout-style';

  // The look. Restyle in custom.css with these variables or with your own
  // rules on #position-readout (see README.txt, "Position readout").
  //   --position-readout-anchor-top / -right are set by this script from the
  //   minimap's place; a rule that sets top, right, left or bottom itself
  //   moves the line anywhere.
  const CSS = `
:where(#position-readout) {
  --position-readout-font: var(--menu-font, monospace);
  --position-readout-size: 12px;
  --position-readout-color: #f1ead0;
  --position-readout-label: #b8b196;
  --position-readout-bg: rgba(9, 14, 11, 0.74);
  --position-readout-border: rgba(229, 214, 162, 0.30);
  --position-readout-gap: 6px;
  position: fixed;
  top: calc(var(--position-readout-anchor-top, 250px) + var(--position-readout-gap));
  right: var(--position-readout-anchor-right, 20px);
  z-index: 40;
  padding: 3px 8px 4px;
  font: 400 var(--position-readout-size)/1.25 var(--position-readout-font);
  font-variant-numeric: tabular-nums;
  color: var(--position-readout-color);
  background: var(--position-readout-bg);
  border: 1px solid var(--position-readout-border);
  border-radius: 2px;
  text-shadow: 0 1px 1px rgba(0, 0, 0, 0.9);
  white-space: nowrap;
  pointer-events: none;
  user-select: none;
}
:where(#position-readout .position-readout-label) { color: var(--position-readout-label); }
:where(#position-readout .position-readout-sep) { color: var(--position-readout-label); padding: 0 0.35em; }
:where(#position-readout .position-readout-x, #position-readout .position-readout-y) {
  display: inline-block;
  min-width: 4ch;
  text-align: right;
}
:where(#position-readout[hidden]) { display: none !important; }
`;

  let box = null;
  let shown = '';

  function make(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }

  function ensure() {
    if (!document.getElementById(STYLE_ID)) {
      const style = make('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      (document.head || document.documentElement).appendChild(style);
    }
    if (box && box.isConnected) return box;
    box = document.getElementById(ID);
    if (box && !box.querySelector('.position-readout-hex')) { box.remove(); box = null; }
    if (!box) {
      box = make('div', 'position-readout');
      box.id = ID;
      box.hidden = true;
      box.setAttribute('aria-hidden', 'true');
      box.append(
        make('span', 'position-readout-label', 'Region'), ' ',
        make('span', 'position-readout-hex'),
        make('span', 'position-readout-sep', '·'),
        make('span', 'position-readout-label', 'x'), ' ',
        make('span', 'position-readout-x'), ' ',
        make('span', 'position-readout-label', 'y'), ' ',
        make('span', 'position-readout-y'),
      );
      (document.body || document.documentElement).appendChild(box);
    }
    shown = '';
    return box;
  }

  // "explore-p19-m12" -> "19, -12", as the game's world map writes a
  // region's coordinates. Any other id is shown as it is.
  function hexOf(zone) {
    const m = /^explore-([pm])(\d+)-([pm])(\d+)$/.exec(zone || '');
    if (!m) return zone || '?';
    const q = (m[1] === 'm' ? -1 : 1) * Number(m[2]);
    const r = (m[3] === 'm' ? -1 : 1) * Number(m[4]);
    return (q || 0) + ', ' + (r || 0);
  }

  // Just under the minimap, right edges lined up. Measured each time the
  // numbers change (a few times a second at most), so a theme or the game's
  // minimap size moving the minimap is followed.
  function place() {
    const map = document.getElementById('minimap-panel');
    const rect = map && !map.hidden ? map.getBoundingClientRect() : null;
    if (rect && rect.height > 0 && rect.width > 0) {
      box.style.setProperty('--position-readout-anchor-top', Math.round(rect.bottom) + 'px');
      box.style.setProperty('--position-readout-anchor-right', Math.max(0, Math.round(innerWidth - rect.right)) + 'px');
    } else {
      box.style.removeProperty('--position-readout-anchor-top');
      box.style.removeProperty('--position-readout-anchor-right');
    }
  }

  function render() {
    const raw = document.documentElement.getAttribute(ATTR);
    let data = null;
    try { data = JSON.parse(raw || 'null'); } catch { data = null; }
    const ok = data && typeof data === 'object' && Number.isFinite(data.x) && Number.isFinite(data.y);
    if (!ok) {
      // Nothing is added to the page until there is a position to show.
      if (box && !box.hidden) box.hidden = true;
      shown = '';
      return;
    }
    ensure();
    if (raw !== shown) {
      shown = raw;
      const set = (cls, text) => {
        const el = box.querySelector('.' + cls);
        if (el && el.textContent !== text) el.textContent = text;
      };
      set('position-readout-hex', hexOf(String(data.zone || '')));
      set('position-readout-x', String(data.x));
      set('position-readout-y', String(data.y));
    }
    place();
    if (box.hidden) box.hidden = false;
  }

  // Only <html>'s own attribute is watched, not the page below it.
  const observer = new MutationObserver(render);

  function start() {
    observer.disconnect();
    observer.observe(document.documentElement, { attributes: true, attributeFilter: [ATTR] });
    addEventListener('resize', render);
    render();
  }
  function stop() {
    observer.disconnect();
    removeEventListener('resize', render);
    document.getElementById(ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();
    box = null;
    shown = '';
  }

  self.__positionReadout = { start, stop };
  start();
  return true;
})();
