# Building Main yourself

You need 64-bit Windows and [Node.js](https://nodejs.org/) 22 or newer.

1. Download or clone this repository.
2. Double-click `build.bat`.

The first run downloads the build tools, which takes a few minutes. The result is in `dist\`:

| File | What it is |
| --- | --- |
| `Asciilands-Desktop-Setup-<version>.exe` | the installer |
| `Asciilands-Desktop-<version>-portable.exe` | one exe that runs from anywhere |
| `Asciilands-Desktop-<version>-win-x64.zip` | the app folder, zipped |
| `Asciilands-Desktop-<version>-app.asar` | the small update the app downloads ([updates.md](updates.md)) |
| `SHA256SUMS.txt` | their checksums |

`build.bat --copy-to-documents` also copies the installer, portable exe and zip to your Documents folder.

To run it without building:

```
npm ci
npm start
```

## Start options

| Option | What it does |
| --- | --- |
| `--redirect-reports` | Keeps `/fpsreport` on your PC (below) |
| `--no-shared-account` | Doesn't share the sign-in with the Modloader for this run ([side-by-side.md](side-by-side.md)) |
| `--user-data-dir=<folder>` | Uses another folder for settings and logins |

From source, put them after `--`: `npm start -- --redirect-reports`.

### Keeping frame-rate reports on your PC

Typing `/fpsreport` in the game's chat builds a frame-rate report and sends it to the game's server.
With `--redirect-reports` nothing is sent. The report is saved as `fpsreport-<date>_<time>.txt` in the
folder the exe is in, or in the project folder when run from source. If no file can be written there,
it goes to the clipboard. A short line on screen says which happened.
