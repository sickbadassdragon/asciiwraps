'use strict';
/* Writes web/sound/catalog.js, the event list of the sound editor, from the
   app's own sound ids (src/audio-catalog.js) and the ids the app cannot
   replace (UNREACHABLE in src/theme-audio-config.js). Friendly names, the
   "when it plays" line and the editor's categories are kept below; an id the
   table does not know yet still appears, under its app group and its id.

     node scripts/build-web-catalog.js           write web/sound/catalog.js
     node scripts/build-web-catalog.js --check   exit 1 if the file is stale */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const catalog = require(path.join(root, 'src', 'audio-catalog.js'));
const configText = fs.readFileSync(path.join(root, 'src', 'theme-audio-config.js'), 'utf8');
const unreachableMatch = configText.match(/const UNREACHABLE = new Set\((\[[^\]]*\])\)/);
const UNREACHABLE = new Set(unreachableMatch ? JSON.parse(unreachableMatch[1].replace(/'/g, '"')) : []);
const OUT = path.join(root, 'web', 'sound', 'catalog.js');

// Editor categories, in display order.
const CATEGORIES = [
  'Menus and interface', 'Notifications and rewards', 'Gathering and tools', 'Farming, fishing and panning',
  'Combat: your attacks', 'Combat: hits, guards and falls', 'Movement', 'Health and survival warnings',
  'Building and doors', 'Opening stations and containers', 'Crafting: general', 'Crafting: smithing',
  'Crafting: sharpening', 'Crafting: alchemy', 'Crafting: weaving', 'Crafting: rune bench',
  'Crafting: spellwriting', 'Equipment', 'Magic: named spells', 'Magic: spell voices', 'Magic: spell effects',
  'Creatures', 'Instruments', 'Weather', 'Title screen', 'World events',
];

// id: [category index, name, when it plays, tags]. Tags: r = repeats while
// it lasts, d = quieter with distance.
const C = Object.fromEntries(CATEGORIES.map((name, i) => [name, i]));
const S = (category, name, when, tags = '') => [C[category], name, when, tags];
const MENU = 'Menus and interface', NOTE = 'Notifications and rewards', GATHER = 'Gathering and tools';
const FARM = 'Farming, fishing and panning', ATTACK = 'Combat: your attacks', HITS = 'Combat: hits, guards and falls';
const HEALTH = 'Health and survival warnings', BUILD = 'Building and doors', OPEN = 'Opening stations and containers';
const SMITH = 'Crafting: smithing', GRIND = 'Crafting: sharpening', ALCH = 'Crafting: alchemy', LOOM = 'Crafting: weaving';
const RUNE = 'Crafting: rune bench', QUILL = 'Crafting: spellwriting', GEAR = 'Equipment', NAMED = 'Magic: named spells';
const VOICE = 'Magic: spell voices', CUE = 'Magic: spell effects', BEAST = 'Creatures';

const INFO = {
  ui_tick: S(MENU, 'Menu click', 'Any menu button, row or tile'),
  ui_slot: S(MENU, 'Slot or line change', 'Changing the spell bar line, an instrument or a menu slot'),
  ui_stamp: S(MENU, 'Stamp / confirm thump', 'A craft or choice is stamped as done'),
  ui_ready: S(MENU, 'Ready chime', 'A cooldown ends, you leave combat, a bench result is ready'),
  ui_open: S(MENU, 'Screen opens', 'A screen or panel opens'),
  ui_close: S(MENU, 'Screen closes', 'A screen or panel closes'),
  ui_click: S(MENU, 'Character creator click', 'Buttons in the character creator'),
  ui_confirm: S(MENU, 'Character saved', 'Saving in the character creator, and some confirmations'),
  denied: S(MENU, 'Not allowed', 'An action or click is refused'),
  empty: S(MENU, 'Nothing there', 'A bow with no arrows, a recipe you cannot make'),
  objective: S(NOTE, 'Goal reached', 'A goal is done, a spell is learnt, a place is discovered'),
  tutorial_pip: S(NOTE, 'Tip / hint', 'Tutorial steps, success and hint notices'),
  tutorial_complete: S(NOTE, 'Tutorial finished', 'The tutorial is completed'),
  tutorial_prompt: S(NOTE, 'Tutorial prompt', 'Not used by the game at the moment'),
  loot_pop: S(NOTE, 'Loot line pops up', 'Each loot line after a kill or a harvest'),
  pickup: S(NOTE, 'Item picked up', 'A fish is caught, panning finds something, a hoe turns a cell'),
  wood: S(GATHER, 'Chop wood (tool)', 'Chopping a tree with a tool, or hitting wooden buildings'),
  stone: S(GATHER, 'Mine stone (tool)', 'Mining stone or ore with a tool, or hitting stone buildings'),
  fiber: S(GATHER, 'Gather fibre', 'Picking a fibre plant'),
  hand_wood: S(GATHER, 'Wood by hand', 'Gathering from a tree with bare hands'),
  hand_stone: S(GATHER, 'Stone by hand', 'Gathering stone with bare hands'),
  tree_fall: S(GATHER, 'Tree falls', 'A tree falls near you', 'd'),
  meteor_chip: S(GATHER, 'Meteor chip', 'A swing that only chips a meteor'),
  meteor_chunk: S(GATHER, 'Meteor chunk breaks', 'A chunk breaks off a meteor', 'd'),
  torch_light: S(GATHER, 'Torch lit', 'Lighting a torch'),
  torch_snuff: S(GATHER, 'Torch put out', 'Putting out a torch'),
  eat: S(GATHER, 'Eating', 'Eating, or feeding an animal'),
  pan_swish: S(FARM, 'Panning swish', 'Repeats while you wash a pan', 'r'),
  fishing_bite: S(FARM, 'Fish bites', 'The float dips; a panning result'),
  farm_plant: S(FARM, 'Plant / tend crop', 'Planting or tending a crop'),
  farm_harvest: S(FARM, 'Harvest crop', 'Harvesting a crop'),
  swing: S(ATTACK, 'Weapon / tool swing', 'An attack or harvest swing with a tool or weapon'),
  heavy_swing: S(ATTACK, 'Heavy swing', 'A heavy attack is released'),
  punch: S(ATTACK, 'Punch', 'An unarmed attack'),
  bow: S(ATTACK, 'Bow shot', 'An arrow is loosed; casting a fishing line'),
  heavy_armed: S(ATTACK, 'Heavy attack ready', 'A heavy attack is ready; the PvP badge changes'),
  bow_draw: S(ATTACK, 'Bow drawn', 'Drawing a bow'),
  impact_fist: S(ATTACK, 'Punch lands', 'Your unarmed blow hits'),
  impact_weapon: S(ATTACK, 'Weapon hit lands', 'Your weapon blow hits'),
  guard: S(HITS, 'Guard up', 'Raising your guard or locking on; a soft knock in some menus'),
  parry: S(HITS, 'Parry', 'You parry'),
  hurt: S(HITS, 'You are hit', 'You take damage'),
  down: S(HITS, 'Knocked out', 'You are knocked out'),
  collapse: S(HITS, 'Collapse / rockfall', 'A building is destroyed, a meteor crumbles, rocks fall', 'd'),
  yip: S(HITS, 'Companion yip', 'Your companion helps, comes back or warns you'),
  hit: S(HITS, 'Generic hit', 'A plain hit; also used where the game has no sound of its own'),
  jump: S('Movement', 'Jump', 'Space in the world'),
  low_stamina: S(HEALTH, 'Low stamina', 'Repeats while your stamina is low', 'r'),
  stamina_recovered: S(HEALTH, 'Stamina back', 'Your stamina has recovered'),
  low_health: S(HEALTH, 'Low health heartbeat', 'Repeats while your health is low', 'r'),
  swim_breath: S(HEALTH, 'Swimming: breath', 'Repeats while you are short of breath in water', 'r'),
  swim_drowning: S(HEALTH, 'Swimming: drowning', 'Repeats while you are drowning', 'r'),
  status_burning: S(HEALTH, 'Burning', 'Repeats while you burn', 'r'),
  status_poisoned: S(HEALTH, 'Poisoned', 'Repeats while you are poisoned', 'r'),
  status_wet: S(HEALTH, 'Drenched', 'Repeats while you are wet', 'r'),
  status_slow: S(HEALTH, 'Slowed', 'Repeats while you are slowed', 'r'),
  status_ward: S(HEALTH, 'Warded', 'Repeats while a ward protects you', 'r'),
  status_renewing: S(HEALTH, 'Renewing', 'Repeats while you heal over time', 'r'),
  status_cleansed: S(HEALTH, 'Cleansed', 'A bad effect is removed'),
  build: S(BUILD, 'Building action', 'Building actions without a sound of their own; settlement menus'),
  build_wood: S(BUILD, 'Place wood piece', 'Placing a wooden piece; dockyard work; launching a boat'),
  build_stone: S(BUILD, 'Place stone piece / upgrade', 'Placing a stone piece or upgrading one'),
  'build:toggle_door:open': S(BUILD, 'Door opens', 'You open a door'),
  'build:toggle_door:close': S(BUILD, 'Door closes', 'You close a door'),
  'build:toggle_door': S(BUILD, 'Door used', 'A door opens or closes (when the two above are not set)'),
  'build:rotate': S(BUILD, 'Piece rotated', 'Rotating a building piece'),
  'build:refinish': S(BUILD, 'Finish changed', 'Changing the finish of a piece'),
  'build:repair': S(BUILD, 'Piece repaired', 'Repairing a piece'),
  'build:delete': S(BUILD, 'Piece removed', 'Removing a piece'),
  'build:door_setting': S(BUILD, 'Door setting changed', 'Changing who may use a door'),
  'build:takedown_preview': S(BUILD, 'Takedown preview', 'Previewing a takedown'),
  'build:takedown_start': S(BUILD, 'Takedown started', 'Starting to take a piece down'),
  'build:takedown_cancel': S(BUILD, 'Takedown cancelled', 'Cancelling a takedown'),
  'build:takedown_finish': S(BUILD, 'Piece taken down', 'A takedown finishes'),
  chest: S(OPEN, 'Open: Chest / boat hold', 'Opening a chest or a boat\'s hold'),
  workbench_open: S(OPEN, 'Open: Workbench', 'Opening a workbench'),
  stonecutter_open: S(OPEN, 'Open: Stonecutter', 'Opening a stonecutter'),
  forge_open: S(OPEN, 'Open: Forge', 'Opening a forge'),
  smelter_open: S(OPEN, 'Open: Smelter', 'Opening a smelter'),
  anvil_open: S(OPEN, 'Open: Anvil', 'Opening an anvil'),
  campfire_open: S(OPEN, 'Open: Campfire', 'Opening a campfire'),
  camp_open: S(OPEN, 'Open: Camp', 'Opening a camp'),
  house_open: S(OPEN, 'Open: House', 'Opening a house'),
  market_stall_open: S(OPEN, 'Open: Market stall', 'Opening a market stall'),
  loom_open: S(OPEN, 'Open: Loom', 'Opening a loom'),
  craft: S('Crafting: general', 'Craft', 'Any craft, and many menu confirmations'),
  smith_light: S(SMITH, 'Light strike', 'A light hammer strike at the forge'),
  smith_heavy: S(SMITH, 'Heavy strike', 'A heavy hammer strike at the forge'),
  smith_cold: S(SMITH, 'Strike on cold metal', 'Striking metal that has cooled'),
  smith_heat: S(SMITH, 'Heating', 'Putting the metal in the fire'),
  smith_cool: S(SMITH, 'Cooling', 'Cooling the hot metal in water'),
  smith_finish: S(SMITH, 'Blade finished', 'The forged piece is done'),
  grind_pass: S(GRIND, 'Pass', 'A pass over the grindstone'),
  grind_dip: S(GRIND, 'Dip in water', 'Dipping the blade in water'),
  grind_strop: S(GRIND, 'Strop', 'Stropping the edge'),
  grind_gouge: S(GRIND, 'Gouge', 'A bad pass gouges the edge'),
  grind_tick: S(GRIND, 'Tick', 'A small step on the grind bench'),
  grind_lift: S(GRIND, 'Lift', 'Lifting the blade off'),
  grind_gleam: S(GRIND, 'Gleam', 'The edge gleams'),
  grind_stamp: S(GRIND, 'Stamp', 'The result is stamped'),
  grind_dull: S(GRIND, 'Dull', 'The edge stays dull'),
  grind_soft: S(GRIND, 'Soft', 'A soft step on the grind bench'),
  alch_clink: S(ALCH, 'Bottle clink', 'A bottle is picked up; splash potions'),
  alch_unclink: S(ALCH, 'Bottle back', 'A bottle is put back'),
  alch_grind: S(ALCH, 'Grind herbs', 'Grinding herbs'),
  alch_skid: S(ALCH, 'Skid', 'A slip at the alchemy table'),
  alch_due: S(ALCH, 'Step due', 'The next brewing step is due'),
  alch_bubble: S(ALCH, 'Bubbling', 'The brew bubbles'),
  alch_pour: S(ALCH, 'Pour', 'Pouring'),
  alch_cork: S(ALCH, 'Cork', 'Corking a bottle'),
  alch_band: S(ALCH, 'Band', 'Banding a bottle'),
  alch_sip: S(ALCH, 'Sip / drink', 'Drinking a potion'),
  alch_done: S(ALCH, 'Brew done', 'The potion is done'),
  loom_shuttle: S(LOOM, 'Shuttle', 'The shuttle passes'),
  loom_pull: S(LOOM, 'Pull', 'Pulling the thread'),
  loom_beat: S(LOOM, 'Beat', 'Beating the row in'),
  loom_miss: S(LOOM, 'Miss', 'A missed step at the loom'),
  loom_row: S(LOOM, 'Row done', 'A row is finished'),
  loom_done: S(LOOM, 'Cloth done', 'The cloth is finished'),
  rune_up: S(RUNE, 'Choice up', 'Moving up a choice at the rune bench'),
  rune_down: S(RUNE, 'Choice down', 'Moving down a choice at the rune bench'),
  rune_carved: S(RUNE, 'Rune carved', 'A rune is carved'),
  quill_tap: S(QUILL, 'Tap', 'A tap while inscribing'),
  quill_back: S(QUILL, 'Erase', 'Erasing a stroke'),
  quill_stroke: S(QUILL, 'Stroke', 'Drawing a stroke'),
  quill_check: S(QUILL, 'Check', 'A stroke is checked'),
  quill_glyph: S(QUILL, 'Glyph done', 'A glyph is complete'),
  quill_written: S(QUILL, 'Scroll written', 'The scroll is finished'),
  quill_refused: S(QUILL, 'Refused', 'The inscription is refused'),
  equip_metal: S(GEAR, 'Put on metal', 'Putting on metal gear'),
  equip_leather: S(GEAR, 'Put on leather or cloth', 'Putting on leather or cloth gear'),
  unequip_metal: S(GEAR, 'Take off metal', 'Taking off metal gear'),
  unequip_leather: S(GEAR, 'Take off leather or cloth', 'Taking off leather or cloth gear'),
  'note:pluck': S('Instruments', 'Lute (plucked)', 'Each lute note, yours or another player\'s; pitch follows the note'),
  'note:breath': S('Instruments', 'Flute (breath)', 'Each flute note, yours or another player\'s; pitch follows the note'),
  'note:drum': S('Instruments', 'Drum', 'Each drum hit, yours or another player\'s'),
  thunder: S('Weather', 'Thunder', 'A moment after lightning; muffled indoors'),
  'title:blip': S('Title screen', 'Title screen blip', 'Choosing a character on the title screen'),
  'zone:change': S('World events', 'Entering another region', 'You arrive in a different region'),
  'zone:change:combat': S('World events', 'Entering another region in a fight', 'As above, while another player is fighting you'),
};
const SPELLS = { spark_launch: 'Spark launch', spark: 'Spark', starburst: 'Starburst', nova: 'Nova', mend: 'Mend', renewal: 'Renewal',
  purify: 'Purify', hashguard: 'Hashguard', crosshatch: 'Crosshatch', bastion: 'Bastion', tildewash: 'Tildewash', breaker: 'Breaker', maelstrom: 'Maelstrom' };
for (const [id, name] of Object.entries(SPELLS)) INFO['magic_' + id] = S(NAMED, name, `The ${name} spell, when it has no composed look`, 'd');
const ESSENCES = ['fire', 'wind', 'water', 'ward', 'life', 'venom'];
const PHASES = { charge: 'While a composed spell charges', release: 'A composed spell is cast', impact: 'A composed spell hits' };
for (const [phase, when] of Object.entries(PHASES)) for (const e of ESSENCES) {
  INFO[`spell:${phase}:${e}`] = S(VOICE, `${e[0].toUpperCase() + e.slice(1)} spell ${phase}`, `${when} (${e})`);
}
const CUES = { tick: 'Glyph revealed', steam: 'Steam hiss', gust: 'Gust', bloom: 'Bloom', chip: 'Rock chip', shatter: 'Rock shatters',
  reap: 'Reap', char: 'Tree chars', link: 'Link snaps' };
for (const [id, name] of Object.entries(CUES)) INFO['spell-cue:' + id] = S(CUE, name, 'A small cue during a spell');
const BEASTS = { step: ['Heavy footfall', 'A big creature walks'], roar: ['Roar', 'A creature roars'], bellow: ['Bellow', 'A creature bellows'],
  snarl: ['Snarl', 'A creature snarls'], snort: ['Snort', 'A creature snorts'], hiss: ['Hiss', 'A creature hisses'],
  rumble: ['Rumble', 'A creature rumbles'], rattle: ['Rattle', 'A creature rattles'], quills: ['Quill volley', 'A creature shoots quills'],
  stomp: ['Ground slam', 'A creature slams the ground'], hurt: ['Hurt', 'A creature is hurt'], death: ['Death', 'A creature dies'],
  dazed: ['Dazed', 'A creature is dazed'], notice: ['Notices you', 'A creature notices you'], bite: ['Bite lands on you', 'A bite hits you'],
  maul: ['Claws land on you', 'Claws hit you'], ram: ['Charge lands on you', 'A charge hits you'],
  pierce: ['Quill or thorn lands on you', 'A quill or thorn hits you'], buzz: ['Swarm drone', 'Repeats while a swarm is near'],
  zap: ['Eel zap', 'An eel zaps'] };
for (const [id, [name, when]] of Object.entries(BEASTS)) INFO['beast_' + id] = S(BEAST, name, when, id === 'buzz' ? 'rd' : 'd');

function build() {
  const groups = CATEGORIES.map(name => ({ name, events: [] }));
  const extra = new Map();
  for (const group of [...catalog.groups, ...catalog.extra]) {
    for (const id of group.ids) {
      const info = INFO[id];
      const event = { id, name: info ? info[1] : id, when: info ? info[2] : '' };
      if (info && info[3].includes('r')) event.repeats = true;
      if (info && info[3].includes('d')) event.distance = true;
      if (UNREACHABLE.has(id)) event.unreachable = true;
      if (info) groups[info[0]].events.push(event);
      else {
        if (!extra.has(group.name)) extra.set(group.name, { name: group.name, events: [] });
        extra.get(group.name).events.push(event);
      }
    }
  }
  const all = [...groups.filter(g => g.events.length), ...extra.values()];
  return '// Generated by scripts/build-web-catalog.js from src/audio-catalog.js and\n'
    + '// src/theme-audio-config.js. Do not edit by hand: run that script.\n'
    + 'export const CATEGORIES = ' + JSON.stringify(all, null, 0).replace(/\},\{"name"/g, '},\n{"name"').replace(/\},\{"id"/g, '},\n  {"id"') + ';\n';
}

const text = build();
if (process.argv.includes('--check')) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (current !== text) { console.error('web/sound/catalog.js is out of date: run node scripts/build-web-catalog.js'); process.exit(1); }
  console.log('web/sound/catalog.js is up to date');
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, text);
  console.log(`wrote ${path.relative(root, OUT)}`);
}
