'use strict';
/* far-terrain: the source of patches.json (node scripts/build-builtin-mods.js
   writes it; never edit patches.json by hand). offKey "farTerrain".

   "far-terrain-pass" (browserlands/gpu-renderer.js pass()): after the
   buildings and trees of a mesh pass are drawn, and before the readback, the
   mod's page script (page.js, window.__asciiwrapsFarTerrain.draw) may draw
   the neighbouring regions' terrain into the same samples, with the same
   depth rule (the pass's own DEPTH_GLSL, given to it) and the same sample
   layout as a mesh face. The engine then fits glyphs, haze and light to those
   samples like any other, so the far land comes out as the game's own glyphs
   behind its own haze. Only for the main view (never a reflection), only
   while the telescope is up (page.js checks), and only within the pass's own
   scissor box. Off (or page.js missing), the pass is the game's own.

   "far-terrain-still" (same file, beside sync()): with the camera still the
   engine keeps its last frame and runs no mesh pass at all (index.wasm: the
   world render compares its frame description with the kept one while its
   kept-frame flag is set; AK_SetGpuTerrain clears that flag), and
   lake-mesh-memo, when on, gives a lake pass its kept result without drawing.
   So the far land, ready a moment after the telescope goes up, would show
   only once the camera moved. window.__asciiwrapsFarTerrainRedraw() asks for
   one fresh frame: it clears the engine's flag by setting GPU terrain to the
   value it already has (nothing else changes), and empties the memo's kept
   results, which do not include the far land. page.js calls it once each
   time the far land becomes ready (or goes) with the telescope up, never per
   frame.

   "far-terrain-trial" (same file, the mesh pass's slow-readback trial;
   1.4.0): the far land is drawn by the mesh pass, so it is gone whenever
   the pass is off. The game times a slow readback (over 4 ms for 120
   passes) with one 10 s window with the pass and one without (failed =
   'mesh-trial': the pass is off for that window), and keeps the pass off
   for the session if the window without was 1.2 times faster. The telescope
   (its whole map in view) is a slow-readback view, so about 10 s of it
   started a trial, the next 10 s or so (often the next raise, facing
   somewhere else) had no mesh pass and no far land, and the two windows
   compared a telescope view with a walking one, which could turn the pass
   off for good (measured Dec 10: telescope up at 34.9 s, trial at 44.7 s,
   pass off from 56.2 to 68.2 s, far land gone on the second raise). Now
   telescope frames start no trial and count in none, and a trial running
   when the telescope comes up is set aside (no verdict, the pass back on),
   as the game already does for a menu or a crossing, with one fresh frame
   for a still camera. Walking frames still start and decide trials as
   before. Off (offKey farTerrain): the game's own trial.

   "far-terrain-parity" (same file, the GPU terrain misdraw check; 1.5.1):
   once a session, 30 s into GPU terrain, the game draws one frame on the CPU
   and the same frame with the mesh pass and counts the cells that differ;
   over 2 % and GPU terrain is off on this computer for a week. The far land
   is drawn by the pass only, so a check that fell while the telescope was up
   counted it as misdrawn (measured Dec 10: "misdraw: 21% of cells", GPU
   terrain off), and with GPU terrain off the engine runs no mesh pass at all
   for a view without a mesh in it (a bare mountainside: 0 passes in 3 s of
   turning), so no far land there either. Now no check starts while the
   telescope is up (it is tried again 5 s later), and one whose frame
   far-terrain drew into (stats.drawnAt) is dropped and tried again. Frames
   without the far land are checked as before. Off: the game's own check.

   The free camera (2.1.0): far-terrain draws in the game's free camera too
   (page.js viewKind: camera-lab's window.akCameraInspect with the telescope's
   mask hidden), so both checks above treat it as the telescope: its frames
   start no trial and count in none, and no misdraw check starts in it.

   Photos (1.9.0; since 2.0.0 the separate Screenshot camera mod,
   builtin-mods/screenshot-camera): both checks above also treat a photo being
   taken (window.__asciiwrapsCameraBusy, set by that mod's page.js only from
   raising the density to putting it back; never set without it) as the
   telescope: those frames start no trial, count in none, and no misdraw check
   starts or reads during them. That mod's own "screenshot-camera-checks"
   does the same for a photo with this mod off or not installed; with both,
   either is enough. The camera is the telescope's mode with a rectangular
   view (its patch "screenshot-camera-view" on camera-lab.js, until 2.0.0
   this mod's "far-terrain-camera"), so the mask element is shown in it and
   everything keyed on it here (the far land, trial, parity, sky, torches)
   treats it as the telescope. */
const { OFF, lines } = require('../patch-helpers.js');

const FT_FIND = lines(
  '        gl.drawArraysInstanced(gl.TRIANGLES, 0, b.mesh.count, b.count);',
  '      }',
  '      gl.bindVertexArray(null);',
);
const FT_REPLACE = lines(
  '        gl.drawArraysInstanced(gl.TRIANGLES, 0, b.mesh.count, b.count);',
  '      }',
  '      // asciiwraps far-terrain: the far land, drawn into these samples while the telescope is up.',
  `      if (!refl && window.__asciiwrapsFarTerrain && !${OFF('farTerrain')}) { try { window.__asciiwrapsFarTerrain.draw(gl, framePtr, DEPTH_GLSL); } catch (e) { window.__asciiwrapsFarTerrain.error = String(e && e.message || e); } }`,
  '      gl.bindVertexArray(null);',
);

const STILL_FIND = '  // Tell the native renderer whenever the effective state changes.';
const STILL_REPLACE = lines(
  "  // asciiwraps far-terrain: one fresh frame with a still camera (the far land became ready or went): the engine's",
  "  // kept frame (AK_SetGpuTerrain with the value it has clears its flag, nothing else) and lake-mesh-memo's kept passes.",
  "  if (typeof window !== 'undefined') window.__asciiwrapsFarTerrainRedraw = () => {",
  "    if (typeof asciiwrapsMemo !== 'undefined') { asciiwrapsMemo.slots.length = 0; asciiwrapsMemo.pending = null; }",
  "    if (nativeTerrain < 0 || typeof Module === 'undefined' || !Module._AK_SetGpuTerrain) return false;",
  '    Module._AK_SetGpuTerrain(nativeTerrain);',
  '    return true;',
  '  };',
  STILL_FIND,
);

const DONE_FIND = lines(
  '  function meshFrameDone(readMs) {',
  '    if (meshWarm < WARM_FRAMES) meshWarm++;',
);
const DONE_REPLACE = lines(
  "  // asciiwraps far-terrain: telescope (and camera) frames start no slow-readback trial and count in none (the far land",
  '  // needs the pass); nor do the frames of a photo being taken (the Screenshot camera mod).',
  '  function asciiwrapsTelescope() {',
  `    if (typeof document === 'undefined' || ${OFF('farTerrain')}) return false;`,
  "    if (typeof window !== 'undefined' && window.__asciiwrapsCameraBusy === true) return true;",
  "    // 2.1.0: the free camera (camera-lab sets akCameraInspect for any of its modes) draws the far land too.",
  "    if (typeof window !== 'undefined' && window.akCameraInspect === true) return true;",
  "    const m = document.getElementById('camera-telescope-mask');",
  '    return !!m && m.hidden === false;',
  '  }',
  '  function meshFrameDone(readMs) {',
  '    if (asciiwrapsTelescope()) return;',
  '    if (meshWarm < WARM_FRAMES) meshWarm++;',
);
const TRIAL_FIND = '    // A throttled world skews both windows (see worldThrottled): no verdict.';
const TRIAL_REPLACE = lines(
  '    // asciiwraps far-terrain: the telescope came up during the trial: no verdict, the pass back on, one fresh frame.',
  '    if (asciiwrapsTelescope()) {',
  "      meshTrial = null; if (failed === 'mesh-trial') failed = '';",
  "      console.info('[debug] gpu renderer trial set aside: the telescope was up (asciiwraps far-terrain)');",
  '      sync();',
  "      if (typeof window !== 'undefined' && window.__asciiwrapsFarTerrainRedraw) window.__asciiwrapsFarTerrainRedraw();",
  '      return;',
  '    }',
  TRIAL_FIND,
);

const PARITY_FIND = lines(
  '  function checkTerrain() {',
  "    if (typeof Module === 'undefined' || !Module._AK_GpuParityRequest || !Module._AK_GpuParityStat) return;",
  '    const before = Module._AK_GpuParityStat(6);',
);
const PARITY_REPLACE = lines(
  "  // asciiwraps far-terrain: the far land is not the game's drawing, so it is no misdraw: no check while the telescope",
  '  // (or camera, or a photo being taken) is up (again 5 s later), and a check whose frame far-terrain drew into is dropped',
  '  // and tried again.',
  '  function asciiwrapsFarLand(since) {',
  `    if (typeof window === 'undefined' || typeof document === 'undefined' || ${OFF('farTerrain')}) return false;`,
  '    if (window.__asciiwrapsCameraBusy === true) return true;',
  '    const ft = window.__asciiwrapsFarTerrain;',
  '    if (ft && ft.stats && ft.stats.drawnAt >= since) return true;',
  "    // 2.1.0: the free camera (camera-lab sets akCameraInspect for any of its modes) draws the far land too.",
  "    if (typeof window !== 'undefined' && window.akCameraInspect === true) return true;",
  "    const m = document.getElementById('camera-telescope-mask');",
  '    return !!m && m.hidden === false;',
  '  }',
  '  function checkTerrain() {',
  "    if (typeof Module === 'undefined' || !Module._AK_GpuParityRequest || !Module._AK_GpuParityStat) return;",
  '    if (asciiwrapsFarLand(Infinity)) { setTimeout(checkTerrain, 5000); return; }',
  '    const asciiwrapsAsked = performance.now();',
  '    const before = Module._AK_GpuParityStat(6);',
);
const PARITY_READ_FIND = '      if (terrainTripped || !terrainChoice || !active() || stat(6) === before || stat(8) < 1) return;';
const PARITY_READ_REPLACE = lines(
  PARITY_READ_FIND,
  '      if (asciiwrapsFarLand(asciiwrapsAsked)) { setTimeout(checkTerrain, 5000); return; }',
);

// "far-terrain-sky" (browserlands/scene-effects.js; 1.8.0, SKY.md): the night sky. The engine draws the sky as glyph rows
// (dithered, with its own clouds) and marks those cells in the light map (alpha under 120; 120 to 127 the sun or moon);
// the compositor colours them by the hour (skyTop, skyHorizon times the glyph's shade). At night the sky cells now take
// a dark sky instead, fading in from sunset (page.js sky(): its night level, 0 by day): darker toward the zenith, a
// teal-green airglow low down, meeting the game's own haze colour at the horizon; the Milky Way, the stars (one glyph a
// cell: '*', '+', bullet, dot, or a faint tint), a shooting star now and then and, some days, an aurora to the north. All
// fixed to the sky through the telescope's own camera model (page.js skyView), evaluated once per text cell (so it
// keeps the game's cell grid), the engine's dither kept as texture. The unloaded backdrop (alpha 128 to 191) fades into
// that sky instead of into the old horizon colour, and the moon's halo cells into the dark. Land, buildings, characters
// and their haze are untouched (the surface branch is not changed). By day (and with the mod off or page.js missing)
// the uniforms say 0 and the shader's sky branch is the game's own. The sky shader is first compiled on its own: if it
// does not compile, the game's own shader is used.
const SKY_GLSL = [
  'uniform vec4 awA,awCam,awView,awT,awMet,awMet2,awAur;uniform vec3 awHor,awGlow,awTop;uniform mat3 awRot;uniform samplerCube awStars,awMilky;uniform float awFar;uniform vec4 awTor;uniform sampler2D awTorch;uniform float awEt;float awS=0.0,awL=255.0;',
  // The world direction (x east, y north, z up) of a point of the light map (page.js skyRay) and back (skyProject).
  'vec3 awRay(vec2 p){vec2 rt=vec2(awCam.y,-awCam.x);return normalize(vec3(awCam.xy+(p.x-awView.x)*awView.z*rt,((p.y-awView.y)*awView.w-awCam.z)/awCam.w));}',
  'vec2 awProj(vec3 d){vec2 rt=vec2(awCam.y,-awCam.x);float F=dot(d.xy,awCam.xy);if(F<1e-3)return vec2(-9.0);return vec2(awView.x+dot(d.xy,rt)/F/awView.z,awView.y+(awCam.z+awCam.w*d.z/F)/awView.w);}',
  // The night colour by elevation (radians): the horizon colour, the airglow by 2.5 degrees, toward the zenith colour above.
  'vec3 awBase(float e){float d=max(degrees(e),0.0);return mix(mix(awHor,awGlow,smoothstep(0.0,2.5,d)),awTop,1.0-exp(-max(d-2.0,0.0)/7.0));}',
  'float awInk(float code,vec2 r){return snowReady?texture2D(snowFont,(vec2(mod(code,16.0),floor(code/16.0))+r)/16.0).r:step(length(r-.5),.2);}',
  // A glyph drawn over G x G cells (1.9.0, a dense photo of the Screenshot camera mod; its CAMERA.md): the 12 x 12 font (192 x 192, nearest) read with
  // bilinear taps and a soft threshold, so a scaled '*' has smooth edges, not 3-pixel steps. G 1: awInk itself.
  'float awInkG(float code,vec2 r,float G){if(G<1.5||!snowReady)return awInk(code,r);',
  ' vec2 t=clamp(r*12.0-.5,vec2(0.0),vec2(11.0)),i=floor(t),f=t-i,j=min(i+1.0,vec2(11.0)),o=vec2(mod(code,16.0),floor(code/16.0))*12.0;',
  ' float a=texture2D(snowFont,(o+i+.5)/192.0).r,b=texture2D(snowFont,(o+vec2(j.x,i.y)+.5)/192.0).r,c=texture2D(snowFont,(o+vec2(i.x,j.y)+.5)/192.0).r,d=texture2D(snowFont,(o+j+.5)/192.0).r;',
  ' return smoothstep(.3,.7,mix(mix(a,b,f.x),mix(c,d,f.x),f.y));}',
  'vec3 awStarRGB(float a){return a<.15?vec3(.66,.77,1.0):a<.5?vec3(.93,.96,1.0):a<.75?vec3(1.0,.93,.8):a<.93?vec3(1.0,.79,.56):vec3(1.0,.63,.46);}',
  // Aurora curtains toward the north: green from a wavy lower edge, purple-red above, rays drifting slowly.
  'vec3 awAurora(vec3 dw,float e){float az=atan(dw.x,dw.y),w=1.0-smoothstep(.75,1.35,abs(az));if(w<=0.0)return vec3(0.0);',
  ' float t=awAur.w,d=degrees(e),base=1.2+awAur.y*(1.4+.9*sin(az*2.3+t*.021)+.6*sin(az*5.3-t*.034+1.7)),h=d-base;if(h<-1.0)return vec3(0.0);',
  ' float r1=.5+.5*sin(az*31.0+t*.07+3.0*sin(az*4.0-t*.03)),r2=.5+.5*sin(az*71.0-t*.13+1.3+2.0*sin(az*9.0+t*.05));',
  ' float rays=.2+.8*r1*r1*r1*(.35+.65*r2*r2),top=4.0+7.0*awAur.y;',
  ' float g=smoothstep(-.5,.3,h)*exp(-max(h,0.0)/(.45*top)),red=smoothstep(.3*top,.9*top,h)*exp(-max(h-top,0.0)/top)*(.25+.75*awAur.z);',
  ' return (vec3(.10,.95,.42)*g+vec3(.62,.14,.50)*red)*rays*w*(.8+.2*sin(t*.31+az*3.0))*.42;}',
  // The night sky of a pixel p of a sky cell (ls: the light map's cells; shade: the engine's glyph there). 1.9.0: the
  // stars and the shooting star are placed in glyph cells of G x G light-map cells (awT.z; 1 but while a dense photo is
  // taken at G times the density by the Screenshot camera mod: page.js camGlyph), so a photo keeps the sky's star count and glyph size as seen in play; the
  // colour, Milky Way and aurora stay per light-map cell (finer in a dense photo). G 1: the same values as before.
  'vec3 awNight(vec2 p,vec2 ls,float shade){',
  ' vec2 cell=floor(p*ls),r=fract(p*ls);r.y=1.0-r.y;vec3 dw=awRay(quiet?p:(cell+.5)/ls),ds=awRot*dw;float e=asin(clamp(dw.z,-1.0,1.0));',
  ' float am=min(1.0/(sin(max(e,0.0))+.035),28.0)-1.0,ext=exp(-.055*am),veil=awT.w;',
  ' float G=max(awT.z,1.0);vec2 lS=ls,cS=cell,rS=r;vec3 dsS=ds;float eS=e,amS=am;',
  ' if(G>1.5){lS=ls/G;cS=floor(p*lS);rS=fract(p*lS);rS.y=1.0-rS.y;vec3 dwS=awRay((cS+.5)/lS);dsS=awRot*dwS;eS=asin(clamp(dwS.z,-1.0,1.0));amS=min(1.0/(sin(max(eS,0.0))+.035),28.0)-1.0;}',
  ' vec3 col=awBase(e);',
  ' if(awA.z>.001)col+=textureCube(awMilky,ds).rgb*.3*awA.z*ext*veil;',
  ' if(awA.w>.001)col+=awAurora(dw,e)*awA.w*veil;',
  ' col*=mix(1.0,clamp(shade/.68,.55,1.7)/1.05,.45);',
  ' float ink=0.0;vec3 inkC=vec3(0.0);',
  ' if(awA.y>.001&&eS>.004){',
  '  float N=awT.y,best=9.0,tint=0.0,seed=0.0;vec3 a3=abs(dsS),M,S,T;',
  '  if(a3.x>=a3.y&&a3.x>=a3.z){M=vec3(sign(dsS.x),0.0,0.0);S=vec3(0.0,0.0,-M.x);T=vec3(0.0,-1.0,0.0);}',
  '  else if(a3.y>=a3.z){M=vec3(0.0,sign(dsS.y),0.0);S=vec3(1.0,0.0,0.0);T=vec3(0.0,0.0,M.y);}',
  '  else{M=vec3(0.0,0.0,sign(dsS.z));S=vec3(M.z,0.0,0.0);T=vec3(0.0,-1.0,0.0);}',
  '  vec2 g=floor((vec2(dot(dsS,S),dot(dsS,T))/dot(dsS,M)+1.0)*.5*N);',
  '  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){',
  '   vec2 c=g+vec2(float(i),float(j));if(c.x<0.0||c.y<0.0||c.x>=N||c.y>=N)continue;',
  '   vec2 q=(c+.5)/N*2.0-1.0;vec4 s=textureCube(awStars,M+q.x*S+q.y*T);float mg=8.0-9.0*s.b;if(s.b<.002||mg>=best)continue;',
  '   q=(c+.1+.8*s.rg)/N*2.0-1.0;if(floor(awProj(normalize(M+q.x*S+q.y*T)*awRot)*lS)!=cS)continue;',
  '   best=mg;tint=s.a;seed=s.r*7.0+s.g*13.0;}',
  '  best+=.06*amS;vec3 rgb=awStarRGB(tint)*awA.y*veil;',
  '  float tw=1.0+(.1+.2*min(amS/8.0,1.0))*sin(awT.x*(4.0+7.0*fract(seed))+seed*6.283);',
  '  if(best<7.0){ink=awInkG(best<1.8?42.0:best<3.6?43.0:best<5.0?249.0:250.0,rS,G);inkC=rgb*clamp(.95*pow(10.0,-.1*(best-1.0)),.22,1.0)*tw;}}',
  // The shooting star: a streak of glyphs along its path on screen ('-', '/', '|' or backslash by its slope), '*' or '+' at the head.
  ' if(awMet2.x>.001&&eS>.004){vec2 a=awMet.xy*lS,b=awMet.zw*lS,c=cS+.5,ab=b-a;float s=clamp(dot(c-a,ab)/max(dot(ab,ab),1e-4),0.0,1.0);',
  '  if(length(a+ab*s-c)<.5){float head=step(length(b-c),.5),m=awInkG(head>.5?awMet2.z:awMet2.y,rS,G),k=awMet2.x*(.35+.65*s)*veil;',
  '   if(m*k>ink*dot(inkC,vec3(.333))){ink=m;inkC=vec3(.88,.93,1.0)*k;}}}',
  ' return mix(col,inkC,ink);}',
  // The far torches (1.8.1; page.js torchMask): a cell's strength s from the mask; its glyph by s as a star's by magnitude
  // ('*' from 0.5 and '+' from 0.22 as the game's forced glyphs were, then bullet from 0.12, then dot), warm, brighter with
  // s, a slow flicker (two sines a cell); 0 where no torch. 1.9.0: in glyph cells of G x G light-map cells (awTor.z, as
  // the stars'), the mask then holds one value per glyph cell (page.js torchSky: the strongest of its G x G cells).
  'vec4 awTorchInk(vec2 p,vec2 ls){',
  ' float G=max(awTor.z,1.0);vec2 lS=ls/G,n=ceil(lS-.001);',
  ' vec2 cell=floor(p*lS),r=fract(p*lS);r.y=1.0-r.y;float s=texture2D(awTorch,(cell+.5)/n).r;if(s<.02)return vec4(0.0);',
  ' float h=fract(sin(dot(cell,vec2(12.9898,78.233)))*43758.547),t=awTor.y;',
  ' float fl=1.0+.07*sin(t*(1.3+1.4*h)+h*6.283)+.04*sin(t*(3.1+2.0*h)+h*17.0);',
  ' float ink=awInkG(s>=.5?42.0:s>=.22?43.0:s>=.12?249.0:250.0,r,G);',
  ' return vec4(vec3(1.0,.80,.42)*clamp(.42+.75*s,.42,1.0)*fl,ink);}',
  // Etched (2.2.0, ETCHED.md): the sky a far pixel goes toward: the colour the sky has right there (awL: the light map's
  // own alpha), by day the hour's, at night the night sky's by elevation.
  'vec3 awFade(vec2 p){vec3 d=mix(skyHorizon,skyTop,awL<119.5?smoothstep(0.0,0.5,awL/119.0):0.0)*(awL<127.5?.942:1.0);',
  ' return awA.x>.001?mix(d,awBase(asin(clamp(awRay(p).z,-1.0,1.0)))*.954,awA.x):d;}',
].join('\n');
const SKY_UNIFORMS = ['awA', 'awCam', 'awView', 'awT', 'awMet', 'awMet2', 'awAur', 'awHor', 'awGlow', 'awTop', 'awRot', 'awStars', 'awMilky', 'awFar', 'awTor', 'awTorch', 'awEt'];
// The game's shader lines the sky changes (each must be in it once, or the game's shader is kept as it is).
const SKY_EDITS = [
  ['    void main(){', SKY_GLSL + '\n    void main(){'],
  ['        color=mix(color,sky*clamp(shade/.68,.55,1.7),open);',
    '        color=mix(color,awA.x>.001?mix(sky*clamp(shade/.68,.55,1.7),awNight(lightUV,lightSize,shade),awA.x):sky*clamp(shade/.68,.55,1.7),open);'],
  ['        color=mix(color,mix(skyHorizon*1.15,skyBody*1.12,core)*clamp(shade/.8,.8,1.25),open);',
    '        color=mix(color,mix(mix(skyHorizon*1.15,awHor*1.6,awA.x),skyBody*1.12,core)*clamp(shade/.8,.8,1.25),open);'],
  // The backdrop at night: nearly all the way into the sky behind it, a little darker (a far range's silhouette); with
  // the far land drawn (awFar, 1.8.1) wholly the night sky, stars and all (the engine's dither of its silhouette left out).
  ['        color=mix(color,skyHorizon*mix(.9,1.0,day),far*far*(3.0-2.0*far)*amount*open);',
    '        float awW=far*far*(3.0-2.0*far)*amount;vec3 awTo=skyHorizon*mix(.9,1.0,day);' +
    'if(!surface&&awA.x>.001){awTo=mix(awTo,awFar>.5?awNight(lightUV,lightSize,.714):awBase(asin(clamp(awRay(quiet?lightUV:(floor(lightUV*lightSize)+.5)/lightSize).z,-1.0,1.0)))*.6,awA.x);' +
    'awW=mix(awW,max(awW,awFar>.5?1.0:.9),awA.x);}' +
    'color=mix(color,awTo,awW*open);' +
    // Etched: then the air between (awS), toward the sky.
    'if(awS>0.0)color=mix(color,awFade(lightUV),awS*open);'],
  // Etched (2.2.0, ETCHED.md): the far land is in the style's own picture (page.js etched.draw), its distance in alpha
  // (page.js etchedAlpha: down to 192/255 the style's own haze, which the game reads itself, then the air down to 0.1),
  // where the light map still says sky. awQ: a pixel with air; awK: a far torch (alpha 253/255), shown in its own colour;
  // awH: a surface in a cell the light map calls sky, which has no shadow of its own. Only while awEt says there is far land in it.
  // In the Terminal (quiet false) none of this does anything.
  ['      float atm=inside>0.5?texture2D(lighting,clamp(lightUV,0.0,1.0)).a*255.0:255.0;',
    '      float atm=inside>0.5?texture2D(lighting,clamp(lightUV,0.0,1.0)).a*255.0:255.0;awL=atm;\n' +
    '      bool awH=quiet&&awEt>.5&&inside>.5&&awL<191.5&&base.a>.02,awQ=quiet&&awEt>.5&&inside>.5&&base.a>.02&&base.a<.75,awK=quiet&&awEt>.5&&inside>.5&&awL<191.5&&abs(base.a*255.0-253.0)<.5;'],
  ['      float lampEnergy=light.r*inside;', '      if(awQ||awK)light=vec3(0.0,128.0/255.0,0.0);else if(awH)light.g=max(light.g,128.0/255.0);\n      float lampEnergy=light.r*inside;'],
  ['      if(atm<254.5&&inside>0.5&&open>0.5&&(!quiet||base.a<.75)){', '      if(atm<254.5&&inside>0.5&&open>0.5&&(!quiet||base.a<.75&&!awQ)){'],
  // At night an empty pixel of a cell the light map calls land (beside a silhouette) is sky too, not the pale clear colour.
  ['      float shade=dot(base.rgb,vec3(.299,.587,.114));',
    '      if(awQ){awS=clamp((.7529-base.a)/.6529,0.0,1.0);atm=192.0;}\n' +
    '      float shade=dot(base.rgb,vec3(.299,.587,.114));\n' +
    '      if(quiet&&awA.x>.001&&inside>.5&&base.a<.02){shade=.6407;if(atm>127.5)atm=0.0;}'],
  // The far torches (1.8.1): their glyphs over the finished cell, before the game's plant bloom; the cell stays as it was.
  ['      // Glyph-plant blooms (light map blue) keep their own colour after dark.',
    '      if(awTor.x>.5&&inside>.5){vec4 awI=awTorchInk(lightUV,lightSize);color=mix(color,awI.rgb,awI.a*open);}\n' +
    '      if(awK)color=mix(color,base.rgb*(1.0+.07*sin(time*1.9+gl_FragCoord.x*.05)+.04*sin(time*4.1+gl_FragCoord.x*.11)),open);\n' +
    '      // Glyph-plant blooms (light map blue) keep their own colour after dark.'],
];
const SKY_FIND = '  function texture(){const t=gl.createTexture();';
const SKY_REPLACE = lines(
  "  // asciiwraps far-terrain: the night sky (patches.src.js far-terrain-sky; page.js sky()). The game's fragment shader with",
  "  // the sky's lines, if every one is there once and it compiles; else the game's own.",
  `  const asciiwrapsSkyGlsl=${JSON.stringify(SKY_EDITS)};`,
  '  let asciiwrapsSkyU=null;',
  '  function asciiwrapsFragment(g){',
  `    if(${OFF('farTerrain')})return fragment;`,
  "    let src=fragment;for(const [a,b] of asciiwrapsSkyGlsl){if(src.split(a).length!==2){console.info('[debug] far-terrain sky: the game shader changed, sky left as it is');return fragment;}src=src.replace(a,()=>b);}",
  '    const s=g.createShader(g.FRAGMENT_SHADER);g.shaderSource(s,src);g.compileShader(s);const ok=g.getShaderParameter(s,g.COMPILE_STATUS);',
  "    if(!ok)console.warn('[debug] far-terrain sky shader: '+g.getShaderInfoLog(s));g.deleteShader(s);return ok?src:fragment;",
  '  }',
  SKY_FIND,
);
const SKY_PROG_FIND = '[gl.FRAGMENT_SHADER,fragment]]){';
const SKY_PROG_REPLACE = '[gl.FRAGMENT_SHADER,asciiwrapsFragment(gl)]]){';
const SKY_LOC_FIND = "'snowFont','snowReady'].map(k=>[k,gl.getUniformLocation(program,k)]));";
const SKY_LOC_REPLACE = lines(
  SKY_LOC_FIND,
  '      // asciiwraps far-terrain: the sky\'s uniforms (none: the game\'s shader); its cube samplers on units 12 and 13, never one of the game\'s 2D units.',
  `      asciiwrapsSkyU=gl.getUniformLocation(program,'awA')?Object.fromEntries(${JSON.stringify(SKY_UNIFORMS)}.map(k=>[k,gl.getUniformLocation(program,k)])):null;`,
  '      if(asciiwrapsSkyU){const p=gl.getParameter(gl.CURRENT_PROGRAM);gl.useProgram(program);gl.uniform1i(asciiwrapsSkyU.awStars,12);gl.uniform1i(asciiwrapsSkyU.awMilky,13);gl.uniform1i(asciiwrapsSkyU.awTorch,11);gl.uniform4f(asciiwrapsSkyU.awA,0,0,0,0);gl.uniform4f(asciiwrapsSkyU.awTor,0,0,0,0);gl.uniform1f(asciiwrapsSkyU.awEt,0);gl.useProgram(p);}',
);
const SKY_DRAW_FIND = '    gl.bindBuffer(gl.ARRAY_BUFFER,quad);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);gl.enableVertexAttribArray(0);gl.drawArrays(gl.TRIANGLE_FAN,0,4);';
const SKY_DRAW_REPLACE = lines(
  '    // asciiwraps far-terrain: the night sky\'s uniforms (page.js sky(): null by day, then the sky branch is the game\'s own).',
  '    if(asciiwrapsSkyU){',
  '      let k=null;const ft=window.__asciiwrapsFarTerrain;',
  `      if(!${OFF('farTerrain')}&&ft&&ft.sky&&current.active&&!current.interior)try{k=ft.sky(gl,current,now,gpuLight?gpuLight.width:Math.max(1,lightWidth),gpuLight?gpuLight.height:Math.max(1,lightHeight));}catch(e){k=null;ft.error=String(e&&e.message||e);}`,
  '      const u=asciiwrapsSkyU;gl.uniform4fv(u.awA,k?k.awA:[0,0,0,0]);gl.uniform4fv(u.awTor,k&&k.awTor?k.awTor:[0,0,0,0]);gl.uniform1f(u.awEt,k&&k.awEt?1:0);',
  "      if(k&&k.awCam){for(const n of ['awCam','awView','awT','awMet','awMet2','awAur'])gl.uniform4fv(u[n],k[n]);for(const n of ['awHor','awGlow','awTop'])gl.uniform3fv(u[n],k[n]);gl.uniformMatrix3fv(u.awRot,false,k.awRot);gl.uniform1f(u.awFar,k.awFar||0);}",
  '      if(k&&(k.awA[1]>0||k.awTor&&k.awTor[0]>0))loadSnowFont();',
  '    }',
  SKY_DRAW_FIND,
);

// "far-terrain-etched" (browserlands/quiet-world.js; 2.2.0, ETCHED.md): the world style Etched draws the land's triangles
// into its own picture with its own depth, so the far land goes in there too (page.js etched.draw), right after the
// game's land and before what is blended over it (crowns' letters, grass). It is given the style's fragment shader and the
// values its uniforms have; its textures are bound on their units. The style keeps its picture while nothing changed:
// etched.key() is one more thing that can change (far land arriving, nightfall). At night the picture is cleared to the
// night sky's colour (etched.clear). WebGL 2 only. This script is loaded when the style is first chosen, by an ordinary
// script tag, so the app patches it like any other.
const FT = `(!${OFF('farTerrain')}&&window.__asciiwrapsFarTerrain?.etched||null)`;
const Q_STATE_FIND = '    let width=0,height=0,stamp=0,revision=-1,version=-1;';
const Q_SAME_FIND = '      const same=!resized && lastStrength===amount && version===current && revision===rev &&';
const Q_KEPT_FIND = '      lastDrawn=now;\n      lastLook=look;';
const Q_CLEAR_FIND = '      gl.clearColor(.53,.67,.78,0);';
const Q_LAND_FIND = lines(
  '      // What stands on the land hides much of it, so the land comes after.',
  '      land(upperOnly(camera));',
);
const ETCHED_EDITS = [
  { find: Q_STATE_FIND, replace: lines(Q_STATE_FIND, "    let asciiwrapsKey='';   // asciiwraps far-terrain: what the kept picture held of it") },
  { find: Q_SAME_FIND, replace: lines(
    `      const asciiwrapsFar=gl2?${FT}:null,asciiwrapsNow=asciiwrapsFar?asciiwrapsFar.key():'';`,
    '      const same=asciiwrapsNow===asciiwrapsKey && !resized && lastStrength===amount && version===current && revision===rev &&') },
  { find: Q_KEPT_FIND, replace: lines('      asciiwrapsKey=asciiwrapsNow;', Q_KEPT_FIND) },
  { find: Q_CLEAR_FIND, replace: lines(
    '      const asciiwrapsClear=asciiwrapsFar?asciiwrapsFar.clear():null;',
    '      if(asciiwrapsClear)gl.clearColor(...asciiwrapsClear,0);else gl.clearColor(.53,.67,.78,0);') },
  { find: Q_LAND_FIND, replace: lines(
    Q_LAND_FIND,
    '      // asciiwraps far-terrain: the land past the edge of the map, into the same picture and depth.',
    '      if(asciiwrapsFar){',
    '        try{',
    '          asciiwrapsFar.draw({gl,fragment,camera,w,h,strength:amount,ground:look,time:still?0:(now||0)*.001,pitch:.5*Math.hypot(camera[0]*w,camera[1]*h),',
    '            settings:[density,[1.05,1.15,1.25,1.4][cover],options?.water??2,options?.smooth?1:0],screen:[w,h,pixels,1.45],',
    '            reflection:sky?[sky[0],sky[1],sky[2]]:[0,0,0],mirror:[levels[0],levels[1],waters,0],trail:[field?.left||0,field?.bottom||0,field?1:0]});',
    '        }catch(error){asciiwrapsFar.stats.error=String(error&&error.message||error);}',
    '        gl.useProgram(program);',
    '      }') },
];

module.exports = [
  { id: 'far-terrain-etched', file: 'browserlands/quiet-world.js', edits: ETCHED_EDITS },
  { id: 'far-terrain-pass', file: 'browserlands/gpu-renderer.js', edits: [{ find: FT_FIND, replace: FT_REPLACE }] },
  { id: 'far-terrain-still', file: 'browserlands/gpu-renderer.js', edits: [{ find: STILL_FIND, replace: STILL_REPLACE }] },
  { id: 'far-terrain-trial', file: 'browserlands/gpu-renderer.js', edits: [{ find: DONE_FIND, replace: DONE_REPLACE }, { find: TRIAL_FIND, replace: TRIAL_REPLACE }] },
  { id: 'far-terrain-parity', file: 'browserlands/gpu-renderer.js', edits: [{ find: PARITY_FIND, replace: PARITY_REPLACE }, { find: PARITY_READ_FIND, replace: PARITY_READ_REPLACE }] },
  { id: 'far-terrain-sky', file: 'browserlands/scene-effects.js', edits: [{ find: SKY_FIND, replace: SKY_REPLACE }, { find: SKY_PROG_FIND, replace: SKY_PROG_REPLACE },
    { find: SKY_LOC_FIND, replace: SKY_LOC_REPLACE }, { find: SKY_DRAW_FIND, replace: SKY_DRAW_REPLACE }] },
];
