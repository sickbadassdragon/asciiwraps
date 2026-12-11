# Asciilands Desktop

A Windows wrapper for [Asciilands](https://asciilands.io/play/). It loads the game from
`https://asciilands.io/play/` and applies 28 performance patches as the game's scripts load. All of
them are always on. Nothing that is sent to the game's server changes (unless you start it with `--redirect-reports`, below), and no patch lowers the
resolution or detail of the picture.

One more patch, `readback-async`, is off unless the app is started with a flag. See
[Optional patch](#optional-patch).

- What each patch does: [PATCHES.md](PATCHES.md)
- What each was measured to save: [MEASUREMENTS.md](MEASUREMENTS.md)
- What is left to optimize, and why most of it is out of reach: [DeveloperNote.md](DeveloperNote.md)

## Build

You need Windows (64-bit) and [Node.js](https://nodejs.org/) 22 or newer.

1. Download or clone this repository.
2. Double-click `build.bat`.

The first run downloads the build tools, which takes a few minutes. The result is
`dist\Asciilands-Desktop-2.2.0-win-x64.zip`, with its checksum in `dist\SHA256SUMS.txt`. Unzip it
anywhere and start `Asciilands Desktop.exe`.

`build.bat --copy-to-documents` also puts a copy of the zip in your Documents folder.

To run it without building:

```
npm ci
npm start
```

## Keeping frame-rate reports on your computer

Typing `/fpsreport` in the game's chat builds a frame-rate report and sends it to the game's server.
Started with `--redirect-reports`, the app keeps the report instead: nothing of it is sent, and it
is saved as `fpsreport-<date>_<time>.txt` in the folder the exe is in (the project folder when run
from source). If no file can be written there, the report is copied to the clipboard. A short line
on screen says which happened.

```
"Asciilands Desktop.exe" --redirect-reports
```

From source: `npm start -- --redirect-reports`.

## Optional patch

`readback-async` fetches the graphics card's result without stopping the game, which saved about
1.5 to 1.9 ms per frame where it was measured. It is off unless you start the app with a flag:

```
"Asciilands Desktop.exe" --async-readback
```

From source: `npm start -- --async-readback`.

**Warning:** with this patch on, the rendered picture of the world (terrain and buildings) is
always one frame behind. The higher frame rate could make up for that, since each frame is then
shorter, but this has not been confirmed: it should be tested on a low-end device before it is
turned on by default.
Details are in [PATCHES.md](PATCHES.md).

## Signing in

Press Google or Discord in the game's sign-in window, then **Open sign-in page**. The page opens
in your own browser; enter the code shown in the app there and sign in. The app picks the session
up by itself and keeps you signed in between starts.

## How much faster

Measured on one PC (120 Hz screen, 2134x1131, preset medium, GPU renderer on) in a town of about
7,400 structures, by switching the patches off and on in the same window:

| Situation | Patches off | Patches on |
| --- | --- | --- |
| Walking through the town | 56 fps | 77 fps |
| Standing still | 120 fps (screen limit) | 120 fps, with 11% less work per frame |
| Freeze when crossing into the town's region | 0.77 s | 0.53 s |

So expect roughly **a quarter to a third more frames while moving through a busy town**, and
little visible change where the game already reaches your screen's refresh rate. The game's own
30-second report gave a smaller figure for the same walk (60 to 74 fps).

Read these numbers with care:

- They compare the patches off and on inside this app, not this app against the game in a browser.
- They are from one fast PC with no other players in view. Slower PCs and crowded places were not
  measured.
- Five patches were added after that total was taken and are not in it (`key-handlers`,
  `room-early`, `sign-paths`, `structure-kinds`, `torch-list`). Measured one by one they save more,
  mostly while walking outdoors and near signs.

## Licence

See [LICENSE](LICENSE).
