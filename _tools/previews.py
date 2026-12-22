"""Draws the Discord preview pictures of shared waypoints, one per region:
uri/previews/map/ for the normal look and uri/previews/globe/ for Christmas.

    python _tools/previews.py            both sets
    python _tools/previews.py 0,0        only these regions, to look at a change

Drawn on a 300x158 grid and enlarged 4 times, so the pixels stay square. Regions
that would look the same (open sea) share one picture; index.json in each folder
says which picture a region uses. Needs Pillow and the Consolas font (Windows)."""
import hashlib, json, math, random, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

SITE = Path(__file__).resolve().parent.parent
OUT = SITE / 'uri' / 'previews'
W, H = 300, 158
rgb = lambda h: tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))
INK, PAPER, GOLD, LO, SNOW, SNOW2, MUTED, CYAN = map(rgb, ('#0b1110', '#efe7cf', '#e3c170', '#8d6f31', '#f6f4ea', '#dfe5de', '#b3b8a4', '#8ed1dd'))
SEA = (68, 157, 213)                    # the map's own sea, where it has no picture
LINE = (157, 178, 126)
font = lambda size: ImageFont.truetype('C:/Windows/Fonts/consolab.ttf', size)

def regions():
    return json.loads((SITE / 'uri/regions.json').read_text('utf-8'))['regions']

# ---- the map (the same grid as uri/share.js: 32 m a pixel, regions 1472 m across)
def centre(q, r): return (1472 * (q + r / 2) + 23104) / 32, (59664 + 736 * math.sqrt(3) * r) / 32
def corners(q, r):
    cx, cy = centre(q, r); size = 1472 / math.sqrt(3) / 32
    return [(cx + size * math.sin(math.radians(60 * k)), cy - size * math.cos(math.radians(60 * k))) for k in range(6)]
def terrain(x0, y0, w, h):
    im = Image.new('RGB', (w, h), SEA)
    for ty in range(y0 // 128, (y0 + h - 1) // 128 + 1):
        for tx in range(x0 // 128, (x0 + w - 1) // 128 + 1):
            f = SITE / f'uri/world/{tx}_{ty}.webp'
            if tx >= 0 and ty >= 0 and f.exists():
                with Image.open(f) as tile: tile = tile.convert('RGBA'); im.paste(tile, (tx * 128 - x0, ty * 128 - y0), tile)
    return im
def region_map(q, r, w, h, cy):
    """The region in a w x h picture, 2 grid pixels a map pixel, its centre cy down; and a function giving any region's hex in it."""
    mx, my = centre(q, r); x0, y0 = round(mx - w / 4), round(my - cy / 2)
    im = terrain(x0, y0, w // 2 + 1, h // 2 + 1); im = im.resize((im.width * 2, im.height * 2), 0).crop((0, 0, w, h))
    return im, lambda a, b: [(round((x - x0) * 2), round((y - y0) * 2)) for x, y in corners(a, b)]

# ---- parts
def text(im, y, t, size, fill, shadow=False):
    d = ImageDraw.Draw(im); d.fontmode = '1'; f = font(size); x = int((W - d.textlength(t, font=f)) / 2)
    if shadow: d.text((x + 1, y + 1), t, font=f, fill=INK)
    d.text((x, y), t, font=f, fill=fill)
def lettering(im, y, t, snow, size=20, width=284):
    """Gold letters centred on y, made smaller until they fit."""
    t = t.upper()
    while font(size).getlength(t) > width: size -= 1
    m = Image.new('1', (W, size + 10)); d = ImageDraw.Draw(m); d.fontmode = '1'
    d.text((int((W - font(size).getlength(t)) / 2), 3), t, font=font(size), fill=1)
    _, top, _, bottom = m.getbbox(); y -= (bottom - top) // 2 + top
    for dy, c in ((2, INK), (1, LO), (0, GOLD)): im.paste(c, (0, y + dy), m)
    if snow:
        p = m.load()
        for px in range(W):
            for py in range(top, top + (bottom - top) // 3):
                if p[px, py] and not p[px, py - 1]: im.putpixel((px, y + py), SNOW); im.putpixel((px, y + py - 1), SNOW)
def snow_on(im, x0, x1, y):
    r = random.Random(x0 * 7 + y); h = 3; d = ImageDraw.Draw(im)
    for x in range(x0, x1, 4):
        h = max(2, min(6, h + r.choice((-1, 0, 0, 1)))); d.rectangle([x, y - h, min(x + 3, x1 - 1), y], fill=SNOW)
    d.line([x0, y + 1, x1 - 1, y + 1], fill=SNOW2)

# ---- the two designs
def draw_map(q, r, name):
    im, hexagon = region_map(q, r, W, H, 60); d = ImageDraw.Draw(im)
    for dq in range(-3, 4):
        for dr in range(-3, 4): p = hexagon(q + dq, r + dr); d.line(p + p[:1], fill=LINE)
    own = hexagon(q, r); shade = Image.new('L', (W, H), 90); ImageDraw.Draw(shade).polygon(own, fill=0)
    im.paste(INK, (0, 0), shade); d.line(own + own[:1], fill=CYAN, width=2)
    d.rectangle([0, 117, W, H], fill=INK); d.rectangle([0, 117, W, 118], fill=GOLD); d.line([0, 119, W, 119], fill=LO)
    lettering(im, 131, name, False); text(im, 141, 'Shared waypoint', 13, MUTED); return im

BAYER = ((0, 8, 2, 10), (12, 4, 14, 6), (3, 11, 1, 9), (15, 7, 13, 5))
REDS = [rgb(c) for c in ('#4a1014', '#7d1d21', '#a82a2a', '#cf3a34', '#e4574b', '#f08a78')]
FLAKE = ('..#.#..', '#..#..#', '.#.#.#.', '..###..', '.#.#.#.', '#..#..#', '..#.#..')

def backdrop():
    im = Image.open(SITE / '_tools/globe-backdrop.png').convert('RGB').crop((36, 40, 336, 198))
    im.paste(im.crop((150, 128, 180, 158)), (204, 128))         # no lamp or player behind the name
    im = Image.blend(im, Image.new('RGB', (W, H), INK), .45); px = im.load()
    for y in range(122, H):
        for x in range(W): px[x, y] = tuple(int(v * (1 - min(.35, (y - 122) / 40))) for v in px[x, y])
    return im

def draw_globe(q, r, name):
    im = backdrop(); px = im.load(); cx, cy, R = W // 2, 52, 49
    rim, side, dip = 39, 85, 8.9          # the base's round rim: half its width, its height at the sides, how far the front dips
    def red(x, half, y, shift=0):       # round sides: lit from the left, dark at both edges
        k = x / half; v = 3.7 - 2.3 * (k + .3) ** 2 + shift; i = max(0, min(4.99, v))
        return REDS[int(i) + ((i - int(i)) * 16 > BAYER[y % 4][(x + cx) % 4] + .5)]
    curve = lambda x, half, d: d * math.sqrt(max(0, 1 - (x / half) ** 2))
    d = ImageDraw.Draw(im)
    d.ellipse([cx - 58, 112, cx + 58, 130], fill=rgb('#1c2629'))                          # shadow on the snow
    d.ellipse([cx - rim, side - dip, cx + rim, side + dip], fill=REDS[0])                  # inside of the rim, behind the glass

    # the glass, with the region and settled snow in it
    m, _ = region_map(q, r, 2 * R + 1, 2 * R + 1, R - 4); g = m.load(); rnd = random.Random(8)
    for y in range(2 * R + 1):
        for x in range(2 * R + 1):
            drift = 2 * R - 22 + 2.2 * math.sin(x / 9) + 1.5 * math.sin(x / 4 + 1)
            if y > drift: g[x, y] = SNOW if y < drift + 6 else SNOW2 if (y + x) % 2 or y < drift + 9 else rgb('#c3d0d2')
            k = math.hypot(x - R, y - R) / R
            if k > .78: g[x, y] = tuple(max(0, int(v * (1 - (k - .78) * 1.5))) for v in g[x, y])
    e = ImageDraw.Draw(m)
    for _ in range(46):
        x, y = rnd.randrange(2 * R), rnd.randrange(2 * R - 24); b = rnd.random() < .3; e.rectangle([x, y, x + b, y + b], fill=(226, 232, 228))
    e.arc([6, 6, 2 * R - 6, 2 * R - 6], 196, 246, fill=(232, 243, 247), width=3); e.arc([6, 6, 2 * R - 6, 2 * R - 6], 252, 258, fill=(232, 243, 247), width=3)
    e.arc([5, 5, 2 * R - 5, 2 * R - 5], 12, 40, fill=(170, 200, 210))
    glass = Image.new('1', m.size); ImageDraw.Draw(glass).ellipse([0, 0, 2 * R, 2 * R], fill=1)
    ring = Image.new('L', (W, side + 3)); rd = ImageDraw.Draw(ring)
    rd.ellipse([cx - R - 2, cy - R - 2, cx + R + 2, cy + R + 2], fill=1); rd.ellipse([cx - R - 1, cy - R - 1, cx + R + 1, cy + R + 1], fill=2)
    for y in range(ring.height):
        for x in range(cx - R - 2, cx + R + 3):
            v = ring.getpixel((x, y))
            if v and not (y > side - dip and px[x, y] == REDS[0] and v == 1): px[x, y] = INK if v == 1 else rgb('#a9c6d2')
    im.paste(m, (cx - R, cy - R), glass); px = im.load()

    # the base, in front of the glass: its rim curves down across the front
    foot = 112
    for x in range(-rim - 5, rim + 6):
        for y in range(side, foot + 10):
            half = rim + 5 * max(0, y - side) / (foot - side)
            if abs(x) > half + 1: continue
            top = side + curve(x, rim, dip)
            if y < top or abs(x) > rim and y < side + 2: continue
            px[cx + x, y] = INK if abs(x) > half else REDS[5] if y < top + 1 and abs(x) < rim - 3 else red(x, half, y)
    for x in range(-49, 50):            # the wider, rounded foot
        a, b = foot + curve(x, 49, dip) - 1 + max(0, abs(x) - 46), foot + curve(x, 49, dip) + 6 - max(0, abs(x) - 45)
        for y in range(int(a), int(b) + 2):
            px[cx + x, y] = INK if y > b or abs(x) == 49 else red(x, 49, y, (1.1, .7, .2, 0, -.5, -1, -1.6, -2)[min(7, y - int(a))])
        if abs(x) < 46: px[cx + x, int(a) - 1] = REDS[0]
    n = 14
    for i in range(-n, n + 1):          # gold beads along the rim, closer together towards the sides
        x = round((rim - 1) * math.sin(i / n * math.pi / 2)); y = round(side + curve(x, rim, dip)) + 2; x -= x > 0
        for a, b, c in ((0, 0, rgb('#ffeeb0')), (1, 0, GOLD), (0, 1, GOLD), (1, 1, LO), (0, 2, REDS[0]), (1, 2, REDS[0])): px[cx + x + a, y + b] = c
    for x in (-25, 0, 25):
        y0 = round(side + curve(x, rim, dip)) + 9
        for j, row in enumerate(FLAKE):
            for i, c in enumerate(row):
                if c == '#': px[cx + x + i - 3, y0 + j] = SNOW
    lettering(im, 141, name, True, 22); return im

DESIGNS = {'map': draw_map, 'globe': draw_globe}

def save(job):
    design, q, r, name, file = job
    im = DESIGNS[design](q, r, name).quantize(256, dither=Image.Dither.NONE)
    im.resize((W * 4, H * 4), 0).crop((0, 1, 1200, 631)).save(OUT / design / file, optimize=True)

def main(only):
    todo = [x for x in regions() if not only or (x[0], x[1]) in only]
    for design in DESIGNS:
        (OUT / design).mkdir(parents=True, exist_ok=True)
        jobs, used, seen = [], {}, {}
        for q, r, name in todo:
            mx, my = centre(q, r); look = hashlib.sha1(terrain(round(mx) - 78, round(my) - 32, 156, 64).tobytes() + name.encode()).digest()
            if look not in seen: seen[look] = f'{q}_{r}.png'; jobs.append((design, q, r, name, seen[look]))
            used[f'{q}_{r}'] = seen[look]
        with ProcessPoolExecutor() as pool: list(pool.map(save, jobs, chunksize=16))
        if only: continue
        for f in (OUT / design).glob('*.png'):
            if f.name not in seen.values(): f.unlink()
        (OUT / design / 'index.json').write_text(json.dumps(used, separators=(',', ':')) + '\n', 'utf-8', newline='\n')
        print(f'{design}: {len(jobs)} pictures for {len(used)} regions, {sum(f.stat().st_size for f in (OUT / design).glob("*.png")) / 1e6:.1f} MB')

if __name__ == '__main__':
    main({tuple(map(int, a.split(','))) for a in sys.argv[1:]})
