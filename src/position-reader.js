/* Position readout, page half. Runs in the game page's own script world,
   because the player's position only exists in the game's own code there.
   It is read-only: a few times a second, while the player is in the world,
   it copies the player's own position and region id onto <html> as a
   data-position-readout attribute, and does nothing else. No clicks, keys,
   network or game state is touched, and nobody else's position is read.
   position-readout.js draws the line from it.

     zone   the region id the game is in (ak_wsState.currentZoneId),
            "explore-p20-m11" for the hex at 20, -11
     x, y   where the player stands in that region, in metres from its
            centre, rounded to whole metres; x grows to the east, y to the
            north. The same numbers the game puts under "Local pose" on its
            Settings > Debug page, and the coordinates the region's map,
            buildings and market stalls use.

   The position comes from the game's own readCameraPoseSafe(), which the
   minimap's "You" arrow and the Debug page use and which the client sends as
   the player's pose; if that is missing, from ak_wsState.lastPose.

   "In the world" is exactly when the game shows its region panel (#zone-panel
   without the hidden attribute): the game hides it on the title screen, while
   loading and while its big menu is open. A region crossing also hides the
   line until it is over. Running it again restarts it;
   window.__positionReader.stop() switches it off.

   It also writes data-asciiwraps-view on <html>, for script mods' state
   feed (scriptmod-runtime.js), with two things the player sees on screen
   and the realm they play on:
     camera   "play", "telescope" (the game's telescope view, its
              #camera-telescope-mask shown) or "freecam" (its free camera,
              window.akCameraInspect set without the telescope mask)
     indoors  true while the game shows the inside of the building the
              player is in (its interior view, BrowserlandsInterior's active
              room; false when the player has the interior view off)
     realm    "eu", "na" or "ap" (the page's own BROWSERLANDS_RUNTIME.realm),
              or null
   looked at 4 times a second and written only when it changes. */
(() => {
  if (window.__positionReader) { window.__positionReader.start(); return true; }

  const ATTR = 'data-position-readout';
  const VIEW_ATTR = 'data-asciiwraps-view';
  const EVERY_MS = 250;
  let viewTimer = 0;
  const root = document.documentElement;
  let timer = 0;
  let panel = null;
  let looking = 0;

  function read() {
    if (!panel || panel.hidden || window.akZoneTransferActive === true) return null;
    const ws = window.ak_wsState;
    if (!ws || typeof ws !== 'object') return null;
    let x = NaN, y = NaN;
    try {
      const pose = typeof window.readCameraPoseSafe === 'function' ? window.readCameraPoseSafe() : null;
      if (pose) { x = Number(pose.x); y = Number(pose.y); }
    } catch { x = NaN; }
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      const last = ws.lastPose;
      x = Number(last && last.posX);
      y = Number(last && last.posY);
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const zone = typeof ws.currentZoneId === 'string' ? ws.currentZoneId.slice(0, 80) : '';
    return JSON.stringify({ zone, x: Math.round(x) || 0, y: Math.round(y) || 0 });
  }

  // Written only when the rounded numbers change, so standing still writes nothing.
  function update() {
    let value = null;
    try { value = read(); } catch { value = null; }
    if (value === null) { if (root.hasAttribute(ATTR)) root.removeAttribute(ATTR); }
    else if (root.getAttribute(ATTR) !== value) root.setAttribute(ATTR, value);
  }

  // The camera view and the interior view (for script mods' state feed).
  function readView() {
    let camera = 'play';
    if (window.akCameraInspect === true) {
      const mask = document.getElementById('camera-telescope-mask');
      camera = mask && !mask.hidden ? 'telescope' : 'freecam';
    }
    let indoors = false;
    // Only in the world (the region panel shown): the interior view is the game's there.
    if (panel && !panel.hidden) {
      try { const s = window.BrowserlandsInterior && window.BrowserlandsInterior.state && window.BrowserlandsInterior.state(); indoors = !!(s && s.active); }
      catch { indoors = false; }
    }
    const r = window.BROWSERLANDS_RUNTIME && window.BROWSERLANDS_RUNTIME.realm;
    return JSON.stringify({ camera, indoors, realm: ['eu', 'na', 'ap'].includes(r) ? r : null });
  }
  function updateView() {
    let value = null;
    try { value = readView(); } catch { value = null; }
    if (value === null) { if (root.hasAttribute(VIEW_ATTR)) root.removeAttribute(VIEW_ATTR); }
    else if (root.getAttribute(VIEW_ATTR) !== value) root.setAttribute(VIEW_ATTR, value);
  }

  // The timer runs only while the region panel is shown; the panel's hidden
  // attribute switches it on and off.
  function follow() {
    const shown = !!panel && !panel.hidden;
    if (shown && !timer) timer = setInterval(update, EVERY_MS);
    if (!shown && timer) { clearInterval(timer); timer = 0; }
    update();
  }
  const observer = new MutationObserver(follow);

  function start() {
    stop();
    panel = document.getElementById('zone-panel');
    if (!panel) {
      // Not built yet: look again in a second.
      looking = setTimeout(start, 1000);
      return;
    }
    observer.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    follow();
    if (!viewTimer) viewTimer = setInterval(updateView, EVERY_MS);
    updateView();
  }
  function stop() {
    observer.disconnect();
    clearInterval(timer); timer = 0;
    clearTimeout(looking); looking = 0;
    clearInterval(viewTimer); viewTimer = 0;
    if (root.hasAttribute(ATTR)) root.removeAttribute(ATTR);
    if (root.hasAttribute(VIEW_ATTR)) root.removeAttribute(VIEW_ATTR);
  }

  window.__positionReader = { start, stop };
  start();
  return true;
})();
