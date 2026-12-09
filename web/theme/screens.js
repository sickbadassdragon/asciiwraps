// Stand-in copies of the game's interface for the preview. Hand-written
// markup with the game's element ids, classes and nesting (so CSS written for
// the game applies the same way), placeholder text, and no game code or art.
// The game's live stylesheets give it its look.

// Small 8x8 icons for the menu tabs, drawn for this tool.
const ICONS = {
  pack: ['.######.', '#......#', '#.####.#', '#......#', '#......#', '#......#', '#......#', '.######.'],
  craft: ['.....##.', '....###.', '...###..', '..###...', '.###....', '##......', '#.......', '........'],
  build: ['........', '...##...', '..####..', '.######.', '########', '.#....#.', '.#....#.', '.######.'],
  map: ['########', '#..#...#', '#..#..##', '#.##...#', '#...#..#', '##..#..#', '#...#..#', '########'],
  journal: ['######..', '#....##.', '#.##.#.#', '#....#.#', '#.##.#.#', '#....#.#', '######.#', '.#######'],
  trade: ['..##....', '.#..#...', '.#......', '..##....', '....#...', '.#..#...', '..##....', '........'],
  town: ['#.......', '######..', '#######.', '######..', '#.......', '#.......', '#.......', '#.......'],
  storage: ['........', '########', '#......#', '#..##..#', '########', '#......#', '#......#', '########'],
  social: ['.##..##.', '#..##..#', '#..##..#', '.##..##.', '........', '##....##', '###..###', '........'],
  skills: ['........', '.......#', '.....#.#', '.....#.#', '...#.#.#', '...#.#.#', '.#.#.#.#', '########'],
  options: ['...##...', '.#.##.#.', '..####..', '###..###', '###..###', '..####..', '.#.##.#.', '...##...'],
  help: ['..####..', '.##..##.', '.....##.', '....##..', '...##...', '...##...', '........', '...##...'],
  coin: ['..####..', '.######.', '##.##.##', '##.##.##', '##.##.##', '.######.', '..####..', '........'],
};
const pix = rows => {
  let r = '';
  rows.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') r += `<rect x="${x}" y="${y}" width="1" height="1"/>`; }));
  return `<svg class="ui-pix" viewBox="0 0 8 8" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true">${r}</svg>`;
};

// [section key, shown name, key letter, icon]
const TABS = [
  ['Inventory', 'Pack', 'I', 'pack'], ['Crafting', 'Craft', 'C', 'craft'], ['Build', 'Build', 'B', 'build'],
  ['Map', 'Map', 'M', 'map'], ['Journal', 'Journal', 'J', 'journal'], ['Storage', 'Storage', '', 'storage'],
  ['Trade', 'Trade', 'K', 'trade'], ['Settlement', 'Town', 'T', 'town'], ['Social', 'Social', 'N', 'social'],
  ['Skills', 'Skills', '', 'skills'], ['Settings', 'Options', 'O', 'options'], ['Help', 'Help', 'H', 'help'],
];

function gameMenu(active, title, page, { storage = false } = {}) {
  const tabs = TABS.map(([key, shown, letter, icon]) => {
    const on = key === active;
    const hidden = key === 'Storage' && !storage ? ' hidden' : '';
    return `<button type="button" data-section="${key}" role="tab" title="${shown}${letter ? ` (${letter})` : ''}" class="${on ? 'is-active' : ''}" aria-current="${on ? 'page' : 'false'}"${hidden}>${pix(ICONS[icon])}<span>${shown}</span>${letter ? `<kbd>${letter}</kbd>` : ''}</button>`;
  }).join('');
  return `
<section id="game-menu" class="ui-game" role="dialog" aria-modal="true" aria-label="Game menu">
  <header class="game-menu-heading">
    <div><small>ASCIILANDS</small><h2 id="game-menu-title">${title}</h2></div>
    <nav aria-label="Game sections" id="game-menu-nav" role="tablist" data-tabs="labels">${tabs}<a id="game-menu-discord" aria-label="Join Discord" title="Join Discord"><span class="ui-discord-icon" aria-hidden="true"></span><span>Discord</span></a></nav>
    <div id="game-menu-wallet" data-coin="1" data-amount="1,240" title="1,240 gold">${pix(ICONS.coin)}<span>1,240</span></div>
    <button id="game-menu-resume" type="button" aria-label="Return to world (Esc)">Return to world <kbd>Esc</kbd></button>
  </header>
  <div class="game-menu-layout">
    <div id="game-menu-pages">${page}</div>
  </div>
  <footer id="game-menu-foot">Your cursor is free. Pick a section or return to the world.</footer>
</section>`;
}

// ---------------------------------------------------------------- items
const ITEMS = [
  ['iron_axe', 'Iron axe', 'tool', 1, '#c9b37a', '/', { equipped: true, key: 2 }],
  ['wood', 'Wood', 'materials', 48, '#b8875a', '=', {}],
  ['stone', 'Stone', 'materials', 31, '#a7a9a3', 'o', {}],
  ['bread', 'Bread', 'food', 6, '#e3b46c', 'B', { key: 3 }],
  ['herb_bundle', 'Herb bundle', 'materials', 12, '#8fd07c', '"', {}],
  ['iron_ingot', 'Iron ingot', 'materials', 9, '#c4c9d2', '#', {}],
  ['healing_tonic', 'Healing tonic', 'potion', 3, '#e5766a', '!', { key: 4 }],
  ['rope', 'Rope', 'crafted', 4, '#d2b98c', '&', {}],
  ['wool_tunic', 'Wool tunic', 'gear', 1, '#7f9fd4', 'T', {}],
];

function itemCard([id, name, cat, qty, accent, glyph, o], { selected = false, container = false } = {}) {
  const cls = ['bl-item-slot'];
  if (selected) cls.push('is-selected');
  if (o.equipped && !container) cls.push('is-equipped');
  if (cat === 'tool') cls.push('is-tool');
  return `<article class="${cls.join(' ')}" data-category="${cat}" data-item-id="${id}"${container ? ` data-container-item="${id}"` : ` data-stack-id="s-${id}"`} role="button" tabindex="0" aria-pressed="${selected}" aria-label="${name}, quantity ${qty}" title="${name} | x${qty}" style="--bl-item-accent:${accent}">`
    + `<div class="bl-item-icon" style="--bl-item-icon-color:${accent}">${glyph}</div>`
    + `<div class="bl-item-qty">${qty}</div><div class="bl-item-slot-label">${name}</div>`
    + (o.key && !container ? `<kbd class="bl-item-hotbar-key" title="Hotbar slot ${o.key}">${o.key}</kbd>` : '')
    + (o.equipped && !container ? '<span class="bl-item-equipped-mark" title="Equipped" aria-hidden="true">✓</span>' : '')
    + `<div class="bl-item-tooltip"><div class="bl-item-name">${name}</div><div class="bl-item-meta">${cat.toUpperCase()} | x${qty}</div></div>`
    + '</article>';
}

const emptySlots = n => '<div class="ui-empty-slot"></div>'.repeat(n);

function vitals(cls) {
  const bars = [['health', 'HEALTH', 82, '82/100'], ['stamina', 'STAMINA', 64, '64/100'], ['mana', 'MANA', 40, '40/100'], ['food', 'HUNGER', 71, 'Fed 71%']];
  return `<div class="${cls}"><div class="bl-pack-vitals">` + bars.map(([k, label, pct, value]) =>
    `<div class="hud-bar ${k}" data-vital="${k}" role="progressbar" aria-label="${k}" aria-valuemin="0" aria-valuenow="${pct}" aria-valuemax="100"><div class="fill" style="width:${pct}%"></div><div class="label"><span class="name">${label}</span><span class="value">${value}</span></div></div>`).join('')
    + '<div class="bl-pack-foot"><div class="bl-pack-played">Played 3 h 12 min</div><button type="button" class="bl-pack-wardrobe">Wardrobe</button></div></div></div>';
}

function packPage({ container = false } = {}) {
  const sel = ITEMS[0];
  const containerPanel = container ? `
      <section id="inventory-container" class="inventory-container" aria-label="Container" data-key="chest-1">
        <div id="inventory-container-head" class="inventory-container-head"><div class="container-head"><h3 class="ui-heading">Chest</h3><span class="container-note">16 slots</span></div></div>
        <div id="inventory-container-list" class="bl-inventory-grid inventory-container-grid">${
  ITEMS.slice(1, 6).map((it, i) => itemCard(it, { container: true, selected: i === 1 }).replace('<article ', `<article data-container-cell="${i}" `)).join('')
  + Array.from({ length: 11 }, (_, i) => `<div class="ui-empty-slot" data-container-cell="${i + 5}"></div>`).join('')}</div>
      </section>` : '';
  return `
<div id="inventory-modal" class="ui-modal">
  <div class="ui-modal-head"><h3>Inventory</h3><button type="button" id="ui-close-inventory" class="ui-close">Close</button></div>
  <div id="inventory-panel" class="group">
    <div id="inventory-tabs" role="tablist" aria-label="Inventory sections">
      <button type="button" id="inventory-tab-items" class="inventory-tab is-active" role="tab" aria-selected="true" data-inventory-tab="items">Pack</button>
      <button type="button" id="inventory-tab-crafting" class="inventory-tab" role="tab" aria-selected="false" data-inventory-tab="crafting">Crafting</button>
    </div>
    <div id="inventory-items-view" class="inventory-tab-view is-active" role="tabpanel" data-inventory-view="items">
      <div id="inventory-filter-bar" role="toolbar" aria-label="Inventory filters">
        <button type="button" class="inventory-filter is-active" data-inventory-filter="all">All</button>
        <button type="button" class="inventory-filter" data-inventory-filter="materials">Materials</button>
        <button type="button" class="inventory-filter" data-inventory-filter="gear">Gear</button>
        <button type="button" class="inventory-filter" data-inventory-filter="buildables">Buildables</button>
      </div>
      <div id="inventory-items-layout"${container ? ' class="has-container"' : ''}>
        <div id="inventory-item-column">
          <div class="bl-pack-toolbar">
            <input class="bl-pack-search" type="search" placeholder="Search your inventory…" aria-label="Search items in your inventory">
            <div class="bl-pack-sort" role="group" aria-label="Sort inventory"><button type="button" data-sort="custom" aria-pressed="true">Manual</button><button type="button" data-sort="name" aria-pressed="false">A–Z</button><button type="button" data-sort="quantity" aria-pressed="false">Count</button><button type="button" data-sort="weight" aria-pressed="false">Weight</button><button type="button" data-sort="category" aria-pressed="false">Type</button></div>
            <div class="bl-pack-result-count">9 of 9 stacks</div>
            <div class="bl-carrying-status" role="status"><span class="bl-carry-label">Load</span><span class="bl-carry-bar"><i style="width:38%"></i></span><span class="bl-carry-value">11.4 / 30 kg</span></div>
          </div>
          <div id="inventory-list" class="bl-inventory-grid">${ITEMS.map((it, i) => itemCard(it, { selected: i === 0 })).join('')}${emptySlots(7)}</div>
          <aside id="inventory-inspector" aria-label="Character and selected item">
            <div id="inventory-character">${vitals('bl-pack-condition')}</div>
            <div id="inventory-item-detail" data-item-id="${sel[0]}">
              <div class="bl-item-detail">
                <div class="bl-item-detail-icon" style="--bl-item-icon-color:${sel[4]}">${sel[5]}</div>
                <div class="bl-item-detail-body">
                  <div class="bl-item-detail-name">${sel[1]}</div>
                  <div class="bl-item-detail-meta">Tool · 1.2 kg · equipped</div>
                  <div class="bl-item-detail-tip">Placeholder item description.</div>
                  <div class="bl-item-detail-actions"><button type="button" class="bl-item-action">Unequip</button><button type="button" class="bl-item-action">Drop</button></div>
                </div>
              </div>
            </div>
          </aside>
        </div>
        <div class="inventory-subgroup inventory-ground-panel">
          <div class="inventory-subtitle">Ground Items</div>
          <div id="inventory-floor-hint">Dropped items lie in the world.</div>
          <div id="inventory-floor-list"></div>
        </div>${containerPanel}
      </div>
    </div>
    <div id="inventory-crafting-view" class="inventory-tab-view" role="tabpanel" data-inventory-view="crafting" hidden></div>
    <div id="inventory-help">Pick an item to split, equip or drop it.</div>
  </div>
</div>`;
}

// ---------------------------------------------------------------- options
const row = (title, forId, control, extraCls = '') =>
  `<div class="setting-row${extraCls}"><div class="setting-copy"><label class="setting-title"${forId ? ` for="${forId}"` : ''}>${title}</label></div><div class="setting-control">${control}</div></div>`;
const choice = (id, options, on) =>
  `<select id="${id}" hidden>${options.map(o => `<option>${o}</option>`).join('')}</select><div class="setting-choice" role="group">${options.map((o, i) => `<button type="button" value="${i}" aria-pressed="${i === on}">${o}</button>`).join('')}</div>`;
const range = (id, value, out) => `<div class="setting-range"><input id="${id}" type="range" min="0" max="100" value="${value}"><output>${out}</output></div>`;

function optionsPage() {
  const tab = (id, key, label, on) => `<button type="button" id="${id}" role="tab" data-settings-tab="${key}" aria-selected="${on}">${label}</button>`;
  return `
<div id="settings-modal" class="ui-modal" data-view="video">
  <div class="ui-modal-head settings-head"><button type="button" id="settings-back" class="ui-close" hidden>Back</button><h3 id="settings-title">Video Settings</h3></div>
  <nav aria-label="Settings sections" id="settings-tabs" role="tablist">${tab('settings-open-video', 'video', 'Video', true)}${tab('settings-open-audio', 'audio', 'Audio', false)}${tab('settings-open-controls', 'controls', 'Controls', false)}${tab('settings-open-gameplay', 'gameplay', 'Gameplay', false)}${tab('settings-open-debug', 'debug', 'Debug', false)}</nav>
  <div id="settings-root-view" class="settings-view" hidden></div>
  <div id="settings-video-view" class="settings-view">
    <div class="group settings-section quality-group"><div class="group-title">Quality</div>
      ${row('Preset', 'tc-quality', choice('tc-quality', ['Low', 'Medium', 'High', 'Ultra'], 2), ' setting-row-choice')}
    </div>
    <div class="group settings-section screen-group"><div class="group-title">Screen</div>
      ${row('Fullscreen', '', '<button id="settings-fullscreen" type="button">Enter fullscreen</button>')}
    </div>
    <div class="group settings-section"><div class="group-title">Display</div>
      <section class="setting-row view-zoom-control"><div class="setting-copy"><label class="setting-title" for="camera-distance">View zoom <kbd>Mouse wheel</kbd></label></div><div class="setting-control">${range('camera-distance', 30, '1.4×')}<button type="button">Reset view</button></div></section>
      <section class="setting-row view-zoom-control camera-tilt-control"><div class="setting-copy"><label class="setting-title" for="camera-tilt-setting">Camera tilt</label></div><div class="setting-control">${range('camera-tilt-setting', 50, '30°')}<button type="button">Reset</button></div></section>
      ${row('Glyph density', 'graphics-detail', choice('graphics-detail', ['Standard', 'Fine', 'Finest'], 0), ' setting-row-choice')}
      ${row('Region crossing', 'crossing-fade', choice('crossing-fade', ['Dim', 'Blur', 'Dark'], 0), ' setting-row-choice')}
      <div class="setting-row" id="menu-tabs-row"><div class="setting-copy"><span class="setting-title">Menu tabs</span></div><div class="setting-control"><div class="ui-seg" id="menu-tabs-choice" role="radiogroup" aria-label="Menu tabs"><button type="button" role="radio" data-mode="labels" aria-checked="true">Labels</button><button type="button" role="radio" data-mode="icons" aria-checked="false">Icons only</button><button type="button" role="radio" data-mode="rows" aria-checked="false">Two rows</button></div></div></div>
    </div>
    <div class="group settings-section"><div class="group-title">Interface</div>
      ${row('Player names', 'settings-player-names', '<input id="settings-player-names" type="checkbox" checked>')}
      ${row('Speech bubbles', 'settings-speech-bubbles', '<input id="settings-speech-bubbles" type="checkbox">')}
      ${row('Menu animations', 'menu-motion-setting', '<input id="menu-motion-setting" type="checkbox" checked>')}
    </div>
  </div>
  <div id="settings-audio-view" class="settings-view" hidden></div>
  <div id="settings-controls-view" class="settings-view" hidden></div>
  <div id="settings-gameplay-view" class="settings-view" hidden></div>
  <div id="settings-debug-view" class="settings-view" hidden></div>
  <footer id="settings-footer"><button type="button" id="settings-main-menu" class="danger">Leave to main menu</button></footer>
</div>`;
}

// ---------------------------------------------------------------- HUD
function compass() {
  const marks = [['NW', 8, true], ['', 18], ['N', 28, true, true], ['', 39], ['NE', 50, true], ['', 61], ['E', 72, true], ['', 82], ['SE', 92, true]];
  return `<div id="ingame-compass-panel"><div id="ingame-compass-head"><span id="ingame-compass-facing">Facing NE</span><span id="ingame-compass-yaw">045°</span></div>
    <div id="ingame-compass-ribbon"><div id="ingame-compass-track">${marks.map(([label, left, major, focus]) =>
    `<div class="ingame-compass-tick${major ? ' major' : ''}${label === 'NE' ? ' focus' : ''}" style="left:${left}%"><span class="mark"></span>${label ? `<span class="label">${label}</span>` : ''}</div>`).join('')}</div><div id="ingame-compass-center"></div></div>
    <div id="ingame-exit-beacons"><span class="ingame-exit-beacon" style="left:72%"><span class="tag">EXIT</span><span class="side">E</span><span class="target">Stony Ford</span></span></div></div>`;
}

function minimap() {
  // A made-up little map: ground, a river, a road, some trees and the player.
  let trees = '';
  for (let i = 0; i < 26; i++) {
    const x = (i * 53) % 280 + 6, y = (i * 37) % 196 + 6;
    trees += `<circle cx="${x}" cy="${y}" r="3" fill="#2f6b3a"/>`;
  }
  return `<div id="minimap-panel"><div id="minimap-title">Zone Minimap</div><div id="minimap-zone-label">Mossy Hollow</div><div id="minimap-hint">region 12, -4 | click for world map</div>
    <svg id="minimap-svg" aria-label="Zone minimap" viewBox="0 0 292 208"><rect width="292" height="208" fill="#1d2a1b"/>${trees}
    <path d="M-5 150 C60 120 110 170 170 130 S260 90 300 110" stroke="#3b6f9a" stroke-width="9" fill="none"/>
    <path d="M140 -5 L150 60 L120 120 L135 215" stroke="#8a7650" stroke-width="4" fill="none" stroke-dasharray="6 4"/>
    <circle cx="146" cy="100" r="5" fill="#ffd35a" stroke="#000" stroke-width="1.5"/></svg>
    <div id="minimap-player-list">No nearby players.</div>
    <div id="minimap-zoom"><button type="button" aria-label="Zoom out">-</button><button type="button" aria-label="Zoom in">+</button></div></div>`;
}

function hotbar() {
  const slots = [['', 'Hands', '✋'], ['iron_axe', 'Iron axe', '/', true], ['bread', 'Bread', 'B'], ['healing_tonic', 'Healing tonic', '!'], ['wood_bow', 'Wood bow', ')'], ['torch', 'Torch', 'i']];
  return `<div id="inventory-hotbar" aria-label="Equipped: Iron axe"><div id="inventory-hotbar-list">${slots.map(([id, label, glyph, on], i) =>
    `<button type="button" class="hotbar-slot${on ? ' equipped' : ''}" data-hotbar-slot="${i}" data-item-id="${id}" title="${label}" aria-label="${label}" aria-pressed="${!!on}"><span class="hotbar-slot-icon">${glyph}</span><kbd>${i + 1}</kbd></button>`).join('')}
    <span class="hotbar-worn" title="Wool tunic, Worn" aria-label="Wool tunic, Worn">T</span></div><div class="active-gear-name">Iron axe</div></div>`;
}

function hudRoot({ chat = true } = {}) {
  const bar = (cls, name, pct, value, extra = '') => `<div class="hud-bar ${cls}"${extra}><div class="fill" style="width:${pct}%"></div><div class="label"><span class="name">${name}</span><span class="value">${value}</span></div></div>`;
  return `
<div id="hud-root" style="display:flex">
  <div class="hud-row top">
    <div class="hud-stack left">
      <div class="hud-panel status">
        <div class="hud-status-connection">Connected</div>
        <div class="hud-status-bars">${bar('hp', 'HEALTH', 82, '82/100')}${bar('energy', 'STAMINA', 64, '64/100')}${bar('mana', 'MANA', 40, '40/100', ' id="magic-mana" role="progressbar"')}</div>
        <div class="hud-status-map">Mossy Hollow</div>
      </div>
    </div>
    <div class="hud-stack center"></div>
    <div class="hud-stack right"></div>
  </div>
  <div class="hud-row bottom">
    <div class="hud-stack left bottom">${chat ? `
      <div class="hud-panel hud-chat-panel">
        <div class="hud-chat-log">
          <div class="hud-chat-line system"><span class="message">Welcome back to the frontier.</span></div>
          <div class="hud-chat-line"><span class="speaker">Wren:</span><span class="message">anyone selling iron?</span></div>
          <div class="hud-chat-line"><span class="speaker">Tamsin:</span><span class="message">market by the river</span></div>
          <div class="hud-chat-line local"><span class="speaker">You:</span><span class="message">I have some, coming</span></div>
        </div>
        <div class="hud-chat-input"><span class="prompt">&gt;</span><span class="before">hello</span><span class="caret"></span><span class="after"></span></div>
      </div>` : ''}
    </div>
    <div class="hud-stack right bottom"></div>
  </div>
</div>`;
}

function hudParts({ chat = true, toast = true } = {}) {
  return `
<div id="zone-panel"><h3 id="zone-title">Mossy Hollow</h3><div id="zone-meta" class="meta">forest | mild | region 12, -4</div>${compass()}</div>
${minimap()}
${toast ? `<div id="action-toast" role="status"><div id="action-toast-icon" aria-hidden="true">+</div><div id="action-toast-copy"><div id="action-toast-title">+3 Wood</div><div id="action-toast-detail">Pack 48 wood</div></div></div>` : ''}
<div id="ui-action-bar">${[['ui-open-build', 'Build', 'B'], ['ui-toggle-claim-overlay', 'Borders', 'G'], ['ui-open-inventory', 'Inventory', 'I'], ['ui-open-market', 'Market', 'K'], ['ui-open-governance', 'Settlement', 'T'], ['ui-open-travel', 'Travel', 'M'], ['ui-open-settings', 'Settings', 'O']]
    .map(([id, label, key]) => `<button type="button" id="${id}"><span class="label">${label}</span><span class="hotkey">[${key}]</span></button>`).join('')}</div>
${hotbar()}
<button id="game-menu-toggle" type="button">Menu <kbd>Esc</kbd></button>
<div id="explore-controls"><button id="world-interact" type="button"><kbd>F</kbd> Use</button><button id="world-rest" type="button"><kbd>Z</kbd> Sit and rest</button></div>
${hudRoot({ chat })}`;
}

const WORLD = '<canvas id="browserlands_canvas" data-tc-world="1"></canvas>';

// ---------------------------------------------------------------- title screen
function titleScreen() {
  return `
<canvas id="title-scene" data-tc-world="title"></canvas>
<div id="title-shade"></div>
<div id="entry-panel">
  <div class="title-screen">
    <header class="title-topbar">
      <div class="title-beta-group"><span class="title-build">Open beta</span><button type="button" id="beta-info" aria-label="About open beta">?</button></div>
      <div class="wild-update"><strong>Latest update</strong><details><summary>Highlights</summary><ul><li>Placeholder</li><li>Placeholder</li></ul></details></div>
      <div class="title-top-right"><a class="donation-link support-button"><span class="support-icon"></span><span>Support</span></a><button type="button" id="title-mute" aria-label="Mute sound" aria-pressed="false"></button></div>
    </header>
    <main class="title-center">
      <h1 class="title-wordmark"><img alt="Asciilands" width="1732" height="242" data-tc-wordmark="1"></h1>
      <p class="title-tagline">Placeholder tagline.</p>
      <section class="title-roster" aria-labelledby="title-roster-label">
        <h2 id="title-roster-label" class="title-label">Characters</h2>
        <div id="entry-character-name" hidden></div>
        <select id="character-roster" aria-label="Select character" hidden><option>Rowan</option></select>
        <div id="character-cards" role="group" aria-label="Choose character">
          <div class="character-slot"><button type="button" class="character-card" aria-pressed="true"><canvas aria-hidden="true" width="72" height="96" data-tc-portrait="1"></canvas><span>Rowan</span><small>Selected</small></button><button type="button" class="character-delete" aria-label="Delete Rowan">×</button></div>
          <div class="character-slot"><button type="button" class="character-card" aria-pressed="false"><canvas aria-hidden="true" width="72" height="96" data-tc-portrait="2"></canvas><span>Ivy</span><small>Select</small></button></div>
          <div class="character-slot character-slot-new"><button type="button" id="character-new" class="character-card character-card-new"><span class="character-plus" aria-hidden="true">+</span><span class="character-new-label">New</span></button></div>
        </div>
      </section>
      <section id="entry-server-panel" data-state="online"><div class="entry-server-summary"><span id="entry-server-label">Multiplayer</span><strong id="entry-service-status" data-state="online" role="status">Online</strong></div><div id="entry-status" role="status"></div></section>
      <div id="entry-actions">
        <button type="button" id="entry-connect" class="primary">Play</button>
        <button type="button" id="entry-account-login">Sign in</button>
        <button type="button" id="entry-edit-character">Customize</button>
        <button type="button" id="entry-open-settings">Settings</button>
      </div>
      <div id="entry-account-actions"></div>
    </main>
    <footer class="title-footer">
      <nav aria-label="Community" class="community-icons"><a class="community-icon discord" aria-label="Discord"><span></span></a><a class="community-icon reddit" aria-label="Reddit"><span></span></a></nav>
      <span class="title-footer-note">Placeholder footer note.</span>
      <span class="title-footer-links"><a class="title-whats-new">What's new</a><a>Credits</a></span>
    </footer>
  </div>
</div>`;
}

// ---------------------------------------------------------------- dialog
function dialogScreen() {
  return `${WORLD}${hudParts({ chat: false, toast: true })}
<div id="ui-modal-backdrop"></div>
<dialog id="account-signin-dialog" data-tc-modal="1">
  <div class="house-panel start-choice-card">
    <h2 id="account-signin-title">Keep your adventure</h2>
    <p id="account-signin-detail">Placeholder text for a dialog that asks a question.</p>
    <ul id="account-signin-benefits" aria-label="Play together"><li><span>✓</span> Towns</li><li><span>✓</span> Parties</li><li><span>✓</span> Friends list</li></ul>
    <label id="discord-join-choice"><input id="discord-join-checkbox" type="checkbox" checked> Placeholder option</label>
    <p id="account-signin-terms">Placeholder small print.</p>
    <div class="start-choice-actions">
      <button type="button" id="account-signin-cancel">Not now</button>
      <button type="button" id="account-signin-confirm" class="primary"><span>Continue</span></button>
    </div>
  </div>
</dialog>`;
}

// ---------------------------------------------------------------- the list
// html: extra classes on <html>, body: classes on <body>.
export const SCREENS = [
  { id: 'hud', name: 'World HUD', html: '', body: '', markup: () => WORLD + hudParts(),
    tip: 'Health, stamina and mana, chat, hotbar, minimap, zone panel with compass, action bar.' },
  { id: 'pack', name: 'Pack', body: 'game-menu-open', markup: () => WORLD + hudParts({ toast: false }) + gameMenu('Inventory', 'Inventory', packPage()),
    tip: 'The game shows item details in the card beside the Pack (its "tooltip"); elsewhere it uses plain browser tooltips.' },
  { id: 'chest', name: 'Chest', body: 'game-menu-open', markup: () => WORLD + hudParts({ toast: false }) + gameMenu('Storage', 'Storage', packPage({ container: true }), { storage: true }),
    tip: 'A chest open beside the Pack.' },
  { id: 'options', name: 'Options', body: 'game-menu-open', markup: () => WORLD + hudParts({ toast: false }) + gameMenu('Settings', 'Settings', optionsPage()),
    tip: 'Options with its tabs (Video shown).' },
  { id: 'dialog', name: 'Dialog', body: '', markup: dialogScreen,
    tip: 'A dialog over the world, and a pickup notice (#action-toast).' },
  { id: 'title', name: 'Title screen', body: 'title-scene-on', markup: titleScreen,
    tip: 'The start screen. The wordmark image is loaded from the game.' },
];
