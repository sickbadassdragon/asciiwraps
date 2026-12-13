'use strict';
/* This PC's own mod signing key (developer mode). Kept free of Electron
   (safeStorage is passed in), so scripts/device-key-tests.js can check it
   with plain node.

   An Ed25519 key pair made the first time the app starts (ensure()), in
   userData\device-signing-key.json:
     { format: 1, created, publicKey: "<SPKI PEM>",
       privateKey: { encoding: "safeStorage", data: "<base64>" }
                 or { encoding: "pem", data: "<PKCS#8 PEM>" } }
   The private half is encrypted with Electron's safeStorage (Windows: DPAPI,
   tied to this Windows account) when it is available, else kept as plain
   PEM, with a log note.

   scriptmods.js trusts the public half only on this PC and only while
   developer mode is on (signer 'device', never 'official'). The private
   half leaves this module only through privatePem(), which main.js calls to
   put it on the clipboard after the player confirms (the "Copy signing key"
   button); it is never sent to a renderer. It is a PKCS#8 PEM, the form
   npm run sign-mod reads from the file named by ASCIIWRAPS_MOD_KEY.
   regenerate() replaces the pair: every mod signed with the old key stops
   verifying. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE_NAME = 'device-signing-key.json';

function create({ file, safeStorage = null, log = console } = {}) {
  if (!file) throw new Error('device-key: no file');
  let cached = null;                  // the file's parsed content

  const canEncrypt = () => {
    try { return !!safeStorage && safeStorage.isEncryptionAvailable(); } catch { return false; }
  };

  function read() {
    if (cached) return cached;
    let saved;
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
    if (!saved || saved.format !== 1 || typeof saved.publicKey !== 'string' || !saved.privateKey
      || !['safeStorage', 'pem'].includes(saved.privateKey.encoding) || typeof saved.privateKey.data !== 'string') return null;
    try {
      const key = crypto.createPublicKey(saved.publicKey);
      if (key.asymmetricKeyType !== 'ed25519') return null;
    } catch { return null; }
    cached = saved;
    return cached;
  }

  function write(content) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(content, null, 2), { mode: 0o600 });
    fs.renameSync(temp, file);
    cached = content;
  }

  function makePair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    let stored;
    if (canEncrypt()) {
      stored = { encoding: 'safeStorage', data: safeStorage.encryptString(privatePem).toString('base64') };
    } else {
      stored = { encoding: 'pem', data: privatePem };
      log.warn('device-key: safeStorage is not available; the private key is kept unencrypted in', file);
    }
    write({ format: 1, created: new Date().toISOString(), publicKey: publicPem, privateKey: stored });
  }

  // Makes the key pair if there is none (or the file cannot be read).
  // Returns { created }.
  function ensure() {
    if (read()) return { created: false };
    if (fs.existsSync(file)) log.warn('device-key: the key file could not be read; a new key is made:', file);
    makePair();
    log.log('device-key: made this PC\'s mod signing key:', file);
    return { created: true };
  }

  // Replaces the key pair; every mod signed with the old one stops running.
  function regenerate() {
    cached = null;
    makePair();
    log.log('device-key: made a new mod signing key; mods signed with the old one no longer run');
  }

  const publicPem = () => { const c = read(); return c ? c.publicKey : null; };

  // The private key as PKCS#8 PEM. Only for main.js's Copy signing key.
  function privatePem() {
    const c = read();
    if (!c) throw new Error('There is no signing key on this PC.');
    let pem;
    if (c.privateKey.encoding === 'safeStorage') {
      if (!canEncrypt()) throw new Error('The signing key is encrypted, and Windows cannot decrypt it now.');
      try { pem = safeStorage.decryptString(Buffer.from(c.privateKey.data, 'base64')); }
      catch (err) { throw new Error('The signing key could not be decrypted: ' + err.message); }
    } else pem = c.privateKey.data;
    // Checked: it must be the private half of the public key on file.
    const key = crypto.createPrivateKey(pem);
    const pub = crypto.createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString();
    if (pub !== c.publicKey) throw new Error('The signing key on file does not match its public half.');
    return pem;
  }

  // For the launcher: nothing secret.
  function info() {
    const c = read();
    if (!c) return { exists: false };
    const der = crypto.createPublicKey(c.publicKey).export({ type: 'spki', format: 'der' });
    return {
      exists: true, created: c.created || null, encrypted: c.privateKey.encoding === 'safeStorage',
      fingerprint: crypto.createHash('sha256').update(der).digest('hex').slice(0, 16),
    };
  }

  return { ensure, regenerate, publicPem, privatePem, info, file };
}

module.exports = { create, FILE_NAME };
