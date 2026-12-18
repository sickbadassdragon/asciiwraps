# Asciilands Desktop: measurements

This is a log of the performance measurement for each individual patch (see [PATCHES.md](PATCHES.md)), and the total for all of them together at the end.

## How it was measured

Measured on 2026-12-10 in the app itself, in one region with about 7,370 structures and no other players in view. Canvas 2134x1131, preset medium, GPU renderer on, 120 Hz screen.

- Each patch was switched off and on in the running game with its own comparison switch, three rounds of 6 seconds each way, in alternating order. "Before" is the patch off, "After" is the patch on, with every other patch on.
- **Standing** rows give main-thread time in ms per second of play. The frame rate stayed at 120 fps either way, so time is the only number that moves. The baseline drifted between 560 and 690 ms/s during the run; differences under about 15 ms/s are noise.
- **Walking** rows give frames per second. The main thread was fully busy while walking, so the frame rate is the number that moves. Differences under about 4 fps are noise.
- **Crossing** rows give the frozen time per region crossing: the sum of all frames longer than 50 ms from just before the crossing until 3 seconds after it. The patch was switched after every second crossing, so each state has both directions.
- The crossing, menu, creature and forge rows come from a second run that recorded frame times only, not main-thread time.
- Rows given as "ms/s in CPU profiles" are the time spent in the patched function itself and what it calls, per second of play, from profiles taken with the patch off and on.
- Rows marked retired are patches the game has since taken in itself (client build `4b156bd0c5b3`, 13 Dec 2026, or `98d0a34ba3ac`, 17 Dec 2026, as each row says); they are no longer in the app and are kept here as a record.
- "No clear difference" means the rounds disagreed or the difference was inside the noise. "Not exercised" means the run never reached the situation the patch acts in.

| Patch | What was measured | Before | After | Change |
| --- | --- | --- | --- | --- |
| `auto-half-resolution` | Not measured: it changes a setting, and does not apply at this window size | | | |
| `character-uploads` (retired: adopted by the game, build `4b156bd0c5b3`) | Walking, fps | 68.4 | 110.1 | +41.7 fps (rounds: +6, +59, +60) |
| | Standing, ms/s | 607 | 604 | No clear difference |
| `combat-calls` | Standing with 3 creatures in view, fps (eight rounds); the frame rate was at the screen's limit, and main-thread time was not recorded in this run | 119.7 | 119.8 | No clear difference |
| | Walking, fps; no creatures in the run | 109.9 | 106.1 | No clear difference |
| | Standing, ms/s | 573 | 569 | No clear difference |
| `effect-overlay` | Standing, ms/s | 611 | 578 | No clear difference (rounds: -6, +72, +32) |
| | Walking, fps | 79.1 | 81.0 | No clear difference |
| `forge-screen` | Working a piece at the forge, fps (13 windows each; how often the piece was heated or struck was not controlled) | 110.6 | 112.7 | +2.1 fps, small |
| | The same: windows of 13 in which 1 frame in 20 took two screen refreshes | 8 | 1 | 7 fewer |
| `game-menu` | Closing the menu in the town: longest frame in the 1.2 seconds after, ms (10 closes each) | 23.5 | 18.6 | No clear difference; one close of 58 ms with it off, none over 33 ms with it on |
| `gc-savings` | Standing, ms/s | 688 | 680 | No clear difference |
| | Walking, fps | 84.1 | 83.4 | No clear difference |
| `ground-wear` | Walking, fps | 52.7 | 71.8 | +19.1 fps (rounds: +16, +14, +28) |
| | Standing, ms/s | 671 | 674 | No clear difference |
| `hud-updates` | Standing, ms/s | 724 | 665 | -59 ms/s; style and layout time 56 to 31 |
| | Walking, fps | 78.0 | 81.2 | No clear difference |
| `instant-panels` | Not measured: it has no switch | | | |
| `interior-view` | Standing, ms/s | 708 | 670 | -38 ms/s |
| | Walking, fps | 70.2 | 70.8 | No clear difference |
| `interior-geometry` | Measured 2026-12-11: walking indoors in a hall in the town (7,447 structures), fps; three rounds of 20 seconds each way, automatic steps, window 1011x604, the room cache on, a second game window open | 62.3, 60.3, 59.9 | 69.0, 64.1, 69.8 | About +7 fps (+11%) |
| | The same walks: painting the indoor view (`paint` in `interiors.js`), ms/s in CPU profiles | 210, 212, 206 | 151, 163, 155 | About -53 ms/s |
| | The same shapes as the game's own code, compared number for number at every paint of a 10-second walk: paints that differ, of 429 | | 0 | |
| `key-handlers` | Standing with one key held down (30 key events a second), ms/s, six rounds | 598 | 585 | -14 ms/s, at the edge of the noise (rounds: -5, -28, -27, +7, -22, -8) |
| | Walking, fps; key presses were not steady and the connection dropped once | 71.8 | 81.3 | No clear difference |
| `lake-mesh-memo` | Standing, ms/s | 652 | 622 | -30 ms/s |
| | Walking, fps; it only acts while standing | 72.2 | 74.1 | No clear difference |
| `lazy-state` (retired: adopted by the game, build `4b156bd0c5b3`) | Standing, ms/s | 622 | 620 | No clear difference |
| | Walking, fps | 75.3 | 79.4 | No clear difference (rounds: +10, +2, 0) |
| `mesh-cache` | Standing, ms/s | 607 | 612 | No clear difference |
| | Walking, fps | 74.9 | 73.9 | No clear difference |
| `paint-containment` | Standing, ms/s | 609 | 622 | No clear difference |
| | Walking, fps | 73.2 | 73.6 | No clear difference |
| `pose-calls` | Standing, ms/s | 606 | 591 | -15 ms/s, at the edge of the noise |
| | Walking, fps | 73.7 | 74.2 | No clear difference |
| `preset-density` | Not measured: it changes what a preset selects | | | |
| `readback-copy` (retired: adopted by the game, build `98d0a34ba3ac`) | Standing, ms/s, eight rounds | 556 | 556 | No clear difference |
| | Walking, fps | 75.7 | 74.4 | No clear difference |
| `region-crossing` | Crossing into the town's region (7,367 structures): frozen time per crossing, ms | 773 | 534 | -239 ms (3 crossings each) |
| | The same: longest single frame, ms | 697 | 414 | -283 ms |
| | Crossing into the neighbouring region (3,501 structures): frozen time, ms | 492 | 367 | -125 ms (3 crossings each) |
| | The same: longest single frame, ms | 417 | 273 | -144 ms |
| `region-edge-guide` | Standing, ms/s | 617 | 604 | No clear difference |
| | Walking, fps | 74.1 | 75.3 | No clear difference |
| `room-early` | One update of the room code along a 120-position walk outdoors, on the town's 7,367 real structures, ms; the game's own functions, nine rounds each way, with `structure-kinds` on | 1.48 | 0.20 | -1.29 ms (-87%), every round |
| | The same answers with it off and on: positions that differ, of 3,721 around the character (583 in a room, 805 with pieces to hide) | | 0 | |
| | Room cache, measured 2026-12-11: walking indoors in a hall (room of 286 tiles) in the town, now 7,447 structures, fps; two rounds of 20 seconds each way, automatic steps, window 1011x604, a second game window open | 55.9, 57.1 | 61.8, 61.1 | About +5 fps (+9%) |
| | The same walks: the indoor script (`interiors.js`), ms/s in CPU profiles | 320, 309 | 267, 267 | About -48 ms/s |
| | The same rooms with the cache off and on: positions that differ, of 445 around the character (369 in a room, 27 different rooms) | | 0 | |
| | The same offline, on a made-up town with a hall wider than the game's 150-unit window: positions that differ, of 4,303 (760 in a room) | | 0 | |
| `sign-paths` | Sign drawing while walking with 3 or 4 signs in reading range, ms/s in CPU profiles (three of 20 seconds each way) | 136 | 25 | -111 ms/s (rounds off: 128, 143, 139; on: 30, 27, 18) |
| `structure-kinds` | One update of the room code (which room, which roof pieces to hide) on the town's 7,367 real structures, ms; the game's own functions called at 120 positions around the character, 18 rounds each way | 1.80 | 1.51 | -0.29 ms (-16%), every round |
| `structure-updates` (retired: adopted by the game, build `4b156bd0c5b3`) | Not measured: it has no switch | | | |
| `torch-list` | Torch flames while walking with 10 to 17 lit torches within 60 units, ms/s in the same CPU profiles | 11.9 | 6.5 | -5.5 ms/s (rounds off: 13.1, 11.0, 11.7; on: 6.5, 7.2, 5.7) |
| `world-effects` | Standing, ms/s | 632 | 624 | No clear difference |
| | Walking, fps | 77.2 | 75.9 | No clear difference |
| **Total** | Measured before `key-handlers`, `room-early`, `sign-paths`, `structure-kinds` and `torch-list` were added | | | |
| | Standing, ms/s | 687 | 610 | -77 ms/s (rounds: -90, -69, -72) |
| | Walking, fps | 56.1 | 77.0 | +20.9 fps (rounds: +19, +18, +26) |
| | Walking, the game's own 30-second report: fps | 60.5 | 74.3 | +13.8 fps |
| | Walking, the same report: time outside the render and lighting, ms per frame | 9.71 | 5.82 | -3.89 ms |

## `readback-async` (retired: adopted by the game, build `98d0a34ba3ac`)

The game now has its own async readback, the Async readback setting under Settings > Video (off
by default, client build `98d0a34ba3ac`, 17 Dec 2026), so this patch is no longer in the app. The
numbers below are kept as a record. The patch was loaded only with `--async-readback` and is not in
any number above. It was measured
on 2026-12-10 on the game's test server (same engine and scripts as the live game, version
`d02a5a24655e`), in a window of 1011x604 CSS pixels (render buffer 356x214 samples) at a spot with
about 10,700 terrain triangles and 180 mesh draws in view, no other players.

The timing rows were taken with a test version of the same change, before it was written as this
patch; the picture rows were taken with the patch itself, started with its flag.

| What was measured | Game's read-back | Patch | Change |
| --- | --- | --- | --- |
| Camera turning at 36 degrees a second: the engine's own render timer, ms per frame (6,000 frames a run) | 4.43, 4.53 | 2.96, 3.17, 2.59 | About -1.5 to -1.9 ms |
| The same runs: time in the read-back itself, ms per frame | 2.47, 2.75 | about 0.22 | About -2.4 ms |
| The same runs: frame rate | 120 fps (the limit) | 120 fps (the limit) | Not shown at this limit |
| Walking: main-thread time, ms/s (six rounds of 12 seconds each way) | 776 | 672 | -104 ms/s, better in 5 of 6 rounds |
| Walking, the same rounds: script time, ms/s | 676 | 570 | -106 ms/s |

### How much the picture changes

The camera was turned to the same angle and stopped four times in a row, 0.8 seconds apart:
game's read-back, patch, game's read-back, patch. After each stop the engine's sample buffer (what
the read-back writes into: 76,184 samples of terrain and buildings, before lighting and characters)
was copied, and a screenshot taken with the interface hidden. The run was made twice, at the
game's 00:35 and at its midday.

| Compared | Samples that differ, of 76,184 | Screenshot pixels that differ, of 1,870,890 (midday) |
| --- | --- | --- |
| Game's read-back, twice | 0 (both runs) | 1,487 (0.079%) |
| Game's read-back and patch, first pair | 8 at night, 14 at midday | 848 (0.045%) |
| Game's read-back and patch, second pair | 14 at night, 8 at midday | 968 (0.052%) |
| Patch, twice | 22 (both runs) | 1,671 (0.089%) |

- The sample buffer is exact: the game's read-back gives the same samples every time, and the
  patch differs in 8 to 14 of them (0.01 to 0.02%). The patch stops with the camera at 199.998 or
  200.002 degrees instead of 200, from its 0.002 degree turn. (Measured before 2026-12-11, when
  the pass after a stop still took the earlier result; it now uses the game's own read, which was
  not compared again.)
- The screenshots also change with the game's clock and the character's idle animation, which is
  why two captures of the game's own read-back differ more than a capture of each method taken
  right after one another. A pixel counts as different when a colour channel differs by more than 8
  of 255.
- This is the picture after the view stops. While the view moves, terrain and buildings are one
  frame behind; that was looked at by eye only.

Not measured: whether the higher frame rate makes up for the picture being one frame behind (that
needs a low-end device, where the frame rate is not at the screen's limit), mouse look and held
turn keys with the patch's 0.002 degree turn, busy towns, water reflections, the live servers.
