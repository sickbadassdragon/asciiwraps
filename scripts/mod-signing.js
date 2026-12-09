'use strict';
/* The signing half shared by scripts/sign-mod.js (an .asciimod) and
   scripts/build-builtin-mods.js --sign (the bundled mods' signature.txt).

   The private key (Ed25519, PEM) is read from the file named by
   ASCIIWRAPS_MOD_KEY, else %USERPROFILE%\.asciiwraps\mod-signing-key.pem. It is
   never printed or copied anywhere. scripts\ is not part of the released app. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const format = require('../src/scriptmod-format.js');

const keyFile = () => (process.env.ASCIIWRAPS_MOD_KEY
  ? path.resolve(process.env.ASCIIWRAPS_MOD_KEY)
  : path.join(os.homedir(), '.asciiwraps', 'mod-signing-key.pem'));

// { privateKey, publicPem } or throws with a message that never holds the key.
function loadKey(file = keyFile()) {
  let privateKey;
  try { privateKey = crypto.createPrivateKey(fs.readFileSync(file)); }
  catch (err) { throw new Error(`could not read the private key from ${file}: ${err.message}`); }
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error(`${file} is not an Ed25519 private key`);
  const publicPem = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString();
  return { privateKey, publicPem };
}

// Reads a mod folder the way the app does (its own signature.txt ignored)
// and signs it. Returns { info, signature }; the signature is checked.
function signFolder(folder, { privateKey, publicPem }) {
  const info = format.readFolder(folder, [publicPem], { withoutSignature: true });
  const signature = format.sign(info.message, privateKey);
  if (!format.verifySignature(info.message, signature, [publicPem])) throw new Error('the signature did not verify (this should not happen)');
  return { info, signature };
}

module.exports = { keyFile, loadKey, signFolder };
