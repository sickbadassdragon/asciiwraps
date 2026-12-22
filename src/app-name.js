'use strict';
/* The name players read for this app. The stable app is "Asciilands
   Desktop"; this one says "Asciiwraps Modloader" everywhere it names itself.
   Inside, it keeps the name "Asciilands Desktop" where something relies on
   it: package.json "productName", the exe, the profile folder
   (%APPDATA%\Asciilands Desktop), the folder inside the release zip and the
   "app" of shipped-files.json. package.json's "build.nsis" (the installer's
   shortcuts and Apps entry) says the same name (checked by
   scripts/loader-update-tests.js). */
module.exports = { DISPLAY_NAME: 'Asciiwraps Modloader' };
