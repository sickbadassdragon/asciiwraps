/* far-terrain (Far terrain): the page half. Runs in the game's
   own page while the mod is on; patches.json calls draw() from the GPU mesh
   pass (browserlands/gpu-renderer.js pass(), after the buildings and trees).

   While the telescope (F8) is up (or, 2.1.0, the game's free camera: see
   viewKind and calibrateFree), the game draws its world to the edge of the
   map of the region the player is in (the 2048 m square around the region's
   centre), and sky beyond it. This draws the land of the rest of the world,
   from low-detail tiles that ship with the mod (tiles/<region>.bin, read
   through the app: asciiwraps-theme://mod/...), into the same samples a
   building's faces go into, with the same depth rule. The engine then does
   the rest as for any building: glyphs, haze, light and whatever stands in
   front. The land, fake vegetation, the players' buildings (1.5.0) and, at
   night, the always-lit lights (1.6.0: lava; LIGHT_VS below, BUILDINGS.md,
   Lights) and the torches likely lit (1.7.0); no lakes or creatures.

   Vegetation (1.2.0; FTT2 tiles carry a biome id and a foliage density per
   16 m point, index.json the biome table: TILES.md):
   - Canopy, at every distance: in the same mesh, each point is raised by its
     biome's canopy height times its foliage density, times a stable bump
     (0.45 to 1 by world point, so it is no lifted plate), and its colour
     goes toward the biome's canopy colour by the density. Density 0 (rivers,
     clearings, rock, sand, snow, water) stays on the ground. Normals include
     the canopy, so the bumps are lit. No extra triangles or draw calls.
   - Trees, near the map only: within TREE_OUT (1.2 km) of the game's own
     map square (about 1 to 2.2 km from the region's centre), low trees of
     12 triangles (conifer, broadleaf, palm, bamboo by biome), one candidate
     per 16 m point inside each region's hexagon, kept with the point's
     density, at a stable jittered spot on the true ground. They thin out
     from TREE_IN (0.9 km) to TREE_OUT while the canopy rises over the same
     stretch, and where trees stand the canopy is down (only a third of its
     colour stays, as shade on the forest floor), so the two never double up.
     Built by the worker as one job (all the regions near the map, ~30 to
     50 ms), sorted by bearing sector; drawn instanced (no mesh buffer: the
     shapes are constants in the vertex shader, picked by gl_VertexID), only
     the sectors whose stretch of the ring is in view from the eye, one call
     per run of sectors (one to three).

   Relief and texture past the first rings (1.3.0): until 1.2.0 everything
   past ~3.5 km looked flat. Measured in the telescope: the mesh light
   (dot(n, L) scaled and clamped, as the game lights a building's faces)
   saturates on all but steep slopes, so the coarse levels (gentle slopes)
   came out at full light everywhere (diffuse 254 to 255, spread 0.5); and
   their colours were per-vertex means over 64 to 256 m. Now:
   - Ground light as the game lights its own terrain (fitted on 19,877 of
     its samples: groundLight(), rms 3.4 of 255): level ground ~0.78, about
     1.6 % per degree of slope toward or away from the light.
   - Detail textures: per region one RGBA8 layer at full tile resolution
     (129², 65² or 33² texels for bands 0-2, 3 and 4: CLASS_OF_BAND), colour
     with the canopy mixed in, alpha = ground light of the tile's own normals
     (canopy bumps included, slopes independent of resolution), mips by box
     filter, trilinear and anisotropic. Built by the worker with the mesh;
     uploaded with it. The fragment shader takes colour and light from the
     layer; the sea and any region past the driver's layer limit use the
     vertex colour and normal. One texture fetch per fragment; one texture
     bind per class change (three at most).

   Ground noise (1.4.0): until 1.3.0 a far region's colour came only from
   its 16 m tile, so forest, grass and stone at a few km were smooth patches.
   The fragment shader now multiplies in noise from one small tiling texture
   (256², RGBA8, 4 octave sets of value noise, mipmapped, built once by the
   worker, ~130 ms there, 0.35 MB on the GPU), fixed to the ground (world
   metres, or bearing and 1/distance from the region's centre for flat land
   past ~3 km, where world-metre detail averages out inside one sample):
   clumps of crowns with dark gaps where the vertex flag says canopy, a finer
   grain on grass and bare ground, strata and down-slope streaks on steep or
   grey ground (stone, scree, snow), and broad brightness and tint over a few
   hundred metres everywhere; little of it at the shore. Its brightness goes
   into the light, its tint into the colour. 7 to 9 texture fetches; measured
   +0.01 to +0.03 ms of GPU time a frame (timer queries).

   Buildings (1.5.0; BUILDINGS.md): the players' bases of the other regions,
   as the wiki's map feed of the player's realm has them. The app fetches the
   feed (at most hourly, never the page or this script) and bakes it into
   runs of 4 m columns per region (bottom and top in game units, a colour
   class, a roof wedge where the top piece is a roof), served at
   asciiwraps-theme://mod/far-terrain/buildings/<realm>.bin (the realm is
   the page's own, BROWSERLANDS_RUNTIME.realm). The worker reads it, gives
   each region of the layout its slice of one instance buffer (in the land's
   own band and bearing-sector order, so the same sectors are drawn), and
   fills a region's slice when it builds that region (nearest and in view
   first), with each column's bottom lowered to that region's own level of
   detail of the ground, so none floats over coarse land. From 3.5 km it
   puts each region's columns on 8 m
   cells (16 m past 15 km) and joins them again: well under a pixel apart
   there, it looks the same and halves the boxes (the GPU time measured with
   and without, BUILDINGS.md). Drawn instanced (18 vertices: the two sides
   that face the eye and the top, tilted for a roof), lit as the game
   lights a building's faces, with the trees' fragment shader (haze, fog
   depth, sky fade, the map-square discard). No feed or no cache: no
   buildings, everything else as before.

   Clearings (1.6.1): until 1.6.0 the fake canopy ran over town land too, so
   in forested regions it hid the towns (columns under it were left out past
   the first ring) and, at night, anything lit in them. Real towns are
   clearings. The worker now cuts each region's foliage where its baked
   runs stand (clearingOf: none within CLEAR_IN m of a run, back by
   CLEAR_OUT m) before it builds the region, so the canopy height, colour,
   detail texture and noise share all follow; at the coarse levels a vertex
   keeps no canopy height if a town is anywhere in its block. No near trees
   stand on or next to a built 4 m cell, and every run is drawn (none is
   under a canopy now). No shader work: it is in the per-vertex values and
   the detail texture. The land waits up to B_WAIT for the first buildings
   read; regions built before a new buildings version are built again.
   No buildings: the tile's own foliage, as before. Measured (Dec 11, EU
   feed, the worker run on the shipped tiles): far runs under the canopy
   surface 23 % -> 4 %; GPU time median 0.116 -> 0.112 ms.

   Torches (1.7.0; BUILDINGS.md, Torches): the feed does not say which torches
   burn (a torch burns 72 h from being placed or relit), so the app predicts
   them in the bake (a first-seen record of its hourly feeds for the young
   ones, the town halls' wire model for relit old ones, and a stable dither
   of the 15 m torch groups: about the real share of lit torches, 32 to 35 %)
   and puts them in the light list with a brightness and a facing. They are
   drawn as the lava lights are (forced '*' / '+' / tint, night level, air
   and sky fade), times their brightness, and a wall torch on a wall face
   times sqrt(clamp((d + 0.17365) x 0.85204, 0, 1)), d the cosine between
   its facing and the way to the eye (full over the front, gone past 100
   degrees); posts and top torches show all round. Placed where they can be
   seen against the far building columns (linst): a face torch on an outer
   face is pushed out along its facing by half a column cell + 0.5 m; one
   deeper in a footprint, and a post or top torch inside a column, sits
   0.5 m over the column's top; and each is raised 0.3 m a km toward the eye
   (depth bias), so a box top does not swallow it but ridges still hide it.
   Indoor (roofed) posts are left out in the bake. No draw call by day.

   The camera (2.0.0): the camera of 1.9.0 (F7, photos at 1x to 4x) is its
   own mod now, "Screenshot camera" (builtin-mods/screenshot-camera, its
   CAMERA.md). It is the telescope's own mode, so the far land, buildings,
   torches and night sky show in it as in the telescope. While it takes a
   dense photo it publishes the glyph scale (window.__asciiwrapsCameraGlyph),
   and the stars, shooting stars and far torches' glyphs then keep the size
   and number they have in play (glyph cells of scale x scale cells); this
   mod gives it api.photo to wait for the far land. Either works without the
   other: see photos (below) for the contract.

   Never where the game draws: every far fragment inside the current region's
   own map square is discarded, so the game's terrain and the far land never
   cover the same ground. (Until Dec 9 the far land started at the region's
   hexagon and also covered the square's margin beyond it, where the game
   draws its own map: the two surfaces, the game's 2 m one and the far 16 m
   one, crossed each other every few metres and the depth rule took one or
   the other, so steep stone showed as contour stripes, and as the rows of
   that band crossed the depth rule's flip row with the pitch, the game's
   own map edge came out in front of the far land or behind it.)

   Level of detail by distance from the region (nearest point of each region):
   16 m under 1.5 km, then 32, 64 and 128 m, and 256 m from 15 km out to the
   whole map (60 km). Each region is cut to its own hexagon in the fragment
   shader (exact, so no overlaps between regions) and hangs a skirt down from
   its edge, so differences in detail between neighbours leave no cracks.
   Open sea, everywhere, is one flat plane at the water level, drawn last.
   Haze and the far edge: the game hazes a mesh face by the fog depth it
   writes (1/dist), and its haze tops out at 78 % horizon colour within a
   km or two, which turned all far land into one flat grey sheet. Far land
   writes the depth of the map's edge along its own ray instead (the haze
   the game's own land has where it stops), then loses its colour toward the
   horizon sky of that moment with distance past the edge (e-folding 16 km),
   wholly sky colour from 45 to 60 km, where fragments go: no hard edge.

   Work split:
   - A Web Worker (made here from a Blob) plans the layout of the whole far
     land for the player's region: every land region within 60 km, with its
     level of detail, ordered by distance band and then by bearing (32
     sectors), and the exact size of each region's mesh (it depends only on
     the geometry). The page gets the layout first and allocates two GL
     buffers for it (idle time), then the worker builds the regions one at a
     time, only while the telescope is up, the ones in view and nearest
     first, and posts each into its place. The page uploads each when idle.
     Telescope down: the worker stops; what is uploaded stays (one layout).
   - Per mesh pass, with the telescope up, the main thread reads the
     projection from the pass's own frame record (see projection()), works
     out which bearing sectors of each band are in view (the screen's left
     and right edges on the ground, plus a margin), and draws them: one or
     two draw calls per band, about eight in all. Not-yet-built parts are
     zero indices (degenerate, nothing drawn). With the telescope down it
     returns at once: a check of one DOM property.
   - Idle time, not frames: the shader is compiled and linked when the
     browser is idle after the first mesh pass, the buffers are allocated and
     each built region is uploaded (a few ms at a time).
   - Camera still: the engine keeps its last frame and runs no mesh pass, and
     lake-mesh-memo hands lake passes their kept results, so land that
     arrives while the camera is still would wait for it to move. While land
     arrives with the telescope up, window.__asciiwrapsFarTerrainRedraw
     (patches.json "far-terrain-still") asks the engine for one fresh frame
     at most every 250 ms, and once more after the last upload.

   The projection: the engine gives the GPU pass each building's own matrix
   (the camera's projection times the building's placement), not the camera's.
   A building turned only about the vertical axis, at one scale (every tree),
   gives the camera's rows exactly; the placement's position is unknown, so
   the camera's position along its line of sight fixes the rest. That
   position is the camera's pose (readCameraPoseSafe) moved back K metres
   against the view direction. K = 116 was measured in the telescope (Dec 9,
   pitch 8 to 16, two yaws, matching 600 ground points of the engine's own
   GPU terrain to GetTerrainHeightAt to 0.6 m); calibrate() checks it again
   once per telescope session when the pass has GPU terrain records (the
   height checks run after the frame: see calibrate()).
   No tree in the pass (1.5.1): until 1.5.0 such a pass had no camera and
   drew no far land at all. On a bare mountainside that is most views: on
   the snowy slopes of region 21,-13 (Dec 10) the pass held no mesh at all
   for every yaw from 100 to 250 degrees at every pitch, so the far land
   went whole in those directions (the user's "certain directions and
   angles"). Such a pass now builds the same rows from the camera's own
   values (modelRows: yaw, pitch, pivot, zoom; constants measured from the
   trees and taken again from each tree seen); against the trees' rows it is
   within 0.2 samples out to 60 km.

   The game's slow-readback trial (1.4.0, patches.json "far-terrain-trial"):
   a telescope frame reads back slower (4 to 9 ms here, walking ~2.5), so a
   few seconds in the telescope started the game's trial, which then turned
   the mesh pass off for ten seconds to compare (no far land: raised again in
   a new direction, the land was gone) and could keep it off for the session.
   Telescope frames now start no trial and count toward none, and a trial
   already running when the telescope comes up is set aside with no verdict.

   The game's GPU terrain misdraw check (1.5.1, patches.json
   "far-terrain-parity"): it compares one CPU frame with the same frame from
   the mesh pass; the far land is in the pass's frame only, so a check that
   fell while the telescope was up turned GPU terrain off for a week
   ("misdraw: 21% of cells", measured), and with GPU terrain off the engine
   runs no mesh pass for a view without a mesh (no far land on a bare slope
   whatever the camera). No check now starts with the telescope up, and one
   whose frame was drawn into (stats.drawnAt, set each frame the far land
   is drawn) is dropped and tried again.

   The night sky (1.8.0; SKY.md; patches.json "far-terrain-sky" on
   browserlands/scene-effects.js): the engine draws the sky as glyph rows and
   marks those cells in the light map; the compositor colours them by the
   hour. From dusk, sky() (below, called by the compositor each frame; null
   by day) hands it a dark sky: a teal airglow low down, a Milky Way (a cube
   texture baked once while idle), stars (a cube texture of one star at most
   per grid cell, drawn as one glyph a cell by magnitude), a shooting star now
   and then (a schedule fixed by the clock) and, on some days, an aurora to
   the north, all through the telescope's own camera model so they stay fixed
   to the sky. The far land's sky fade (skyColour) ends at the night sky's
   horizon colour as graded, so no band shows. Land, buildings and their haze
   are the game's as before.

   No walls around the island (1.8.1): from a mountain at night the open sea
   ended in a dark band with flat-topped shapes all round, like walls or a
   range ringing the island. Two causes, both measured (1.5.1 to 1.7.0
   render alike, 1.8.0 not; by day all alike): (1) the far land is cut where
   it is wholly sky colour (60 km), so between the sea's end and the horizon
   (0.6 degrees from 630 m) the game's own backdrop showed, its stand-in for
   unloaded land (light map alpha 128 to 191); (2) 1.8.0 turned that
   backdrop at night into a silhouette at 0.6 of the night sky, so it stood
   dark against the sky and the sea's lighter edge. Now the sea plane reaches
   2,000 km (its edge under a tenth of a degree below the horizon) and is
   not cut at the fade, and with the far land drawn (sky() awFar) the
   backdrop is the night sky itself, stars and all. With the telescope down
   (no far land) the backdrop is the 1.8.0 silhouette; by day nothing
   changes.

   Torches as warm stars (1.8.1): a torch was written into the game's
   samples as a forced glyph, and the game's light pass blooms such a cell
   and the eight around it at night (gpu-light.js bloomCell), keeping that
   block at day brightness: a bonfire. Torches now go, with the same depth
   test against the pass's own depth buffer, into a mask of their own
   (torchMask: an RGBA8 target sharing the pass's depth, read into a pixel
   buffer and taken when its fence has passed, so nothing waits), per cell
   (torchCells); the compositor draws each cell's glyph like a star's,
   '*', '+', bullet or dot by strength, warm, with a slow flicker, over the
   dark cell. Lava stays as it was (a glowing field reads right as a lit
   block). The night factor, distance fade, facing falloff, dither and
   placement are the same vertex shader as before.

   window.__asciiwrapsFarTerrain: { draw, stop, stats, sky, skyTest, error,
   photo } (stats.sky.far: the backdrop is sky; stats.torchCells: far torch
   cells; photo: for the Screenshot camera mod).
   Off (offKey farTerrain): the patched pass does not call draw at all. */
(() => {
  'use strict';
  if (window.__asciiwrapsFarTerrain) return;

  const TILE_BASE = 'asciiwraps-theme://mod/far-terrain/tiles/';
  // The buildings of the player's realm (baked by the app: src/far-buildings.js), and the GPU instance size.
  const BUILD_BASE = 'asciiwraps-theme://mod/far-terrain/buildings/', BUILD_BYTES = 16;
  // The always-lit lights (1.6.0; BUILDINGS.md, Lights): the GPU vertex size; the e-folding distance (m) of their
  // strength past the map's edge; the strengths below which one is not drawn, and from which it is a '+' and a '*'
  // glyph (below '+': a plain sample of its colour). Strength: the night level x the intensity class / 3 x the air.
  const LIGHT_BYTES = 16, LIGHT_AIR = 24000, LIGHT_MIN = 0.06, LIGHT_PLUS = 0.22, LIGHT_STAR = 0.5;
  const K_DEFAULT = 116;
  // Air: far land loses its own colour toward the horizon's with e-folding distance FADE_AIR
  // past the map's edge, and is wholly sky colour (and gone) at FADE_TO.
  const FADE_AIR = 16000, FADE_TO = 60000;
  const SECTORS = 32, VERT_BYTES = 24;
  // Detail textures: the first of the two texture units they use (the noise texture: NOISE_UNIT), and the anisotropic filtering
  // (the far land is seen at grazing angles: one sample covers metres across and far more along).
  const TEX_UNIT = 14, NOISE_UNIT = 15, ANISO = 16;
  // The far noise's tiles around the region's centre (an integer: no seam at the west).
  const BEARING_TILES = 28;
  // The noise's strength (measured on screen: 1 hardly shows past 1.5 km through the haze; 1.8 shows
  // clumps and strata clearly at 2 to 7 km and stays under the game's own near-ground contrast).
  const NOISE_AMP = 1.8;
  // Idle-time upload budget (ms) per idle callback, and the fresh-frame rate while land arrives.
  const UPLOAD_MS = 4, REDRAW_MS = 250, VIEW_MS = 250;
  const stats = { draws: 0, chunks: 0, built: 0, uploaded: 0, tris: 0, drawnTris: 0, calls: 0, gpuBytes: 0, k: K_DEFAULT, calibrated: false,
    skipped: 0, zone: '', redraws: 0, idleUploads: 0, buildMs: 0, layoutMs: 0, firstChunkMs: 0, allLoadedMs: 0,
    trees: 0, treesMs: 0, treesReadyMs: 0, treeCalls: 0, drawnTrees: 0, texBytes: 0, texLayers: '', noiseMs: 0, noiseBytes: 0,
    camera: '', modelFrames: 0, drawnAt: 0, buildings: 0, buildingsUploaded: 0, buildingCalls: 0, drawnBuildings: 0, buildingsLeftOut: 0, buildingsRealm: '', buildingsAt: '', buildingsReadyMs: 0,
    lights: 0, torchLights: 0, lightsUploaded: 0, lightCalls: 0, drawnLights: 0, night: 0 };
  const ETCHED = 'etched';   // state.depth while the far land is drawn into Etched's picture
  const state = { eFragment: '', eCam: null, eShown: false, eSerial: 0, eChecks: 0, glLost: false, mask: null, worker: null, asked: '', layout: null, gl: null, depth: null, glData: null, glFailed: false,
    idle: false, k: K_DEFAULT, lens: 0, focal: 0, calibratedFor: '', telescopeWas: false, lastView: 0, lastBearing: NaN, lastRedraw: 0, redrawTimer: 0, upSince: 0, tm: null, torch: null, torchBuf: null, torchSerial: 0,
    lightW: 0, lightH: 0, viewKind: '', free: null };

  // ---------------------------------------------------------------- worker
  function workerMain() {
    const HEX = 736, HEX_R = 849.87, N = 129, SP = 16, HALF = 1024, SQ = 1024, R_MAX = 60000, SECTORS = 32, VB = 24;
    // The sea plane's half size (m): from 4 km up its edge is 0.1 degrees under the horizon, under a sample.
    const SEA_E = 2000000;
    // Nearest distance (m) below which a region gets that grid step (in 16 m points).
    const LODS = [[1500, 1], [3500, 2], [7500, 4], [15000, 8], [Infinity, 16]];
    const WATER_RGB = [64, 116, 150];
    const TILE_CACHE = 160;
    // Vegetation. Trees (3D) stand within TREE_OUT metres of the game's own map square (thinning out
    // from TREE_IN); the canopy layer takes over over the same stretch, so the two never double up.
    const TREE_IN = 900, TREE_OUT = 1200, MAX_TREES = 120000, TREE_BYTES = 20;
    const TREE_TYPE = { conifer: 0, broadleaf: 1, palm: 2, bamboo: 3 };
    // Detail textures (1.3.0): each region's ground colour, canopy and normals per texel, at a
    // texel step (in 16 m points) by band: 16 m to 7.5 km, then 32 m, then 64 m (about the width
    // of one sample there). One texture array per step; CLASS_OF_BAND picks it.
    const CLASS_OF_BAND = [0, 0, 0, 1, 2], CLASS_STEP = [1, 2, 4];
    const canopyOn = true, treesOn = true;
    let index = null, base = '', plan = null, up = false, bearing = 0, busy = false, biomes = [], maxLayers = 256, noiseSent = false;
    // Buildings (1.5.0): the realm's baked runs (FTB1, BUILDINGS.md), read again at most every B_RECHECK ms
    // with the telescope up (B_RETRY while there are none yet); bver counts the versions read.
    const B_RECHECK = 600000, B_RETRY = 30000, BB = 16, B_WEDGE = 8, B_HIDDEN = 64;
    // Lights (1.6.0): an instance is f32 x, y (world m), z (game units); u8 kind (colour class | intensity class << 4), hash,
    // brightness, facing (1.7.0: yaw / 2; 255 all sides). Torches (colour class 0, flame) are placed against the columns.
    const LB = 16, FLAME = 0;
    // Per band: the cell (in 4 m cells) the runs are put on again before they are drawn (0: as baked), 3.5 km out.
    const B_COARSE = [0, 0, 2, 2, 4];
    // Clearings (1.6.1): no canopy within CLEAR_IN m of a building column, coming back by CLEAR_OUT m; the land
    // waits up to B_WAIT ms for the first buildings read, so it is not built twice.
    const CLEAR_IN = 8, CLEAR_OUT = 24, B_WAIT = 2000;
    let bdata = null, bbase = '', brealm = '', bLoading = false, bTried = 0, bver = 0;
    // Etched (2.2.0; ETCHED.md): the ground colours are the ones that style's own ground carries. The tiles hold a
    // material's paper at full light; Etched reads each material two shades down with a quarter of its ink (index.wasm,
    // the quiet ground: (3 paper + ink) / 4 at elevation set 3, shade 13), worked out here from the material tables of
    // the maps on disk. A colour in no table on disk: the mean change of its kind.
    // <pigment>
    const PIGMENT = { '214,188,86': [174, 152, 86], '48,162,0': [36, 148, 0], '30,133,0': [7, 99, 0], '28,140,0': [7, 104, 0], '28,136,0': [7, 101, 0], '202,202,207': [164, 164, 169],
      '212,212,212': [202, 202, 202], '198,198,198': [189, 189, 189], '206,206,206': [197, 197, 197], '194,194,185': [185, 185, 177], '173,173,165': [165, 165, 157],
      '199,212,70': [161, 172, 70], '79,168,0': [59, 154, 0], '249,233,136': [228, 190, 109], '255,245,142': [239, 199, 115], '255,239,139': [234, 194, 112] };
    function pigmentOf(r, g, b) {
      const p = PIGMENT[r + ',' + g + ',' + b];
      if (p) return p;
      const hi = Math.max(r, g, b), lo = Math.min(r, g, b);
      const k = hi - lo < 14 && lo > 165 ? [0.95, 0.95, 0.95] : g > r + 20 && g > b + 20 ? [0.75, 0.86, 0.9] : [0.86, 0.82, 0.88];
      return [Math.round(r * k[0]), Math.round(g * k[1]), Math.round(b * k[2])];
    }
    // Etched's own slope shade (quiet-world.js, the ground's "slope"), 0.53 to 1.19.
    function etchedSlope(nx, ny, nz) { return Math.max(0.53, Math.min(1.19, 0.65 + 0.35 * nz + 0.28 * nx - 0.12 * ny)); }
    // </pigment>
    // A tile's ground colours for the layout's style.
    function rgbOf(t) {
      if (!plan || !plan.etched) return t.rgb;
      if (!t.pig) {
        const o = t.pig = new Uint8Array(t.rgb.length), seen = new Map();
        for (let q = 0; q < o.length; q += 3) {
          const key = t.rgb[q] << 16 | t.rgb[q + 1] << 8 | t.rgb[q + 2];
          let p = seen.get(key);
          if (!p) seen.set(key, p = pigmentOf(t.rgb[q], t.rgb[q + 1], t.rgb[q + 2]));
          o[q] = p[0]; o[q + 1] = p[1]; o[q + 2] = p[2];
        }
      }
      return t.pig;
    }
    // <clearing>
    // A region's clearing per 16 m tile point (n x n, point (i, j) at region-local (sp i - half, sp j - half)): 255
    // within inM metres of one of its building runs (d: FTB1 columns i, j, len, rows in 4 m cells from the region's
    // south-west corner; runs first to first + count), falling smoothly to 0 at outM; null if it has none. Pure
    // (scripts/far-terrain-tests.js reads the block between the clearing marks).
    function clearingOf(d, first, count, n, sp, half, inM, outM) {
      if (!d || !(count > 0)) return null;
      const w = new Uint8Array(n * n);
      for (let k = first; k < first + count; k++) {
        const x0 = 4 * d.i[k] - half, y0 = 4 * d.j[k] - half, x1 = x0 + 4 * d.len[k], y1 = y0 + 4 * d.rows[k];
        const i0 = Math.max(0, Math.ceil((x0 - outM + half) / sp)), i1 = Math.min(n - 1, Math.floor((x1 + outM + half) / sp));
        const j0 = Math.max(0, Math.ceil((y0 - outM + half) / sp)), j1 = Math.min(n - 1, Math.floor((y1 + outM + half) / sp));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const px = sp * i - half, py = sp * j - half;
          const dist = Math.hypot(Math.max(x0 - px, 0, px - x1), Math.max(y0 - py, 0, py - y1));
          if (dist >= outM) continue;
          const t = Math.max(0, Math.min(1, (dist - inM) / (outM - inM))), v = Math.round(255 * (1 - t * t * (3 - 2 * t)));
          if (v > w[j * n + i]) w[j * n + i] = v;
        }
      }
      return w;
    }
    // </clearing>
    // A region's foliage with its clearings cut out (fol) and the clearing itself (clr), or null (no buildings there,
    // no foliage, or no buildings read: the tile's own foliage, as before 1.6.1).
    function cleared(c, t) {
      if (!bdata || !t || !t.fol) return null;
      const g = bdata.regions.get(c.q + ',' + c.r), clr = g && clearingOf(bdata, g[0], g[1], N, SP, HALF, CLEAR_IN, CLEAR_OUT);
      if (!clr) return null;
      const fol = new Uint8Array(N * N);
      for (let q = 0; q < N * N; q++) fol[q] = Math.round(t.fol[q] * (255 - clr[q]) / 255);
      return { fol, clr };
    }
    const tiles = new Map();   // id -> tile or null (missing), least recently used first
    const parseId = id => { const m = /^explore-([pm])(\d+)-([pm])(\d+)$/.exec(id); return m ? { q: (m[1] === 'm' ? -1 : 1) * +m[2], r: (m[3] === 'm' ? -1 : 1) * +m[4] } : null; };
    const centreOf = (id, q, r) => { const e = index && index.regions[id]; return e && Number.isFinite(e.cx) ? [e.cx, e.cy] : [1472 * (q + r / 2), -1472 * Math.sqrt(3) / 2 * r]; };
    const inHex = (x, y, r) => Math.abs(x) <= r && Math.abs(0.5 * x + 0.8660254 * y) <= r && Math.abs(-0.5 * x + 0.8660254 * y) <= r;
    const angDist = (a, b) => { let d = Math.abs(a - b) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
    const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    // Distance (m) from the game's own map square (the current region's), 0 inside it.
    const boxDist = (x, y) => Math.hypot(Math.max(Math.abs(x) - SQ, 0), Math.max(Math.abs(y) - SQ, 0));
    // A stable pseudo-random number in [0, 1) for integers a, b, c.
    const hash = (a, b, c) => {
      let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
      h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };
    // The biome table of index.json (vegetation.biomes), in the units used here.
    function biomeTable(ix) {
      const list = ix && ix.vegetation && Array.isArray(ix.vegetation.biomes) ? ix.vegetation.biomes : [];
      return list.map(b => ({ h: (+b.canopyM || 0) * 16, rgb: Array.isArray(b.canopy) ? b.canopy : [0, 0, 0], trees: +b.trees || 0,
        type: TREE_TYPE[b.tree] ?? -1, treeM: +b.treeM || 0, name: b.name }));
    }
    async function bytesOf(res) {
      const raw = new Uint8Array(await res.arrayBuffer());
      if (raw[0] === 0x46 && raw[1] === 0x54 && raw[2] === 0x54 && (raw[3] === 0x31 || raw[3] === 0x32)) return raw.buffer;   // "FTT1", "FTT2": stored raw
      return await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
    }
    async function tile(id) {
      if (tiles.has(id)) { const t = tiles.get(id); tiles.delete(id); tiles.set(id, t); return t; }
      let t = null;
      try {
        const res = await fetch(base + id + '.bin');
        if (res.ok) {
          const buf = await bytesOf(res), dv = new DataView(buf);
          const n = dv.getUint16(4, true);
          if (n === N && buf.byteLength >= 24 + 5 * n * n) {
            const hMin = dv.getFloat32(16, true), hMax = dv.getFloat32(20, true);
            t = { hMin, hMax, h: new Uint16Array(buf.slice(24, 24 + 2 * n * n)), rgb: new Uint8Array(buf, 24 + 2 * n * n, 3 * n * n), bio: null, fol: null };
            // FTT2: a biome id and a foliage density (0..255) per point follow (TILES.md).
            if (dv.getUint8(3) === 0x32 && dv.getUint16(6, true) >= 2 && buf.byteLength >= 24 + 7 * n * n) {
              t.bio = new Uint8Array(buf, 24 + 5 * n * n, n * n); t.fol = new Uint8Array(buf, 24 + 6 * n * n, n * n);
            }
          }
        }
      } catch (e) { t = null; }
      tiles.set(id, t);
      while (tiles.size > TILE_CACHE) tiles.delete(tiles.keys().next().value);
      return t;
    }

    // One region's mesh at grid step k (points of 16 m), or only its sizes (t === undefined).
    // Cells: those that can touch the region's hexagon and are not wholly inside the current
    // region's own map square (the game draws that). Skirts: from every outer cell edge, down.
    // Vertex (24 bytes): x, y (world m), z (game units) f32; r, g, b, flag u8 (flag 255: no
    // hexagon cut, for skirts and the sea; 0 to 254 on the surface: the canopy's share of the
    // ground, for the noise); nx, ny i8; detail texture layer u16 (65535: none); q, r i16 (the
    // region, for the cut and the texture's frame).
    function mesh(c, t, sea, count) {
      const k = c.k, cells = (N - 1) / k, side = cells + 1, cellM = SP * k, ox = c.ox, oy = c.oy;
      const inc = new Uint8Array(cells * cells);
      let ncell = 0;
      for (let b = 0; b < cells; b++) for (let a = 0; a < cells; a++) {
        const mx = -HALF + cellM * (a + 0.5), my = -HALF + cellM * (b + 0.5);
        if (!inHex(mx, my, HEX + cellM * 0.75)) continue;
        if (Math.abs(ox + mx) + cellM / 2 <= SQ && Math.abs(oy + my) + cellM / 2 <= SQ) continue;
        inc[b * cells + a] = 1; ncell++;
      }
      // top: surface vertices; stop, bot: a skirt's own top and bottom (flag 127, so no flat varyings are needed).
      const top = new Int32Array(side * side).fill(-1), stop = new Int32Array(side * side).fill(-1), bot = new Int32Array(side * side).fill(-1);
      const has = (a, b) => a >= 0 && b >= 0 && a < cells && b < cells && inc[b * cells + a] === 1;
      let nv = 0, ni = 0;
      for (let b = 0; b < cells; b++) for (let a = 0; a < cells; a++) {
        if (!inc[b * cells + a]) continue;
        for (const [da, db] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const g = (b + db) * side + a + da; if (top[g] < 0) top[g] = nv++; }
        ni += 6;
        // Outer edges: [neighbour da, db, corner 1, corner 2].
        for (const [na, nb, a1, b1, a2, b2] of [[-1, 0, 0, 0, 0, 1], [1, 0, 1, 0, 1, 1], [0, -1, 0, 0, 1, 0], [0, 1, 0, 1, 1, 1]]) {
          if (has(a + na, b + nb)) continue;
          for (const g of [(b + b1) * side + a + a1, (b + b2) * side + a + a2]) if (bot[g] < 0) { stop[g] = nv++; bot[g] = nv++; }
          ni += 6;
        }
      }
      if (count) return { nv, ni, cells: ncell };
      const out = new ArrayBuffer(nv * VB), f = new Float32Array(out), u8 = new Uint8Array(out), s8 = new Int8Array(out), s16 = new Int16Array(out), u16 = new Uint16Array(out);
      const layer = c.layer >= 0 ? c.layer : 65535;
      const idx = new Uint32Array(ni);
      const rawAt = (i, j) => t ? t.hMin + t.h[j * N + i] / 65535 * (t.hMax - t.hMin) : sea;
      // Canopy (FTT2 tiles): the foliage density of a point (block mean at coarse steps, land points
      // only), its canopy height and colour (density-weighted means of the biomes'). Written to vd,
      // vh, vr, vg, vb.
      const veg = !!(t && t.fol && canopyOn && biomes.length);
      // Foliage with the towns cleared (1.6.1: c.fol, c.clr from cleared(); else the tile's own).
      const fol = c.fol || (t && t.fol), clr = c.clr || null;
      let vd = 0, vh = 0, vr = 0, vg = 0, vb = 0, vc = 1;
      const vegAt = (i, j) => {
        vd = 0; vh = 0; vr = 0; vg = 0; vb = 0; vc = 1;
        if (!veg) return;
        if (k === 1) {
          const q = j * N + i, B = biomes[t.bio[q]];
          if (!B) return;
          vd = fol[q] / 255; vh = B.h; vr = B.rgb[0]; vg = B.rgb[1]; vb = B.rgb[2];
          return;
        }
        const st = Math.max(1, k >> 2), hk = k >> 1;
        let n = 0, sd = 0, cm = 0;
        for (let dj = -hk; dj < hk; dj += st) for (let di = -hk; di < hk; di += st) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
          const q = jj * N + ii;
          if (rawAt(ii, jj) < sea) continue;
          n++;
          if (clr && clr[q] > cm) cm = clr[q];
          const d = fol[q] / 255, B = biomes[t.bio[q]];
          if (!d || !B) continue;
          sd += d; vh += B.h * d; vr += B.rgb[0] * d; vg += B.rgb[1] * d; vb += B.rgb[2] * d;
        }
        if (!(sd > 0)) { vh = 0; vr = vg = vb = 0; return; }
        // A coarse point's canopy height: none if a town is anywhere in its block (its colour keeps the block's mean),
        // so a town far out is not under the canopy of the woods around it.
        vd = sd / n; vh /= sd; vr /= sd; vg /= sd; vb /= sd; vc = 1 - cm / 255;
      };
      // How much of the canopy stands at a point (region-local tile point i, j): none where real
      // trees stand (near the game's own map), all beyond.
      const canopyShare = (i, j) => treesOn ? smooth(TREE_IN, TREE_OUT, boxDist(ox - HALF + SP * i, oy - HALF + SP * j)) : 1;
      // Bumps: a stable value per world point, so the canopy is not one lifted plate.
      const bump = (i, j) => hash(i + 4096 * c.q, j + 4096 * c.r, k);
      // Height of grid point (i, j): ground (the sea surface over water) plus the canopy.
      const heightAt = (i, j) => {
        const ci = Math.max(0, Math.min(N - 1, i)), cj = Math.max(0, Math.min(N - 1, j));
        const raw = rawAt(ci, cj);
        if (raw < sea) return sea;
        if (!veg) return raw;
        vegAt(ci, cj);
        return raw + vh * vd * vc * canopyShare(i, j) * (0.45 + 0.55 * bump(i, j));
      };
      const skirt = 16 * Math.max(16, cellM * 0.5);
      const put = (v, x, y, z, rgb, n, flag) => {
        const o = v * VB;
        f[o / 4] = x; f[o / 4 + 1] = y; f[o / 4 + 2] = z;
        u8[o + 12] = rgb[0]; u8[o + 13] = rgb[1]; u8[o + 14] = rgb[2]; u8[o + 15] = flag;
        s8[o + 16] = n[0]; s8[o + 17] = n[1]; u16[o / 2 + 9] = layer;
        s16[o / 2 + 10] = c.q; s16[o / 2 + 11] = c.r;
      };
      const etched = !!(plan && plan.etched), trgb = t ? rgbOf(t) : null;
      const colourAt = (i, j) => {
        if (!t) return WATER_RGB;
        if (k === 1) { const o = (j * N + i) * 3; return [trgb[o], trgb[o + 1], trgb[o + 2]]; }
        // A coarse point takes the mean colour of its block (land points only), so far land does not speckle.
        const st = Math.max(1, k >> 2), hk = k >> 1;
        let r = 0, g = 0, bl = 0, n = 0;
        for (let dj = -hk; dj < hk; dj += st) for (let di = -hk; di < hk; di += st) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
          if (t.hMin + t.h[jj * N + ii] / 65535 * (t.hMax - t.hMin) < sea) continue;
          const o = (jj * N + ii) * 3; r += trgb[o]; g += trgb[o + 1]; bl += trgb[o + 2]; n++;
        }
        if (!n) { const o = (j * N + i) * 3; return [trgb[o], trgb[o + 1], trgb[o + 2]]; }
        return [Math.round(r / n), Math.round(g / n), Math.round(bl / n)];
      };
      for (let b = 0; b < side; b++) for (let a = 0; a < side; a++) {
        const g = b * side + a;
        if (top[g] < 0 && bot[g] < 0) continue;
        const i = a * k, j = b * k, x = c.cx - HALF + SP * i, y = c.cy - HALF + SP * j;
        const raw = rawAt(i, j), water = raw < sea, z = heightAt(i, j);
        let n = [0, 0, 127];
        if (t && !water) {
          // Normal from the neighbours at this step, canopy included (z in game units, 16 to the metre).
          const dzdx = (heightAt(i + k, j) - heightAt(i - k, j)) / 16 / (2 * k * SP), dzdy = (heightAt(i, j + k) - heightAt(i, j - k)) / 16 / (2 * k * SP);
          const l = Math.hypot(dzdx, dzdy, 1);
          n = [Math.round(-dzdx / l * 127), Math.round(-dzdy / l * 127), Math.round(1 / l * 127)];
        } else if (etched && water) n = [Math.min(127, Math.round(sea - raw)), 0, 0];   // Etched: the water's depth, for its shore
        let rgb = water ? WATER_RGB : colourAt(i, j), dens = 0;
        if (veg && !water) {
          vegAt(i, j);
          // The canopy's share of the ground, for the shader's noise (1.4.0): in the flag byte, 0 to 254.
          dens = vd * canopyShare(i, j);
          if (vd > 0) {
            // Toward the canopy colour by density (where real trees stand, a third of it: shade on the
            // forest floor between them); higher bumps a little lighter.
            const s = canopyShare(i, j), f = vd * (0.35 + 0.65 * s), lift = 0.85 + 0.3 * bump(i, j);
            rgb = [rgb[0] + (vr * lift - rgb[0]) * f, rgb[1] + (vg * lift - rgb[1]) * f, rgb[2] + (vb * lift - rgb[2]) * f].map(v => Math.max(0, Math.min(255, Math.round(v))));
          }
        }
        if (top[g] >= 0) put(top[g], x, y, z, rgb, n, Math.max(0, Math.min(254, Math.round(dens * 254))));
        if (bot[g] >= 0) { put(stop[g], x, y, z, rgb, n, 255); put(bot[g], x, y, z - skirt, rgb, n, 255); }
      }
      let o = 0;
      const base0 = c.voff;
      for (let b = 0; b < cells; b++) for (let a = 0; a < cells; a++) {
        if (!inc[b * cells + a]) continue;
        const v00 = top[b * side + a], v10 = top[b * side + a + 1], v01 = top[(b + 1) * side + a], v11 = top[(b + 1) * side + a + 1];
        idx[o++] = base0 + v00; idx[o++] = base0 + v10; idx[o++] = base0 + v11;
        idx[o++] = base0 + v00; idx[o++] = base0 + v11; idx[o++] = base0 + v01;
        for (const [na, nb, a1, b1, a2, b2] of [[-1, 0, 0, 0, 0, 1], [1, 0, 1, 0, 1, 1], [0, -1, 0, 0, 1, 0], [0, 1, 0, 1, 1, 1]]) {
          if (has(a + na, b + nb)) continue;
          const g1 = (b + b1) * side + a + a1, g2 = (b + b2) * side + a + a2;
          idx[o++] = base0 + stop[g1]; idx[o++] = base0 + stop[g2]; idx[o++] = base0 + bot[g2];
          idx[o++] = base0 + stop[g1]; idx[o++] = base0 + bot[g2]; idx[o++] = base0 + bot[g1];
        }
      }
      return { vertices: out, indices: idx };
    }
    // A region's detail texture (1.3.0), for its texture array (step s points, n texels a side,
    // texel (a, b) on tile point (a s, b s)): ground colour with the canopy mixed in (rgb) and
    // the game's ground light of the ground with the canopy on it (a; the light direction is the
    // pass's, which the game never changes: the page builds again if it ever does), per texel,
    // plus a box-filtered mip chain (light is near linear in the normal, so a mip's light is
    // its mean). The mesh's own colour and normals are per vertex (16 to 256 m apart), and lit
    // like a mesh face they came out flat; this gives every fragment its 16 m (32 m, 64 m)
    // ground. A coarser texel is the tent-weighted mean of the 16 m points around it; its
    // canopy bumps (a stable hash per texel) are scaled with the step, so far forest is as rough
    // per texel as near forest.
    function detail(c, t, sea, L) {
      const s = CLASS_STEP[c.cls], n = (N - 1) / s + 1, S = SP * s, nn = n * n, span = t.hMax - t.hMin;
      const veg = !!(t.fol && canopyOn && biomes.length), fol = c.fol || t.fol;
      const etched = !!(plan && plan.etched), trgb = rgbOf(t);
      // Per texel: ground height, colour (rgb + light), canopy density, height and colour.
      const G = new Float32Array(nn), col = new Float32Array(nn * 4), cd = new Float32Array(nn), ch = new Float32Array(nn), cc = new Float32Array(nn * 3);
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
        const i0 = a * s, j0 = b * s;
        let ws = 0, gs = 0, r = 0, g = 0, bl = 0, ds = 0, hs = 0, cr = 0, cg = 0, cb = 0;
        for (let dj = 1 - s; dj < s; dj++) for (let di = 1 - s; di < s; di++) {
          const ii = i0 + di, jj = j0 + dj;
          if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
          const w = (s - Math.abs(di)) * (s - Math.abs(dj)), q = jj * N + ii;
          const raw = t.hMin + t.h[q] / 65535 * span;
          ws += w;
          if (raw < sea) { gs += w * sea; r += w * WATER_RGB[0]; g += w * WATER_RGB[1]; bl += w * WATER_RGB[2]; continue; }
          gs += w * raw; r += w * trgb[q * 3]; g += w * trgb[q * 3 + 1]; bl += w * trgb[q * 3 + 2];
          if (!veg) continue;
          const d = fol[q] / 255, B = biomes[t.bio[q]];
          if (!d || !B) continue;
          ds += w * d; hs += w * d * B.h; cr += w * d * B.rgb[0]; cg += w * d * B.rgb[1]; cb += w * d * B.rgb[2];
        }
        const k = b * n + a;
        G[k] = gs / ws; col[k * 4] = r / ws; col[k * 4 + 1] = g / ws; col[k * 4 + 2] = bl / ws;
        if (ds > 0) { cd[k] = ds / ws; ch[k] = hs / ds; cc[k * 3] = cr / ds; cc[k * 3 + 1] = cg / ds; cc[k * 3 + 2] = cb / ds; }
      }
      // Canopy: as the mesh's (share: none where the near trees stand), bump per texel, scaled by s.
      const H = new Float32Array(nn);
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
        const k = b * n + a, d = cd[k];
        if (!(d > 0)) { H[k] = G[k]; continue; }
        const share = treesOn ? smooth(TREE_IN, TREE_OUT, boxDist(c.ox - HALF + S * a, c.oy - HALF + S * b)) : 1;
        const bump = hash(a + 4096 * c.q, b + 4096 * c.r, 100 + s);
        H[k] = G[k] + ch[k] * d * share * (0.45 + 0.55 * bump) * s;
        const f = d * (0.35 + 0.65 * share), lift = 0.85 + 0.3 * bump;
        for (let q = 0; q < 3; q++) col[k * 4 + q] += (cc[k * 3 + q] * lift - col[k * 4 + q]) * f;
      }
      // Light of each texel's normal (central differences of the canopy-topped heights).
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
        const a0 = Math.max(0, a - 1), a1 = Math.min(n - 1, a + 1), b0 = Math.max(0, b - 1), b1 = Math.min(n - 1, b + 1);
        const dzdx = (H[b * n + a1] - H[b * n + a0]) / 16 / ((a1 - a0) * S), dzdy = (H[b1 * n + a] - H[b0 * n + a]) / 16 / ((b1 - b0) * S);
        const l = Math.hypot(dzdx, dzdy, 1);
        // Etched: that style's slope shade instead (0.8 of it, so it fits a byte).
        col[(b * n + a) * 4 + 3] = 255 * (etched ? 0.8 * etchedSlope(-dzdx / l, -dzdy / l, 1 / l) : groundLight(-dzdx / l, -dzdy / l, 1 / l, L));
      }
      // Mips: box filter (the overlap of each texel with the level above), down to 1 x 1.
      const levels = [[col, n]];
      while (levels[levels.length - 1][1] > 1) {
        const [c0, m0] = levels[levels.length - 1], m = Math.max(1, m0 >> 1);
        levels.push([shrink(c0, m0, m), m]);
      }
      let total = 0;
      for (const [, m] of levels) total += m * m * 4;
      const out = new Uint8Array(total), sizes = [];
      let o = 0;
      for (const [cl, m] of levels) {
        for (let q = 0; q < m * m * 4; q++) out[o + q] = Math.max(0, Math.min(255, Math.round(cl[q])));
        sizes.push(m); o += m * m * 4;
      }
      return { cls: c.cls, layer: c.layer, sizes, data: out.buffer };
    }
    // The game's own ground light (its terrain samples' diffuse against the ground normal, fitted
    // in the world: rms 3.4 of 255 over 19,877 samples; about 198 on level ground, 4 a degree of
    // slope toward or away from the light), 0..1. A mesh face's light (MESH_VS) is 1 on all but
    // steep slopes turned away, which left far land without any relief.
    function groundLight(nx, ny, nz, L) {
      return Math.max(0, Math.min(1, -1.212 + 1.431 * (nx * L[0] + ny * L[1] + nz * L[2]) + 0.977 * nz));
    }
    // An n x n grid of 4 floats to m x m, each target texel the overlap-weighted mean of the source.
    function shrink(src, n, m) {
      const w = [];   // per target index: [source index, weight] pairs
      for (let t = 0; t < m; t++) {
        const a = t * n / m, b = (t + 1) * n / m, list = [];
        for (let k = Math.floor(a); k < Math.ceil(b); k++) { const ov = Math.min(b, k + 1) - Math.max(a, k); if (ov > 1e-6) list.push([k, ov / (b - a)]); }
        w.push(list);
      }
      const tmp = new Float32Array(n * m * 4), out = new Float32Array(m * m * 4);
      for (let y = 0; y < n; y++) for (let x = 0; x < m; x++) for (const [k, wt] of w[x]) for (let ch = 0; ch < 4; ch++) tmp[(y * m + x) * 4 + ch] += src[(y * n + k) * 4 + ch] * wt;
      for (let y = 0; y < m; y++) for (const [k, wt] of w[y]) for (let x = 0; x < m; x++) for (let ch = 0; ch < 4; ch++) out[(y * m + x) * 4 + ch] += tmp[(k * m + x) * 4 + ch] * wt;
      return out;
    }
    // The noise texture (1.4.0): NOISE_N² texels, four independent tiling value-noise sums
    // (lattice cells of the given texel sizes and weights, smoothstep between lattice points),
    // each stretched so its 1st and 99th percentiles are 0 and 255. The shader samples it in
    // world metres at several scales (mipmapped, anisotropic: no shimmer at any distance).
    //   r: canopy clumps, g: grain, b: rock (strata, streaks), a: broad (macro brightness, tint).
    const NOISE_N = 256, NOISE_OCT = [[[16, 0.55], [8, 0.3], [4, 0.15]], [[8, 0.5], [4, 0.3], [2, 0.2]], [[16, 0.5], [8, 0.3], [4, 0.2]], [[32, 0.6], [16, 0.4]]];
    function noiseTexture() {
      const n = NOISE_N, out = new Uint8Array(n * n * 4), v = new Float32Array(n * n);
      const sm = t => t * t * (3 - 2 * t);
      NOISE_OCT.forEach((oct, ch) => {
        v.fill(0);
        oct.forEach(([cell, w], o) => {
          const P = n / cell, lat = new Float32Array(P * P);
          for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) lat[j * P + i] = hash(i, j, 7919 + ch * 31 + o);
          for (let y = 0; y < n; y++) {
            const fy = y / cell, j0 = Math.floor(fy), ty = sm(fy - j0), r0 = (j0 % P) * P, r1 = ((j0 + 1) % P) * P;
            for (let x = 0; x < n; x++) {
              const fx = x / cell, i0 = Math.floor(fx), tx = sm(fx - i0), i1 = (i0 + 1) % P, ia = i0 % P;
              const a = lat[r0 + ia] + (lat[r0 + i1] - lat[r0 + ia]) * tx, b = lat[r1 + ia] + (lat[r1 + i1] - lat[r1 + ia]) * tx;
              v[y * n + x] += w * (a + (b - a) * ty);
            }
          }
        });
        const s = Array.from(v).sort((p, q) => p - q), lo = s[Math.floor(n * n * 0.01)], hi = s[Math.floor(n * n * 0.99)];
        for (let q = 0; q < n * n; q++) out[q * 4 + ch] = Math.max(0, Math.min(255, Math.round((v[q] - lo) / (hi - lo) * 255)));
      });
      return out;
    }
    // The sea: one plane at the water level, SEA_E each way, drawn last (land, also land at the
    // water level, wins). Discarded inside the game's own map like everything else. It reaches
    // (nearly) to the horizon and, unlike land, is not cut at FADE_TO (1.8.1: from a mountain the
    // gap between its old 60 km end and the horizon showed the game's backdrop, a dark band).
    function seaPlane(p) {
      const out = new ArrayBuffer(4 * VB), f = new Float32Array(out), u8 = new Uint8Array(out), u16 = new Uint16Array(out);
      const E = SEA_E;
      [[-E, -E], [E, -E], [E, E], [-E, E]].forEach(([dx, dy], v) => {
        const o = v * VB;
        f[o / 4] = p.ox + dx; f[o / 4 + 1] = p.oy + dy; f[o / 4 + 2] = p.sea;
        u8.set([...WATER_RGB, 255], o + 12); u16[o / 2 + 9] = 65535;
      });
      const b = p.sea0.voff;
      return { vertices: out, indices: new Uint32Array([b, b + 1, b + 2, b, b + 2, b + 3]) };
    }

    // The trees near the game's own map: every land region whose hexagon comes within TREE_OUT of
    // the square. One candidate per 16 m tile point inside the region's own hexagon, kept with the
    // point's foliage density (thinned out from TREE_IN to TREE_OUT), at a stable jittered spot, on
    // the true ground (the tile's heights, not the canopy). Sorted by bearing sector (from the
    // current region's centre) so the page draws only the sectors in view.
    // Instance (20 bytes): x, y (world m), z (game units) f32; crown r, g, b, type u8; height
    // (1/8 m), crown width, turn, spare u8.
    async function buildTrees(p) {
      const list = [];
      for (const c of p.chunks) {
        if (!c.treeZone) continue;
        const t = await tile(c.id);
        if (plan !== p) return null;
        if (!t || !t.fol) continue;
        // 1.6.1: none in a town's clearing, and none on or next to a building's 4 m cell.
        const cl = cleared(c, t), fol = cl ? cl.fol : t.fol;
        let occ = null;
        if (cl) {
          const g = bdata.regions.get(c.q + ',' + c.r);
          occ = new Uint8Array(512 * 512);
          for (let k = g[0]; k < g[0] + g[1]; k++) for (let j = bdata.j[k]; j < bdata.j[k] + bdata.rows[k] && j < 512; j++) for (let i = bdata.i[k]; i < bdata.i[k] + bdata.len[k] && i < 512; i++) occ[j * 512 + i] = 1;
        }
        const onBuilt = (x, y) => {
          if (!occ) return false;
          const ci = Math.floor((x + HALF) / 4), cj = Math.floor((y + HALF) / 4);
          for (let j = Math.max(0, cj - 1); j <= Math.min(511, cj + 1); j++) for (let i = Math.max(0, ci - 1); i <= Math.min(511, ci + 1); i++) if (occ[j * 512 + i]) return true;
          return false;
        };
        const hAt = (x, y) => {   // bilinear ground height at local (x, y)
          const fx = Math.max(0, Math.min(N - 1.001, (x + HALF) / SP)), fy = Math.max(0, Math.min(N - 1.001, (y + HALF) / SP));
          const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, s = (t.hMax - t.hMin) / 65535;
          const h = (a, b) => t.hMin + t.h[b * N + a] * s;
          return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
        };
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
          const q = j * N + i, d = fol[q];
          if (!d) continue;
          const lx = SP * i - HALF, ly = SP * j - HALF;
          if (!inHex(lx, ly, HEX + 8)) continue;
          const keep = d / 255 * (1 - smooth(TREE_IN, TREE_OUT, boxDist(c.ox + lx, c.oy + ly)));
          if (!(keep > 0) || hash(i + 4096 * c.q, j + 4096 * c.r, 1) >= keep) continue;
          const x = lx + (hash(i + 4096 * c.q, j + 4096 * c.r, 2) - 0.5) * 14, y = ly + (hash(i + 4096 * c.q, j + 4096 * c.r, 3) - 0.5) * 14;
          if (!inHex(x, y, HEX) || (Math.abs(c.ox + x) < SQ + 4 && Math.abs(c.oy + y) < SQ + 4) || onBuilt(x, y)) continue;
          const z = hAt(x, y);
          if (z < p.sea + 8) continue;
          const B = biomes[t.bio[q]];
          if (!B || B.type < 0 || !(B.treeM > 0)) continue;
          const r4 = hash(i + 4096 * c.q, j + 4096 * c.r, 4), r5 = hash(i + 4096 * c.q, j + 4096 * c.r, 5);
          // Broadleaf woods have a conifer in four; conifer woods a broadleaf in eight.
          let type = B.type;
          if (type === 1 && r5 < 0.25) type = 0; else if (type === 0 && r5 > 0.875) type = 1;
          const lift = 0.8 + 0.4 * hash(i + 4096 * c.q, j + 4096 * c.r, 6);
          list.push({ x: c.cx + x, y: c.cy + y, z, rgb: [B.rgb[0] * lift, B.rgb[1] * lift, B.rgb[2] * lift], type,
            h: Math.min(255, Math.round(B.treeM * (0.7 + 0.6 * r4) * 8)), w: Math.round(hash(i + 4096 * c.q, j + 4096 * c.r, 7) * 255),
            turn: Math.round(hash(i + 4096 * c.q, j + 4096 * c.r, 8) * 255),
            sector: Math.min(SECTORS - 1, Math.floor((Math.atan2(c.oy + y, c.ox + x) + Math.PI) / (2 * Math.PI) * SECTORS)) });
          if (list.length >= MAX_TREES) break;
        }
        if (list.length >= MAX_TREES) break;
      }
      list.sort((a, b) => a.sector - b.sector);
      const out = new ArrayBuffer(list.length * TREE_BYTES), f = new Float32Array(out), u8 = new Uint8Array(out);
      const sectors = new Array(SECTORS + 1).fill(list.length);
      list.forEach((e, n) => {
        const o = n * TREE_BYTES;
        f[o / 4] = e.x; f[o / 4 + 1] = e.y; f[o / 4 + 2] = e.z;
        u8[o + 12] = Math.min(255, Math.round(e.rgb[0])); u8[o + 13] = Math.min(255, Math.round(e.rgb[1])); u8[o + 14] = Math.min(255, Math.round(e.rgb[2])); u8[o + 15] = e.type;
        u8[o + 16] = e.h; u8[o + 17] = e.w; u8[o + 18] = e.turn; u8[o + 19] = 0;
        if (sectors[e.sector] > n) sectors[e.sector] = n;
      });
      for (let s = SECTORS - 1; s >= 0; s--) if (sectors[s] > sectors[s + 1]) sectors[s] = sectors[s + 1];
      return { data: out, count: list.length, sectors };
    }

    // ---- buildings (1.5.0)
    // FTB1 (inflated, BUILDINGS.md) -> { at, version, runs, regions: Map 'q,r' -> [first, count], and the columns }.
    function readBuildings(buf) {
      const dv = new DataView(buf), u8 = new Uint8Array(buf);
      if (buf.byteLength < 32 || String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'FTB1') return null;
      const R = dv.getUint32(16, true), T = dv.getUint32(20, true), regions = new Map();
      if (32 + 16 * R + 11 * T > buf.byteLength) return null;
      for (let k = 0; k < R; k++) { const o = 32 + 16 * k; regions.set(dv.getInt16(o, true) + ',' + dv.getInt16(o + 2, true), [dv.getUint32(o + 4, true), dv.getUint32(o + 8, true)]); }
      let o = 32 + 16 * R;
      const w16 = () => { const a = new Uint16Array(buf.slice(o, o + 2 * T)); o += 2 * T; return a; };
      const w8 = () => { const a = new Uint8Array(buf, o, T); o += T; return a; };
      const i = w16(), j = w16(), bottom = w16(), top = w16(), len = w8(), rows = w8(), flags = w8();
      // The always-lit lights (bake version 2, BUILDINGS.md): where word 28 says, per region [first, count]; x, y in
      // quarter metres from the region's south-west corner, floor and height above it in game units, kind.
      // Version 3 (1.7.0): the section's head also holds the time the torches are lit for (f64), and each light a
      // brightness and a facing byte; version 2 lights are full and seen from all sides.
      const lights = { regions: new Map(), n: 0, litAt: 0 };
      const lo = dv.getUint32(28, true), ver = dv.getUint16(4, true), lh = ver >= 3 ? 16 : 8, lw = ver >= 3 ? 11 : 9;
      if (ver >= 2 && lo && lo + lh <= buf.byteLength) {
        const LR = dv.getUint32(lo, true), LN = dv.getUint32(lo + 4, true);
        if (lo + lh + 12 * LR + lw * LN <= buf.byteLength) {
          if (ver >= 3) lights.litAt = dv.getFloat64(lo + 8, true);
          for (let k = 0; k < LR; k++) { const q = lo + lh + 12 * k; lights.regions.set(dv.getInt16(q, true) + ',' + dv.getInt16(q + 2, true), [dv.getUint32(q + 4, true), dv.getUint32(q + 8, true)]); }
          o = lo + lh + 12 * LR;
          const l16 = () => { const a = new Uint16Array(buf.slice(o, o + 2 * LN)); o += 2 * LN; return a; };
          const l8 = () => { const a = new Uint8Array(buf, o, LN); o += LN; return a; };
          lights.x = l16(); lights.y = l16(); lights.floor = l16(); lights.up = l16(); lights.kind = l8();
          lights.bright = ver >= 3 ? l8() : new Uint8Array(LN).fill(255); lights.face = ver >= 3 ? l8() : new Uint8Array(LN).fill(255); lights.n = LN;
        }
      }
      return { at: dv.getFloat64(8, true), version: dv.getUint16(4, true), runs: T, regions, i, j, bottom, top, len, rows, flags, lights };
    }
    // Reads the realm's buildings (the app bakes them; 404 while it has none), at most every B_RECHECK ms (B_RETRY
    // while none came); a new version gets a new share of the layout.
    async function loadBuildings() {
      if (bLoading || !brealm || !bbase) return;
      const now = performance.now();
      if (bTried && now - bTried < (bdata ? B_RECHECK : B_RETRY)) return;
      bLoading = true; bTried = now;
      try {
        const res = await fetch(bbase + brealm + '.bin');
        if (!res.ok) return;
        const raw = new Uint8Array(await res.arrayBuffer());
        const buf = raw[0] === 0x46 && raw[1] === 0x54 && raw[2] === 0x42 ? raw.buffer
          : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
        const d = readBuildings(buf);
        if (!d || (bdata && d.at === bdata.at && d.version === bdata.version && d.runs === bdata.runs && d.lights.n === bdata.lights.n && d.lights.litAt === bdata.lights.litAt)) return;
        bdata = d; bver++;
        if (plan) await bplan(plan);
      } catch (e) {
        self.postMessage({ type: 'error', message: 'buildings: ' + String(e && e.message || e) });
      } finally { bLoading = false; }
    }
    // The buildings' share of a layout: each region's runs that can show (not wholly inside the game's own map square;
    // past the first ring, none under the canopy), in the land's chunk order, so the bands' bearing sectors hold for them.
    function blayout(p) {
      const d = bdata, ver = bver;
      let n = 0, left = 0, nl = 0, nt = 0;
      const bands = p.bands.map(() => ({ first: 0, count: 0, sectors: new Array(SECTORS + 1).fill(-1), chunks: 0 }));
      const lbands = p.bands.map(() => ({ first: 0, count: 0, sectors: new Array(SECTORS + 1).fill(-1), chunks: 0 }));
      for (const c of p.chunks) {
        // Its lights: those outside the game's own map square, in the same band and sector order.
        const lg = d.lights.regions.get(c.q + ',' + c.r), lkeep = [];
        if (lg) for (let k = lg[0]; k < lg[0] + lg[1]; k++) {
          const x = c.ox - HALF + d.lights.x[k] / 4, y = c.oy - HALF + d.lights.y[k] / 4;
          if (Math.abs(x) < SQ && Math.abs(y) < SQ) continue;
          lkeep.push(k);
          if ((d.lights.kind[k] & 15) === FLAME) nt++;
        }
        c.lruns = Uint32Array.from(lkeep); c.loff = nl; nl += lkeep.length;
        const LB_ = lbands[c.band];
        if (!LB_.chunks++) LB_.first = c.loff;
        LB_.count = c.loff + c.lruns.length - LB_.first;
        if (LB_.sectors[c.sector] < 0) LB_.sectors[c.sector] = c.loff;
        const g = d.regions.get(c.q + ',' + c.r), keep = [], s = B_COARSE[c.band] || 0;
        // Runs the bake marked hidden (under the canopy) are drawn since 1.6.1: their ground is a clearing now.
        const src = g && s ? bcoarse(d, g[0], g[0] + g[1], s, true) : d;
        if (g) for (let k = s ? 0 : g[0]; k < (s ? src.n : g[0] + g[1]); k++) {
          const x0 = c.ox - HALF + 4 * src.i[k], y0 = c.oy - HALF + 4 * src.j[k], x1 = x0 + 4 * src.len[k], y1 = y0 + 4 * src.rows[k];
          if (x0 > -SQ && x1 < SQ && y0 > -SQ && y1 < SQ) { left++; continue; }
          keep.push(k);
        }
        if (g && s) left += src.hidden;
        c.bsrc = s ? src : null;
        c.bruns = Uint32Array.from(keep); c.boff = n; c.bsent = 0; n += keep.length;
        const B = bands[c.band];
        if (!B.chunks++) B.first = c.boff;
        B.count = c.boff + c.bruns.length - B.first;
        if (B.sectors[c.sector] < 0) B.sectors[c.sector] = c.boff;
      }
      for (const B of [...bands, ...lbands]) {
        B.sectors[SECTORS] = B.first + B.count;
        for (let s = SECTORS - 1; s >= 0; s--) if (B.sectors[s] < 0) B.sectors[s] = B.sectors[s + 1];
      }
      p.bver = ver;
      return { ver, total: n, left, at: d.at, bands: bands.map(B => ({ first: B.first, count: B.count, sectors: B.sectors })),
        lights: { total: nl, torches: nt, bands: lbands.map(B => ({ first: B.first, count: B.count, sectors: B.sectors })) } };
    }
    // Far out (B_COARSE) a region's runs are put on s x s cells: a cell takes the highest run's top and flags and
    // the lowest bottom of the runs on it, and the cells are joined into runs again (as the bake does, tops within
    // 2 m, the higher kept). Fewer, larger boxes where a 4 m cell is well under a pixel; hidden runs go first unless
    // the trees are drawn there.
    function bcoarse(d, from, to, s, hidden) {
      const cells = new Map();
      let left = 0;
      for (let k = from; k < to; k++) {
        const fl = d.flags[k];
        if (!hidden && (fl & B_HIDDEN)) { left++; continue; }
        for (let j = d.j[k]; j < d.j[k] + d.rows[k]; j++) for (let i = d.i[k]; i < d.i[k] + d.len[k]; i++) {
          const key = Math.floor(j / s) * 1024 + Math.floor(i / s);
          let e = cells.get(key);
          if (!e) cells.set(key, e = { i: key % 1024, j: Math.floor(key / 1024), len: 1, rows: 1, top: -1, bottom: 65535, flags: 0 });
          if (d.top[k] > e.top) { e.top = d.top[k]; e.flags = fl; }
          if (d.bottom[k] < e.bottom) e.bottom = d.bottom[k];
        }
      }
      const list = [...cells.values()].sort((a, b) => a.j - b.j || a.i - b.i), max = Math.floor(255 / s);
      const alongX = f => !(f & B_WEDGE) || ((f >> 4) & 1) === 1, alongY = f => !(f & B_WEDGE) || ((f >> 4) & 1) === 0;
      const rows = [];
      for (const e of list) {
        const r = rows[rows.length - 1];
        if (r && r.j === e.j && r.i + r.len === e.i && r.flags === e.flags && alongX(e.flags) && Math.abs(r.top - e.top) <= 32 && r.len < max) {
          r.len++; r.top = Math.max(r.top, e.top); r.bottom = Math.min(r.bottom, e.bottom);
        } else rows.push(e);
      }
      const open = new Map(), runs = [];
      for (const e of rows) {
        const key = e.i + ',' + e.len + ',' + e.flags, r = open.get(key);
        if (r && r.j + r.rows === e.j && alongY(e.flags) && Math.abs(r.top - e.top) <= 32 && r.rows < max) {
          r.rows++; r.top = Math.max(r.top, e.top); r.bottom = Math.min(r.bottom, e.bottom);
        } else { runs.push(e); open.set(key, e); }
      }
      const n = runs.length, o = { n, hidden: left, i: new Uint16Array(n), j: new Uint16Array(n), len: new Uint8Array(n), rows: new Uint8Array(n),
        flags: new Uint8Array(n), bottom: new Uint16Array(n), top: new Uint16Array(n) };
      runs.forEach((e, k) => { o.i[k] = e.i * s; o.j[k] = e.j * s; o.len[k] = e.len * s; o.rows[k] = e.rows * s; o.flags[k] = e.flags; o.bottom[k] = e.bottom; o.top[k] = e.top; });
      return o;
    }
    // A region's ground (t: its tile) at tile step k (1: the 16 m tile itself; the chunk's k: the land mesh's own
    // triangles) at region-local x, y: lodGround(t, p)(x, y, k).
    function lodGround(t, p) {
      const span = t ? (t.hMax - t.hMin) / 65535 : 0;
      const raw = (i, j) => { const v = t.hMin + t.h[j * N + i] * span; return v < p.sea ? p.sea : v; };
      const lodAt = (x, y, k) => {
        const m = (N - 1) / k;
        const fx = Math.max(0, Math.min(N - 1, (x + HALF) / SP)) / k, fy = Math.max(0, Math.min(N - 1, (y + HALF) / SP)) / k;
        const a = Math.min(m - 1, Math.floor(fx)), b = Math.min(m - 1, Math.floor(fy)), u = fx - a, v = fy - b;
        const h00 = raw(a * k, b * k), h10 = raw((a + 1) * k, b * k), h01 = raw(a * k, (b + 1) * k), h11 = raw((a + 1) * k, (b + 1) * k);
        // The mesh's two triangles: (00, 10, 11) and (00, 11, 01).
        return u >= v ? h00 + u * (h10 - h00) + v * (h11 - h10) : h00 + u * (h11 - h01) + v * (h01 - h00);
      };
      return lodAt;
    }
    // A region's instances (BB bytes each): x, y (world m, the south-west corner) f32; bottom, top (game units) u16;
    // cells along x and y, flags, shade u8. Each run stands on this region's level of detail of the ground (t: its
    // tile; the mesh's own triangles), moved up or down by as much as that ground differs from the 16 m ground at
    // its centre, its bottom 2 m under the lowest of its corners there: coarse land neither swallows a building
    // nor leaves one in the air (or on a stick).
    function binst(c, t, p) {
      const d = c.bsrc || bdata, list = c.bruns, out = new ArrayBuffer(list.length * BB), f = new Float32Array(out), u16 = new Uint16Array(out), u8 = new Uint8Array(out);
      const lodAt = lodGround(t, p), lod = (x, y) => lodAt(x, y, c.k);
      for (let n = 0; n < list.length; n++) {
        const q = list[n], lx = 4 * d.i[q] - HALF, ly = 4 * d.j[q] - HALF, wx = 4 * d.len[q], wy = 4 * d.rows[q];
        let bottom = d.bottom[q], top = d.top[q];
        if (t && c.k > 1) {
          const shift = lod(lx + wx / 2, ly + wy / 2) - lodAt(lx + wx / 2, ly + wy / 2, 1);
          top += shift;
          bottom = Math.min(bottom + shift, Math.min(lod(lx, ly), lod(lx + wx, ly), lod(lx, ly + wy), lod(lx + wx, ly + wy)) - 32);
        }
        bottom = Math.max(0, Math.min(65534, Math.floor(bottom)));
        const o = n * BB;
        f[o / 4] = c.cx + lx; f[o / 4 + 1] = c.cy + ly;
        u16[o / 2 + 4] = bottom; u16[o / 2 + 5] = Math.max(bottom + 1, Math.min(65535, Math.round(top)));
        u8[o + 12] = d.len[q]; u8[o + 13] = d.rows[q]; u8[o + 14] = d.flags[q]; u8[o + 15] = Math.floor(hash(d.i[q] + 4096 * c.q, d.j[q] + 4096 * c.r, 11) * 256);
      }
      return out;
    }
    // A region's lights (LB bytes each), moved with its level of detail of the ground as the runs are (the light keeps
    // its height above the ground there): x, y world m, z game units f32; kind, a stable hash, brightness, facing u8.
    // Torches are placed where they can be seen against the columns drawn for this region (torchPlace).
    function linst(c, t, p) {
      const d = bdata.lights, list = c.lruns, out = new ArrayBuffer(list.length * LB), f = new Float32Array(out), u8 = new Uint8Array(out);
      const lodAt = lodGround(t, p);
      let top = null;
      for (let n = 0; n < list.length; n++) {
        const q = list[n];
        let lx = d.x[q] / 4 - HALF, ly = d.y[q] / 4 - HALF, z = d.floor[q] + d.up[q];
        if ((d.kind[q] & 15) === FLAME) {
          if (!top) top = columnTops(c);
          const at = torchPlace(top, lx, ly, z, d.face[q]);
          lx = at[0]; ly = at[1]; z = at[2];
        }
        if (t && c.k > 1) z += lodAt(lx, ly, c.k) - lodAt(lx, ly, 1);
        const o = n * LB;
        f[o / 4] = c.cx + lx; f[o / 4 + 1] = c.cy + ly; f[o / 4 + 2] = z;
        u8[o + 12] = d.kind[q]; u8[o + 13] = Math.floor(hash(d.x[q] + 65536 * c.q, d.y[q] + 65536 * c.r, 13) * 256);
        u8[o + 14] = d.bright[q]; u8[o + 15] = d.face[q];
      }
      return out;
    }
    // The tops of a region's columns on the cells it is drawn with (4 m, from 3.5 km 8 m, past 15 km 16 m: B_COARSE),
    // hidden runs too (all are drawn since 1.6.1): { cs (cell, m), at(x, y) -> the highest top (game units, as baked) over
    // region-local x, y, or undefined }.
    function columnTops(c) {
      const g = bdata.regions.get(c.q + ',' + c.r), cs = 4 * (B_COARSE[c.band] || 1), m = new Map();
      if (g) for (let k = g[0]; k < g[0] + g[1]; k++) {
        for (let j = bdata.j[k]; j < bdata.j[k] + bdata.rows[k]; j++) for (let i = bdata.i[k]; i < bdata.i[k] + bdata.len[k]; i++) {
          const key = Math.floor(i * 4 / cs) * 4096 + Math.floor(j * 4 / cs);
          if (!(m.get(key) >= bdata.top[k])) m.set(key, bdata.top[k]);
        }
      }
      return { cs, at: (x, y) => m.get(Math.floor((x + HALF) / cs) * 4096 + Math.floor((y + HALF) / cs)) };
    }
    // <torchPlace>
    // Where a torch's flame (region-local x, y m; z game units; face: yaw / 2, 255 all sides) is drawn against its
    // region's columns (top: columnTops). A torch on a wall face whose way out (its facing) is clear of columns within
    // one cell is on an outer face: pushed out along its facing to clear the column, by at least half a cell + 0.5 m. One
    // deeper in a footprint, and a post or top torch inside a column, sits 0.5 m (8 units) over the column's top. Else as
    // it is. Pure (scripts/far-terrain-tests.js reads the block between the torchPlace marks). -> [x, y, z]
    function torchPlace(top, x, y, z, face) {
      const cs = top.cs;
      if (face !== 255) {
        const a = face * 2 * Math.PI / 180, fx = -Math.sin(a), fy = Math.cos(a);
        let s = 0;
        while (s <= cs + 0.25 && top.at(x + fx * s, y + fy * s) !== undefined) s += 0.25;
        if (s <= cs) { const push = Math.max(cs / 2 + 0.5, s + 0.5); return [x + fx * push, y + fy * push, z]; }
      }
      const h = top.at(x, y);
      return [x, y, h !== undefined && h + 8 > z ? h + 8 : z];
    }
    // </torchPlace>
    // A new buildings version for a layout: its share (posted), then the instances of the regions built before it
    // came, nearest first (the rest come with their regions).
    async function bplan(p) {
      const bl = blayout(p);
      self.postMessage({ type: 'blayout', serial: p.serial, ...bl });
      // Regions built before these buildings came, with towns in them then or now: built again (their clearings, and
      // their runs with them), and the near trees if one of those is near the map.
      let again = false;
      for (const c of p.chunks) {
        if (!c.built || c.clearedFor === bl.ver) continue;
        if (!bdata.regions.has(c.q + ',' + c.r) && !c.hadTown) { c.clearedFor = bl.ver; continue; }
        c.built = false; c.state = 0; p.left++; again = true;
        if (c.treeZone && p.trees0.state) { p.trees0.state = 0; p.left++; }
      }
      if (again && up) setTimeout(pump, 0);
      const done = p.chunks.filter(c => c.built).sort((a, b) => a.dc - b.dc);
      for (const c of done) {
        if (plan !== p || p.bver !== bl.ver) return;
        if (c.bsent === bl.ver) continue;
        if (!c.bruns.length && !c.lruns.length) { c.bsent = bl.ver; continue; }
        const t = await tile(c.id);
        if (plan !== p || p.bver !== bl.ver) return;
        if (c.bsent === bl.ver) continue;
        const data = c.bruns.length ? binst(c, t, p) : null, ldata = c.lruns.length ? linst(c, t, p) : null;
        c.bsent = bl.ver;
        self.postMessage({ type: 'bchunk', serial: p.serial, bver: bl.ver, boff: c.boff, data, loff: c.loff, ldata }, [data, ldata].filter(Boolean));
      }
    }

    // The layout for a region: every land region within R_MAX, by band (level of detail) and
    // bearing sector, with exact offsets; then the sea plane.
    function layout(zone, sea, serial) {
      const t0 = performance.now();
      const here = parseId(zone);
      if (!here || !index) return null;
      const [ox, oy] = centreOf(zone, here.q, here.r);
      const chunks = [];
      for (const [id, e] of Object.entries(index.regions)) {
        if (id === zone || e.sea) continue;
        const pr = parseId(id);
        if (!pr) continue;
        const [cx, cy] = centreOf(id, pr.q, pr.r), dx = cx - ox, dy = cy - oy, dc = Math.hypot(dx, dy);
        if (dc > R_MAX + HEX_R) continue;
        const dn = dc - HEX;
        let band = 0;
        while (dn >= LODS[band][0]) band++;
        const bear = Math.atan2(dy, dx), sector = Math.min(SECTORS - 1, Math.floor((bear + Math.PI) / (2 * Math.PI) * SECTORS));
        const c = { id, q: pr.q, r: pr.r, cx, cy, ox: dx, oy: dy, dc, bear, k: LODS[band][1], band, sector, state: 0,
          treeZone: treesOn && Math.hypot(Math.max(Math.abs(dx) - HEX_R - SQ, 0), Math.max(Math.abs(dy) - HEX_R - SQ, 0)) < TREE_OUT };
        const sz = mesh(c, null, sea, true);
        if (!sz.cells) continue;
        c.nv = sz.nv; c.ni = sz.ni;
        chunks.push(c);
      }
      chunks.sort((a, b) => a.band - b.band || a.sector - b.sector || a.dc - b.dc);
      // Detail texture layers: one per region in its band's array (none past the driver's limit).
      const classes = CLASS_STEP.map(s => ({ step: s, n: (N - 1) / s + 1, count: 0 }));
      for (const c of chunks) {
        c.cls = CLASS_OF_BAND[c.band];
        const C = classes[c.cls];
        c.layer = C.count < maxLayers ? C.count++ : -1;
      }
      let nv = 0, ni = 0;
      const bands = LODS.map(() => ({ first: 0, count: 0, sectors: new Array(SECTORS + 1).fill(-1), dmin: Infinity, chunks: 0 }));
      for (const c of chunks) {
        c.voff = nv; c.ioff = ni; nv += c.nv; ni += c.ni;
        const B = bands[c.band];
        if (!B.chunks++) B.first = c.ioff;
        B.count = c.ioff + c.ni - B.first;
        if (B.sectors[c.sector] < 0) B.sectors[c.sector] = c.ioff;
        B.dmin = Math.min(B.dmin, c.dc);
      }
      for (const B of bands) {
        // Empty sectors start where the next one does.
        B.sectors[SECTORS] = B.first + B.count;
        for (let s = SECTORS - 1; s >= 0; s--) if (B.sectors[s] < 0) B.sectors[s] = B.sectors[s + 1];
      }
      const sea0 = { voff: nv, ioff: ni, nv: 4, ni: 6, state: 0, sea: true, dc: 20000, bear: 0, band: -1 };
      nv += 4; ni += 6;
      // The trees: one job, after the regions in view next door (it reads their tiles).
      const trees0 = { trees: true, state: treesOn && chunks.some(c => c.treeZone) ? 0 : 1, dc: 1800 };
      return { t0, serial, zone, ox, oy, sea, chunks, bands, sea0, trees0, nv, ni, classes, left: chunks.length + 1 + (trees0.state ? 0 : 1), ms: performance.now() - t0 };
    }
    // Next to build: the sea plane once the regions in view are done; regions in view nearest first
    // (the trees once those nearer than 1.8 km are done), then the rest.
    function next(p) {
      let best = null, bestKey = Infinity;
      for (const c of p.chunks) {
        if (c.state) continue;
        const inView = angDist(c.bear, bearing) < 1.2 + Math.asin(Math.min(1, (HEX_R + 1000) / c.dc));
        const key = c.dc + (inView ? 0 : 1e6);
        if (key < bestKey) { bestKey = key; best = c; }
      }
      if (!p.trees0.state && p.trees0.dc < bestKey) return p.trees0;
      if (!p.sea0.state && bestKey > 1e6) return p.sea0;
      return best || (p.sea0.state ? null : p.sea0);
    }
    async function pump() {
      if (busy) return;
      // The first buildings read (a local file) before any land, so towns are cleared at once (B_WAIT at most).
      if (bLoading && !bdata && plan && performance.now() - plan.t0 < B_WAIT) { setTimeout(pump, 25); return; }
      busy = true;
      try {
        const t0 = performance.now();
        while (up && plan && plan.left > 0 && performance.now() - t0 < 12) {
          const p = plan, c = next(p);
          if (!c) break;
          c.state = 1; p.left--;
          const b0 = performance.now();
          let m;
          if (c.trees) {
            const tr = await buildTrees(p);
            if (plan !== p || !tr) break;
            self.postMessage({ type: 'trees', serial: p.serial, data: tr.data, count: tr.count, sectors: tr.sectors, ms: performance.now() - b0, left: p.left }, [tr.data]);
            continue;
          }
          if (c.sea) m = seaPlane(p);
          let tex = null, bi = null, li = null;
          if (!c.sea) {
            const t = await tile(c.id);
            if (plan !== p) break;
            // Its towns' clearings (1.6.1), for the mesh and the detail texture only.
            const cl = cleared(c, t);
            c.fol = cl ? cl.fol : null; c.clr = cl ? cl.clr : null; c.clearedFor = bdata ? bver : 0; c.hadTown = !!cl;
            m = mesh(c, t, p.sea, false);
            if (t && c.layer >= 0) tex = detail(c, t, p.sea, p.light);
            c.fol = c.clr = null;
            // Its buildings (1.5.0), if the layout has them.
            if (bdata && p.bver && c.bruns && c.bsent !== p.bver) { if (c.bruns.length) bi = binst(c, t, p); if (c.lruns.length) li = linst(c, t, p); c.bsent = p.bver; }
            c.built = true;
          }
          const list = [m.vertices, m.indices.buffer];
          if (tex) list.push(tex.data);
          if (bi) list.push(bi);
          if (li) list.push(li);
          self.postMessage({ type: 'chunk', serial: p.serial, voff: c.voff, ioff: c.ioff, vertices: m.vertices, indices: m.indices, tex, ms: performance.now() - b0, left: p.left,
            binst: bi, boff: c.boff, linst: li, loff: c.loff, bver: p.bver }, list);
        }
      } catch (err) {
        self.postMessage({ type: 'error', message: String(err && err.message || err) });
      } finally { busy = false; }
      if (up && plan && plan.left > 0) setTimeout(pump, 0);
    }
    self.onmessage = async e => {
      const msg = e.data;
      if (!msg) return;
      try {
        if (msg.type === 'view') {
          up = !!msg.up;
          if (Number.isFinite(msg.bearing)) bearing = msg.bearing;
          if (up) { pump(); loadBuildings(); }
        } else if (msg.type === 'zone') {
          base = msg.base;
          if (msg.realm !== brealm) { brealm = typeof msg.realm === 'string' ? msg.realm : ''; bdata = null; bTried = 0; }
          bbase = msg.bbase || '';
          if (!index) { const res = await fetch(base + 'index.json'); index = res.ok ? await res.json() : { regions: {} }; biomes = biomeTable(index); }
          if (msg.maxLayers > 0) maxLayers = msg.maxLayers;
          plan = layout(msg.zone, msg.sea, msg.serial);
          if (plan) { plan.light = msg.light; plan.etched = msg.style === 'etched'; }
          if (!plan) { self.postMessage({ type: 'layout', serial: msg.serial, zone: msg.zone, empty: true }); return; }
          self.postMessage({ type: 'layout', serial: plan.serial, zone: plan.zone, origin: [plan.ox, plan.oy], nv: plan.nv, ni: plan.ni, chunks: plan.chunks.length,
            tris: (plan.ni - 6) / 3, sea: { first: plan.sea0.ioff, count: 6 }, ms: plan.ms, classes: plan.classes,
            bands: plan.bands.map((B, i) => ({ first: B.first, count: B.count, sectors: B.sectors, dmin: B.dmin, chunks: B.chunks, cls: CLASS_OF_BAND[i] })) });
          // The noise texture, once per worker (the page keeps it per GL context).
          if (!noiseSent) { noiseSent = true; const t0 = performance.now(), data = noiseTexture(); self.postMessage({ type: 'noise', n: NOISE_N, data: data.buffer, ms: performance.now() - t0 }, [data.buffer]); }
          // Buildings: the share of this layout now if they are here, else read them.
          if (bdata) bplan(plan).catch(err => self.postMessage({ type: 'error', message: 'buildings: ' + String(err && err.message || err) }));
          loadBuildings();
          if (up) pump();
        }
      } catch (err) {
        self.postMessage({ type: 'error', message: String(err && err.message || err) });
      }
    };
  }

  function worker() {
    if (state.worker) return state.worker;
    const url = URL.createObjectURL(new Blob(['(' + workerMain.toString() + ')()'], { type: 'text/javascript' }));
    const w = state.worker = new Worker(url, { name: 'asciiwraps-far-terrain' });
    URL.revokeObjectURL(url);
    w.onmessage = e => {
      const m = e.data, L = state.layout;
      if (m.type === 'layout') {
        if (!L || m.serial !== L.serial) return;
        if (m.empty) { L.empty = true; return; }
        Object.assign(L, { origin: m.origin, nv: m.nv, ni: m.ni, bands: m.bands, sea: m.sea, classes: m.classes, ready: true, pending: [], gpu: null, chunks: m.chunks, done: 0, upl: 0,
          treesPending: null, trees: null, treeWedges: treeWedges() });
        stats.chunks = m.chunks; stats.tris = m.tris; stats.layoutMs = Math.round(m.ms); stats.built = 0; stats.uploaded = 0; stats.trees = 0;
        idle();
      } else if (m.type === 'trees') {
        if (!L || m.serial !== L.serial) return;
        L.treesPending = m; stats.trees = m.count; stats.treesMs = Math.round(m.ms);
        idle();
      } else if (m.type === 'chunk') {
        if (!L || m.serial !== L.serial) return;
        L.pending.push(m); L.done++; stats.built = L.done; stats.buildMs += m.ms; state.lastChunkAt = performance.now();
        if (m.binst && L.bl && L.bl.ver === m.bver) L.bl.pending.push({ boff: m.boff, data: m.binst });
        if (m.linst && L.bl && L.bl.ver === m.bver) L.bl.lights.pending.push({ loff: m.loff, data: m.linst });
        if (!stats.firstChunkMs) stats.firstChunkMs = Math.round(performance.now() - L.asked);
        idle();
      } else if (m.type === 'blayout') {
        // A buildings version for this layout: its own instance buffer (the old one goes), filled as regions come.
        if (!L || m.serial !== L.serial || !L.ready) return;
        freeBuildings(L);
        L.bl = { ver: m.ver, total: m.total, bands: m.bands, pending: [], gpu: null, upl: 0,
          lights: { total: m.lights.total, bands: m.lights.bands, pending: [], gpu: null, upl: 0 } };
        stats.buildings = m.total; stats.buildingsLeftOut = m.left; stats.buildingsUploaded = 0; stats.buildingsReadyMs = 0;
        stats.lights = m.lights.total; stats.torchLights = m.lights.torches || 0; stats.lightsUploaded = 0;
        stats.buildingsAt = m.at ? new Date(m.at).toISOString() : '';
        idle();
      } else if (m.type === 'bchunk') {
        if (!L || m.serial !== L.serial || !L.bl || L.bl.ver !== m.bver) return;
        if (m.data) L.bl.pending.push({ boff: m.boff, data: m.data });
        if (m.ldata) L.bl.lights.pending.push({ loff: m.loff, data: m.ldata });
        idle();
      } else if (m.type === 'noise') {
        state.noise = { n: m.n, data: new Uint8Array(m.data) }; stats.noiseMs = Math.round(m.ms);
        idle();
      } else if (m.type === 'error') api.error = 'worker: ' + m.message;
    };
    w.onerror = e => { api.error = 'worker: ' + (e.message || 'failed'); };
    return w;
  }
  function seaLevel() {
    try { const v = typeof window.BrowserlandsBaseWaterLevel === 'function' ? Number(window.BrowserlandsBaseWaterLevel()) : NaN; if (v > 0 && v < 4000) return v; } catch {}
    return 440;
  }
  let serial = 0;
  // The layout for a zone and the pass's light direction (the detail textures carry its light;
  // the game has never been seen to change it).
  // style: 'etched' for a layout in Etched's colours (2.2.0), else the Terminal's.
  function ask(zone, light, style = '') {
    const key = zone + ' ' + light.map(v => v.toFixed(3)).join(',') + style;
    if (state.asked === key) return;
    state.asked = key;
    freeGpu(state.layout);
    state.layout = { serial: ++serial, zone, ready: false, asked: performance.now(), seaZ: seaLevel() };
    stats.firstChunkMs = 0; stats.allLoadedMs = 0; stats.buildMs = 0; stats.treesReadyMs = 0;
    let maxLayers = 256;
    try { maxLayers = state.gl.getParameter(state.gl.MAX_ARRAY_TEXTURE_LAYERS) || 256; } catch {}
    worker().postMessage({ type: 'zone', zone, base: TILE_BASE, sea: state.layout.seaZ, serial: state.layout.serial, maxLayers, light, style, realm: realm(), bbase: BUILD_BASE });
  }
  // The game page's realm (its own runtime config: eu, na, ap, ...), '' if unknown: the buildings are per realm.
  function realm() {
    try { const r = window.BROWSERLANDS_RUNTIME && window.BROWSERLANDS_RUNTIME.realm; return typeof r === 'string' && /^[a-z]{2,8}$/.test(r) ? r : ''; } catch { return ''; }
  }
  // Once a page: tells the app the realm (a HEAD request for its buildings), so it can fetch them before the
  // telescope first goes up. Nothing is read.
  function primeBuildings() {
    if (state.primed) return;
    const r = realm();
    if (!r) return;
    state.primed = true;
    stats.buildingsRealm = r;
    try { fetch(BUILD_BASE + r + '.bin', { method: 'HEAD' }).catch(() => {}); } catch {}
  }
  // The worker builds only while the telescope is up; it hears where the view points.
  function view(up, bearing) {
    if (!state.worker) return;
    state.worker.postMessage({ type: 'view', up, bearing });
    state.lastView = performance.now(); state.lastBearing = bearing;
  }

  // ---------------------------------------------------------------- telescope and freecam
  // <viewKind>
  // The view far-terrain draws into (pure; scripts/far-terrain-tests.js reads the block between the viewKind marks):
  // 'telescope' while the telescope's mask is shown (camera-lab mode 1, also the Screenshot camera's view), 'free' in
  // the game's free camera (2.1.0: camera-lab sets window.akCameraInspect for any camera mode, and only the telescope
  // shows the mask, so inspect with the mask hidden is the free camera, mode 2), '' in play (nothing drawn).
  function viewKind(maskShown, inspect) { return maskShown ? 'telescope' : inspect === true ? 'free' : ''; }
  // </viewKind>
  function maskShown() {
    let m = state.mask;
    if (!m || !m.isConnected) m = state.mask = document.getElementById('camera-telescope-mask');
    return !!m && m.hidden === false;
  }
  const currentView = () => viewKind(maskShown(), window.akCameraInspect);
  // A view far-terrain draws into is up: the telescope or (2.1.0) the free camera. (The name is the telescope's, from
  // before the free camera; everything that waits for "the telescope" waits for either.)
  function telescopeUp() { return currentView() !== ''; }

  // ---------------------------------------------------------------- projection
  // The camera's rows (see the top). Returns
  // { P0: [x, y, w], P1: [x, y, z, w], D: [x, y, w], E: [x, y], src } with
  //   sample x = ofx + (P0 . (x, y, 1) - ofx) / dist, dist = D . (x, y, 1)
  //   sample y = ofy + (P1 . (x, y, z, 1) - ofy) / dist,  height = z,
  // in the current region's own frame; E is the camera's ground position.
  //
  // Two sources (1.5.1). A tree in the pass gives the rows exactly (treeRows).
  // A pass with no tree in it (a bare mountainside, snow, rock, open water:
  // measured Dec 10 on the snowy slopes of region 21,-13, the pass had no
  // mesh at all for every yaw from 100 to 250 degrees, at every pitch) gave
  // no camera until 1.5.0, so the whole far land went. Those passes now use
  // the camera's own model (modelRows), from the engine's camera values
  // (AK_CameraExperimentValue: pitch, pivot, yaw, zoom; plain getters, as
  // readCameraPoseSafe), which matches the tree's rows: the view direction
  // fw from the yaw, rt to its right; dist = g fw.(q - E); P0 = f rt;
  // P1 = (f sin(pitch) fw, f cos(pitch) / 16); f = LENS * zoom, g = f /
  // (FOCAL * h); the eye E is K m behind the pose, on the line from the pivot
  // down the view, so its height is the pivot's + 16 tan(pitch) (K + the
  // pivot's distance from the pose). LENS and FOCAL are measured (3 and
  // 28/15 at two window sizes and zooms) and taken again from every tree.
  // Pure functions of their arguments (scripts/far-terrain-tests.js reads
  // the block between the camera marks).
  // <camera>
  const DRAW_WORDS = 29, LENS = 3, FOCAL = 28 / 15;
  function treeRows(i32, u32, f32, f, k, pose) {
    const count = i32[f + 6], base = u32[f + 7] >> 2;
    const ofx = f32[f + 20];
    for (let d = 0, tries = 0; d < count && tries < 64; d++) {
      if (!u32[base + d * DRAW_WORDS]) continue;
      tries++;
      const v = base + d * DRAW_WORDS + 1;
      // r0..r2 (words 16..26): [a, b, 0], [-b, a, 0], [0, 0, 16 s] with s = |(a, b)|.
      const a = f32[v + 16], b = f32[v + 17], s = Math.hypot(a, b);
      if (!(s > 1e-6) || f32[v + 18] !== 0 || f32[v + 22] !== 0 || f32[v + 24] !== 0 || f32[v + 25] !== 0) continue;
      if (Math.abs(f32[v + 20] + b) > 1e-5 * s || Math.abs(f32[v + 21] - a) > 1e-5 * s || Math.abs(f32[v + 26] - 16 * s) > 1e-4 * s) continue;
      if (f32[v + 2] !== 0 || f32[v + 14] !== 0) continue;
      // Row P times L (rows r0 = [a, b], r1 = [-b, a]): m = [P_x a - P_y b, P_x b + P_y a] -> P from m.
      const det = a * a + b * b;
      const un = (mx, my) => [(mx * a + my * b) / det, (my * a - mx * b) / det];
      const P0 = un(f32[v], f32[v + 1]), P1 = un(f32[v + 4], f32[v + 5]), D = un(f32[v + 12], f32[v + 13]);
      const P1z = f32[v + 6] / f32[v + 26];
      const len = Math.hypot(D[0], D[1]);
      if (!(len > 0)) continue;
      const ex = pose.x - k * D[0] / len, ey = pose.y - k * D[1] / len;
      const Dw = -(D[0] * ex + D[1] * ey), P0w = ofx - (P0[0] * ex + P0[1] * ey);
      // This building's position from its own rows, then the last offset.
      const mw0 = f32[v + 3] - P0w, mwd = f32[v + 15] - Dw, dd = P0[0] * D[1] - P0[1] * D[0];
      const tx = (mw0 * D[1] - P0[1] * mwd) / dd, ty = (P0[0] * mwd - mw0 * D[0]) / dd, tz = f32[v + 11];
      const P1w = f32[v + 7] - (P1[0] * tx + P1[1] * ty + P1z * tz);
      return { P0: [P0[0], P0[1], P0w], P1: [P1[0], P1[1], P1z, P1w], D: [D[0], D[1], Dw], fwd: [D[0] / len, D[1] / len], E: [ex, ey], src: 'tree' };
    }
    return null;
  }
  // cam: [mode, pitch (deg), pivot x, y (m), pivot z (game units), yaw (deg), zoom] (AK_CameraExperimentValue 0 to 6);
  // h, ofx, ofy: the pass's sample rows and offsets; lens, focal: LENS and FOCAL as last measured. maxPitch: the
  // steepest pitch (degrees, up or down) taken: 80 in the telescope (as measured); the free camera (2.1.0) passes
  // FREE_PITCH, its rows checked against the engine's own terrain points before anything is drawn (calibrateFree).
  const FREE_PITCH = 89.5;
  function modelRows(h, ofx, ofy, k, pose, cam, lens = LENS, focal = FOCAL, maxPitch = 80) {
    if (!cam || cam.length < 7 || !cam.every(Number.isFinite) || !(cam[6] > 0) || !(h > 0) || Math.abs(cam[1]) >= maxPitch) return null;
    const yaw = cam[5] * Math.PI / 180, th = cam[1] * Math.PI / 180;
    const fw = [-Math.sin(yaw), Math.cos(yaw)], rt = [fw[1], -fw[0]];
    const fl = lens * cam[6], g = fl / (focal * h), sn = Math.sin(th), cs = Math.cos(th);
    const ex = pose.x - k * fw[0], ey = pose.y - k * fw[1];
    const ez = cam[4] + 16 * Math.tan(th) * (k + Math.hypot(cam[2] - pose.x, cam[3] - pose.y));
    const D = [g * fw[0], g * fw[1]], P0 = [fl * rt[0], fl * rt[1]], P1 = [fl * sn * fw[0], fl * sn * fw[1]], P1z = fl * cs / 16;
    return { P0: [P0[0], P0[1], ofx - (P0[0] * ex + P0[1] * ey)], P1: [P1[0], P1[1], P1z, ofy - (P1[0] * ex + P1[1] * ey) - P1z * ez],
      D: [D[0], D[1], -(D[0] * ex + D[1] * ey)], fwd: fw, E: [ex, ey], src: 'model' };
  }
  // </camera>
  // The pose and the camera values, read once per pass (getters; nothing that can grow the game's memory).
  function viewNow() {
    const pose = window.readCameraPoseSafe ? window.readCameraPoseSafe() : null;
    if (!pose || !Number.isFinite(pose.x) || !Number.isFinite(pose.y)) return null;
    let cam = null;
    try {
      const V = typeof Module !== 'undefined' && Module._AK_CameraExperimentValue;
      if (typeof V === 'function') cam = [0, 1, 2, 3, 4, 5, 6].map(i => +V(i));
    } catch { cam = null; }
    return { pose, cam };
  }
  function projection(i32, u32, f32, f, k, cv) {
    if (!cv) return null;
    const p = treeRows(i32, u32, f32, f, k, cv.pose);
    const h = i32[f + 1], cam = cv.cam;
    if (p) {
      // Keep the camera model's two constants as this tree gives them (they hold while the engine's camera does).
      const fl = Math.hypot(p.P0[0], p.P0[1]), g = Math.hypot(p.D[0], p.D[1]);
      if (cam && cam[6] > 0 && fl > 0 && g > 0 && h > 0) {
        const lens = fl / cam[6], focal = fl / (g * h);
        if (lens > LENS / 2 && lens < LENS * 2 && focal > FOCAL / 2 && focal < FOCAL * 2) { state.lens = lens; state.focal = focal; }
      }
      return p;
    }
    return modelRows(h, f32[f + 20], f32[f + 21], k, cv.pose, cam, state.lens || LENS, state.focal || FOCAL, cv.maxPitch || 80);
  }
  // Bearing (radians, atan2 of the region frame) of the ground line seen in screen column X.
  function columnBearing(p, X, ofx) {
    const nx = (X - ofx) * p.D[0] - p.P0[0], ny = (X - ofx) * p.D[1] - p.P0[1];
    let vx = -ny, vy = nx;
    if (p.D[0] * vx + p.D[1] * vy < 0) { vx = -vx; vy = -vy; }
    return Math.atan2(vy, vx);
  }
  // <bandSpans>
  // Pure (scripts/far-terrain-tests.js reads the block between the bandSpans marks). The bearing sectors (of n, sector
  // i covering bearings -pi + i 2pi/n up) of a band whose nearest land is dmin m from the region's centre that can be
  // in view: the view's centre bearing ac, half its width, widened by the band's own margin for an eye rE m from the
  // centre (the land of a sector stands up to 850 m off its bearing line). Any bearing (0 to 360 degrees all round,
  // as the free camera turns); [[first, last], ...].
  function bandSpans(ac, half, rE, dmin, n) {
    const step = 2 * Math.PI / n;
    const margin = (rE + 850) / dmin >= 1 ? Math.PI : Math.asin((rE + 850) / dmin);
    const hw = half + margin;
    if (hw >= Math.PI * 0.97) return [[0, n - 1]];
    const s0 = Math.floor((ac - hw + Math.PI) / step), s1 = Math.floor((ac + hw + Math.PI) / step);
    if (s1 - s0 + 1 >= n) return [[0, n - 1]];
    if (s0 < 0) return [[s0 + n, n - 1], [0, s1]];
    if (s1 >= n) return [[s0, n - 1], [0, s1 - n]];
    return [[s0, s1]];
  }
  // </bandSpans>
  const wrapAngle = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  // Once per telescope session: the pass's GPU terrain records are ground
  // points the engine projected itself; back-projected with a camera K metres
  // behind the pose, they must lie on the ground (GetTerrainHeightAt). Keeps
  // the K with the best fit, if clearly good; else K stays as it was.
  // GetTerrainHeightAt is a call into the game, which may grow its memory: that
  // would cut off the heap the pass is still reading, so the pass only copies the
  // points and the projection for each K, and the heights are checked after the frame.
  // The pass's GPU terrain records as [X, Y, Z] samples (at most 240), and the height getter; null if too few.
  function terrainPoints(i32, u32, f32, f) {
    const tris = i32[f + 25];
    const H = typeof window.GetTerrainHeightAt === 'function' ? window.GetTerrainHeightAt : Module._AK_GetTerrainHeightAt;
    if (!(tris > 64) || typeof H !== 'function') return null;
    const w = i32[f], h = i32[f + 1];
    const tt = u32[f + 26] >> 2, pts = [];
    for (let i = 0; i < tris && pts.length < 240; i += Math.max(1, Math.floor(tris / 240))) {
      const X = i32[tt + i * 12], Y = i32[tt + i * 12 + 1], Z = i32[tt + i * 12 + 2];
      if (X > 0 && X < w && Y > 0 && Y < h) pts.push([X, Y, Z]);
    }
    return pts.length < 60 ? null : { pts, H, ofx: f32[f + 20], ofy: f32[f + 21] };
  }
  // <backProject>
  // Pure (scripts/far-terrain-tests.js reads the block between the backProject marks). The ground point (x, y) that
  // projection p puts at sample (X, Y) for height Z: the inverse of the far land's own projection.
  function backProject(p, X, Y, Z, ofx, ofy) {
    const a1 = p.P0[0] - (X - ofx) * p.D[0], b1 = p.P0[1] - (X - ofx) * p.D[1], r1 = (X - ofx) * p.D[2] - p.P0[2] + ofx;
    const a2 = p.P1[0] - (Y - ofy) * p.D[0], b2 = p.P1[1] - (Y - ofy) * p.D[1], r2 = (Y - ofy) * p.D[2] - p.P1[2] * Z - p.P1[3] + ofy;
    const dd = a1 * b2 - b1 * a2;
    return [(r1 * b2 - b1 * r2) / dd, (a1 * r2 - r1 * a2) / dd];
  }
  // </backProject>
  // The share of the engine's own terrain points that projection p puts back on the ground (within 16 units), -1 for none.
  function fitScore(p, T) {
    if (!p) return -1;
    let ok = 0;
    for (const [X, Y, Z] of T.pts) {
      const [x, y] = backProject(p, X, Y, Z, T.ofx, T.ofy);
      if (Math.abs(T.H(x, y) - Z) < 16) ok++;
    }
    return ok / T.pts.length;
  }
  function calibrate(i32, u32, f32, f, cv) {
    const T = terrainPoints(i32, u32, f32, f);
    if (!T) return false;
    const proj = new Map();
    for (let k = 33; k <= 247; k++) proj.set(k, projection(i32, u32, f32, f, k, cv));
    if (!proj.has(state.k)) proj.set(state.k, projection(i32, u32, f32, f, state.k, cv));
    setTimeout(() => {
      if (state.stopped) return;
      const score = k => fitScore(proj.get(k), T);
      let best = state.k, bestScore = score(state.k);
      for (let k = 40; k <= 240; k += 8) { const sc = score(k); if (sc > bestScore) { best = k; bestScore = sc; } }
      for (let k = best - 7; k <= best + 7; k++) { const sc = score(k); if (sc > bestScore) { best = k; bestScore = sc; } }
      if (bestScore >= 0.6) { state.k = best; stats.k = best; stats.calibrated = true; }
      stats.calibrationScore = Math.round(bestScore * 100) / 100;
    }, 0);
    return true;
  }
  // The free camera (2.1.0). Where its eye is was not measured: the client scripts at hand (11 Dec 2026) have the free
  // camera as camera-lab mode 2, which moves, turns all the way round and tilts freely (AK_MoveCameraExperiment,
  // AK_SetPhotoPose: values 2 to 4 its position, 5 yaw, 1 pitch), and the engine's projection rows come from the pass
  // as in the telescope. So the eye is looked for the way calibrate() checks K: on the line back from a base point
  // along the view, the base being the pose (readCameraPoseSafe, as in the telescope) or the free camera's own
  // position (values 2 and 3), K from 0 to 247; the one that puts the most of the engine's own terrain points back on
  // the ground wins, and only if it puts at least 60 % there is anything drawn. Checked again every FREE_CHECK_MS (the
  // camera moves), every FREE_RETRY_MS until it holds. A free camera the model cannot follow draws nothing, never a
  // wrong far land.
  const FREE_CHECK_MS = 3000, FREE_RETRY_MS = 1000;
  const freeBases = { pose: cv => (cv ? { ...cv, maxPitch: FREE_PITCH } : null),
    pivot: cv => (cv && cv.cam && Number.isFinite(cv.cam[2]) && Number.isFinite(cv.cam[3])
      ? { pose: { ...cv.pose, x: cv.cam[2], y: cv.cam[3] }, cam: cv.cam, maxPitch: FREE_PITCH } : null) };
  function calibrateFree(i32, u32, f32, f, cv) {
    const fr = state.free, T = terrainPoints(i32, u32, f32, f);
    fr.at = performance.now();
    if (!T || !cv) { fr.ok = false; fr.score = -1; return; }
    // Found before: only that base and K +- 8 (a few projections); else every base and K (about 500, once a second
    // at most, until one holds).
    const proj = [], near = fr.ok;
    for (const base of Object.keys(freeBases)) {
      const v = freeBases[base](cv);
      if (!v || (near && base !== fr.base)) continue;
      for (let k = near ? Math.max(0, fr.k - 8) : 0; k <= (near ? fr.k + 8 : 247); k++) proj.push([base, k, projection(i32, u32, f32, f, k, v)]);
    }
    const serial = fr.serial;
    fr.busy = true;
    setTimeout(() => {
      if (state.free !== fr || fr.serial !== serial) return;
      fr.busy = false;
      if (state.stopped) return;
      let best = null, bestScore = -1;
      // Coarse (every 8th K), then the K around the best.
      for (const c of proj) if (near || c[1] % 8 === 0) { const sc = fitScore(c[2], T); if (sc > bestScore) { best = c; bestScore = sc; } }
      if (best) for (const c of proj) if (c[0] === best[0] && Math.abs(c[1] - best[1]) < 8) { const sc = fitScore(c[2], T); if (sc > bestScore) { best = c; bestScore = sc; } }
      fr.ok = !!best && bestScore >= 0.6;
      if (best) { fr.base = best[0]; fr.k = best[1]; }
      fr.score = Math.round(bestScore * 100) / 100;
      stats.free = { ok: fr.ok, base: fr.base, k: fr.k, score: fr.score };
      if (fr.ok) wantRedraw();
    }, 0);
  }

  // ---------------------------------------------------------------- GL
  // The far land: vertex colour and normal for the sea and any region without a detail texture;
  // each land fragment otherwise takes its colour and normal from its region's detail texture.
  const VS = `#version 300 es
precision highp float;precision highp int;
in vec3 a_p;in vec4 a_c;in vec2 a_n;in float a_l;in vec2 a_q;
uniform vec2 u_size;uniform vec2 u_ofs;uniform vec3 u_P0;uniform vec4 u_P1;uniform vec3 u_D;uniform vec2 u_origin;
uniform vec4 u_light;uniform vec3 u_sun;uniform vec2 u_uvs;
out float v_h;out vec3 v_rgb;out vec3 v_n;out float v_dif;out float v_lit;out vec2 v_xy;out vec2 v_c;out float v_skip;out vec2 v_uv;out float v_layer;
void main(){
 vec2 xy=a_p.xy-u_origin;
 float dist=dot(u_D,vec3(xy,1.0));
 float A=dot(u_P0,vec3(xy,1.0)),B=dot(u_P1,vec4(xy,a_p.z,1.0));
 float cx=A-u_ofs.x+u_ofs.x*dist,cy=B-u_ofs.y+u_ofs.y*dist;
 gl_Position=vec4(2.0*cx/u_size.x-dist,2.0*cy/u_size.y-dist,0.0,dist);
 // The layer is the same at every vertex of a region: a plain varying (a flat one costs a
 // provoking-vertex pass on some drivers: measured +0.16 ms a frame).
 v_h=a_p.z;v_rgb=a_c.rgb*255.0;v_xy=xy;v_skip=a_c.a;v_layer=a_l;
 v_c=vec2(1472.0*(a_q.x+0.5*a_q.y),-1274.7895*a_q.y)-u_origin;
 // The texel of tile point (i, j) is at local (16 i - 1024, 16 j - 1024), step and size in u_uvs.
 v_uv=(xy-v_c)*u_uvs.x+u_uvs.y;
 vec3 n=vec3(a_n,sqrt(max(0.0,1.0-dot(a_n,a_n))));v_n=n;
 // The sea: as a mesh face's light in the pass (MESH_VS): diffuse and sun.
 v_dif=clamp(dot(n,u_light.xyz)*(1.0-0.5*u_light.w)+0.5*u_light.w+0.5,0.0,1.0);
 v_lit=clamp((dot(n,u_sun)*0.75+0.25+0.5)*255.0,1.0,255.0);}`;
  // The noise on the far land (1.4.0): a factor on its colour, from the tiling noise texture
  // (mipmapped, anisotropic: what is finer than a sample fades out instead of shimmering).
  // Fixed to the ground: in world metres, or (far flat ground) in bearing and distance from the
  // current region's centre, so it stays put as the telescope turns and as the player walks.
  //   broad (all ground, world): brightness over ~180 to 900 m and a warm/cool tint over ~450 m;
  //   canopy (by the canopy share in the vertex flag): clumps of crowns with dark gaps (shade);
  //   grass and bare ground: a finer, weaker grain;
  //   rock (steep, or grey: stone, scree, snow): strata, bands every ~8 to 32 m of height along
  //     the contour, and streaks down the slope, ~9 to 37 m across (world);
  //   water and shore: little of it.
  // Clumps and grain: in world metres (~20 to 80 m clumps, ~4 to 40 m grain) out to ~1.2 km past
  // the region's centre and on slopes that face it; past ~3 km on flat ground in "bearing and
  // 1/distance" (BEARING_TILES tiles around, seamless), where one feature is a few samples wide
  // and a row or two deep. Seen from a few dozen metres up, a sample of flat ground 5 km out
  // covers ~10 m across and ~600 m along the ray: world-metre clumps average out there (measured:
  // no change on screen past 3.5 km), these do not.
  // The game's haze keeps about a third of a far colour (measured: 0.64 haze), and the air takes
  // more with distance, so the noise is strong and grows with the fade (1 + 1.6 fade).
  const NOISE_GLSL = `
vec4 grain(vec3 rgb,vec3 n,float can,float fade){
 vec2 wp=v_xy+u_origin;
 float r=max(length(v_xy),1.0);vec2 dir=v_xy/r;
 vec4 m1=texture(u_ntx,wp*(1.0/7300.0)+vec2(0.13,0.71));
 vec4 m2=texture(u_ntx,mat2(0.8,0.6,-0.6,0.8)*wp*(1.0/2900.0));
 vec4 c1=texture(u_ntx,mat2(0.96,-0.28,0.28,0.96)*wp*(1.0/1300.0)+vec2(0.5,0.2));
 vec4 c2=texture(u_ntx,mat2(0.6,0.8,-0.8,0.6)*wp*(1.0/520.0)+vec2(0.3,0.9));
 vec2 ap=vec2(atan(v_xy.y,v_xy.x)*${(BEARING_TILES / (2 * Math.PI)).toFixed(7)},360.0/r);
 vec4 a1=texture(u_ntx,ap),a2=texture(u_ntx,ap*0.5+vec2(0.31,0.17));
 float gl2=length(n.xy);vec2 cd=gl2>1e-3?vec2(-n.y,n.x)/gl2:vec2(1.0,0.0);
 float along=dot(wp,cd);
 vec4 s1=texture(u_ntx,vec2(along*(1.0/4000.0),v_h*(1.0/8320.0)));
 vec4 s2=texture(u_ntx,vec2(along*(1.0/600.0),dot(wp,vec2(cd.y,-cd.x))*(1.0/6000.0))+vec2(0.27,0.4));
 float wa=smoothstep(1200.0,3200.0,r)*(1.0-smoothstep(0.12,0.45,dot(n.xy,-dir)));
 float mx=max(rgb.r,max(rgb.g,rgb.b)),sat=(mx-min(rgb.r,min(rgb.g,rgb.b)))/max(mx,1.0);
 float rock=max(1.0-smoothstep(0.78,0.95,n.z),1.0-smoothstep(0.1,0.28,sat))*(1.0-can);
 float grass=max(0.0,1.0-can-rock);
 float cl=smoothstep(0.3,0.7,mix(0.65*c1.r+0.35*c2.r,0.6*a1.r+0.4*a2.r,wa));
 float gr=mix(0.6*c2.g+0.4*c1.g,0.6*a1.g+0.4*a2.g,wa);
 float rk=mix(0.55*s1.b+0.45*s2.b,0.5*(s1.b+a1.b),wa*n.z);
 float dv=can*mix(-0.42,0.16,cl)+grass*(gr-0.5)*0.36+rock*(rk-0.5)*0.5;
 float mv=(0.6*m1.a+0.4*m2.a-0.5)*0.36;
 float wet=1.0-smoothstep(u_noise.y+2.0,u_noise.y+40.0,v_h);
 float k=u_noise.x*(1.0+1.6*fade),tint=(m1.b-0.5)*0.24*k;
 return vec4(max(vec3(0.0),vec3(1.0+tint,1.0+0.3*tint,1.0-tint)+vec3(-0.06,-0.02,0.05)*can*(1.0-cl)*k),max(1.0+k*(dv*(1.0-0.8*wet)+mv),0.25));
}`;
  // land: the far land's fragment shader (detail texture, the game's ground light, the noise);
  // else the trees' and the sea's (vertex colour, a mesh face's light).
  const FS = (depth, land) => `#version 300 es
precision highp float;precision highp int;precision highp sampler2DArray;
in float v_h;in vec3 v_rgb;in float v_dif;in float v_lit;in vec2 v_xy;in vec2 v_c;in float v_skip;${land ? 'in vec3 v_n;in vec2 v_uv;in float v_layer;' : ''}
uniform vec2 u_eye;uniform vec2 u_fade;uniform vec3 u_sky;uniform vec3 u_D;${land ? 'uniform vec4 u_light;uniform bool u_tex;uniform bool u_sea;uniform sampler2DArray u_tx;uniform sampler2D u_ntx;uniform vec2 u_origin;uniform vec2 u_noise;' : ''}
out uvec4 o;${depth}${land ? NOISE_GLSL : ''}
void main(){
 // The game draws its own region's map (the 2048 m square): never there.
 if(abs(v_xy.x)<1024.0&&abs(v_xy.y)<1024.0)discard;
 // Each region only inside its own hexagon (skirts and the sea excepted; the surface's flag is
 // the canopy share, 0 to 254/255).
 vec2 d=v_xy-v_c;
 if(v_skip<0.999&&(abs(d.x)>736.25||abs(0.5*d.x+0.8660254*d.y)>736.25||abs(-0.5*d.x+0.8660254*d.y)>736.25))discard;
 // Fog depth: the game hazes a mesh face by its distance (word 3, 1/dist) and tops out at
 // 78 % horizon colour by ~1-2 km, so true distance would turn all far land into a flat
 // sky-grey sheet. Far land instead reports the distance of the map's edge along its ray (the
 // haze the game's own land has where it stops), and fades on toward the sky itself below.
 vec2 r=v_xy-u_eye;float L=length(r);vec2 dir=r/max(L,1e-3);
 vec2 tt=(sign(dir)*1024.0-u_eye)/(abs(dir)+1e-6)*sign(dir+1e-9);
 float te=max(min(abs(tt.x),abs(tt.y)),1.0);
 float edgeDist=max(dot(u_D,vec3(u_eye+dir*te,1.0)),1.0);
 float fogW=1.0/min(1.0/gl_FragCoord.w,edgeDist);
 // Air between: light falls off with distance past the edge (e-folding u_fade.x metres),
 // and the last stretch to u_fade.y goes all the way to the sky, so no edge ever shows.
 float fade=1.0-exp(-max(L-te,0.0)/u_fade.x);
 fade=max(fade,smoothstep(0.75*u_fade.y,u_fade.y,L));
 // Land and trees go where they are wholly sky colour; the sea goes on to the horizon in that
 // colour (1.8.1), so open water, not the game's backdrop, meets the sky.
 if(fade>0.985${land ? '&&!u_sea' : ''})discard;
 ivec2 p=ivec2(gl_FragCoord.xy);
${land ? ` vec3 rgb=v_rgb,n=v_n;float dif;uint lit;
 if(u_sea){dif=v_dif;lit=uint(v_lit);}
 else{
  // The game's own ground light (groundLight in the worker; in the texture's alpha), and no
  // sun word, as the game's terrain samples.
  if(u_tex&&v_layer<65534.5){vec4 t=texture(u_tx,vec3(v_uv,floor(v_layer+0.5)));rgb=t.rgb*255.0;dif=t.a;}
  else dif=clamp(-1.212+1.431*dot(n,u_light.xyz)+0.977*n.z,0.0,1.0);
  lit=0u;
  // The noise: its brightness on the light (the colour of a pale far sample would clip), the rest on the colour.
  vec4 g=grain(rgb,n,clamp(v_skip*1.003922,0.0,1.0)*step(v_skip,0.999),fade);float b=dif*g.w;
  dif=min(b,1.0);rgb*=g.rgb*max(b,1.0);}
 // Toward the sky: the lit colour goes to the sky colour (the diffuse to 1, colour divided).
 vec3 shown=mix(rgb*dif,u_sky,fade);float dd=max(mix(dif,1.0,fade),1.0/255.0);
 uvec3 c=(uvec3(clamp(floor(shown/dd),0.0,255.0))*249u+1014u)>>11u;
 uint dw=uint(dd*255.0);` : ` uvec3 c=(uvec3(clamp(floor(mix(v_rgb,u_sky,fade)),0.0,255.0))*249u+1014u)>>11u;
 uint dw=uint(mix(v_dif,1.0,fade)*255.0);uint lit=uint(v_lit);`}
 o=uvec4(c.r|(c.g<<5u)|(c.b<<10u)|(dw<<16u)|(0x09u<<24u),floatBitsToUint(v_h),lit,floatBitsToUint(fogW));
 gl_FragDepth=depthAt(v_h,p.y);}`;
  const UNIFORMS = ['u_size', 'u_ofs', 'u_P0', 'u_P1', 'u_D', 'u_origin', 'u_light', 'u_sun', 'u_flip', 'u_eye', 'u_fade', 'u_sky', 'u_uvs', 'u_tex', 'u_sea', 'u_tx', 'u_ntx', 'u_noise'];

  // Trees: four low shapes of 12 triangles each (36 vertices), one instanced draw per run of
  // sectors: the vertex shader picks the shape's vertex by gl_VertexID and the instance's type,
  // turns it about z, scales it (crown and trunk apart) and puts it on the instance's spot; the
  // fragment shader is the terrain's (same light, haze, fade, depth rule). Unit shape: x, y in
  // crown (or trunk) radii, z in tree heights; w = 1 for crown, 0 for trunk.
  //   conifer: trunk (two crossed quads) and two cones of four sides;
  //   broadleaf: trunk and a crown of eight faces (a double pyramid);
  //   palm: a tall trunk and four drooping fronds of two triangles;
  //   bamboo: the conifer's shape, narrow (see TREE_DIM).
  function treeShapes() {
    const shapes = [], quad = (out, z1) => {
      for (const [ax, ay] of [[1, 0], [0, 1]]) {
        const a = [-ax, -ay, 0, 0], b = [ax, ay, 0, 0], c = [ax, ay, z1, 0], d = [-ax, -ay, z1, 0];
        out.push([a, b, c], [a, c, d]);
      }
    };
    const ring = (n, r, z, a0) => Array.from({ length: n }, (_, i) => { const a = a0 + i * 2 * Math.PI / n; return [r * Math.cos(a), r * Math.sin(a), z, 1]; });
    const cone = (out, zb, r, za) => { const b = ring(4, r, zb, Math.PI / 4); for (let i = 0; i < 4; i++) out.push([b[i], b[(i + 1) % 4], [0, 0, za, 1]]); };
    const conifer = []; quad(conifer, 0.3); cone(conifer, 0.2, 1, 0.72); cone(conifer, 0.48, 0.68, 1);
    const broad = []; quad(broad, 0.5);
    { const e = ring(4, 1, 0.62, 0); for (let i = 0; i < 4; i++) { broad.push([e[i], e[(i + 1) % 4], [0, 0, 1, 1]]); broad.push([e[(i + 1) % 4], e[i], [0, 0, 0.3, 1]]); } }
    const palm = []; quad(palm, 0.92);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + i * Math.PI / 2, cx = Math.cos(a), cy = Math.sin(a), px = -cy, py = cx;
      const c = [0, 0, 0.93, 1], tip = [cx, cy, 0.62, 1], s1 = [0.5 * cx + 0.22 * px, 0.5 * cy + 0.22 * py, 0.98, 1], s2 = [0.5 * cx - 0.22 * px, 0.5 * cy - 0.22 * py, 0.98, 1];
      palm.push([c, s1, tip], [c, tip, s2]);
    }
    shapes.push(conifer, broad, palm, conifer);
    const pos = [], nrm = [];
    for (const tris of shapes) {
      if (tris.length !== 12) throw Error('far-terrain: a tree shape must have 12 triangles');
      for (const tri of tris) {
        // Flat normal, with the crown's usual proportions (radius about a third of the height).
        const P = tri.map(v => [v[0] * 0.35, v[1] * 0.35, v[2]]);
        const u = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], w = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
        let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const cx = (P[0][0] + P[1][0] + P[2][0]) / 3, cy = (P[0][1] + P[1][1] + P[2][1]) / 3;
        if (n[0] * cx + n[1] * cy < 0 || (Math.abs(cx) + Math.abs(cy) < 1e-6 && n[2] < 0)) n = n.map(v => -v);
        const l = Math.hypot(...n) || 1;
        for (const v of tri) { pos.push(v); nrm.push(n.map(x => x / l)); }
      }
    }
    const f = x => (Math.round(x * 1e4) / 1e4).toFixed(4);
    return `const vec4 TP[${pos.length}]=vec4[${pos.length}](${pos.map(v => `vec4(${v.map(f).join(',')})`).join(',')});\n` +
      `const vec3 TN[${nrm.length}]=vec3[${nrm.length}](${nrm.map(v => `vec3(${v.map(f).join(',')})`).join(',')});`;
  }
  // Per tree type: crown radius and trunk radius, as shares of the tree's height; trunk colour.
  const TREE_DIM = [[0.3, 0.03], [0.38, 0.04], [0.42, 0.03], [0.13, 0.02]];
  const TREE_TRUNK = [[86, 62, 42], [94, 66, 40], [150, 120, 80], [120, 140, 60]];
  const TREE_VS = () => `#version 300 es
precision highp float;precision highp int;
in vec3 a_t0;in uvec4 a_t1;in vec4 a_t2;
uniform vec2 u_size;uniform vec2 u_ofs;uniform vec3 u_P0;uniform vec4 u_P1;uniform vec3 u_D;uniform vec2 u_origin;
uniform vec4 u_light;uniform vec3 u_sun;
out float v_h;out vec3 v_rgb;out float v_dif;out float v_lit;out vec2 v_xy;out vec2 v_c;out float v_skip;
${treeShapes()}
const vec2 TD[4]=vec2[4](${TREE_DIM.map(d => `vec2(${d[0].toFixed(3)},${d[1].toFixed(3)})`).join(',')});
const vec3 TT[4]=vec3[4](${TREE_TRUNK.map(c => `vec3(${c.map(v => v.toFixed(1)).join(',')})`).join(',')});
void main(){
 int type=min(int(a_t1.w),3),k=type*36+gl_VertexID;vec4 s=TP[k];
 float H=a_t2.x*255.0/8.0,turn=a_t2.z*6.2831853;bool crown=s.w>0.5;
 float R=crown?TD[type].x*H*(0.8+0.4*a_t2.y):max(0.3,TD[type].y*H);
 vec2 cs=vec2(cos(turn),sin(turn));
 vec2 xy=a_t0.xy-u_origin+vec2(s.x*cs.x-s.y*cs.y,s.x*cs.y+s.y*cs.x)*R;
 float z=a_t0.z+s.z*H*16.0;
 float dist=dot(u_D,vec3(xy,1.0));
 float A=dot(u_P0,vec3(xy,1.0)),B=dot(u_P1,vec4(xy,z,1.0));
 float cx=A-u_ofs.x+u_ofs.x*dist,cy=B-u_ofs.y+u_ofs.y*dist;
 gl_Position=vec4(2.0*cx/u_size.x-dist,2.0*cy/u_size.y-dist,0.0,dist);
 v_h=z;v_xy=xy;v_skip=1.0;v_c=vec2(0.0);
 v_rgb=crown?vec3(a_t1.rgb)*(0.78+0.32*s.z):TT[type];
 vec3 n=TN[k];n=normalize(vec3(n.x*cs.x-n.y*cs.y,n.x*cs.y+n.y*cs.x,n.z));
 v_dif=clamp(dot(n,u_light.xyz)*(1.0-0.5*u_light.w)+0.5*u_light.w+0.5,0.0,1.0);
 v_lit=clamp((dot(n,u_sun)*0.75+0.25+0.5)*255.0,1.0,255.0);}`;

  // Buildings (1.5.0): one instance a run of 4 m columns (x, y of its south-west corner in world metres; bottom and
  // top in game units; cells along x and y; flags; a shade), 18 vertices: the x side and the y side that face the
  // eye (none while the eye is between that pair) and the top, picked by gl_VertexID; corners worked out, not
  // looked up (no constant arrays indexed per vertex). A roof wedge (flag 8) lowers the top's low edge by up to 2 m (the way the roof rises: flags >> 4 & 3,
  // +x, +y, -x, -y), so the top is the roof's slope and its sides follow. Colours: the sides by the body's material,
  // the top by the top piece's (a floor, a flat roof or a roof). The fragment shader is the trees'.
  //   Faces 0-4: south, east, north, west, top; a face's corners (u, w): (0,0) (1,0) (1,1) (0,1).
  // Full-light colours (as the game's meshes give them; the light and haze come after): wood and stone sides, a wood
  // and a stone floor (or foundation) top, wood and stone roofs. Measured from a real base's mesh colours near
  // explore-p20-m11 (Dec 10; walls, floors and the six roof kits averaged by area).
  const BLD_COLOUR = [[136, 93, 55], [120, 126, 109], [125, 92, 57], [124, 129, 111], [146, 92, 54], [140, 132, 100]];
  const BLD_VS = () => `#version 300 es
precision highp float;precision highp int;
in vec2 a_b0;in uvec2 a_b1;in uvec4 a_b2;uniform vec2 u_eye;
uniform vec2 u_size;uniform vec2 u_ofs;uniform vec3 u_P0;uniform vec4 u_P1;uniform vec3 u_D;uniform vec2 u_origin;
uniform vec4 u_light;uniform vec3 u_sun;
out float v_h;out vec3 v_rgb;out float v_dif;out float v_lit;out vec2 v_xy;out vec2 v_c;out float v_skip;
const vec3 BC[6]=vec3[6](${BLD_COLOUR.map(c => `vec3(${c.map(v => v.toFixed(1)).join(',')})`).join(',')});
void main(){
 uint fl=a_b2.z;
 if(a_b2.x==0u){gl_Position=vec4(2.0,2.0,2.0,1.0);v_h=0.0;v_rgb=vec3(0.0);v_dif=0.0;v_lit=0.0;v_xy=vec2(0.0);v_c=vec2(0.0);v_skip=1.0;return;}
 float lx=float(a_b2.x)*4.0,ly=float(a_b2.y)*4.0,zb=float(a_b1.x),zt=float(a_b1.y);
 vec2 o=a_b0-u_origin;int s=gl_VertexID/6;
 int f=s==2?4:s==0?(u_eye.x<o.x?3:u_eye.x>o.x+lx?1:-1):(u_eye.y<o.y?0:u_eye.y>o.y+ly?2:-1);
 if(f<0){gl_Position=vec4(2.0,2.0,2.0,1.0);v_h=0.0;v_rgb=vec3(0.0);v_dif=0.0;v_lit=0.0;v_xy=vec2(0.0);v_c=vec2(0.0);v_skip=1.0;return;}
 int q=gl_VertexID%6;q=q<3?q:q==3?0:q-2;float u=(q==1||q==2)?1.0:0.0,w=q>=2?1.0:0.0;
 vec3 c=f==0?vec3(u,0.0,w):f==1?vec3(1.0,u,w):f==2?vec3(1.0-u,1.0,w):f==3?vec3(0.0,1.0-u,w):vec3(u,w,1.0);
 bool wedge=(fl&8u)!=0u;uint dir=(fl>>4u)&3u;
 float rise=wedge?min(32.0,zt-zb):0.0;
 float k=dir==0u?c.x:dir==1u?c.y:dir==2u?1.0-c.x:1.0-c.y;
 float z=c.z<0.5?zb:zt-rise*(1.0-k);
 vec2 xy=o+vec2(c.x*lx,c.y*ly);
 float dist=dot(u_D,vec3(xy,1.0));
 float A=dot(u_P0,vec3(xy,1.0)),B=dot(u_P1,vec4(xy,z,1.0));
 float cx=A-u_ofs.x+u_ofs.x*dist,cy=B-u_ofs.y+u_ofs.y*dist;
 gl_Position=vec4(2.0*cx/u_size.x-dist,2.0*cy/u_size.y-dist,0.0,dist);
 v_h=z;v_xy=xy;v_skip=1.0;v_c=vec2(0.0);
 vec3 n=f==0?vec3(0.0,-1.0,0.0):f==1?vec3(1.0,0.0,0.0):f==2?vec3(0.0,1.0,0.0):f==3?vec3(-1.0,0.0,0.0):vec3(0.0,0.0,1.0);
 if(f==4&&wedge){vec2 d=dir==0u?vec2(1.0,0.0):dir==1u?vec2(0.0,1.0):dir==2u?vec2(-1.0,0.0):vec2(0.0,-1.0);
  n=normalize(vec3(-d*(rise/16.0)/((dir&1u)==0u?lx:ly),1.0));}
 int ci=f<4?int(fl&1u):(fl&2u)!=0u?4+int((fl>>2u)&1u):2+int((fl>>2u)&1u);
 v_rgb=BC[ci]*(0.92+0.16*float(a_b2.w)/255.0);
 v_dif=clamp(dot(n,u_light.xyz)*(1.0-0.5*u_light.w)+0.5*u_light.w+0.5,0.0,1.0);
 v_lit=clamp((dot(n,u_sun)*0.75+0.25+0.5)*255.0,1.0,255.0);}`;

  // The always-lit lights (1.6.0; BUILDINGS.md, Lights): one point (one sample) a light, written as the game writes the
  // face of a lit torch's flame mesh: a mesh sample at full light (diffuse and sun word 255) whose spare bits carry a
  // forced glyph slot (browserlands/gpu-renderer.js MESH_VS: slots 1 to 9). The glyph pass then draws that slot's glyph
  // in the sample's colour over its cell whatever the other three samples hold (gpu-glyphs.js, forced glyph faces),
  // and the light pass blooms the cell and its neighbours after dark (gpu-light.js bloomCell; crops' slots 6 and 7
  // excepted). So one sample survives the glyph fit as a whole glyph, where a plain bright sample would be averaged
  // into its cell. By strength: '*' (slot 2), then '+' (slot 5), then, faintest, a plain sample of the light's colour
  // scaled down (the fit blends it in: a tinted cell); and as it falls, a stable share of the lights (by their own
  // hash) is left out, down to a fifth (alpha, as a dither). Strength: the night level (0 by day: nothing is drawn), the
  // intensity class, and the air past the map's edge (e-folding LIGHT_AIR, gone by FADE_TO with the far land); the
  // colour dims with it. Fog depth as the far land's (the haze the map's edge has); height as given, so the land, the
  // buildings and the trees in front hide a light by the pass's own depth rule, and none is drawn inside the game's
  // own map square. Colours: the game's own (a torch's flame mesh face; its glow over lava at night, #ff9933).
  // Torches (1.7.0) the same way, times their brightness and facing, with a small depth bias (TORCH_EDGE, TORCH_BIAS).
  const LIGHT_RGB = [[255, 194, 57], [255, 153, 51]];
  // Torches (1.7.0): the strength also takes the light's brightness (the bake's 0.35 + 0.65 p) and, for a wall torch on
  // a face, the facing falloff (FORMULA.md: TORCH_EDGE = -cos 100 degrees); and they are raised TORCH_BIAS m a km of
  // distance toward the eye.
  const TORCH_EDGE = 0.17365, TORCH_BIAS = 0.3;
  const LIGHT_VS = () => `#version 300 es
precision highp float;precision highp int;
in vec3 a_l0;in uvec4 a_l1;
uniform vec2 u_size;uniform vec2 u_ofs;uniform vec3 u_P0;uniform vec4 u_P1;uniform vec3 u_D;uniform vec2 u_origin;
uniform vec2 u_eye;uniform vec2 u_fade;uniform float u_night;uniform float u_tor;
out float v_h;out vec2 v_xy;out vec3 v_rgb;out float v_s;out float v_fog;
const vec3 LC[2]=vec3[2](${LIGHT_RGB.map(c => `vec3(${c.map(v => v.toFixed(1)).join(',')})`).join(',')});
void main(){
 vec2 xy=a_l0.xy-u_origin;float dist=dot(u_D,vec3(xy,1.0));
 vec2 r=xy-u_eye;float L=length(r);vec2 dir=r/max(L,1e-3);
 vec2 tt=(sign(dir)*1024.0-u_eye)/(abs(dir)+1e-6)*sign(dir+1e-9);
 float te=max(min(abs(tt.x),abs(tt.y)),1.0);
 // A wall torch on a face (a_l1.w: yaw / 2): full over the front, gone past 100 degrees from its facing.
 float vis=1.0;
 if(a_l1.w<255u){float a=radians(2.0*float(a_l1.w));vis=sqrt(clamp((dot(-dir,vec2(-sin(a),cos(a)))+${TORCH_EDGE.toFixed(5)})*${(1 / (1 + TORCH_EDGE)).toFixed(5)},0.0,1.0));}
 float s=u_night*float(a_l1.x>>4u)/3.0*float(a_l1.z)/255.0*vis*exp(-max(L-te,0.0)/${LIGHT_AIR.toFixed(1)})*(1.0-smoothstep(0.75*u_fade.y,u_fade.y,L));
 // Torches (flame, colour class 0) are raised toward the eye with distance (depth bias); lava is drawn where it is.
 float zb=a_l0.z+((a_l1.x&15u)==0u?${(16 * TORCH_BIAS / 1000).toFixed(5)}*L:0.0);
 v_h=zb;v_xy=xy;v_rgb=LC[min(int(a_l1.x&15u),1)];v_s=s;gl_PointSize=1.0;
 // Alpha as a stable dither: a share of the lights (by each one's own hash) goes as the strength falls.
 float keep=0.2+0.8*smoothstep(${LIGHT_MIN.toFixed(3)},0.8,s);
 // 1.8.1: lava (u_tor 0) into the game's samples, torches (u_tor 1) into the torch mask (TORCH_FS).
 if(((a_l1.x&15u)==0u)!=(u_tor>0.5))s=0.0;
 if(s<${LIGHT_MIN.toFixed(3)}||float(a_l1.y)>=keep*256.0||!(dist>0.0)){gl_Position=vec4(2.0,2.0,2.0,1.0);v_fog=0.0;return;}
 float A=dot(u_P0,vec3(xy,1.0)),B=dot(u_P1,vec4(xy,zb,1.0));
 float cx=A-u_ofs.x+u_ofs.x*dist,cy=B-u_ofs.y+u_ofs.y*dist;
 gl_Position=vec4(2.0*cx/u_size.x-dist,2.0*cy/u_size.y-dist,0.0,dist);
 v_fog=1.0/min(dist,max(dot(u_D,vec3(u_eye+dir*te,1.0)),1.0));}`;
  const LIGHT_FS = depth => `#version 300 es
precision highp float;precision highp int;
in float v_h;in vec2 v_xy;in vec3 v_rgb;in float v_s;in float v_fog;
out uvec4 o;${depth}
void main(){
 if(abs(v_xy.x)<1024.0&&abs(v_xy.y)<1024.0)discard;
 ivec2 p=ivec2(gl_FragCoord.xy);
 uint slot=v_s>=${LIGHT_STAR.toFixed(3)}?2u:v_s>=${LIGHT_PLUS.toFixed(3)}?5u:0u;
 uint bits=((slot&3u)<<4u)|((slot&4u)<<5u)|((slot&8u)>>1u);
 vec3 rgb=v_rgb*(slot!=0u?0.6+0.4*min(v_s,1.0):v_s/${LIGHT_PLUS.toFixed(3)});
 uvec3 c=(uvec3(clamp(floor(rgb),0.0,255.0))*249u+1014u)>>11u;
 o=uvec4(c.r|(c.g<<5u)|(c.b<<10u)|(255u<<16u)|((0x09u|bits)<<24u),floatBitsToUint(v_h),255u,floatBitsToUint(v_fog));
 gl_FragDepth=depthAt(v_h,p.y);}`;

  // Torches as distant stars (1.8.1): a torch is not written into the game's samples (a forced glyph there blooms its cell
  // and the eight around it at night, gpu-light.js bloomCell, and keeps that whole block at day brightness: a bonfire on
  // a hill). The same points go, with the same depth test against the pass's depth (not writing it), into a mask of the
  // pass's sample grid (torchMask: red = strength); the patched compositor (patches.json "far-terrain-sky") draws each
  // marked cell's glyph in torch colour over the dark cell, by strength '*', '+', bullet, dot, with a slow flicker.
  const TORCH_FS = depth => `#version 300 es
precision highp float;precision highp int;
in float v_h;in vec2 v_xy;in vec3 v_rgb;in float v_s;in float v_fog;
out vec4 o;${depth}
void main(){
 if(abs(v_xy.x)<1024.0&&abs(v_xy.y)<1024.0)discard;
 ivec2 p=ivec2(gl_FragCoord.xy);
 o=vec4(clamp(v_s,1.0/255.0,1.0),0.0,0.0,1.0);
 gl_FragDepth=depthAt(v_h,p.y);}`;

  // Starts the compiles and links (terrain, trees, buildings and lights); finishGl checks them (it waits if they are not done).
  const programs = g => [g.prog, g.tree, g.bld, g.lit, g.tor].filter(Boolean);
  function setupGl(gl, depth) {
    // Etched (2.2.0): its own shaders, in the game's own context (etchedShaders); no torch mask there.
    const et = depth === ETCHED ? etchedShaders(state.eFragment) : null;
    const g = { prog: gl.createProgram(), tree: gl.createProgram(), bld: gl.createProgram(), lit: gl.createProgram(), tor: et ? null : gl.createProgram(), sh: [], ready: false, u: {}, a: {}, tu: {}, ta: {}, bu: {}, ba: {},
      lu: {}, la: {}, ou: {}, depth, par: gl.getExtension('KHR_parallel_shader_compile') };
    for (const [prog, vs, fs] of et ? [[g.prog, et.land[0], et.land[1]], [g.tree, et.tree, et.thing], [g.bld, et.bld, et.thing], [g.lit, et.light[0], et.light[1]]] : [[g.prog, VS, FS(depth, true)], [g.tree, TREE_VS(), FS(depth, false)], [g.bld, BLD_VS(), FS(depth, false)], [g.lit, LIGHT_VS(), LIGHT_FS(depth)], [g.tor, LIGHT_VS(), TORCH_FS(depth)]]) {
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src); gl.compileShader(sh);
        gl.attachShader(prog, sh); g.sh.push(sh);
      }
      // The lights' two programs share one vertex array: the same attribute locations.
      if (prog === g.lit || prog === g.tor) { gl.bindAttribLocation(prog, 0, 'a_l0'); gl.bindAttribLocation(prog, 1, 'a_l1'); }
      gl.linkProgram(prog);
    }
    return g;
  }
  function finishGl(gl, g) {
    for (const prog of programs(g)) if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = g.sh.map(sh => gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? '' : gl.getShaderInfoLog(sh)).join(' ');
      throw Error(log.trim() ? 'far-terrain shader: ' + log : 'far-terrain link: ' + gl.getProgramInfoLog(prog));
    }
    for (const sh of g.sh) gl.deleteShader(sh);
    g.sh = [];
    const et = g.depth === ETCHED;
    for (const name of et ? [...UNIFORMS, ...ETCHED_UNIFORMS] : UNIFORMS) { g.u[name] = gl.getUniformLocation(g.prog, name); g.tu[name] = gl.getUniformLocation(g.tree, name); g.bu[name] = gl.getUniformLocation(g.bld, name); g.lu[name] = gl.getUniformLocation(g.lit, name); }
    g.lu.u_night = gl.getUniformLocation(g.lit, 'u_night'); g.lu.u_tor = gl.getUniformLocation(g.lit, 'u_tor');
    if (g.tor) for (const name of [...UNIFORMS, 'u_night', 'u_tor']) g.ou[name] = gl.getUniformLocation(g.tor, name);
    for (const name of ['a_p', 'a_c', 'a_n', 'a_l', 'a_q']) g.a[name] = gl.getAttribLocation(g.prog, name);
    // The detail textures sit on a unit the game never uses (it uses 0 to 5).
    gl.useProgram(g.prog); gl.uniform1i(g.u.u_tx, TEX_UNIT); gl.uniform1i(g.u.u_ntx, NOISE_UNIT); gl.useProgram(null);
    g.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    for (const name of ['a_t0', 'a_t1', 'a_t2']) g.ta[name] = gl.getAttribLocation(g.tree, name);
    for (const name of ['a_b0', 'a_b1', 'a_b2']) g.ba[name] = gl.getAttribLocation(g.bld, name);
    for (const name of ['a_l0', 'a_l1']) g.la[name] = gl.getAttribLocation(g.lit, name);
    g.ready = true;
  }
  // The trees' instance buffer and VAO (the attribute offsets are set per draw: WebGL 2 has no
  // base instance).
  function allocateTrees(gl, g, L) {
    const m = L.treesPending, old = L.trees;
    L.treesPending = null;
    // Built again (1.6.1: buildings came after them): the old buffer goes.
    if (old && old.buf && old.gl && !old.gl.isContextLost()) { try { old.gl.deleteBuffer(old.buf); old.gl.deleteVertexArray(old.vao); } catch {} stats.gpuBytes -= old.bytes; }
    if (!m.count) { L.trees = { count: 0, sectors: m.sectors }; return; }
    const vao = gl.createVertexArray(), buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(m.data), gl.STATIC_DRAW);
    for (const name of ['a_t0', 'a_t1', 'a_t2']) { gl.enableVertexAttribArray(g.ta[name]); gl.vertexAttribDivisor(g.ta[name], 1); }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    L.trees = { vao, buf, count: m.count, sectors: m.sectors, gl, bytes: m.data.byteLength };
    stats.gpuBytes += m.data.byteLength;
    if (!stats.treesReadyMs) stats.treesReadyMs = Math.round(performance.now() - L.asked);
  }
  // Points of each bearing sector's stretch of the tree ring (region frame), for the view test.
  function treeWedges() {
    const out = [];
    for (let s = 0; s < SECTORS; s++) {
      const pts = [];
      for (const r of [1000, 1700, 2400, 3200]) for (const f of [0, 0.5, 1]) { const a = -Math.PI + (s + f) * 2 * Math.PI / SECTORS; pts.push([r * Math.cos(a), r * Math.sin(a)]); }
      out.push(pts);
    }
    return out;
  }
  // The layout's buffers (zero indices draw nothing until each region arrives).
  function allocate(gl, g, L) {
    const vao = gl.createVertexArray(), vbuf = gl.createBuffer(), ibuf = gl.createBuffer();
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbuf);
    gl.bufferData(gl.ARRAY_BUFFER, L.nv * VERT_BYTES, gl.STATIC_DRAW);
    gl.bindVertexArray(vao);
    const at = g.a;
    gl.enableVertexAttribArray(at.a_p); gl.vertexAttribPointer(at.a_p, 3, gl.FLOAT, false, VERT_BYTES, 0);
    gl.enableVertexAttribArray(at.a_c); gl.vertexAttribPointer(at.a_c, 4, gl.UNSIGNED_BYTE, true, VERT_BYTES, 12);
    gl.enableVertexAttribArray(at.a_n); gl.vertexAttribPointer(at.a_n, 2, gl.BYTE, true, VERT_BYTES, 16);
    gl.enableVertexAttribArray(at.a_l); gl.vertexAttribPointer(at.a_l, 1, gl.UNSIGNED_SHORT, false, VERT_BYTES, 18);
    gl.enableVertexAttribArray(at.a_q); gl.vertexAttribPointer(at.a_q, 2, gl.SHORT, false, VERT_BYTES, 20);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, L.ni * 4, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    // Detail textures: per class, a colour and a normal array with every mip level, one layer a region.
    const tex = [];
    let texBytes = 0;
    const prev = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(gl.TEXTURE0 + TEX_UNIT);
    for (const C of L.classes) {
      if (!C.count) { tex.push(null); continue; }
      const levels = Math.floor(Math.log2(C.n)) + 1;
      {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        if (g.aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, g.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(ANISO, gl.getParameter(g.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
        gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, gl.RGBA8, C.n, C.n, C.count);
        // uv of local x: ((x + 1024) / (16 step) + 0.5) / n.
        tex.push({ t, uvs: [1 / (16 * C.step * C.n), (1024 / (16 * C.step) + 0.5) / C.n] });
      }
      for (let l = 0, m = C.n; l < levels; l++, m = Math.max(1, m >> 1)) texBytes += 4 * m * m * C.count;
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    gl.activeTexture(prev);
    L.gpu = { gl, vao, vbuf, ibuf, tex };
    stats.texBytes = texBytes; stats.texLayers = L.classes.map(C => C.count).join('/');
    stats.gpuBytes = L.nv * VERT_BYTES + L.ni * 4 + texBytes + (L.trees && L.trees.bytes || 0);
  }
  function freeGpu(L) {
    const G = L && L.gpu, T = L && L.trees;
    if (G && !G.gl.isContextLost()) {
      try {
        G.gl.deleteBuffer(G.vbuf); G.gl.deleteBuffer(G.ibuf); G.gl.deleteVertexArray(G.vao);
        for (const T of G.tex) if (T) G.gl.deleteTexture(T.t);
      } catch {}
    }
    if (T && T.gl && !T.gl.isContextLost()) { try { T.gl.deleteBuffer(T.buf); T.gl.deleteVertexArray(T.vao); } catch {} }
    freeBuildings(L);
    if (L) { L.gpu = null; L.trees = null; }
  }
  // The buildings' instance buffer of a layout (its version stays, to be allocated again).
  function freeBuildings(L) {
    for (const X of L && L.bl ? [L.bl, L.bl.lights] : []) {
      const B = X.gpu;
      if (B && !B.gl.isContextLost()) { try { B.gl.deleteBuffer(B.buf); B.gl.deleteVertexArray(B.vao); } catch {} }
      if (B) stats.gpuBytes -= B.bytes;
      X.gpu = null; X.upl = 0;
    }
  }
  // The buildings' instance buffer, zero-filled (a zero instance draws nothing) until each region's come.
  function allocateBuildings(gl, g, L) {
    const B = L.bl, vao = gl.createVertexArray(), buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, Math.max(1, B.total) * BUILD_BYTES, gl.STATIC_DRAW);
    for (const name of ['a_b0', 'a_b1', 'a_b2']) { gl.enableVertexAttribArray(g.ba[name]); gl.vertexAttribDivisor(g.ba[name], 1); }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    B.gpu = { gl, vao, buf, bytes: Math.max(1, B.total) * BUILD_BYTES };
    stats.gpuBytes += B.gpu.bytes;
    // The lights: plain vertices (one point each; a range of them is drawn as it stands), zero until their region's come.
    const LT = B.lights;
    if (LT.total) {
      const lvao = gl.createVertexArray(), lbuf = gl.createBuffer();
      gl.bindVertexArray(lvao);
      gl.bindBuffer(gl.ARRAY_BUFFER, lbuf);
      gl.bufferData(gl.ARRAY_BUFFER, LT.total * LIGHT_BYTES, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(g.la.a_l0); gl.vertexAttribPointer(g.la.a_l0, 3, gl.FLOAT, false, LIGHT_BYTES, 0);
      gl.enableVertexAttribArray(g.la.a_l1); gl.vertexAttribIPointer(g.la.a_l1, 4, gl.UNSIGNED_BYTE, LIGHT_BYTES, 12);
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      LT.gpu = { gl, vao: lvao, buf: lbuf, bytes: LT.total * LIGHT_BYTES };
      stats.gpuBytes += LT.gpu.bytes;
    }
  }
  // Uploads the regions' buildings that came (they are small: all at once).
  function uploadBuildings(gl, L) {
    const B = L.bl;
    if (!B || !B.gpu || !(B.pending.length || (B.lights.gpu && B.lights.pending.length))) return false;
    gl.bindBuffer(gl.ARRAY_BUFFER, B.gpu.buf);
    for (const m of B.pending) { gl.bufferSubData(gl.ARRAY_BUFFER, m.boff * BUILD_BYTES, new Uint8Array(m.data)); B.upl += m.data.byteLength / BUILD_BYTES; }
    B.pending = [];
    const LT = B.lights;
    if (LT.gpu && LT.pending.length) {
      gl.bindBuffer(gl.ARRAY_BUFFER, LT.gpu.buf);
      for (const m of LT.pending) { gl.bufferSubData(gl.ARRAY_BUFFER, m.loff * LIGHT_BYTES, new Uint8Array(m.data)); LT.upl += m.data.byteLength / LIGHT_BYTES; }
      LT.pending = [];
      stats.lightsUploaded = LT.upl;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    stats.buildingsUploaded = B.upl;
    if (B.upl >= B.total && !stats.buildingsReadyMs) stats.buildingsReadyMs = Math.round(performance.now() - L.asked);
    return true;
  }
  // The noise texture (from the worker): tiling, mipmapped, anisotropic, on unit NOISE_UNIT; kept
  // with the program (a new context makes both again).
  function noiseTexture(gl, g, nz) {
    const unpack = [gl.UNPACK_ALIGNMENT, gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, gl.UNPACK_ROW_LENGTH, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_PIXELS];
    const saved = unpack.map(k => gl.getParameter(k)), pbo = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING), prev = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    unpack.forEach((k, i) => gl.pixelStorei(k, i ? 0 : 4));
    gl.activeTexture(gl.TEXTURE0 + NOISE_UNIT);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    if (g.aniso) gl.texParameterf(gl.TEXTURE_2D, g.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(ANISO, gl.getParameter(g.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, nz.n, nz.n, 0, gl.RGBA, gl.UNSIGNED_BYTE, nz.data);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(prev);
    unpack.forEach((k, i) => gl.pixelStorei(k, saved[i]));
    if (pbo) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, pbo);
    g.noiseTex = t;
    stats.noiseBytes = Math.round(nz.n * nz.n * 4 * 4 / 3);
  }
  // Uploads built regions for up to UPLOAD_MS; true if anything went up.
  function uploadSome(gl, L) {
    const G = L.gpu;
    if (!G || !L.pending.length) return false;
    const t0 = performance.now();
    // The index buffer through the layout's own VAO (an element buffer can be bound nowhere else).
    gl.bindVertexArray(G.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, G.vbuf);
    // Detail textures: plain bytes (no unpack buffer, no flips, rows of 4-byte texels); the
    // game's unpack state is put back after.
    const unpack = [gl.UNPACK_ALIGNMENT, gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_IMAGES];
    const saved = unpack.map(k => gl.getParameter(k)), pbo = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING), prev = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    unpack.forEach((k, i) => gl.pixelStorei(k, i ? 0 : 4));
    gl.activeTexture(gl.TEXTURE0 + TEX_UNIT);
    while (L.pending.length && performance.now() - t0 < UPLOAD_MS) {
      const m = L.pending.shift();
      gl.bufferSubData(gl.ARRAY_BUFFER, m.voff * VERT_BYTES, new Uint8Array(m.vertices));
      gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, m.ioff * 4, m.indices);
      const T = m.tex && G.tex[m.tex.cls];
      if (T) {
        const data = new Uint8Array(m.tex.data);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, T.t);
        let o = 0;
        m.tex.sizes.forEach((sz, l) => { gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, l, 0, 0, m.tex.layer, sz, sz, 1, gl.RGBA, gl.UNSIGNED_BYTE, data, o); o += sz * sz * 4; });
      }
      L.upl++; stats.uploaded = L.upl;
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    gl.activeTexture(prev);
    unpack.forEach((k, i) => gl.pixelStorei(k, saved[i]));
    if (pbo) gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, pbo);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    if (L.upl >= L.chunks + 1 && !stats.allLoadedMs) stats.allLoadedMs = Math.round(performance.now() - L.asked);
    return true;
  }
  // The program, ready to draw with (made now if idle time has not done it yet), or null after a failure.
  function program(gl) {
    if (state.glFailed) return null;
    try {
      if (!state.glData) state.glData = setupGl(gl, state.depth);
      if (!state.glData.ready) finishGl(gl, state.glData);
      return state.glData;
    } catch (e) { state.glFailed = true; api.error = String(e && e.message || e); return null; }
  }

  // ---------------------------------------------------------------- idle time
  // The pass's context, first seen (telescope up or not): compile the shader when the browser is idle.
  const lostHeard = new WeakSet();
  function noteGl(gl, depth) {
    if (state.glData && state.gl && !state.gl.isContextLost()) { try { for (const p of programs(state.glData)) state.gl.deleteProgram(p); if (state.glData.noiseTex) state.gl.deleteTexture(state.glData.noiseTex); } catch {} }
    // The torch mask is the old context's (2.2.0: it stayed behind, its last torches with it).
    if (state.tm) freeTorchMask(state.tm.gl);
    // The layout too: its chunks went to the old context, so it is asked for again (a switch of the world style, a
    // context lost and given back).
    if (state.layout) { freeGpu(state.layout); state.layout = null; state.asked = ''; }
    state.gl = gl; state.depth = depth; state.glData = null; state.glFailed = false; state.glLost = false;
    // 2.2.0: a context that was lost and comes back is the same object with nothing of ours in it; until then the far
    // land stayed away, with a GL error for every call, until the page was loaded again.
    const canvas = gl.canvas;
    if (canvas && typeof canvas.addEventListener === 'function' && !lostHeard.has(canvas)) {
      lostHeard.add(canvas);
      canvas.addEventListener('webglcontextlost', () => { if (state.gl && state.gl.canvas === canvas) state.glLost = true; });
    }
    idle();
  }
  // Etched (2.2.0): our buffers live in the game's own context there; its bindings are put back after any work of ours
  // between its frames.
  function keepBindings(gl, fn) {
    if (gl.isContextLost()) return;
    const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING), buf = gl.getParameter(gl.ARRAY_BUFFER_BINDING), prog = gl.getParameter(gl.CURRENT_PROGRAM);
    try { fn(); } finally { gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.useProgram(prog); }
  }
  function idle() {
    if (state.idle) return;
    state.idle = true;
    const run = () => { state.idle = false; try { if (state.depth === ETCHED && state.gl) keepBindings(state.gl, warm); else warm(); } catch (e) { api.error = String(e && e.message || e); } };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 250 }); else setTimeout(run, 50);
  }
  // One idle step: start the compile; once the driver says it is done (asked again at a later idle
  // moment, so nothing waits), check it; allocate the layout's buffers; upload built regions for a
  // few ms; then (telescope up) a fresh frame, at most every REDRAW_MS.
  function warm() {
    const gl = state.gl;
    if (!gl || state.glLost || gl.isContextLost() || state.glFailed) return;
    if (!state.glData) {
      try { state.glData = setupGl(gl, state.depth); } catch (e) { state.glFailed = true; throw e; }
      idle(); return;
    }
    const g = state.glData;
    if (!g.ready) {
      if (g.par && !programs(g).every(prog => gl.getProgramParameter(prog, g.par.COMPLETION_STATUS_KHR))) { idle(); return; }
      if (!program(gl)) return;
    }
    const L = state.layout;
    if (!L || !L.ready) return;
    if (!L.gpu) { allocate(gl, g, L); idle(); return; }
    if (state.noise && !g.noiseTex) { noiseTexture(gl, g, state.noise); if (telescopeUp()) wantRedraw(); }
    let shown = uploadSome(gl, L);
    if (L.treesPending) { allocateTrees(gl, g, L); shown = true; }
    if (L.bl && !L.bl.gpu) allocateBuildings(gl, g, L);
    if (uploadBuildings(gl, L)) shown = true;
    if (shown && telescopeUp()) wantRedraw();
    if (L.pending.length) idle();
  }
  function wantRedraw() {
    if (state.redrawTimer) return;
    const wait = Math.max(0, REDRAW_MS - (performance.now() - state.lastRedraw));
    state.redrawTimer = setTimeout(() => { state.redrawTimer = 0; if (telescopeUp()) redraw(); }, wait);
  }
  // The far land is in the frame: the telescope is up and the far land has been drawn since it went up (with the
  // camera still the engine keeps that frame).
  function farShown() {
    const L = state.layout;
    return !!(state.telescopeWas && telescopeUp() && L && L.ready && stats.drawnAt >= state.upSince && stats.zone === L.zone);
  }
  // One fresh frame from the engine (camera still), see the top.
  function redraw() {
    state.lastRedraw = performance.now();
    // Etched (2.2.0): that style's picture is drawn again when this changes (etched.key); the engine need not run.
    state.eSerial++;
    if (state.depth === ETCHED && etchedOn()) { stats.redraws++; return; }
    if (typeof window.__asciiwrapsFarTerrainRedraw === 'function' && window.__asciiwrapsFarTerrainRedraw()) stats.redraws++;
  }

  // ---------------------------------------------------------------- draw
  function skyColour() {
    try {
      const env = window.Browserlands && window.Browserlands.effects && window.Browserlands.effects.environment();
      const s = env && env.skyHorizon, day = env && Number.isFinite(env.day) ? env.day : 1;
      // The engine hazes far land towards skyHorizon * mix(0.9, 1, day) (scene-effects.js): the same colour.
      if (s && s.length === 3) {
        const m = 0.9 + 0.1 * day;
        let c = [s[0] * m, s[1] * m, s[2] * m];
        // At night (1.8.0, SKY.md) the far land fades into the night sky's horizon colour as it will show: the colour
        // that the compositor's grade of a surface (desaturate, then the night gain) turns into it (ungraded()).
        const n = state.skyOff ? 0 : skyNight(day);
        if (n > 0 && Array.isArray(env.gain) && env.gain.length === 3) {
          const cloud = +env.cloud || 0, k = 1 - 0.2 * cloud - 0.1 * (+env.storm || 0);
          const t = ungraded(skyColours(c, cloud).hor, env.gain.map(g => g * k), Math.min(1, (+env.desaturate || 0) + 0.25 * cloud));
          c = c.map((v, i) => v + (t[i] - v) * n);
        }
        return [c[0] * 255, c[1] * 255, c[2] * 255];
      }
    } catch {}
    return [184, 212, 237];
  }
  // The view drawn into, noted once a pass (or once a picture of Etched): '' for none; sets when it went up.
  function enterView(now) {
    if (!state.primed) primeBuildings();
    const kind = currentView(), up = kind !== '';
    // A new view (telescope, free camera or none): the free camera's eye is looked for again, and what the last tree
    // told of the lens is forgotten (2.2.0: the free camera's lens can be changed, and it then stayed wrong for the
    // telescope and the night sky after it).
    if (kind !== state.viewKind) { state.viewKind = kind; state.lens = state.focal = 0; state.free = { ok: false, busy: false, base: 'pose', k: 0, at: 0, score: -1, serial: (state.free ? state.free.serial : 0) + 1 }; }
    if (!up) { if (state.telescopeWas) { state.telescopeWas = false; state.pass = null; view(false, state.lastBearing); } return ''; }
    if (!state.telescopeWas) { state.telescopeWas = true; state.upSince = now; state.lastView = 0; }
    return kind;
  }
  function draw(gl, framePtr, depth) {
    // Etched (2.2.0) shows no sample of this pass, only their marks in the light map: far land in them came out as flat
    // grey blocks. It has its own picture of the far land (etched.draw).
    if (etchedOn()) return;
    state.stopped = false;
    if (state.gl !== gl || state.depth !== depth || state.glLost) noteGl(gl, depth);
    const now = performance.now(), kind = enterView(now);
    if (!kind) return;
    if (window.akZoneTransferActive) return;
    const zone = window.ak_wsState && typeof window.ak_wsState.currentZoneId === 'string' ? window.ak_wsState.currentZoneId : '';
    if (!zone) return;
    stats.zone = zone;
    const heap = Module.HEAPU8.buffer, i32 = new Int32Array(heap), u32 = new Uint32Array(heap), f32 = new Float32Array(heap);
    const f = framePtr >> 2, w = i32[f], h = i32[f + 1];
    // The pass's sample grid and centre, for the night sky's camera (sky()).
    state.pass = { w, h, ofx: f32[f + 20], ofy: f32[f + 21] };
    ask(zone, [f32[f + 13], f32[f + 14], f32[f + 15]]);
    const L = state.layout;
    if (!i32[f + 5]) return;   // the telescope view is a perspective one
    const key = w + 'x' + h;
    const cv = viewNow();
    let pv = cv, k = state.k;
    if (kind === 'free') {
      // The free camera (2.1.0, see calibrateFree): nothing drawn until its eye is found.
      const fr = state.free;
      if (!fr.busy && now - fr.at > (fr.ok ? FREE_CHECK_MS : FREE_RETRY_MS)) calibrateFree(i32, u32, f32, f, cv);
      if (!fr.ok) { stats.skipped++; stats.camera = 'free?'; return; }
      pv = freeBases[fr.base](cv); k = fr.k;
    } else if (state.calibratedFor !== key && calibrate(i32, u32, f32, f, cv)) state.calibratedFor = key;
    const p = projection(i32, u32, f32, f, k, pv);
    if (!p) { stats.skipped++; stats.camera = 'none'; return; }
    stats.camera = kind === 'free' ? 'free ' + p.src : p.src;
    if (p.src === 'model') stats.modelFrames++;
    const ofx = f32[f + 20];
    const ac = columnBearing(p, w / 2, ofx);
    if (!state.lastView || now - state.lastView > VIEW_MS && Math.abs(wrapAngle(ac - state.lastBearing)) > 0.05 || now - state.lastView > 2000) view(true, ac);
    if (!L || !L.ready || !L.gpu || L.zone !== zone) { stats.skipped++; return; }
    const g = program(gl);
    if (!g) return;
    gl.useProgram(g.prog);
    gl.uniform2f(g.u.u_size, w, h);
    gl.uniform2f(g.u.u_ofs, ofx, f32[f + 21]);
    gl.uniform3f(g.u.u_P0, p.P0[0], p.P0[1], p.P0[2]);
    gl.uniform4f(g.u.u_P1, p.P1[0], p.P1[1], p.P1[2], p.P1[3]);
    gl.uniform3f(g.u.u_D, p.D[0], p.D[1], p.D[2]);
    gl.uniform2f(g.u.u_origin, L.origin[0], L.origin[1]);
    gl.uniform4f(g.u.u_light, f32[f + 13], f32[f + 14], f32[f + 15], f32[f + 16]);
    gl.uniform3f(g.u.u_sun, f32[f + 17], f32[f + 18], f32[f + 19]);
    gl.uniform1i(g.u.u_flip, i32[f + 30]);
    gl.uniform2f(g.u.u_eye, p.E[0], p.E[1]);
    gl.uniform2f(g.u.u_fade, FADE_AIR, FADE_TO);
    const sky = skyColour();
    gl.uniform3f(g.u.u_sky, sky[0], sky[1], sky[2]);
    gl.uniform1i(g.u.u_sea, 0);
    gl.bindVertexArray(L.gpu.vao);
    const prevUnit = gl.getParameter(gl.ACTIVE_TEXTURE);
    // The noise (none until its texture is up): amount, and the sea level for the shore.
    gl.uniform2f(g.u.u_noise, g.noiseTex ? NOISE_AMP : 0, L.seaZ);
    if (g.noiseTex) { gl.activeTexture(gl.TEXTURE0 + NOISE_UNIT); gl.bindTexture(gl.TEXTURE_2D, g.noiseTex); }
    let boundCls = -1;
    // Which bearing sectors of each band can be in view: the screen's edge columns on the ground,
    // seen from the region's centre (the layout's origin), widened by each band's own margin.
    const a0 = columnBearing(p, 0, ofx), a1 = columnBearing(p, w, ofx);
    const half = Math.max(Math.abs(wrapAngle(a0 - ac)), Math.abs(wrapAngle(a1 - ac))) + 0.02;
    const rE = Math.hypot(p.E[0], p.E[1]);
    let calls = 0, drawn = 0;
    const range = (first, count) => { if (count > 0) { gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, first * 4); calls++; drawn += count; } };
    // Per band: the spans of bearing sectors in view ([first, last] sector), the buildings' too.
    const spans = L.bands.map(B => (B.count ? bandSpans(ac, half, rE, B.dmin, SECTORS) : []));
    L.bands.forEach((B, bi) => {
      if (!B.count) return;
      if (B.cls !== boundCls) {
        // This band's detail texture array.
        boundCls = B.cls;
        const T = L.gpu.tex[B.cls];
        gl.uniform1i(g.u.u_tex, T ? 1 : 0);
        if (T) {
          gl.uniform2f(g.u.u_uvs, T.uvs[0], T.uvs[1]);
          gl.activeTexture(gl.TEXTURE0 + TEX_UNIT); gl.bindTexture(gl.TEXTURE_2D_ARRAY, T.t);
        }
      }
      for (const [a, b] of spans[bi]) range(B.sectors[a], B.sectors[b + 1] - B.sectors[a]);
    });
    gl.uniform1i(g.u.u_sea, 1); gl.uniform1i(g.u.u_tex, 0);
    range(L.sea.first, L.sea.count);
    gl.bindVertexArray(null);
    gl.activeTexture(prevUnit);
    stats.draws++; stats.drawnAt = now; stats.calls = calls; stats.drawnTris = drawn / 3;
    stats.treeCalls = 0; stats.drawnTrees = 0; stats.buildingCalls = 0; stats.drawnBuildings = 0; stats.lightCalls = 0; stats.drawnLights = 0;
    const cm = u => common(gl, u, L, p, [w, h, ofx, f32[f + 21]], f32, i32, f, sky);
    if (L.bl && L.bl.gpu && L.bl.upl) drawBuildings(gl, g, L, spans, cm);
    // The lights only after dark (by day nothing is drawn: no draw call at all).
    const night = nightLevel();
    stats.night = Math.round(night * 100) / 100;
    if (!(night > 0 && L.bl && L.bl.lights.gpu && L.bl.lights.upl)) dropTorches();
    else drawLights(gl, g, L, p, spans, [w, h, ofx, f32[f + 21]], f32, i32, f, sky, night);
    if (L.trees && L.trees.count) drawTrees(gl, g, L, p, ac, half, cm);
  }
  // The uniforms the trees' and the buildings' programs share with the land's (u: that program's locations).
  function common(gl, u, L, p, size, f32, i32, f, sky) {
    gl.uniform2f(u.u_size, size[0], size[1]);
    gl.uniform2f(u.u_ofs, size[2], size[3]);
    gl.uniform3f(u.u_P0, p.P0[0], p.P0[1], p.P0[2]);
    gl.uniform4f(u.u_P1, p.P1[0], p.P1[1], p.P1[2], p.P1[3]);
    gl.uniform3f(u.u_D, p.D[0], p.D[1], p.D[2]);
    gl.uniform2f(u.u_origin, L.origin[0], L.origin[1]);
    gl.uniform4f(u.u_light, f32[f + 13], f32[f + 14], f32[f + 15], f32[f + 16]);
    gl.uniform3f(u.u_sun, f32[f + 17], f32[f + 18], f32[f + 19]);
    gl.uniform1i(u.u_flip, i32[f + 30]);
    gl.uniform2f(u.u_eye, p.E[0], p.E[1]);
    gl.uniform2f(u.u_fade, FADE_AIR, FADE_TO);
    gl.uniform3f(u.u_sky, sky[0], sky[1], sky[2]);
  }
  // The buildings: the land's bands and sectors in view (spans), one instanced draw per run of instances (abutting
  // ranges joined; the attribute offsets move per draw: WebGL 2 has no base instance).
  // cm: sets the uniforms the programs share (common, or etchedCommon).
  function drawBuildings(gl, g, L, spans, cm) {
    const B = L.bl, ranges = [];
    B.bands.forEach((band, bi) => {
      if (!band.count || !spans[bi]) return;
      for (const [a, b] of spans[bi]) {
        const first = band.sectors[a], count = band.sectors[b + 1] - first;
        if (count <= 0) continue;
        const last = ranges[ranges.length - 1];
        if (last && last[0] + last[1] === first) last[1] += count; else ranges.push([first, count]);
      }
    });
    if (!ranges.length) return;
    gl.useProgram(g.bld);
    cm(g.bu);
    gl.bindVertexArray(B.gpu.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, B.gpu.buf);
    const a = g.ba;
    let calls = 0, drawn = 0;
    for (const [first, count] of ranges) {
      const o = first * BUILD_BYTES;
      gl.vertexAttribPointer(a.a_b0, 2, gl.FLOAT, false, BUILD_BYTES, o);
      gl.vertexAttribIPointer(a.a_b1, 2, gl.UNSIGNED_SHORT, BUILD_BYTES, o + 8);
      gl.vertexAttribIPointer(a.a_b2, 4, gl.UNSIGNED_BYTE, BUILD_BYTES, o + 12);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 18, count);
      calls++; drawn += count;
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    stats.buildingCalls = calls; stats.drawnBuildings = drawn;
  }
  // How dark it is, from the game's own day level (scene-effects.js environment().day: 1 by day, 0 at night,
  // smooth over dawn and dusk; the game's own torches take 1 - 0.7 day): 0 while day is over 0.8, 1 under 0.2.
  function nightLevel() {
    try {
      const env = window.Browserlands && window.Browserlands.effects && window.Browserlands.effects.environment();
      const day = env && Number.isFinite(env.day) ? env.day : 1, t = Math.max(0, Math.min(1, (0.8 - day) / 0.6));
      return t * t * (3 - 2 * t);
    } catch { return 0; }
  }
  // The lights: the land's bands and sectors in view (spans), one draw a run of abutting ranges (plain points: a
  // range is drawn where it stands).
  function lightRanges(LT, spans) {
    const ranges = [];
    LT.bands.forEach((band, bi) => {
      if (!band.count || !spans[bi]) return;
      for (const [a, b] of spans[bi]) {
        const first = band.sectors[a], count = band.sectors[b + 1] - first;
        if (count <= 0) continue;
        const last = ranges[ranges.length - 1];
        if (last && last[0] + last[1] === first) last[1] += count; else ranges.push([first, count]);
      }
    });
    return ranges;
  }
  function drawLights(gl, g, L, p, spans, size, f32, i32, f, sky, night) {
    const LT = L.bl.lights, ranges = lightRanges(LT, spans);
    if (!ranges.length) { dropTorches(); return; }
    // Lava into the game's samples (forced glyphs, the game's bloom), as before.
    gl.useProgram(g.lit);
    common(gl, g.lu, L, p, size, f32, i32, f, sky);
    gl.uniform1f(g.lu.u_night, night); gl.uniform1f(g.lu.u_tor, 0);
    gl.bindVertexArray(LT.gpu.vao);
    let calls = 0, drawn = 0;
    for (const [first, count] of ranges) { gl.drawArrays(gl.POINTS, first, count); calls++; drawn += count; }
    // Torches into the torch mask (1.8.1).
    calls += torchMask(gl, g, L, p, ranges, size, f32, i32, f, sky, night);
    gl.bindVertexArray(null);
    stats.lightCalls = calls; stats.drawnLights = drawn;
  }
  // The torch mask (1.8.1, TORCH_FS): an RGBA8 target of the pass's size with the pass's own depth buffer attached, so the
  // torches are hidden by the land, buildings and trees in front exactly as a sample in the pass would be; read back after
  // the draw (the engine reads the pass back right after this anyway) and kept per light-map cell (the glyph fit's 2 x 2
  // samples from sample 2: gpu-glyphs.js) for the compositor. Returns the draw calls.
  function torchMask(gl, g, L, p, ranges, size, f32, i32, f, sky, night) {
    const w = size[0], h = size[1], T = state.tm;
    const fb = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    if (!T || T.gl !== gl || T.w !== w || T.h !== h || T.src !== fb) {
      freeTorchMask(gl);
      const kind = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE);
      const depthObj = kind === gl.NONE ? null : gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME);
      if (!depthObj) { dropTorches(); return 0; }
      const unit = gl.getParameter(gl.ACTIVE_TEXTURE);
      gl.activeTexture(gl.TEXTURE0 + TEX_UNIT - 1);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(unit);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (kind === gl.RENDERBUFFER) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthObj);
      else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthObj, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      state.tm = { gl, w, h, src: fb, tex, fbo, ok, px: new Uint8Array(w * h * 4) };
      if (!ok) { api.error = 'torch mask: framebuffer incomplete'; dropTorches(); return 0; }
    }
    const M = state.tm;
    if (!M.ok) { dropTorches(); return 0; }
    // The last mask's read, if it is in (else it is dropped: this one is newer).
    torchPoll();
    if (M.fence) { gl.deleteSync(M.fence); M.fence = null; }
    const box = gl.getParameter(gl.SCISSOR_BOX), x0 = box[0], y0 = box[1], bw = box[2], bh = box[3];
    gl.bindFramebuffer(gl.FRAMEBUFFER, M.fbo);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);   // inside the scissor box: the only part read
    gl.depthMask(false);
    gl.useProgram(g.tor);
    common(gl, g.ou, L, p, size, f32, i32, f, sky);
    gl.uniform1f(g.ou.u_night, night); gl.uniform1f(g.ou.u_tor, 1);
    let calls = 0;
    for (const [first, count] of ranges) { gl.drawArrays(gl.POINTS, first, count); calls++; }
    gl.depthMask(true);
    // Read into a pixel buffer, not to the page: no wait for the GPU here (a direct read added about 0.6 to 1 ms a pass:
    // a second round trip beside the engine's own). torchPoll takes it once its fence has passed: at the next frame of
    // the compositor or the next pass, so a moving camera's torches trail the land by about a frame.
    if (bw > 0 && bh > 0) {
      if (!M.pbo) { M.pbo = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, M.pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, M.w * M.h * 4, gl.STREAM_READ); }
      else gl.bindBuffer(gl.PIXEL_PACK_BUFFER, M.pbo);
      gl.readPixels(x0, y0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      M.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      M.box = [x0, y0, bw, bh];
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    return calls;
  }
  // Takes the torch mask's read once it is in: per cell the strongest torch in its 2 x 2 samples (cell c covers samples
  // 2 + 2c and 3 + 2c), into state.torch.
  function torchPoll() {
    const M = state.tm;
    if (!M || !M.fence) return;
    const gl = M.gl;
    if (gl.isContextLost()) { M.fence = null; return; }
    const a = performance.now();
    if (gl.clientWaitSync(M.fence, 0, 0) === gl.TIMEOUT_EXPIRED) return;
    gl.deleteSync(M.fence); M.fence = null;
    const [x0, y0, bw, bh] = M.box, px = M.px.subarray(0, bw * bh * 4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, M.pbo);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, px);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const cw = Math.max(1, (M.w - 4) >> 1), ch = Math.max(1, (M.h - 4) >> 1);
    let t = state.torchBuf;
    if (!t || t.cw !== cw || t.ch !== ch) t = state.torchBuf = { cw, ch, cells: new Uint8Array(cw * ch), serial: 0, count: 0 };
    const count = torchCells(new Uint32Array(px.buffer, 0, bw * bh), M.box, t.cells, cw, ch);
    t.count = count; t.serial = ++state.torchSerial;
    state.torch = count ? t : null;
    stats.torchCells = count; stats.torchPollMs = performance.now() - a;
  }
  // <torchCells>
  // The torch mask's samples (RGBA8 words, red the low byte: the strength) of the box [x0, y0, bw, bh] of the pass, into
  // cells (cw x ch, cleared first): per cell the strongest of its 2 x 2 samples (cell c covers samples 2 + 2c, 3 + 2c, as
  // the glyph fit's: gpu-glyphs.js); samples outside the cells are left out. Returns the cells with a torch.
  function torchCells(p32, box, cells, cw, ch) {
    const x0 = box[0], y0 = box[1], bw = box[2];
    cells.fill(0);
    let count = 0;
    for (let i = 0; i < p32.length; i++) {
      const v = p32[i] & 255;
      if (!v) continue;   // nearly all
      const y = (i / bw) | 0, cx = (i - y * bw + x0 - 2) >> 1, cy = (y + y0 - 2) >> 1;
      if (cx < 0 || cx >= cw || cy < 0 || cy >= ch) continue;
      const k = cy * cw + cx;
      if (!cells[k]) count++;
      if (v > cells[k]) cells[k] = v;
    }
    return count;
  }
  // </torchCells>
  // No torches this pass (day, none in view): none shown, and a read still on its way is dropped.
  function dropTorches() {
    state.torch = null; stats.torchCells = 0;
    const M = state.tm;
    if (M && M.fence) { try { M.gl.deleteSync(M.fence); } catch {} M.fence = null; }
  }
  function freeTorchMask(gl) {
    const M = state.tm;
    state.tm = null; state.torch = null; state.torchBuf = null;
    if (M && M.gl === gl && !gl.isContextLost()) { try { gl.deleteFramebuffer(M.fbo); gl.deleteTexture(M.tex); if (M.pbo) gl.deleteBuffer(M.pbo); if (M.fence) gl.deleteSync(M.fence); } catch {} }
  }
  // The trees: the bearing sectors whose stretch of the tree ring is in view from the eye, in runs.
  function drawTrees(gl, g, L, p, ac, half, cm) {
    const T = L.trees, sec = T.sectors, hw = half + 0.05, ex = p.E[0], ey = p.E[1];
    const vis = [];
    for (let s = 0; s < SECTORS; s++) {
      if (sec[s + 1] <= sec[s]) { vis.push(false); continue; }
      let lo = Infinity, hi = -Infinity;
      for (const [x, y] of L.treeWedges[s]) { const b = wrapAngle(Math.atan2(y - ey, x - ex) - ac); if (b < lo) lo = b; if (b > hi) hi = b; }
      vis.push(hi - lo > Math.PI || (lo <= hw && hi >= -hw));
    }
    if (!vis.includes(true)) return;
    const u = g.tu;
    gl.useProgram(g.tree);
    cm(u);
    gl.bindVertexArray(T.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, T.buf);
    const a = g.ta;
    let calls = 0, drawn = 0;
    for (let s = 0; s < SECTORS; s++) {
      if (!vis[s]) continue;
      let e = s;
      while (e + 1 < SECTORS && vis[e + 1]) e++;
      const first = sec[s], count = sec[e + 1] - first, o = first * 20;
      s = e;
      if (count <= 0) continue;
      gl.vertexAttribPointer(a.a_t0, 3, gl.FLOAT, false, 20, o);
      gl.vertexAttribIPointer(a.a_t1, 4, gl.UNSIGNED_BYTE, 20, o + 12);
      gl.vertexAttribPointer(a.a_t2, 4, gl.UNSIGNED_BYTE, true, 20, o + 16);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, count);
      calls++; drawn += count;
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    stats.treeCalls = calls; stats.drawnTrees = drawn;
  }
  function stop() {
    state.stopped = true;
    if (state.worker) { try { state.worker.terminate(); } catch {} }
    const shown = !!(state.layout && state.layout.gpu) && telescopeUp();
    freeGpu(state.layout);
    state.worker = null; state.asked = ''; state.layout = null;
    if (state.redrawTimer) { clearTimeout(state.redrawTimer); state.redrawTimer = 0; }
    const gl = state.gl, g = state.glData;
    if (gl && g && !gl.isContextLost()) { try { for (const p of programs(g)) gl.deleteProgram(p); if (g.noiseTex) gl.deleteTexture(g.noiseTex); freeTorchMask(gl); } catch {} }
    state.gl = null; state.depth = null; state.glData = null; state.glFailed = false; state.eShown = false;
    // The night sky's textures (on the compositor's context): sky() returns null from now on.
    if (sk.gl && !sk.gl.isContextLost()) { try { if (sk.stars) sk.gl.deleteTexture(sk.stars); if (sk.milky) sk.gl.deleteTexture(sk.milky); } catch {} }
    sk.gl = null; sk.stars = null; sk.milky = null;
    if (tk.gl && tk.tex && !tk.gl.isContextLost()) { try { tk.gl.deleteTexture(tk.tex); } catch {} }
    tk.gl = null; tk.tex = null;
    // The far land goes at once, also with the camera still.
    if (shown) redraw();
  }

  // ---------------------------------------------------------------- Etched (2.2.0; ETCHED.md)
  // The world style "Etched" (browserlands/quiet-world.js, "quiet" in the game's code) shows no glyph cells of the
  // land: it draws the engine's own triangles into a picture of the window's size, with its own depth, and the
  // compositor grades that. The far land goes into that same picture (patches.src.js "far-terrain-etched" calls
  // etched.draw after the game's land), with the style's own camera matrix, so near and far meet by its depth
  // buffer; the land and the sea with the style's own fragment shader (its letters, patches, slopes, water and haze),
  // changed only in the lines of LAND_EDITS. How far a pixel is goes into its alpha, which the patched compositor
  // reads (patches.src.js "far-terrain-sky", awEt): first the style's haze, then the air toward the sky.
  // <etched>
  // Pure (read by offline checks: ETCHED.md). M: the style's projection (column-major; x, y in metres of the region's
  // own frame, height in game units).
  // The view of a matrix: { ac, half } bearings (radians) of its middle and half its width, E the eye's ground position,
  // D the row of w (its share: 1 at the player), m metres of ground to 1 of it; null if it is no perspective.
  function etchedView(M) {
    const X = [M[0], M[4], M[8]], Y = [M[1], M[5], M[9]], W = [M[3], M[7], M[11]], g = Math.hypot(W[0], W[1]);
    if (!(g > 1e-9)) return null;
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    // The eye: where x, y and w are all 0.
    const YW = cross(Y, W), det = dot(X, YW);
    if (!(Math.abs(det) > 1e-18)) return null;
    const XY = cross(X, Y), WX = cross(W, X), eye = [0, 1, 2].map(i => -(M[12] * YW[i] + M[13] * WX[i] + M[15] * XY[i]) / det);
    const ac = Math.atan2(W[1], W[0]);
    let half = 0;
    for (const nx of [-1, 1]) for (const ny of [-1, 1]) {
      const d = cross(X.map((v, i) => v - nx * W[i]), Y.map((v, i) => v - ny * W[i])), s = dot(W, d) < 0 ? -1 : 1;
      let a = Math.atan2(s * d[1], s * d[0]) - ac;
      a = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      if (a > half) half = a;
    }
    // Straight up or down in view: every bearing is.
    for (const z of [-1, 1]) if (W[2] * z > 1e-12 && Math.abs(X[2]) <= W[2] * z && Math.abs(Y[2]) <= W[2] * z) half = Math.PI;
    return { ac, half, E: [eye[0], eye[1]], ez: eye[2], D: [W[0], W[1], M[15]], m: 1 / g };
  }
  // The night sky's camera (skyView's form) of a matrix.
  function etchedSky(M) {
    const g = Math.hypot(M[3], M[7]);
    if (!(g > 1e-9)) return null;
    const fw = [M[3] / g, M[7] / g], rt = [fw[1], -fw[0]];
    const fx = M[0] * rt[0] + M[4] * rt[1], ax = M[0] * fw[0] + M[4] * fw[1], p = M[1] * fw[0] + M[5] * fw[1], q = 16 * M[9];
    if (!(Math.abs(fx) > 1e-12) || !(Math.abs(q) > 1e-12)) return null;
    const th = Math.atan(p / q), cp = Math.cos(th);
    return { fw, sp: Math.sin(th), cp, cu: 0.5 + ax / (2 * g), cv: 0.5, kx: 2 * g / fx, ky: 2 * g * cp / q };
  }
  // Alpha of a far pixel: the style's own for its haze (0 to 1), as the game's land has it, then on down with the air (the
  // share of sky in it, only once the haze is full). One falling scale, so a pixel whose samples are part near land, part
  // far land or empty sky (0) comes out between them. TORCH: a far torch (above every other surface's 251).
  const E_NEAR = 251 / 255, E_HAZED = 192 / 255, E_SKY = 0.1, E_TORCH = 253 / 255;
  const etchedAlpha = (haze, air) => haze < 1 ? E_NEAR + (E_HAZED - E_NEAR) * haze : E_HAZED + (E_SKY - E_HAZED) * air;
  const f4 = v => { const t = String(+v.toFixed(6)); return /[.e]/.test(t) ? t : t + '.0'; };
  // The air between: 0 up to where the style's haze is full (and never inside the game's own map), then as the
  // Terminal's far land (FADE_AIR, FADE_TO).
  const AIR_GLSL = `
uniform vec2 u_eye;uniform vec2 u_fade;uniform float u_m;
float awPast(vec2 xy,out float L){
 vec2 r=xy-u_eye;L=length(r);vec2 dir=r/max(L,1e-3);
 vec2 tt=(sign(dir)*1024.0-u_eye)/(abs(dir)+1e-6)*sign(dir+1e-9);
 return L-max(min(abs(tt.x),abs(tt.y)),1.0);}
float awAir(vec2 xy,float w,vec3 fg){
 float L,past=awPast(xy,L),d=min(past,(w-1.0-fg.z/max(fg.x,1e-6))*u_m);
 return max(1.0-exp(-max(d,0.0)/u_fade.x),smoothstep(0.75*u_fade.y,u_fade.y,L));}
float awAlpha(float haze,float air){return haze<1.0?mix(${f4(E_NEAR)},${f4(E_HAZED)},haze):mix(${f4(E_HAZED)},${f4(E_SKY)},clamp(air,0.0,1.0));}
float awHaze(float w,vec3 fg){return clamp(((w-1.0)*fg.x-fg.y)/max(1.0,fg.z-fg.y),0.0,1.0);}
`;
  // The style's fragment shader for the far land and sea: each line must be in it once, else no far land in Etched (and
  // etched.stats.error says so). awNear: 1 near, falling to 0 as a pixel grows past the pattern it reads (the style's
  // noise has no smaller copies: far off it would only flicker).
  const LAND_EDITS = noise => [
    ['    varying vec4 paint, type, reach, inward, fall;', `    varying vec4 type, reach, inward, fall;
    varying vec3 v_rgb;varying vec2 v_c,v_n,v_uv;varying float v_skip,v_layer;
    vec4 paint;float awNear=1.,awWide=1.,awSlope=1.,awFull=0.;vec3 awGain=vec3(1.);
    uniform bool u_tex,u_sea;uniform highp sampler2DArray u_tx;uniform sampler2D u_ntx;uniform vec2 u_origin,u_noise;
    #define v_xy world.xy
    #define v_h world.z
${AIR_GLSL}${noise}
    // The kind of ground of a colour, as the engine sorts the near ground's materials: 1 green, 2 sand, 3 earth, 4 grey
    // rock, 5 snow, 6 dark earth (the row of letters is 31 more).
    float awKind(vec3 c){
      c=floor(c*255.+.5);float hi=max(c.r,max(c.g,c.b)),lo=min(c.r,min(c.g,c.b));
      if(c.r+12.<c.g&&c.b+12.<c.g)return 1.;
      if(hi>=151.&&hi-lo<25.)return 5.;
      if(c.r-c.b>=46.&&c.g>125.)return 2.;
      return hi-lo<22.?4.:c.g<95.?6.:3.;
    }`],
    ['      vec3 c=paint.rgb;', `      // The game draws its own region's map: never there. Each region inside its own hexagon only.
      // (A pixel or two over its edge, or the edge pixels showed the empty picture between the two.)
      float awFoot=length(fwidth(world.xy)),awIn=1024.-clamp(1.5*awFoot,.5,8.);
      if(abs(world.x)<awIn&&abs(world.y)<awIn)discard;
      vec2 awD=world.xy-v_c;
      if(v_skip<.999&&(abs(awD.x)>736.25||abs(.5*awD.x+.8660254*awD.y)>736.25||abs(-.5*awD.x+.8660254*awD.y)>736.25))discard;
      float awW=1./gl_FragCoord.w,awL,awPst=awPast(world.xy,awL);awFull=awAir(world.xy,awW,fog);
      if(awFull>.985&&!u_sea)discard;
      awNear=1.-smoothstep(1.5,6.,awFoot);awWide=1.-smoothstep(5.,18.,awFoot);
      vec3 awC=v_rgb,awM=vec3(v_n,sqrt(max(.0,1.-dot(v_n,v_n))));awSlope=clamp(.65+.35*awM.z+.28*awM.x-.12*awM.y,.53,1.19);
      if(u_tex&&v_layer<65534.5){vec4 t=texture(u_tx,vec3(v_uv,floor(v_layer+.5)));awC=t.rgb;awSlope=t.a*1.25;}
      if(u_sea||world.z<=u_noise.y+.75)paint=vec4(u_sea?1.:(128.+127.*v_n.x)/255.,0.,0.,1.);
      else{
        paint=vec4(awC,awKind(awC)/255.);
        if(u_noise.x>0.){
          vec4 g=grain(awC*255.,awM,clamp(v_skip*1.003922,0.,1.)*step(v_skip,.999),awFull);
          awGain=mix(vec3(1.),g.rgb*g.w,smoothstep(0.,1500.,awPst));
        }
      }
      vec3 c=paint.rgb;`],
    ['          slope=mix(clamp(.65+.35*n.z+.28*n.x-.12*n.y,.53,1.19),1.,.72*settings.w);', '          slope=mix(awSlope,1.,.72*settings.w);'],
    ['        turf+=vec3(.01,.052,.005)*grain(world.xy*.135);', '        turf+=vec3(.01,.052,.005)*mix(.5,grain(world.xy*.135),awNear);'],
    ['          lush=mix(.5,lush,soften);', '          lush=mix(.5,lush,soften*awNear);'],
    ['        float swell=settings.z<.5?.5:grain(p*.115+vec2(.016*time,0.));', '        float swell=settings.z<.5?.5:mix(.5,grain(p*.115+vec2(.016*time,0.)),awNear);'],
    ['        float shelf=grain(p*.044);', '        float shelf=mix(.5,grain(p*.044),awWide);'],
    ['        float wash=sin(dot(p,vec2(.14,.46))+swell*4.+time*.43);', '        float wash=sin(dot(p,vec2(.14,.46))+swell*4.+time*.43)*awNear;'],
    ['      gl_FragColor=vec4(c,(251.-59.*far)/255.);', '      gl_FragColor=vec4(c*awGain,awAlpha(far,awFull));'],
  ];
  // The far noise for Etched: its rock pattern follows the contour lines of the slope, which the Terminal's cells hide but
  // here would show as swirls (the direction turns with every slope); two fixed directions instead, by which way it faces.
  const NOISE_EDITS = [
    ['float gl2=length(n.xy);vec2 cd=gl2>1e-3?vec2(-n.y,n.x)/gl2:vec2(1.0,0.0);', 'vec2 cd=vec2(0.8,0.6);'],
    ['vec4 s2=texture(u_ntx,vec2(along*(1.0/600.0),dot(wp,vec2(cd.y,-cd.x))*(1.0/6000.0))+vec2(0.27,0.4));',
      'vec4 s2=mix(texture(u_ntx,wp.yx*vec2(1.0/600.0,1.0/3000.0)+vec2(0.27,0.4)),texture(u_ntx,wp*vec2(1.0/600.0,1.0/3000.0)+vec2(0.27,0.4)),smoothstep(-0.25,0.25,abs(n.y)-abs(n.x)));'],
  ];
  function etchedNoise(src) {
    for (const [a, b] of NOISE_EDITS) { if (src.split(a).length !== 2) throw Error('Etched: noise'); src = src.replace(a, () => b); }
    return src;
  }
  // The shader (WebGL 2) from the game's, or an Error naming the line that is gone.
  function etchedLand(fragment, noise) {
    let src = fragment;
    for (const [a, b] of LAND_EDITS(noise)) {
      if (src.split(a).length !== 2) throw Error('Etched: the game\'s shader changed (' + a.trim().slice(0, 60) + ')');
      src = src.replace(a, () => b);
    }
    return '#version 300 es\n#define SLOPE\n#define GLYPH(t,p,x,y) textureGrad(t,p,x,y).r\nout highp vec4 pixel;\n' +
      src.replace(/varying /g, 'in ').replace(/texture2D/g, 'texture').replace(/gl_FragColor/g, 'pixel');
  }
  // One of our vertex shaders with Etched's projection in place of the pass's; end: more, at its end.
  function etchedVertex(src, end = '') {
    const A = / float A=dot\(u_P0,vec3\(xy,1\.0\)\),B=dot\(u_P1,vec4\(xy,([\w.]+),1\.0\)\);\n float cx=[^\n]*\n gl_Position=vec4\(2\.0\*cx\/u_size\.x-dist,2\.0\*cy\/u_size\.y-dist,0\.0,dist\);/;
    if (!A.test(src)) throw Error('Etched: no projection in a vertex shader');
    return src.replace(A, (m, z) => ` gl_Position=u_M*vec4(xy,${z},1.0);`).replace('uniform vec2 u_size;', () => 'uniform mat4 u_M;uniform vec2 u_size;')
      .replace(/\}\s*$/, () => end + '}');
  }
  // </etched>
  const eStats = stats.etched = { on: false, draws: 0, drawnAt: 0, w: 0, h: 0, cpuMs: 0, skipped: '', glError: 0, checked: 0, composited: 0, trees: 0, buildings: 0, torches: 0, compiled: false, error: '' };
  const ETCHED_UNIFORMS = ['u_M', 'u_m', 'u_px', 'u_dz', 'fog', 'light', 'time', 'strength', 'settings', 'pitch', 'screen', 'ground', 'reflection', 'mirror', 'cut', 'back', 'trail', 'u_night'];
  // The units the style's own textures sit on when the hook runs (quiet-world.js render()).
  const ETCHED_UNITS = { noiseTile: 1, trailMap: 2, ruleTile: 3, letterTile: 4, surfaceTile: 5, bladeTile: 6, mirrorTile: 7 };
  // Our sea lies this far (game units) under the water level, so land that ends at the water wins over it, and over the
  // game's own far sheet of the sea (six under).
  const ETCHED_SEA = -4;
  // The far noise's strength (NOISE_AMP in the Terminal, where the glyphs hide much of it).
  const ETCHED_NOISE = 1.1;
  // Etched is what the page shows (its scripts are loaded only once it is chosen).
  function etchedOn() {
    try { const e = window.Browserlands && window.Browserlands.effects; return !!(e && typeof e.quiet === 'function' && e.quiet() && window.akQuietWorld); } catch { return false; }
  }
  // The five programs' sources. The trees' and the buildings' faces are lit as the style lights its models (quiet-world.js,
  // "face" and "lit"; a crown is darker).
  function etchedShaders(fragment) {
    const face = `
 float awF=0.74+0.34*dot(n,u_light.xyz)+0.13*n.z;vec3 awC=v_rgb/255.0;float awG=smoothstep(0.03,0.16,awC.g-max(awC.r,awC.b));
 v_rgb=awC*mix(vec3(1.0,0.92,0.88),vec3(0.59,1.0,0.22),awG)*awF*mix(1.0,0.74,awG);`;
    const thing = `#version 300 es
precision highp float;precision highp int;
in float v_h;in vec3 v_rgb;in float v_dif;in float v_lit;in vec2 v_xy;in vec2 v_c;in float v_skip;
uniform vec3 fog;out vec4 o;${AIR_GLSL}
void main(){
 if(abs(v_xy.x)<1024.0&&abs(v_xy.y)<1024.0)discard;
 float w=1.0/gl_FragCoord.w,air=awAir(v_xy,w,fog);if(air>0.985)discard;
 o=vec4(v_rgb,awAlpha(awHaze(w,fog),air));}`;
    const land = `#version 300 es
precision highp float;precision highp int;
in vec3 a_p;in vec4 a_c;in vec2 a_n;in float a_l;in vec2 a_q;
uniform mat4 u_M;uniform vec2 u_origin;uniform vec2 u_uvs;uniform float u_dz;
out vec3 world;out vec4 type,reach,inward,fall;out vec2 fits;out float shown;out vec3 v_rgb;out vec2 v_c,v_n,v_uv;out float v_skip,v_layer;
void main(){
 world=vec3(a_p.xy-u_origin,a_p.z+u_dz);gl_Position=u_M*vec4(world,1.0);
 type=vec4(world.xy,0.0,0.0);reach=vec4(64.0,64.0,64.0,0.5);inward=vec4(0.0);fall=vec4(0.0);fits=vec2(0.0);shown=1.0;
 v_rgb=a_c.rgb;v_skip=a_c.a;v_layer=a_l;v_n=a_n;
 v_c=vec2(1472.0*(a_q.x+0.5*a_q.y),-1274.7895*a_q.y)-u_origin;v_uv=(world.xy-v_c)*u_uvs.x+u_uvs.y;}`;
    // A far torch or lava: its glyph ('*', '+', bullet, dot, as in the Terminal) from the style's own sheet of letters, a
    // little nearer than it is, so the land it stands on does not swallow it.
    const light = etchedVertex(LIGHT_VS(), ' gl_Position.z=gl_Position.w-(gl_Position.w-gl_Position.z)*1.015;gl_PointSize=u_px;')
      .replace('uniform float u_tor;', 'uniform float u_tor;uniform float u_px;').replace(' if(((a_l1.x&15u)==0u)!=(u_tor>0.5))s=0.0;\n', '');
    const spark = `#version 300 es
precision highp float;precision highp int;
in float v_h;in vec2 v_xy;in vec3 v_rgb;in float v_s;in float v_fog;
uniform sampler2D letterTile;out vec4 o;
void main(){
 if(abs(v_xy.x)<1024.0&&abs(v_xy.y)<1024.0)discard;
 float code=v_s>=${f4(LIGHT_STAR)}?42.0:v_s>=${f4(LIGHT_PLUS)}?43.0:v_s>=0.12?249.0:250.0;
 vec2 at=(vec2(mod(code,16.0),floor(code/16.0))*32.0+8.0+gl_PointCoord*16.0)/512.0;
 if(textureLod(letterTile,at,0.0).r<0.45)discard;
 o=vec4(vec3(1.0,0.80,0.42)*clamp(0.42+0.75*v_s,0.42,1.0),${E_TORCH.toFixed(6)});}`;
    return { land: [land, etchedLand(fragment, etchedNoise(NOISE_GLSL))], tree: etchedVertex(TREE_VS(), face), bld: etchedVertex(BLD_VS(), face), thing, light: [light, spark] };
  }
  const etched = {
    stats: eStats,
    // Set true to ask WebGL for its error after every picture (it waits for the graphics card; else only the first few).
    check: false,
    // What the far land adds to the style's picture: it is drawn again when this changes (its camera may stand still).
    key() {
      if (state.stopped) return '';
      let night = 0;
      try { night = state.skyOff ? 0 : skyNight(window.Browserlands.effects.environment().day); } catch {}
      return Math.round(night * 24) + (telescopeUp() ? ' ' + state.eSerial + ' ' + Math.round(nightLevel() * 24) : '');
    },
    // The colour the picture is cleared to: what the compositor's grade turns into the night sky's horizon, so the edges
    // it smooths against the empty sky are not pale at night; null by day (the game's own).
    clear() {
      try {
        const env = window.Browserlands.effects.environment(), n = state.stopped || state.skyOff || env.interior ? 0 : skyNight(env.day);
        if (!(n > 0.001) || !Array.isArray(env.gain) || !Array.isArray(env.skyHorizon)) return null;
        const cloud = +env.cloud || 0, k = 1 - 0.2 * cloud - 0.1 * (+env.storm || 0), m = 0.9 + 0.1 * env.day;
        const t = ungraded(skyColours(env.skyHorizon.map(v => v * m), cloud).hor, env.gain.map(g => g * k), Math.min(1, (+env.desaturate || 0) + 0.25 * cloud));
        return [0.53, 0.67, 0.78].map((v, i) => v + (t[i] - v) * n);
      } catch { return null; }
    },
    // After the game's land in every picture of the style (q: patches.src.js). Leaves the context's bindings as they were
    // but for the program, which the caller sets again.
    draw(q) {
      const gl = q.gl, t0 = performance.now();
      state.stopped = false; state.eShown = false; eStats.on = true; eStats.skipped = '';
      state.eCam = Array.from(q.camera.subarray(0, 16));
      if (state.gl !== gl || state.depth !== ETCHED) { state.eFragment = q.fragment; state.eChecks = 0; noteGl(gl, ETCHED); }
      const now = performance.now(), kind = enterView(now), skip = why => { eStats.skipped = why; stats.skipped++; };
      if (!kind) return;
      if (window.akZoneTransferActive) return skip('crossing');
      const zone = window.ak_wsState && typeof window.ak_wsState.currentZoneId === 'string' ? window.ak_wsState.currentZoneId : '';
      if (!zone) return skip('no region');
      try { if (window.Browserlands.effects.environment().interior) return skip('indoors'); } catch {}
      stats.zone = zone;
      state.pass = { w: q.w, h: q.h, ofx: q.w / 2, ofy: q.h / 2 };
      ask(zone, [0, 0, 1], ETCHED);
      const M = q.camera, p = etchedView(M);
      if (!p) return skip('no perspective');
      stats.camera = kind === 'free' ? 'free etched' : 'etched';
      if (!state.lastView || now - state.lastView > VIEW_MS && Math.abs(wrapAngle(p.ac - state.lastBearing)) > 0.05 || now - state.lastView > 2000) view(true, p.ac);
      const L = state.layout;
      if (state.glFailed) { eStats.error = api.error; return skip('no program'); }
      if (!L || !L.ready || !L.gpu || L.zone !== zone) return skip('loading');
      const g = program(gl);
      if (!g) { eStats.error = api.error; return skip('no program'); }
      eStats.compiled = true;
      const l = Math.hypot(M[22], M[23], M[24]) || 1, light = [M[22] / l, M[23] / l, M[24] / l];
      // The uniforms the programs share (a place a program does not have is null: nothing happens).
      const cm = u => {
        gl.uniformMatrix4fv(u.u_M, false, state.eCam);
        gl.uniform3f(u.u_D, p.D[0], p.D[1], p.D[2]); gl.uniform1f(u.u_m, p.m);
        gl.uniform2f(u.u_origin, L.origin[0], L.origin[1]); gl.uniform2f(u.u_eye, p.E[0], p.E[1]); gl.uniform2f(u.u_fade, FADE_AIR, FADE_TO);
        gl.uniform4f(u.u_light, light[0], light[1], light[2], 0); gl.uniform3f(u.fog, M[26], M[27], M[28]);
      };
      const half = Math.min(Math.PI, p.half + 0.02), rE = Math.hypot(p.E[0], p.E[1]);
      const spans = L.bands.map(B => (B.count ? bandSpans(p.ac, half, rE, B.dmin, SECTORS) : []));
      let calls = 0, drawn = 0;
      stats.treeCalls = 0; stats.drawnTrees = 0; stats.buildingCalls = 0; stats.drawnBuildings = 0; stats.lightCalls = 0; stats.drawnLights = 0;
      try {
        gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true);
        gl.useProgram(g.prog);
        const u = g.u;
        cm(u);
        if (!g.units) { g.units = true; for (const [name, unit] of Object.entries(ETCHED_UNITS)) gl.uniform1i(gl.getUniformLocation(g.prog, name), unit); }
        gl.uniform1f(u.time, q.time); gl.uniform1f(u.strength, q.strength); gl.uniform4f(u.settings, ...q.settings); gl.uniform1f(u.pitch, q.pitch);
        gl.uniform4f(u.screen, ...q.screen); gl.uniform1f(u.ground, q.ground); gl.uniform3f(u.reflection, ...q.reflection); gl.uniform4f(u.mirror, ...q.mirror);
        gl.uniform3f(u.trail, ...q.trail); gl.uniform3f(u.light, light[0], light[1], light[2]);
        gl.uniform3f(u.cut, 0, 0, 0); gl.uniform3f(u.back, 0, 0, 0);
        gl.uniform2f(u.u_noise, g.noiseTex ? ETCHED_NOISE : 0, L.seaZ);
        gl.uniform1i(u.u_sea, 0); gl.uniform1f(u.u_dz, 0);
        if (g.noiseTex) { gl.activeTexture(gl.TEXTURE0 + NOISE_UNIT); gl.bindTexture(gl.TEXTURE_2D, g.noiseTex); }
        gl.activeTexture(gl.TEXTURE0 + TEX_UNIT);
        gl.bindVertexArray(L.gpu.vao);
        const range = (first, count) => { if (count > 0) { gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, first * 4); calls++; drawn += count; } };
        let bound = -1;
        L.bands.forEach((B, bi) => {
          if (!B.count) return;
          if (B.cls !== bound) {
            bound = B.cls;
            const T = L.gpu.tex[B.cls];
            gl.uniform1i(u.u_tex, T ? 1 : 0);
            if (T) { gl.uniform2f(u.u_uvs, T.uvs[0], T.uvs[1]); gl.bindTexture(gl.TEXTURE_2D_ARRAY, T.t); }
          }
          for (const [a, b] of spans[bi]) range(B.sectors[a], B.sectors[b + 1] - B.sectors[a]);
        });
        gl.uniform1i(u.u_sea, 1); gl.uniform1i(u.u_tex, 0); gl.uniform1f(u.u_dz, ETCHED_SEA);
        range(L.sea.first, L.sea.count);
        gl.bindVertexArray(null);
        if (L.bl && L.bl.gpu && L.bl.upl) drawBuildings(gl, g, L, spans, cm);
        if (L.trees && L.trees.count) drawTrees(gl, g, L, p, p.ac, half, cm);
        // Lights after dark, over everything that does not hide them.
        const night = nightLevel(), LT = L.bl && L.bl.lights;
        stats.night = Math.round(night * 100) / 100;
        if (night > 0 && LT && LT.gpu && LT.upl) {
          const ranges = lightRanges(LT, spans);
          if (ranges.length) {
            gl.useProgram(g.lit);
            cm(g.lu);
            gl.uniform1f(g.lu.u_night, night); gl.uniform1f(g.lu.u_px, Math.max(8, Math.round(q.h / 90)));
            if (!g.litUnit) { g.litUnit = true; gl.uniform1i(gl.getUniformLocation(g.lit, 'letterTile'), ETCHED_UNITS.letterTile); }
            gl.depthMask(false);
            gl.bindVertexArray(LT.gpu.vao);
            for (const [first, count] of ranges) { gl.drawArrays(gl.POINTS, first, count); stats.lightCalls++; stats.drawnLights += count; }
          }
        }
      } finally {
        gl.bindVertexArray(null); gl.depthMask(true); gl.bindBuffer(gl.ARRAY_BUFFER, null); gl.activeTexture(gl.TEXTURE0);
      }
      if (etched.check || state.eChecks < 5) { state.eChecks++; const e = gl.getError(); eStats.checked++; if (e) { eStats.glError = e; api.error = eStats.error = 'Etched: WebGL error ' + e; } }
      state.eShown = true;
      stats.draws++; stats.drawnAt = now; stats.calls = calls; stats.drawnTris = drawn / 3;
      eStats.draws++; eStats.drawnAt = now; eStats.w = q.w; eStats.h = q.h; eStats.trees = stats.drawnTrees; eStats.buildings = stats.drawnBuildings; eStats.torches = stats.drawnLights;
      eStats.cpuMs = Math.round((performance.now() - t0) * 100) / 100;
    },
  };

  // ---------------------------------------------------------------- night sky (1.8.0; SKY.md)
  // The game's sky is the engine's: glyph rows of dithered sky above the land, marked in the light map (alpha under 120:
  // sky, 120 to 127 sun or moon), which the compositor (browserlands/scene-effects.js) colours by the hour. patches.json
  // "far-terrain-sky" adds a night sky to that colouring, for sky cells only: the land, buildings and characters keep the
  // game's own look. This is the page's half: the night level, the camera, the sky's turn with the hour, the shooting
  // stars, the aurora of the day and two cube textures (stars, Milky Way) on the compositor's own context. By day sky()
  // returns null at once (the shader's sky branch is skipped).
  // <sky>
  // Pure (scripts/far-terrain-tests.js reads the block between the sky marks).
  // Star grid cells per cube face (one star at most per cell) and Milky Way texels per face.
  const SKY_N = 160, MILKY_N = 128;
  // Cube faces as WebGL samples them: face f holds direction M + s S + t T, s and t from -1 to 1 along a texel row and down
  // the rows (the shader picks faces the same way).
  const CUBE = [[[1, 0, 0], [0, 0, -1], [0, -1, 0]], [[-1, 0, 0], [0, 0, 1], [0, -1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, -1]], [[0, 0, 1], [1, 0, 0], [0, -1, 0]], [[0, 0, -1], [-1, 0, 0], [0, -1, 0]]];
  function cubeDir(f, s, t) {
    const [M, S, T] = CUBE[f], x = M[0] + s * S[0] + t * T[0], y = M[1] + s * S[1] + t * T[1], z = M[2] + s * S[2] + t * T[2], l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  }
  // A stable pseudo-random number in [0, 1) for integers a, b, c (the worker's hash).
  function skyHash(a, b, c) {
    let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  const skyStep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  // The sky frame is the equatorial one (z the celestial pole, x toward right ascension 0). The galactic centre and north pole
  // where they are in the real sky (RA 266.4, Dec -28.9; RA 192.9, Dec 27.1), so the Milky Way's core is low in the south
  // at midnight, as seen from northern Europe in summer.
  const eq = (ra, dec) => { const a = ra * Math.PI / 180, d = dec * Math.PI / 180; return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)]; };
  const GAL_C = eq(266.405, -28.936), GAL_N = eq(192.859, 27.128);
  const GAL_Y = (() => { const [a, b] = [GAL_N, GAL_C], y = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...y); return y.map(v => v / l); })();
  // Night strength from the game's day level (environment().day: 1 by day, 0 at night): 0 down to day 0.35 (about
  // sunset), 1 from day 0 (the sun some 8 degrees down).
  function skyNight(day) { return Number.isFinite(day) ? skyStep(0.35, 0, day) : 0; }
  // One cell of the star grid (face f, column i, row j): [jitter s, jitter t, brightness, colour] bytes, all 0 for none.
  // Brightness b codes a magnitude 8 - 9 b / 255 (-1 to 8); magnitudes as in the real sky, N(< m) ~ 10^(0.42 m), so
  // most stars are faint and few bright; more stars near the galactic plane. Colour 0 to 255: blue-white to red.
  function starTexel(f, i, j, n) {
    const d = cubeDir(f, (i + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1), k = (f * n + i) * n + j;
    const gb = Math.asin(Math.max(-1, Math.min(1, d[0] * GAL_N[0] + d[1] * GAL_N[1] + d[2] * GAL_N[2])));
    if (skyHash(k, 11, 3) >= 0.6 + 0.38 * Math.exp(-gb * gb / 0.12)) return [0, 0, 0, 0];
    const mag = Math.max(-1, 8 + Math.log10(Math.max(skyHash(k, 12, 5), 1e-9)) / 0.42);
    return [Math.floor(256 * skyHash(k, 13, 7)), Math.floor(256 * skyHash(k, 14, 9)), Math.max(1, Math.min(255, Math.round((8 - mag) / 9 * 255))),
      Math.floor(256 * skyHash(k, 15, 2))];
  }
  // Smooth 3D value noise and a few octaves of it, in [0, 1].
  function noise3(x, y, z, seed) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), fx = x - xi, fy = y - yi, fz = z - zi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
    const h = (a, b, c) => skyHash(a + seed * 7919, b, c);
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(h(xi, yi, zi), h(xi + 1, yi, zi), u), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
      l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
  }
  function fbm(d, scale, octaves, seed) {
    let s = 0, a = 0.5, t = 0, k = scale;
    for (let o = 0; o < octaves; o++) { s += a * noise3(d[0] * k, d[1] * k, d[2] * k, seed + o); t += a; a *= 0.5; k *= 2.03; }
    return s / t;
  }
  // The Milky Way at a sky direction: [r, g, b] in 0..1 (1 the brightest of the core). A band along the galactic plane,
  // wider and brighter toward the centre, with a warm bulge, clumpy star clouds, the dark rift along the middle from
  // Cygnus to the centre and dust filaments elsewhere.
  function milkyTexel(d) {
    const gb = Math.asin(Math.max(-1, Math.min(1, d[0] * GAL_N[0] + d[1] * GAL_N[1] + d[2] * GAL_N[2])));
    const gl = Math.atan2(d[0] * GAL_Y[0] + d[1] * GAL_Y[1] + d[2] * GAL_Y[2], d[0] * GAL_C[0] + d[1] * GAL_C[1] + d[2] * GAL_C[2]);
    const al = Math.abs(gl), width = 0.1 + 0.1 * Math.pow(1 - al / Math.PI, 2);
    const disc = Math.exp(-(gb / width) * (gb / width)), bulge = Math.exp(-(gl * gl + 2.5 * gb * gb) / 0.03);
    if (disc < 0.004 && bulge < 0.004) return [0, 0, 0];
    const clouds = fbm(d, 4, 5, 1), fine = fbm(d, 26, 3, 9), dust = fbm(d, 7, 5, 17), wave = fbm(d, 3, 3, 23) - 0.5;
    const along = 0.3 + 0.7 * Math.pow(Math.cos(gl / 2), 2);
    const lumpy = skyStep(0.25, 0.85, clouds);
    let I = disc * along * (0.25 + 1.2 * lumpy) * (0.7 + 0.6 * fine) + 0.9 * bulge * (0.75 + 0.5 * clouds);
    // The Great Rift: a dark, ragged lane just north of the plane from galactic longitude about 70 down to -10 degrees.
    const riftB = 0.02 + 0.05 * wave, riftW = 0.025 + 0.03 * fine;
    const rift = Math.exp(-((gb - riftB) / riftW) * ((gb - riftB) / riftW)) * skyStep(1.4, 0.5, Math.abs(gl - 0.55)) * skyStep(0.25, 0.55, dust);
    const lanes = skyStep(0.52, 0.75, dust) * Math.exp(-(gb / (1.4 * width)) * (gb / (1.4 * width)));
    I *= 0.62 * (1 - 0.85 * rift) * (1 - 0.6 * lanes);
    const warm = Math.min(1, 1.5 * bulge + 0.3 * rift + 0.25 * lanes);
    const c = [0.78 + 0.22 * warm, 0.84 - 0.04 * warm, 1 - 0.42 * warm];
    return c.map(v => Math.max(0, Math.min(1, v * I)));
  }
  // The rotation from the world (x east, y north, z up) to the sky frame, for a latitude and the game's hour: the sky turns
  // 15 degrees an hour about the pole, the galactic centre due south at midnight. Column-major, as WebGL takes a mat3.
  function skyRotation(latDeg, hour) {
    const p = latDeg * Math.PI / 180, lst = (266.405 + 15 * hour) * Math.PI / 180, sp = Math.sin(p), cp = Math.cos(p), sl = Math.sin(lst), cl = Math.cos(lst);
    // world = A Rz(-lst) q: rows of W (E, N, U) in the sky frame.
    const W = [[-sl, cl, 0], [-sp * cl, -sp * sl, cp], [cp * cl, cp * sl, sp]];
    // R = W^T (world -> sky); column-major R is row-major W.
    return [W[0][0], W[0][1], W[0][2], W[1][0], W[1][1], W[1][2], W[2][0], W[2][1], W[2][2]];
  }
  // The camera for the sky: the telescope's model (modelRows, at infinity). A view point (u, v in 0..1 of the light map,
  // v up) looks along (fw + X rt, (Y - sin pitch) / cos pitch) with X = (u - cu) kx, Y = (v - cv) ky.
  // cam: AK_CameraExperimentValue 0 to 6; focal: FOCAL as measured; aspect: the pass's samples across over down.
  function skyView(cam, focal, aspect, cu = 0.5, cv = 0.5) {
    if (!cam || !(focal > 0) || !(aspect > 0) || !Number.isFinite(cam[1]) || !Number.isFinite(cam[5])) return null;
    const yaw = cam[5] * Math.PI / 180, th = Math.max(-89.5, Math.min(89.5, cam[1])) * Math.PI / 180;
    return { fw: [-Math.sin(yaw), Math.cos(yaw)], sp: Math.sin(th), cp: Math.cos(th), cu, cv, kx: aspect / focal, ky: 1 / focal };
  }
  function skyRay(v, u, w) {
    const X = (u - v.cu) * v.kx, Y = (w - v.cv) * v.ky, rt = [v.fw[1], -v.fw[0]];
    const d = [v.fw[0] + X * rt[0], v.fw[1] + X * rt[1], (Y - v.sp) / v.cp], l = Math.hypot(...d);
    return d.map(c => c / l);
  }
  function skyProject(v, d) {
    const rt = [v.fw[1], -v.fw[0]], F = d[0] * v.fw[0] + d[1] * v.fw[1];
    if (!(F > 1e-3)) return null;
    return [v.cu + (d[0] * rt[0] + d[1] * rt[1]) / F / v.kx, v.cv + (v.sp + v.cp * d[2] / F) / v.ky];
  }
  // Shooting stars: time in slots of METEOR_SLOT s; a slot has one with chance METEOR_P, wholly inside it, 0.3 to 1 s long,
  // starting 2 to 18 degrees up at any bearing and falling at up to 70 degrees from straight down, over 5 to 18 degrees of
  // sky. All from the slot number: every frame (and every computer) sees the same one.
  const METEOR_SLOT = 2.2, METEOR_P = 0.9;
  function meteorOf(k) {
    if (!Number.isFinite(k) || skyHash(k, 91, 1) >= METEOR_P) return null;
    const dur = 0.3 + 0.7 * skyHash(k, 91, 2), t0 = k * METEOR_SLOT + skyHash(k, 91, 3) * (METEOR_SLOT - dur);
    const br = skyHash(k, 91, 8);
    return { k, t0, dur, az: 2 * Math.PI * skyHash(k, 91, 4), el: (2 + 16 * skyHash(k, 91, 5)) * Math.PI / 180,
      psi: (skyHash(k, 91, 6) * 2 - 1) * 70 * Math.PI / 180, len: (5 + 13 * skyHash(k, 91, 7)) * Math.PI / 180, bright: 0.45 + 0.55 * br * br };
  }
  function meteorAt(t) {
    const m = meteorOf(Math.floor(t / METEOR_SLOT));
    return m && t >= m.t0 && t < m.t0 + m.dur ? m : null;
  }
  // Where a shooting star is at time t: head and tail (world directions) and brightness, or null.
  function meteorPath(m, t) {
    if (!m || t < m.t0 || t >= m.t0 + m.dur) return null;
    const p = (t - m.t0) / m.dur, ce = Math.cos(m.el);
    const s = [ce * Math.sin(m.az), ce * Math.cos(m.az), Math.sin(m.el)];
    // Tangents at s: toward the zenith (u) and to its side (w); it moves down, turned by psi.
    let u = [-s[2] * s[0], -s[2] * s[1], 1 - s[2] * s[2]]; const ul = Math.hypot(...u); u = u.map(c => c / ul);
    const w = [s[1] * u[2] - s[2] * u[1], s[2] * u[0] - s[0] * u[2], s[0] * u[1] - s[1] * u[0]];
    const mv = [0, 1, 2].map(i => -Math.cos(m.psi) * u[i] + Math.sin(m.psi) * w[i]);
    const at = a => [0, 1, 2].map(i => s[i] * Math.cos(a) + mv[i] * Math.sin(a));
    const a = m.len * p;
    return { head: at(a), tail: at(Math.max(0, a - 0.35 * m.len)), b: m.bright * Math.pow(Math.sin(Math.PI * p), 0.6) };
  }
  // The aurora of a day (UTC day number) at a place (world y in m, north positive): most days quiet; a stable activity
  // per day (a geomagnetic spell lasts a day or two; a game night is only 10 minutes), seen the more often and the higher
  // the farther north in the world (south edge 0, north edge 1: lat). Returns strength 0..1, height and red share.
  const WORLD_S = -29320, WORLD_N = 58640;
  function auroraOf(dayKey, worldY) {
    const lat = Math.max(0, Math.min(1, ((Number.isFinite(worldY) ? worldY : 0) - WORLD_S) / (WORLD_N - WORLD_S)));
    const act = Math.pow(skyHash(dayKey | 0, 77, 5), 1.5), need = 0.85 - 0.6 * lat;
    return { strength: skyStep(need, need + 0.25, act), height: 0.5 + 0.5 * act, red: skyStep(0.45, 0.9, act), lat, act };
  }
  // The latitude the sky is seen from: 45 degrees at the world's south edge to 60 at its north edge.
  const skyLatitude = lat => 45 + 15 * lat;
  // The night colours (0..1): zenith, airglow (low, teal-green) and the horizon, which meets the game's own haze colour
  // there (h: the game's skyHorizon x 0.9 at night, the colour its haze goes to) a third of the way.
  const SKY_TOP = [0.008, 0.011, 0.028], SKY_GLOW = [0.020, 0.043, 0.040];
  function skyColours(h, cloud) {
    const grey = c => { const l = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114, k = 0.75 * (cloud || 0); return [0, 1, 2].map(i => c[i] + (l * [0.86, 0.88, 0.92][i] - c[i]) * k); };
    const glow = grey(SKY_GLOW), top = grey(SKY_TOP);
    const hor = [0, 1, 2].map(i => glow[i] * 1.1 * 0.7 + (h ? h[i] : glow[i]) * 0.3);
    return { top, glow, hor };
  }
  // The colour far land must have so that, after the compositor's grade of a surface (desaturate by ds, then times gain g),
  // it shows as c: (c / g - ds l) / (1 - ds), l its luma.
  function ungraded(c, g, ds) {
    const y = [0, 1, 2].map(i => c[i] / Math.max(g[i], 0.05)), l = y[0] * 0.299 + y[1] * 0.587 + y[2] * 0.114, k = Math.min(ds, 0.95);
    return y.map(v => Math.max(0, Math.min(1, (v - k * l) / (1 - k))));
  }
  // </sky>
  const sk = { gl: null, stars: null, milky: null, building: false, starData: null, milkyData: null, milkyFace: 0, ms: 0, frames: 0 };
  stats.sky = { night: 0, ready: false, aurora: 0, meteor: 0, buildMs: 0, frames: 0 };
  // The textures, built in idle time the first time the sky is wanted (stars ~20 ms, the Milky Way one face per callback).
  function buildSky() {
    if (sk.building) return;
    sk.building = true;
    const t0 = performance.now();
    const step = () => {
      if (state.stopped) { sk.building = false; return; }
      const a = performance.now();
      if (!sk.starData) {
        const n = SKY_N, faces = [];
        for (let f = 0; f < 6; f++) { const b = new Uint8Array(n * n * 4); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) b.set(starTexel(f, i, j, n), (j * n + i) * 4); faces.push(b); }
        sk.starData = faces;
      } else {
        const n = MILKY_N, f = sk.milkyFace, b = new Uint8Array(n * n * 4);
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const c = milkyTexel(cubeDir(f, (i + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1)), o = (j * n + i) * 4;
          b[o] = Math.round(255 * c[0]); b[o + 1] = Math.round(255 * c[1]); b[o + 2] = Math.round(255 * c[2]); b[o + 3] = 255;
        }
        (sk.milkyData = sk.milkyData || []).push(b); sk.milkyFace++;
      }
      sk.ms += performance.now() - a;
      if (sk.milkyFace < 6) { if (typeof requestIdleCallback === 'function') requestIdleCallback(step, { timeout: 500 }); else setTimeout(step, 30); return; }
      sk.building = false; stats.sky.buildMs = Math.round(sk.ms); stats.sky.builtIn = Math.round(performance.now() - t0);
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(step, { timeout: 500 }); else setTimeout(step, 30);
  }
  function cubeTexture(gl, faces, n, linear) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
    // The compositor's context: its unpack state is put back as it was.
    const keep = [gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, gl.UNPACK_ALIGNMENT].map(k => [k, gl.getParameter(k)]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (let f = 0; f < 6; f++) gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, faces[f]);
    for (const [k, v] of keep) gl.pixelStorei(k, typeof v === 'boolean' ? +v : v);
    const filter = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  // The texture units the compositor's sky samplers read (it uses 0 to 7 itself; the patch sets the samplers to these),
  // and the torch mask's (1.8.1).
  const SKY_UNIT = 12, TORCH_UNIT = 11;
  // The torches of the last pass for the compositor (1.8.1): the mask's cells as a LUMINANCE texture on its context (on
  // TORCH_UNIT), uploaded when a pass made a new one; [1, seconds, cells across, cells down] or null (none in view, the
  // telescope down, the far land not drawn, or the mask's grid not the light map's).
  const tk = { gl: null, tex: null, serial: -1, G: 1 };
  function torchSky(gl, lw, lh) {
    torchPoll();
    const t = state.torch;
    if (!t || !t.count || !farShown() || t.cw !== lw || t.ch !== lh || gl.isContextLost()) { stats.torchGrid = t ? t.cw + 'x' + t.ch + '/' + lw + 'x' + lh : ''; return null; }
    const prev = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(gl.TEXTURE0 + TORCH_UNIT);
    if (tk.gl !== gl || !tk.tex) { tk.gl = gl; tk.tex = gl.createTexture(); tk.serial = -1; gl.bindTexture(gl.TEXTURE_2D, tk.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); }
    else gl.bindTexture(gl.TEXTURE_2D, tk.tex);
    // 1.9.0: while a dense photo is taken (glyph scale G > 1: the Screenshot camera mod, see photos below) one value
    // per glyph cell of G x G cells.
    const G = camGlyph(window);
    if (tk.serial !== t.serial || tk.G !== G) {
      const up = G > 1 ? torchGlyphCells(t.cells, t.cw, t.ch, G) : { cells: t.cells, w: t.cw, h: t.ch };
      // The compositor's context: its unpack state is put back as it was.
      const keep = [gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, gl.UNPACK_ALIGNMENT].map(k => [k, gl.getParameter(k)]);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, up.w, up.h, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, up.cells);
      for (const [k, v] of keep) gl.pixelStorei(k, typeof v === 'boolean' ? +v : v);
      tk.serial = t.serial; tk.G = G;
    }
    gl.activeTexture(prev);
    stats.torchGrid = t.cw + 'x' + t.ch;
    // [on, seconds, glyph scale, 0] (until 1.8.1 zw were the cells, which the shader never read).
    return [1, (Date.now() / 1000) % 600, G, 0];
  }
  const zoneY = zone => { const m = /^explore-([pm])(\d+)-([pm])(\d+)$/.exec(zone || ''); return m ? -1472 * Math.sqrt(3) / 2 * (m[3] === 'm' ? -1 : 1) * +m[4] : 0; };
  // Called by the patched compositor each frame (browserlands/scene-effects.js finish(), before its draw): null by day,
  // else the uniforms of the night sky. env: the effects' current state; lw, lh: the light map's cells.
  function sky(gl, env, now, lw, lh) {
    state.lightW = lw; state.lightH = lh;
    const n = state.stopped || state.skyOff ? 0 : skyNight(env && env.day);
    stats.sky.night = Math.round(n * 100) / 100;
    const tor = gl && lw > 0 && lh > 0 ? torchSky(gl, lw, lh) : null;
    // Etched (2.2.0): the camera of its own picture, exact, and whether that picture holds far land (awEt).
    const eCam = etchedOn() && !state.stopped ? state.eCam : null, awEt = eCam && state.eShown && farShown() ? 1 : 0;
    if (eCam) eStats.composited++;
    const none = tor || awEt ? { awA: [0, 0, 0, 0], awTor: tor, awEt } : null;
    if (!(n > 0.001) || !gl || !(lw > 0) || !(lh > 0)) return none;
    let cv = null;
    try { cv = viewNow(); } catch { cv = null; }
    const pass = state.pass, aspect = pass && pass.h > 0 ? pass.w / pass.h : lw / lh;
    const v = eCam ? etchedSky(eCam) : cv && skyView(cv.cam, state.focal || FOCAL, aspect, pass ? pass.ofx / pass.w : 0.5, pass ? pass.ofy / pass.h : 0.5);
    if (!v) return none;
    if (sk.gl !== gl) { sk.gl = gl; sk.stars = null; sk.milky = null; }
    if (!sk.starData || (sk.milkyFace < 6)) buildSky();
    if (!sk.stars && sk.starData && sk.milkyFace >= 6 && !gl.isContextLost()) {
      const prev = gl.getParameter(gl.ACTIVE_TEXTURE);
      gl.activeTexture(gl.TEXTURE0 + SKY_UNIT); sk.stars = cubeTexture(gl, sk.starData, SKY_N, false);
      gl.activeTexture(gl.TEXTURE0 + SKY_UNIT + 1); sk.milky = cubeTexture(gl, sk.milkyData, MILKY_N, true);
      gl.activeTexture(prev);
    }
    const ready = !!sk.stars;
    if (ready) {
      gl.activeTexture(gl.TEXTURE0 + SKY_UNIT); gl.bindTexture(gl.TEXTURE_CUBE_MAP, sk.stars);
      gl.activeTexture(gl.TEXTURE0 + SKY_UNIT + 1); gl.bindTexture(gl.TEXTURE_CUBE_MAP, sk.milky);
      gl.activeTexture(gl.TEXTURE0);
    }
    const wall = Date.now() / 1000, day = Math.floor(wall / 86400), secs = wall - day * 86400;
    const pose = cv && cv.pose, wy = zoneY(window.ak_wsState && window.ak_wsState.currentZoneId) + (pose && Number.isFinite(pose.y) ? pose.y : 0);
    const ov = state.skyTest || {};
    const au = auroraOf(day, wy), aur = ov.aurora !== undefined ? ov.aurora : au.strength;
    const cloud = Math.max(0, Math.min(1, +env.cloud || 0)), veil = 1 - skyStep(0.15, 0.7, cloud);
    const h = env.skyHorizon && env.skyHorizon.length === 3 ? env.skyHorizon.map(c => c * (0.9 + 0.1 * env.day)) : null;
    const col = skyColours(h, cloud);
    // The shooting star of this moment, projected (its trail's glyph follows its slope on screen).
    let met = [0, 0, 0, 0], met2 = [0, 0, 0, 0];
    const m = ov.meteor ? ov.meteor(wall) : meteorPath(meteorAt(wall), wall);
    stats.sky.meteor = 0;
    if (m && m.b > 0.02) {
      const a = skyProject(v, m.tail), b = skyProject(v, m.head);
      if (a && b) {
        const dx = (b[0] - a[0]) * lw, dy = (b[1] - a[1]) * lh, ang = Math.atan2(dy, dx) * 180 / Math.PI, s = ((ang % 180) + 180) % 180;
        met = [a[0], a[1], b[0], b[1]];
        met2 = [m.b, s < 22.5 || s >= 157.5 ? 45 : s < 67.5 ? 47 : s < 112.5 ? 124 : 92, m.b > 0.6 ? 42 : 43, 0];
        if (b[0] > 0 && b[0] < 1 && b[1] > 0 && b[1] < 1 && m.head[2] > 0.008) stats.sky.meteor = 1;
      }
    }
    stats.sky.ready = ready; stats.sky.aurora = Math.round(aur * n * n * 100) / 100; stats.sky.frames++;
    // 1.8.1: with the far land drawn (telescope up), the game's backdrop (its stand-in for unloaded land, alpha 128 to
    // 191) is all sky: the real land is drawn, and over open sea the stand-in stood as dark walls around the island.
    const far = farShown() ? 1 : 0;
    stats.sky.far = far;
    return {
      awFar: far, awTor: tor || [0, 0, 0, 0], awEt,
      awA: [n, ready ? n : 0, ready ? n * n : 0, aur * n * n],
      awCam: [v.fw[0], v.fw[1], v.sp, v.cp], awView: [v.cu, v.cv, v.kx, v.ky],
      awT: [secs % 600, SKY_N, camGlyph(window), veil], awMet: met, awMet2: met2,
      awAur: [aur, au.height, Math.max(au.red, ov.red || 0), secs],
      awHor: col.hor, awGlow: col.glow, awTop: col.top,
      awRot: skyRotation(skyLatitude(au.lat), Number.isFinite(env.hour) ? env.hour : 0),
    };
  }

  // ---------------------------------------------------------------- photos (2.0.0; the Screenshot camera mod)
  // Until 1.9.x the camera (F7, photos at 1x to 4x) was part of this mod; since 2.0.0 it is its own mod,
  // screenshot-camera (builtin-mods/screenshot-camera: page.js, CAMERA.md). Neither needs the other. With both on, a
  // photo looks as it did in 1.9.0 through this contract (both sides read the other only if it is there):
  // - The camera publishes window.__asciiwrapsCameraGlyph, the glyph scale G (an integer 2 to 4) while a dense photo is
  //   taken, and deletes it after. camGlyph() reads it: the night sky's stars and shooting star and the far torches'
  //   glyphs are then drawn in glyph cells of G x G light-map cells (sky() awT.z, torchSky()), so a photo keeps their
  //   count and size as seen in play. Absent or anything else: 1, as in play and as with no camera at all.
  // - It also sets window.__asciiwrapsCameraBusy while a photo is taken; this mod's trial and parity patches leave those
  //   frames out as before (patches.src.js).
  // - This mod publishes api.photo (below): the camera waits for the far land of the view while it loads, notes what is
  //   drawn at the photo's start, waits for the far land and the torches at the raised size, and asks for fresh frames.
  // <glyphScale>
  // Pure (scripts/far-terrain-tests.js reads the block between the glyphScale marks). w: the page's window.
  function camGlyph(w) {
    const g = w ? w.__asciiwrapsCameraGlyph : undefined;
    return Number.isInteger(g) && g >= 2 && g <= 4 ? g : 1;
  }
  // The torch mask's cells (cw x ch, light-map cells) as glyph cells of G x G (the strongest in each), for the compositor
  // while a photo is taken at G times the density: { cells, w, h }.
  function torchGlyphCells(cells, cw, ch, G) {
    const w = Math.ceil(cw / G), h = Math.ceil(ch / G), out = new Uint8Array(w * h);
    for (let y = 0; y < ch; y++) {
      const row = y * cw, o = ((y / G) | 0) * w;
      for (let x = 0; x < cw; x++) { const v = cells[row + x]; if (v > out[o + ((x / G) | 0)]) out[o + ((x / G) | 0)] = v; }
    }
    return { cells: out, w, h };
  }
  // </glyphScale>
  // For the camera (screenshot-camera page.js farLink). Each answers as if this mod were not there once it is stopped.
  const photo = {
    // null: nothing to wait for; else { done, chunks }: the far land of this view is still loading (the worker sends
    // regions nearest in view first; their uploads wait for idle time).
    loading() {
      if (state.stopped || !telescopeUp()) return null;
      const L = state.layout;
      let wait;
      if (!L) wait = !!state.worker;
      else if (L.empty) wait = false;
      else if (!L.ready) wait = true;
      else if (L.pending.length || L.treesPending || (L.bl && (L.bl.pending.length || L.bl.lights.pending.length))) wait = true;
      else wait = L.done < L.chunks && performance.now() - (state.lastChunkAt || 0) < 700;
      return wait ? { done: L ? L.done : 0, chunks: L ? L.chunks : 0 } : null;
    },
    // At a photo's start, before anything is raised: whether the far land is in the frame, its torch cells, and the
    // counters ready() compares with.
    begin() {
      return { far: !state.stopped && farShown(), torches: stats.torchCells || 0, pass: state.pass ? state.pass.w : 0, draws: stats.draws, torchSerial: state.torchSerial };
    },
    // Whether the frame has this mod's part at the raised size: the far land drawn into a pass of the new (wider) size,
    // and, if there were torches, the torches' mask read at the light map's new size. raised false (1x): nothing new.
    ready(b, raised) {
      if (!b || !b.far || state.stopped) return true;
      const farOk = stats.draws > b.draws + (raised ? 1 : 0) && (!raised || (!!state.pass && state.pass.w > b.pass));
      const tb = state.torchBuf, torchOk = !b.torches || (!!tb && state.torchSerial > b.torchSerial && tb.cw === state.lightW && tb.ch === state.lightH);
      return farOk && torchOk;
    },
    // One fresh frame with a still camera (see the top).
    redraw() {
      if (state.stopped) return;
      redraw();
      // Etched: the engine's own frame too (the photo's cells are read from it).
      if (state.depth === ETCHED && typeof window.__asciiwrapsFarTerrainRedraw === 'function') window.__asciiwrapsFarTerrainRedraw();
    },
  };

  const api = window.__asciiwrapsFarTerrain = { draw, stop, stats, sky, error: '',
    // For the Screenshot camera mod (2.0.0; see photos above).
    photo,
    // For the patched quiet-world.js (2.2.0; ETCHED.md).
    etched,
    // For checking (SKY.md): { off: true } no night sky, { aurora: 0..1, red: 0..1 } that aurora tonight.
    skyTest(o) { state.skyTest = o || null; state.skyOff = !!(o && o.off); } };
})();
