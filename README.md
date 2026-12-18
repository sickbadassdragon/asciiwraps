# Asciilands Desktop

A Windows wrapper for [Asciilands](https://asciilands.io/play/). It loads the game from
`https://asciilands.io/play/` and applies 24 performance patches as the game's scripts load. All of
them are always on. Nothing that is sent to the game's server changes (unless you start it with `--redirect-reports`, below), and no patch lowers the
resolution or detail of the picture.

The optional `readback-async` patch (`--async-readback`) is gone: the game now has it as its own
setting, **Async readback** under Settings > Video (off by default).

- What each patch does: [PATCHES.md](PATCHES.md)
- What each was measured to save: [MEASUREMENTS.md](MEASUREMENTS.md)
- What is left to optimize, and why most of it is out of reach: [DeveloperNote.md](DeveloperNote.md)
- How updates work and how to publish one: [docs/updates.md](docs/updates.md)
- Running it beside the modloader build, and the shared game account: [docs/side-by-side.md](docs/side-by-side.md)

## Download

Each release on the releases page has three ways to get the same app:

- `Asciilands-Desktop-Setup-<version>.exe`: the installer. It installs for your Windows user only
  (no admin prompt) into `%LOCALAPPDATA%\Programs\Asciilands Desktop`, adds Start menu and desktop
  shortcuts, and can be removed under Settings > Apps (your settings and logins are kept).
- `Asciilands-Desktop-<version>-portable.exe`: one exe; save it anywhere and run it.
- `Asciilands-Desktop-<version>-win-x64.zip`: unzip it anywhere and start `Asciilands Desktop.exe`.

The exes are not code-signed, so Windows SmartScreen may warn the first time: **More info > Run
anyway**. `SHA256SUMS.txt` has the checksum of each file. The release also has
`Asciilands-Desktop-<version>-app.asar`: that is the automatic update of the app's code, not
something to download.

## Updates

At each start the app checks for a newer version (a signed list on GitHub; nothing about you is
sent). If there is one, a box asks whether to update, at every start until you do. Most updates
only replace the app's own code (well under 1 MB): **Update** takes a few seconds and the game
restarts by itself, for every kind of copy (the new code is checked again at every start, and the
app goes back to its own code if the new one ever fails to start). When a release also changes
Electron, **Update** downloads it in the background and restarts on the new version (installer and
portable exe), or opens the download page (zip). Details: [docs/updates.md](docs/updates.md).

## Build

You need Windows (64-bit) and [Node.js](https://nodejs.org/) 22 or newer.

1. Download or clone this repository.
2. Double-click `build.bat`.

The first run downloads the build tools, which takes a few minutes. The result is in `dist\`: the
zip (`Asciilands-Desktop-2.2.1-win-x64.zip`), the installer (`Asciilands-Desktop-Setup-2.2.1.exe`)
and the portable exe (`Asciilands-Desktop-2.2.1-portable.exe`), plus the code update
(`Asciilands-Desktop-2.2.1-app.asar`), with their checksums in `dist\SHA256SUMS.txt`.

`build.bat --copy-to-documents` also puts a copy of the three files in your Documents folder.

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

## Signing in

Press Google or Discord in the game's sign-in window, then **Open sign-in page**. The page opens
in your own browser; enter the code shown in the app there and sign in. The app picks the session
up by itself and keeps you signed in between starts.

## Next to the modloader build

This app and the modloader build can be installed and run at the same time. Each has its own
profile folder (this app: `%APPDATA%\Asciilands Desktop Stable`; the first start after 2.2.1
copies your settings and logins over from `%APPDATA%\Asciilands Desktop`, the folder
the two used to share, and leaves that folder as it is). The game account is shared: sign in or out in
one, and the other follows at its next start. It is kept in `%APPDATA%\Asciiwraps Shared`,
encrypted so only your Windows user can read it. Start with `--no-shared-account` to keep this app
out of it. Details, and the contract the other app follows: [docs/side-by-side.md](docs/side-by-side.md).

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
