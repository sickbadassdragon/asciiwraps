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
- Sound packs that replace game sounds and music, on top of any theme
- Install a `.theme` or `.asciisound` file from the Mods menu or by dropping it onto the window;
  make your own with the [theme creator](https://sickbadassdragon.github.io/asciiwraps/theme/) and
  [sound editor](https://sickbadassdragon.github.io/asciiwraps/sound/)
- `custom.css` in your mods folder for your own tweaks, applied as soon as you save
- Position readout under the minimap
- Frame rate cap in even steps of your refresh rate (never below 20 fps: the game's loop also sends
  your position, 20 times a second)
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
3. The output is `dist\Asciilands-Desktop-<version>-win-x64-local.zip`, with its checksum in
   `dist\SHA256SUMS.txt`.

`build.bat --public` builds exactly what is published on Releases (only the themes in this repo),
named `Asciilands-Desktop-<version>-win-x64.zip`. A build without `--public` takes every theme in
your `themes\` folder, including ones you may not share, so its name ends in `-local`.
Your own build's checksum will differ from the release's, because zips record file times.

Troubleshooting:

- **`node` or `npm` not recognized:** open a new terminal, or restart after installing Node.js.
- **Odd path errors:** move the folder to a short path outside OneDrive, e.g. `C:\asciiwraps`.
- **Download errors:** delete `node_modules` and run `build.bat` again.

> [!TIP]
> **Prefer the prebuilt app?** From [Releases](../../releases), download either
> `Asciilands-Desktop.exe` (one file, nothing to extract) or the zip (extract it and run
> `Asciilands Desktop.exe`). Your themes, mods and sound packs live in `%APPDATA%\Asciilands Desktop`.
> Windows may show "Windows protected your PC" because the app isn't code-signed: choose **More info > Run anyway**.

## Using the app

```
%APPDATA%\Asciilands Desktop\
  themes\        installed themes, one folder each
  sounds\        installed sound packs, one folder each
  mods\          your custom.css and file overrides
  settings.json  settings (logins and caches are here too)
```

The themes that come with the app are in its own `resources\themes\` folder; an installed theme
with the same id takes their place. Versions up to 1.2 kept `themes\`, `mods\` and `sounds\`
beside the exe: on first start the app copies them here once (the originals are left alone).

- **Theme:** Alt > Mods > Theme. **Original** is the unmodified game.
- **Sound pack:** Alt > Mods > Sound pack. Its sounds replace the theme's for the sounds it lists;
  **None** turns it off.
- **Installing:** Alt > Mods > Install theme or sound pack..., or drop a `.theme`, `.asciisound` or
  `.zip` file (or a theme or pack folder) onto the game window. The app shows what it is and where it
  goes, and asks first. Only pictures, fonts, sounds, stylesheets and text are installed.
- **Your CSS:** Alt > Mods > Edit custom.css. It applies on top of any theme.
- **Overriding a theme's file:** put a file at `mods\themes\<theme>\<same path>`.
- **Turning things off:** Alt > Mods > Enable mods turns off the theme, your CSS and file overrides,
  theme audio, the sound pack and the position readout. The frame rate cap, the game performance patches and
  "Open panels instantly" have their own switches in the Performance menu.
- **Mods and sounds folders:** Alt > Mods > Open mods folder (or Sound pack > Open sounds folder)
  opens them.
- **Logins and settings** are kept in `%APPDATA%\Asciilands Desktop` too, not in the app folder.
- **Updating:** extract the new zip over the old folder. Nothing of yours is in it, so everything
  is kept.
- **Uninstalling:** delete the folder, and `%APPDATA%\Asciilands Desktop` too if you want your
  login and settings gone.

## Development

| Command | What it does |
|---|---|
| `play.bat` (or `npm start`) | Run from source: the repo's `themes\` are the bundled themes; your data is in the profile folder (`--user-data-dir=<folder>` for a test profile) |
| `npm run check` | Syntax-check every script, then run the install tests |
| `npm run leak-check:repo` | Check every file git would share against the optional local term list (passes without one) |
| `build.bat` | Build a release zip (both leak checks included) |

| Path | Contents |
|---|---|
| `src\main.js` | window, menus, settings |
| `src\mods.js`, `src\themes.js` | theme loading, file overrides, live reload |
| `src\recolor*.js` | palette recolouring (worker thread, disk cache) |
| `src\theme-audio*.js`, `src\sound-packs.js` | theme sounds and music, sound packs |
| `src\pack-install.js` | installing `.theme` / `.asciisound` files (its own zip reader) |
| `src\game-patches.js`, `src\page\` | game performance patches and page scripts |
| `scripts\` | build, zip, checks |

Playing in the browser instead? [docs/browser-settings.md](docs/browser-settings.md) lists the in-game and browser settings that help most.

Theme format: [docs/theme-format.md](docs/theme-format.md). Sound pack format:
[docs/sound-pack-format.md](docs/sound-pack-format.md). Only include assets you're allowed to share,
with their licences in the theme's or pack's `licences\` folder.

## Licence

[Unlicense](LICENSE) (public domain). It covers this repository's code only. Asciilands, its assets and
the game client belong to the Asciilands developers.

---

Every change asciiwraps makes on top of the game, with measurements: [CHANGES.md](CHANGES.md).
