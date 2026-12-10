# Asciilands Desktop: measurements

This is a log of the performance measurement for each individual patch (see [PATCHES.md](PATCHES.md)), and the total for all of them together at the end.

## How it was measured

Measured on 2026-12-10 in the app itself, in one region with about 7,370 structures and no other players in view. Canvas 2134x1131, preset medium, GPU renderer on, 120 Hz screen.

- Each patch was switched off and on in the running game with its own comparison switch, three rounds of 6 seconds each way, in alternating order. "Before" is the patch off, "After" is the patch on, with every other patch on.
- **Standing** rows give main-thread time in ms per second of play. The frame rate stayed at 120 fps either way, so time is the only number that moves. The baseline drifted between 560 and 690 ms/s during the run; differences under about 15 ms/s are noise.
- **Walking** rows give frames per second. The main thread was fully busy while walking, so the frame rate is the number that moves. Differences under about 4 fps are noise.
- "No clear difference" means the rounds disagreed or the difference was inside the noise. "Not exercised" means the run never reached the situation the patch acts in.

| Patch | What was measured | Before | After | Change |
| --- | --- | --- | --- | --- |
| `auto-half-resolution` | Not measured: it changes a setting, and does not apply at this window size | | | |
| `character-uploads` | Walking, fps | 68.4 | 110.1 | +41.7 fps (rounds: +6, +59, +60) |
| | Standing, ms/s | 607 | 604 | No clear difference |
| `combat-calls` | Walking, fps; no combat in the run | 109.9 | 106.1 | No clear difference |
| | Standing, ms/s | 573 | 569 | No clear difference |
| `effect-overlay` | Standing, ms/s | 611 | 578 | No clear difference (rounds: -6, +72, +32) |
| | Walking, fps | 79.1 | 81.0 | No clear difference |
| `forge-screen` | Not exercised: no forge was open | | | |
| `game-menu` | Not exercised: the menu stayed closed | | | |
| `gc-savings` | Standing, ms/s | 688 | 680 | No clear difference |
| | Walking, fps | 84.1 | 83.4 | No clear difference |
| `ground-wear` | Walking, fps | 52.7 | 71.8 | +19.1 fps (rounds: +16, +14, +28) |
| | Standing, ms/s | 671 | 674 | No clear difference |
| `hud-updates` | Standing, ms/s | 724 | 665 | -59 ms/s; style and layout time 56 to 31 |
| | Walking, fps | 78.0 | 81.2 | No clear difference |
| `instant-panels` | Not measured: it has no switch | | | |
| `interior-view` | Standing, ms/s | 708 | 670 | -38 ms/s |
| | Walking, fps | 70.2 | 70.8 | No clear difference |
| `lake-mesh-memo` | Standing, ms/s | 652 | 622 | -30 ms/s |
| | Walking, fps; it only acts while standing | 72.2 | 74.1 | No clear difference |
| `lazy-state` | Standing, ms/s | 622 | 620 | No clear difference |
| | Walking, fps | 75.3 | 79.4 | No clear difference (rounds: +10, +2, 0) |
| `mesh-cache` | Standing, ms/s | 607 | 612 | No clear difference |
| | Walking, fps | 74.9 | 73.9 | No clear difference |
| `paint-containment` | Standing, ms/s | 609 | 622 | No clear difference |
| | Walking, fps | 73.2 | 73.6 | No clear difference |
| `pose-calls` | Standing, ms/s | 606 | 591 | -15 ms/s, at the edge of the noise |
| | Walking, fps | 73.7 | 74.2 | No clear difference |
| `preset-density` | Not measured: it changes what a preset selects | | | |
| `readback-copy` | Standing, ms/s, eight rounds | 556 | 556 | No clear difference |
| | Walking, fps | 75.7 | 74.4 | No clear difference |
| `region-crossing` | Not exercised: no region was crossed | | | |
| `region-edge-guide` | Standing, ms/s | 617 | 604 | No clear difference |
| | Walking, fps | 74.1 | 75.3 | No clear difference |
| `structure-updates` | Not measured: it has no switch | | | |
| `world-effects` | Standing, ms/s | 632 | 624 | No clear difference |
| | Walking, fps | 77.2 | 75.9 | No clear difference |
| **Total** | Standing, ms/s | 687 | 610 | -77 ms/s (rounds: -90, -69, -72) |
| | Walking, fps | 56.1 | 77.0 | +20.9 fps (rounds: +19, +18, +26) |
| | Walking, the game's own 30-second report: fps | 60.5 | 74.3 | +13.8 fps |
| | Walking, the same report: time outside the render and lighting, ms per frame | 9.71 | 5.82 | -3.89 ms |
