// The Waypoint Notebook mod's icons and colours (builtin-mods/waypoint-notebook/mod.js), for the share page.
// icons:start (the same lines are in the mod's mod.js and the website's uri/marks.js; waypoint-sharing/check.mjs compares them)
// Pixel art, 11 wide: h light, o the waypoint's colour, s shade, w glint, n wood or stone, d dark. A dark outline is added around it.
const SPRITES = {
  flag: '.n........./.nhhh..hhh./.nhoohhooo./.nhooooooo./.noooooooo./.nooossooo./.nsss..sss./.n........./.n........./.n........./.n.........',
  pin: '...hhhhh.../..hhoooos../.hhodddoos./.hoodddoos./.hoodddoos./..hooooos../...hooos.../....hos..../....hos..../.....o...../.....s.....',
  star: '.....h...../.....h...../....hoo..../....hoo..../hhhhhoooooo/.hhoooooos./..hoooooo../..hoooooo../..hoo.oos../.hoo...oos./.s.......s.',
  heart: '..hh...oo../.hhhh.oooo./hhwhooooooo/hhoooooooos/hooooooooos/.hooooooos./..hooooos../...hooos.../....oos..../.....s.....',
  cross: '.hh.....oo./hhoo...oooo/.hooo.oooo./..hooooos../...hooos.../..hooooos../.hooo.ooos./hooo...ooos/.ss.....ss.',
  gem: '..hhhhhhh../.hwhooooos./hhhhooooooo/.hooooooos./..hooooos../...hooos.../....hos..../.....s.....',
  home: '.....h...../....hho..../...hhooo.../..hhooooo../.hhooooooo./hhooooooooo/.nnnnnnnnn./.nnndddnnn./.nnndddnnn./.nnndddnnn.',
  shop: '...h.h.h.../....hoo..../....nnn..../...hhooo.../..hhoooos../.hhoooooos./.hooooooos./.hooooooos./.hooooooos./..sssssss..',
  chest: '.hhhhhhhhh./hhoooooooos/hooooooooos/ddddnnndddd/hooonnnooos/hoooonoooos/hooooooooos/hooooooooos/sssssssssss',
  skull: '..hhhhhhh../.hhoooooos./.hooooooos./.hddooodds./.hddooodds./.hooodooos./..hooooos../...ododo.../...ododo...',
  sword: '.....h...../....hos..../....hos..../....hos..../....hos..../....hos..../....hos..../..nnnnnnn../.....n...../.....n...../....nnn....',
  pickaxe: '..hhhhhhh../.hoooooooo./hoo..n..oos/ho...n...os/o....n....s/.....n...../.....n...../.....n...../.....n...../.....n...../.....n.....',
  tree: '.....h...../....hoo..../...hhooo.../....hoo..../...hhooo.../..hhoooos../...hhooo.../..hhoooos../.hhoooooos./....nnn..../....nnn....',
  herb: '....hho..../....hoo..../.hhhwwwooo./.hoowwwoos./.ooowwwsss./....oos..../....oss..../.....n...../..nn.n...../...nnn...../.....n.....',
  fish: '...hhhh...h/..hooooo.ho/.hdoooooooo/hoooooooooo/.oooooooooo/..sssoo..so/....ss....s',
  campfire: '.....h...../....hh...../....hoh..../..h.hooh.../..hhooooh../..hoowwoo../..hoowwoo../...oowwo.../.nn.....nn./..nnnnnnn../.nn.....nn.',
  boat: '.....n...../.....nh..../.....nho.../.....nhoo../.....nhooo./.....nhoooo/.....n...../nnnnnnnnnnn/.nnnnnnnnn./..nnnnnnn..',
  cave: '...hhhhh.../..hhooooo../.hhoooooos./.hoodddoos./hoodddddoos/hoodddddoos/hoodddddoos/hoodddddoos/oodddddddss',
  circle: '...hhhhh.../..hhoooos../.hhoooooos./.hooooooos./.hooooooos./.hooooooos./.oooooosss./..oooosss../...sssss...',
  square: '.hhhhhhhhh./.hooooooos./.hooooooos./.hooooooos./.hooooooos./.hooooooos./.hooooooos./.hooooooos./.sssssssss.',
  triangle: '.....h...../....hoo..../....hoo..../...hooos.../...hooos.../..hooooos../..hooooos../.hooooooos./.sssssssss.',
};
const OLD_ICONS = ['circle', 'square', 'triangle'];   // from before the pixel art: still drawn, no longer offered
const SPRITE_FOOT = { pin: [6.5, 12], flag: [2.5, 12] };   // the point of the drawing that marks the spot, else its middle
const spriteMix = (c, to, a) => '#' + [1, 3, 5].map(i => Math.round(parseInt(c.slice(i, i + 2), 16) * (1 - a) + to * a).toString(16).padStart(2, '0')).join('');
const spriteShapes = {};
// One icon in one colour, as [[fill, path data], ...] to draw in this order on a 13 x 13 grid.
function spritePaths(name, colour) {
  if (!Object.hasOwn(SPRITES, name)) name = 'pin';
  if (!spriteShapes[name]) {
    const rows = SPRITES[name].split('/'), top = 1 + Math.floor((11 - rows.length) / 2);
    const at = (x, y) => (rows[y] || '')[x] || '.', near = (x, y) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => at(x + a, y + b) !== '.');
    const path = has => {
      let d = '';
      for (let y = -1; y <= rows.length; y++) for (let x = -1; x < 12; x++) {
        let n = 0;
        while (x + n < 12 && has(x + n, y)) n++;
        if (n) { d += `M${x + 1} ${y + top}h${n}v1h-${n}z`; x += n; }
      }
      return d;
    };
    // The outline and the colour lie under the rest, so no gap shows between two tones at any size.
    spriteShapes[name] = [['line', path(near)], ['o', path((x, y) => at(x, y) !== '.')], ...['h', 's', 'w', 'n', 'd'].map(t => [t, path((x, y) => at(x, y) === t)])].filter(s => s[1]);
  }
  const fill = { line: '#0a140e', o: colour, h: spriteMix(colour, 255, .45), s: spriteMix(colour, 0, .32), w: '#fffbe6', n: '#d9c9a0', d: '#17201a' };
  return spriteShapes[name].map(([t, d]) => [fill[t], d]);
}
// icons:end

export const COLORS = { red: '#ff6b6b', orange: '#ffa94d', yellow: '#ffe066', green: '#8ce99a', blue: '#4dabf7', purple: '#b197fc', pink: '#f783ac', white: '#f1f3f5' };
export const DEFAULT_COLOR = '#9fe0ff';      // a waypoint without a colour of its own
export { SPRITES, OLD_ICONS, SPRITE_FOOT, spritePaths };
