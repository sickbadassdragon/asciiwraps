/* screenshot-camera (Screenshot camera): the page half. Runs in the game's
   own page while the mod is on. Until far-terrain 2.0.0 this was part of
   far-terrain (its 1.9.0 camera); it is its own mod now and needs no other.
   CAMERA.md has the whole of it.

   The camera: a second tool beside the telescope, on its own key (F7 by
   default, Settings > Controls; held, as in 1.0.0 (1.1.0 toggled)): the
   telescope's view (camera-lab mode 1) with four corner marks instead of the
   oval (patches.json "screenshot-camera-view"). F7 in the telescope turns
   its oval into the camera; F7 in the game's free camera (camera-lab mode 2)
   hides that camera's key list and the HUD and keeps it free. - and = (and
   the numpad's - and +) zoom (1.1.0; 1.2.0: not in the free camera, which
   keeps its own zoom); with the camera up its keys are its
   own, even those bound to world controls (camGate). In it a key (Space) saves a photo at 1 to 4
   times the pixels ([ and ] choose; 2 by default; capped by the GPU's
   limits), and as many more glyphs as the game's engine can draw of the same
   view (photoPlan, 1.3.0): both go up for the photo's frames only, the
   composed canvas is read right after the compositor draws, both are put
   back, and a worker makes the PNG, which the
   app saves into Pictures\Asciilands (asciiwraps:save-photo, only while this
   mod's game code runs: src/photo-save.js).

   With far-terrain (both optional; neither mod needs the other). The camera
   is the telescope's own mode, so far-terrain's far land, buildings, torches
   and night sky show in it as in the telescope. The two page scripts share
   a small contract on window, both sides reading the other only if present:
   - published here, read by far-terrain:
       window.__asciiwrapsCameraGlyph  the glyph scale G (an integer 2 to 4,
         rounded: how many times the screen's columns the photo has)
         while a dense photo is taken, deleted otherwise. far-terrain's sky
         and torch glyphs are then drawn in glyph cells of G x G cells, so a
         photo keeps the stars' count and size as seen in play. Absent:
         far-terrain draws as with G 1 (as it always does in play).
       window.__asciiwrapsCameraBusy  true from raising the density to
         putting it back. Read by the gpu-renderer patches (this mod's
         "screenshot-camera-checks" and far-terrain's trial and parity
         patches): those frames start no slow-readback trial, count in none,
         and no misdraw check starts or reads during them.
       window.__asciiwrapsCameraShots  photos begun so far (a misdraw check
         asked for before a photo and read after it is dropped).
   - published by far-terrain, read here (farLink below):
       window.__asciiwrapsFarTerrain.photo = { loading(), begin(), ready(b,
         raised), redraw() }: whether the far land of this view is still
         loading ({ done, chunks } or null), what it has drawn at a photo's
         start, whether the frame has its far land and torches at the
         raised size, and one fresh frame with a still camera. Absent (no
         far-terrain, an older one, or off): nothing to wait for, and the
         photo waits only for the canvas's new size and 3 frames.

   window.__asciiwrapsScreenshotCamera: { shoot, state, scale, stop, start }.
   window.__asciiwrapsCamera: { shown, key }, for the patched camera-lab.js.
   Off (offKey screenshotCamera): camera() does nothing (the patch checks),
   and pageOff stops this script. */
(() => {
  'use strict';
  // Run again when the mod is turned on again (the app runs this script again): the same camera, started again.
  if (window.__asciiwrapsScreenshotCamera) { try { window.__asciiwrapsScreenshotCamera.start(); } catch {} return; }

  // <cameraPure>
  // Pure (scripts/far-terrain-tests.js reads the block between the cameraPure marks).
  const CAM_SCALES = [1, 2, 3, 4], CAM_DEFAULT = 2, CAM_MAX_PIXELS = 64e6;
  // The scale a photo is taken at: the one chosen (1 to 4), lowered until the canvas (width x height pixels at scale 1)
  // fits the GPU's texture, renderbuffer and viewport limits on each side and CAM_MAX_PIXELS in all (the drawing buffer
  // and the compositor's scene texture are 4 bytes a pixel each, twice that with the readback). A limit not known counts
  // as WebGL's least (4096). { scale, max, capped: the chosen scale did not fit }.
  // pixels: another budget than CAM_MAX_PIXELS (Etched: CAM_MAX_ETCHED).
  function cameraScale(want, width, height, limits, pixels) {
    const W = Math.max(1, Math.floor(width) || 1), H = Math.max(1, Math.floor(height) || 1), l = limits || {};
    const pos = v => (Number(v) > 0 ? Number(v) : 4096);
    const vp = Array.isArray(l.maxViewport) || ArrayBuffer.isView(l.maxViewport) ? l.maxViewport : [];
    const side = Math.min(pos(l.maxTexture), pos(l.maxRenderbuffer));
    let max = 1;
    for (const s of CAM_SCALES) if (W * s <= Math.min(side, pos(vp[0])) && H * s <= Math.min(side, pos(vp[1])) && W * H * s * s <= (pixels || CAM_MAX_PIXELS)) max = s;
    const w = CAM_SCALES.includes(Math.round(want)) ? Math.round(want) : CAM_DEFAULT;
    return { scale: Math.min(w, max), max, capped: w > max };
  }
  // Etched draws the world into a multisampled target with a depth buffer, about 32 bytes a pixel: 24 million pixels are
  // 0.8 GB of graphics memory, and running out of it costs the game its graphics context.
  const CAM_MAX_ETCHED = 24e6;
  // What the engine can draw (1.3.0; read out of its own code): a frame of more than 1024 columns or rows is refused (the
  // page then drew the memory at address 0: bands of coloured noise), a render detail over 4 is taken as 1 (the photo
  // showed a view several times too wide), and a camera zoom over 8 is cut to 8 (the same, less).
  const CAM_MAX_CELLS = 1024, CAM_MAX_DETAIL = 4, CAM_MAX_VIEW = 8;
  // The photo's glyph cell in pixels: the smallest whose frame the engine can draw with the same view, never larger than
  // the screen's own cell at the photo's scale (the glyphs of the screen, sharper). The cell's maths is the game's own
  // Resize; the factor (the engine's zoom, in cells) is the screen's times how much smaller the cell looks, so the photo
  // frames exactly the screen's view (the game's detailFactor rounds: 3 % wider at 4x in a 1920 x 1080 window).
  //   p: { width, height (CSS), dpr, scale (pixels, 1 to 4), detail (akGraphicsDetail), mag (akViewMagnification),
  //        factor (akDetailFactor now), cell (now), ratio (canvas pixels per CSS pixel now), zoom (the camera's own, in the
  //        telescope's mode), views: [the engine's zooms now, which grow with the factor] }
  //   size(width, height, ratio), snap(cell): the game's.
  // { cell, cols, rows, factor, glyph } or null when no cell will do.
  function photoPlan(p, size, snap) {
    const ratio = p.dpr * p.scale, area = size(p.width, p.height, ratio), mag = Math.max(1, Number(p.mag) || 1);
    const same = Math.max(1, Math.ceil(p.cell * ratio / p.ratio - 1e-6)), last = same + 1;   // as large as on the screen
    const first = Math.min(same, Math.max(1, Math.ceil(p.height * ratio * mag / (124 * (Number(p.detail) || 1) * p.scale)))), now = size(p.width, p.height, p.ratio);
    // The authored glyph sizes end at 40 pixels: a larger cell is a whole number of the largest (its glyphs at 2 or 3 times), when that is clearly too small.
    const most = snap(1e6), fit = c => { const s = snap(c); return s === most && c > s * 1.25 ? Math.ceil(c / s) * s : s; };
    for (let c = first, tried = 0; c <= last; c++) {
      const cell = fit(c);
      if (cell === tried) continue; tried = cell;
      if (cell > same * 1.25) return null;   // glyphs clearly larger than the screen's: rather a lower scale
      const cols = Math.floor(area[0] / cell), rows = Math.floor(area[1] / cell);
      if (cols < 1 || rows < 1) return null;
      if (cols > CAM_MAX_CELLS || rows > CAM_MAX_CELLS) continue;
      const k = (p.cell / p.ratio) / (cell / ratio), factor = (Number(p.factor) || 1) * k;
      if (factor * Math.max(1, Number(p.zoom) || 1) > CAM_MAX_DETAIL * (1 + 1e-9)) continue;
      if ((p.views || []).some(v => v > 0 && v <= CAM_MAX_VIEW && v * k > CAM_MAX_VIEW * 1.0005)) continue;
      const glyph = Math.max(1, Math.min(4, Math.round(cols / Math.max(1, Math.floor(now[0] / p.cell)))));
      return { cell, cols, rows, factor, glyph };
    }
    return null;
  }
  // The next scale up (dir 1) or down (-1), within 1 to 4.
  const cameraStep = (scale, dir) => Math.max(CAM_SCALES[0], Math.min(CAM_SCALES[CAM_SCALES.length - 1], Math.round(scale) + (dir > 0 ? 1 : -1)));
  // A key code as the hint shows it.
  function keyName(code) {
    const named = { Space: 'Space', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', NumpadAdd: 'Num +', NumpadSubtract: 'Num -',
      Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`', PageUp: 'PgUp', PageDown: 'PgDn' };
    if (!code) return 'unbound';
    if (named[code]) return named[code];
    return String(code).replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
  }
  // The scale kept between runs: this mod's own key, else (once) the one far-terrain 1.9.x kept, so a player keeps the
  // scale chosen there. { scale, migrate: write it under the new key }. get(key) -> the stored text or null.
  const CAM_SCALE_KEY = 'asciiwraps.screenshotCamera.scale', CAM_SCALE_OLD = 'asciiwraps.farTerrain.cameraScale';
  function storedScale(get) {
    const own = Number(get(CAM_SCALE_KEY));
    if (CAM_SCALES.includes(own)) return { scale: own, migrate: false };
    const old = Number(get(CAM_SCALE_OLD));
    if (CAM_SCALES.includes(old)) return { scale: old, migrate: true };
    return { scale: CAM_DEFAULT, migrate: false };
  }
  // The camera's zoom (1.1.0; working since 1.3.0): times the view's own, CAM_ZOOM_MIN to CAM_ZOOM_MAX, a press a step of CAM_ZOOM_STEP
  // on the grid of its powers (so 1x is always on the way back), the ends clamped.
  const CAM_ZOOM_MIN = 0.25, CAM_ZOOM_MAX = 4, CAM_ZOOM_STEP = 1.25;
  function zoomStep(z, dir) {
    const now = Number(z) > 0 ? Number(z) : 1, d = dir > 0 ? 1 : dir < 0 ? -1 : 0;
    const n = Math.round(Math.log(now) / Math.log(CAM_ZOOM_STEP) + 1e-9) + d;
    let next = Math.pow(CAM_ZOOM_STEP, n);
    if (Math.abs(next - 1) < 1e-9) next = 1;
    return Math.max(CAM_ZOOM_MIN, Math.min(CAM_ZOOM_MAX, next));
  }
  // What a key press does for the camera (1.1.0). b: the rows' keys { camera, shot, bigger, smaller, zoomIn, zoomOut };
  // up: the camera is up; free: in the free camera. The camera's own key (held, 1.2.0) brings it up in any camera mode
  // ('hold': up, or kept up); the rest are the camera's only while it is up, and then whatever else is bound to them
  // (none reaches the game: the caller stops them). The numpad's + and - zoom too (= with Shift is the same key, Equal),
  // unless bound to another of the camera's rows. In the free camera (1.2.0) no zoom keys: the free camera keeps its own
  // zoom and the keys stay as the game has them. '' for not the camera's.
  function camKeyAction(code, b, up, free) {
    if (!code) return '';
    if (code === b.camera) return 'hold';
    if (!up) return '';
    if (code === b.shot) return 'shot';
    if (code === b.bigger) return 'bigger';
    if (code === b.smaller) return 'smaller';
    if (free) return '';
    if (code === b.zoomIn) return 'in';
    if (code === b.zoomOut) return 'out';
    if (code === 'NumpadAdd') return 'in';
    if (code === 'NumpadSubtract') return 'out';
    return '';
  }
  // The keys the camera takes over while it is up (all but its own key and Esc and Tab, which still leave; in the free
  // camera, 1.2.0, not the zoom keys): unique, bound ones only.
  function camOverride(b, free) {
    const out = [];
    for (const k of free ? [b.shot, b.bigger, b.smaller] : [b.shot, b.bigger, b.smaller, b.zoomIn, b.zoomOut, 'NumpadAdd', 'NumpadSubtract'])
      if (k && typeof k === 'string' && /^[A-Za-z0-9]+$/.test(k) && k !== b.camera && k !== 'Escape' && k !== 'Tab' && !out.includes(k)) out.push(k);
    return out;
  }
  // </cameraPure>

  // <farLink>
  // far-terrain's side of a photo (see the top), or what holds without it: nothing loading, nothing drawn, ready.
  // Pure (scripts/far-terrain-tests.js reads the block between the farLink marks).
  const NO_FAR = Object.freeze({ loading: () => null, begin: () => ({ far: false, torches: 0 }), ready: () => true, redraw: () => {} });
  function farLink(ft) {
    const p = ft && typeof ft === 'object' ? ft.photo : null;
    if (!p || typeof p.loading !== 'function' || typeof p.begin !== 'function' || typeof p.ready !== 'function') return NO_FAR;
    return {
      loading: () => { try { return p.loading() || null; } catch { return null; } },
      begin: () => { try { return p.begin() || NO_FAR.begin(); } catch { return NO_FAR.begin(); } },
      ready: (b, raised) => { try { return !!p.ready(b, raised); } catch { return true; } },
      redraw: () => { try { if (typeof p.redraw === 'function') p.redraw(); } catch {} },
    };
  }
  // </farLink>

  // The Controls page rows (the game's own key bindings, Settings > Controls; stored with the game's other bindings):
  // the camera itself (held, as the telescope; 1.1.0 toggled) and, read only while the camera is up (context rows: they may
  // share a key with the world's controls, and in the camera they are the camera's), the photo, the scale and (1.1.0)
  // the zoom keys. The ids are the ones far-terrain 1.9.x used, so a rebind made then is kept.
  const CAM_ROWS = { camera: 'asciiwrapsCamera', shot: 'asciiwrapsCameraShot', bigger: 'asciiwrapsCameraBigger', smaller: 'asciiwrapsCameraSmaller',
    zoomIn: 'asciiwrapsCameraZoomIn', zoomOut: 'asciiwrapsCameraZoomOut' };
  const cam = { stopped: false, glyph: 1, busy: false, saving: false, up: false, hint: null, toast: null, toastTimer: 0, bound: false, bindTries: 0, status: '',
    last: null, enc: null, encId: 0, encWait: new Map(), scale: CAM_DEFAULT, gate: false, savedAt: -1e9 };
  try {
    const s = storedScale(k => localStorage.getItem(k));
    cam.scale = s.scale;
    if (s.migrate) { localStorage.setItem(CAM_SCALE_KEY, String(s.scale)); localStorage.removeItem(CAM_SCALE_OLD); }
  } catch {}
  const camLab = () => window.BrowserlandsCameraLab;
  const far = () => farLink(window.__asciiwrapsFarTerrain);
  // The glyph scale far-terrain reads (see the top): set only while a dense photo is taken.
  function setGlyph(G) {
    cam.glyph = G;
    if (G > 1) window.__asciiwrapsCameraGlyph = G; else delete window.__asciiwrapsCameraGlyph;
  }
  function setBusy(on) {
    if (on) window.__asciiwrapsCameraShots = (window.__asciiwrapsCameraShots | 0) + 1;
    window.__asciiwrapsCameraBusy = !!on;
  }
  function camBind() {
    if (cam.stopped || cam.bound) return;
    const B = window.BrowserlandsBindings;
    if (!B || typeof B.register !== 'function') { if (++cam.bindTries < 240) setTimeout(camBind, 500); return; }
    cam.bound = true;
    B.register(CAM_ROWS.camera, { title: 'Camera (hold; screenshot camera)', key: 'F7', down: () => camHold(true), up: () => camHold(false) });
    B.register(CAM_ROWS.shot, { title: 'Camera: take photo', key: 'Space', context: true });
    B.register(CAM_ROWS.bigger, { title: 'Camera: larger photo', key: 'BracketRight', context: true });
    B.register(CAM_ROWS.smaller, { title: 'Camera: smaller photo', key: 'BracketLeft', context: true });
    B.register(CAM_ROWS.zoomIn, { title: 'Camera: zoom in', key: 'Equal', context: true });
    B.register(CAM_ROWS.zoomOut, { title: 'Camera: zoom out', key: 'Minus', context: true });
  }
  // F7 held (1.2.0, as in 1.0.0): up while held. The press and the release may each come from the Controls row and from
  // the patched camera-lab.js (whichever sees it first); camera(true) when up and camera(false) when down do nothing.
  function camHold(on) {
    if (cam.stopped) return;
    const lab = camLab();
    if (!lab || typeof lab.camera !== 'function') { if (on) camToast('The camera needs a reload of the game (Ctrl+R) to start.', true); return; }
    lab.camera(on);
  }
  const camFree = () => { try { const l = camLab(); return !!l && typeof l.cameraView === 'function' && l.cameraView() === 'free'; } catch { return false; } };
  const camBinding = id => { try { return window.BrowserlandsBindings ? window.BrowserlandsBindings.binding(id) : ''; } catch { return ''; } };
  const camKeys = () => {
    const b = {};
    for (const k of Object.keys(CAM_ROWS)) b[k] = camBinding(CAM_ROWS[k]);
    return b;
  };
  // While the camera is up its keys are its own, even those bound to a world control (1.1.0). The game's Controls may
  // see a key before camera-lab.js does, so the app's preload (src/preload.js), whose key listener comes before every
  // script of the game's, is told which keys (the data-asciiwraps-camera-keys attribute, plain key codes, only while
  // the camera is up): it stops those (no Ctrl, Alt or the system key held, not in a text field) before anything of
  // the game's sees them, and hands each press here (the asciiwraps-camera-key event, the code in
  // data-asciiwraps-camera-key). Without the app's preload (an older app), camera-lab.js's key hook still gives the
  // camera its keys whenever it sees them first.
  const CAM_GATE = 'data-asciiwraps-camera-keys', CAM_GATE_KEY = 'data-asciiwraps-camera-key';
  function camGate(on) {
    const el = document.documentElement;
    if (!el) return;
    if (on && !cam.stopped) el.setAttribute(CAM_GATE, camOverride(camKeys(), camFree()).join(' ')); else el.removeAttribute(CAM_GATE);
    cam.gate = !!on && !cam.stopped;
  }
  function camGateKey() {
    const el = document.documentElement, v = el ? el.getAttribute(CAM_GATE_KEY) || '' : '';
    if (el) el.removeAttribute(CAM_GATE_KEY);
    const m = /^([A-Za-z0-9]+) ([01])$/.exec(v);
    if (!m || !cam.gate) return;
    camApi.key({ code: m[1], repeat: m[2] === '1' }, true, camFree());
  }
  document.addEventListener('asciiwraps-camera-key', camGateKey);
  const camEtched = () => { try { const E = window.Browserlands && window.Browserlands.effects; return !!(E && typeof E.quiet === 'function' && E.quiet()); } catch { return false; } };
  // The engine's numbers, 0 when it does not have them.
  const engine = (name, ...a) => { try { return Number(window.Module['_' + name](...a)) || 0; } catch { return 0; } };
  // How to draw a photo of F times the screen's pixels now (photoPlan), or null.
  function camPlan(F, dpr) {
    const RR = window.BrowserlandsRenderResolution, lab = camLab(), H = innerHeight, mag = Math.max(1, Number(window.akViewMagnification) || 1);
    const cell = Number(window.ak_cell_height) || 0, ratio = Number(window.ak_ratio) || dpr, free = camFree();
    if (!cell) return null;
    const views = [engine('AK_GetGameplayCameraZoom')];
    if (free) views.push(engine('AK_CameraExperimentValue', 6));
    return photoPlan({ width: innerWidth, height: H, dpr, scale: F, detail: window.akGraphicsDetail, mag, factor: window.akDetailFactor, cell, ratio,
      zoom: !free && lab && typeof lab.zoomNow === 'function' ? lab.zoomNow() : 1, views },
    (w, h, r) => RR.size(w, h, r), c => (window.akSnapCell ? window.akSnapCell(c) : c));
  }
  // Limits of the game's canvas context, the base canvas (Full resolution, the device's pixels) and the scale it allows.
  function camFit() {
    const gl = window.ak_ctx, l = {};
    try { if (gl && !gl.isContextLost()) { l.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE); l.maxRenderbuffer = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE); l.maxViewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS); } } catch {}
    const dpr = Number(window.akNativePixelRatio) || window.devicePixelRatio || 1, etched = camEtched();
    return { ...cameraScale(cam.scale, innerWidth * dpr, innerHeight * dpr, l, etched ? CAM_MAX_ETCHED : 0), dpr, etched, limits: l };
  }
  function camHintEl() {
    let h = cam.hint;
    if (!h || !h.isConnected) {
      h = cam.hint = document.createElement('div');
      h.id = 'asciiwraps-camera-hint'; h.setAttribute('aria-hidden', 'true'); h.hidden = true;
      Object.assign(h.style, { position: 'fixed', left: '50%', bottom: '12px', transform: 'translateX(-50%)', zIndex: '2147483000', pointerEvents: 'none',
        font: '12px Consolas, monospace', color: 'rgba(232,230,220,.72)', background: 'rgba(0,0,0,.28)', padding: '2px 9px', borderRadius: '3px', whiteSpace: 'pre' });
      (document.body || document.documentElement).append(h);
    }
    return h;
  }
  function camHint() {
    if (!cam.up) { if (cam.hint) cam.hint.hidden = true; return; }
    const f = camFit(), h = camHintEl();
    const scale = f.capped ? f.max + '× (' + cam.scale + '× is too large here)' : f.scale + '×';
    // The camera's keys are its own while it is up (1.1.0), so no word about world controls that share them.
    const b = camKeys(), lab = camLab();
    let zoom = 0;
    try { zoom = lab && typeof lab.zoomNow === 'function' ? Number(lab.zoomNow()) || 0 : 0; } catch {}
    // No zoom in the free camera (1.2.0): it keeps its own (zoomNow 0 there).
    h.textContent = cam.status || (keyName(b.shot) + ': photo ' + scale + '   ' + keyName(b.smaller) + ' ' + keyName(b.bigger) + ': scale' +
      (zoom > 0 && !camFree() ? '   ' + keyName(b.zoomOut) + ' ' + keyName(b.zoomIn) + ': zoom ' + (Math.round(zoom * 100) / 100) + '×' : ''));
    h.hidden = false;
  }
  function camToast(text, error) {
    let t = cam.toast;
    if (!t || !t.isConnected) {
      t = cam.toast = document.createElement('div');
      t.id = 'asciiwraps-camera-toast'; t.setAttribute('role', 'status');
      Object.assign(t.style, { position: 'fixed', left: '50%', top: '14px', transform: 'translateX(-50%)', zIndex: '2147483001', pointerEvents: 'none',
        font: '13px Consolas, monospace', padding: '4px 12px', borderRadius: '3px', whiteSpace: 'pre' });
      (document.body || document.documentElement).append(t);
    }
    t.textContent = text; t.hidden = false;
    Object.assign(t.style, error ? { color: '#ffd9cf', background: 'rgba(90,20,12,.82)' } : { color: '#e8f2e4', background: 'rgba(14,30,18,.78)' });
    clearTimeout(cam.toastTimer);
    cam.toastTimer = setTimeout(() => { t.hidden = true; }, error ? 6000 : 3500);
  }
  function camStyle() {
    if (document.getElementById('asciiwraps-camera-style')) return;
    const st = document.createElement('style');
    st.id = 'asciiwraps-camera-style';
    st.textContent = '#camera-telescope-mask.asciiwraps-camera .scope-rim{background:transparent;opacity:.8}';
    (document.head || document.documentElement).append(st);
  }
  function camZoom(dir) {
    const lab = camLab();
    if (!lab || typeof lab.zoom !== 'function' || typeof lab.zoomNow !== 'function') return;
    try { const z = Number(lab.zoomNow()); if (z > 0) lab.zoom(zoomStep(z, dir)); } catch {}
    camHint();
  }
  function camStep(dir) {
    cam.scale = cameraStep(cam.scale, dir);
    try { localStorage.setItem(CAM_SCALE_KEY, String(cam.scale)); } catch {}
    camHint();
  }
  // From the patched camera-lab.js.
  const camApi = window.__asciiwrapsCamera = {
    shown(on) {
      cam.up = !!on && !cam.stopped; if (!cam.busy) cam.status = '';
      camGate(cam.up);
      // The corner marks: the telescope rim's colour without its dark cell background (camStyle).
      const mk = document.getElementById('camera-telescope-mask');
      if (mk) { camStyle(); mk.classList.toggle('asciiwraps-camera', cam.up); }
      camHint();
    },
    // A key press in a camera mode (up: the camera is up): true if it was the camera's (the caller stops it).
    key(e, up, free) {
      if (cam.stopped) return false;
      const act = camKeyAction(e.code, camKeys(), up === undefined ? cam.up : !!up, free === undefined ? camFree() : !!free);
      if (act === 'hold') { if (!e.repeat) camHold(true); return true; }
      if (act === 'shot') { if (!e.repeat) shoot(); return true; }
      if (act === 'bigger') { if (!e.repeat && !cam.busy) camStep(1); return true; }
      if (act === 'smaller') { if (!e.repeat && !cam.busy) camStep(-1); return true; }
      if (act === 'in' || act === 'out') { if (!cam.busy) camZoom(act === 'in' ? 1 : -1); return true; }
      return false;
    },
  };
  camBind();

  // A photo waits for far-terrain's land of this view while it loads (CAM_LOAD_MS at most); then the frame settles at
  // the raised size (CAM_SETTLE_MAX frames or CAM_SETTLE_MS at most).
  const CAM_LOAD_MS = 8000, CAM_SETTLE_MAX = 12, CAM_SETTLE_MS = 6000;
  // The PNG encoder: a worker (the page's main thread only reads the pixels): rows flipped (WebGL reads bottom up),
  // then OffscreenCanvas.convertToBlob.
  function camEncoder() {
    if (cam.enc) return cam.enc;
    const main = () => {
      self.onmessage = async ev => {
        const { id, w, h, buf } = ev.data;
        try {
          const px = new Uint8ClampedArray(buf), row = w * 4, tmp = new Uint8ClampedArray(row);
          for (let a = 0, b = h - 1; a < b; a++, b--) {
            tmp.set(px.subarray(a * row, a * row + row)); px.copyWithin(a * row, b * row, b * row + row); px.set(tmp, b * row);
          }
          for (let i = 3; i < px.length; i += 4) px[i] = 255;
          const t0 = performance.now(), c = new OffscreenCanvas(w, h);
          c.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
          const out = await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer();
          self.postMessage({ id, png: out, ms: performance.now() - t0 }, [out]);
        } catch (err) { self.postMessage({ id, error: String(err && err.message || err) }); }
      };
    };
    const url = URL.createObjectURL(new Blob(['(' + main.toString() + ')()'], { type: 'text/javascript' }));
    const w = cam.enc = new Worker(url, { name: 'asciiwraps-camera-png' });
    URL.revokeObjectURL(url);
    w.onmessage = e => { const f = cam.encWait.get(e.data.id); if (f) { cam.encWait.delete(e.data.id); f(e.data); } };
    w.onerror = e => { for (const f of cam.encWait.values()) f({ error: e.message || 'encoder failed' }); cam.encWait.clear(); };
    return w;
  }
  // A minute at most for the encoder, and for the app to save it (a photo that never ends would block the next).
  const within = (p, what) => { let t = 0; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(what + ' took too long')), 60000); })]).finally(() => clearTimeout(t)); };
  function camEncode(px, w, h) {
    return new Promise((resolve, reject) => {
      const id = ++cam.encId;
      cam.encWait.set(id, m => (m.error ? reject(new Error(m.error)) : resolve(m)));
      camEncoder().postMessage({ id, w, h, buf: px.buffer }, [px.buffer]);
    });
  }
  // Reads the composed canvas (the world viewport's rectangle of it) right after the compositor's draw, in the same
  // task (the drawing buffer is not kept past it). Bottom-up RGBA.
  function camRead(gl) {
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, vp = window.akWorldViewport;
    const ok = vp && vp.w > 0 && vp.h > 0;
    const x = ok ? Math.round(vp.x * W) : 0, y = ok ? Math.round(vp.y * H) : 0;
    const w = ok ? Math.min(W - x, Math.round(vp.w * W)) : W, h = ok ? Math.min(H - y, Math.round(vp.h * H)) : H;
    const two = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const fbKind = two ? gl.READ_FRAMEBUFFER : gl.FRAMEBUFFER, fb = gl.getParameter(two ? gl.READ_FRAMEBUFFER_BINDING : gl.FRAMEBUFFER_BINDING);
    const pack = two ? gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) : null, align = gl.getParameter(gl.PACK_ALIGNMENT);
    const px = new Uint8Array(w * h * 4);
    // An error of the game's own from before would be read as this one's.
    for (let i = 0; i < 16 && gl.getError() !== gl.NO_ERROR; i++);
    try {
      gl.bindFramebuffer(fbKind, null); if (two) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
      gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    } finally {
      gl.bindFramebuffer(fbKind, fb); if (two) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack); gl.pixelStorei(gl.PACK_ALIGNMENT, align);
    }
    const err = gl.getError();
    if (err !== gl.NO_ERROR) throw new Error('reading the canvas failed (GL error ' + err + ')');
    // Nothing at all in it (every pixel looked at is 0): no picture, never saved as one.
    let any = false;
    for (let i = 0, step = Math.max(1, Math.floor(w * h / 20000)) * 4; i < px.length && !any; i += step) any = !!(px[i] | px[i + 1] | px[i + 2]);
    if (!any) throw new Error('the picture came out empty');
    return { px, w, h };
  }
  // A photo. Never lowers anything the game draws: pixels and glyphs go up for the photo's frames only, then exactly back.
  async function shoot() {
    const lab = camLab(), RR = window.BrowserlandsRenderResolution, E = window.Browserlands && window.Browserlands.effects, gl = window.ak_ctx;
    if (cam.busy || cam.saving || cam.stopped) return;
    if (!lab || !lab.cameraUp || !lab.cameraUp() || !RR || typeof RR.ratio !== 'function' || typeof window.Resize !== 'function' || !E || typeof E.finish !== 'function' || !gl || gl.isContextLost()) return;
    const save = window.__asciiwrapsPhoto && window.__asciiwrapsPhoto.save;
    if (typeof save !== 'function') { camToast('Photos need Asciilands Desktop with photo saving (this app is older).', true); return; }
    cam.busy = true;
    const m = { scale: 0, glyph: 1, capped: false, lowered: 0, etched: false, loadWaitMs: 0, settleFrames: 0, settleMs: 0, settled: false, readMs: 0, hitchMs: 0, restoreMs: 0,
      encodeMs: 0, saveMs: 0, width: 0, height: 0, bytes: 0, cells: '', cellsBefore: '', detail: 0, detailBefore: 0, far: false, torches: 0, error: '' };
    const own = k => (Object.prototype.hasOwnProperty.call(RR, k) ? RR[k] : undefined);
    const before = { ratio: own('ratio'), detailFactor: own('detailFactor') };
    const finish = E.finish;
    let raised = false, wrapped = null, tRaise = 0, giveUp = null;
    const zoomApply = () => { try { if (typeof lab.zoomApply === 'function') lab.zoomApply(); } catch {} };
    // Back exactly as it was: the resolution's own ratio() (which sets its cell again) and detailFactor(), the glyph scale, one Resize and
    // a fresh frame. The density setting (akGraphicsDetail) is never touched (1.3.0).
    const restore = () => {
      if (wrapped) { if (E.finish === wrapped) E.finish = finish; wrapped = null; }
      if (!raised) return;
      raised = false;
      const t = performance.now();
      for (const k of ['ratio', 'detailFactor']) if (before[k] === undefined) delete RR[k]; else RR[k] = before[k];
      setGlyph(1);
      try { window.Resize(null); zoomApply(); } catch (err) { m.error = m.error || 'restore: ' + (err && err.message || err); }
      far().redraw();
      m.restoreMs = +(performance.now() - t).toFixed(1);
      m.hitchMs = +(performance.now() - tRaise).toFixed(1);
    };
    // Whatever happens, 30 s and the photo is given up: everything back, and the promise it waits on ends (1.3.0: it
    // could wait for ever, and the camera took no more photos).
    const watchdog = setTimeout(() => { restore(); if (giveUp) giveUp(new Error('it took too long')); }, 30000);
    try {
      // 1. far-terrain mid-load (if it is there): wait for the land in view.
      const t0 = performance.now();
      for (let L = far().loading(); L && performance.now() - t0 < CAM_LOAD_MS; L = far().loading()) {
        cam.status = 'Waiting for the far land' + (L.chunks ? ' (' + L.done + ' of ' + L.chunks + ' regions)' : '') + '...'; camHint();
        await new Promise(r => setTimeout(r, 150));
        if (!lab.cameraUp()) throw Object.assign(new Error('the camera was put down first'), { quiet: true });
      }
      m.loadWaitMs = Math.round(performance.now() - t0);
      cam.status = 'Taking the photo...'; camHint();
      await new Promise(r => { requestAnimationFrame(r); setTimeout(r, 250); });   // a frame for the hint to show; not for ever in a window that draws none
      if (!lab.cameraUp()) throw Object.assign(new Error('the camera was put down first'), { quiet: true });
      // 2. Up: canvas pixels (Full resolution times the scale: ratio() of render-resolution.js, which Resize asks) and the
      // glyph cell (its cell, which Resize takes as it is), as small as the engine can draw it (photoPlan). A size that
      // cannot be had (no cell for it, or the browser gives a smaller canvas) is tried again one scale lower.
      const f = camFit(), link = far(), b = link.begin();
      m.capped = f.capped; m.etched = f.etched; m.far = !!b.far; m.torches = b.torches || 0;
      m.cellsBefore = (window.ak_width | 0) + 'x' + (window.ak_height | 0); m.detailBefore = window.akDetailFactor;
      // From here to the restore: no change of the camera's mode (it waits), and the game's speed trials and misdraw
      // check leave these frames out (patches.json screenshot-camera-checks and -light; far-terrain's trial and parity too).
      setBusy(true); lab.hold(true);
      tRaise = performance.now();
      let F = f.scale, plan = null, want = null;
      for (;; F--) {
        const W = Math.floor(innerWidth * f.dpr * F), H = Math.floor(innerHeight * f.dpr * F);
        // At 1x nothing changes, unless the canvas is at less than Full (Half resolution): a photo is never less.
        if (F === 1 && gl.canvas.width >= W - 1) break;
        plan = camPlan(F, f.dpr);
        if (plan) {
          const ratio = f.dpr * F, cell = plan.cell, factor = plan.factor;
          RR.ratio = function () { this.cell = cell; return ratio; };
          RR.detailFactor = () => factor;
          setGlyph(plan.glyph); raised = true;
          window.Resize(null); zoomApply();
          want = { W, H };
          if (gl.canvas.width === W && gl.canvas.height === H && gl.drawingBufferWidth === W && gl.drawingBufferHeight === H &&
              window.ak_max_width === plan.cols && window.ak_max_height === plan.rows && window.akDetailFactor > 0 && window.akDetailFactor <= CAM_MAX_DETAIL * (1 + 1e-9)) { link.redraw(); break; }
          restore();
        }
        if (F === 1) throw new Error('the game cannot draw this view as a photo');
        m.lowered++;
      }
      m.scale = F; m.glyph = raised ? plan.glyph : 1; m.detail = window.akDetailFactor;
      // 3. Settle and read: at the compositor's draw, once the frame is drawn at the new size (and, with far-terrain,
      // its far land drawn into a pass of the new size and the torches' mask of that size in); then everything back in
      // the same task. A frame that is not of that size, or that the engine did not draw (its address is 0), is never
      // saved (1.3.0: the last one was, whatever it was).
      const shot = await new Promise((resolve, reject) => {
        let frames = 0, left = 0;
        const end = err => { clearInterval(left); restore(); reject(err); };
        giveUp = end;
        const good = () => !!window.ak_prev_mem && !gl.isContextLost() && (!raised || (gl.canvas.width === want.W && gl.canvas.height === want.H &&
          gl.drawingBufferWidth === want.W && gl.drawingBufferHeight === want.H && window.ak_width === plan.cols && window.ak_height === plan.rows));
        wrapped = E.finish = function () {
          const out = finish.apply(this, arguments);
          if (wrapped === null) return out;
          try {
            frames++;
            const ok = good(), late = frames >= CAM_SETTLE_MAX || performance.now() - tRaise > CAM_SETTLE_MS;
            // At 1x nothing changed: the next frame as it is (a still camera runs no new pass to wait for).
            const done = ok && (!raised || (frames >= 3 && link.ready(b, raised)));
            if (frames === 2 && raised) link.redraw();
            if (done || (late && ok)) {
              m.settleFrames = frames; m.settled = done; m.settleMs = Math.round(performance.now() - tRaise);
              m.cells = (window.ak_width | 0) + 'x' + (window.ak_height | 0);
              const a = performance.now(), r = camRead(gl);
              m.readMs = +(performance.now() - a).toFixed(1);
              clearInterval(left); restore(); resolve(r);
            } else if (late) end(new Error('the game did not draw it at this size'));
          } catch (err) { end(err); }
          return out;
        };
        // No frame composed at all (a crossing holds the picture, the window is hidden, the graphics card was lost).
        left = setInterval(() => {
          if (gl.isContextLost()) end(new Error('the graphics card dropped the game\'s picture; try a smaller scale'));
          else if (performance.now() - tRaise > CAM_SETTLE_MS + 2000) end(new Error('the game is not drawing the world just now'));
        }, 200);
      });
      giveUp = null;
      clearTimeout(watchdog);
      if (!m.hitchMs) m.hitchMs = +(performance.now() - tRaise).toFixed(1);
      // 4. The camera is free again (a release of its key while the photo was taken lets it down now).
      cam.busy = false; setBusy(false); lab.hold(false);
      cam.saving = true; cam.status = 'Saving the photo...'; camHint();
      m.width = shot.w; m.height = shot.h;
      const e0 = performance.now(), enc = await within(camEncode(shot.px, shot.w, shot.h), 'making the PNG');
      m.encodeMs = Math.round(performance.now() - e0);
      // The app saves one photo a second at most: a quicker one waits its turn (1.3.0: it was lost).
      const wait = 1100 - (performance.now() - cam.savedAt);
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      const s0 = cam.savedAt = performance.now(), res = await within(save(new Uint8Array(enc.png)), 'saving it');
      m.saveMs = Math.round(performance.now() - s0); m.bytes = enc.png.byteLength;
      if (!res || !res.ok) throw new Error(res && res.error || 'the app did not save it');
      m.name = res.name;
      const mb = enc.png.byteLength / 1048576, low = m.lowered ? ' at ' + m.scale + '×, the most that fits' : '';
      camToast('Photo saved' + low + ': ' + shot.w + ' × ' + shot.h + ' (' + (mb >= 10 ? Math.round(mb) : mb.toFixed(1)) + ' MB), Pictures\\Asciilands\\' + res.name);
    } catch (err) {
      m.error = String(err && err.message || err);
      restore();
      if (!(err && err.quiet)) camToast('Photo not saved: ' + m.error, true);
    } finally {
      clearTimeout(watchdog);
      restore();
      if (cam.busy) { cam.busy = false; setBusy(false); try { lab.hold(false); } catch {} }
      cam.saving = false; cam.status = ''; camHint();
      // Checks: everything as it was.
      m.restoredOk = own('ratio') === before.ratio && own('detailFactor') === before.detailFactor &&
        E.finish === finish && cam.glyph === 1 && window.__asciiwrapsCameraGlyph === undefined;
      cam.last = m;
    }
  }
  // Off (pageOff): the hint, toast, style and encoder go; the camera-lab hook goes, so the patched camera does nothing.
  // A photo being taken finishes its restore (its watchdog, 30 s at most).
  function stop() {
    cam.stopped = true; cam.up = false;
    camGate(false);
    if (cam.hint) { cam.hint.remove(); cam.hint = null; }
    if (cam.toast) { cam.toast.remove(); cam.toast = null; }
    const st = document.getElementById('asciiwraps-camera-style'), mk = document.getElementById('camera-telescope-mask');
    if (st) st.remove();
    if (mk) mk.classList.remove('asciiwraps-camera');
    if (cam.enc) { try { cam.enc.terminate(); } catch {} cam.enc = null; }
    for (const f of cam.encWait.values()) f({ error: 'stopped' });
    cam.encWait.clear();
    if (window.__asciiwrapsCamera === camApi) delete window.__asciiwrapsCamera;
  }
  // On again (see the top): the camera-lab hook back; the Controls rows stay registered from the first run.
  function start() {
    if (!cam.stopped) return;
    cam.stopped = false;
    window.__asciiwrapsCamera = camApi;
    camBind();
  }

  // shoot() takes a photo while the camera is up; state() its scale, glyph scale and last photo's figures.
  window.__asciiwrapsScreenshotCamera = { shoot, stop, start,
    state: () => ({ up: cam.up, view: (() => { try { const l = camLab(); return l && l.cameraView ? l.cameraView() : ''; } catch { return ''; } })(),
      zoom: (() => { try { const l = camLab(); return l && l.zoomNow ? l.zoomNow() : 1; } catch { return 1; } })(), scale: cam.scale, fit: camFit(), busy: cam.busy, saving: cam.saving, glyph: cam.glyph, far: far() !== NO_FAR, last: cam.last }),
    scale(v) { if (CAM_SCALES.includes(v)) { cam.scale = v; camHint(); } return cam.scale; } };
})();
