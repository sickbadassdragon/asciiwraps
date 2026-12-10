# asciiwraps

An unofficial Windows desktop app for [Asciilands](https://asciilands.io/play/). It loads the official
game from asciilands.io in its own window and makes it run faster. Once installed, the app is called
**Asciilands Desktop**.

> [!NOTE]
> Fan-made. Not made by or affiliated with the Asciilands developers. The game and its content
> belong to them.

Version 2.0 is just the wrapped game with its optimizations. The launcher, themes, sound packs,
script mods, the position readout, Recommended settings and the Uninstall button of 1.x live on in
the [`deprecated`](../../tree/deprecated) branch.

## Features

- Opens straight into the game, in its own window with F11 full screen, running on your dedicated GPU
- Game optimizations, always on, with no change to anything sent to the server: interior view and
  Dollhouse mask, HUD and timer updates, menu closing, world effects, worn ground, region crossings,
  the forge screen, and more (23 in all, listed in [CHANGES.md](CHANGES.md)). Crossing into a large
  town froze for about 1.1 s; now about 0.5 s
- Chests, stations and market stalls open instantly while the server responds
- Frame rate cap in even steps of your refresh rate (never below 20 fps: the game's loop also sends
  your position, 20 times a second)
- Larger JS memory nursery on PCs with 8 GB of RAM or more, for fewer garbage-collection pauses
- Google sign-in that works (Google refuses embedded browsers, so it goes through your normal browser
  with a code)
- **Ctrl+Shift+M** opens the app menu anywhere

## Build it yourself

Requirements: Windows 10/11 (64-bit) and [Node.js LTS](https://nodejs.org/) (default install options).

1. Get the code: **Code > Download ZIP** and extract it, or
   `git clone https://github.com/sickbadassdragon/asciiwraps.git`.
2. Run `build.bat`. The first run downloads Electron and the build tools (~300 MB, a few minutes).
3. The output is `dist\Asciilands-Desktop-<version>-win-x64.zip`, with its checksum in
   `dist\SHA256SUMS.txt`.

Your own build's checksum will differ from the release's, because zips record file times.

Troubleshooting:

- **`node` or `npm` not recognized:** open a new terminal, or restart after installing Node.js.
- **Odd path errors:** move the folder to a short path outside OneDrive, e.g. `C:\asciiwraps`.
- **Download errors:** delete `node_modules` and run `build.bat` again.

> [!TIP]
> **Prefer the prebuilt app?** From [Releases](../../releases), download the zip, extract it and run
> `Asciilands Desktop.exe`. Windows may show "Windows protected your PC" because the app isn't
> code-signed: choose **More info > Run anyway**.

## Using the app

Start `Asciilands Desktop.exe`: the game opens. The menu bar is hidden; press **Alt** (outside the
world) or **Ctrl+Shift+M** (anywhere) for it:

- **Game:** back to the game, reload, reload and clear the cache, full screen, quit.
- **Performance:** frame rate limit; larger JS memory nursery; render at 100% display scale (fewer
  pixels on high-DPI screens, so off by default). The last two need a restart.
- **Help:** the Asciilands wiki and terms.

Your settings, logins and caches are in `%APPDATA%\Asciilands Desktop`. The app folder holds only
the program.

**Updating:** replace the app folder with the new zip's (delete the old folder first). Nothing of
yours is in it, so everything is kept.

**Uninstalling:** delete the app folder, and `%APPDATA%\Asciilands Desktop` if you also want your
settings and logins gone.

## Development

| Command | What it does |
|---|---|
| `play.bat` (or `npm start`) | Run from source; `--user-data-dir=<folder>` for a test profile |
| `npm run check` | Syntax-check every script, then check that every optimization's `patches.json` is up to date and run the optimization and Google sign-in tests |
| `npm run build-optimizations` | Write each `optimizations\<id>\patches.json` from its `patches.src.js` |
| `npm run leak-check:repo` | Check every file git would share against the optional local term list (passes without one), and for private keys |
| `build.bat` | Build a release zip (both leak checks included) |

Run from source, `ASCIIWRAPS_QUIET=1` opens the game window small, unfocused and muted, for test
runs on a PC that is in use. `ASCIIWRAPS_CLIENT_DIR=<folder>` (a folder holding the game's client
scripts, never committed) makes `npm run check` also apply every patch to them.

| Path | Contents |
|---|---|
| `src\main.js` | window, menus, settings, link rules |
| `src\game-page.js` | what the app does to the game page: script patches as they load, page scripts, the frame-rate limit |
| `src\game-patches.js` | the patch engine, and the built-in Google sign-in patch |
| `src\optimizations.js`, `optimizations\` | the game optimizations, one folder each: `manifest.json` (what it is and which files it uses), `patches.src.js` and the `patches.json` made from it, and an optional `page.js` / `style.css` |
| `src\paths.js`, `src\migrate.js` | where the folders are; the one-time copy of the old beside-the-exe folders |
| `src\page\` | the frame-rate limit's page script |
| `scripts\` | build, zip, checks, tests |

Playing in the browser instead? [docs/browser-settings.md](docs/browser-settings.md) lists the in-game and browser settings that help most.

## Licence

[Unlicense](LICENSE) (public domain). It covers this repository's code only. Asciilands, its assets and
the game client belong to the Asciilands developers.

---

Every change asciiwraps makes on top of the game, with measurements: [CHANGES.md](CHANGES.md).
