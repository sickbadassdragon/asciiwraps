# Running beside the stable app

A player may have this app (the modloader build) and the stable app (branch `main`) at the same
time. Neither may break the other, and both use the same game account. The full contract, with the
store's format and every rule, is `docs/side-by-side.md` on `main`; this page is this app's side.

## What this app has of its own

| | This app (modloader) | The stable app (2.2.2 and later) |
| --- | --- | --- |
| Profile folder | `%APPDATA%\Asciilands Desktop` | `%APPDATA%\Asciilands Desktop Stable` |
| Single-instance lock | in its profile folder | in its profile folder |
| AppUserModelID (taskbar group, pins) and `appId` | `io.github.sickbadassdragon.asciiwraps.modloader` | `io.github.sickbadassdragon.asciiwraps` |
| Updates | `index/loader.json`, into its own folder | `index/stable.json`, `<profile>\update\` |

This app must never use the stable app's profile folder or ids.

It comes three ways, and all three use the same profile folder:

- **Installer:** per user, into `%LOCALAPPDATA%\Programs\Asciiwraps Modloader`, with shortcuts and a
  Settings > Apps entry named "Asciiwraps Modloader". The stable app's installer uses its own
  folder, name and `appId`, and each closes only the processes in its own folder.
- **Portable exe:** runs from wherever it is saved, unpacking into its own folder in `%TEMP%`.
- **Zip:** unzipped anywhere. Its folder and exe are still named `Asciilands Desktop` (old copies
  update from it), so do not unzip it into `%LOCALAPPDATA%\Programs\`.

The launcher's Uninstall removes the copy it runs from and the profile folder. Uninstalling an
installed copy from Windows Settings keeps the profile folder, and removes the `asciiwraps:` link
handler only if it points at that install.

A stable app of 2.2.1 or earlier still uses this app's profile folder, so the two cannot run at the
same time until it is updated.

## The shared game account

`src/shared-account.js` is the stable app's file, unchanged: keep the two the same. It shares only
the game's sign-in cookies (hosts `api*.asciilands.io`), through
`%APPDATA%\Asciiwraps Shared\account.json`, encrypted for this Windows user. What was done is in
`<profile>\shared-account.log` (counts and times, never a cookie's value).

- **Start:** a newer store is taken before the game page loads (at most 8 seconds' wait).
- **While running:** a sign-in or sign-out is written 1.5 seconds later, or before the app quits,
  restarts or updates. An app that is already open takes the other's change at its next start.
- **Uninstalling** this app stops sharing first, then clears its own logins: the stable app stays
  signed in, and the shared folder is never deleted.

`--no-shared-account` turns it off for a run. `--shared-account-dir=<folder>` uses another folder;
quiet test runs (`ASCIIWRAPS_QUIET=1`) share nothing without it. Both are passed on after an update.

Tests: `node scripts/side-by-side-tests.js` (also part of `npm run check`).
