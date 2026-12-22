"""Turns ASCII studio pictures (384 characters across, 10 pixels each) into what scene.js draws:
which character sits in each square, its two colours, and the snowflakes on top.

    python _tools/scenes.py "<ascii-studio/renders>"

Writes <name>.scene, and <name>.webp for browsers that can't draw it."""
import collections, struct, sys, zlib
from pathlib import Path
import numpy as np
from PIL import Image

SITE = Path(__file__).resolve().parent.parent
PX = 10
SCENES = {'town': '2026-12-22 10.45.59 regular', 'river': '2026-12-22 10.51.59 regular',
          'christmas-town': '2026-12-22 10.45.59 festive', 'christmas-river': '2026-12-22 10.51.59 festive'}
WHITE = np.array([.93, .96, 1.0], np.float32) * 255
LEVELS = np.array([0, .55, .8, .92], np.float32)        # how strongly the studio draws its flakes

def cells(path):
    a = np.asarray(Image.open(path).convert('RGB')); h, w, _ = a.shape
    assert w % PX == 0 and h % PX == 0, f'{path}: not {PX} pixels a character'
    return w // PX, h // PX, a.reshape(h // PX, PX, w // PX, PX, 3).swapaxes(1, 2).reshape(-1, PX * PX, 3).astype(np.float32)

def two_colours(c):
    """Mask of each square split at its two farthest colours, and how well two colours explain it."""
    p = c[:, 0]; far = c[np.arange(len(c)), ((c - p[:, None]) ** 2).sum(2).argmax(1)]
    d1, d2 = ((c - p[:, None]) ** 2).sum(2), ((c - far[:, None]) ** 2).sum(2)
    m = d2 < d1; m[m.mean(1) > .5] ^= True
    return m, np.sqrt(np.minimum(d1, d2).max(1)), np.sqrt(((p - far) ** 2).sum(1))

def alphabet(all_cells):
    """The characters in use: masks seen often in squares with clear contrast."""
    n = collections.Counter()
    for c in all_cells:
        m, err, contrast = two_colours(c); ok = (err < 3.5) & (contrast > 14)
        n.update(map(bytes, np.packbits(m[ok], axis=1)))
    keep = [b for b, v in n.most_common() if v >= 12][:127]
    return np.array([np.unpackbits(np.frombuffer(b, np.uint8))[:PX * PX] for b in keep], bool)

def fit(c, glyphs, w=None):
    """Best character and colours for each square. w leaves pixels out (those under a flake)."""
    n = len(c); w = np.ones(c.shape[:2], np.float32) if w is None else w.astype(np.float32)
    best = np.full(n, np.inf, np.float32); idx = np.zeros(n, np.uint8); fg = np.zeros((n, 3), np.float32); bg = fg.copy()
    wc = c * w[..., None]; sq = (wc * c).sum((1, 2)); tot = wc.sum(1); cnt = w.sum(1)
    for k in range(len(glyphs) + 1):
        if k:
            g = glyphs[k - 1]; a = w[:, g].sum(1); b = cnt - a; s1 = wc[:, g].sum(1); s0 = tot - s1
        else: a, b, s1, s0 = np.zeros(n, np.float32), cnt, np.zeros_like(tot), tot
        m1, m0 = s1 / np.maximum(a, 1)[:, None], s0 / np.maximum(b, 1)[:, None]
        e = sq - (s1 * m1).sum(1) - (s0 * m0).sum(1)
        if k: e = np.where((a < 1) | (b < 1), np.inf, e + 25)       # a plain square unless the character earns its place
        t = e < best; best[t] = e[t]; idx[t] = k; bg[t] = m0[t]; fg[t] = m1[t] if k else m0[t]
    return idx, fg, bg

def draw(idx, fg, bg, glyphs):
    m = np.vstack([np.zeros((1, PX * PX), bool), glyphs])[idx][..., None]
    return np.where(m, fg[:, None], bg[:, None])

def snow(c, idx, fg, bg, glyphs):
    """Finds the flakes: works out what is under them, then how strong the white is on top."""
    odd = np.flatnonzero(two_colours(c)[1] > 3.5); o = c[odd]; w = np.ones(o.shape[:2], bool)
    for _ in range(6):
        i, f, b = fit(o, glyphs, w); r = o - draw(i, f, b, glyphs)
        w2 = ~((r.sum(2) > 8) | (np.abs(o - WHITE).sum(2) < 60)); short = w2.sum(1) < 20; w2[short] = w[short]
        if (w2 == w).all(): break
        w = w2
    base = draw(i, f, b, glyphs); d = WHITE - base; k = ((o - base) * d).sum(2) / np.maximum((d * d).sum(2), 1)
    level = np.abs(k[..., None] - LEVELS).argmin(2).astype(np.uint8)
    idx[odd], fg[odd], bg[odd] = i, f, b
    has = level.any(1); return odd[has], level[has]

def planes(rgb, cols, rows):
    """Neighbouring squares look alike, so store each colour as its difference from a guess."""
    v = rgb.astype(np.int16); v = np.stack([v[:, 1], v[:, 0] - v[:, 1], v[:, 2] - v[:, 1]]).reshape(3, rows, cols)
    left = np.zeros_like(v); up = left.copy(); left[..., 1:] = v[..., :-1]; up[:, 1:] = v[:, :-1]
    guess = np.where(np.arange(rows)[:, None] == 0, left, np.where(np.arange(cols) == 0, up, (left + up) >> 1))
    return ((v - guess) & 255).astype(np.uint8).tobytes()

def main(folder):
    pics = {name: cells(Path(folder) / f'{src}.png') for name, src in SCENES.items()}
    glyphs = alphabet([c for _, _, c in pics.values()])
    for name, (cols, rows, c) in pics.items():
        idx, fg, bg = fit(c, glyphs)
        at, level = snow(c, idx, fg, bg, glyphs) if name.startswith('christmas') else (np.zeros(0, int), np.zeros((0, PX * PX), np.uint8))
        fg, bg = np.rint(fg).clip(0, 255), np.rint(bg).clip(0, 255)
        back = draw(idx, fg, bg, glyphs)
        if len(at): k = LEVELS[level][..., None]; back[at] = back[at] * (1 - k) + WHITE * k
        e = np.abs(back - c).max(2)
        bits = level.reshape(-1, PX * PX // 4, 4) @ np.array([1, 4, 16, 64], np.uint8)
        body = b''.join([np.packbits(glyphs, axis=1).tobytes(), idx.tobytes(), planes(bg, cols, rows), planes(fg, cols, rows),
                         np.diff(at, prepend=0).astype('<u2').tobytes(), bits.astype(np.uint8).tobytes()])
        data = zlib.compress(struct.pack('<5H', cols, rows, PX, len(glyphs), len(at)) + body, 9)
        (SITE / f'{name}.scene').write_bytes(data)
        img = Image.open(Path(folder) / f'{SCENES[name]}.png').convert('RGB')
        img.resize((img.width // 2, img.height // 2), Image.BOX).save(SITE / f'{name}.webp', quality=86, method=6)
        print(f'{name}: {len(glyphs)} characters, {len(at)} squares with snow, {len(data) // 1024} KB; '
              f'pixels within 4 of the picture: {(e <= 4).mean():.2%}, over 24 off: {(e > 24).mean():.3%}')

if __name__ == '__main__': main(sys.argv[1])
