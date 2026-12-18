# Updates and release files

Asciilands Desktop (the stable line, 2.x) can update itself. It has no launcher screen, so it asks
with a Windows message box: at every start of a released build it reads a signed list of the latest
release in the background, and when that is newer than the running version, a box over the game
window says

> **Asciilands Desktop is out of date: 2.2.1 → 2.3.0.**
> (the release notes, if any)
> … Do you want to update now?
> **[Update]** **[Not now]**

There is no "don't ask again": the box comes back at every start until the player updates. The game
keeps loading behind it. Nothing is downloaded or changed before the player presses **Update**. If
the check fails (offline, GitHub not answering, a list that does not verify), the player sees
nothing; the reason is written to the log.

Most releases only change the app's own code, so most updates are **code updates**: when the new
release was built with exactly the same Electron as the running copy, **Update** downloads only the
new `app.asar` (the app's code, about 0.3 MB, instead of the 100-160 MB installer, portable exe or
zip), checks it, stores it in the player's profile and restarts the game, which then runs the new
code. That takes a few seconds and works for every kind of copy, the unzipped one included. When the
release has another Electron, the full update below is used instead.

The code is `src/update.js` (the list, the download, the checks, the code updates and their start
guard, the portable exe's helper), `src/boot.js` (the entry point: which code runs), the `updates`
part of `src/main.js` (the boxes, the taskbar progress, quitting, restarting), `src/update-key.js` (the official public
key) and `build/installer.nsh` (the installer's folder). The tests are `scripts/update-tests.js`
(run by the local `scripts/check.js`). The list is built and signed by `scripts/build-update-index.js`.

## The release files

`build.bat` (or `node scripts/build.js`) makes three files for players in `dist\`, all from the same
checked app folder, plus the code update, `SHA256SUMS.txt` with the sha256 of all four, and
`build-info.json` (the version and the exact Electron version, asked from the built exe):

| File | What the player does | How **Update** works |
| --- | --- | --- |
| `Asciilands-Desktop-Setup-<version>.exe` | Runs it once. | Downloads the new Setup exe and runs it silently. |
| `Asciilands-Desktop-<version>-portable.exe` | Saves it anywhere and runs it. | Downloads the new exe and puts it in the old one's place. |
| `Asciilands-Desktop-<version>-win-x64.zip` | Unzips it anywhere and runs `Asciilands Desktop.exe`. | Opens the release page in the browser. |
| `Asciilands-Desktop-<version>-app.asar` | Nothing: it is not for running. | It is the code update every copy above takes when its Electron is the same (below). |

**The installer** (electron-builder's NSIS, one click, per user): no admin prompt, no questions. It
installs into `%LOCALAPPDATA%\Programs\Asciilands Desktop` (the per-user "Program Files"; an
existing install stays where it is), adds Start menu and desktop shortcuts, starts the game when it
is done, and registers an uninstaller under **Settings > Apps > Installed apps** and **Control
Panel > Programs and Features** (`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\…`).
Uninstalling removes the program and its shortcuts but keeps the player's settings and logins in
`%APPDATA%\Asciilands Desktop Stable` (`deleteAppDataOnUninstall: false`; until 2.2.1 it was
`%APPDATA%\Asciilands Desktop`, shared with the modloader build: [side-by-side.md](side-by-side.md)).

**The portable exe** (electron-builder's `portable` target) is one file that unpacks itself to a
temporary folder at each start; it keeps its settings in `%APPDATA%\Asciilands Desktop Stable` like
the others.

**Nothing is code-signed** (there is no certificate). The first time a player runs either exe,
Windows SmartScreen may say "Windows protected your PC"; **More info > Run anyway** starts it. A
browser may also warn about downloading an uncommon exe. The zip has the same app and fewer
warnings. Updates the app downloads itself are checked against the signed list instead (below);
they are not marked as downloaded from the internet, so Windows does not show that prompt for them.

## How Update works

- **Code update** (any copy, when the list's `code.electron` is exactly the running Electron and the
  start guard has not disabled that version): the box says it is a small update that takes a few
  seconds. The release's `app.asar` is downloaded into `%APPDATA%\Asciilands Desktop Stable\update\code\`
  (the same address, host, redirect, size and sha256 rules as below), checked to be that version of
  the stable line, and stored as `app-<version>-<token>.asar` with a record (`current.json`); then the
  app restarts. An installer copy's entry in **Settings > Apps** then shows the new version (its
  `DisplayVersion` only). Details: "Code updates" below.
- **Installer copy** (the app's folder holds `Uninstall Asciilands Desktop.exe`): the new
  `Asciilands-Desktop-Setup-<version>.exe` is downloaded into `%APPDATA%\Asciilands Desktop Stable\update\`
  while the game keeps running (progress on the taskbar button). Once it has exactly the signed
  size and sha256, it is started as `Setup.exe /S --updated --force-run` and the app quits. The
  installer (per user, so no UAC prompt) waits for the app to close, replaces it in place, and
  starts the new version. At that start the app notes that the update arrived and deletes the
  downloaded Setup exe. If the old version starts again instead (the install did not finish), it
  says so once and asks again.
- **Portable copy** (`PORTABLE_EXECUTABLE_FILE`, set by the portable exe, names the file the player
  saved): the new exe is downloaded next to it as `<name>.exe.download-<token>` while the game keeps
  running, and checked. The portable exe is a small stub that unpacks the app to `%TEMP%`, runs it
  and waits; it keeps its own file open until it exits, so the file cannot be renamed or replaced
  while the game runs. So the app starts a small helper (its own exe run as Node,
  `ELECTRON_RUN_AS_NODE`, after checking that this works) and quits. Once the stub has let go of
  its file (the helper retries for up to 2 minutes), the helper renames the old exe to
  `<name>.exe.old-<token>`, moves the new one into its name and starts it. If the new one cannot
  be put in place, the old one is put back; if the old one never lets go, nothing is changed and
  the download is deleted; either way the old version is started again and says the update did not
  finish. At the next start the `.old-` file and the old version's leftover temp folder are
  deleted. If the folder the exe is in cannot be written to (say, a protected folder), Update opens
  the release page instead.
- **Unzipped copy:** replacing a whole folder safely needs a list of the app's own files (so a
  player's files in that folder are never touched), staging and a rollback. The modloader line has
  that machinery; the stable line chose the simple, safe option: **Update** opens the release page in
  the browser, and the player downloads the new zip (or switches to the installer). The box says so
  before the player chooses.
- **Run from source** (`npm start`): nothing is checked (one line in the console).

On any failure before the installer or the helper starts (no network, a wrong size or sha256, a
folder that cannot be written, a helper that cannot run), the download is deleted, an error box says
what happened, and the running version is left exactly as it was.

Everything is logged to `%APPDATA%\Asciilands Desktop Stable\update\update.log` (with the version that
wrote each line; above 256 KB it moves to `update.log.1`). The same folder holds `state.json` (the
highest list sequence accepted), during an update `pending.json`, and `code\` (code updates).

## Code updates

**Where the code lives.** A copy's own code is its `resources\app.asar` (the "shipped" code:
`package.json`, `src\`, `optimizations\`); the rest of a release (about 350 MB unpacked) is Electron,
which does not change between releases built with the same Electron. A code update is a newer
`app.asar`, kept in the player's profile, never in the program folder (so it needs no rights there
and works for the portable exe too, whose program folder is a temporary one):

    %APPDATA%\Asciilands Desktop Stable\update\code\
      app-2.3.0-<token>.asar   the code update (an .asar, so require() can load from inside it)
      current.json             { format, version, file, sha256, size, electron,
                                 list: the signed stable.json it came from (exact bytes, base64), sig }
      guard.json               the start guard: { starting: { version, count }, disabled: [...] }

Electron's own `fs` treats a path ending in `.asar` as a folder; the updater writes, hashes, renames
and deletes these files with Electron's `original-fs`, which sees them as files.

**How it is loaded.** `package.json` `"main"` is `src/boot.js`. At every start, before anything else,
it reads `current.json` and runs the code update only if all of this holds; otherwise it runs the
shipped code:

- the list kept in the record verifies (Ed25519, label `asciiwraps-stable-v1\n`) with the key the
  shipped code trusts (the official key; a test build's own test key only), and its `code` entry
  and version are exactly the record's;
- its `electron` is `process.versions.electron`;
- its version is higher than the shipped one and not disabled by the start guard;
- the stored file has exactly the signed size and sha256 (read and hashed at this start: about
  0.3 MB, a millisecond or two), and its `package.json` is that version of the stable line (and an
  updater test build only if the shipped one is).

So a file changed or swapped by another program, a record pointing elsewhere or a damaged file never
runs. Then `boot.js` sets the app's version (`app.setVersion`) and app path to the code update's and
requires `src/main.js` from inside it: `__dirname`, `require('../package.json')`, the window's
preload, `optimizations\` and the game page's files all resolve inside that `.asar` (checked end to
end). `main.js` reads what `boot.js` decided from `global.asciiwrapsBoot`. Nothing in `boot.js`
throws; every problem falls back to the shipped code, with the reason in `update.log` (`code: ...`).

**The start guard.** A code update that cannot start must never leave a player without a game:

- Before it runs, `guard.json` counts one more unfinished start of that version. As soon as its game
  window has loaded something (the game, or Chromium's error page when offline), the count goes
  back to 0.
- An uncaught exception before that, or no window at all a minute after the app is ready, disables
  that version at once: logged, and the app starts again with the shipped code.
- A clean quit before the window loaded (the player closed it early) takes its start back, so
  closing the game early is never read as a crash, however often it happens.
- A start that never finished (the game was killed, or crashed natively, before its window loaded)
  stays counted. When a start finds **2** in a row, that version is disabled and the shipped code
  runs. Two, not one: a single unfinished start can be the player ending a slow start, a power cut
  or a forced shutdown, and the common failures (a JavaScript error, no window) are already caught
  at the first start above.
- A disabled version never runs again and is never offered as a code update again; the box then
  offers the full update of that version, and a later code update can still be taken.

**Cleaning up.** At each start: stored code updates other than the one running are deleted; when the
shipped code runs (after a full update to the same or a newer version, or because the stored one is
of no use), the stored ones and their record are deleted, and disabled versions the shipped one has
caught up with are forgotten. Nothing else in the profile (settings, logins) is touched.

**Restarting.** Installer and unzipped copies restart with Electron's `app.relaunch()`. The portable
exe unpacks itself into a fixed folder in `%TEMP%` and deletes that folder once the app has quit, so
starting it again at once would race that; a hidden PowerShell command (run from System32, not from
that folder) waits for the old portable stub to exit, then starts the portable exe again. It is
started in two steps (a short launcher starts the waiter with no window), because PowerShell started
detached does not run at all and a plain child is ended together with the app. If it cannot be
started, the player is asked to start the game again; the stored update is used then.

## The list

`index/stable.json` on the **`modloader` branch** of `sickbadassdragon/asciiwraps`, fetched from
`https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/stable.json` (the
same folder the modloader line reads its own lists from; it does not read this one):

```json
{
  "format": 1,
  "kind": "stable",
  "sequence": 1,
  "generated": "2026-12-20T12:00:00.000Z",
  "version": "2.3.0",
  "notes": "Optional, at most 500 characters.",
  "assets": {
    "installer": { "url": "https://github.com/sickbadassdragon/asciiwraps/releases/download/v2.3.0/Asciilands-Desktop-Setup-2.3.0.exe", "sha256": "…", "size": 101234567 },
    "portable":  { "url": "https://github.com/sickbadassdragon/asciiwraps/releases/download/v2.3.0/Asciilands-Desktop-2.3.0-portable.exe", "sha256": "…", "size": 100987654 },
    "zip":       { "url": "https://github.com/sickbadassdragon/asciiwraps/releases/download/v2.3.0/Asciilands-Desktop-2.3.0-win-x64.zip", "sha256": "…", "size": 161814506 }
  },
  "code": { "url": "https://github.com/sickbadassdragon/asciiwraps/releases/download/v2.3.0/Asciilands-Desktop-2.3.0-app.asar", "sha256": "…", "size": 293888, "electron": "45.5.0" }
}
```

`code` is optional and was added without changing `format` (a list without it offers only full
updates; no released version reads these lists yet). `code.electron` is the exact Electron version
of the build (`build-info.json`, which `build.js` asks the built exe for). The `app.asar` is
uploaded as it is, not compressed: it is small, and an uncompressed file needs no unpacking step
(with limits of its own) before it can be checked and run.

Beside it, `index/stable.json.sig`: base64 Ed25519 by the official key (the same key as the
modloader line's lists and official mods; its public half is `src/update-key.js`) over

    "asciiwraps-stable-v1\n" + the file's exact bytes

The modloader line signs its lists over other labels (`asciiwraps-loader-v1\n`,
`asciiwraps-index-v1\n<kind>\n`), so no other signed file can pass for this one (tested).

The rules the app applies:

- **Signature and sequence:** used only when it verifies with the official key and its `sequence`
  is not lower than the highest accepted before (`update\state.json`); the same sequence only with
  the same bytes. An old list served again can never bring back an old release.
- **Version:** only a strictly higher semver than the running one is offered, and only to a stable
  build (`package.json` `"asciiwrapsChannel": "stable"`; the 1.x modloader line has its own
  updater). Never the same or an older version.
- **Code or full:** a code update only when `code.electron` equals the running Electron and that
  version has not been disabled by the start guard on this PC; otherwise the full update for this
  kind of copy.
- **Addresses:** each asset's `url` must be https on `github.com`, a release asset of
  `sickbadassdragon/asciiwraps` under the tag `v<version>` of the list's version, with the right
  type (`.exe` for installer and portable, `.zip` for zip, `.asar` for code); no port, user name or
  query. Redirects are followed by hand and every hop must stay on GitHub's hosts (`github.com`,
  `objects.githubusercontent.com`, `release-assets.githubusercontent.com`,
  `raw.githubusercontent.com`). No cookies, no referrer, nothing about the player: the requests are
  plain GETs of public files.
- **Download:** only after **Update**; at most 1 GiB (a code update at most 32 MiB); it must have
  exactly the signed size and sha256, or it is deleted before anything runs or moves.

## Publishing an update

Nothing here is automatic: these are the steps, in order.

1. Bump `"version"` in `package.json` (keep `"asciiwrapsChannel": "stable"`), commit, and build:
   `build.bat` (or `node scripts/build.js`). `dist\` then holds the Setup exe, the portable exe,
   the zip, the code update `Asciilands-Desktop-<version>-app.asar`, `SHA256SUMS.txt` and
   `build-info.json`.
2. Create the GitHub release `v<version>` of `sickbadassdragon/asciiwraps` (a normal release, not a
   pre-release) and upload **exactly those four files** and `SHA256SUMS.txt`, with their names
   unchanged (`build-info.json` is not uploaded). Do not rebuild after this: the list names these
   files' bytes. For example:

       gh release create v<version> --repo sickbadassdragon/asciiwraps --target main --title "Asciilands Desktop <version>" --notes-file <notes.md> dist\Asciilands-Desktop-Setup-<version>.exe dist\Asciilands-Desktop-<version>-portable.exe dist\Asciilands-Desktop-<version>-win-x64.zip dist\Asciilands-Desktop-<version>-app.asar dist\SHA256SUMS.txt

   (The release notes can say that the `.asar` is the app's automatic update, not a download.)
3. Build and sign the list (the private key is read from `ASCIIWRAPS_MOD_KEY`, else
   `%USERPROFILE%\.asciiwraps\mod-signing-key.pem`; never printed):

       npm run build-update-index -- --notes "One short line for the box."

   It reads the four files from `dist\`, checks them against `SHA256SUMS.txt` (and the `app.asar`'s
   own version and channel, and the Electron version in `build-info.json`), and writes
   `index\stable.json` and `index\stable.json.sig` here (the sequence one higher than the last).
   It refuses an older version than the one listed, the same version with other bytes, and a key
   the app does not trust. `index\` in this branch is only where the file is made; the app never
   reads it from here.
4. Check: `node scripts/build-update-index.js --check --dist dist` (the list verifies with the
   app's key and names exactly the files in `dist\`, the code update with the build's Electron).
   Optionally compare with GitHub's own digests:
   `gh release view v<version> --repo sickbadassdragon/asciiwraps --json assets`.
5. Copy `index\stable.json` and `index\stable.json.sig` into the `index/` folder of the
   **`modloader`** branch (next to `loader.json` and the mod lists; leave those as they are),
   commit and push that branch. Players see the update at their next start (raw.githubusercontent.com
   may cache the old copy for a few minutes).

The first release with the updater cannot update anyone by itself: 2.2.1 and older have no
updater, so their players must download the new version once by hand. From then on each release
only needs steps 1-5.

To withdraw a bad release, publish a newer version (the app never goes back a version, and a list
with a lower sequence is refused). A code update that does not start is caught by the start guard
on each player's PC, but publish a fixed version anyway.

Updating Electron (`devDependencies.electron`) needs nothing special: that release's
`code.electron` differs, so players take its full update once, and code updates again after that.
The code updates also rely on `src/boot.js` loading `src/main.js` from inside the stored `app.asar`
and on `global.asciiwrapsBoot.loaded()`: keep both in future versions.

## Testing

`node scripts/check.js` runs `scripts/update-tests.js` (plain node, mocked network, temporary folders, keys
made for the run).

An end-to-end test needs builds that read a local list. They are made only like this, never by a
release build:

    node scripts/build.js --update-test <config.json> --out <scratch folder> [--version 2.2.2]

with `config.json` = `{ "baseUrl": "http://127.0.0.1:<port>/", "publicKeyPem": "<a TEST public
key>", "userData": "<a scratch profile folder>", "answer": "update", "sharedDir": "<optional>" }`. That goes into the built
app's `package.json` as `"asciiwrapsUpdateTest"`: the app then reads the list from that address on
127.0.0.1, trusts only that test key (a test build refuses the official one; its `boot.js` also
trusts only that key for stored code updates, and runs only code updates that are test builds
themselves), keeps its profile in the given folder (and its shared game account in `sharedDir`,
else in `shared-account` beside that folder, never the player's), always runs quiet (not maximized, not focused,
muted) and takes `answer` (`update` or `later`, or `ASCIIWRAPS_UPDATE_TEST_ANSWER`) instead of
showing the boxes. Nothing on the command line or in the environment can turn this on in a release:
a release build refuses to run when `package.json` has that field and fails if its `app.asar` does.
A test list for it:

    set ASCIIWRAPS_MOD_KEY=<a TEST private key file>
    node scripts/build-update-index.js --dist <new build's folder> --version 2.2.2 --out <server folder> --test-base-url http://127.0.0.1:<port>/

served with `stable.json` at the base address and the files at
`<base>sickbadassdragon/asciiwraps/releases/download/v2.2.2/<file name>`. Such a list includes the
code update; `--test-electron <x.y.z>` (test lists only) writes another Electron version into it, to
test the full update path.
