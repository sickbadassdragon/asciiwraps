# Loader updates

The released app (the loader) can update itself. At each launch it reads a signed list of the latest
release on its channel; when that is newer than the running version, the launcher's home screen
shows **This loader is out of date: <current> → <new>.** and an **Update** button. Nothing is
downloaded or replaced until the player presses it.

The code is `src/loader-update.js` (the list, the download, the checks, the app's side),
`src/loader-update-helper.js` (the swap, run after the app has quit) and the launcher's home screen
(`src/launcher/`). The tests are `scripts/loader-update-tests.js` (in `npm run check`). The list is
built and signed by `scripts/build-loader-index.js`.

## The list

`index/loader.json` in this repository, fetched from the same address as the mod index
(`INDEX_BASE_URL` in `src/mod-index.js`, the `modloader` branch's `index/`):

```json
{
  "format": 1,
  "kind": "loader",
  "sequence": 2,
  "generated": "2026-12-13T06:47:59.064Z",
  "channels": {
    "experimental": {
      "version": "1.3.0",
      "url": "https://github.com/sickbadassdragon/asciiwraps/releases/download/v1.3.0/Asciilands-Desktop-1.3.0-win-x64.zip",
      "sha256": "d0d940ef…",
      "size": 182480399
    },
    "stable": { "version": "2.2.1", "url": "…/v2.2.1/Asciilands-Desktop-2.2.1-win-x64.zip", "sha256": "…", "size": 161814506 }
  }
}
```

An entry may also have `notes` (short text, at most 500 characters). Either channel may be missing.
Beside it, `index/loader.json.sig`: base64 Ed25519 by the official mod key (`src/mod-signing-key.js`)
over

    "asciiwraps-loader-v1\n" + the file's exact bytes

The mod index signs `"asciiwraps-index-v1\n" + kind + "\n" + bytes`, so a signature on one of its
files can never pass for the loader list, nor the other way round (tested).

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
- **Address:** the entry's `url` must be an https `.zip` release asset of
  `sickbadassdragon/asciiwraps` on `github.com` (no port, user name, query). Redirects are followed
  by hand and every hop must stay on GitHub's hosts (`ALLOWED_HOSTS` in `src/mod-index.js`); no
  cookies, nothing about the player.
- **Download:** only after **Update** is pressed (and confirmed: the dialog says the game will
  close when it is open). Streamed to `userData\loader-update\download-<token>.zip`, at most 1 GiB
  (`LIMITS.zip`), with progress on the home screen; it must have exactly the listed size and
  sha256, or it is deleted and the error is shown in the same place (with **Try again**).
- **Unpacking:** with the app's own zip reader (`src/pack-install.js` `readZipIndex`): names that are
  absolute, climb out with `..`, have a drive letter, a backslash, a colon or a device name are
  refused, as are encrypted entries, zip64 and more than 2,000 entries; at most 2 GiB unpacked.
  Every entry is streamed to disk and checked against its declared size and CRC. Everything must
  sit in the one top folder `Asciilands Desktop\`, which must hold `Asciilands Desktop.exe`,
  `resources\app.asar` and `resources\shipped-files.json`, and that list must name exactly the
  files in the zip. It is unpacked to `userData\loader-update\stage-<token>\`.
- **Where it can update:** the app must be the released folder (the exe with
  `resources\shipped-files.json` beside it) and able to write to that folder and its `resources\`
  (checked with a test file before anything is downloaded). Otherwise (say, under Program Files,
  or the single-file build) the home screen says so and offers **Download page** (the release page
  in the browser) instead.
- **Run from source:** nothing is checked or shown (a line in the console).

## The swap

Windows cannot replace a running exe, so the app hands the swap to a helper and quits:

1. The app writes `loader-update-helper.js` and a job file into `userData\loader-update\`, checks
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

Everything is logged to `userData\loader-update\update-<token>.log` (the five newest are kept), and
the outcome to `result-<token>.json`. At each start the released app deletes earlier updates'
leftovers: staging folders, downloads, job and helper files, and `_update-backup-<token>` folders
directly in its own folder (never the current update's).

**Never touched:** anything in `%APPDATA%\Asciilands Desktop` other than the app's own
`loader-update\` folder (settings, logins, themes, sound packs and mods stay as they are), and any
file in the app's folder that the old `shipped-files.json` does not list.

**Why the staged exe as Node, not a script:** the helper is plain Node (only Node's own modules),
so the very same file is tested with `node` in `scripts/loader-update-tests.js` (success, rollback,
files in the way, an app that does not close), and it needs nothing else on the PC: no PowerShell
(execution policy, antivirus heuristics on hidden scripts, quoting of paths) and no `.bat`. The new
exe is the one runtime that is certain to be there and not about to be moved: the old exe is moved
into the backup, while the staged copy stays where it is and is only read from. It runs with
`ELECTRON_NO_ASAR=1` (and sets `process.noAsar`), so `app.asar` is handled as the file it is.

## Publishing an update

1. Bump `"version"` in `package.json` (keep `"asciiwrapsChannel"`), and build the public zip:
   `build.bat` or `node scripts/build.js --public`. This gives
   `dist\Asciilands-Desktop-<version>-win-x64.zip` and `dist\SHA256SUMS.txt`.
2. Create the GitHub release `v<version>` of `sickbadassdragon/asciiwraps` (a pre-release for the
   experimental line) and upload **exactly that zip** (and SHA256SUMS.txt). Do not rebuild after
   this: the list names the zip's bytes.
3. Build and sign the list:

       npm run build-loader-index -- --channel experimental --zip dist\Asciilands-Desktop-<version>-win-x64.zip

   It unpacks the zip with every check the app makes, reads the version and channel from its
   `app.asar`, and writes that channel's entry (the release address
   `https://github.com/sickbadassdragon/asciiwraps/releases/download/v<version>/<zip name>`, sha256,
   size; `--notes "..."` for a short note), keeping the other channel's. The sequence goes up by one
   and it is signed with the private key (`ASCIIWRAPS_MOD_KEY`, else
   `%USERPROFILE%\.asciiwraps\mod-signing-key.pem`; never printed). It refuses an older version
   than the one listed, and the same version with other bytes.

   For a release that is published but whose zip is not on this PC, the values can come from
   GitHub's own asset digest (`gh release view v<version> --json assets`):

       node scripts/build-loader-index.js --channel stable --version <x.y.z> --asset-name <zip name> --asset-sha256 <hex> --asset-size <bytes>

   The zip is then not unpacked or checked, so prefer `--zip`.
4. Check: `node scripts/build-loader-index.js --check --zip <the zip>` and `npm run check`.
5. Push `index/` to the `modloader` branch. Players see the update at their next launch.
