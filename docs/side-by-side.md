# Running beside the modloader build

A player may have this app (the stable line, "main") and the modloader build
(`asciiwraps-experimental`) at the same time. Both are Electron apps called "Asciilands Desktop",
so up to 2.2.1 they had the same identity on the PC. This page says what this app now keeps for
itself, what it keeps as it was, and the contract for the one thing the two share: the game
account. The modloader build follows the same contract from its side (its own changes are made
there; this page is what it needs).

## What each app must have of its own

| | This app (main) | Why it must differ |
| --- | --- | --- |
| Profile folder (Electron `userData`) | `%APPDATA%\Asciilands Desktop Stable` | Chromium locks a profile, the single-instance lock is kept in it (one app's start closed the other at once), and code updates (`update\code\`) are looked for there. |
| Single-instance lock | in its own profile folder | follows the profile folder |
| AppUserModelID (taskbar group, pins, notifications) | `io.github.sickbadassdragon.asciiwraps` (the `appId`) | Without one, Electron makes `electron.app.Asciilands Desktop` from the product name, the same for both: their windows shared one taskbar button. The installer already gives its shortcuts the `appId`. |
| Code updates | `<profile>\update\code\` | in its own profile folder, so the other app never finds them |
| Installer's running-app check | only processes whose exe is inside `<install folder>\` | electron-builder's own check closes every process whose path merely starts with the install folder's name (and, without PowerShell, every `Asciilands Desktop.exe`) |

The modloader build keeps `%APPDATA%\Asciilands Desktop` (the old shared folder) until its own
change. It must not use `Asciilands Desktop Stable`, the AppUserModelID above, the appId above (if
it gets an installer: that is the installer's GUID, its install folder and its Apps & features
entry), or an install folder whose name starts with `Asciilands Desktop` in the same folder. A
different exe name (not `Asciilands Desktop.exe`) also keeps electron-builder's fallback (no
PowerShell) from closing it when this app installs.

## What this app keeps as it was

So existing players keep their install, shortcuts, pins and Apps & features entry, and an update
finds and replaces the right copy:

- the `appId` (`io.github.sickbadassdragon.asciiwraps`), so the NSIS GUID, the install folder
  (`%LOCALAPPDATA%\Programs\Asciilands Desktop`) and the uninstall entry are the same;
- the product name, the exe name (`Asciilands Desktop.exe`), the shortcut and uninstall names;
- the portable exe's unpack folder (electron-builder makes a new one for each build).

The modloader build is a zip only (no installer, no portable exe, no registry entry), so none of
these collide today.

## Moving the profile folder (once)

At the first start of this version, `src/identity.js` (run by `boot.js`, before anything else)
copies `%APPDATA%\Asciilands Desktop` to `%APPDATA%\Asciilands Desktop Stable` when the new folder
does not exist yet: the Chromium profile (logins, the game's own storage with a guest character,
`Local State` with the cookie key), `settings.json` and `extras\`. Left out: caches, lock files,
crash reports, the old `update\` folder (an old code update never runs from the new folder) and
the modloader's own folders and files (`themes`, `mods`, `sounds`, `loader-update`, `mod-index`,
`mod-storage`, `far-buildings`, `recolor-cache`, `scriptmods`, `share-inbox.json`, its device
key). It is copied into a temporary folder and renamed into place at the end, so a start that is
cut off leaves nothing and the next start tries again; a file the other app holds open is left out
and counted. **The old folder is only read, never changed or deleted**: the modloader build may
still use it. What was done is in `<profile>\update\update.log` and in
`<profile>\migrated-from.json`.

Not copied when a profile is given (`--user-data-dir=...`) or in an updater test build.

This also means the modloader's uninstaller, which deletes a profile folder named
`Asciilands Desktop`, no longer takes this app's settings and logins with it.

## The shared game account

### What is shared

The game signs in through its realm's API host (`api.asciilands.io`, `api-na.asciilands.io`,
`api-ap.asciilands.io`), which keeps the session in HttpOnly cookies on that host. The shared
account is exactly the cookies whose host (without a leading dot) matches
`^api(-[a-z]{2})?\.asciilands\.io$`, except names starting `browserlands_oauth_` (a sign-in in
progress) or `__cf`, `_cf`, `cf_` (Cloudflare). Nothing else: not the game's local storage, not
settings, not other sites' cookies.

### Where and in what form

`%APPDATA%\Asciiwraps Shared\account.json` (`app.getPath('appData')` + `Asciiwraps Shared`), at
most 64 KB, UTF-8 JSON:

```json
{
  "format": "asciiwraps-shared-account",
  "version": 1,
  "updatedAt": 1797562800000,
  "state": "signed-in",
  "writer": "asciilands-desktop 2.2.1 (stable)",
  "data": "<base64>"
}
```

- `updatedAt`: when it was written, milliseconds since 1970 (UTC). Strictly increasing per writer.
- `state`: `"signed-in"` (with `data`) or `"signed-out"` (no `data`).
- `writer`: free text naming the app and version, for logs only.
- `data`: the base64 of a DPAPI blob (`CryptProtectData`, scope **CurrentUser**, optional entropy
  = the UTF-8 bytes of `asciiwraps-shared-account-v1`, no prompt). Any app of the same Windows user
  can decrypt it; nobody else can, and a changed byte fails to decrypt. Decrypted, it is UTF-8
  JSON:

```json
{
  "format": "asciiwraps-shared-account",
  "version": 1,
  "updatedAt": 1797562800000,
  "cookies": [
    { "host": "api.asciilands.io", "hostOnly": true, "name": "…", "value": "…", "path": "/",
      "secure": true, "httpOnly": true, "sameSite": "lax", "expires": 1800154800 }
  ]
}
```

  `updatedAt` must equal the outer one. `sameSite` is Electron's (`unspecified`, `no_restriction`,
  `lax`, `strict`); `expires` is Unix seconds or `null` (a session cookie). At most 20 cookies,
  values at most 4096 characters with no `;` or control characters, paths starting with `/`.

Electron's `safeStorage` cannot be used for this: its key lives in each app's own profile
(`Local State`). This app reaches DPAPI through Windows PowerShell
(`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`,
`[Security.Cryptography.ProtectedData]`), with the bytes on stdin and stdout only, never on the
command line (`src/shared-account.js`, `DPAPI_SCRIPT`). Any other DPAPI call with the same scope
and entropy reads and writes the same blobs.

### Writing

Write a temporary file in the same folder (`account.json.<random>.tmp`), then rename it over
`account.json` (retry a moment on a sharing violation; delete the temporary file on failure).
Never write a partial file in place.

### The rules for each app

Each app keeps its own record in its own profile of the store it last matched:
`{ "syncedAt": <the store's updatedAt>, "fingerprint": <sha256 of its account cookies> }` (this
app: `<profile>\shared-account.json`). The fingerprint is the sha256 of the JSON of the sorted
`[host, name, path, value]` rows; any equivalent works, as it never leaves the app.

1. **At start, before the game page loads** (this app waits at most 8 s for it): read the store's
   outside only. If it is valid and its `updatedAt` is later than `syncedAt`:
   - `signed-in`: decrypt; drop expired cookies; if any are left, replace this app's account
     cookies with them (remove the account cookies not in the store, set the rest; never touch
     other cookies); record `syncedAt` = its `updatedAt`.
   - `signed-out`: remove this app's account cookies; record it.
2. Otherwise, if this app has account cookies that differ from its record (it was signed in
   before it knew of the store, or signed in while sharing failed), or the store is missing or
   unreadable: write them (`signed-in`) and record that.
3. **While running**, whenever an account cookie changes (Electron: `session.cookies`
   `changed`), a moment later (this app: 1.5 s, so a sign-in's several cookies go together):
   if the account cookies differ from the record, write them; if none are left (signed out, or
   the server ended the session), write `signed-out`. A cookie set again with the same value
   (a new expiry only) writes nothing. A change still waiting when the app quits is written
   first.
4. Last writer wins. Apps that run at the same time do not watch the file: each takes the other's
   change at its next start.
5. A store that cannot be used never stops the app and is never taken: missing, not JSON, another
   `format`, a bad field, larger than 64 KB, data that does not decrypt (another user's, changed),
   data whose `updatedAt` differs from the outside, or a cookie that breaks the rules above. Such a
   file is replaced by the next write.
6. A store with a **higher `version`** than the app knows is left alone: neither taken nor
   overwritten, so an older app never undoes a newer one.
7. Never log a cookie's value; never put it on a command line, in an environment variable or in a
   URL. This app logs counts, times and the first 8 hex digits of the set's fingerprint
   (`<profile>\shared-account.log`).
8. Uninstalling an app never deletes the shared folder.

### Switches

- `--no-shared-account`: neither read nor written for this run.
- `--shared-account-dir=<folder>`: another folder (for tests). An updater test build always uses
  its own (`sharedDir` in its test settings, else `shared-account` beside its test profile).
- An updater test build (`scripts/build.js --update-test`, never a release) may set `appData` in
  its test settings: a scratch folder that stands in for `%APPDATA%`, so the move from
  `<appData>\Asciilands Desktop` and the store in `<appData>\Asciiwraps Shared` can be tried with a
  built app without touching the player's own folders.

Both are passed on when the app restarts itself after an update.

## Updates

- **Code updates** are stored in and read from this app's own profile only
  (`%APPDATA%\Asciilands Desktop Stable\update\code\`). `boot.js` sets the profile folder before it
  looks, so an old code update left in the old shared folder is never run, and the modloader
  build never sees this app's.
- **Full updates** (the installer) run the new Setup exe, which finds this install by the
  unchanged `appId` (GUID) and replaces it in its folder; the Apps & features entry is the same
  one. The running-app check closes only processes in this install folder. One limit: the old
  version's own uninstaller (2.2.1 and earlier), which the new installer runs first, still has
  electron-builder's prefix check; it can only matter when another app's folder name starts with
  `Asciilands Desktop` in the same folder.
- Players on a version without the updater (2.2.1 and earlier) install this version by hand, and
  its first start moves the profile as above.
