'use strict';
/* effect-overlay (CHANGES.md, Experimental optimizations fix 3): the source of patches.json
   (node scripts/build-optimizations.js writes it; never edit patches.json by
   hand). Experimental, off by default. offKey "effectOverlay" for all three.

   "overlay-skip" (browserlands/scene-effects.js paint()): the effect layers
   draw into one 2D surface that is cleared and sent to the graphics card
   every paint. The surface's own drawing calls (fill, stroke, fillRect,
   strokeRect, fillText, strokeText, drawImage, putImageData,
   drawFocusIfNeeded) now note that something drew. A paint whose surface is
   still empty from the last paint (nothing drew then, it was sent to the same
   texture, and nothing drew since) skips the clear; if nothing draws in it
   either, it skips the upload too: the texture already holds that same empty
   picture. Anything that draws, a resize or a new texture does exactly what
   the game does.
   "sky-treasures-range" (browserlands/sky-treasures.js): the layer is active
   only while some treasure is within its draw range (the same test as its
   draw(), which skips every node beyond BEACON_RANGE); out of range it drew
   nothing but, being an every-frame layer, forced a full repaint each frame.
   "target-lock-stamp" (browserlands/combat.js): the target-lock layer gets a
   stamp: the screen positions (rounded as drawn) and colour of every mark it
   would draw this frame, so the surface is repainted for it only when the
   picture changes. A breaking lock (the fading x) stamps nothing, so it
   repaints every frame as before. */
const { OFF } = require('../patch-helpers.js');

const OV_SURFACE_FIND = "  const surface=document.createElement('canvas'),ctx=surface.getContext('2d',{alpha:true});";
const OV_SURFACE_REPLACE = [
  OV_SURFACE_FIND,
  '  // asciiwraps effect-overlay: the surface calls that can put pixels on it note that they did.',
  '  let asciiwrapsDrew=true,asciiwrapsClean=false,asciiwrapsSent=null;',
  "  if(ctx)for(const m of ['fill','stroke','fillRect','strokeRect','fillText','strokeText','drawImage','putImageData','drawFocusIfNeeded']){const f=ctx[m];if(typeof f==='function')ctx[m]=function(){asciiwrapsDrew=true;return f.apply(this,arguments);};}",
].join('\n');

const OV_CLEAR_FIND = '    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,sw,sh);';
const OV_CLEAR_REPLACE = [
  // Empty since the last paint, which sent it: clearing it changes nothing.
  `    const asciiwrapsStill=!${OFF('effectOverlay')}&&asciiwrapsClean&&!asciiwrapsDrew&&!resized;`,
  '    ctx.setTransform(1,0,0,1,0,0);if(!asciiwrapsStill)ctx.clearRect(0,0,sw,sh);',
  '    asciiwrapsDrew=false;',
].join('\n');

const OV_UPLOAD_FIND = '    if(resized||!hadLayers)gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,surface);else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,surface);';
const OV_UPLOAD_REPLACE = [
  // Still empty, and this texture already holds that empty surface: nothing to send.
  '    if(!(asciiwrapsStill&&!asciiwrapsDrew&&asciiwrapsSent===overlayTexture)){',
  OV_UPLOAD_FIND,
  '    asciiwrapsSent=overlayTexture;}',
  '    asciiwrapsClean=!asciiwrapsDrew;',
].join('\n');

const ST_FIND = "    root.effects.register('sky-treasures', { order: 13, everyFrame: true, active: s => s.active && nodes.length > 0, draw, reset() { nodes = []; } });";
const ST_REPLACE = [
  // draw() skips a node when (far > BEACON_RANGE), far being 0 without a pose.
  '    const asciiwrapsInRange = () => {',
  '      const pose = window.readCameraPoseSafe?.();',
  '      if (!pose) return nodes.length > 0;',
  '      for (const n of nodes) if (!(Math.hypot(pose.x - n.x, pose.y - n.y) > BEACON_RANGE)) return true;',
  '      return false;',
  '    };',
  `    root.effects.register('sky-treasures', { order: 13, everyFrame: true, active: s => s.active && nodes.length > 0 && (${OFF('effectOverlay')} || asciiwrapsInRange()), draw, reset() { nodes = []; } });`,
].join('\n');

const TL_FIND = "    Browserlands.effects.register('target-lock',{order:41,everyFrame:true,active:()=>!!lockId||!!lockBroke,draw:renderLock});";
const TL_REPLACE = [
  // What renderLock would draw this frame, as drawn (frame size: the window's).
  '    const asciiwrapsLockStamp=()=>{',
  `      if(${OFF('effectOverlay')}||lockBroke)return null;`,
  "      if(!allowed())return '-';",
  "      const row=lockedRow();if(!row)return '-';",
  "      const p=lockMark(row),w=Math.max(1,innerWidth),h=Math.max(1,innerHeight);let s=row.pid?'p':'c';",
  '      for(let i=0;i<12;i++){const a=i*Math.PI/6,wx=p.x+Math.cos(a)*p.radius,wy=p.y+Math.sin(a)*p.radius;',
  "        const x=ProjectWorldNormX(wx,wy,p.ground+1),y=ProjectWorldNormY(wx,wy,p.ground+1);if(x>=0&&x<=1&&y>=0&&y<=1)s+=','+Math.round(x*w)+':'+Math.round(y*h);}",
  '      const px=ProjectWorldNormX(p.x,p.y,p.z),py=ProjectWorldNormY(p.x,p.y,p.z);',
  "      if(px>=0&&px<=1&&py>=0&&py<=1)s+='|'+Math.round(px*w)+':'+Math.round(py*h);",
  '      return s;};',
  "    Browserlands.effects.register('target-lock',{order:41,everyFrame:true,stamp:asciiwrapsLockStamp,active:()=>!!lockId||!!lockBroke,draw:renderLock});",
].join('\n');

module.exports = [
  {
    id: 'overlay-skip',
    file: 'browserlands/scene-effects.js',
    edits: [
      { find: OV_SURFACE_FIND, replace: OV_SURFACE_REPLACE },
      { find: OV_CLEAR_FIND, replace: OV_CLEAR_REPLACE },
      { find: OV_UPLOAD_FIND, replace: OV_UPLOAD_REPLACE },
    ],
  },
  { id: 'sky-treasures-range', file: 'browserlands/sky-treasures.js', edits: [{ find: ST_FIND, replace: ST_REPLACE }] },
  { id: 'target-lock-stamp', file: 'browserlands/combat.js', edits: [{ find: TL_FIND, replace: TL_REPLACE }] },
];
