# Updates

The released app updates itself. At each launch it reads a signed list of the latest release on its
channel; when that is newer than the running version, the launcher's home screen shows **Asciiwraps
Modloader is out of date: <current> → <new>.** and an **Update** button that says how big the
download is. Nothing is downloaded or replaced until the player presses it.

## Which update a copy takes

A release has four downloads that carry the app, all made from one checked folder
([building.md](building.md)): `Asciiwraps-Modloader-Setup-<version>.exe` (installer),
`Asciiwraps-Modloader-<version>-portable.exe`, `Asciiwraps-Modloader-<version>-win-x64.zip`, and
`Asciiwraps-Modloader-<version>-app.asar` (the app's own code, the small update).

| The new release | Installed copy | Portable copy | Unzipped copy |
| --- | --- | --- | --- |
| Same Electron and same bundled themes | small update: `app.asar` only (a few MB) | the same | the same |
| Anything else | downloads and runs the new Setup exe, silently | downloads the new exe and swaps the file | downloads the zip and swaps its files |

A copy run from source checks nothing. A copy that cannot update itself (a folder it cannot write
to, or the list names no file for it) is offered the release page instead.

The code is `src/loader-update.js` (the list, the checks, the downloads, the portable exe's swap),
`src/boot.js` (the entry point, which runs a stored small update), `src/loader-update-helper.js`
(the zip copy's swap) and `src/launcher/`. The tests are `scripts/loader-update-tests.js`, part of
`npm run check`.

## The list

`index/loader.json` in this repository, fetched from the same address as the mod index
(`INDEX_BASE_URL` in `src/mod-index.js`, the `modloader` branch's `index/`):

```json
{
  "format": 1,
  "kind": "loader",
  "sequence": 3,
  "channels": {
    "experimental": {
      "version": "1.3.5",
      "url": ".../releases/download/v1.3.5/Asciiwraps-Modloader-1.3.5-win-x64.zip",
      "sha256": "...", "size": 162522934,
      "code": { "url": ".../Asciiwraps-Modloader-1.3.5-app.asar", "sha256": "...", "size": 3420000,
                "electron": "45.5.0", "themes": "<fingerprint of resources\\themes>" },
      "installer": { "url": ".../Asciiwraps-Modloader-Setup-1.3.5.exe", "sha256": "...", "size": 111100000 },
      "portable": { "url": ".../Asciiwraps-Modloader-1.3.5-portable.exe", "sha256": "...", "size": 111000000 }
    },
    "stable": { "version": "2.2.1", "url": "...", "sha256": "...", "size": 161814506 }
  }
}
```

`url`, `sha256` and `size` are the zip. `code`, `installer` and `portable` are optional. Released
1.3.4 reads only the zip fields and ignores the rest, so **the zip's inside must not change**: one
folder `Asciilands Desktop\`, `Asciilands Desktop.exe`, `package.json` `productName`
`Asciilands Desktop`, and a `shipped-files.json` naming exactly the zip's files. Players see the
name "Asciiwraps Modloader" (`src/app-name.js`); those internal names stay.

An entry may also have `notes` (at most 500 characters). Either channel may be missing. Beside the
list, `index/loader.json.sig`: base64 Ed25519 by the official mod key (`src/mod-signing-key.js`)
over

    "asciiwraps-loader-v1\n" + the file's exact bytes

The mod index signs under another label, so a signature on one can never pass for the other.

## The rules

- **Signature and sequence:** the list is used only when it verifies with the official key (never
  this PC's developer key) and its `sequence` is not lower than the highest the app accepted before
  (`userData\loader-update\state.json`); the same sequence only with the same bytes. An old list
  served again can never bring back an old release.
- **Channel:** `package.json` `"asciiwrapsChannel"` (`"experimental"` on this branch). Without it
  (releases made before it existed), 1.x is experimental and anything else stable. The stable line
  should add `"asciiwrapsChannel": "stable"` when it takes the updater in; until then its 2.x
  version makes it stable anyway. electron-builder keeps the field in the packaged `package.json`.
- **Version:** only a higher semver than the running one is offered; never the same or an older
  one. Experimental (1.x) and stable (2.x) never update into each other: each reads only its own
  entry, and the downloaded app's own `package.json` (read from its `app.asar`) must name the same
  channel and exactly the listed version.
- **Address:** every file must be an https release asset of `sickbadassdragon/asciiwraps` on
  `github.com`, in the release of the listed version, with the right ending (`.zip`, `.asar`,
  `.exe`). Redirects are followed by hand and every hop must stay on GitHub's hosts; no cookies,
  nothing about the player.
- **Download:** only after **Update** is pressed and confirmed. It must have exactly the listed size
  and sha256, or it is deleted and the error is shown (with **Try again**).
- **Unzipping** (zip copies): with the app's own zip reader. Unsafe names, encrypted entries and
  oversized archives are refused; every entry is checked against its size and CRC; the files must
  be exactly those `shipped-files.json` names.

## The small update (`app.asar`)

`app.asar` holds `package.json`, `src\`, the bundled mods and `node_modules\`. The new one is
saved, not swapped in:

    %APPDATA%\Asciilands Desktop\loader-update\code\app-<version>-<token>.asar

with `current.json` (the signed list it came from) beside it. The app restarts, and at every start
`src/boot.js` runs that file only if the signature still verifies, the list names exactly this file
(size and sha256) for this channel and Electron, its version is higher than the copy's own and not
disabled. Otherwise the copy's own code runs.

**Start guard:** a version that throws while starting, or shows no window within a minute, is
disabled at once and the copy's own code starts again. A version that was killed or crashed during
two starts in a row is disabled too. A disabled version never runs again and is not offered as a
small update; a full update of it still is.

**Not in `app.asar`:** Electron itself and `resources\themes\`. A small update cannot change them,
so the app takes it only when its Electron matches `code.electron` and its own themes match the
`code.themes` fingerprint; a release that changes either is a full update for everyone. (Players
can also get theme changes without an app update, through the mod index's `looks` list.)

`src/boot.js` itself always comes from the installed files. **A release that changes `boot.js` must
be published with `--full-only`.**

The installed, portable and unzipped copies share the profile folder, so a small update taken by
one is also used by another whose own version is older.

For an installed copy the version in Settings > Apps follows the code that runs.

## The installed copy's full update

The Setup exe is downloaded to `loader-update\`, checked, and run with `/S --updated --force-run`
once the app is quitting. It installs over the same folder and starts the new version. The download
is deleted at the next start; if the old version is still running then, the home screen says the
update did not finish.

## The portable copy's full update

The portable exe unpacks itself into a folder in `%TEMP%` and runs from there. The new exe is
downloaded **beside the player's exe** (`<exe>.download-<token>`), checked, and a helper (the app's
own exe run as Node) is started before the app quits. Once the old exe is no longer held, the helper
renames it to `<exe>.old-<token>`, puts the new one in its place and starts it. If that fails, the
old one is put back and started. The next start deletes the `.old-` file and the old `%TEMP%`
folder. The file keeps the name the player gave it.

A restart (after a small update, or for a setting that needs one) goes through a small PowerShell
waiter that starts the saved exe again once the old one has finished, never the copy in `%TEMP%`.

## The zip copy's swap (full update)

Windows cannot replace a running exe, so the app hands the swap to a helper and quits:

1. The app writes `loader-update-helper.js` (as `helper-<token>.js`) and a job file into `userData\loader-update\`, checks
   that the **staged new exe** can run as Node (`ELECTRON_RUN_AS_NODE=1`, a short probe; a build
   with Electron's RunAsNode fuse off would fail here, before anything changes), starts it detached
   with the helper, and quits (every window is destroyed so no page can hold the app open).
2. The helper waits (by pid, at most 120 s) for the old app to exit; if it does not, nothing is
   changed.
3. It reads the old and the new `shipped-files.json`. If a new file's place is taken by a file the
   old list does not name, it stops before anything changes.
4. It moves the old app's own files (old list only) into `<app>\_update-backup-<token>\` (same
   drive: a rename; retried while Windows still holds a file), and removes the old list's folders
   that are left empty.
5. It copies the new files in (copied, not moved: the staged exe is running the helper), never over
   an existing file.
6. It starts the new exe with `--asciiwraps-updated=<token>` and waits (at most 90 s) for it to
   write `userData\loader-update\started-<token>` (main.js does once the launcher is up). Success:
   the backup is deleted. If the new exe will not start, or exits before it says it started, the
   helper deletes the files it copied, moves the backup back, and starts the old exe with
   `--asciiwraps-update-failed=<token>`; the old app then shows why on the home screen. The backup
   is deleted only when every file went back. Still running at 90 s without the marker counts as
   started; the backup is then kept for the next start to delete.

At each start the released app deletes earlier updates' leftovers (staging folders, downloads,
helper files and `_update-backup-<token>` folders). Files the old `shipped-files.json` does not
list are never touched.

The helper is plain Node run by the **staged new exe**, so the same file is tested with `node` and
nothing else is needed on the PC.

Everything is logged to `userData\loader-update\update.log` (the portable swap, `boot.js`) and
`update-<token>.log` (the zip swap).

**Never touched by any update:** anything in `%APPDATA%\Asciilands Desktop` other than
`loader-update\` (settings, logins, themes, sound packs and mods).

## Publishing an update

1. Set `"version"` in `package.json` (keep `"asciiwrapsChannel"`) and build: `build.bat --public`
   ([building.md](building.md)). Without `--public` the files are not for release.
2. Build and sign the list from the files in `dist\`:

       npm run build-loader-index -- --channel experimental --zip dist\Asciiwraps-Modloader-<version>-win-x64.zip

   Add `--full-only` if `src/boot.js` changed since the last release, and `--notes "..."` for a
   short note. It checks the zip the way the app does and that the other files are of the same
   build, then writes the channel's entry (keeping the other channel's), raises the sequence and
   signs it with the private key (`ASCIIWRAPS_MOD_KEY`, else
   `%USERPROFILE%\.asciiwraps\mod-signing-key.pem`). It refuses an older version, and the same
   version with other bytes.
3. Check: `node scripts/build-loader-index.js --check --zip <the zip>` and `npm run check`.
4. Create the GitHub release `v<version>` (a pre-release for the experimental line) and upload
   **exactly those files**: the Setup exe, the portable exe, the zip, the `app.asar` and
   `SHA256SUMS.txt`. Do not rebuild after step 2: the list names their bytes.
5. Then push `index/` to the `modloader` branch. Players see the update at their next launch.

For a release that is already published and whose zip is not on this PC, the zip's values can come
from GitHub's asset digest (`--version`, `--asset-name`, `--asset-sha256`, `--asset-size`); that
entry has no `code`, `installer` or `portable`.
