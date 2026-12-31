/* NanoSizer OCR — read the printed scale-bar label.
 *
 * The label on a micrograph is tiny (often 8-12 px tall), anti-aliased, and sits
 * on noisy background, so whole-string template matching against a fixed list
 * ("50 nm", "100 nm", ...) can only ever recognise values someone thought of in
 * advance. This module reads the characters instead:
 *
 *   1. crop the region around the bar where a label can sit
 *   2. upscale 4x (bilinear) so a 10 px glyph becomes 40 px of real signal
 *   3. binarise (Otsu on the upscaled crop), in both polarities
 *   4. segment characters by connected components, grouped into one line
 *   5. classify each character against digits, the decimal separator and the
 *      four unit letters only - no other character is even considered
 *   6. assemble "value unit", parse it, and report per-character scores
 *
 * Nothing here decides that a reading is correct. The result is a candidate
 * with a confidence, and calibrate.js only accepts it if it also survives the
 * plausibility filter, otherwise the user is asked to confirm.
 */
(function (global) {
  'use strict';

  const UP = 4;                       // the upscale factor
  const GLYPH_W = 24, GLYPH_H = 32;   // normalised glyph grid

  const DIGITS = '0123456789'.split('');
  const SEP = ['.', ','];
  const UNIT_LETTERS = ['n', 'm', 'u', '\u00b5', '\u03bc'];  // m, u, µ, μ
  const CHARS = DIGITS.concat(SEP, UNIT_LETTERS);

  const FONTS = [
    '600 48px system-ui, "Segoe UI", Arial, sans-serif',
    '700 48px Arial, "DejaVu Sans", sans-serif',
    '500 48px "DejaVu Sans", Verdana, sans-serif',
  ];

  // ------------------------------------------------------------ templates

  const tmplCache = new Map();

  function renderTemplate(ch, font) {
    const key = ch + '|' + font;
    if (tmplCache.has(key)) return tmplCache.get(key);
    let out = null;
    try {
      const cv = document.createElement('canvas');
      const cx = cv.getContext('2d');
      cx.font = font;
      const m = cx.measureText(ch);
      const W = Math.max(8, Math.ceil(m.width) + 16), H = 72;
      cv.width = W; cv.height = H;
      const c2 = cv.getContext('2d');
      c2.fillStyle = '#000'; c2.fillRect(0, 0, W, H);
      c2.font = font;
      c2.fillStyle = '#fff';
      c2.textBaseline = 'alphabetic';
      c2.fillText(ch, 8, 56);
      const d = c2.getImageData(0, 0, W, H).data;
      let x0 = W, x1 = -1, y0 = H, y1 = -1;
      const bin = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          if (d[(y * W + x) * 4] > 120) {
            bin[y * W + x] = 1;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
      }
      if (x1 > x0 && y1 > y0) {
        out = resample(bin, W, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
      }
    } catch (e) {
      out = null;
    }
    tmplCache.set(key, out);
    return out;
  }

  /** Area-average a binary sub-rectangle of `src` into the GLYPH grid. */
  function resample(src, stride, ox, oy, bw, bh) {
    const out = new Float32Array(GLYPH_W * GLYPH_H);
    for (let gy = 0; gy < GLYPH_H; gy++) {
      const y0 = oy + (gy * bh) / GLYPH_H;
      const y1 = oy + ((gy + 1) * bh) / GLYPH_H;
      const iy0 = Math.floor(y0), iy1 = Math.max(iy0 + 1, Math.ceil(y1));
      for (let gx = 0; gx < GLYPH_W; gx++) {
        const x0 = ox + (gx * bw) / GLYPH_W;
        const x1 = ox + ((gx + 1) * bw) / GLYPH_W;
        const ix0 = Math.floor(x0), ix1 = Math.max(ix0 + 1, Math.ceil(x1));
        let s = 0, n = 0;
        for (let y = iy0; y < iy1; y++) {
          if (y < 0 || y >= src.length / stride) continue;
          for (let x = ix0; x < ix1; x++) {
            if (x < 0 || x >= stride) continue;
            s += src[y * stride + x]; n++;
          }
        }
        out[gy * GLYPH_W + gx] = n ? s / n : 0;
      }
    }
    return out;
  }

  function similarity(a, b) {
    let inter = 0, uni = 0;
    for (let i = 0; i < a.length; i++) {
      const va = a[i] > 0.45 ? 1 : 0, vb = b[i] > 0.45 ? 1 : 0;
      if (va && vb) inter++;
      if (va || vb) uni++;
    }
    return uni ? inter / uni : 0;
  }

  /** Count vertical strokes in the upper band of a glyph: 'm' has three,
   *  'n' and 'u' have two. At label size the whole difference between m and n
   *  can be a single column of pixels, which the area score sometimes misses,
   *  so this is a second and independent vote. */
  function stems(mask) {
    const y0 = Math.round(GLYPH_H * 0.30), y1 = Math.round(GLYPH_H * 0.58);
    const need = (y1 - y0) * 0.55;
    let groups = 0, prev = false;
    for (let x = 0; x < GLYPH_W; x++) {
      let sum = 0;
      for (let y = y0; y < y1; y++) sum += mask[y * GLYPH_W + x] > 0.45 ? 1 : 0;
      const on = sum >= need;
      if (on && !prev) groups++;
      prev = on;
    }
    return groups;
  }

  function classifyChar(mask) {
    let best = null, second = null;
    for (const ch of CHARS) {
      let s = 0, k = 0;
      for (const font of FONTS) {
        const t = renderTemplate(ch, font);
        if (!t) continue;
        s += similarity(mask, t);
        k++;
      }
      if (!k) continue;
      s /= k;
      if (!best || s > best.score) {
        second = best;
        best = { ch: ch, score: s };
      } else if (!second || s > second.score) {
        second = { ch: ch, score: s };
      }
    }
    if (!best) return null;
    if (best.ch === 'n' || best.ch === 'm') {
      const other = best.ch === 'n' ? 'm' : 'n';
      let otherScore = 0, k = 0;
      for (const font of FONTS) {
        const t = renderTemplate(other, font);
        if (!t) continue;
        otherScore += similarity(mask, t);
        k++;
      }
      if (k) otherScore /= k;
      const st = stems(mask);
      if (best.ch === 'n' && st >= 3 && best.score - otherScore < 0.10) {
        best = { ch: 'm', score: best.score };
        second = { ch: 'n', score: otherScore };
      } else if (best.ch === 'm' && st <= 2 && best.score - otherScore < 0.10) {
        best = { ch: 'n', score: best.score };
        second = { ch: 'm', score: otherScore };
      }
    }
    return {
      ch: best.ch, score: best.score,
      runnerUp: second ? second.ch : null,
      margin: second ? best.score - second.score : best.score,
    };
  }

  // ---------------------------------------------------------- segmentation

  function otsuLevel(arr) {
    const hist = new Float64Array(256);
    for (let i = 0; i < arr.length; i++) {
      let b = Math.round(arr[i] * 255);
      if (b < 0) b = 0; else if (b > 255) b = 255;
      hist[b]++;
    }
    const total = arr.length;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let wB = 0, sumB = 0, best = -1, bestT = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; bestT = t; }
    }
    return bestT / 255;
  }

  /** Crop, upscale 4x, and return { px, w, h, x0, y0 } in upscaled pixels. */
  function upscaleCrop(gray, W, H, rect) {
    const x0 = Math.max(0, Math.floor(rect[0])), y0 = Math.max(0, Math.floor(rect[1]));
    const x1 = Math.min(W - 1, Math.ceil(rect[2])), y1 = Math.min(H - 1, Math.ceil(rect[3]));
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw < 6 || bh < 5) return null;
    const uw = bw * UP, uh = bh * UP;
    const px = new Float32Array(uw * uh);
    for (let y = 0; y < uh; y++) {
      const sy = y0 + (y + 0.5) / UP - 0.5;
      const iy = Math.max(0, Math.min(H - 1, Math.floor(sy)));
      const fy = Math.min(1, Math.max(0, sy - iy));
      const iy2 = Math.min(H - 1, iy + 1);
      for (let x = 0; x < uw; x++) {
        const sx = x0 + (x + 0.5) / UP - 0.5;
        const ix = Math.max(0, Math.min(W - 1, Math.floor(sx)));
        const fx = Math.min(1, Math.max(0, sx - ix));
        const ix2 = Math.min(W - 1, ix + 1);
        const a = gray[iy * W + ix], b = gray[iy * W + ix2];
        const c = gray[iy2 * W + ix], d = gray[iy2 * W + ix2];
        px[y * uw + x] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
      }
    }
    return { px: px, w: uw, h: uh, x0: x0, y0: y0 };
  }

  /** Connected components of a binary mask, 8-connected. */
  function components(mask, w, h) {
    const lab = new Int32Array(w * h);
    const stack = new Int32Array(w * h);
    const out = [];
    let cur = 0;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || lab[i]) continue;
      cur++;
      let sp = 0;
      stack[sp++] = i;
      lab[i] = cur;
      let x0 = w, x1 = -1, y0 = h, y1 = -1, area = 0, sx = 0;
      while (sp) {
        const p = stack[--sp];
        const x = p % w, y = (p - x) / w;
        area++; sx += x;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (mask[q] && !lab[q]) { lab[q] = cur; stack[sp++] = q; }
          }
        }
      }
      out.push({ x0: x0, x1: x1, y0: y0, y1: y1, w: x1 - x0 + 1, h: y1 - y0 + 1, area: area, cx: sx / area });
    }
    return out;
  }

  /** Histogram-based percentile of a float array in [0,1]. */
  function pct(arr, q) {
    const hist = new Float64Array(256);
    for (let i = 0; i < arr.length; i++) {
      let b = Math.round(arr[i] * 255);
      if (b < 0) b = 0; else if (b > 255) b = 255;
      hist[b]++;
    }
    let acc = 0;
    const target = arr.length * q;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (acc >= target) return b / 255;
    }
    return 1;
  }

  /** Two digits that touch become one wide blob. Split a blob that is much
   *  wider than the typical glyph at its thinnest interior column - but only
   *  when that column really is thin, so a genuinely wide 'm' stays whole. */
  function splitWide(comps, mask, w) {
    if (comps.length < 2) return comps;
    // the tallest piece is a digit or capital; lowercase letters are shorter,
    // so the median would be too small a yardstick here
    let medH = 0;
    for (const c of comps) if (c.h > medH) medH = c.h;
    const out = [];
    for (const c of comps) {
      // a glyph is at most about 1.25x as wide as the line is tall; two digits
      // that touch are wider than that
      if (c.w <= medH * 1.25 || c.w < 12) { out.push(c); continue; }
      const cols = new Int32Array(c.w);
      for (let x = 0; x < c.w; x++) {
        let s = 0;
        for (let y = c.y0; y <= c.y1; y++) if (mask[y * w + c.x0 + x]) s++;
        cols[x] = s;
      }
      let max = 0;
      for (let x = 0; x < c.w; x++) if (cols[x] > max) max = cols[x];
      let bestX = -1, bestV = Infinity;
      const lo = Math.max(2, Math.floor(c.w * 0.25)), hi = Math.min(c.w - 3, Math.floor(c.w * 0.75));
      for (let x = lo; x <= hi; x++) {
        if (cols[x] < bestV) { bestV = cols[x]; bestX = x; }
      }
      if (bestX < 0 || bestV > max * 0.42) { out.push(c); continue; }
      const halves = [[c.x0, c.x0 + bestX], [c.x0 + bestX + 1, c.x1]];
      const parts = [];
      for (const [xa, xb] of halves) {
        let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, area = 0;
        for (let y = c.y0; y <= c.y1; y++) {
          for (let x = xa; x <= xb; x++) {
            if (!mask[y * w + x]) continue;
            area++;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
        if (area > 8 && x1 > x0) parts.push({ x0: x0, x1: x1, y0: y0, y1: y1, w: x1 - x0 + 1, h: y1 - y0 + 1, area: area, cx: (x0 + x1) / 2 });
      }
      if (parts.length === 2 && parts.every((p) => p.w > medH * 0.22)) {
        out.push(parts[0], parts[1]);
      } else {
        out.push(c);
      }
    }
    return out;
  }

  /** One polarity and one threshold level: binarise, keep glyph-sized pieces,
   *  group them into a single line. */
  function segmentAt(crop, bright, frac) {
    const { px, w, h } = crop;
    const med = pct(px, 0.5);
    const hi = pct(px, 0.995), lo = pct(px, 0.005);
    const span = bright ? (hi - med) : (med - lo);
    if (!(span > 0.02)) return null;
    const level = bright ? med + frac * span : med - frac * span;
    const mask = new Uint8Array(px.length);
    for (let i = 0; i < px.length; i++) mask[i] = (bright ? px[i] > level : px[i] < level) ? 1 : 0;
    let comps = components(mask, w, h);
    const smallComps = comps.filter((c) => c.h >= 5 && c.h < 16 && c.w <= 18 && c.area >= 4);
    comps = comps.filter((c) => c.h >= 16 && c.h <= 120 && c.w >= 4 && c.w <= 200 &&
      c.area >= 24 && c.area / (c.w * c.h) > 0.10 && c.w / c.h < 3.2);
    if (comps.length < 2) return null;
    comps = splitWide(comps, mask, w);
    const hs = comps.map((c) => c.h).slice().sort((a, b) => a - b);
    const medH = hs[hs.length >> 1];
    const cs = comps.map((c) => (c.y0 + c.y1) / 2).slice().sort((a, b) => a - b);
    const medC = cs[cs.length >> 1];
    const line = comps.filter((c) => c.h >= medH * 0.62 && c.h <= medH * 1.5 &&
      Math.abs((c.y0 + c.y1) / 2 - medC) < medH * 0.9);
    if (line.length < 2) return null;
    line.sort((a, b) => a.x0 - b.x0);
    const merged = [];
    for (const c of line) {
      const last = merged[merged.length - 1];
      if (last) {
        const ov = Math.min(last.x1, c.x1) - Math.max(last.x0, c.x0);
        if (ov > 0.55 * Math.min(last.w, c.w)) {
          last.x1 = Math.max(last.x1, c.x1);
          last.y0 = Math.min(last.y0, c.y0);
          last.y1 = Math.max(last.y1, c.y1);
          last.w = last.x1 - last.x0 + 1;
          last.h = last.y1 - last.y0 + 1;
          continue;
        }
      }
      merged.push(Object.assign({}, c));
    }
    // A decimal point is two pixels tall, so the size filter above drops it
    // and 1.5 becomes 15 - a factor of ten. Put a small piece back where it
    // sits between two glyphs, on the baseline, and only there.
    if (smallComps.length && merged.length > 1) {
      const dots = smallComps.filter((c) => c.h <= medH * 0.42 && c.w <= medH * 0.5);
      for (const d of dots) {
        const cx = (d.x0 + d.x1) / 2;
        for (let i = 0; i + 1 < merged.length; i++) {
          const a = merged[i], b = merged[i + 1];
          if (cx > a.x1 && cx < b.x0) {
            const bottom = Math.max(a.y1, b.y1);
            if (d.y1 > bottom - medH * 0.5 && d.y0 > bottom - medH * 0.75) {
              merged.splice(i + 1, 0, {
                x0: d.x0, x1: d.x1, y0: d.y0, y1: d.y1,
                w: d.w, h: d.h, area: d.area, cx: cx, forcedDot: true,
              });
            }
            break;
          }
        }
      }
    }

    // a speck of noise sitting after the last glyph is not part of the label
    const isSep = (c) => (c.h < medH * 0.45 && c.w < medH * 0.5);
    while (merged.length > 2 && isSep(merged[0])) merged.shift();
    while (merged.length > 2 && isSep(merged[merged.length - 1])) merged.pop();
    if (merged.length < 2) return null;
    const maskOf = (c) => {
      const bw = c.w, bh = c.h;
      const sub = new Uint8Array(bw * bh);
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) sub[y * bw + x] = mask[(c.y0 + y) * w + (c.x0 + x)];
      }
      return resample(sub, bw, 0, 0, bw, bh);
    };
    const glyphs = merged.map((c) => ({
      c: c,
      mask: maskOf(c),
      cls: c.forcedDot ? { ch: '.', score: 0.7, runnerUp: null, margin: 0.7 } : classifyChar(maskOf(c)),
    })).filter((g) => g.cls);
    if (glyphs.length < 2) return null;
    return { glyphs: glyphs, medH: medH, bright: bright, frac: frac, level: level };
  }

  /** Every segmentation that produced a readable line, most plausible first. */
  function segmentAll(crop) {
    const out = [];
    for (const bright of [true, false]) {
      for (const frac of [0.35, 0.5, 0.25, 0.65]) {
        const seg = segmentAt(crop, bright, frac);
        if (seg) out.push(seg);
      }
    }
    return out;
  }

  /** Turn glyphs into a string, inserting a space at wide gaps. */
  function assemble(glyphs) {
    let s = '';
    const heights = glyphs.map((g) => g.c.h).sort((a, b) => a - b);
    const medH = heights[heights.length >> 1] || 20;
    for (let i = 0; i < glyphs.length; i++) {
      const g = glyphs[i];
      if (i > 0) {
        const gap = g.c.x0 - glyphs[i - 1].c.x1;
        if (gap > medH * 0.55) s += ' ';
      }
      s += g.cls.ch;
    }
    return s;
  }

  const UNIT_RE = /^(\d+(?:[.,]\d+)?)\s*([a-z\u00b5\u03bc]+)\s*[.,;:]?$/i;
  const VALID_UNITS = ['nm', 'um', '\u00b5m', '\u03bcm'];

  function parse(text) {
    let clean = String(text).replace(/\s+/g, ' ').trim().toLowerCase();
    clean = clean.replace(/[.,;:]+$/, '');                  // a trailing speck is not a unit
    clean = clean.replace(/([nmu\u00b5\u03bc])\s+(m)\b/g, '$1$2');
    const m = UNIT_RE.exec(clean);
    if (!m) return null;
    let value = parseFloat(m[1].replace(',', '.'));
    if (!isFinite(value) || value <= 0) return null;
    let unit = m[2];
    let repaired = false;
    if (VALID_UNITS.indexOf(unit) < 0) {
      // at label size the last stroke of an 'm' can vanish and leave 'n';
      // inside a unit 'µn' or 'un' has only one sensible reading, so the slip
      // is repaired and the reading is flagged rather than silently dropped
      if (unit.length === 2 && unit[1] === 'n' &&
        (unit[0] === 'n' || unit[0] === 'u' || unit[0] === '\u00b5' || unit[0] === '\u03bc')) {
        unit = unit[0] === 'n' ? 'nm' : unit[0] + 'm';
        repaired = true;
      } else {
        return null;
      }
    }
    const isMicro = unit !== 'nm';
    if (isMicro) value *= 1000;
    return {
      valueNm: value,
      unit: isMicro ? '\u00b5m' : 'nm',
      text: m[1].replace(',', '.') + ' ' + unit,
      repaired: repaired,
    };
  }

  /** Score one reading: mean glyph score, discounted for weak glyphs. */
  function scoreOf(glyphs) {
    let s = 0, mn = 1;
    for (const g of glyphs) { s += g.cls.score; if (g.cls.score < mn) mn = g.cls.score; }
    return 0.65 * (s / glyphs.length) + 0.35 * mn;
  }

  // --------------------------------------------------------------- regions

  /** Where a label can sit relative to a bar: above, below, beside, or in the
   *  gap of a "|____  1 µm  ____|" style bar. */
  function labelRegions(cand, imgH) {
    const th = Math.max(3, cand.thick || 4);
    const y = cand.y;
    // a printed label sits close to its bar, but a journal figure can put it
    // 20-30 px away, so the search band scales with the image as well as the
    // bar's thickness
    const band = imgH ? Math.round(imgH * 0.10) : 40;
    const m = Math.max(30, th * 8, Math.min(band, 90));
    const out = [];
    if (cand.merged) {
      out.push([cand.gapX0 - 6, y - m, cand.gapX1 + 6, y + m]);
      out.push([cand.gapX0 - 6, y - m, cand.gapX1 + 6, y + 2]);
    }
    out.push([cand.x0 - 10, cand.y0 - m, cand.x1 + 10, cand.y0 - 2]);
    out.push([cand.x0 - 10, cand.y1 + 2, cand.x1 + 10, cand.y1 + m]);
    out.push([cand.x1 + 3, y - m, cand.x1 + 3 + Math.max(150, th * 22), y + m]);
    out.push([cand.x0 - 3 - Math.max(150, th * 22), y - m, cand.x0 - 3, y + m]);
    return out;
  }

  /** Read every region, return candidates best-first. */
  function read(gray, w, h, cand) {
    const cands = [];
    for (const rect of labelRegions(cand, h)) {
      const crop = upscaleCrop(gray, w, h, rect);
      if (!crop) continue;
      for (const seg of segmentAll(crop)) {
        const text = assemble(seg.glyphs);
        const parsed = parse(text);
        if (!parsed) continue;
        const compact = text.replace(/\s+/g, '');
        const numPart = parsed.text.split(' ')[0].replace(/\s+/g, '');
        if (compact.indexOf(numPart) !== 0) continue;
        cands.push({
          text: parsed.text,
          valueNm: parsed.valueNm,
          unit: parsed.unit,
          raw: text,
          score: scoreOf(seg.glyphs),
          repaired: !!parsed.repaired,
          glyphs: seg.glyphs.map((g) => ({ ch: g.cls.ch, score: +g.cls.score.toFixed(3), alt: g.cls.runnerUp })),
          box: [crop.x0, crop.y0, crop.x0 + crop.w / UP, crop.y0 + crop.h / UP],
          bright: seg.bright,
        });
      }
    }
    cands.sort((a, b) => b.score - a.score);
    const seen = new Set();
    const unique = [];
    for (const c of cands) {
      if (seen.has(c.text)) continue;
      seen.add(c.text);
      unique.push(c);
    }
    if (!unique.length) return null;
    const best = unique[0];
    best.runnerUp = unique[1] ? unique[1].text : null;
    best.alternatives = unique.slice(0, 4);
    best.confident = best.score > 0.62 && best.valueNm > 0;
    return best;
  }

  global.NSOcr = {
    read: read, parse: parse, classifyChar: classifyChar, stems: stems,
    CHARSET: CHARS.join(''), UP: UP,
    _debug: { upscaleCrop: upscaleCrop, segmentAll: segmentAll, assemble: assemble, labelRegions: labelRegions, segmentAt: segmentAt, components: components, splitWide: splitWide, pct: pct },
  };
})(typeof window !== 'undefined' ? window : globalThis);
