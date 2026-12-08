# asciiwraps

*An unofficial desktop app for Asciilands. Once installed it is called **Asciilands Desktop**.*

> **Unofficial.** Asciilands Desktop is a fan-made app. It is **not made by or
> affiliated with the Asciilands developers.** Asciilands and everything in the
> game belong to them.

Asciilands Desktop is a small Windows app that plays [Asciilands](https://asciilands.io/play/)
in its own window instead of a browser tab. It loads the official game from
asciilands.io, exactly as your browser would, and adds a few comforts around it:

- **Its own window**, full screen with F11, using your dedicated graphics card.
- **Themes** that restyle the game's menus and HUD, with their own fonts,
  colours, images, sounds and music. You can switch them live.
- **Your own tweaks** in a `custom.css` file, applied the moment you save it.
- **Position readout**: your region and position in one line under the minimap.
- **Frame rate limit**: 60, 120, 144 or 240 fps, or follow your screen.
- **Game performance patches**: small local speed-ups to how the page redraws.
  They never change anything sent to the game's servers, and you can switch
  them off.
- **Open panels instantly**: chests, crafting stations and market stalls show
  their window the moment you use them, with a loading line until the server
  answers. Nothing sent to the game changes, and you can switch it off.
- **Ctrl+Shift+M** opens the app's menu anywhere, even in the world, where the
  game uses Alt for itself.

It does not play for you, send input to the game, or change anything on the
game's servers. Discord sign-in works as it does in the browser.

---

## Build it yourself

You don't have to trust the prebuilt zip. You can make your own from the source
code in a few minutes. No programming knowledge is needed.

### 1. Install Node.js

1. Go to <https://nodejs.org/> and download the **LTS** version
   (the "Windows Installer (.msi)", 64-bit).
2. Run it. **The default options are fine**: click Next until it is done.
   (You do not need the extra "tools for native modules".)
3. If you had a Command Prompt window open, close it. If anything below says
   Node.js or npm is not found, restart your computer once.

### 2. Get the code

Either:

- **Download ZIP** (easiest): on this project's GitHub page click the green
  **Code** button > **Download ZIP**. Right-click the downloaded zip >
  **Extract All...** and pick a folder, for example `C:\AsciilandsDesktop-source`.

or, if you use git:

```
git clone https://github.com/sickbadassdragon/asciiwraps.git
```

### 3. Build

Open the folder you extracted and **double-click `build.bat`**.

A black window opens and shows each step:

1. It checks that Node.js is installed.
2. The first time only, it downloads the build tools and Electron
   (about 300 MB, **2-5 minutes** depending on your connection).
   Lines starting with `npm warn` are normal.
3. It builds the app (about a minute), checks that nothing unexpected is
   inside, and packs it into a zip.

When it says **Finished**, your zip is in the `dist` folder next to
`build.bat`:

```
dist\Asciilands-Desktop-<version>-win-x64.zip
dist\SHA256SUMS.txt
```

Install it the same way as a downloaded release (see [Using the app](#using-the-app) below). Later builds are
quicker, because the tools are already there.

### 4. Checksums (optional)

`dist\SHA256SUMS.txt` holds the SHA256 checksum of your zip. To see a file's
checksum yourself, open PowerShell in the folder and run:

```
Get-FileHash .\Asciilands-Desktop-<version>-win-x64.zip -Algorithm SHA256
```

Each release on GitHub has a `SHA256SUMS.txt` too, so you can check that the
zip you downloaded is the one that was published. **Your own build will
usually have a different checksum** from the release, even from the same
code, because zips and executables record things like file times. That is
expected. If you built it yourself, simply use your own build.

Official releases are made with `build.bat --public`, which only includes the
themes that are part of this source code.

### Troubleshooting

- **"Windows protected your PC" (SmartScreen)**: click **More info** >
  **Run anyway**. Your own build is unsigned too.
- **"'node' / 'npm' is not recognized..."**: Node.js is not installed, or
  Windows has not picked it up yet. Close the window, open a new one (or
  double-click `build.bat` again); if that doesn't help, restart the computer.
- **Antivirus warning or the exe disappears**: some antivirus programs flag
  new, unsigned apps they have not seen before (a "false positive"). You can
  read every line of the source code here. Restore the file and add an
  exception for the folder, or report the false positive to your antivirus
  vendor.
- **The folder path contains spaces** (like `C:\My Games\...`): that's fine,
  the scripts handle it. If a build fails with odd path errors, try a short
  path without special characters, for example `C:\AsciilandsDesktop-source`,
  and keep it outside OneDrive-synced folders.
- **Download or install errors**: check your internet connection, then run
  `build.bat` again. To start completely fresh, delete the `node_modules`
  folder first.


> [!TIP]
> **Rather use the ready-made app?** Download `Asciilands-Desktop-<version>-win-x64.zip`
> from the [Releases](../../releases) page, right-click it > **Extract All...**, then open
> the `Asciilands Desktop` folder and double-click **Asciilands Desktop.exe**.
> Tip: right-click the zip > **Properties** > tick **Unblock** first, so Windows doesn't
> warn about every file. More detail in [Using the app](#using-the-app).

---

## Using the app

### Install from a release

1. Download `Asciilands-Desktop-<version>-win-x64.zip` from the
   [Releases](../../releases) page.
2. Optional but recommended: right-click the zip > **Properties** > tick
   **Unblock** > **OK**. This stops Windows warning about every file.
3. Right-click the zip > **Extract All...** and pick a folder you can write to,
   for example `C:\Games` or your Documents. (Not `C:\Program Files`.)
4. Open the `Asciilands Desktop` folder and double-click
   **Asciilands Desktop.exe**.

If Windows says *"Windows protected your PC"*, click **More info** >
**Run anyway**. The app is not code-signed (signing costs money), so Windows
does not know it yet. If you would rather not trust a download, you can
[build it yourself](#build-it-yourself).

To update, extract the new zip to the same place and let it replace the old
files. Your `mods` folder is not touched by an update unless you overwrite it.

### What is in the folder

```
Asciilands Desktop\
  Asciilands Desktop.exe     the app (plus the files Electron needs)
  themes\                    one folder per theme
  mods\                      your own changes (custom.css, README.txt)
```

### Themes and the mods folder

- Pick a theme in the menu: **Alt > Mods > Theme** (or **Ctrl+Shift+M** in the
  world). **Original** is the game exactly as it comes.
- **themes\\** holds the installed themes. To add one, copy its folder in
  here; it shows up in the menu straight away.
- **mods\\** is yours. Your `custom.css` there is applied on top of any theme,
  and wins over it. **Alt > Mods > Edit custom.css** opens it in Notepad; save
  and the game updates at once. A file at `mods\themes\<theme>\<same path>`
  replaces that file of a theme, so your fix survives theme updates. The
  `README.txt` in that folder explains everything, with examples.
- **Alt > Mods > Enable mods** turns all of it off in one go.

### Where your login and settings are

Logins (the game's own sign-in), the app's settings and caches are kept by
Windows in `%APPDATA%\Asciilands Desktop`. Paste that into the File Explorer
address bar to open it. They are not in the app's folder, so you can move or
update the app without signing in again.

### Uninstall

1. Delete the `Asciilands Desktop` folder.
2. To also remove your login and settings, delete
   `%APPDATA%\Asciilands Desktop`.

Nothing else is installed: no registry entries, no services, no start-up items.


---

## For contributors

### How the code is laid out

```
src\main.js                window, menus, settings, link rules
src\mods.js                applies themes: stylesheets, file overrides,
                           page scripts, live reload
src\themes.js              finds themes and resolves files (themes\ + mods\)
src\paths.js               where themes\ and mods\ are
src\recolor.js             recolours the game's own stylesheets (palette.json)
src\recolor-service.js     caches that on disk and runs it in a worker thread
src\theme-audio*.js        a theme's sounds and music
src\position-read*.js      the position readout
src\game-patches.js        the game performance patches (script side)
src\page\                  small scripts that run in the game page
themes\                    the themes that are part of the project
mods\                      README.txt and an empty custom.css for releases
scripts\build.js           build: app folder, leak check, zip, checksum
docs\theme-format.md       the theme folder and theme.json format
play.bat                   run from source (installs what it needs first)
build.bat                  build a release zip
```

`play.bat` (or `npm start`) runs the app straight from the source folder,
using the project's own `themes\` and `mods\`. `npm run check` syntax-checks
every script.

The app also looks for optional local extras in a folder that is excluded by
`.gitignore`; public builds never contain it, and the build's leak check
makes sure of that.

### Making themes

See [docs/theme-format.md](docs/theme-format.md) for the folder layout and
the `theme.json` manifest. Start by copying an existing theme folder under a
new name. Only include artwork, music, sounds and fonts you are allowed to
share, with their licences in the theme's `licences\` folder.

## Licence

The code in this repository is released into the public domain under the
[Unlicense](LICENSE): use it, change it and share it however you like.

That covers only this project's own code. Asciilands itself, its art, sounds,
music and the game client the app loads from asciilands.io belong to the
Asciilands developers and are not part of this repository. Fonts and other
assets inside a theme keep their own licences (see each theme's `licences\`
folder).
