// The install guide: opens on the app and file in the address (#modloader-zip), starts the
// download that was picked on the home page, and fills in the real file names.
'use strict';
(() => {
  const APPS = ['main', 'modloader'], KINDS = ['installer', 'portable', 'zip'];
  const FILE = /^https:\/\/github\.com\/sickbadassdragon\/asciiwraps\/releases\/download\/v[\d.]+\/(?:Asciilands-Desktop|Asciiwraps-Modloader)-[\w.-]+\.(?:exe|zip)$/;
  const box = (group, name) => document.getElementById(`${group}-${name}`);
  const now = () => [APPS.find(a => box('app', a).checked), KINDS.find(k => box('kind', k).checked)];
  const link = (app, kind) => document.querySelector(`[data-get="${app === 'modloader' ? 'mod-' : ''}${kind}"]`);
  let picked = false;           // the kind of file was chosen by the player or the address

  function show() {
    let [app, kind] = now();
    // not chosen, or not out yet for this app: the first one there is
    if (!picked) { kind = ['installer', 'zip'].find(k => link(app, k).href) ?? 'installer'; box('kind', kind).checked = true; }
    const name = decodeURIComponent((link(app, kind).href || '').split('/').pop());
    const fallback = `${app === 'main' ? 'Asciilands-Desktop' : 'Asciiwraps-Modloader'}-${{ installer: 'Setup.exe', portable: 'portable.exe', zip: 'win-x64.zip' }[kind]}`;
    for (const el of document.querySelectorAll('.file-name')) el.textContent = name || fallback;
  }
  function open() {
    const [app, kind] = location.hash.slice(1).split('-');
    if (APPS.includes(app)) box('app', app).checked = true;
    picked = KINDS.includes(kind);
    if (picked) box('kind', kind).checked = true;
    show();
  }
  document.querySelector('.picks').addEventListener('change', e => {
    if (e.target.name === 'kind') picked = true;
    else if (!link(...now()).href) picked = false;
    show();
    history.replaceState(null, '', '#' + now().join('-'));
  });
  addEventListener('hashchange', open);
  document.addEventListener('downloads', show);        // downloads.js has found the newest files
  open();

  let file = null;
  try { file = sessionStorage.getItem('download'); sessionStorage.removeItem('download'); } catch { /* nothing was picked */ }
  if (file && FILE.test(file)) {
    document.getElementById('again').href = file;
    document.getElementById('started').hidden = false;
    const start = () => setTimeout(() => { location.href = file; }, 500);
    if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
  }
})();
