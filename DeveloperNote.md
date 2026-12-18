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

Measured on 2026-12-10 with all 27 patches of that time on, walking through a town of about 7,400 structures
(60 seconds of CPU profile; 2134x1131, preset medium, GPU renderer on). The shares are of the main
thread's time, which the game used almost completely.

| # | Where | Share | Can a patch here reach it? |
| --- | --- | --- | --- |
| 1 | The engine (WebAssembly): drawing the world, fitting the characters, lighting | 35% | No |
| 2 | Waiting for the graphics card to return the mesh pass (`readPixels` in `gpu-renderer.js`) | 27% | Only by showing terrain and buildings a frame late. The game now offers that itself as its Async readback setting (Settings > Video, off by default), so the app's `readback-async` was retired. |
| 3 | The browser itself: compositing, memory management, timers | 9% | Hardly |
| 4 | Preparing and uploading the frame's data for the graphics card (`gpu-renderer.js`, texture uploads) | 7% | No. It is the real data for the frame. |
| 5 | All the rest of the game's scripts together: HUD, effects, signs, sailing, menus | 19% | Partly. No single file is over 3%; the larger ones are already patched. |
| | Idle: the main thread waiting for the next frame | 3% | |
| | **Total** | **100%** | |

Items 1, 2 and 4 are the engine and its graphics-card pass: 69% of the frame. For item 2 the game now
has its own optional async readback, described below. Item 5 is where
the patches work, and what is left of it is many small pieces.

## Async readback, now in the game

The app's `readback-async` patch (it was started with `--async-readback`) read the mesh pass
into a buffer without waiting and gave the engine the pass before. Measured on the game's test
server it took about 1.5 to 1.9 ms off each frame while the camera turned. As of client build
`98d0a34ba3ac` (17 Dec 2026) the game does this itself, built on that patch's idea and
measurements: the **Async readback** setting under Settings > Video, off by default. A late result
makes the engine draw the pass again, so a view that stops settles on the current frame without
the patch's camera nudge. The picture of the world is still one frame behind while the view
moves. The patch was retired (see [PATCHES.md](PATCHES.md)).
The engine could do the same without the late frame, because it knows which frame a result
belongs to.

## What could still be done here

Indoors, with a view that blacks out the outside, the mask is painted again on every frame the
view moves: about 155 ms of every second while walking in a hall, with the room cache and the
kept room geometry. The engine places every corner of the room on screen with perspective, rounded
to a mask cell, so corners off screen cannot be worked out without asking it. What is left is
those engine calls, drawing the shapes and reading the mask back.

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

## Found by reading the engine

These come from decompiling `index.wasm` of the build served on 2026-12-10 (986,498 bytes) and
from CPU profiles of walking indoors in a town of 7,447 structures at about 65 fps. Function
numbers are that build's and will change. Nothing here is patched; it is for whoever has the
engine's source. Times are per second of play on the machine the profiles came from.

### A bug: the game can freeze when you leave a server and join again

Leaving a server and joining again without restarting sometimes freezes the whole page for good.
It is an endless loop in the engine, recorded twice with the same stack, four seconds apart:

```
function 345   unlink an instance from its world's list
function 63    delete an instance
function 378   clean-up before a map load
function 376   load a map
AsciickerLoop  (the game's frame loop)
```

- Function 378 goes through a table of building pieces the renderer made for the last world (20
  bytes each, count at address 671608, rebuilt by `Render` whenever the structures change) and
  deletes each piece's instance.
- Function 345 unlinks an instance by walking its world's list until it meets it. The loop has no
  end condition for "not in the list": it reads the next pointer of whatever it reaches, null
  included, and goes on through unrelated memory.
- So one of those pieces is no longer in its world's list by the time of the second join, most
  likely freed when the first world went away while the table kept its pointer. Whether it then
  loops for ever depends on what is in that memory, which fits that it sometimes works two or
  three times.

What makes the pieces invalid on leaving was not found. Two changes would each cure it: clear that
table when the world it belongs to is destroyed, and stop the unlink loop at the end of the list.
The app cannot do either: the only thing possible from outside is to write zero to the count at a
fixed address, which is right for one build only.

### Where the engine's time goes, in order

Two measurements, in the town (about 7,500 structures), all patches on:

- A CPU profile of walking indoors at about 65 fps gives the time per engine function. The engine
  took about 325 ms of every second.
- A sampler that stops the page 45 times a second and notes the byte offset inside the engine
  (7,126 samples, outdoors and under a roof, which agreed within a point). It says which loop of a
  function the time belongs to. Attaching it makes the browser run the engine in a slower mode
  (108 fps fell to 70 before sampling started), so its shares are a guide, not exact.

| # | What | Time | Where |
| --- | --- | --- | --- |
| 1 | Drawing the terrain and meshes | about 155 ms/s, calls out to the graphics passes included | functions 450, 277, 276, 329 |
| 2 | One loop in `Render`: objects against building boxes | about 100 ms/s | function 753, offset +55155 |
| 3 | Collecting for the light pass | 41 ms/s | function 452 |
| 4 | Searching the world for what to draw | about 40 ms/s | functions 122, 113, 180, 952 |
| 5 | The rest of `Render`'s own code | about 55 ms/s | function 753 |
| 6 | `AK_BuildVisualCorner`, called by the indoor script | 8 ms/s | function 575 |

**1. Drawing.** `Render` calls function 450, which calls 277 and 276; that is the software
renderer and its hand-over to the graphics passes. Of the 155 ms/s, 109 are inside function 329,
which was not taken apart: it includes the scripts' mesh pass and its blocking read. Function
276's own code is small (13 ms/s).

**2. The object and box loop. This is the largest avoidable cost found.** Near the end of
`Render` there is a double loop:

```
for each object            (112-byte records at world + 35424, count at world[66200])
  for each box             (16 bytes: x, y, z, yaw at world + 801416, count at world[233122])
    s = sinf(-yaw); c = cosf(-yaw)
    if the object is within 3 units of the box along both of its axes,
       and between 12 below and 80 above it: skip the object
```

The boxes are made from the structure list earlier in the same call. The sine and cosine depend
only on the box, but they are computed again for every object, so a frame makes
objects x boxes x 2 library calls. In the samples this loop holds all of `Render`'s `sinf` and
`cosf` time and more than half of `Render`'s own time: 11% of all samples, against 35% for the
whole of `Render` with everything it calls. Three changes, each independent:

- Keep `sin` and `cos` in the box when it is made (two more floats).
- Reject by plain distance first: a box cannot contain an object more than about 4.3 units away.
- Rebuild the boxes only when the structures change, and put them in a grid so that an object is
  tested against the boxes near it.

**3. Lights.** Function 452 is called by `AK_GpuLightFrame` each frame. Most of its time is in
two loops over every cell of the light map that, for each cell, compare its four corner samples
and sort out which caster or lamp owns it. This is per-cell work on the main thread that the
light pass on the graphics card could do from the same samples.

**4. World search.** Function 122 walks the world's tree twice a frame from `Render`: once
through function 113, which visits everything and runs the name test described below, and once
from function 334 through function 180, which tests each node's box against the view planes.
The first walk has no such test.

**5. The rest of `Render`.** Among it, a loop over every structure with no calls at offset
+53927 took 1 to 1.4% of all samples, the largest of the per-structure loops described below.

### Work `Render` repeats every frame

`Render` (function 753) took 383 ms of every second in the profile, 125 of them in its own code.

- **Sine and cosine: 32 ms/s.** `Render` calls the C library's `sinf` and `cosf` in 22 places
  each. Practically all of the time is in the object and box loop above.
- **A name test that copies 256 bytes: about 30 ms/s.** A search of the world (functions 122 and
  113) calls function 952 for every instance it visits. That function copies the instance's name
  into a 256-byte buffer on the stack (string length, a bounded copy, and zero fill of the rest)
  and then compares only its first eight bytes with `scenery/`. Comparing the eight bytes where
  they are, or keeping a flag on the instance, would do the same.
- **Eight passes over every structure in the region.** `Render` has eight separate loops over the
  whole structure list (count at `world + 192160`, 56 bytes each), whether or not a structure is
  on screen. One computes a hash of all of them with four float-to-integer conversions each, to
  see whether anything changed; another rebuilds a list of blocking boxes from scratch. In a town
  of 7,447 structures that is about 60,000 visits a frame. A change counter set where structures
  are added, changed and removed would replace the hash, and the box list could be rebuilt only
  when it fires.
- **Collecting lights: 41 ms/s.** Function 452, called by `AK_GpuLightFrame` and
  `AK_EnvironmentLightMap`, gathers casters and cell owners for the light pass on the main thread
  every frame, 38 ms/s of it in its own code. It was not read closely.

### A lookup the scripts pay for

`AK_BuildVisualCorner(id, corner, axis)` (function 575) finds the structure by going through the
whole structure list until the id matches, then makes one more pass over the piece table for the
height. The game's `interiors.js` calls it 24 times for every door and post, every time the indoor
mask is painted: 7.8 ms/s in the profile. A table from id to structure in the engine would remove
the search. This one can also be reduced from the scripts, by keeping a door's corners while the
structure list is unchanged; that has not been tried.
