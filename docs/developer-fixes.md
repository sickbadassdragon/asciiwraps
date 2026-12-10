# Proposed performance fixes for Asciilands (developer-side)

These are performance fixes that need the game's own source: the engine (C++ built to `index.wasm`)
or design choices only the developer can make. They come from reading the public client served on
9 Dec 2026, its decompiled engine, and the open-source Asciicker engine it is based on. Two
separate reviews then cross-checked each item.

Nothing here was measured inside the game. "Node" figures are offline timings of the same
algorithms, and are upper bounds for the WebAssembly build.

Related lists, so nothing is repeated here:
- [CHANGES.md](../CHANGES.md): what asciiwraps already patches, and its "Found but not changed"
  list (the async `readPixels`, HUD setters, structure reapply, and others).
- [CHANGES.md, Experimental optimizations](../CHANGES.md#experimental-optimizations): client-side fixes asciiwraps makes
  itself. Some of them would be simpler, and help every player, if done in the game.

---

## Big fixes

### 1. Water noise at sea
- **Problem:**
  - Water cells get their shimmer from Perlin noise. It is computed on the CPU for every water cell,
    every frame, inlined in the cell-resolve code (`$f198` in the decompiled build).
  - The octave count comes from the Water setting: 1 on Low, 2 on Medium, 4 on High/Ultra
    (`AK_SetWaterDetail`).
  - Water cells stay on the CPU even with the GPU glyph pass, so this cost doesn't move to the GPU.
- **Proposed fix:** one of these, cheapest first:
  - Evaluate the noise once per 2×2 cells, or at a lower rate, and interpolate.
  - Cache a tiling noise texture and scroll it.
  - Compute the shimmer in the glyph shader, from the cell's world position and time.
- **Why it helps:**
  - Measured in Node: 57 / 110 / 255 ns per call at 1 / 2 / 4 octaves.
  - With a screen full of water at High/Ultra cell counts, that is up to about 6 ms a frame at
    2 octaves and 15–21 ms at 4 (WebAssembly is perhaps 2–3× faster).
  - Sailing, coasts and lakes are exactly where players see drops.
- **Size/difficulty:** medium (the shader option is the most work, and gives the most gain).

### 2. The reflection pass repeats the GPU round trip near water
- **Problem:**
  - Near water, the reflection pass goes through the GPU mesh pass a second time
    (`browserlands/gpu-renderer.js` `pass()`, the `refl` branches). That means a second upload of the
    whole sample buffer, a second blocking `readPixels`, and a second per-sample copy back into
    engine memory, every frame.
  - The engine already skips the reflection pass when no water is on screen, which is good. This is
    about the frames where water is on screen.
  - It adds to the readback item in CHANGES.md "Found but not changed"; it doesn't repeat it.
- **Proposed fix:** one of these:
  - Draw reflected meshes in the same GPU pass as the main view, as a second viewport into the
    same render target, with one readback.
  - Use a cheaper reflection: reuse the main pass's samples mirrored, at lower detail.
- **Why it helps:** it halves the mesh-pass cost near water on discrete GPUs: one stall instead of
  two, and one 0.4–1.1 ms copy instead of two.
- **Size/difficulty:** medium.

---

## Smaller but good to have

### 3. Upload the sample buffer once, not twice
- **Problem:** each frame the mesh pass uploads the whole sample buffer to its own hidden WebGL2
  context. The GPU glyph pass (`browserlands/gpu-glyphs.js` `uploadSamples`) then uploads a sample
  buffer again, to the main context.
- **Proposed fix:** run the mesh pass in the main WebGL context, so both passes share one texture.
  This also allows a later async readback.
- **Why it helps:** one fewer large upload per frame, and it grows with Glyph density.
- **Size/difficulty:** medium.

### 4. A change flag for character draws
- **Problem:** the engine gives `character-renderer.js` the full art and mask of every visible
  character every frame. The renderer can't tell whether anything changed, so it uploads both
  every frame and rebuilds the mask in JavaScript.
- **Proposed fix:** add a version counter per character draw record (bumped when the sprite, frame or
  tint changes), and have the engine give the mask as one byte per pixel.
- **Why it helps:** most characters don't change their frame every display frame, and uploads
  scale with players on screen. A client mod can only approximate this with checksums.
- **Size/difficulty:** small.

### 5. Sun-shadow time budget on High/Ultra
- **Problem:** `AK_UpdateSunShadows` is given a per-frame budget of 0.8 / 1.2 / 1.6 / 2 ms by preset
  (`scene-effects.js`). If the engine uses the full budget, High/Ultra spend up to 2 ms a frame
  here.
- **Proposed fix:** measure first. If shadows converge, spend the budget only while the sun or
  the camera moves, or spread the work over more frames.
- **Why it helps:** a possible 1–2 ms a frame on High/Ultra. This is unconfirmed: the engine side
  wasn't read.
- **Size/difficulty:** small, after measuring.

### 6. Push environment settings only when they change
- **Problem:** every 100 ms, `scene-effects.js` re-sends every environment setting to the engine:
  water reflections, water detail, fog and others. It costs little, but it overwrites any outside
  change within 100 ms. Mods that want to adjust a setting for performance have to patch that code
  instead of calling the engine.
- **Proposed fix:** remember the last value sent, and call the engine only when it changes.
- **Why it helps:** fewer engine calls, and an easier time for performance mods and future
  automatic quality features.
- **Size/difficulty:** small.

### 7. A SIMD build for the hottest loops
- **Problem:** the live build has no WebAssembly SIMD (0 `v128` instructions). The flag alone does
  little for this branchy code. Hand-written SIMD loops for the sample-buffer clear, water and the
  light map would help, but they need `-msimd128`. Every current browser supports it, Safari since
  16.4.
- **Proposed fix:** build with `-msimd128`, then write `wasm_simd128.h` loops for the 2–3 loops
  that run per sample.
- **Why it helps:** these loops scale with cell count, which is 2–4× higher on High/Ultra.
- **Size/difficulty:** medium to large; the flag itself is one line.

---

## Checked, not needed

These looked worth fixing in the upstream Asciicker code, but the live build already handles them:

- **Rasterizer edge functions:** the live rasterizers (`$f439` terrain, `$f463` meshes) already step
  them by addition per pixel.
- **Integer divides in the cell resolve:** 746 of 995 divides are by constants (all 63 by 255 or
  400), which browsers turn into multiply-shift.
- **8-corner culling in double:** the live culling is branch-free and cheap.
- **Float/double conversions** (about 1,200 in the wasm): no measurable cost on this path.
- **`qsort` for sprites** and **initial memory size:** negligible per frame.
- **Skipping reflections when no water is on screen:** already done by the engine.
