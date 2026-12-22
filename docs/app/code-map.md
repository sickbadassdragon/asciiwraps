# How the code is laid out

An Electron app with no build step for its own code: what is in `src/` is what runs. Each file starts
with a comment that says what it does and why.

## The app (`src/`)

| Files | What they do |
| --- | --- |
| `boot.js` | The entry point. Picks the code that came with the app or a newer small update ([updates.md](updates.md)) |
| `main.js` | Windows, menus and settings |
| `launcher/` | The launcher: home, Themes and mods, Browse, Recommended settings |
| `paths.js`, `migrate.js` | Where everything is kept, and the one-time copy from where old versions kept it |
| `mods.js`, `themes.js` | The mods folder, themes, `custom.css` and replaced files |
| `recolor*.js` | Recolouring the game's own styles from `palette.json` |
| `sound-packs.js`, `theme-audio*.js`, `audio-catalog.js` | Sound packs, and theme sounds and music |
| `pack-install.js` | Installing `.theme` and `.asciisound` files, with its own careful zip reader |
| `scriptmod-format.js`, `mod-signing-key.js`, `device-key.js` | The `.asciimod` format and its signatures |
| `scriptmods.js`, `scriptmod-runtime.js` | Approving mods, running them, and the `asciiwraps` object they get ([mod-internals.md](mod-internals.md)) |
| `mod-broker.js`, `mod-policy.js`, `public-api.js`, `mod-storage.js` | What a running mod may reach: network, the game's public API, its own storage |
| `mod-folder.js`, `mod-index.js` | Installing, updating and removing mods from the signed list ([mod-index.md](mod-index.md)) |
| `share-*.js` | Share links |
| `game-patches.js` | Applying a mod's edits to the game's scripts as they load ([game-changes.md](game-changes.md)) |
| `position-reader.js`, `position-readout.js`, `page/`, `preload.js` | The parts that run in the game's page |
| `far-buildings*.js`, `photo-save.js` | The app's side of Far terrain and Screenshot camera |
| `recommend.js` | Recommended settings |
| `loader-update*.js` | The app's own updates ([updates.md](updates.md)) |
| `shared-account.js` | The sign-in shared with Main. Keep it the same as the file on `main` ([side-by-side.md](side-by-side.md)) |
| `uninstall*.js` | The uninstaller and the safety check on every path it may delete |

## Everything else

| Folder | What is in it |
| --- | --- |
| `builtin-mods/` | Our own mods: the speed fixes that come with the app, and the ones players get from the list. For mods that change the game's scripts, edit `patches.src.js`; `patches.json` is made from it |
| `index/` | The signed lists released apps read. **Pushing a change here reaches players at their next start** |
| `themes/` | Our own theme, offered in the app's list. The download has no themes in it |
| `mods/` | The README the app puts in a player's mods folder |
| `examples/` | Small mods, a theme and a sound pack to learn from |
| `web/` | The code of the theme and sound pack creators. They are being rebuilt for the website; the tests use parts of it |
| `scripts/` | Building, signing, publishing and the tests |

## Commands

| Command | What it does |
| --- | --- |
| `play.bat` or `npm start` | Runs the app from source. Add `-- --user-data-dir=<folder>` for a separate profile |
| `npm run check` | Checks every script and runs all the tests |
| `build.bat` | Builds the app ([building.md](building.md)) |
| `npm run sign-mod -- <folder>` | Signs a mod and writes its `.asciimod` ([signing.md](../making-mods/signing.md)) |
| `npm run sign-builtin-mods` | Rebuilds and signs everything in `builtin-mods/` |
| `npm run build-index` | Builds and signs the mod list ([mod-index.md](mod-index.md)) |
| `npm run build-loader-index` | Builds and signs the update list ([updates.md](updates.md)) |
| `npm run leak-check:repo` | Looks for private keys, and for words from your own optional list, in everything git would share |

Signing and publishing need the private key, which is never in this repository.

Set only when running from source, `ASCIIWRAPS_TEST_MOD_PUBKEY=<file>` also trusts a test key for mods,
and `ASCIIWRAPS_UNINSTALL_DRY_RUN=1` makes Uninstall write its script without running it.
