// Draws the game scenes one character at a time, so they stay sharp on any screen:
// every square is a whole number of screen pixels. The .scene files come from _tools/scenes.py.
'use strict';
(() => {
  const root = document.documentElement, look = getComputedStyle(root).getPropertyValue('--look').trim();
  const FLAKE = [237, 245, 255], LEVEL = [0, .55, .8, .92], files = {};

  async function read(name) {
    const r = await fetch(new URL(`${look}${name}.scene`, document.baseURI));
    if (!r.ok) throw Error(`${name}: ${r.status}`);
    const b = new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const word = i => b[i] | b[i + 1] << 8, [cols, rows, px, count, snowy] = [0, 2, 4, 6, 8].map(word), n = cols * rows;
    let at = 10; const take = k => b.subarray(at, at += k);
    // each character as px*px on/off, number 0 being an empty square
    const row = Math.ceil(px * px / 8), glyphs = [new Uint8Array(px * px)];
    for (let g = 0; g < count; g++) { const bits = take(row); glyphs.push(Uint8Array.from({ length: px * px }, (_, i) => bits[i >> 3] >> (7 - (i & 7)) & 1)); }
    const chars = take(n), bg = colours(take(n * 3), cols, rows), fg = colours(take(n * 3), cols, rows);
    const snow = new Map(), where = take(snowy * 2), size = px * px / 4;
    for (let i = 0, c = 0; i < snowy; i++) { c += where[i * 2] | where[i * 2 + 1] << 8; const bits = take(size); snow.set(c, Float32Array.from({ length: px * px }, (_, k) => LEVEL[bits[k >> 2] >> (k & 3) * 2 & 3])); }
    return { cols, rows, px, glyphs, chars, bg, fg, snow, sizes: {} };
  }
  // colours are stored as the difference from their left and upper neighbours
  function colours(d, cols, rows) {
    const n = cols * rows, v = new Int16Array(n * 3), out = new Uint8Array(n * 3);
    for (let p = 0; p < 3; p++) for (let i = 0; i < n; i++) {
      const o = p * n + i, x = i % cols, y = i >= cols, guess = !y ? (x ? v[o - 1] : 0) : !x ? v[o - cols] : v[o - 1] + v[o - cols] >> 1;
      let w = guess + d[o] & 255; if (p) { w = w << 24 >> 24; const g = v[i]; if (g + w < 0) w += 256; else if (g + w > 255) w -= 256; }
      v[o] = w;
    }
    for (let i = 0; i < n; i++) { const g = v[i]; out[i * 3] = g + v[n + i]; out[i * 3 + 1] = g; out[i * 3 + 2] = g + v[2 * n + i]; }
    return out;
  }
  // a px*px picture at s*s: how much of each new pixel it covers
  function resize(a, px, s) {
    const o = new Float32Array(s * s), k = px / s;
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      let t = 0; const x0 = x * k, x1 = x0 + k, y0 = y * k, y1 = y0 + k;
      for (let j = Math.floor(y0); j < y1 - 1e-6; j++) for (let i = Math.floor(x0); i < x1 - 1e-6; i++)
        t += a[j * px + i] * (Math.min(i + 1, x1) - Math.max(i, x0)) * (Math.min(j + 1, y1) - Math.max(j, y0));
      o[y * s + x] = t / (k * k);
    }
    return o;
  }
  function glyphsAt(f, s) {
    return f.sizes[s] ||= f.glyphs.map(g => {
      const c = resize(g, f.px, s), p = f.px;
      // blocks that fill a side keep a hard edge
      const block = g.every((v, i) => v === g[i % p]) || g.every((v, i) => v === g[i - i % p]);
      return block ? c.map(v => +(v >= .5)) : c;
    });
  }

  function draw(canvas, f, w, h) {
    const [fx, fy] = canvas.dataset.at.split(' ').map(Number), across = +canvas.dataset.across || Infinity;
    const s = Math.max(1, Math.ceil(Math.max(w / f.cols, h / f.rows)), Math.round(w / across)), glyphs = glyphsAt(f, s);
    const from = (whole, seen, centre) => Math.round(Math.min(whole - seen, Math.max(0, whole * centre - seen / 2)));
    const left = from(f.cols * s, w, fx), top = from(f.rows * s, h, fy);
    const image = new ImageData(w, h), out = new Uint32Array(image.data.buffer), { fg, bg } = f;
    for (let cy = Math.floor(top / s); cy * s < top + h; cy++) for (let cx = Math.floor(left / s); cx * s < left + w; cx++) {
      const c = cy * f.cols + cx, q = c * 3, g = glyphs[f.chars[c]], snow = f.snow.get(c), over = snow && resize(snow, f.px, s);
      const r0 = bg[q], g0 = bg[q + 1], b0 = bg[q + 2], r1 = fg[q] - r0, g1 = fg[q + 1] - g0, b1 = fg[q + 2] - b0;
      const X = cx * s - left, Y = cy * s - top, x0 = Math.max(0, -X), x1 = Math.min(s, w - X), y1 = Math.min(s, h - Y);
      for (let y = Math.max(0, -Y); y < y1; y++) for (let x = x0, o = (Y + y) * w + X + x0, i = y * s + x0; x < x1; x++, o++, i++) {
        const k = g[i]; let r = r0 + r1 * k, gr = g0 + g1 * k, b = b0 + b1 * k;
        if (over) { const v = over[i]; r += (FLAKE[0] - r) * v; gr += (FLAKE[1] - gr) * v; b += (FLAKE[2] - b) * v; }
        out[o] = 0xff000000 | (b + .5) << 16 | (gr + .5) << 8 | r + .5;
      }
    }
    canvas.width = w; canvas.height = h; canvas.getContext('2d', { alpha: false }).putImageData(image, 0, 0);
    canvas.classList.add('ready');
  }

  const fail = e => { console.warn(e); root.classList.add('no-scenes'); };     // the plain pictures instead
  const watch = new ResizeObserver(list => {
    for (const e of list) {
      const exact = e.devicePixelContentBoxSize?.[0], box = e.contentRect;
      const w = exact ? exact.inlineSize : Math.round(box.width * devicePixelRatio), h = exact ? exact.blockSize : Math.round(box.height * devicePixelRatio);
      if (!w || !h) continue;
      const c = e.target, key = c.size = `${w} ${h}`;
      (files[c.dataset.scene] ||= read(c.dataset.scene)).then(f => { if (c.size === key && c.drawn !== key) { draw(c, f, w, h); c.drawn = key; } }).catch(fail);
    }
  });
  for (const c of document.querySelectorAll('canvas[data-scene]')) {
    (files[c.dataset.scene] ||= read(c.dataset.scene)).catch(fail);     // start loading before the first frame
    try { watch.observe(c, { box: 'device-pixel-content-box' }); } catch { watch.observe(c); }
  }
})();
