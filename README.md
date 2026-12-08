# asciiwraps

An unofficial Windows desktop app for [Asciilands](https://asciilands.io/play/). It loads the official
game from asciilands.io and adds themes, a custom CSS layer and performance fixes. Once installed,
the app is called **Asciilands Desktop**.

> [!NOTE]
> Fan-made. Not made by or affiliated with the Asciilands developers. The game and its content
> belong to them.

## Features

- Its own window with F11 full screen, running on your dedicated GPU
- Themes for the menus and HUD (fonts, colours, images, sounds, music) that switch live
- `mods\custom.css` for your own tweaks, applied as soon as you save
- Position readout under the minimap
- Frame rate cap in even steps of your refresh rate
- Game performance patches (interior view and Dollhouse mask, HUD and timer updates, menu closing,
  world effects, worn ground, region crossings), with no change to anything sent to the server and
  switchable in the Performance menu. Crossing into a large town froze for about 1.1 s; now about 0.5 s
- Larger JS memory nursery on PCs with 8 GB of RAM or more, for fewer garbage-collection pauses
- Chests, stations and market stalls open instantly while the server responds
- **Ctrl+Shift+M** opens the app menu anywhere

## Build it yourself

Requirements: Windows 10/11 (64-bit) and [Node.js LTS](https://nodejs.org/) (default install options).

1. Get the code: **Code > Download ZIP** and extract it, or
   `git clone https://github.com/sickbadassdragon/asciiwraps.git`.
2. Run `build.bat`. The first run downloads Electron and the build tools (~300 MB, a few minutes).
3. The output is `dist\Asciilands-Desktop-<version>-win-x64.zip`, with its checksum in
   `dist\SHA256SUMS.txt`.

`build.bat --public` builds exactly what is published on Releases (only the themes in this repo).
Your own build's checksum will differ from the release's, because zips record file times.

Troubleshooting:

- **`node` or `npm` not recognized:** open a new terminal, or restart after installing Node.js.
- **Odd path errors:** move the folder to a short path outside OneDrive, e.g. `C:\asciiwraps`.
- **Download errors:** delete `node_modules` and run `build.bat` again.

> [!TIP]
> **Prefer the prebuilt app?** Download the zip from [Releases](../../releases), extract it and run
> `Asciilands Desktop.exe`. Windows may show "Windows protected your PC" because the app isn't
> code-signed: choose **More info > Run anyway**.

## Using the app

```
Asciilands Desktop\
  Asciilands Desktop.exe
  themes\        installed themes, one folder each
  mods\          your custom.css and file overrides
```

- **Theme:** Alt > Mods > Theme. **Original** is the unmodified game.
- **Your CSS:** Alt > Mods > Edit custom.css. It applies on top of any theme.
- **Overriding a theme's file:** put a file at `mods\themes\<theme>\<same path>`.
- **Turning everything off:** Alt > Mods > Enable mods.
- **Logins and settings** are kept in `%APPDATA%\Asciilands Desktop`, not in the app folder.
- **Updating:** extract the new zip over the old folder.
- **Uninstalling:** delete the folder, and `%APPDATA%\Asciilands Desktop` too if you want your
  login and settings gone.

## Development

| Command | What it does |
|---|---|
| `play.bat` (or `npm start`) | Run from source, using the repo's `themes\` and `mods\` |
| `npm run check` | Syntax-check every script |
| `build.bat` | Build a release zip (leak check included) |

| Path | Contents |
|---|---|
| `src\main.js` | window, menus, settings |
| `src\mods.js`, `src\themes.js` | theme loading, file overrides, live reload |
| `src\recolor*.js` | palette recolouring (worker thread, disk cache) |
| `src\theme-audio*.js` | theme sounds and music |
| `src\game-patches.js`, `src\page\` | game performance patches and page scripts |
| `scripts\` | build, zip, checks |

Theme format: [docs/theme-format.md](docs/theme-format.md). Only include assets you're allowed to share,
with their licences in the theme's `licences\` folder.

## Licence

[Unlicense](LICENSE) (public domain). It covers this repository's code only. Asciilands, its assets and
the game client belong to the Asciilands developers.

---

Every change asciiwraps makes on top of the game, with measurements: [CHANGES.md](CHANGES.md).
