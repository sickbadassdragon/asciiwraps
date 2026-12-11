# Developer note: what is left to optimize

Most of the patches that can be made from outside the game, and that have a measurable effect, are
now in (see [PATCHES.md](PATCHES.md) and [MEASUREMENTS.md](MEASUREMENTS.md)). What remains is mostly
inside the game's engine, and that cannot be patched in a way that survives the game's updates.

## Why the engine is out of reach

Every patch here is a small text edit to one of the game's JavaScript files, found by its exact
text. When the game changes that text, the patch is skipped and the game's own code runs, so an
update can cost a patch but never break the game.

The engine is different. It is a compiled WebAssembly file (`index.wasm`): it has no readable text
to search for, only numbered functions whose numbers and contents change with every build. A patch
to it would have to be redone by hand for each update, and a patch that no longer fits could not
be detected safely. So the engine's work can only be made faster in the engine's own source.

## Where a frame's time goes

Measured on 2026-12-10 with all 27 patches on, walking through a town of about 7,400 structures
(60 seconds of CPU profile; 2134x1131, preset medium, GPU renderer on). The shares are of the main
thread's time, which the game used almost completely.

| # | Where | Share | Can a patch here reach it? |
| --- | --- | --- | --- |
| 1 | The engine (WebAssembly): drawing the world, fitting the characters, lighting | 35% | No |
| 2 | Waiting for the graphics card to return the mesh pass (`readPixels` in `gpu-renderer.js`) | 27% | Only by showing terrain and buildings a frame late. `readback-async` does that; it is off by default. |
| 3 | The browser itself: compositing, memory management, timers | 9% | Hardly |
| 4 | Preparing and uploading the frame's data for the graphics card (`gpu-renderer.js`, texture uploads) | 7% | No. It is the real data for the frame. |
| 5 | All the rest of the game's scripts together: HUD, effects, signs, sailing, menus | 19% | Partly. No single file is over 3%; the larger ones are already patched. |
| | Idle: the main thread waiting for the next frame | 3% | |
| | **Total** | **100%** | |

Items 1, 2 and 4 are the engine and its graphics-card pass: 69% of the frame. For item 2 there is
now an optional patch, described below. Item 5 is where
the patches work, and what is left of it is many small pieces.

## The optional read-back patch

`readback-async` (started with `--async-readback`, see [PATCHES.md](PATCHES.md))
reads the mesh pass into a buffer without waiting and gives the engine the pass before. Measured
on the game's test server it took about 1.5 to 1.9 ms off each frame while the camera turned. It
stays off by default for two reasons: the rendered picture of the world is always one frame
behind, and to refresh the picture after a stop it turns the camera by 0.002 degrees, which was not
tried against mouse look. The higher frame rate could make up for the late frame, but that should
be tested on a low-end device first.
The engine could do the same without either cost, because it knows which frame a result belongs
to.

## What could still be done here

Indoors, with a view that blacks out the outside, the mask is painted again on every frame the
view moves: about 165 to 205 ms of every second while walking in a hall, after the room cache.
The engine places every corner of the room on screen with perspective, rounded to a mask cell, so
corners off screen cannot be worked out without asking it. Keeping the room's corner positions in
the world between frames, so that only the screen positions are asked again, was not tried.

Small gains, each around 1% or less on the machine measured:

- The compass's exit markers are rebuilt every frame when "HUD details" is on (off by default).
- Several callers still copy the whole game state to read one field.
- The interface's timers redraw parts of it several times a second during play.

Two things were not measured and may hold more:

- **Slow machines.** Player reports from integrated graphics show long stalls that the reports do
  not attribute to any script. Finding them needs a profile taken on such a machine.
- **Crowds.** No other players were in view in any measurement, so costs that grow with players
  nearby (network messages, poses, combat) are not known.

## What would help most, in the engine

- Return the mesh pass's result without a blocking read, for example by letting the engine use it
  one frame later by design.
- Move the lighting pass, which runs in the engine on the main thread, to the graphics card or a
  worker.
