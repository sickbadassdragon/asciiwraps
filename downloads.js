// The download buttons: points each one at the newest file, opens the list of other versions
// on the home page, and goes on to the install guide, which starts the download.
// The links in the pages already work without this; they are just fixed to one version.
'use strict';
(() => {
  const FILES = 'https://github.com/sickbadassdragon/asciiwraps/releases/download/';
  const V = '(\\d{1,4}\\.\\d{1,4}\\.\\d{1,4})';
  // what each kind of file is called; nothing else is ever linked to
  const NAMES = {
    installer: `v${V}/Asciilands-Desktop-Setup-\\1\\.exe`,
    portable: `v${V}/Asciilands-Desktop-\\1-portable\\.exe`,
    zip: `v${V}/Asciilands-Desktop-\\1-win-x64\\.zip`,
    // up to 1.3.4 the Modloader's files were called Asciilands-Desktop too
    'mod-installer': `v${V}/Asciiwraps-Modloader-Setup-\\1\\.exe`,
    'mod-portable': `v${V}/Asciiwraps-Modloader-\\1-portable\\.exe`,
    'mod-zip': `v${V}/(?:Asciiwraps-Modloader|Asciilands-Desktop)-\\1-win-x64\\.zip`,
  };
  const fits = (kind, url) => typeof url === 'string' && url.startsWith(FILES) && new RegExp(`^${NAMES[kind]}$`).test(url.slice(FILES.length));
  function point(kind, url, bytes) {
    if (!fits(kind, url)) return false;
    for (const a of document.querySelectorAll(`[data-get="${kind}"]`)) {
      a.href = url;
      const size = a.querySelector('.app-size');
      if (size && bytes > 0) size.textContent = `${Math.round(bytes / 1048576)} MB`;
    }
    return true;
  }
  // the lists the apps themselves look for updates in; every release updates them
  const list = name => fetch(`https://raw.githubusercontent.com/sickbadassdragon/asciiwraps/modloader/index/${name}.json`, { cache: 'no-cache' })
    .then(r => (r.ok ? r.json() : null)).then(j => (j?.kind === name ? j : null)).catch(() => null);      // null: keep the links as they are
  const stable = list('stable').then(j => { for (const kind of ['installer', 'portable', 'zip']) point(kind, j?.assets?.[kind]?.url, j?.assets?.[kind]?.size); });
  const loader = list('loader').then(async j => {
    const e = j?.channels?.experimental;
    if (!e || !point('mod-zip', e.url, e.size)) return;
    const missing = ['installer', 'portable'].filter(k => !point(`mod-${k}`, e[k]?.url, e[k]?.size));
    if (!missing.length) return;
    // not in the list: see whether the release itself has them
    const tag = e.url.slice(FILES.length).split('/')[0];
    const release = await fetch(`https://api.github.com/repos/sickbadassdragon/asciiwraps/releases/tags/${tag}`).then(r => (r.ok ? r.json() : null));
    for (const file of release?.assets ?? []) for (const k of missing) point(`mod-${k}`, file.browser_download_url, file.size);
  }).catch(() => {});
  Promise.all([stable, loader]).then(() => document.dispatchEvent(new Event('downloads')));

  // the list opens by itself under a mouse (style.css); this is for touch and keys
  const boxes = [...document.querySelectorAll('.get-app')];
  function set(box, open) {
    box.classList.toggle('open', open);
    box.querySelector('.app-more')?.setAttribute('aria-expanded', open);
  }
  for (const box of boxes) {
    box.querySelector('.app-more')?.addEventListener('click', () => { box.classList.remove('shut'); set(box, !box.classList.contains('open')); });
    box.addEventListener('mouseleave', () => box.classList.remove('shut'));
    box.addEventListener('focusout', e => { if (e.relatedTarget && !box.contains(e.relatedTarget)) set(box, false); });
    for (const a of box.querySelectorAll('[data-get]')) a.addEventListener('click', e => {
      if (!a.href) return;                 // not out yet
      set(box, false); box.classList.add('shut');
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      // the install guide starts the download, so opening the guide can't cut it off
      try { sessionStorage.setItem('download', a.href); } catch { return; }       // just download
      e.preventDefault();
      const kind = a.dataset.get;
      location.href = `install/#${kind.startsWith('mod-') ? kind.replace('mod', 'modloader') : `main-${kind}`}`;
    });
  }
  document.addEventListener('click', e => { for (const box of boxes) if (!box.contains(e.target)) set(box, false); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    for (const box of boxes) { if (box.classList.contains('open') && box.contains(document.activeElement)) box.querySelector('.app-more').focus(); set(box, false); if (box.matches(':hover')) box.classList.add('shut'); }
  });
})();
