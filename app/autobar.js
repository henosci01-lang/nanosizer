/* NanoSizer autobar — find the printed scale bar and read its label.
 *
 * The result is a SUGGESTION. The user confirms it, and drawing the bar by
 * hand stays the authoritative path. Nothing here is used silently.
 *
 * Two steps:
 *   find(gray,w,h)  -> candidate bars, longest and most contrasty first
 *   readLabel(...)  -> best-matching text from a tiny candidate set
 */
(function (global) {
  'use strict';

  // ------------------------------------------------------------- morphology

  /** Horizontal erosion with a 1 x L line (prefix sums, O(n)). */
  function erodeH(mask, w, h, L) {
    const out = new Uint8Array(w * h);
    const half = L >> 1;
    const pre = new Int32Array(w + 1);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      pre[0] = 0;
      for (let x = 0; x < w; x++) pre[x + 1] = pre[x] + mask[row + x];
      for (let x = 0; x < w; x++) {
        const a = Math.max(0, x - half), b = Math.min(w, x + half + 1);
        if (pre[b] - pre[a] === b - a) out[row + x] = 1;
      }
    }
    return out;
  }

  /** Horizontal dilation with a 1 x L line. */
  function dilateH(mask, w, h, L) {
    const out = new Uint8Array(w * h);
    const half = L >> 1;
    const pre = new Int32Array(w + 1);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      pre[0] = 0;
      for (let x = 0; x < w; x++) pre[x + 1] = pre[x] + mask[row + x];
      for (let x = 0; x < w; x++) {
        const a = Math.max(0, x - half), b = Math.min(w, x + half + 1);
        if (pre[b] - pre[a] > 0) out[row + x] = 1;
      }
    }
    return out;
  }

  function components(mask, w, h) {
    const labels = new Int32Array(w * h);
    const stack = new Int32Array(w * h);
    const out = [];
    let cur = 0;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || labels[i]) continue;
      cur++;
      let sp = 0;
      stack[sp++] = i;
      labels[i] = cur;
      let x0 = w, x1 = -1, y0 = h, y1 = -1, area = 0, sx = 0, sy = 0;
      while (sp) {
        const p = stack[--sp];
        const x = p % w, y = (p - x) / w;
        area++; sx += x; sy += y;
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
            if (mask[q] && !labels[q]) { labels[q] = cur; stack[sp++] = q; }
          }
        }
      }
      out.push({ x0: x0, x1: x1, y0: y0, y1: y1, w: x1 - x0 + 1, h: y1 - y0 + 1, area: area, cx: sx / area, cy: sy / area });
    }
    return out;
  }

  function quantile(arr, q) {
    const a = arr.slice().sort((x, y) => x - y);
    const i = Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * q)));
    return a[i];
  }

  function bandMean(gray, w, h, x0, x1, y0, y1) {
    let s = 0, n = 0;
    const ya = Math.max(0, y0), yb = Math.min(h - 1, y1);
    const xa = Math.max(0, x0), xb = Math.min(w - 1, x1);
    for (let y = ya; y <= yb; y++) {
      const row = y * w;
      for (let x = xa; x <= xb; x++) { s += gray[row + x]; n++; }
    }
    return n ? s / n : 0;
  }

  // ------------------------------------------------------------------ find

  /** Printed characters in a band of the grayscale image.
   *
   *  A label is light on dark or dark on light, it is small, its glyphs share a
   *  height and a baseline, and it sits on a quiet background. Those four
   *  properties are what separates a printed value from a particle or a texture
   *  that happens to be the same size, and the label is the one piece of
   *  evidence a frame line never carries.
   */
  function textBand(gray, w, h, rx0, ry0, rx1, ry1, thick) {
    const x0 = Math.max(0, Math.round(rx0)), x1 = Math.min(w - 1, Math.round(rx1));
    const y0 = Math.max(0, Math.round(ry0)), y1 = Math.min(h - 1, Math.round(ry1));
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw < 10 || bh < 5) return { n: 0, box: null };
    const crop = new Float32Array(bw * bh);
    const vals = [];
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const v = gray[(y0 + y) * w + (x0 + x)];
        crop[y * bw + x] = v;
        vals.push(v);
      }
    }
    vals.sort((a, b) => a - b);
    const med = vals[vals.length >> 1];
    const lo = vals[Math.floor(vals.length * 0.05)], hi = vals[Math.floor(vals.length * 0.95)];
    const span = hi - lo;
    if (span < 0.04) return { n: 0, box: null };
    const maxH = Math.max(26, 6 * Math.max(2, thick));
    let best = { n: 0, box: null };
    for (const dark of [false, true]) {
      const t = dark ? med - 0.45 * span : med + 0.45 * span;
      const mask = new Uint8Array(bw * bh);
      let ink = 0;
      for (let k = 0; k < crop.length; k++) {
        const on = dark ? crop[k] < t : crop[k] > t;
        mask[k] = on ? 1 : 0;
        if (on) ink++;
      }
      // a label covers a small part of its band; a texture covers most of it
      const share = ink / crop.length;
      if (share < 0.01 || share > 0.35) continue;
      const blobs = [];
      for (const c of components(mask, bw, bh)) {
        if (c.h < 3 || c.h > maxH) continue;
        if (c.w < 1 || c.w > Math.max(30, bw * 0.5)) continue;
        if (c.area < 6) continue;
        if (c.w > c.h * 4.5) continue;
        if (c.h > c.w * 6) continue;
        if (c.area / (c.w * c.h) < 0.22) continue;
        blobs.push(c);
      }
      if (blobs.length < 2) continue;
      const hs = blobs.map((b) => b.h).sort((a, b) => a - b);
      const mh = hs[hs.length >> 1];
      const same = blobs.filter((b) => b.h >= mh * 0.65 && b.h <= mh * 1.45);
      if (same.length < 2) continue;
      // glyphs share a baseline: their bottoms sit within a couple of pixels
      const bots = same.map((b) => b.y1).sort((a, b) => a - b);
      const base = bots[bots.length >> 1];
      const onBase = same.filter((b) => Math.abs(b.y1 - base) <= Math.max(2, mh * 0.35)).length;
      if (onBase < 2) continue;
      const score = Math.min(4, onBase);
      if (score > best.n) {
        let bx0 = bw, bx1 = -1, by0 = bh, by1 = -1;
        for (const b of same) {
          bx0 = Math.min(bx0, b.x0); bx1 = Math.max(bx1, b.x1);
          by0 = Math.min(by0, b.y0); by1 = Math.max(by1, b.y1);
        }
        best = { n: score, box: [x0 + bx0, y0 + by0, x0 + bx1, y0 + by1] };
      }
    }
    return best;
  }

  /** The four bands a bar's label can sit in, and how many glyphs each holds. */
  function labelEvidence(gray, w, h, cand) {
    const t = Math.max(2, cand.thick);
    const padX = Math.max(14, Math.round(cand.len * 0.30));
    const padY = Math.max(12, 4 * t + 18);
    const bands = [
      [cand.x0 - padX, cand.y0 - padY, cand.x1 + padX, cand.y0 - 2],
      [cand.x0 - padX, cand.y1 + 2, cand.x1 + padX, cand.y1 + padY],
      [cand.x1 + 3, cand.y - padY * 0.7, cand.x1 + padX + 90, cand.y + padY * 0.7],
      [cand.x0 - padX - 90, cand.y - padY * 0.7, cand.x0 - 3, cand.y + padY * 0.7],
    ];
    let best = { n: 0, box: null };
    for (const b of bands) {
      const r = textBand(gray, w, h, b[0], b[1], b[2], b[3], t);
      if (r.n > best.n) best = r;
    }
    return best;
  }

  /** How uniform is the run's thickness along its length? A bar is a rectangle;
   *  a strip of background that survived the opening is not. */
  function thicknessCV(mask, w, h, x0, x1, y0, y1) {
    const cols = x1 - x0 + 1;
    if (cols < 4) return 1;
    let sum = 0, sum2 = 0;
    for (let x = x0; x <= x1; x++) {
      let c = 0;
      for (let y = y0; y <= y1; y++) if (mask[y * w + x]) c++;
      sum += c; sum2 += c * c;
    }
    const m = sum / cols;
    if (!(m > 0)) return 1;
    const v = Math.max(0, sum2 / cols - m * m);
    return Math.sqrt(v) / m;
  }

  function find(gray, w, h) {
    const sample = [];
    const step = Math.max(1, Math.floor(gray.length / 40000));
    for (let i = 0; i < gray.length; i += step) sample.push(gray[i]);
    const qHi = quantile(sample, 0.999), qLo = quantile(sample, 0.001);
    const q98 = quantile(sample, 0.98), q02 = quantile(sample, 0.02);

    const masks = [];
    const push = (fn) => {
      const m = new Uint8Array(w * h);
      for (let i = 0; i < gray.length; i++) m[i] = fn(gray[i]) ? 1 : 0;
      masks.push(m);
    };
    push((v) => v >= q98);
    push((v) => v >= (q98 + qHi) / 2);
    push((v) => v >= qHi - 0.02);
    push((v) => v <= q02);
    push((v) => v <= (q02 + qLo) / 2);
    push((v) => v <= qLo + 0.02);

    const cands = [];
    const Ls = [14, 24, 40, 80, 140];
    for (const mask of masks) {
      for (const L of Ls) {
        if (L >= w) continue;
        const opened = dilateH(erodeH(mask, w, h, L), w, h, L);
        for (const c of components(opened, w, h)) {
          if (c.w < 12 || c.w > w * 0.995) continue;
          if (c.h > 28) continue;
          // a bar is drawn inside the figure, not on its frame: anything
          // within a few pixels of the edge is the frame or a border strip
          const edge = Math.max(3, Math.round(Math.min(w, h) * 0.012));
          if (c.x0 < edge || c.y0 < edge || c.x1 > w - 1 - edge || c.y1 > h - 1 - edge) continue;
          if (c.w / c.h < 5) continue;
          if (c.area / (c.w * c.h) < 0.72) continue;
          const inner = bandMean(gray, w, h, c.x0, c.x1, c.y0, c.y1);
          const pad = Math.max(4, Math.round(c.h * 2));
          const above = bandMean(gray, w, h, c.x0, c.x1, c.y0 - pad - 2, c.y0 - 2);
          const below = bandMean(gray, w, h, c.x0, c.x1, c.y1 + 2, c.y1 + pad + 2);
          const contrast = Math.abs(inner - (above + below) / 2);
          if (contrast < 0.06) continue;
          const cy = (c.y0 + c.y1) / 2;
          // ---- shape of the bar itself
          const cv = thicknessCV(mask, w, h, c.x0, c.x1, c.y0, c.y1);
          if (cv > 0.32) continue;                        // not a uniform run
          // ---- where it sits: a bar is in a corner or an annotation strip, a
          // frame line is on the frame
          const m = Math.max(3, Math.round(Math.min(w, h) * 0.06));
          const onBorder = (c.x0 <= 2 || c.y0 <= 2 || c.x1 >= w - 3 || c.y1 >= h - 3);
          const spans = c.w / w;
          const cornerX = (c.x0 + c.x1) / 2 < w * 0.38 ? 0 : (c.x0 + c.x1) / 2 > w * 0.62 ? 2 : 1;
          const cornerY = cy < h * 0.38 ? 0 : cy > h * 0.62 ? 2 : 1;
          const inCorner = cornerX !== 1 && cornerY !== 1;
          // ---- the label: the evidence a frame line cannot show
          const lab = labelEvidence(gray, w, h, { x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1, thick: c.h, len: c.w, y: cy });
          let score = contrast * Math.min(c.w, 340);
          score *= 1 + 0.75 * Math.min(3, lab.n) / 3;
          if (onBorder) score *= 0.08;
          if (spans > 0.9) score *= 0.25;
          if (inCorner) score *= 1.2;
          if (cv > 0.18) score *= 0.6;
          cands.push({
            x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1,
            y: Math.round(cy), len: c.w, thick: c.h,
            contrast: contrast, cv: cv, labelN: lab.n, labelBox: lab.box,
            onBorder: onBorder, score: score, merged: false,
          });
        }
      }
    }

    // one bar is found at several threshold levels: keep the strongest of each
    // overlapping group
    cands.sort((a, b) => b.score - a.score);
    const kept = [];
    for (const c of cands) {
      let dup = false;
      for (const k of kept) {
        const ov = Math.min(c.x1, k.x1) - Math.max(c.x0, k.x0);
        if (ov > 0.6 * Math.min(c.len, k.len) && Math.abs(c.y - k.y) <= 6) { dup = true; break; }
      }
      if (!dup) kept.push(c);
      if (kept.length >= 24) break;
    }

    // "|____ 1 um ____|" — two collinear pieces of one bar with the label
    // between them. Measure end to end, not piece to piece.
    const merged = [];
    const used = new Set();
    for (let i = 0; i < kept.length; i++) {
      if (used.has(i)) continue;
      const a = kept[i];
      let best = null, bestGap = Infinity;
      for (let j = i + 1; j < kept.length; j++) {
        if (used.has(j)) continue;
        const b = kept[j];
        if (Math.abs(a.y - b.y) > 4) continue;
        const ratio = a.len / b.len;
        if (ratio < 0.55 || ratio > 1.8) continue;
        const gap = b.x0 > a.x1 ? b.x0 - a.x1 : (a.x0 > b.x1 ? a.x0 - b.x1 : -1);
        if (gap < 14 || gap > Math.max(220, 3 * Math.max(a.len, b.len))) continue;
        if (gap < bestGap) { bestGap = gap; best = b; }
      }
      if (best) {
        const L = Math.min(a.x0, best.x0), R = Math.max(a.x1, best.x1);
        used.add(i); used.add(kept.indexOf(best));
        merged.push({
          x0: L, x1: R, y0: Math.min(a.y0, best.y0), y1: Math.max(a.y1, best.y1),
          y: a.y, len: R - L + 1, thick: Math.max(a.thick, best.thick),
          contrast: Math.max(a.contrast, best.contrast),
          labelN: Math.max(a.labelN, best.labelN),
          score: Math.max(a.score, best.score) * 1.15,
          merged: true,
          gapX0: Math.min(a.x1, best.x1), gapX1: Math.max(a.x0, best.x0),
        });
      } else {
        used.add(i);
        merged.push(a);
      }
    }

    merged.sort((a, b) => b.score - a.score);
    return merged.slice(0, 5);
  }

  // --------------------------------------------------------------- labels

  /** Candidate strings a scale bar is allowed to carry. */
  const VALUES = ['1', '2', '5', '10', '20', '25', '50', '100', '200', '250', '500', '1000', '0.5', '0.2'];
  const UNITS = ['nm', '\u00b5m'];
  function candidateStrings() {
    const out = [];
    for (const u of UNITS) for (const v of VALUES) out.push(v + ' ' + u);
    return out;
  }

  /** Text-like blobs in a rectangle, returned as a bounding box. */
  function textBox(gray, w, h, rx0, ry0, rx1, ry1, dark) {
    const x0 = Math.max(0, Math.round(rx0)), x1 = Math.min(w - 1, Math.round(rx1));
    const y0 = Math.max(0, Math.round(ry0)), y1 = Math.min(h - 1, Math.round(ry1));
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw < 12 || bh < 8) return null;
    const crop = new Float32Array(bw * bh);
    let sum = 0;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const v = gray[(y0 + y) * w + (x0 + x)];
      crop[y * bw + x] = v; sum += v;
    }
    const mean = sum / crop.length;
    let ss = 0;
    for (let i = 0; i < crop.length; i++) ss += (crop[i] - mean) * (crop[i] - mean);
    const sd = Math.sqrt(ss / crop.length);
    // a label is printed either light on a dark image or dark on a light one,
    // and both are common in published figures
    const t = dark ? mean - 0.35 * sd : mean + 0.35 * sd;
    const mask = new Uint8Array(bw * bh);
    for (let i = 0; i < crop.length; i++) mask[i] = (dark ? crop[i] < t : crop[i] > t) ? 1 : 0;
    const blobs = components(mask, bw, bh).filter((b) =>
      b.h >= 5 && b.h <= Math.min(34, bh) && b.w >= 2 && b.w <= bw * 0.9 &&
      b.area >= 8 && b.area / (b.w * b.h) > 0.18);
    if (blobs.length < 2 || blobs.length > 12) return null;
    const hs = blobs.map((b) => b.h);
    const mh = hs.slice().sort((a, b) => a - b)[hs.length >> 1];
    const good = blobs.filter((b) => b.h >= mh * 0.6 && b.h <= mh * 1.5);
    if (good.length < 2) return null;
    let bx0 = bw, bx1 = -1, by0 = bh, by1 = -1;
    for (const b of good) {
      bx0 = Math.min(bx0, b.x0); bx1 = Math.max(bx1, b.x1);
      by0 = Math.min(by0, b.y0); by1 = Math.max(by1, b.y1);
    }
    return {
      crop: crop, bw: bw, bh: bh, mean: mean, sd: sd,
      box: { x0: x0 + bx0, y0: y0 + by0, x1: x0 + bx1, y1: y0 + by1 },
      dark: !!dark,
      n: good.length,
    };
  }

  /** Render a string and return a normalised binary mask at a given height. */
  function renderMask(text, targetH) {
    const cv = document.createElement('canvas');
    const cx = cv.getContext('2d');
    const F = Math.max(12, Math.round(targetH * 1.6));
    cx.font = '600 ' + F + 'px system-ui, "Segoe UI", Arial, sans-serif';
    const m = cx.measureText(text);
    const W = Math.ceil(m.width) + 8, H = Math.ceil(F * 1.5) + 8;
    cv.width = W; cv.height = H;
    const c2 = cv.getContext('2d');
    c2.fillStyle = '#000'; c2.fillRect(0, 0, W, H);
    c2.font = '600 ' + F + 'px system-ui, "Segoe UI", Arial, sans-serif';
    c2.fillStyle = '#fff'; c2.textBaseline = 'alphabetic';
    c2.fillText(text, 4, H - 6);
    const d = c2.getImageData(0, 0, W, H).data;
    let x0 = W, x1 = -1, y0 = H, y1 = -1;
    const bin = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (d[i] > 128) {
        bin[y * W + x] = 1;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) return null;
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    // resample to targetH rows, width scaled by the same factor
    const sc = targetH / ch;
    const tw = Math.max(2, Math.round(cw * sc));
    const out = new Uint8Array(tw * targetH);
    for (let y = 0; y < targetH; y++) {
      const sy = y0 + Math.min(ch - 1, Math.floor(y / sc));
      for (let x = 0; x < tw; x++) {
        const sx = x0 + Math.min(cw - 1, Math.floor(x / sc));
        out[y * tw + x] = bin[sy * W + sx];
      }
    }
    return { mask: out, w: tw, h: targetH };
  }

  /** IoU of two masks, padded to the same width, aligned left. */
  function iou(a, b) {
    const W = Math.max(a.w, b.w), H = Math.max(a.h, b.h);
    let inter = 0, uni = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const va = y < a.h && x < a.w ? a.mask[y * a.w + x] : 0;
        const vb = y < b.h && x < b.w ? b.mask[y * b.w + x] : 0;
        if (va && vb) inter++;
        if (va || vb) uni++;
      }
    }
    return uni ? inter / uni : 0;
  }


  /** Resample a binary mask onto a fixed grid.
   *
   *  The IoU has to compare shapes, not typography: a label printed in a
   *  figure is wider than the same string rendered in a browser font, and
   *  comparing them at their own aspect ratios made "200 nm" lose to "50 µm".
   *  Both sides are normalised to the same grid, so the comparison is of the
   *  arrangement of the glyphs and not of the font's width.
   */
  function toGrid(mask, w, h, GW, GH) {
    const out = new Uint8Array(GW * GH);
    for (let y = 0; y < GH; y++) {
      const sy = Math.min(h - 1, Math.floor((y + 0.5) * h / GH));
      for (let x = 0; x < GW; x++) {
        const sx = Math.min(w - 1, Math.floor((x + 0.5) * w / GW));
        out[y * GW + x] = mask[sy * w + sx];
      }
    }
    return out;
  }

  /** IoU of two masks on a common grid. */
  function iouGrid(a, aw, ah, b, bw2, bh2, GW, GH) {
    const A = toGrid(a, aw, ah, GW, GH), B = toGrid(b, bw2, bh2, GW, GH);
    let inter = 0, uni = 0;
    for (let i = 0; i < A.length; i++) {
      if (A[i] && B[i]) inter++;
      if (A[i] || B[i]) uni++;
    }
    return uni ? inter / uni : 0;
  }

  function readLabel(gray, w, h, cand) {
    const boxes = [];
    // the band the finder already found characters in comes first: it is the
    // one place a label is most likely to be
    if (cand.labelBox) boxes.push(cand.labelBox);
    if (cand.merged) {
      boxes.push([cand.gapX0 - 4, cand.y - 26, cand.gapX1 + 4, cand.y + 26]);
    } else {
      const t = Math.max(3, cand.thick || 3);
      const dy = Math.max(26, 4 * t + 14), dx = Math.max(90, 3 * t + 70);
      boxes.push([cand.x0, cand.y0 - dy, cand.x1, cand.y0 - 2]);
      boxes.push([cand.x0, cand.y1 + 2, cand.x1, cand.y1 + dy]);
      boxes.push([cand.x1 + 3, cand.y - dy * 0.6, cand.x1 + dx, cand.y + dy * 0.6]);
      boxes.push([cand.x0 - dx, cand.y - dy * 0.6, cand.x0 - 3, cand.y + dy * 0.6]);
    }
    let best = null;
    for (const b of boxes) {
      for (const dark of [false, true]) {
      const tb = textBox(gray, w, h, b[0], b[1], b[2], b[3], dark);
      if (!tb) continue;
      let bw = tb.box.x1 - tb.box.x0 + 1, bh = tb.box.y1 - tb.box.y0 + 1;
      if (bw < 14 || bh < 7) continue;
      // Observed mask, upscaled 4x before thresholding. A label in a published
      // figure is six or eight pixels tall; thresholding it at its own size
      // turns every glyph into three grey blocks and the template match then
      // has nothing to match. The upscale is the same 4x the bar reader uses.
      const UP = 4;
      const uw = bw * UP, uh = bh * UP;
      const up = new Float32Array(uw * uh);
      for (let y = 0; y < uh; y++) {
        const sy = Math.min(bh - 1.001, Math.max(0, (y + 0.5) / UP - 0.5));
        const y0i = Math.floor(sy), fy = sy - y0i, y1i = Math.min(bh - 1, y0i + 1);
        for (let x = 0; x < uw; x++) {
          const sx = Math.min(bw - 1.001, Math.max(0, (x + 0.5) / UP - 0.5));
          const x0i = Math.floor(sx), fx = sx - x0i, x1i = Math.min(bw - 1, x0i + 1);
          const a = gray[(tb.box.y0 + y0i) * w + (tb.box.x0 + x0i)];
          const b2 = gray[(tb.box.y0 + y0i) * w + (tb.box.x0 + x1i)];
          const c2 = gray[(tb.box.y0 + y1i) * w + (tb.box.x0 + x0i)];
          const d2 = gray[(tb.box.y0 + y1i) * w + (tb.box.x0 + x1i)];
          up[y * uw + x] = a * (1 - fx) * (1 - fy) + b2 * fx * (1 - fy) + c2 * (1 - fx) * fy + d2 * fx * fy;
        }
      }
      let mn = 1e9, mx = -1e9;
      for (let k = 0; k < up.length; k++) { if (up[k] < mn) mn = up[k]; if (up[k] > mx) mx = up[k]; }
      const t = tb.dark ? mn + 0.5 * (mx - mn) : mn + 0.5 * (mx - mn);
      const obs = new Uint8Array(uw * uh);
      for (let k = 0; k < up.length; k++) obs[k] = (tb.dark ? up[k] < t : up[k] > t) ? 1 : 0;
      const bw0 = bw, bh0 = bh;
      bw = uw; bh = uh;
      // normalise to 32 rows
      const H = 32;
      const sc = H / bh;
      const W = Math.max(4, Math.round(bw * sc));
      const om = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) {
        const sy = Math.min(bh - 1, Math.floor(y / sc));
        for (let x = 0; x < W; x++) {
          const sx = Math.min(bw - 1, Math.floor(x / sc));
          om[y * W + x] = obs[sy * bw + sx];
        }
      }
      const GW = 128, GH = 32;
      const scored = [];
      for (const s of candidateStrings()) {
        const m = renderMask(s, GH);
        if (!m) continue;
        scored.push({ s: s, score: iouGrid(om, W, H, m.mask, m.w, m.h, GW, GH) });
      }
      scored.sort((a, b2) => b2.score - a.score);
      if (!scored.length) continue;
      const conf = scored[0].score - (scored[1] ? scored[1].score : 0);
      if (!best || scored[0].score > best.score) {
        best = {
          text: scored[0].s,
          score: scored[0].score,
          margin: conf,
          box: tb.box,
          runnerUp: scored[1] ? scored[1].s : null,
        };
      }
      }
    }
    if (!best) return null;
    const m = /^([\d.]+)\s+(\S+)$/.exec(best.text);
    let value = m ? parseFloat(m[1]) : null;
    const unit = m ? m[2] : null;
    if (unit === '\u00b5m') value *= 1000;
    return {
      text: best.text, valueNm: value, unit: unit,
      score: best.score, margin: best.margin,
      box: best.box, runnerUp: best.runnerUp,
      confident: best.score > 0.55 && best.margin > 0.05,
    };
  }

  global.NSAutoBar = {
    find: find, readLabel: readLabel, candidateStrings: candidateStrings,
    _debug: { quantile: quantile, components: components, erodeH: erodeH, dilateH: dilateH, bandMean: bandMean,
      labelEvidence: labelEvidence, textBand: textBand },
  };
})(typeof window !== 'undefined' ? window : globalThis);
