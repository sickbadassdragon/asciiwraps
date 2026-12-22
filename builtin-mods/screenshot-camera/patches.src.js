'use strict';
/* screenshot-camera: the source of patches.json (node scripts/build-builtin-mods.js
   writes it; never edit patches.json by hand). Experimental. offKey
   "screenshotCamera". Until far-terrain 2.0.0 the camera was part of
   far-terrain (its patch "far-terrain-camera"); it needs no other mod now.

   "screenshot-camera-view" (browserlands/camera-lab.js; CAMERA.md): the
   camera, a second tool beside the telescope. camera(on) does what scout(on)
   does (the telescope's mode 1: the engine's scout camera, pointer capture,
   the HUD hidden) with a flag that draws the mask (#camera-telescope-mask) as
   four corner marks over a clear window instead of the oval; the telescope's
   key release leaves it alone and the camera's leaves the telescope alone.
   The mask element is the telescope's, shown in the camera as in the
   telescope, so far-terrain (when it is there) treats the camera as the
   telescope: far land, buildings, torches, night sky, and its trial and
   parity exemptions. In the camera, page.js gets first look at a key (its
   photo and scale keys, bound on the Controls page); hold(true) while a photo
   is taken makes a reset (key up, Esc, blur) wait until hold(false), or 20 s
   at most. Off: camera() does nothing and the telescope is the game's own.
   (1.0.0: the nine edits of far-terrain 1.9.0's "far-terrain-camera".)
   1.1.0 (eleven edits): camera() toggled (1.2.0: held again, F7 down up,
   F7 up down; the key's release is also caught here) and works
   from play, from the telescope (the oval becomes the corner marks; letting
   go of F8 leaves the camera up) and from the free camera (camera-lab mode
   2, F9: its key list and the HUD are hidden, the mask stays hidden, so
   far-terrain sees the free camera there); zoom(z) sets the engine's photo
   zoom scale with the camera up in the telescope's mode (1.2.0: not in the
   free camera, which keeps its own wheel zoom), put back by the next change
   of mode (natively). The key hook moved up to just after Esc and Tab, ahead
   of F8, F9, F10 and the free camera's keys: the camera's key in any mode,
   and with the camera up its own keys, whatever else is bound to them.

   1.3.0 (thirteen edits): while a photo is taken every change of mode waits,
   not only a reset (F9 called setMode itself and spoilt it); F9 does nothing
   while the camera is up over the telescope's view (F7 still held); and the
   zoom works. It called AK_SetPhotoZoomScale, which acts in the free camera
   only. The telescope's view is drawn at 0.7 times the render detail there is
   when AK_SetGameplayCameraZoom is called, so zoomApply() sets the detail
   times the zoom, the gameplay zoom as it is, and the detail back. The game
   does the same at every Resize without the zoom, so tick() looks and applies
   it again. Detail times zoom is 4 at most (the engine takes more as 1).

   "screenshot-camera-checks" (browserlands/gpu-renderer.js) and
   "screenshot-camera-light" (browserlands/gpu-light.js): a photo raises
   the canvas and glyph density for a few frames, which are slower on purpose
   and drawn at a size that changes between them. The game's speed checks (the
   mesh, glyph and light passes; a pass that looks slow is off for the session
   or longer) and its GPU terrain misdraw check (once a session it compares a
   CPU frame with a mesh pass frame; over 2 % and GPU terrain is off for a
   week) must not see those frames. While page.js has
   window.__asciiwrapsCameraBusy set (from raising to putting everything back):
   - worldThrottled() says yes, in both files, as it does behind an open menu:
     the frames count in no guard and a trial running is set aside without a
     verdict (1.3.0; the older edits stopped applying when the game's own
     checks changed in December 2026);
   - meshFrameDone feeds the slow-readback guard nothing (no trial starts);
   - no misdraw check starts (it is tried again 5 s later), and one asked for
     before a photo and read after it (window.__asciiwrapsCameraShots, photos
     begun, changed) is dropped and tried again 5 s later.
   far-terrain's own "far-terrain-trial" and "far-terrain-parity" check the
   same flag (with far-terrain on, both leave a photo out; either is enough).
   Each edit here is at its own anchor, next to theirs, never in their text
   (the bundled mods tests check that no patch's find is in another's
   replacement). Off: the game's own trial and check. */
const { OFF, lines } = require('../patch-helpers.js');

// ---------------------------------------------------------------- screenshot-camera-view (camera-lab.js)
// The mask's text cell (x, y) of cols x rows in the camera: [class, character]. Four corner marks one cell in from the
// window's edges ('+' at the corner, arms of '-' and '|' about 5 % of the width and 7 % of the height), everything else
// clear: the view is the whole window, the same rectangle the photo saves. Exported for the tests.
const CORNER = String.raw`(x,y,cols,rows)=>{
    const dx=x<cols/2?x:cols-1-x,dy=y<rows/2?y:rows-1-y,ax=Math.max(3,Math.round(cols*.05)),ay=Math.max(2,Math.round(rows*.07));
    if(dx===1&&dy===1)return['scope-rim','+'];
    if(dy===1&&dx>1&&dx<=ax)return['scope-rim','-'];
    if(dx===1&&dy>1&&dy<=ay)return['scope-rim','|'];
    return['scope-clear',' '];
  }`;
const CAM_STATE_FIND = "  let mode=0, tilt=30, tiltChosen=false, panel, mask, cleanPhoto=true, cleanPlay=false, held=new Set(), dragging=false, last=0, zone='';";
const CAM_STATE_REPLACE = lines(
  CAM_STATE_FIND,
  '  // asciiwraps screenshot-camera: the camera is the telescope (mode 1) with a rectangular view (corner marks, not the',
  "  // oval). Drawn: the shape the mask has now. Hold: when a photo began (0: none); a reset waits for it (20 s at most).",
  '  let asciiwrapsRect=false,asciiwrapsDrawn=false,asciiwrapsHold=0,asciiwrapsPending=false;',
  `  const asciiwrapsCorner=${CORNER};`,
  "  // 1.1.0: the camera in the free camera (mode 2, F9) is that mode with its key list and HUD hidden (Free); zoom: the",
  "  // camera's zoom in the telescope's mode (in mode 2 the free camera's own); up: the camera is up, in either.",
  '  let asciiwrapsFree=false,asciiwrapsZoom=1,asciiwrapsFreePending=false;',
  "  // The telescope's view is drawn at .7 times the render detail there is when the gameplay zoom is set.",
  '  const asciiwrapsDetail=()=>+window.akDetailFactor||1;',
  "  const asciiwrapsZoomApply=()=>{if(mode!==1||!asciiwrapsRect)return;const d=asciiwrapsDetail(),g=call('AK_GetGameplayCameraZoom');call('AK_SetRenderDetail',[Math.min(4,d*asciiwrapsZoom)]);call('AK_SetGameplayCameraZoom',[g]);call('AK_SetRenderDetail',[d]);};",
  '  const asciiwrapsHeld=()=>!!asciiwrapsHold&&performance.now()-asciiwrapsHold<20000;',
  '  const asciiwrapsUp=()=>(mode===1&&asciiwrapsRect)||(mode===2&&asciiwrapsFree);',
);
const CAM_FRAME_FIND = lines(
  '  function frame(){',
  '    if(!mask)return;',
);
const CAM_FRAME_REPLACE = lines(
  CAM_FRAME_FIND,
  '    asciiwrapsDrawn=asciiwrapsRect;',
);
const CAM_CELL_FIND = '        const radius=Math.hypot((x+.5-cols/2)/(cols*.49),(y+.5-rows/2)/(rows*.49));';
const CAM_CELL_REPLACE = lines(
  '        if(asciiwrapsRect){const c=asciiwrapsCorner(x,y,cols,rows);if(c[0]!==previous){flush();previous=c[0];}run+=c[1];continue;}',
  CAM_CELL_FIND,
);
const CAM_SHOW_FIND = '    if(mask)mask.hidden=mode!==1;';
const CAM_SHOW_REPLACE = lines(
  CAM_SHOW_FIND,
  "    // asciiwraps screenshot-camera: the camera's hint (page.js) shows with its view.",
  `    if(window.__asciiwrapsCamera&&!${OFF('screenshotCamera')})try{window.__asciiwrapsCamera.shown(asciiwrapsUp());}catch{}`,
);
// A photo being taken: no change of mode under it (the first thing in setMode, before anything of the old mode is undone).
const CAM_SET_FIND = '  function setMode(next) {';
const CAM_SET_REPLACE = lines(
  CAM_SET_FIND,
  '    // asciiwraps screenshot-camera: no change of mode while a photo is taken; leaving waits for it (hold(false)).',
  '    if(mode&&asciiwrapsHeld()){if(!next)asciiwrapsPending=true;return;}',
);
// The game's own Resize puts the telescope's view back to its own zoom: the camera's applied again.
const CAM_TICK_FIND = '    hands(now,dt);\n    if(mode && (!ready()';
const CAM_TICK_REPLACE = "    if(asciiwrapsZoom!==1&&mode===1&&asciiwrapsRect&&Math.abs(call('AK_CameraExperimentValue',[6])/(.7*asciiwrapsDetail()*asciiwrapsZoom)-1)>.01)asciiwrapsZoomApply();\n" + CAM_TICK_FIND;
const CAM_MODE_FIND = '    mode=next;window.akCameraInspect=!!mode;';
const CAM_MODE_REPLACE = lines(
  "    // asciiwraps screenshot-camera: the rectangle only while the camera is up; the mask redrawn when the shape changes.",
  "    // Any change of mode puts the camera's zoom back (the engine's zoom resets natively, AK_SetCameraExperiment).",
  '    if(next!==1)asciiwrapsRect=false;if(next!==2){asciiwrapsFree=false;asciiwrapsFreePending=false;}asciiwrapsZoom=1;',
  '    if(next===1&&asciiwrapsDrawn!==asciiwrapsRect)frame();',
  CAM_MODE_FIND,
);
const CAM_RESET_FIND = '  function reset() {if(mode)setMode(0);}';
const CAM_RESET_REPLACE = '  function reset() {if(mode&&asciiwrapsHeld()){asciiwrapsPending=true;return;}if(mode)setMode(0);}';
const CAM_UP_FIND = "    if(mode===1&&e.code===(window.BrowserlandsBindings?.binding('telescope') || 'F8')){stopEvent(e);reset();return;}";
const CAM_UP_REPLACE = lines(
  "    // asciiwraps screenshot-camera (1.2.0, held): letting go of the camera's key puts it away (the game's Controls row",
  "    // does too when it sees the release first; a second camera(false) does nothing).",
  `    if(asciiwrapsUp()&&window.__asciiwrapsCamera&&!${OFF('screenshotCamera')}&&e.code===(window.BrowserlandsBindings?.binding('asciiwrapsCamera')||'F7')){stopEvent(e);window.BrowserlandsCameraLab.camera(false);return;}`,
  "    if(mode===1&&!asciiwrapsRect&&e.code===(window.BrowserlandsBindings?.binding('telescope') || 'F8')){stopEvent(e);reset();return;}",
);
const CAM_KEY_FIND = "    if(mode && (e.code==='Escape'||e.code==='Tab')){stopEvent(e);swallowUp=e.code;if(!e.repeat)reset();return;}";
const CAM_KEY_REPLACE = lines(
  CAM_KEY_FIND,
  "    // asciiwraps screenshot-camera (1.1.0: first, before F8, F9, F10 and the free camera's keys): in any camera mode the",
  "    // camera's key (F7, held since 1.2.0) brings the camera up; with the camera up its photo, scale and (not in the free",
  "    // camera, 1.2.0) zoom keys are its own (page.js reads their Controls bindings), whatever else uses them. Esc and Tab",
  "    // still leave, as above.",
  `    if(mode&&window.__asciiwrapsCamera&&!${OFF('screenshotCamera')}){let k=false;try{k=window.__asciiwrapsCamera.key(e,asciiwrapsUp(),mode===2);}catch{}if(k){stopEvent(e);return;}`,
  "      if(e.code==='F9'&&mode===1&&asciiwrapsRect){stopEvent(e);return;}}",
);
// The free camera's key list hidden in the camera.
const CAM_KEYS_FIND = '    keysPanel.hidden=mode!==2||!photo.keys;';
const CAM_KEYS_REPLACE = '    keysPanel.hidden=mode!==2||!photo.keys||asciiwrapsFree;';
// The HUD hidden in the camera in the free camera too (its own H can show it there).
const CAM_HUD_FIND = "    document.body.classList.toggle('camera-capture',cleanPlay||mode===1||(mode===2&&cleanPhoto));";
const CAM_HUD_REPLACE = "    document.body.classList.toggle('camera-capture',cleanPlay||mode===1||(mode===2&&(cleanPhoto||asciiwrapsFree)));";
const CAM_API_FIND = '    scout(on){if(on&&ready()&&!mode){setMode(1);captureScoutPointer();}else if(!on&&mode===1)reset();},';
const CAM_API_REPLACE = lines(
  '    scout(on){if(on&&ready()&&!mode){setMode(1);captureScoutPointer();}else if(!on&&mode===1&&!asciiwrapsRect)reset();},',
  '    // asciiwraps screenshot-camera: the camera, as scout() with the rectangle; hold(true) while a photo is taken.',
  "    // Held (1.2.0; 1.1.0 toggled): up from play (the telescope's mode with the rectangle), from the telescope (its oval",
  "    // becomes the rectangle; letting go of F8 then leaves it up) or from the free camera (its key list and HUD hidden, it",
  "    // stays free). Down: back to play, or in the free camera back to it as it was; a photo being taken delays it (20 s",
  "    // at most: reset() waits, and in the free camera hold(false) finishes it).",
  `    camera(on){if(${OFF('screenshotCamera')})return;`,
  '      if(on){if(asciiwrapsUp()||!ready())return;',
  '        if(!mode){asciiwrapsRect=true;setMode(1);if(mode!==1)asciiwrapsRect=false;else captureScoutPointer();}',
  '        else if(mode===1){asciiwrapsRect=true;frame();presentation();}',
  '        else if(mode===2){asciiwrapsFree=true;presentation();}',
  '      }else if(asciiwrapsUp()){',
  '        if(mode===2){if(asciiwrapsHeld())asciiwrapsFreePending=true;else{asciiwrapsFree=false;presentation();}}else reset();',
  '      }},',
  '    cameraUp:()=>asciiwrapsUp(),',
  "    cameraView:()=>asciiwrapsUp()?(mode===2?'free':'telescope'):'',",
  "    // The camera's zoom (times the view's own, 0.25 to 4, and no more than the engine's detail limit, 4, allows):",
  "    // only with the camera up in the telescope's mode (1.2.0: none in the free camera, which keeps its own wheel zoom).",
  "    zoom(z){if(!(mode===1&&asciiwrapsRect))return 0;asciiwrapsZoom=z=Math.max(.25,Math.min(4,4/asciiwrapsDetail(),+z||1));asciiwrapsZoomApply();return z;},",
  '    zoomNow:()=>mode===1&&asciiwrapsRect?asciiwrapsZoom:0,zoomApply:()=>asciiwrapsZoomApply(),',
  '    hold(on){asciiwrapsHold=on?performance.now()||1:0;if(!on&&asciiwrapsPending){asciiwrapsPending=false;asciiwrapsFreePending=false;reset();}',
  '      if(!on&&asciiwrapsFreePending){asciiwrapsFreePending=false;if(mode===2&&asciiwrapsFree){asciiwrapsFree=false;presentation();}}},',
);

// ---------------------------------------------------------------- screenshot-camera-checks (gpu-renderer.js)
// The helper, before startMeshTrial (in the renderer's own scope, as meshFrameDone and checkTerrain are).
const HELP_FIND = lines(
  '  // Slow readback: time one window with the mesh pass, then one without.',
  '  function startMeshTrial() {',
);
const HELP_REPLACE = lines(
  "  // asciiwraps screenshot-camera: a photo is being taken (page.js, from raising the density to putting it back): its",
  "  // frames start no slow-readback trial, count in none, set a running trial aside, and no misdraw check uses them.",
  '  function asciiwrapsPhotoBusy() {',
  `    return typeof window !== 'undefined' && window.__asciiwrapsCameraBusy === true && !${OFF('screenshotCamera')};`,
  '  }',
  '  // Photos begun so far (a misdraw check asked for before one and read after it is dropped).',
  '  function asciiwrapsPhotoCount() {',
  "    return typeof window !== 'undefined' ? window.__asciiwrapsCameraShots | 0 : 0;",
  '  }',
  HELP_FIND,
);
// Both files: a photo's frames count as a throttled world (an open menu): in no guard, and no verdict from a trial.
const PHOTO_NOW = `(window.__asciiwrapsCameraBusy === true && !${OFF('screenshotCamera')})`;
const THROTTLE_FIND = "  const worldThrottled = () => typeof window !== 'undefined' && (window.akHoldWorldFrame === true ||";
const THROTTLE_REPLACE = `  const worldThrottled = () => typeof window !== 'undefined' && (${PHOTO_NOW} || window.akHoldWorldFrame === true ||`;
const LIGHT_FIND = '  const worldThrottled = () => window.akHoldWorldFrame === true ||';
const LIGHT_REPLACE = `  const worldThrottled = () => ${PHOTO_NOW} || window.akHoldWorldFrame === true ||`;
// meshFrameDone: a photo's frames feed the slow-readback guard nothing.
const GUARD_FIND = '    else if (meshMoves() && !inside() && guard.add(readMs)) startMeshTrial();';
const GUARD_REPLACE = '    else if (!asciiwrapsPhotoBusy() && meshMoves() && !inside() && guard.add(readMs)) startMeshTrial();';
// checkTerrain: no check starts during a photo; one that a photo fell in is dropped (both tried again 5 s later).
const ASK_FIND = '    Module._AK_GpuParityRequest(1);';
const ASK_REPLACE = lines(
  '    // asciiwraps screenshot-camera: no misdraw check while a photo is taken (again 5 s later).',
  '    if (asciiwrapsPhotoBusy()) { setTimeout(checkTerrain, 5000); return; }',
  '    const asciiwrapsShots = asciiwrapsPhotoCount();',
  ASK_FIND,
);
const READ_FIND = '      const cells = stat(0), edge = stat(2), other = stat(3);';
const READ_REPLACE = lines(
  '      // asciiwraps screenshot-camera: a photo was taken since the check was asked for: dropped, again 5 s later.',
  '      if (asciiwrapsPhotoBusy() || asciiwrapsPhotoCount() !== asciiwrapsShots) { setTimeout(checkTerrain, 5000); return; }',
  READ_FIND,
);

module.exports = [
  { id: 'screenshot-camera-view', file: 'browserlands/camera-lab.js', edits: [{ find: CAM_STATE_FIND, replace: CAM_STATE_REPLACE },
    { find: CAM_FRAME_FIND, replace: CAM_FRAME_REPLACE }, { find: CAM_CELL_FIND, replace: CAM_CELL_REPLACE }, { find: CAM_SHOW_FIND, replace: CAM_SHOW_REPLACE },
    { find: CAM_SET_FIND, replace: CAM_SET_REPLACE }, { find: CAM_TICK_FIND, replace: CAM_TICK_REPLACE }, { find: CAM_MODE_FIND, replace: CAM_MODE_REPLACE }, { find: CAM_RESET_FIND, replace: CAM_RESET_REPLACE }, { find: CAM_UP_FIND, replace: CAM_UP_REPLACE },
    { find: CAM_KEY_FIND, replace: CAM_KEY_REPLACE }, { find: CAM_KEYS_FIND, replace: CAM_KEYS_REPLACE }, { find: CAM_HUD_FIND, replace: CAM_HUD_REPLACE },
    { find: CAM_API_FIND, replace: CAM_API_REPLACE }] },
  { id: 'screenshot-camera-checks', file: 'browserlands/gpu-renderer.js', edits: [{ find: HELP_FIND, replace: HELP_REPLACE },
    { find: GUARD_FIND, replace: GUARD_REPLACE }, { find: THROTTLE_FIND, replace: THROTTLE_REPLACE },
    { find: ASK_FIND, replace: ASK_REPLACE }, { find: READ_FIND, replace: READ_REPLACE }] },
  { id: 'screenshot-camera-light', file: 'browserlands/gpu-light.js', edits: [{ find: LIGHT_FIND, replace: LIGHT_REPLACE }] },
];
// For scripts/far-terrain-tests.js (not part of patches.json): the camera's mask cell.
Object.defineProperty(module.exports, 'CORNER', { value: CORNER, enumerable: false });
