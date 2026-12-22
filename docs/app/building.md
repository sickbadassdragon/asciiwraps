# Building it yourself

You need [Node.js](https://nodejs.org/) 22 or newer (the LTS installer is fine) and Windows.

The easy way: double-click `build.bat`. The first run downloads the build tools and Electron
(a few minutes). Or in a terminal:

    npm ci
    npm start           run from source
    npm run check       syntax check and tests
    npm run build       build into dist\

`build.bat` takes these options (also for `node scripts/build.js`, except `--no-pause`):

- `--public`: only the themes shared in the source. **Use this for releases.** Without it every
  theme in `themes\` goes in and the file names end in `-local`: keep those to yourself.
- `--copy-to-documents`: also copy the zip to Documents.
- `--no-pause`: do not wait for a key at the end.

What comes out, in `dist\`:

| File | What it is |
| --- | --- |
| `Asciiwraps-Modloader-Setup-<version>.exe` | installer (per user, no admin rights) |
| `Asciiwraps-Modloader-<version>-portable.exe` | one exe, nothing to install |
| `Asciiwraps-Modloader-<version>-win-x64.zip` | unzip and run `Asciilands Desktop.exe` |
| `Asciiwraps-Modloader-<version>-app.asar` | the small update |
| `SHA256SUMS.txt`, `build-info.json` | checksums, and what the update list needs |

The files are not code-signed, so Windows SmartScreen may warn about them.

Publishing a release: [updates.md](updates.md#publishing-an-update).

## Test builds

For testing the installer and updates against a local server, never for release:

    node scripts/build.js --update-test <config.json> --out <folder> [--version x.y.z]

`<config.json>` gives a `127.0.0.1` server, a test public key, its own profile folders, name,
`appId` and link scheme; `src/test-build.js` lists the fields. `--out` must not be in `dist\`, and a
release build refuses these settings.
