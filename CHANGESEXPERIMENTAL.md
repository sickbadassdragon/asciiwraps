# Experimental: planned client-side changes

This branch (`Experimental`) is for performance changes that asciiwraps can make itself, on top of
what is already in [CHANGES.md](CHANGES.md). **Every entry below is built as an Experimental mod**
(bundled in `builtin-mods/`, type "Game Optimization", marked Experimental), and like every bundled
mod it is **on by default**: switch one off in Configure themes and mods (Performance > Game
optimizations...), then reload the game from there. **None of them is measured in the world yet.**
Two of them draw fewer pixels, so they are not listed as fixes: see
[Settings mods that draw fewer pixels](#settings-mods-that-draw-fewer-pixels-not-fixes) at the end. Each entry below
says which mod it is and exactly what was built, and what was left out. Once a change is measured,
its entry is rewritten in the same format as CHANGES.md (what, why, edits, measured) and moved there.

Changes that only the game's developer can realistically make are in
[docs/developer-fixes.md](docs/developer-fixes.md).

The same ground rules as CHANGES.md apply:
- Nothing sent to the server changes.
- Each edit is skipped with a console note if the game's code has changed.
- Each change is its own mod with its own off key: switching it off in Configure runs the game's
  own code again at once (auto-half-resolution: from the next resize), and the patch goes at the
  next reload.
- An optimization must not change how many pixels or samples are drawn: no lower resolution,
  glyph density or level of detail. Players pick many pixels because it looks nice; an
  optimization takes frame time away in ways that are not seen. Fixes 3 to 9 draw the same pixels.
  The two mods that don't (formerly fixes 1 and 2) are kept and on by default, as the user decided,
  but they are settings, not fixes, and are listed apart at the end.

Matching uses short, stable anchors (setting keys, function names) wherever possible, so that
small game updates don't break the edits.

**Evidence levels:**
- **measured:** timed in the game or offline.
- **verified in live code:** read in the client served on 9 Dec 2026, or in its decompiled engine.
- **estimate:** reasoned from the code, not timed.

None of the gains below were measured in the game. The figures marked "Node" are offline timings of
the game's own JavaScript loops, and are upper bounds.

---

## Optimizations replaced with main's, numbered (11 Dec 2026)

Every Game Optimization mod in `builtin-mods/` was replaced with the matching optimization from
the `main` branch (2.0.0, `optimizations/<id>`, described in main's PATCHES.md):

- **Mapping:** main has the same 23 optimizations as this branch, one folder each, with the same
  ids, patch ids and off keys. Their `patches.json` are byte-identical to the ones here (main's
  `bf38284` moved them unchanged; neither branch changed their code since), and their page
  scripts and `style.css` differ only in comments. Nothing is only in main, and no tracked
  optimization is only here, so none was dropped. far-terrain (Interface) is not an optimization
  and is unchanged.
- **What changed:** each folder now holds main's `patches.src.js`, `page.js` and `style.css`
  (comments adapted to the mod format; `patches.json` rebuilt, the same bytes), and a new
  manifest: the name is **Optimization Mod #N**, the description one line, and the details one to
  three short sentences with the gain main gives (plus, for the Experimental ones, the evidence
  and the two notes the tests ask for). Version 2.0.0. The old signatures were removed: every
  folder must be signed again.
- **Order** (biggest gain first, from main's PATCHES.md, as main's MEASUREMENTS.md has no figures
  yet; the two that draw fewer pixels last): #1 interior-view, #2 lake-mesh-memo, #3
  effect-overlay, #4 ground-wear, #5 region-crossing, #6 game-menu, #7 mesh-cache, #8
  hud-updates, #9 character-uploads, #10 forge-screen, #11 discovery-sync, #12 readback-copy, #13
  instant-panels, #14 pose-calls, #15 combat-calls, #16 structure-updates, #17 world-effects, #18
  lazy-state, #19 paint-containment, #20 region-edge-guide, #21 gc-savings, #22
  auto-half-resolution, #23 preset-density.
- **Names and tags (13 Dec 2026):** the lake view mod (`lake-render-cache`) is an optimization, so it is
  named like the rest: **Optimization Mod #24** (1.2.1; numbers are not reused, so it takes the next one).
  The Experimental tag (the manifest's `experimental` flag) is gone from every optimization except
  #12 readback-copy; far-terrain kept it until 2.0.0, when its camera moved out into
  `screenshot-camera`, which has it now. Each changed manifest got a patch version (2.0.1) and a
  new signature. The tests no longer read that flag: scripts/builtin-mods-tests.js lists the new mods
  itself (NEW_MODS).
- **Retired (13 Dec 2026):** #9 character-uploads, #16 structure-updates and #18 lazy-state are no
  longer bundled: the game took them in as of client build 4b156bd0c5b3 (13 Dec 2026). Their
  numbers are not reused, and the other mods keep their names. #11 discovery-sync is retired too:
  the game added the same skip itself on 8 Dec 2026 (`worldDiscoverySyncUnchanged()` in
  `game_web_app.js`). As on main (5d4eb1e), forge-screen (2.1.0) keeps only "forge-portrait" and
  game-menu (2.1.0) keeps only the cursor hint of "menu-refresh": the game made the rest itself.
- **Ids:** unchanged, so every player's on/off choices are kept (no reset), the old-switch
  migration in `src/mod-folder.js` still applies, and the patches apply in the same order.
- **Configure:** names now sort with numbers by value (#2 before #10).

---

## Big fixes

### 3. Effect overlay: don't redraw and upload when there is nothing new
- **Built as:** `effect-overlay` ("Effect overlay redraws only when needed"), all three parts. The
  overlay's drawing calls (fill, stroke, fillRect, strokeRect, fillText, strokeText, drawImage,
  putImageData, drawFocusIfNeeded) note that something drew; a paint of a surface that is still empty
  and was sent empty to the same texture skips the clear, and if nothing draws, the upload. Sky
  treasures are active only while a node is within the range its own draw() uses. Target lock has a
  stamp made of the rounded screen positions and colour of its marks (the fading x of a broken lock
  still repaints every frame).
- **Problem:** the effect overlay is a 2D canvas, up to 1920×1200, that the effect layers draw
  into. It is uploaded to the GPU every time it repaints (`paint()` in
  `browserlands/scene-effects.js`). Three things make it repaint far more often than needed:
  - **The `fires` layer is always active** (`active: s => s.active`), so the overlay repaints on
    every moving frame, and at `paintMs` while standing still (33 ms on Medium, 16 ms on
    High/Ultra), even with no fire in sight.
  - **`sky-treasures`** is registered with `everyFrame: true` and no `stamp`. Its range check is
    inside `draw()`, not `active()`. Any star sap, comet dust or eclipse glass node anywhere in the
    region forces a full clear, draw and upload every frame, even when it is far out of range.
  - **`target-lock`** (`everyFrame: true`) does the same while a lock is held.

  The developer's own comment measured an every-frame surface at 5 ms a frame in Firefox at
  2560×1314.
- **Proposed fix:**
  - Skip the clear and the upload when no layer drew anything this paint or the last one. The GPU
    keeps the previous, empty texture.
  - Move the `sky-treasures` range check into `active()`.
  - Give `target-lock` a `stamp`, so it repaints only when the lock moves.
- **Why it helps:** it removes a full-canvas clear, draw pass and texture upload from most frames
  where no effect is on screen. The gain is medium on Firefox, integrated GPUs and large windows,
  and small on Chrome with a discrete GPU.
- **Size:** small (three short edits).
- **Evidence:** verified in live code; the cost is the developer's figure.

---

## Smaller but good to have

### 4. Characters: skip uploads that haven't changed (retired)
- **Retired:** the `character-uploads` mod (Optimization Mod #9) is no longer bundled. The game
  took it in as of client build 4b156bd0c5b3 (13 Dec 2026): `browserlands/character-renderer.js`
  now uploads a character's art and mask only when their bytes changed.

### 5. Mesh pass: a tighter readback copy
- **Built as:** `readback-copy` ("Tighter mesh readback copy"). **Left out:** the whole-row `set()`
  copy: the readback has 4 words a pixel and the samples 2 (sun and fog depth go to other arrays), so
  no layout is ever the same. **Built instead:** the same copy with its two per-sample checks made once
  a row (four specialised loops that write exactly what the game's loop writes); offline at 384x216:
  about 0.37 to 0.28 ms, and 0.19 to 0.11 ms for a reflection pass. "Skip untouched samples" is left
  out too: which samples the pass touched is not known without reading them.
- **Problem:** after the blocking readback (already noted in CHANGES.md), `browserlands/gpu-renderer.js` `pass()` copies the result back into the engine's memory in a per-sample JavaScript loop that writes up to 4 values per sample. This copy is separate from the stall itself.
- **Proposed fix:** where the layouts allow, copy whole rows with typed-array `set()`, and skip the
  samples the mesh pass didn't touch.
- **Why it helps:** the loop took 0.40 / 0.85 / 1.08 ms a frame in Node at density 1 / 1.5 / 2.
  Near water it runs twice, because the reflection pass goes through it too.
- **Size:** small to medium (the copy must stay exact).
- **Evidence:** measured (Node); doubled near water: verified in live code.

### 6. Mesh cache: evict by time, not by passes
- **Built as:** `mesh-cache` ("Mesh cache kept for a minute"). Each mesh remembers the start time of
  the last pass that drew it, and `evict()` drops it after 60 s unused. No memory budget.
- **Problem:** `evict()` in `browserlands/gpu-renderer.js` drops mesh types unused for 600 passes.
  That is 5 s at 120 Hz, and half that near water, because reflection passes also count.
  Turning around in a town can bring back about 100 mesh types at once, which causes a hitch of
  about 5–25 ms.
- **Proposed fix:** evict by time (60 s unused), or only when over a memory budget.
- **Why it helps:** fewer rebuild hitches when looking around in towns.
- **Size:** one line.
- **Evidence:** verified in live code; rebuild time measured (Node: 0.02 / 0.08 / 0.5 ms for a
  50 / 300 / 2,000-face mesh).

### 7. Network poses: cheaper calls into the engine
- **Built as:** `pose-calls` ("Cheaper pose calls"). `handleRemotePose` and `applyPeerBoat` call
  `Module._AK_CoopReceivePose` and `Module._AK_SetPeerVessel/Sail/Deck` directly (the engine's
  `ccall` does only that for number-only calls; its `cwrap` returns the same function). `sendPose`
  keeps the field names and plain values of the pose last sent; when the new pose has the same names in
  the same order and the same values, the JSON text kept from that send is used instead of making it
  again. No send is skipped, added or changed.
- **Problem:** in `game_web_app.js`:
  - Each remote pose in a `pose_batch` (20 a second) makes 4 `Module.ccall`s plus tag and wear
    updates. That is about 4,000 `ccall`s a second with 50 players nearby, and `ccall` converts
    its arguments generically on every call.
  - On the sending side, `linkSendPose` builds a snapshot and a `JSON.stringify` key every frame,
    even when nothing is sent.
- **Proposed fix:**
  - Bind the hot calls once with `cwrap`, or call `Module._AK_*` directly.
  - Compare the pose fields before building the string key.
- **Why it helps:** it cuts a steady 1–3% of a core in crowded places, and some garbage.
- **Size:** small.
- **Evidence:** verified in live code; cost estimate.

### 8. Combat: per-frame engine calls
- **Built as:** `combat-calls` ("Cheaper creature and collider calls"). `AK_CombatActor` is called
  directly. The body colliders are worked out as before, and the engine's list is rebuilt only when
  that sequence of numbers differs from the last one built (a creature or player moved, came or went).
  Checked in the engine (`index.wasm` of 9 Dec): clearing sets a count to 0, adding appends; nothing else
  writes the list, and the movement code only reads it.
- **Problem:** in `browserlands/combat.js`, the per-frame `wildlife-motion` task does two things:
  - Makes one `ccall` per creature with a freshly built argument-type array and a copied position.
  - Clears and re-adds every body collider each frame.
- **Proposed fix:**
  - Use bound functions for the per-creature call.
  - Rebuild the colliders only when a creature or peer moved.
- **Why it helps:** the work grows with the number of creatures and peers, so it matters most in
  hunts and crowds.
- **Size:** small.
- **Evidence:** verified in live code; cost estimate.

### 9. Small garbage-collection savings
- **Built as:** `gc-savings` ("Less garbage in telemetry and the mesh pass"). Telemetry frames go into
  one reused `Float64Array` ring (same numbers, same order, same 30 s rule); the list the game reads
  for /fpsreport is made from it only when read, so that report is the same. The instance copy is a
  word-by-word 32-bit copy through one view a pass (bit for bit what `set()` gives).
- **Problem:**
  - `browserlands/render-telemetry.js` runs its own `requestAnimationFrame` loop. Every frame it
    makes about 20 engine calls and pushes a new array into a 30-second buffer.
  - The mesh loop's `inst.set(f32.subarray(...))` creates a temporary view for every draw.
- **Proposed fix:**
  - Reuse a ring buffer of typed arrays for telemetry.
  - Replace the subarray with a plain copy loop.
- **Why it helps:** less garbage collection. The gain is small: all scavenges together already cost
  only about 0.3% of frame time with the larger nursery.
- **Size:** small.
- **Evidence:** the subarray cost was measured (Node: 0.10 ms against 0.06 ms for 2,000 draws); the
  telemetry cost is an estimate.

---

### 10. Lake in view: mesh passes reused while nothing changes
- **Built as:** `lake-mesh-memo` ("Lake mesh passes reused while still"). In
  `browserlands/gpu-renderer.js` `pass()`: before the upload, the frame record, the draw list with
  each mesh's serial, the starting samples and the sun bytes are compared with the last call for the
  same sample buffer; when all are the same, the kept result is written back and the upload, draws
  and `readPixels` are skipped. Passes with GPU terrain are never reused; up to 4 results are kept.
  `window.__asciiwrapsMeshMemo` counts hits and misses; with `verify = true` nothing is skipped and
  every would-be reuse is drawn for real and compared. **Left out:** the terrain walk and the cell
  fitting of the lake render (in index.wasm), which are the larger part.
- **Problem:** the building lag is the lake, not the number of pieces. With a lake in view the
  engine (wasm func 277) renders the world a second time at the lake's level (phase 4 of
  `AK_RenderPhaseMs`, labelled "lakes" in the game's debug panel), full screen as soon as a lake
  cell shows a reflection, which buildings beside the lake cause, and without any of the
  still-camera caches of the main render. Per frame: terrain walk ~9-10 ms, two mesh passes ~8 ms,
  cell fitting ~7.7 ms.
- **Why it helps:** removes two blocking readbacks a frame while standing still. Nothing while
  moving (0.02 ms added a pass).
- **Measured in the world** (9 Dec 2026, Ultra, 4K, standing still facing a lake with buildings):
  39.7 fps (25.2 ms a frame, lake stage 15.2 ms) with the mod off, **45.8 fps** (21.8 ms, lake stage
  12.0 ms) with it on; 2 reuses a frame. Verify mode for 10 s: 688 passes compared, 0 differences.
  For comparison, Water reflections off (a visual choice, not part of the mod): 52.3 fps.
- **Evidence:** cause and cost split measured (CPU profile in the game, decompiled engine); reuse
  exactness tested offline (3000 frames, heap compared byte for byte) and in the world.

### 11. Far terrain (an addition, not a fix)
- **Now (version 2.1.0):** `far-terrain` ("Far terrain", until 2.0.0 "Telescope: far terrain"; type
  Interface, not an
  optimization: it adds to what is drawn). While the telescope (F8) is up it draws the land of every
  region within 60 km (966 regions, LOD 16 m near to 256 m far, the open sea one plane) into the GPU
  mesh pass's samples, only outside the game's own 2048 m map square, with a fake forest canopy on
  it and, in the first 1.2 km past the square, low instanced trees on the true ground; the engine
  fits glyphs, haze and light to it like any other mesh face. The far edge melts into the sky. A
  worker builds the land and trees only while the telescope is up; each frame draws only the bearing
  sectors in view. Since 1.5.0 also the players' buildings of the other regions, from the wiki's
  public map feed, which the app fetches (hourly at most) and bakes; since 1.6.0 at night the
  always-lit lights (lava) as small lit glyphs that fade with distance; since 1.6.1 towns stand in clearings
  of the fake canopy; since 1.7.0 the torches likely lit (predicted, dither mode); since 1.8.0 a dark
  night sky (stars, Milky Way, shooting stars, aurora; `SKY.md`); since 1.8.1 no dark walls round the
  island from a mountain at night, and far torches glow as warm star-like glyphs, not lit blocks;
  1.9.0 added a camera (F7) with photos at 1x to 4x; since 2.0.0 that camera is its own mod,
  `screenshot-camera` (entry 12 below), and far-terrain is no longer marked Experimental.
  Details of each version below.
- **Built as (1.0.0):** In `browserlands/gpu-renderer.js` `pass()`, after the buildings and trees are
  drawn and before the readback, `window.__asciiwrapsFarTerrain.draw(gl, framePtr, DEPTH_GLSL)` is
  called (never for a reflection). While the telescope (F8) is up it draws the land of the regions
  around the player's (the 6 next door at 16 m, the 12 after them at 32 m, the 18 after those at
  64 m) into the same samples as a mesh face, with the pass's own depth rule; the engine then fits
  glyphs, haze and light to them like any other, and nearer land and buildings stay in front. The
  camera is read from the pass itself: a tree's instance matrix (turned only about z, one scale)
  gives the camera's rows, and the camera position is the pose moved back 116 m along the view
  (measured; re-checked once per telescope session against the pass's GPU terrain points). The land
  comes from the baked tiles in `builtin-mods/far-terrain/tiles/` (see TILES.md), read in a Web
  Worker through a new signed **data folder** (format 2 `"data"`; served at
  `asciiwraps-theme://mod/<id>/<folder>/<file>`, only to the game page, only while the mod's game code
  runs, from the bytes checked against the signature). One mesh per region (about 163,000 triangles
  for 36 regions, 0.1 to 0.2 s in the worker), kept for the last three regions. The shader is
  compiled (in parallel where the driver has `KHR_parallel_shader_compile`) and each land uploaded in
  idle callbacks, not in a frame. **Camera still:** the engine keeps its last frame and runs no mesh
  pass (index.wasm `f329`: while its kept-frame flag at 1368500 is set it compares the 216-byte frame
  description and reuses the frame), and `lake-mesh-memo` hands lake passes their kept results without
  drawing, so land that became ready after the telescope went up stayed away until the camera moved.
  A second patch, `far-terrain-still` (beside `sync()` in gpu-renderer.js), adds
  `window.__asciiwrapsFarTerrainRedraw()`: `AK_SetGpuTerrain` with the value the renderer already set
  (it only clears that flag) and the memo's kept results emptied. page.js calls it once each time a
  land is ready with the telescope up (after its idle upload) and when the mod stops, never per
  frame. **Left out:** buildings, trees, lakes and rivers of the far regions; nothing without the GPU
  mesh pass.
- **Problem:** with the telescope up, the world stops at the edge of the player's region and the
  rest is sky.
- **Measured in the world** (9 Dec 2026, region 19,-12, 1024×640 window, telescope up, camera
  turning, the mod switched on and off every 30 frames, 260 frames each): GPU mesh pass 3.9 ms a
  frame on against 3.6 ms off (readback 3.6 against 3.4 ms), frame interval the same (16.7 ms
  median); the page script's own work: median 0 ms, 95th percentile 0.1 ms a pass. Telescope down:
  one DOM property check a pass.
- **Camera still** (9 Dec 2026, same place, 120 Hz screen, telescope raised with no camera movement,
  two runs each): before the fix the far land never came (drawn only after a nudge at 1.5 s, the
  first draw call 2.7 to 3.2 ms for compile and upload); now it shows 0.2 s after the telescope goes
  up (worker 0.1 s, idle upload, one fresh frame), every `draw()` call at most 0.7 ms (the first one
  starts the worker), and the one fresh frame costs one 16.7 ms frame, as a single camera move does.
  Still with the telescope up for 5 s: 8.3 ms a frame median (p95 8.4, max 8.5) before and after;
  lake passes are memo hits again (1202 of 1202), now with the far land in them. Calibration stays in
  the first telescope frame (it needs the frame's own GPU terrain points).
- **Evidence:** measured (above); projection checked against the engine's own GPU terrain points
  (86% within 1 m of `GetTerrainHeightAt`).
- **Reworked (9 Dec 2026, version 1.1.0), four problems:**
  - **Contour stripes on stone (cause found):** the game draws its own region's map, the whole
    2048 m square (`AK_GetTerrainHeightAt` answers out to +-1024 m), not only the hexagon. The far
    land started at the hexagon (+24 m), so between about 760 and 1024 m (more in the corners) the
    game's 2 m surface and the far 16 m one covered the same ground and crossed every few metres;
    the height depth rule took one or the other, giving stripes. Measured: with the old version the
    samples near the horizon alternate between far land and the game's own terrain (ownership
    mask); now every far fragment inside the square is discarded, the boundary is one clean line,
    and no gap opened (0 sky samples below land in 20 views, pitch 8 to 18).
  - **Horizon over the far land at some pitches:** the same overlap band; which surface won there
    flipped as its rows crossed the depth rule's flip row with the pitch. Gone with the overlap.
    The far land also wrote its true distance as fog depth, so the engine's haze (78 % horizon
    colour from 1 to 2 km, sooner at steeper pitches) laid the horizon colour over all of it; it now
    writes the fog depth of the map's edge along its ray, the haze the game's own land has where it
    stops (far-land fog depth about 1.0 km against 1.6 to 1.7 km before).
  - **Range:** every land region within 60 km (the whole map from most places: 966 regions), LOD
    by distance from the region: 16 m under 1.5 km, then 32, 64, 128 m, 256 m from 15 km; the open
    sea is one flat plane. Each region is cut to its own hexagon in the fragment shader and hangs a
    skirt, so no overlaps and no cracks. The far edge melts into the horizon sky colour of the
    moment (e-folding 16 km past the map edge, wholly sky from 45 to 60 km), no hard cut.
  - **Culling and loading:** a worker plans the layout (band, 32 bearing sectors) and builds the
    regions only while the telescope is up, in view and nearest first; telescope down, it stops and
    what is built stays (one layout, 13 MB of GPU buffers). Per frame the page draws only the
    sectors in view (6 draw calls, about 128,000 of 474,000 triangles in a typical view), uploads
    in idle callbacks (4 ms budget). All built 1.5 s after the telescope went up.
  - **Measured** (9 Dec 2026, region 20,-11, telescope up, camera turning, the mod on and off
    every 30 frames, 260 frames each, two runs per version; the machine was busy with another game
    instance, so the baseline readback was 4 to 5 ms): before, mesh pass 4.55 / 5.30 ms on against
    4.57 / 5.22 ms off; after, 5.27 / 5.42 ms on against 5.12 / 5.26 ms off (the draw itself
    0.18 against 0.11 ms). Page script per frame: median 0 to 0.1 ms, max 0.3 ms.
- **Vegetation (9 Dec 2026, version 1.2.0):**
  - **Masks per tile (FTT2):** `scripts/bake-far-vegetation.js` (no downloads; reads the tiles only)
    appends a biome id and a foliage density (u8 each) per 16 m point to every tile and the biome
    table (tree density, shape, tree and canopy height, canopy colour) to index.json; FTT1 readers
    still read the first 24 + 5·N² bytes (TILES.md). The material comes from the tile colour: the
    world has only 94 colours, each named in a palette with its material id(s) from the map tables
    on disk, or its family, and a ground foliage density. Measured on the 24 maps on disk (399,384
    points): the right id is among those named for 100%, the only one for 68% (three pairs of
    temperate greens share a colour), family and density right for 100%. The biome per point is the
    sound research's classifier (biome-core, DESIGN 2.5.2 steps 1 and 5); against its 83 cached 16 m
    grids it agrees for 94.2% of cells (96.1% inside the hexes), the zone after the grassland rule
    95.3% (97.1%); worst on savanna / thorn-scrub edges (76 to 79% on three grids). Density = ground
    density × biome tree density, 0 at the sea, blurred over 5 × 5 points. Size: tiles 15.7 to
    18.95 MiB (+3.2 MiB, 3.4 KiB a tile).
  - **Canopy:** in the same far mesh, each point is raised by canopy height × density × a stable
    bump (0.45 to 1), the colour mixed toward the biome's canopy green (set from the game's own
    forest on screen, about 0.45 of its meadow's brightness); normals include it. Rivers, clearings,
    rock, sand, snow and water stay on the ground. No extra triangles or draw calls.
  - **Trees:** in the first ring past the map square (fading out from 0.9 to 1.2 km past it, as the
    canopy rises over the same stretch; under trees the canopy stays down and only a third of its
    colour remains), 12-triangle conifer, broadleaf, palm or bamboo trees by biome (a quarter of
    broadleaf forest conifers), one candidate per tile point kept by its density, jittered ±7 m by a
    hash, on the tile's ground. Built by the worker in one job only while the telescope is up (27,429
    trees around region 20,-11 in 38 to 43 ms, ready 0.12 to 0.3 s after the land), sorted into the
    32 bearing sectors; drawn instanced from constant shapes in the vertex shader, only the sectors
    whose stretch of ring is in view from the eye, one call per run (WebGL2 has no base instance, so
    the attribute pointers move per run). 0.55 MB more GPU buffer.
  - **Measured** (9 Dec 2026, region 20,-11 facing bearing 150°, 1024×640, telescope up, camera
    turning, states switched every 30 frames, 390 frames each; the machine was busy, baseline
    readback 11.2 ms): GPU time of the mod's own draw (timer queries) 0.08 ms with the canopy, the
    same as 1.1.0 (0.08 ms), 0.22 ms with the trees (8,609 drawn). Mesh pass mean: 1.1.0 off 11.61 /
    on 11.72 ms; canopy run off 11.62 / canopy 11.92 (median 11.7 / 11.6); three-way run off 11.60,
    canopy 11.48, canopy+trees 11.74 ms: within the noise of the busy machine. Page script median
    0.1 ms, p95 0.2 ms a frame. Nothing the game draws is changed.
- **Relief and texture far out (9 Dec 2026, version 1.3.0):** the user found the far regions flat
  (the near ring looked good).
  - **Why, measured** (region 20,-11, telescope at yaw 180, bearing -120°, the mesh pass's samples
    back-projected per band): past 3.5 km the light was saturated: diffuse 254 to 255 with a spread
    of 0.5 (near bands 43 to 50). The mesh light the game gives a building's faces
    (dot(n, L) scaled, clamped) is full on all but steep slopes, and the coarse levels only have
    gentle ones. Colour contrast between neighbouring samples fell 16.4 / 8.9 / 6.5 / 2.4 / 0.04
    by band: per-vertex averages over 64 to 256 m, then the sky fade (e-fold 16 km). The sun word
    of the sample has no visible effect here (checked: 0 and 1 give the same screen).
  - **Ground light:** far fragments are now lit as the game lights its own terrain, fitted on
    19,877 of its samples (rms 3.4 of 255): clamp(-1.212 + 1.431·dot(n, L) + 0.977·n_z), level ground
    about 0.78, about 1.6 % per degree of slope.
  - **Detail textures:** per region one RGBA8 texture-array layer at the tile's full resolution
    (129² for bands 0 to 2, 65² for band 3, 33² for band 4): colour with the canopy mixed in, alpha
    the ground light of the tile's own normals with the canopy bumps; mips by box filter, trilinear,
    16× anisotropic. Built by the worker with each region's mesh, uploaded with it (unpack state
    saved and restored). One fetch per fragment; one bind per class (three at most). The sea and any
    region past the driver's layer limit keep the vertex colour and normal. 18.4 MB of textures
    (layers 119 / 185 / 661); GPU memory 32.1 MB in all (was 13.7); first build 2.8 s (was 1.7).
  - **Result:** light spread between neighbouring far samples 37 / 32 / 8.0 / 6.5 by band (was
    saturated past 3.5 km); on screen, contrast 7.5 to 15 km out 1.35 → 6.6 (the snowy mountain
    shows gullies and shaded sides). Level land is about 4 % darker than before, as the game's own.
  - **Cost** (same session, timer queries around the draw, 1.2.0 and 1.3.0 switched every 30
    frames, 600 frames each, two runs): median 0.22 → 0.26 ms. A flat (non-interpolated) layer
    varying cost +0.16 ms by itself on this driver, so the layer is a plain varying, rounded.
    Mesh pass with the mod on and off every 30 frames (busy machine, readback 6.8 to 7 ms in both
    states): 7.32 ms on against 7.02 ms off (means). Page script median 0.1 ms.
  - **Fixed along the way:** calibrate() called GetTerrainHeightAt inside the mesh pass; a call
    into the game can grow its memory, which cut off the heap the pass was still reading ("detached
    ArrayBuffer") and the engine turned its GPU pass off for the session (seen as a freeze of the
    test game after reloading the mod). The pass now only copies the points and the projections;
    the height checks run after the frame. Test hooks (setOptions, drawTrees, stats.bearing) are gone.
- **Far land gone after raising the telescope again (10 Dec 2026, version 1.4.0):** the user raised
  the telescope, lowered it, turned and raised it again, and the far land did not appear.
  - **Cause (measured):** with the telescope up, the mesh pass's readback takes 4 to 9 ms here
    (walking: ~2.5 ms). After ~10 s of it the game's own slow-readback check in
    `browserlands/gpu-renderer.js` started its trial ("readback over 4 ms, comparing frame rates"):
    ten seconds with the mesh pass on, then ten seconds with it off (`failed = 'mesh-trial'`, so no
    mesh pass and no far land). In the logged run the telescope went down at 46.5 s, up in a new
    direction at 52.9 s, the trial's "off" window began at 56.2 s and ran to 68.2 s: no pass, no far
    land; with the camera still afterwards no fresh frame came either. Had the off window won by
    1.2×, the game would have kept the mesh pass (and the far land) off for the session, or a week
    on a second loss. Ruled out on the way, each by measurement: sector culling (land at all 9 yaws
    of a sweep), the camera calibration K (40 to 240 m look the same), the scissor, the still-camera
    redraw, quick raise and lower ×12, real F8 and mouse turning.
  - **Fix:** a third patch, `far-terrain-trial`: `meshFrameDone` ignores frames while the telescope
    mask is shown (they start no trial and count in none), and a trial window that ends with the
    telescope up is set aside with no verdict, the mesh pass back on and one fresh frame asked for.
    With the mod off (offKey) both are inert.
- **Ground noise (10 Dec 2026, version 1.4.0):** forests, grass and stone at a few km were smooth
  patches of their tile colour.
  - **Built as:** one 256² RGBA8 tiling value-noise texture (four sets of 2 to 3 octaves, one per
    channel, built once in the worker in ~130 ms, mipmapped, anisotropic, 0.35 MB). The vertex flag
    byte now carries each surface point's canopy share. The fragment shader takes 7 to 9 fetches
    fixed to the ground (world metres; for flat land past ~3 km, bearing and 1/distance from the
    region's centre, since there one sample is ~10 m across and hundreds of metres deep and
    world-metre detail averages out): crown clumps with dark, slightly blue gaps on canopy, a finer
    grain on grass, strata by height along the contour and streaks down the slope on steep or grey
    ground, broad brightness (±18 %) and a warm/cool tint over a few hundred metres everywhere, less
    of it at the shore. Its brightness goes into the light word (the colour of a pale far sample
    would clip), the tint into the colour; it grows with the air fade so it survives the game's haze.
  - **Result (telescope, pitch 8, region 20,-11):** contrast between neighbouring far cells on
    screen, 1.3.0 → 1.4.0: plains 3.5 to 7.5 km 2.7 → 3.9, 7.5 to 15 km 1.8 → 3.0; mountains
    0 to 1.5 km 3.0 → 4.1, 1.5 to 3.5 km 5.1 → 6.1; forest 1.5 to 3.5 km 4.6 → 5.0, 3.5 to 7.5 km
    3.8 → 4.4. The game's own ground just in front: 9 to 10. The pattern is fixed to the ground,
    so it turns with the land (checked turning in the telescope; walking not checked).
  - **Cost** (timer queries around the draw, 1.3.0 and 1.4.0 switched every 30 frames, 600 frames
    each, two runs per view): forest view median 0.044 → 0.055 ms, mountain view 0.037 → 0.061 ms.
- **Buildings (10 Dec 2026, version 1.5.0):** towns of the other regions were missing: a far
  hillside with a town on it showed bare land (tallest base in reach, Raven Bracken Heights
  next door, 74 m).
  - **Data:** the wiki's public map feed (`wiki.asciilands.io/api/map?realm=`), one per realm:
    every placed piece with region, type, region-local x, y, height above its base's floor, yaw;
    about hourly; `?since=` answers 204 when nothing is new. Full description in
    `builtin-mods/far-terrain/BUILDINGS.md`.
  - **App side:** `src/far-buildings.js` in the main process, not a mod permission. The realm is
    the game page's `BROWSERLANDS_RUNTIME.realm` (page.js sends one HEAD request for
    `asciiwraps-theme://mod/far-terrain/buildings/<realm>.bin`; the app fetches only that realm).
    At most once an hour while the app runs, at start only if the copy is over an hour old;
    `?since=`; back-off 1, 2, 4, 8 h on errors; generic User-Agent, no cookies, no personal data.
    Raw and baked copies per realm in `<user data>/far-buildings/`; offline: the copy; no copy: no
    buildings. The bake (`src/far-buildings-bake.js`) runs in a `worker_threads` worker: bases
    grouped, each piece on the highest shipped-tile ground near it (a single floor per base had
    hillside towns up to 500 m), walls, floors, roofs, foundations, town halls and stalls on 4 m
    columns, joined into runs with a class (wood/stone body, top) and a roof slope. EU: 489,948
    pieces used, 21,217 bases, 109,300 runs, 0.53 MB deflated, 1.4 s. `src/mods.js` serves it on
    the data folder's terms (game page, only while far-terrain's game code runs), the only such
    route.
  - **Drawn (page.js):** instanced boxes with roof wedges in the land's own band and sector order,
    the trees' fragment shader (haze, fog depth, sky fade, square discard), the game's mesh-face
    light, colours measured from a real base's meshes near 20,-11. Runs under the far canopy are
    left out past the first ring; from 3.5 km a region's runs go on 8 m cells (16 m past 15 km).
    Each run is put on its region's level of detail of the ground. Nothing in `GetTerrainHeightAt`
    or other wasm calls; `far-terrain-trial` untouched.
  - **Cost** (timer queries, buildings on/off every 30 frames, 1,200 frames each, region 20,-11):
    toward Raven Bracken Heights 0.051 → 0.076 ms (13,300 boxes), south 0.085 → 0.107 ms mean.
    The first build (all five faces, no far coarsening: 20,800 boxes) had median 0.097 ms but one
    frame in ten at 0.3 to 1.5 ms (mean 0.209); two faces and the top, and fewer far boxes, took the
    spikes away. Far coarsening changed 320 of 1.9 million pixels in that view.
  - **Not tested:** other realms than EU (the code takes any `[a-z]{2,8}`), a feed update arriving
    while playing (the hourly path is covered by tests with a mocked fetch only), night.
- **Whole far land gone in some directions on a mountainside (10 Dec 2026, version 1.5.1):** testing
  1.5.0 on the side of a mountain, the user found that some directions and angles showed only the
  current hex.
  - **Cause (measured):** far-terrain took the camera only from a tree's instance matrix in the mesh
    pass (`projection()`); with no tree in the pass it returned no camera and the frame drew nothing.
    Measured on the snowy slope of region 21,-13 (player at z 4109, 4 km up, guest, telescope),
    each pass logged (mesh draws, camera source, culling, draw count, scissor, the pass's active
    state, `gl.getError`), yaw swept in 10 degree steps at pitches 8, 12 and 18: for every camera
    yaw from 100 to 250 degrees the pass held no mesh at all (0 draws; 23,000 to 60,000 GPU terrain
    triangles), far-terrain skipped the frame, and the far land was gone at every pitch; elsewhere
    a tree was always the first usable draw and the land showed. Ruled out by the same log: the
    mesh pass was on in every frame (active, no slow-readback trial, `far-terrain-trial` set nothing
    aside), its scissor was the whole view, no GL errors, no calibration re-runs (K stayed 114),
    and with a camera every sector-culling result drew (6 calls, 150,000 to 200,000 triangles).
  - **Fix:** a pass without a tree builds the same camera rows from the engine's camera values
    (`AK_CameraExperimentValue`: yaw, pitch, pivot, zoom; plain getters read once per pass, as
    `readCameraPoseSafe` already was; nothing that can grow the game's memory, so the 1.3.0 rule
    holds): view direction from the yaw, f = 3 × zoom, focal length 28/15 × the sample rows, the
    eye K m behind the pose and on the line from the pivot down the view. The two constants were
    measured from the trees' rows (two window sizes and zooms) and are taken again from every tree
    seen, so a later engine change follows. With a tree the rows still come from the tree.
    `window.__asciiwrapsFarTerrain.stats.camera` says which ('tree' or 'model').
  - **Result:** the same spot and sweep (plus pitch 15): far land in all 141 views with the
    telescope up (77 tree, 64 model); before, none from yaw 100 to 250. Against a tree's rows the
    model is within 0.19 samples and 1e-7 of distance from 0.4 to 60 km (18 views, three yaws, two
    window sizes); 30 s of panning in the bare directions: 1,845 passes, all drawn, 0 GL errors.
    `scripts/far-terrain-tests.js` (in `npm run check`) checks the model against those rows.
  - **A second way to the same symptom, found while testing (fixed too):** the game's GPU terrain
    misdraw check (once a session, 30 s into GPU terrain: one CPU frame against the same frame from
    the mesh pass; over 2 % of cells different and GPU terrain is off on that computer for a week)
    fell once while the telescope showed far land, which only the pass's frame has: "misdraw: 21%
    of cells", GPU terrain off. With GPU terrain off the engine runs no mesh pass at all for a view
    without a mesh in it: 0 passes in 3 s of turning at yaw 180 and 130, so no far land there with
    either camera (80 and 160 passes in the views with trees). Any far-terrain version could trip
    it, so the user's computer may have GPU terrain off now: ticking it again in Settings > Video
    starts it afresh. New patch `far-terrain-parity` (gpu-renderer.js `checkTerrain`): no check
    starts while the telescope is up (tried again 5 s later), and a check whose frame far-terrain
    drew into (`stats.drawnAt`, set every frame the far land is drawn) is dropped and tried again;
    frames without far land are checked as before. Measured: GPU terrain ticked on with the
    telescope up in the bare view, 50 s of panning (4,289 passes, all with far land), no check and
    no trip; telescope down, the check ran within 15 s: 18,480 cells, 0 different, GPU terrain on.
    Off (offKey): the game's own check.
  - **The two errors in the user's log:** no link to far-terrain found. "GPU state invalid after
    WaitForGetOffsetInRange" is the renderer losing its GPU channel (the GPU process gone); in
    every test here `gl.getError` after each far-terrain draw stayed 0 (over 2,000 passes, the
    1.5.0 code included, up to 25,000 building instances and 212,000 triangles a frame), the GPU
    process never restarted (crash count 0) and no context was lost; WebGL checks every draw's
    ranges, so a bad instance range gives an error, not a crash. "Network service crashed" is
    Chromium's network process; the far buildings fetch is Node's `fetch` in the main process
    (not that process) and the mod data is served by the app's own protocol handler; the Chromium
    log of these runs (with `--enable-logging`) has no network or GPU errors.
  - **Not tested:** night, other telescope zooms than the window's own, a mountainside in other
    regions, the user's own window size (the model was checked at two); the parity check's drop
    path (telescope raised in the one second between the request and the read) was not hit in the
    world; with GPU terrain off by the player's own choice a view with no mesh still gets no mesh
    pass and so no far land (the engine's rule; nothing a page script can change).
- **Distant lights (10 Dec 2026, version 1.6.0):** the user asked for light sources that are
  always lit to show in the far land as small lit pixels, brighter nearer, campfires not counted
  (from across the map there is no telling whether one burns).
  - **What is always lit (checked in the client and the world):** only lava. scene-effects.js
    lights every lava effect of a region map's `.assets.json` with no condition (radius 24, power
    1, 8 units up). Left out: torch posts and wall torches (lit only while `lit_until_ms` is ahead
    of the server clock; near 20,-11, 13 of 21 had burnt out 60 to 274 h before; the feed has no
    lit field); campfires, forges, smelters, stoves, alchemy benches and stills (lit only while in
    `active_stations`); town halls, stalls, signs and the other pieces (no light; a probe of the
    mesh pass over 16 views and 5,003 structures found forced glyph faces only on lit torch flames
    and crops); meteorites, sky treasures and spells (transient). Table in BUILDINGS.md, Lights.
  - **Bake (`src/far-buildings-bake.js`, version 2):** the feed has no lava, so every land
    region's shipped tile is scanned for points of the lava material's colour (153, 36, 0); each
    is a light 8 units over the ground there (checked against region 27,-16's 389 lava effects:
    every point within 15.2 m of one, median 8.2 m). A light section in FTB1 (per region: x, y,
    floor, height, colour and intensity class); a placed piece type added to `LIGHT_TYPES` (empty)
    would light on its floor estimate. Caches bake again from their raw copy (no fetch). EU: 1,921
    lights in 27 regions, file 560,257 to 565,963 bytes, bake 1.5 to 1.8 s.
  - **Drawing (page.js):** one `POINTS` sample a light (size 1), in the buildings' band and
    sector order and loader, written as the game writes a lit torch's flame face (full light, a
    forced glyph slot), so the glyph pass draws a whole '*' or '+' in the cell and the light pass
    blooms it; fainter ones a plain sample of the colour, a stable share left out as they fade.
    Strength: night level × intensity × exp(-distance past the map's edge / 24 km), gone with the
    land's sky fade. Depth as given (land and buildings in front hide them), never inside the
    game's square. Night level from the game's own `environment().day` (0 above 0.8, 1 below 0.2):
    by day no draw call at all.
  - **Measured** (region 20,-11, guest, client clock set to midnight, telescope toward the lava
    fields about 9 km NE, lights on and off every 30 frames, 1,200 frames each): 1,685 lights
    drawn, the mod's GPU time median 0.080 against 0.078 ms (+0.002; means 0.088 / 0.080 and
    0.086 / 0.083, the odd slow frame both ways); toward Raven Bracken Heights none in view,
    0.075 both. Noon and 07:00: none drawn; 06:30 (day 0.69) faint tints; 06:12 '+' glyphs;
    midnight '*' glyphs. Hiding by depth is the pass's own rule; not checked view by view.
  - **Not tested:** the real night (the clock was set on the client only), other realms' feeds,
    lava regions from up close (only from 20,-11), GPU terrain off, the user's window size.
- **No canopy over towns (11 Dec 2026, version 1.6.1):** a telescope preview of predicted torches
  (Hearth Alder Snowfields, bearing 175, night) showed 3 to 5 torch glyphs of about 140 torches
  toward the view. Of the 131 in the frame, 30 were under something 8 to 100 m above them, mostly the
  fake forest canopy, which 1.2.0 to 1.6.0 also drew over town land; in forested regions it hid the
  towns by day too (10,867 runs flagged hidden and left out). Real towns are clearings.
  - **Fix (page.js worker; BUILDINGS.md, Clearings):** per region, a clearing weight per 16 m tile
    point from the baked runs (1 within 8 m of a run, smoothstep to 0 at 24 m: `clearingOf`, a pure
    function between `// <clearing>` marks, tested in `scripts/far-terrain-tests.js`); the region's
    foliage density times (1 - weight) before the region is built, so canopy height, colour, detail
    texture and the noise's canopy share all follow; at coarse levels no canopy height on a vertex
    whose block has a town in it. No near trees on or next to a built 4 m cell. Every run is drawn
    (the hidden flag is no longer used). The land waits up to 2 s for the first buildings read;
    regions built before a newer buildings version are built again. No buildings cache: as 1.6.0.
    No shader change and no wasm calls; `far-terrain-trial` and `far-terrain-parity` untouched.
  - **Measured offline** (EU feed of Dec 11, the worker run in node on the shipped tiles, each run's
    top against the land surface over it): from the snowfields 25,324 of 108,398 runs under the
    canopy surface (17,061 by over 2 m) before, 4,542 (1,015) after; from 20,-11 22,554 (15,344)
    before, 3,399 (516) after. Near trees around 20,-11: 27,422 -> 23,713. Without a buildings cache
    the mesh and trees are identical to 1.6.0. A buildings read 3.5 s late rebuilt 172 regions to the
    same result.
  - **Measured in the world** (region 18,-10, guest, day, telescope pitch 8 toward the most
    buildings, 1.6.0 and 1.6.1 alternated, 600 frames each, timer queries around the mod's draw): GPU
    time median 0.116 / 0.116 ms against 0.112 / 0.112 ms (boxes 17,830 -> 18,890, near trees
    10,319 -> 8,912). Same view by day from Hearth Alder Snowfields toward a forested town 4 km off
    (20,-14; a test-only camera override in a scratch copy): the town shows as a clearing of roofs
    and walls where 1.6.0 had canopy. With a test-only torch hook (not shipped), torch glyphs in the
    bearing-175 view went from 3 to 11 (formula set) and 7 to 21 (dither set), mostly from the hook's
    placement; behind-terrain torches unchanged (61 of 131).
  - **Not tested:** the snowfields views with the game's own near terrain (the preview drew the
    whole frame with far-terrain), other realms, a feed update arriving while playing (offline
    only), the user's window size.
- **Torches likely lit (11 Dec 2026, version 1.7.0):** the user chose the torch formula's
  **dither** mode (research: FORMULA.md and lit-torches.js in asciiwraps-research/torch-lighting).
  A torch burns 72 h after it is placed or relit; the feed says neither, so the lit ones are
  predicted.
  - **App (`src/far-buildings.js`):** inside each map check that got an answer (200 or 204) the app
    also fetches `https://wiki.asciilands.io/api/towns` (all realms, about 32 KB compressed) when its
    copy is older than its max-age (60 s): so never more often than the map feed. Same User-Agent,
    no cookies, its own back-off (1, 2, 4, 8 h), none on a map failure, cached as `towns.json`;
    offline the copy, with none no halls. A first-seen record per realm, `torches-<realm>.json`
    beside the cache (EU 107 KB), is folded with every feed the worker bakes (`trackTorches`, as the
    reference) and survives restarts; gaps need nothing special. Re-bakes: every new feed; on a 204
    from the cached feed when the realm's towns changed or the lights are an hour old; a new bake
    version as before. The served ETag carries the lights' time.
  - **Bake (`src/far-buildings-bake.js`, version 3):** `litTorches` ports `computeLitTorches` in
    dither mode (pYoung from the record, the town halls' wire model for relit old torches, a stable
    share of the 15 m groups) and the face/top inference (a wall on the torch's line 0.85 m behind
    it); roofed posts are left out. Each shown torch is a light on its floor (as the buildings'),
    its flame 1.56 / 0.63 / 0.81 m over its z (post / face / top), with a brightness byte (0.35 +
    0.65 p) and a facing byte (yaw / 2; 255 all sides); the light section gains litAt and the two
    byte columns (version 2 files read as full and all-round). Checked against the reference on
    the EU feed: the same 588 torches (with the two-feed record), 603 (first run), 427 (no towns),
    same kinds and brightnesses. EU: bake 1.5 to 1.9 s (torches 0.13 to 0.16 s of it), file
    565,036 -> 570,095 bytes deflated.
  - **Drawing (page.js):** the lava lights' path (forced '*' / '+' / tint, night level, air and sky
    fade, stable dither) times the brightness and, for a face torch, the facing falloff
    sqrt(clamp((d + 0.17365) x 0.85204, 0, 1)) in the vertex shader; posts and top torches all
    round. Placement against the columns of the region's coarsening (`torchPlace`, tested): a face
    torch on an outer face pushed out along its facing by at least half a cell + 0.5 m; one deeper
    in a footprint, and a post or top torch inside a column, 0.5 m over the column's top; a depth
    bias of 0.3 m a km toward the eye. Lava unchanged; by day no draw call. No wasm calls in the
    mesh pass; `far-terrain-trial`, `far-terrain-parity` and the 1.6.1 clearings untouched. The mod
    has no options, so there is no torch switch.
  - **Measured** (Dec 11, guest, fresh profile p13, client clock at midnight, timer queries around
    the mod's draw, torches on and off every 30 frames by a test-only switch in a scratch copy,
    1,190 frames each): region 20,-11 bearing 30 (14,749 boxes, 1,803 lights drawn) median 0.0799
    against 0.0799 ms, twice; bearing 330 0.0778 both; the Hearth Alder Snowfields view (camera
    override in a scratch copy, 33,869 boxes) 0.1403 both. Torch glyphs in the snowfields view,
    bearing 175 (the v2 preview's inputs: EU feed of 00:32, two-feed record): pitch 8 19 cells
    against the preview's 21, pitch 10 25 against 27; the frames look the same. Live: one map
    request (200, feed of 04:34) and one towns request, baked in 1.65 s, 573 torches lit.
  - **Not tested:** the real night (client clock only), other realms, a long gap with the app off
    in the world (offline tests only), the first-run look (no record), the snowfields with the
    game's own near terrain, the user's window size.
- **Night sky (11 Dec 2026, version 1.8.0):** the user asked for a much darker sky at night (as in
  real life, the 3D world as it is), with stars, shooting stars, an aurora and the colours of a sky
  with no light pollution (a reference photo). Details in `builtin-mods/far-terrain/SKY.md`.
  - **How the game draws its sky:** the engine draws sky as glyph rows and marks the cells in the
    light map alpha (under 120 sky, 120 to 127 sun or moon, 128 to 191 its own far backdrop, 192 to
    254 surface haze); the compositor (`browserlands/scene-effects.js`) colours sky cells from
    `skyTop`/`skyHorizon` times the glyph's shade. The far land fades to `skyColour()` (page.js).
  - **Built as:** new patch `far-terrain-sky` on scene-effects.js: the compositor's fragment shader
    with four lines replaced at runtime (each found once, and compiled on its own first, else the
    game's own shader), the sky's uniforms looked up, its two cube samplers on units 12 and 13, and
    before the compositor's draw a call to page.js `sky()` (null by day: then the sky branch is the
    game's own). Night sky = airglow gradient + Milky Way (baked cube texture) + stars (cube texture,
    one per grid cell, one glyph a text cell: `*`, `+`, bullet, dot by magnitude, or a tint) + a
    shooting star (wall-clock schedule, `-`/`/`/`|`/`\` streak) + aurora (per real UTC day, more often
    to the north of the world), evaluated per text cell with the telescope's camera model, fixed to
    the sky. The engine's backdrop fades into it; moon halo cells into the dark; surface haze, land
    and buildings unchanged. `skyColour()` at night returns the colour the grade turns into the
    night horizon colour (no band at the far land's edge). No change in the mesh pass;
    `far-terrain-trial`, `far-terrain-parity`, clearings, lights and torches untouched.
  - **Measured** (Dec 11, guest, fresh profile p14, region 20,-11, client clock at midnight, timer
    queries around the compositor's draw, sky on and off every 30 frames, medians of about 600
    frames each): telescope south 0.397 against 0.386 ms, north with an aurora 0.405 against 0.387,
    normal view 0.389 against 0.378, day 0.378 both. Day screenshots before and after match (sky
    average within 1 of 255). No stars over mountains or buildings in the frames taken. Shooting
    stars in the telescope: one about every 50 s (simulated 73 an hour; in the world 4 in 2.5 min).
    Screenshots in `asciiwraps-research/night-sky/`.
  - **Not tested:** a real night (client clock only), a natural aurora night (forced by a test
    switch; today's strength 0.07 at 20,-11), overcast or storm at night, moonlit nights (the moon
    does not dim the stars), interiors, other realms or window sizes, the last unpack-state cleanup
    in `cubeTexture` (added after the session; offline only).
- **No walls round the island; torches as warm stars (11 Dec 2026, version 1.8.1):** the user, testing
  1.8.0: the sky looks great, but from a mountain the whole island seemed surrounded by giant stone
  walls or mountains. Then: far torches should look like small stars, not a big fire; the glyph
  should glow, not a lit background.
  - **Bisect (measured):** the same views (spawn 20,-11 bearing 262, and the Hearth Alder Snowfields
    peak, 630 m, bearing 285 by the test camera override) at midnight and noon (client clock), for
    1.5.1, 1.6.0, 1.6.1, 1.7.0 and 1.8.0 injected in turn: by day all alike; at night 1.5.1 to 1.7.0
    alike, 1.8.0 not. **Introduced in 1.8.0** (`far-terrain-sky`).
  - **Cause:** (1) the far land is cut where it is wholly sky colour (60 km; the sea plane reached
    only 150 km), so from high up the strip between the sea's end and the horizon (0.6 degrees from
    630 m) showed the engine's own backdrop, its stand-in for unloaded land (light map alpha 128 to
    191, flat-topped shapes); (2) 1.8.0 drew that backdrop at night as a silhouette at 0.6 of the
    night sky, weight 0.9 or more, so it stood dark against the sky and the sea's lighter last
    stretch. From the peak (mean RGB of pixel rows): 1.8.0 a band at (7, 10, 14) over rows 234 to
    270, the sea from row 276; 1.8.1 the sky smooth down to the sea at row 258.
  - **Fix:** the sea plane reaches 2,000 km each way (`SEA_E`; its edge under 0.1 degrees below the
    horizon from 4 km up) and is not cut at the fade (it goes on in sky colour); with the far land
    drawn (`sky()` `awFar`, `stats.sky.far`) backdrop cells are the night sky itself (stars and
    all), weight 1. Telescope down: the 1.8.0 silhouette, as before. By day nothing changes (the
    pale backdrop ranges by day are the game's own, in every version since before 1.5.1). Coasts and
    land unchanged.
  - **Torches:** a torch was a forced '*' / '+' glyph in the game's samples, and the game's light
    pass blooms such a cell and its eight neighbours after dark (`gpu-light.js` `bloomCell`; the
    compositor keeps them day-bright): a 3 x 3 lit block, a bonfire. Now only lava goes there (kept:
    a lava field glowing as a block reads right). Torches go, with the same vertex shader (night
    level, distance fade, facing falloff, dither, placement) and the same depth test against the
    pass's own depth renderbuffer, into a mask of their own (RGBA8, `torchMask`), read through a
    pixel buffer and fence (`torchPoll`, no wait; a direct read cost 0.6 to 1 ms more a pass), per
    cell (`torchCells`, tested), and the compositor (`far-terrain-sky`, `awTorchInk`) draws the
    glyph over the dark cell: '*' from strength 0.5, '+' from 0.22, bullet from 0.12, dot below, warm
    (1, 0.80, 0.42), a slow flicker of two sines (at most +-11 %). Also at dusk, over the game's
    own sky. A moving camera's torches trail the land by about a frame.
  - **Measured** (Dec 11, guest, fresh profile p15, client clock at midnight, snowfields bearing
    175, old and new torch path every 30 frames by a test-only switch, about 595 passes each): 22
    torch cells (spawn bearing 30: 1); the mod's draw GPU median 0.139 -> 0.163 ms; compositor 0.94
    -> 0.93; pass CPU (the mod's draw plus the engine's readback) median 4.2 -> 4.2, mean 4.50 ->
    4.73; frame interval 33.4 both. The 1.8.0 `cubeTexture` unpack cleanup checked in the world:
    the compositor's unpack state the same before and after the sky's first build, no GL error.
    The patched shader compiled (no fallback warning). Screenshots (bisect grid, before and after,
    horizon crop, torches) in `asciiwraps-research/horizon-walls/`.
  - **Not tested:** a real high spot in the world (only the camera override; the highest ground
    within 800 m of spawn is 125 m and was not walked to), a real night (client clock only), other
    realms or window sizes, overcast nights.
- **Camera and high-density photos (11 Dec 2026, version 1.9.0):** the user wants a second tool
  that works like the telescope but separately, on its own key, with a rectangular view, and a
  button that raises the game's resolution by a chosen amount for one very pixel-dense photo.
  - **Keys:** hold F7 (the camera), Space (photo), `[` / `]` (scale 1x to 4x, default 2x, kept).
    All four are rows on the game's Controls page and rebind there. F7, `[` and `]` had no game or
    app binding; Minus and Equal (first choice) turned out to be the game's spell level keys, which
    the Controls take first, so the hint now names any camera key a world control also uses.
  - **Built as:** a camera-lab patch (`far-terrain-camera`): the camera is the telescope's own mode
    with a rectangle (four corner marks, rim colour without background) in place of the oval, so
    all far-terrain telescope paths apply; a camera key hook in camera-lab's key handler; a hold
    so the camera is not put down mid-photo. In `page.js`: the photo raises the render resolution
    ratio (always from Full) and graphics detail together by the scale, waits for far-terrain's
    loader and for a settled frame (new canvas size, 3 frames, far land and torches drawn at the
    new size), reads the composited world viewport in the compositor's `finish` (same task), and
    restores. `__asciiwrapsCameraBusy` keeps far-terrain-trial and parity out of capture frames.
    The sky shader draws stars, shooting stars and far torches in G x G super cells with the glyph
    smoothly upscaled (`awInkG`), so a photo has the screen's sky, not more and tinier stars. A
    worker encodes the PNG; a new app channel `asciiwraps:save-photo` (`src/photo-save.js`,
    preload `window.__asciiwrapsPhoto`) takes PNG bytes only, checks them and the sender, and
    writes a timestamped file in `Pictures\Asciilands` (`ASCIIWRAPS_PHOTO_DIR` from source only).
  - **Measured** (Dec 11, guest, fresh profile p17, 1769 x 1057 at dpr 1.75, GPU limits 16384):
    1x 1760 x 1050 (0.4 MB), 2x 3530 x 2110 (1.4 MB), 3x 5300 x 3170 (3.2 MB), 4x 7070 x 4220
    (5.2 MB). Time at the raised size: 24 ms, 248 to 283, 445, 791 to 968 ms; longest frame 17,
    100 to 117, 217, 367 to 409 ms; encode in the worker 37 to 611 ms. Canvas size, detail, cells
    and the busy flag restored every time; the first 4x photo grew the wasm heap once (407 to 488
    MB). HUD, region label, mask and hint are page elements and never in a photo. Night photos
    (client clock at midnight) at 1x, 2x and 4x show the same stars and torches at the same
    apparent size. The telescope (F8) is unchanged (screenshot), Space does nothing in it.
    Samples and screenshots in `asciiwraps-research/camera-tool/`.
  - **Not tested:** the Controls page rows by eye (the bindings read back right), a rebind, a GPU
    whose limits cap the scale (offline only), Half resolution or other settings as the start, a
    photo while far land is loading (the wait is offline only), other window sizes or realms, a
    real night, the packaged app's real Pictures folder (tests wrote to the scratch folder).
- **Camera split out, no longer Experimental (13 Dec 2026, version 2.0.0):** the user asked for
  far-terrain and the camera to be two mods, and for far-terrain not to be Experimental. The camera
  (patch `far-terrain-camera`, the camera part of `page.js`, `CAMERA.md`, the Controls rows and the
  kept scale) moved into the new mod `screenshot-camera` (entry 12). far-terrain lost its
  `experimental` flag and its camera; the name is now "Far terrain" (was "Telescope: far terrain"),
  and the description and details say only what a player sees (the user's rule: no versions,
  internals or figures in a manifest; they stay here and in SKY.md, BUILDINGS.md and TILES.md).
  What stays in far-terrain for photos: the sky shader's glyph cells of G x G (`awInkG`, `awT.z`,
  `awTor.z`, `torchGlyphCells`), now fed by `camGlyph(window)`, which reads the camera's
  `window.__asciiwrapsCameraGlyph` (1 when there is no camera, as in play), and `api.photo`
  (`loading`, `begin`, `ready`, `redraw`), which the camera uses if present to wait for the far
  land and torches at the raised size. `far-terrain-trial` and `far-terrain-parity` still leave out
  frames with `__asciiwrapsCameraBusy` set (now set by the camera mod only). Nothing else changed:
  with both mods on a photo is taken by the same code with the same waits as in 1.9.0. The app's
  photo channel is now tied to screenshot-camera's game code instead of far-terrain's.
  - **Existing players:** far-terrain 1.9.x updates to 2.0.0 from the mod index and loses the camera;
    the camera comes back only once the player downloads Screenshot camera from Available mods
    (index entry, `autoDownload` false). Its Controls rows keep their ids (rebinds kept) and it takes
    over the scale far-terrain kept.
  - **Evidence** (moved from the 1.x manifests; GPU medians, ms): 1.4.0 0.055 to 0.061; 1.5.0 0.076;
    1.6.1 0.112; 1.7.0 0.080; 1.8.0 sky +0.011 in the compositor; 1.8.1 torch draw 0.139 to 0.163,
    no walls at night; about 33 MB of GPU memory with the far land built. The 2.0.0 split itself:
    checked offline only (`scripts/far-terrain-tests.js`: both sides of the contract;
    `scripts/builtin-mods-tests.js`; every patch applied, alone and together, to the client
    scripts of 11 Dec 2026 from the app's cache), not in the world.
- **In freecam too (13 Dec 2026, version 2.1.0):** the user asked for the far land in the game's
  freecam as well, right whichever way the camera turns ("I assume it has free camera turn unlike
  the limited one of the telescope"). The client scripts at hand (11 Dec 2026, 09:51, the app's
  cache) have no "freecam" by name; the free camera there is camera-lab's mode 2 (moves with WASD,
  PgUp/PgDn, turns all the way round, tilts, zooms). camera-lab sets `window.akCameraInspect` for
  every camera mode and shows the telescope's mask only in mode 1, so **freecam = akCameraInspect
  with the mask hidden** (`viewKind`, pure). In freecam far-terrain draws with the same rules
  (nothing in play; nothing sent to the server changes); `far-terrain-trial` and
  `far-terrain-parity` treat it as the telescope (one added line each, before the mask check).
  - **Any direction, anywhere:** the telescope's camera model assumed the telescope's limits:
    model rows only below 80 degrees of pitch, the sky clamped to 85, and the eye K m back from the
    player's pose. For freecam the eye is looked for (`calibrateFree`): from the pose or the free
    camera's own position (camera values 2, 3), K 0 to 247, the one that puts the most of the
    engine's own terrain points back on the ground wins, and only at 60 % or better is anything
    drawn (checked again every 3 s, as the camera flies; every 1 s until it holds). Model rows go
    to 89.5 degrees in freecam (the telescope keeps 80); the sky to 89.5 (no change under 85). The
    sector culling (`bandSpans`, now pure) already wrapped all the way round. Nothing drawn is
    thinner or coarser.
  - **Evidence:** offline only: `scripts/far-terrain-tests.js` sweeps every 15 degrees of yaw,
    pitch -89 to 89 and four positions up to 6.6 km out (ground points round-trip through the rows
    and back), every 5 degrees of bearing for the sectors, and the sky's ray and projection for
    every 30 degrees of yaw and pitch to 89; patches applied to the 11 Dec 2026 client. Freecam's own
    limits and whether `readCameraPoseSafe` follows it are not in the scripts.
    Not yet measured in the world.

### 12. Screenshot camera (an addition, not a fix)
- **Now (version 1.2.0):** `screenshot-camera` ("Screenshot camera"; type Interface, Experimental,
  on by default, off key `screenshotCamera`). far-terrain 1.9.0's camera as its own mod (details
  and figures in `builtin-mods/screenshot-camera/CAMERA.md`): hold F7 for the telescope's view with
  four corner marks; Space takes a photo at 1x to 4x the screen's glyph density and pixels (`[` and
  `]`, default 2x, capped by the GPU), saved by the app to `Pictures\Asciilands`. It needs no other
  mod: without far-terrain a photo is the game's own world at the raised density.
- **Built as:** `screenshot-camera-view` on camera-lab.js (far-terrain 1.9.0's nine
  `far-terrain-camera` edits with this mod's off key), `page.js` (the camera part of far-terrain's
  1.9.0 page script, unchanged but for the contract), and a new patch `screenshot-camera-checks` on
  gpu-renderer.js: while a photo is taken (`__asciiwrapsCameraBusy`) its frames feed the
  slow-readback guard nothing, a running trial is set aside, no misdraw check starts, and one a
  photo fell in (`__asciiwrapsCameraShots` changed) is dropped; far-terrain's trial and parity
  patches did this only with far-terrain on. Its edits have their own anchors next to
  far-terrain's (no find text in another patch's replacement). The contract with far-terrain is in
  CAMERA.md (With far-terrain); each side reads the other only if present.
- **Index and release:** an index mod with `autoDownload` false like far-terrain, left out of the
  release zip (`scripts/build.js` `INDEX_ONLY`), seeded when run from source.
- **Evidence:** measured in the world as far-terrain 1.9.0's camera (above, and CAMERA.md). As its
  own mod: not yet measured in the world.
- **F7 toggles, zoom, telescope and freecam (13 Dec 2026, version 1.1.0):** the user asked for F7
  to toggle the camera, for - and = to zoom it, overriding whatever else is bound to them while the
  camera is up, and for the telescope's overlay to go when the camera is up ("the game added
  freecam").
  - **Toggle:** the Controls row keeps its id (`asciiwrapsCamera`, now "Camera (on/off; screenshot
    camera)") and calls `camera()` once a press. From play it is the telescope's mode with the
    corner marks (as 1.0.0); from the telescope the oval is redrawn as the corner marks (letting go
    of F8 leaves the camera up); from the free camera (camera-lab mode 2) the key list and HUD are
    hidden and it stays free. F7 again: back to play, or to the free camera as it was. Esc, Tab,
    blur, a crossing, the menu and a combat down still put it away (`reset()`, which waits for a
    photo as before).
  - **Zoom:** two new context rows, `asciiwrapsCameraZoomIn` (=, also Shift+= and Num +) and
    `asciiwrapsCameraZoomOut` (-, also Num -), 1.25x a press on its own grid (1x always on the way),
    0.25x to 4x: the engine's photo zoom scale (`AK_SetPhotoZoomScale`, the free camera's wheel
    zoom). In the telescope's mode it is put back by the next change of mode (natively, as the
    telescope's zoom); in the free camera it is that camera's own zoom and stays.
  - **Keys override:** the key hook in camera-lab.js moved to just after Esc and Tab (before F8,
    F9, F10 and the free camera's keys), and with the camera up the app's preload (`src/preload.js`
    job 5) keeps the camera's keys (`data-asciiwraps-camera-keys`, set by page.js only while the
    camera is up) from every script of the game's, the world controls included, and hands them to
    page.js (`asciiwraps-camera-key`). The game's Controls run before camera-lab.js (the F7 row's
    hold worked in the telescope's mode, where camera-lab stops every key), so the hook alone could
    not override a world control.
  - **Freecam:** camera-lab mode 2 (F9). Checked in the live client of 13 Dec 2026 (build
    4b156bd0c5b3, downloaded from asciilands.io/play/): everyone gets it with Options > Gameplay >
    "Free camera on F9" (off by default), on a 12 m leash (`AK_SetPhotoTether`), not indoors, ending
    when the player is hurt; debug accounts get it untethered. It is the same mode the camera and far
    terrain detect. Every bundled patch applies to that build (builtin-mods-tests with
    ASCIIWRAPS_CLIENT_DIR: 65 passed); the only failures are lake-render-cache's two engine checks,
    because the live index.wasm (sha256 c0139aa1...) is another build than the mod's (569864e7...).
    The mod then leaves the engine as the game sent it, so Optimization Mod #24 did nothing on this
    build until 1.2.2 redid it for the new engine (see 14 below).
  - **Evidence:** offline only: `scripts/far-terrain-tests.js` (zoom steps and limits, the key
    actions up and down, the patch's shape, the preload gate) and a stub-DOM run of the patched
    camera-lab.js of 11 Dec 2026 with page.js (toggle from play, the telescope and the free camera;
    zoom; keys kept from a world control with the Controls before or after camera-lab; Esc, blur,
    off). Not yet measured in the world.
- **F7 held again, no zoom in freecam (13 Dec 2026, version 1.2.0):** the user asked: "Make it so
  you have to hold f7 for the camera again and remove the zoom in/out feature if the freecam is
  active". The camera row (`asciiwrapsCamera`, "Camera (hold; screenshot camera)" again) brings the
  camera up on F7 down and puts it away on F7 up, in play, the telescope and the free camera; the
  patched key-up listener in camera-lab.js also puts it away on the release (in 4b156bd0c5b3
  action-bindings.js loads before camera-lab.js, so the Controls row usually sees it first; the
  second call does nothing). A release during a photo waits for it (20 s at most; in the free camera
  `hold(false)` finishes it). In the free camera the zoom keys are not the camera's
  (`camKeyAction` and `camOverride` leave them out, so the preload gate does not list them) and
  `zoom()` does nothing there: no `AK_SetPhotoZoomScale`; the free camera keeps its own wheel and
  numpad zoom. In play and the telescope the zoom is as in 1.1.0.
  - **Evidence:** offline only: `scripts/far-terrain-tests.js` and the stub-DOM run (41 steps, with
    the Controls before and after camera-lab) on the 11 Dec 2026 client and on 4b156bd0c5b3 (public
    free camera); every bundled patch applies to both. Not yet measured in the world.

### 13. The game's public API for every mod (13 Dec 2026)

(Address corrected in 15 below.) Any script mod, signed or not, may GET `https://asciilands.io/api/v1/public/...` through
`asciiwraps.net.fetch` (src/public-api.js, routed by src/mod-broker.js). Nothing else on the game's
site, and nothing else at all for unsigned mods. Answers are shared by all mods through a 15 s cache
(by full URL; requests on their way are shared too), and each mod may send 3 requests that miss the
cache in any 5 s. GET only, no body, no cookies or game session, 2 MB answers, no redirects; paths
with `..`, a backslash or an encoded `/`, `\` or `.` are refused. Tests:
scripts/public-api-tests.js (8). Guide for mod makers: docs/mod-creators.md.

### 15. The game's public API: the right address, and gentler on the game (13 Dec 2026)

Mods couldn't actually read the game's public API: 13 above pointed them at
`asciilands.io/api/v1/public/...`, which the game's site answers with "not found". Now:

- Mods use the real address, one host per region: `https://api.asciilands.io/v1/public/...`
  (Europe), `api-na.asciilands.io` (North America) and `api-ap.asciilands.io` (Asia Pacific). The
  old address is refused with an error that names the new one.
- All your mods together stay under the game's own request limit, so a busy mod can't get you
  slowed down by the game: at most 8 requests every 10 seconds and 25 a minute, on top of each
  mod's own 3 every 5 seconds.
- If the game says "too many requests", mods wait 10 seconds before asking that region again.
- Answers are shared between mods for up to a minute (as long as the game says they stay
  current), so fewer requests go out.
- The rest of the game's servers stays closed to mods, Verified ones included.

Details: docs/script-mod-format.md (The game's public API); src/public-api.js. Tests:
scripts/public-api-tests.js (14), scripts/scriptmod-tests.js.

### 14. Lake view render cache: carried over to the engine of 13 Dec 2026 (`lake-render-cache` 1.2.2)

Optimization Mod #24 (the design is in the header comment of
`builtin-mods/lake-render-cache/page.js`) changes index.wasm as it loads, but only one build, checked by
its SHA-256. 1.2.1 was written for the engine of 8 to 10 Dec 2026 (sha256 569864e7..., 986498 bytes);
the live client of 13 Dec 2026 (build 4b156bd0c5b3) has another (sha256 c0139aa1..., 988091 bytes), so
the mod left it alone. 1.2.2 takes the new build only; the old one, and any other, is left as the game
sent it.

- **How the values were found:** the old engine was recovered from the app's Electron cache
  (`%APPDATA%/Asciilands Desktop/Cache/Cache_Data`, brotli bodies; four entries dated 8 to 10 Dec with
  sha256 569864e7...) and diffed with the new one by a small wasm parser and disassembler written for
  this (offline; the engine was never run outside the tests' stub imports). Findings:
  - Same 39 imports (names and types; `a.D` the HUD import 29, `a.l` the mesh pass), same table (237
    entries; 129 and 131 the same functions), the render function's type 33 unchanged. Two functions
    were added (1011 now), and a few indices below 200 and above 560 moved; none the mod uses.
  - Starting from the table and from the render (276), frame (277), terrain query (285),
    screen-to-world (106), memcmp (97), malloc (export `Q`, 48) and free (`P`, 40) functions, 539
    functions were paired through their calls. All 539 have the same instructions, locals and struct
    offsets as before; the only differences are call indices and absolute addresses, each exactly 32
    higher. The data section has 32 new bytes before address 194576 and is otherwise the same, shifted
    by 32 (the 28 pointers in it 32 higher too); the stack starts 32 higher.
  - So: the call sites moved with the code section (14 bytes later): terrain queries 175114, 185096 to
    **175128, 185110**; the narrow render 203479 to **203493** (still `call 285` and `call 276`).
    `functions` 1009 to **1011**. Every address in `A` is **32 higher** (lake 1370784, narrow 1370785,
    needFull 1370786, cellBox 1370788, mask 1370820, sunShading 1269448, gpuTerrain 1368892, reflecting
    1368820, scissor 211632 to 211652, mainRenderer 1369064); each was also found in the same functions
    as before (needFull and mask in 177 and 277, mainRenderer in 277 and 452, ...). Unchanged:
    render, renderType, terrainQuery, memcmp, unproject, hudImport, imports, malloc/free names, the
    renderer offsets (rW, rH, rSamples, rDepthFlag, rWater), PLANES, ENGINE_KEY_AT, ENGINE_KEY,
    GENERATION_AT, the callback indices 129 and 131. Nothing was left off.
- **The write claim** ("a terrain query writes the sample buffer and nothing else", measured in the
  world on the old build): rechecked offline only. The query and everything it can reach (directly,
  and through the table, all of whose entries were paired) has the same instructions, with every
  address 32 higher and the same data there. Not checked in the world on this build.
- **Tests** (scripts/builtin-mods-tests.js, now for the new build): with ASCIIWRAPS_CLIENT_DIR at the
  downloaded live client, the changed engine is the game's but for the three calls, one function and
  four exports, validates, runs the gate, and its memcmp works; the map agrees with the engine's own
  screen-to-world function. The model-based tests (camera still and moving) pass unchanged but for the
  new addresses.
- **Evidence:** offline only for this build. Not yet measured in the world: neither the speed-up, the
  verify mode (0 mismatches on the old build), nor the moving-camera approximation.

## Checked and dropped

- **Turning water reflections off automatically when no water is nearby.** The game's engine
  already does this: before the reflection pass it scans for underwater samples and skips the
  pass when there are none (verified in the decompiled engine). A mod would save almost nothing on
  land. The game also reapplies the Water reflections setting every 100 ms from `scene-effects.js`,
  so any future change here should go through that line rather than call the engine directly.
- **A smaller effect overlay** (lowering its 1920×1200 cap). Fix 3 removes most of the redraws
  instead, without lowering the overlay's quality; a smaller overlay would also break the pixel
  rule.
- **Character texture slots that only grow.** The slots are only a few KB; the real cost was the
  uploads (fix 4, now done by the game itself).

---

## Settings mods that draw fewer pixels (not fixes)

These two change how much is drawn rather than how fast the same picture is drawn, so under the
pixel rule they are not optimizations. They are kept as bundled mods and are on by default like the
others; a player who wants every pixel turns them off in Configure.

### Presets keep glyph density (`preset-density`, formerly fix 1)
- **Draws fewer pixels:** it keeps glyph density at 1 for
  High and Ultra, so the world is drawn with fewer, larger cells than the player's preset asks for.
- **Built as:** `preset-density` ("Presets keep glyph density"). One edit to the Quality preset's
  change handler in `scene-effects.js`: a preset never *raises* Glyph density; when its density is
  above the current one, the density select is left alone. Everything else the preset sets still
  applies, a preset that keeps or lowers density does what the game does, and a Fine or Finest
  density picked by hand is never changed. **Left out:** the grid readout under Glyph density, and a
  separate menu toggle (the mod itself is the switch).
- **Problem:** the High and Ultra presets (`browserlands/scene-effects.js`, `QUALITY`) also set Glyph
  density to 1.5 and 2. The engine draws every cell on the CPU, and the number of cells grows with
  density (`Resize` and `akSnapCell` in `play.html`). With glyph snap on, which is the default:

  | Screen | Medium (1) | High (1.5) | Ultra (2) |
  | --- | --- | --- | --- |
  | 1080p | 192×108 | 320×180 (2.78×) | 320×180 (2.78×, same as High) |
  | 1440p | 213×120 | 320×180 (2.25×) | 426×240 (4.0×) |
  | 4K | 213×120 | 320×180 (2.25×) | 384×216 (3.25×) |

  Players choosing "High" for nicer lighting and water also triple the engine's per-cell work,
  without knowing it. Low and Medium both use density 1, so dropping from Medium to Low saves almost
  no CPU.
- **Proposed fix:**
  - A Performance menu toggle, "Presets keep standard glyph density", **on by default**. With it on,
    the presets keep everything else (lights, shadows, water detail, effect frame rate) but leave
    density at 1. Glyph density stays a setting of its own, so it can still be raised by hand.
  - Under the Glyph density setting, show the real grid ("320×180 cells, 2.8× Medium").
- **Why it helps:**
  - Everything that runs once per sample or per cell scales with the grid: clearing the sample
    buffer, terrain rasterising, water fitting, the light map, the sample upload and the mesh
    readback copy.
  - The readback copy loop alone took 0.40 / 0.85 / 1.08 ms a frame in Node at density 1 / 1.5 / 2.
  - Native render time at Medium on the RTX 3070 PC is 1.3–4.6 ms (CHANGES.md), so High/Ultra
    likely cost 2–3× that. Weak CPUs feel this most.
- **Size:** small (one edit to `QUALITY` behind a runtime switch, plus one label).
- **Evidence:**
  - Presets and grid sizes: verified in live code.
  - CPU scaling: estimate.
  - Readback loop: measured (Node).

### Half resolution where it pays off (`auto-half-resolution`, formerly fix 2)
- **Draws fewer pixels:** it chooses Half resolution for
  players who never picked one, so the world is drawn with about a quarter to a third of the
  pixels.
- **Built as:** `auto-half-resolution` ("Half resolution where it pays off"). In
  `render-resolution.js` `ratio()`: while no `browserlands.canvasScale` key exists, the game's own Half
  step is used when the buffer is taller than 1600 px or the game's own WebGL context (`ak_ctx`, no
  second context) reports an integrated GPU (`UNMASKED_RENDERER_WEBGL`: Intel HD/UHD/Iris, Radeon(TM)
  Graphics, Radeon Vega Graphics, Adreno; Intel Arc A/B, Radeon RX/Pro/R9/VII and NVIDIA are ruled
out; an unknown name counts as not integrated). The 6 px case
  is the game's own check. The key is never written, the rule is worked out again each load and
  resize, and the `scale` value the game's /fpsreport reads stays the stored one. In `game-menu.js`
  the Resolution box shows Half while it applies, so picking Full stores the player's choice in one step.
- **Problem:** the world is drawn into a scene texture at full drawing-buffer size, then composited
  at full size again. On 4K/high-DPI screens and integrated GPUs, that fill rate is the limit. The
  game has a fix (Resolution: Half, `browserlands.canvasScale`), but it is off by default. The
  developer's own comment gives 40 fps at Full and 55–72 fps at Half in Firefox at 4K.
- **Proposed fix:** if the player has never picked a Resolution, use Half when the drawing buffer is
  taller than 1600 px, or when the GPU is an integrated one. Skip this when the cell is already
  6 px (the smallest font), because Half does nothing there. A player's own choice always wins.
- **Why it helps:** about 64–75% fewer pixels in both full-screen passes. It doesn't change the cell
  grid, so it saves GPU time only, not CPU time.
- **Size:** small (`browserlands/render-resolution.js`).
- **Evidence:** verified in live code; the gain is the developer's own figure.

## Developer mode, device signing, mod storage and more state (13 Dec 2026)

Not an optimization: launcher and script mod changes, listed here while they are new. Not tried in
the running app yet (tests and a launcher preview only).

- **Developer mode** (`developerMode` in settings.json, off by default): a switch at the top right of
  Recommended settings, on its title line. Turning it on asks first and says what it unlocks.
- **This PC's signing key** (`src/device-key.js`): an Ed25519 pair made on the first start in
  `userData\device-signing-key.json`, the private half encrypted with `safeStorage` (plain PEM with a
  log note where that is not available). With Developer mode on, Configure ends with a
  **Developer** panel: **Copy signing key** (a warning dialog listing the risks, Cancel by default;
  the main process copies a PKCS#8 PEM to the clipboard, the key never reaches the launcher page)
  and **Make a new key** (asks; every mod signed with the old key stops), beside a "Never share this
  key" caution with the risks.
- **Trust:** `scriptmod-format.js` reports which key verified (`signer`: `official` or `device`).
  `scriptmods.js` reads installed mods with the device key too, but a device-signed mod runs only
  while Developer mode is on (otherwise it is off, with the reason); it then gets what a Verified mod
  gets and shows **Signed on this device**. Bundled seeding, `mod-folder.js installFromIndex` and
  `mod-index.js stagePackage` accept only the official key; the index never counts a device-signed
  copy as Verified, and the shipped approval of bundled and index mods is official-only. Approvals
  record `approvedSigner`, so a change of signer has to be approved again. `npm run sign-mod` with a
  device key says "a device key, not the official one".
- **Per-mod storage** (`src/mod-storage.js`, `asciiwraps.storage`, also in the worker): every mod
  that runs, signed or not, through the broker's checks (`asciimod:storage`). JSON values, keys up to
  128 characters, 256 KB per mod, writes coalesced to once a second per mod and flushed at quit, in
  `userData\mod-storage\<id>.json`. Kept when a mod is switched off or updated, deleted with it.
- **More read-only state** (`asciiwraps.state`): `worldTime` and `dayPeriod` (the game's
  `#zone-clock`), `camera` (`play`/`telescope`/`freecam`, from `window.akCameraInspect` and
  `#camera-telescope-mask`), `indoors` (the game's interior view, `BrowserlandsInterior.state().active`;
  false when the player has the interior view off), `menuOpen` (`body.game-menu-open`) and
  `viewport`. The camera and indoors are written by `position-reader.js` to `data-asciiwraps-view`.
  Checked against the live client of 13 Dec 2026 (build 4b156bd0c5b3). Left out: health, inventory
  and other stats.
- **Tests:** `scripts/device-signing-tests.js` (in `npm run check`).

## /fpsreport names Asciiwraps (13 Dec 2026)

Not an optimization. The report a player sends with `/fpsreport` now says it came from Asciiwraps:
its `ua` field is the browser's user agent followed by ` Asciiwraps/<app version>` (or just
` Asciiwraps` without a version). Nothing else in the report, and nothing else the app sends,
changes; `navigator.userAgent` itself is left as it is. Details: CHANGES.md,
[The /fpsreport user agent](CHANGES.md#the-fpsreport-user-agent).

- **Mod:** `builtin-mods/asciiwraps-report` 1.0.0, one patch ("fps-report-ua") on
  `browserlands/render-telemetry.js`, find text `      gpu: rawGpu(), ua: navigator.userAgent,`
  (once in `fpsReport()`, client build 4b156bd0c5b3; it does not meet gc-savings' patches on the
  same file). The version is `window.__asciiwrapsVersion`, a read-only string the game window's
  preload puts on the game page from the app's version (`--asciiwraps-version=`, src/main.js).
- **A new kind of bundled mod, "system":** manifest `"system": true` (format 2 only;
  docs/script-mod-format.md, System mods). Honoured only for a bundled mod signed with the official
  key whose installed copy is exactly the bundled one; anything else claiming it (signed on this
  PC, unsigned, from the index or a file) is an ordinary mod. A system mod is left out of the
  launcher's mod list, Configure's counts, Browse and Logs; is always on without an approval
  question; `setModEnabled` and `removeMod` refuse it; a deleted or changed folder is put back at
  the next start; the mod index never removes, replaces or lists it (`build-index.js` leaves it
  out); it ships in the release with the Game Optimization mods (`build.js`). Its patch does not
  depend on **Mods > Enable mods**: no mod patch does (that switch covers themes and asset
  overrides).
- **Evidence:** the patch was applied to the live client in the tests (found once, the script still
  parses with every bundled patch, and the patched `ua` reads "… Asciiwraps/1.3.0" with a version
  and "… Asciiwraps" without). Not tried in the running game: no `/fpsreport` was sent.
- **Tests:** `scripts/builtin-mods-tests.js` (system mods part, and the live-client test with
  `ASCIIWRAPS_CLIENT_DIR`).

## Loader updates (13 Dec 2026)

Not an optimization. The released app now tells the player when a newer loader is out on its
channel and can update itself: the home screen shows **This loader is out of date: <current> →
<new>.** with an **Update** button. Nothing is downloaded or replaced until the player presses it.
Details: CHANGES.md, [Loader updates](CHANGES.md#loader-updates), and
[docs/loader-updates.md](docs/loader-updates.md).

- **Code:** `src/loader-update.js` (the signed list `index/loader.json`, label
  `asciiwraps-loader-v1`; the check at launch; the download, its checks and unpacking) and
  `src/loader-update-helper.js` (the swap after the app has quit, run by the staged new exe as
  Node, with rollback); `src/main.js` (the check in the background, the `updateLoader` and
  `openLoaderDownloadPage` launcher calls), the home screen in `src/launcher/`.
- **Channel:** `package.json` now has `"asciiwrapsChannel": "experimental"`; without it, 1.x counts
  as experimental and anything else as stable, so 1.x and 2.x never update into each other.
- **Publishing:** `npm run build-loader-index -- --channel experimental --zip dist\Asciilands-Desktop-<version>-win-x64.zip`,
  then push `index/` to `modloader` (docs/loader-updates.md, Publishing an update). The first
  `index/loader.json` lists experimental 1.3.0 and stable 2.2.1 (the current releases).
- **Evidence:** the tests swap fake app folders in a temporary folder (success, a new exe that fails
  to start and is rolled back, a file in the way, an app that does not close) and run the app's
  side end to end with a mocked fetch and spawn; the real 1.3.0 release zip unpacks and checks
  with the same code. **Not tried:** a real update of a real install (there is no newer release
  yet), so the RunAsNode probe, the wait for the real app's exit and the real exe's marker are
  untested on a real install.
- **Tests:** `scripts/loader-update-tests.js` (in `npm run check`).
