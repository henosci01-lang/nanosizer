/* NanoSizer engine — the analysis pipeline, ported from proto.py.
 *
 * Everything is plain arithmetic on typed arrays so it runs in a browser with
 * no build step and no libraries. The order of operations matches proto.py
 * exactly; test.html checks the two agree particle by particle.
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------- basics

  function toGray(rgba, w, h) {
    const out = new Float32Array(w * h);
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) / 255;
    }
    return out;
  }

  function gaussianKernel(sigma) {
    const r = Math.max(1, Math.ceil(sigma * 3));
    const k = new Float32Array(2 * r + 1);
    let sum = 0;
    for (let i = -r; i <= r; i++) {
      const v = Math.exp(-(i * i) / (2 * sigma * sigma));
      k[i + r] = v;
      sum += v;
    }
    for (let i = 0; i < k.length; i++) k[i] /= sum;
    return { k: k, r: r };
  }

  function gaussianBlur(src, w, h, sigma) {
    if (sigma <= 0) return src.slice();
    const { k, r } = gaussianKernel(sigma);
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let i = -r; i <= r; i++) {
          const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i;
          s += src[row + xx] * k[i + r];
        }
        tmp[row + x] = s;
      }
    }
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        let s = 0;
        for (let i = -r; i <= r; i++) {
          const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i;
          s += tmp[yy * w + x] * k[i + r];
        }
        out[y * w + x] = s;
      }
    }
    return out;
  }

  function integral(src, w, h) {
    const ii = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowsum = 0;
      for (let x = 0; x < w; x++) {
        rowsum += src[y * w + x];
        ii[(y + 1) * (w + 1) + (x + 1)] = ii[y * (w + 1) + (x + 1)] + rowsum;
      }
    }
    return ii;
  }

  function boxBlur(src, w, h, r) {
    const ii = integral(src, w, h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const s = ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1]
                - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0];
        out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
      }
    }
    return out;
  }

  /** Least-squares quadratic illumination surface.
   *  Fits  s(x,y) = a0 + a1 x + a2 y + a3 x^2 + a4 x y + a5 y^2  to block
   *  background levels, then evaluates it at every pixel. Dividing the image by
   *  it removes a smooth lighting gradient - vignetting, an uneven condenser, a
   *  tilted holder - without touching the particles' own contrast.
   *
   *  `excl` marks pixels that must stay out of the fit: the particle bodies and
   *  their blurred rims. Each block then takes the median of its background
   *  pixels only, so the surface follows the illumination and not the
   *  particles. Without it the block's upper quartile is used, as in the
   *  earlier builds: on bright particles over a dark background that quartile
   *  lands on the particles themselves, and the surface bends at every particle
   *  edge, which is what put 0.55 nm of RMSE into the bright-SEM case.
   */
  function illuminationSurface(img, w, h, excl) {
    const BX = Math.max(6, Math.min(26, Math.round(w / 36)));
    const BY = Math.max(6, Math.min(26, Math.round(h / 36)));
    const basis = (x, y) => [1, x, y, x * x, x * y, y * y];
    const A = [];
    for (let i = 0; i < 6; i++) A.push(new Float64Array(7));
    for (let by = 0; by < BY; by++) {
      const y0 = Math.floor((by * h) / BY), y1 = Math.max(y0 + 1, Math.floor(((by + 1) * h) / BY));
      for (let bx = 0; bx < BX; bx++) {
        const x0 = Math.floor((bx * w) / BX), x1 = Math.max(x0 + 1, Math.floor(((bx + 1) * w) / BX));
        const vals = [];
        let seen = 0;
        const stepX = Math.max(1, Math.floor((x1 - x0) / 9));
        const stepY = Math.max(1, Math.floor((y1 - y0) / 9));
        for (let y = y0; y < y1; y += stepY) {
          for (let x = x0; x < x1; x += stepX) {
            const i = y * w + x;
            seen++;
            if (excl && excl[i]) continue;
            vals.push(img[i]);
          }
        }
        if (!vals.length) continue;          // the block is all particle
        vals.sort((a, b) => a - b);
        // median of the background pixels when the mask leaves enough of them,
        // otherwise the upper quartile of whatever is left (the old estimate)
        const q = (excl && vals.length >= 12 && vals.length >= 0.3 * seen)
          ? vals[(vals.length - 1) >> 1]
          : vals[Math.floor((vals.length - 1) * 0.75)];
        const b = basis((x0 + x1) / 2 / w, (y0 + y1) / 2 / h);
        for (let i = 0; i < 6; i++) {
          for (let j = 0; j < 6; j++) A[i][j] += b[i] * b[j];
          A[i][6] += b[i] * q;
        }
      }
    }
    for (let c = 0; c < 6; c++) {
      let piv = c;
      for (let r = c + 1; r < 6; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      if (Math.abs(A[piv][c]) < 1e-12) continue;
      const tmp = A[c]; A[c] = A[piv]; A[piv] = tmp;
      for (let r = 0; r < 6; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        if (!f) continue;
        for (let k = c; k <= 6; k++) A[r][k] -= f * A[c][k];
      }
    }
    const coef = new Float64Array(6);
    for (let i = 0; i < 6; i++) coef[i] = Math.abs(A[i][i]) > 1e-12 ? A[i][6] / A[i][i] : 0;
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const ny = y / h;
      for (let x = 0; x < w; x++) {
        const nx = x / w;
        out[y * w + x] = coef[0] + coef[1] * nx + coef[2] * ny +
          coef[3] * nx * nx + coef[4] * nx * ny + coef[5] * ny * ny;
      }
    }
    return out;
  }

  /** A rough particle mask, used only to keep particles out of the illumination
   *  fit: Otsu on the whole frame, the minority class is the particles, then a
   *  few pixels of dilation so the blurred rim stays out as well. Null when the
   *  frame is more than 60% particle, i.e. when there is no background to fit. */
  function coarseParticleMask(img, w, h, maxCover) {
    // local Otsu, not global: on a strong illumination gradient a global level
    // takes one side of the frame for particles and the other for background,
    // and the mask that comes out is half the image
    const tl = localOtsu(img, w, h, 6);
    let below = 0;
    for (let i = 0; i < img.length; i++) if (img[i] < tl[i]) below++;
    const dark = below < img.length - below;
    const m = new Uint8Array(w * h);
    let cover = 0;
    for (let i = 0; i < m.length; i++) {
      m[i] = (dark ? img[i] < tl[i] : img[i] > tl[i]) ? 1 : 0;
      cover += m[i];
    }
    // When the particles cover a large share of the frame there is too little
    // background left to fit a surface under them, and the fit would be
    // extrapolated into the very region it has no data for. The old block
    // quantile estimate, which does use the particle pixels, is safer there.
    if (cover > (maxCover == null ? 0.30 : maxCover) * m.length) return null;
    const r = Math.max(1, Math.round(0.012 * Math.min(w, h)));
    return dilate(m, w, h, r);
  }

  /** Divide out a smooth illumination field, keeping the original brightness scale. */
  function correctIllumination(img, w, h, excl) {
    const s = illuminationSurface(img, w, h, excl);
    let m = 0;
    for (let i = 0; i < s.length; i++) m += s[i];
    m /= s.length;
    const scale = Math.max(1e-3, m);
    const out = new Float32Array(img.length);
    for (let i = 0; i < img.length; i++) out[i] = (img[i] / Math.max(1e-3, s[i])) * scale;
    return out;
  }

  /** Which side of the histogram the particles are on. The frame of a
   *  micrograph is almost always background, so the outer ring sets the
   *  background level; when the ring is brighter than the frame as a whole, the
   *  particles are the dark bodies. */
  function framePolarity(img, w, h) {
    const band = Math.max(2, Math.round(0.04 * Math.min(w, h)));
    const ring = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (y < band || y >= h - band || x < band || x >= w - band) ring.push(img[y * w + x]);
      }
    }
    ring.sort((a, b) => a - b);
    const ringMed = ring[ring.length >> 1];
    let globMed = 0;
    {
      const all = Array.from(img).sort((a, b) => a - b);
      globMed = all[all.length >> 1];
    }
    if (Math.abs(ringMed - globMed) > 0.01) return ringMed > globMed;
    let below = 0;
    for (let i = 0; i < img.length; i++) if (img[i] < globMed) below++;
    return below < img.length - below;
  }

  /** Background for a frame too dense to fit a surface under.
   *
   *  Above the coverage where the masked surface gives up there is no
   *  background left to fit a surface under, but there is still background
   *  between the particles. The frame is cut into tiles; each tile is reduced
   *  to one percentile of its own histogram, taken on the background side, so
   *  the particles - the minority in a tile even in a dense field, and the dark
   *  side when they are dark on a bright background - stay out of the estimate.
   *  The tile grid is then median-filtered, which throws away a tile that is
   *  almost all particle without flattening a real illumination trend, and
   *  interpolated bilinearly across the frame.
   */
  function tiledBackground(img, w, h, particlesDark, opt) {
    const o = Object.assign({ tilesX: 0, tilesY: 0, pct: 0, tileTarget: 64 }, opt || {});
    const TX = o.tilesX || Math.max(3, Math.min(12, Math.round(w / o.tileTarget)));
    const TY = o.tilesY || Math.max(3, Math.min(12, Math.round(h / o.tileTarget)));
    // background is the bright side for dark particles, the dark side for
    // bright ones
    const q = o.pct || (particlesDark ? 0.85 : 0.15);
    const raw = new Float64Array(TX * TY);
    const buf = [];
    for (let ty = 0; ty < TY; ty++) {
      const y0 = Math.floor((ty * h) / TY), y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * h) / TY));
      for (let tx = 0; tx < TX; tx++) {
        const x0 = Math.floor((tx * w) / TX), x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * w) / TX));
        buf.length = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) buf.push(img[y * w + x]);
        if (!buf.length) { raw[ty * TX + tx] = NaN; continue; }
        buf.sort((a, b) => a - b);
        raw[ty * TX + tx] = buf[Math.min(buf.length - 1, Math.max(0, Math.round((buf.length - 1) * q)))];
      }
    }
    // ---- one surface across the tiles.
    //
    // A tile reduced to one percentile is a noisy sample of the background, and
    // in a dense field some tiles are mostly particle and their sample is
    // wrong. The old path median-filtered the grid and interpolated bilinearly,
    // which is local: it cannot tell a bad tile from a real step in the
    // illumination, and it passes every tile's error on to its neighbours.
    // A quadratic surface fitted to all the tiles at once is global: the
    // illumination is smooth and low-order, so a handful of bad tiles cannot
    // bend it, and they are dropped outright by the trimmed refit below.
    if (o.model !== 'bilinear') {
      const u = new Float64Array(TX * TY), v = new Float64Array(TX * TY);
      for (let ty = 0; ty < TY; ty++) {
        for (let tx = 0; tx < TX; tx++) {
          u[ty * TX + tx] = TX > 1 ? tx / (TX - 1) : 0;
          v[ty * TX + tx] = TY > 1 ? ty / (TY - 1) : 0;
        }
      }
      const basis = (uu, vv) => [1, uu, vv, uu * uu, uu * vv, vv * vv];
      const solve = (wts) => {
        const A = [];
        for (let i = 0; i < 6; i++) A.push(new Float64Array(7));
        for (let k = 0; k < raw.length; k++) {
          const y = raw[k];
          if (!(y === y) || !(wts[k] > 0)) continue;
          const b = basis(u[k], v[k]);
          for (let i = 0; i < 6; i++) {
            for (let j = 0; j < 6; j++) A[i][j] += wts[k] * b[i] * b[j];
            A[i][6] += wts[k] * b[i] * y;
          }
        }
        for (let c = 0; c < 6; c++) {
          let piv = c;
          for (let r = c + 1; r < 6; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
          if (Math.abs(A[piv][c]) < 1e-12) continue;
          const t = A[c]; A[c] = A[piv]; A[piv] = t;
          for (let r = 0; r < 6; r++) {
            if (r === c) continue;
            const f = A[r][c] / A[c][c];
            if (!f) continue;
            for (let m = c; m <= 6; m++) A[r][m] -= f * A[c][m];
          }
        }
        const co = new Float64Array(6);
        for (let i = 0; i < 6; i++) co[i] = Math.abs(A[i][i]) > 1e-12 ? A[i][6] / A[i][i] : 0;
        return co;
      };
      const wts = new Float64Array(raw.length).fill(1);
      let co = solve(wts);
      for (let pass = 0; pass < 2; pass++) {
        const res = [];
        for (let k = 0; k < raw.length; k++) {
          const y = raw[k];
          if (!(y === y)) continue;
          const b = basis(u[k], v[k]);
          let f = 0;
          for (let i = 0; i < 6; i++) f += co[i] * b[i];
          res.push({ k: k, r: y - f });
        }
        if (res.length < 8) break;
        const abs = res.map((q) => Math.abs(q.r)).sort((a, b) => a - b);
        const mad = abs[abs.length >> 1] || 0;
        const cut = Math.max(0.004, 3.0 * mad);
        for (const q of res) wts[q.k] = Math.abs(q.r) <= cut ? 1 : 0;
        co = solve(wts);
      }
      const outS = new Float32Array(w * h);
      for (let y = 0; y < h; y++) {
        const vv = h > 1 ? y / (h - 1) : 0;
        for (let x = 0; x < w; x++) {
          const uu = w > 1 ? x / (w - 1) : 0;
          let f = co[0] + co[1] * uu + co[2] * vv + co[3] * uu * uu + co[4] * uu * vv + co[5] * vv * vv;
          if (!(f > 1e-4)) f = 1e-4;
          outS[y * w + x] = f;
        }
      }
      return outS;
    }
    // median of the 3x3 neighbourhood: a tile the particles have taken over
    // loses its own value, a smooth gradient survives untouched
    const grid = new Float64Array(TX * TY);
    const nb = [];
    for (let ty = 0; ty < TY; ty++) {
      for (let tx = 0; tx < TX; tx++) {
        nb.length = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = ty + dy;
          if (yy < 0 || yy >= TY) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = tx + dx;
            if (xx < 0 || xx >= TX) continue;
            const v = raw[yy * TX + xx];
            if (v === v) nb.push(v);
          }
        }
        if (!nb.length) { grid[ty * TX + tx] = NaN; continue; }
        nb.sort((a, b) => a - b);
        grid[ty * TX + tx] = nb[nb.length >> 1];
      }
    }
    // fill any tile that had no data at all from the frame median
    let gsum = 0, gn = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === grid[i]) { gsum += grid[i]; gn++; }
    const gmed = gn ? gsum / gn : 0.5;
    for (let i = 0; i < grid.length; i++) if (!(grid[i] === grid[i])) grid[i] = gmed;
    // bilinear across tile centres, the same interpolation local Otsu uses
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = ((y + 0.5) * TY) / h - 0.5;
      const iy = Math.min(TY - 1, Math.max(0, Math.floor(fy)));
      const iy2 = Math.min(TY - 1, iy + 1);
      const wy = Math.min(1, Math.max(0, fy - iy));
      for (let x = 0; x < w; x++) {
        const fx = ((x + 0.5) * TX) / w - 0.5;
        const ix = Math.min(TX - 1, Math.max(0, Math.floor(fx)));
        const ix2 = Math.min(TX - 1, ix + 1);
        const wx = Math.min(1, Math.max(0, fx - ix));
        const a = grid[iy * TX + ix] * (1 - wx) + grid[iy * TX + ix2] * wx;
        const b = grid[iy2 * TX + ix] * (1 - wx) + grid[iy2 * TX + ix2] * wx;
        out[y * w + x] = a * (1 - wy) + b * wy;
      }
    }
    return out;
  }

  /** Divide out the tiled background, keeping the original brightness scale. */
  function correctIlluminationTiled(img, w, h, particlesDark, opt) {
    const s = tiledBackground(img, w, h, particlesDark, opt);
    let m = 0;
    for (let i = 0; i < s.length; i++) m += s[i];
    m /= s.length;
    const scale = Math.max(1e-3, m);
    const out = new Float32Array(img.length);
    for (let i = 0; i < img.length; i++) out[i] = (img[i] / Math.max(1e-3, s[i])) * scale;
    return out;
  }


  /** Contrast-limited adaptive histogram equalisation (CLAHE).
   *
   *  A weak-contrast frame has a narrow histogram: the particles and the
   *  background overlap, and one global level cuts through both. CLAHE lifts
   *  the local contrast tile by tile, with the histogram clipped at a limit so
   *  that noise in a flat tile is not amplified into texture. Tiles are
   *  interpolated bilinearly, so no tile edge shows up as a step.
   */
  function clahe(img, w, h, opt) {
    const o = Object.assign({ tiles: 8, clip: 2.0, bins: 256 }, opt || {});
    const TX = Math.max(2, o.tiles | 0), TY = Math.max(2, o.tiles | 0);
    const nb = o.bins;
    const luts = new Float32Array(TX * TY * nb);
    const tw = w / TX, th = h / TY;
    for (let ty = 0; ty < TY; ty++) {
      for (let tx = 0; tx < TX; tx++) {
        const x0 = Math.floor(tx * tw), x1 = Math.min(w, Math.ceil((tx + 1) * tw));
        const y0 = Math.floor(ty * th), y1 = Math.min(h, Math.ceil((ty + 1) * th));
        const hist = new Float64Array(nb);
        let n = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            let b = Math.round(img[y * w + x] * (nb - 1));
            if (b < 0) b = 0; else if (b >= nb) b = nb - 1;
            hist[b]++; n++;
          }
        }
        if (!n) continue;
        const limit = Math.max(1, o.clip * n / nb);
        let excess = 0;
        for (let i = 0; i < nb; i++) if (hist[i] > limit) { excess += hist[i] - limit; hist[i] = limit; }
        const add = excess / nb;
        let acc = 0;
        const base = (ty * TX + tx) * nb;
        for (let i = 0; i < nb; i++) { acc += hist[i] + add; luts[base + i] = acc / n; }
      }
    }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = Math.min(TY - 1.001, Math.max(0, (y + 0.5) / th - 0.5));
      const iy = Math.floor(fy), wy = fy - iy, iy2 = Math.min(TY - 1, iy + 1);
      for (let x = 0; x < w; x++) {
        const fx = Math.min(TX - 1.001, Math.max(0, (x + 0.5) / tw - 0.5));
        const ix = Math.floor(fx), wx = fx - ix, ix2 = Math.min(TX - 1, ix + 1);
        let b = Math.round(img[y * w + x] * (nb - 1));
        if (b < 0) b = 0; else if (b >= nb) b = nb - 1;
        const a = luts[(iy * TX + ix) * nb + b] * (1 - wx) + luts[(iy * TX + ix2) * nb + b] * wx;
        const c = luts[(iy2 * TX + ix) * nb + b] * (1 - wx) + luts[(iy2 * TX + ix2) * nb + b] * wx;
        out[y * w + x] = a * (1 - wy) + c * wy;
      }
    }
    return out;
  }

  /** Otsu's separation: the share of the frame's variance that the best
   *  threshold explains, between 0 and 1. Used to choose between two background
   *  estimates without knowing the answer: the estimate that leaves the
   *  particles standing out from the background most cleanly wins. */
  function otsuSeparation(img) {
    const hist = new Float64Array(256);
    for (let i = 0; i < img.length; i++) {
      let b = Math.round(img[i] * 255);
      if (b < 0) b = 0; else if (b > 255) b = 255;
      hist[b]++;
    }
    const total = img.length;
    let sum = 0, sum2 = 0;
    for (let i = 0; i < 256; i++) { sum += i * hist[i]; sum2 += i * i * hist[i]; }
    const mean = sum / total;
    const variance = sum2 / total - mean * mean;
    if (!(variance > 1e-9)) return 0;
    let wB = 0, sumB = 0, best = 0;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const muB = sumB / wB, muF = (sum - sumB) / wF;
      const between = wB * wF * (muB - muF) * (muB - muF) / (total * total);
      if (between > best) best = between;
    }
    return best / variance;
  }

  function otsu(img) {
    const hist = new Float64Array(256);
    for (let i = 0; i < img.length; i++) {
      let b = Math.round(img[i] * 255);
      if (b < 0) b = 0; else if (b > 255) b = 255;
      hist[b]++;
    }
    const total = img.length;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let wB = 0, sumB = 0, best = -1, bestT = 0;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const muB = sumB / wB, muF = (sum - sumB) / wF;
      const between = wB * wF * (muB - muF) * (muB - muF);
      if (between > best) { best = between; bestT = t; }
    }
    return (bestT + 0.5) / 255;
  }

  function localOtsu(img, w, h, tiles) {
    const th = new Float32Array(tiles * tiles);
    for (let i = 0; i < tiles; i++) {
      const y0 = Math.floor((i * h) / tiles), y1 = Math.floor(((i + 1) * h) / tiles);
      for (let j = 0; j < tiles; j++) {
        const x0 = Math.floor((j * w) / tiles), x1 = Math.floor(((j + 1) * w) / tiles);
        const sub = new Float32Array((y1 - y0) * (x1 - x0));
        let p = 0;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sub[p++] = img[y * w + x];
        th[i * tiles + j] = sub.length ? otsu(sub) : 0.5;
      }
    }
    const smooth = new Float32Array(tiles * tiles);
    for (let i = 0; i < tiles; i++) {
      for (let j = 0; j < tiles; j++) {
        let s = 0, c = 0;
        for (let di = -1; di <= 1; di++) {
          for (let dj = -1; dj <= 1; dj++) {
            const ii = Math.min(tiles - 1, Math.max(0, i + di));
            const jj = Math.min(tiles - 1, Math.max(0, j + dj));
            s += th[ii * tiles + jj]; c++;
          }
        }
        smooth[i * tiles + j] = s / c;
      }
    }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = ((y + 0.5) * tiles) / h - 0.5;
      const iy = Math.min(tiles - 1, Math.max(0, Math.floor(fy)));
      const iy2 = Math.min(tiles - 1, iy + 1);
      const wy = Math.min(1, Math.max(0, fy - iy));
      for (let x = 0; x < w; x++) {
        const fx = ((x + 0.5) * tiles) / w - 0.5;
        const ix = Math.min(tiles - 1, Math.max(0, Math.floor(fx)));
        const ix2 = Math.min(tiles - 1, ix + 1);
        const wx = Math.min(1, Math.max(0, fx - ix));
        const a = smooth[iy * tiles + ix] * (1 - wx) + smooth[iy * tiles + ix2] * wx;
        const b = smooth[iy2 * tiles + ix] * (1 - wx) + smooth[iy2 * tiles + ix2] * wx;
        out[y * w + x] = a * (1 - wy) + b * wy;
      }
    }
    return out;
  }

  // ------------------------------------------------------------- morphology

  function erode(mask, w, h, it) {
    let cur = mask;
    for (let n = 0; n < (it || 1); n++) {
      const out = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (!cur[i]) continue;
          if (y > 0 && !cur[i - w]) continue;
          if (y < h - 1 && !cur[i + w]) continue;
          if (x > 0 && !cur[i - 1]) continue;
          if (x < w - 1 && !cur[i + 1]) continue;
          out[i] = 1;
        }
      }
      cur = out;
    }
    return cur;
  }

  function dilate(mask, w, h, it) {
    let cur = mask;
    for (let n = 0; n < (it || 1); n++) {
      const out = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (!cur[i]) continue;
          out[i] = 1;
          if (y > 0) out[i - w] = 1;
          if (y < h - 1) out[i + w] = 1;
          if (x > 0) out[i - 1] = 1;
          if (x < w - 1) out[i + 1] = 1;
        }
      }
      cur = out;
    }
    return cur;
  }

  function fillHoles(mask, w, h) {
    // flood the background from the border; whatever background is unreached
    // is enclosed and becomes foreground
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let sp = 0;
    const push = (i) => { if (!seen[i] && !mask[i]) { seen[i] = 1; stack[sp++] = i; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp > 0) {
      const i = stack[--sp];
      const y = (i / w) | 0, x = i % w;
      if (y > 0) push(i - w);
      if (y < h - 1) push(i + w);
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
    }
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = mask[i] || !seen[i] ? 1 : 0;
    return out;
  }

  // ------------------------------------------------------- connected components

  function label8(mask, w, h) {
    const labels = new Int32Array(w * h);
    const parent = [0];
    function find(a) {
      while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
      return a;
    }
    function union(a, b) {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
    }
    let nxt = 1;
    const nb = [0, 0, 0, 0];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!mask[i]) continue;
        let c = 0;
        if (y > 0) {
          if (x > 0 && mask[i - w - 1]) nb[c++] = labels[i - w - 1];
          if (mask[i - w]) nb[c++] = labels[i - w];
          if (x < w - 1 && mask[i - w + 1]) nb[c++] = labels[i - w + 1];
        }
        if (x > 0 && mask[i - 1]) nb[c++] = labels[i - 1];
        if (c === 0) {
          parent[nxt] = nxt;
          labels[i] = nxt++;
        } else {
          let mn = nb[0];
          for (let k = 1; k < c; k++) if (nb[k] < mn) mn = nb[k];
          labels[i] = mn;
          for (let k = 0; k < c; k++) union(mn, nb[k]);
        }
      }
    }
    const remap = new Int32Array(nxt);
    let out = 0;
    for (let k = 1; k < nxt; k++) if (find(k) === k) remap[k] = ++out;
    for (let k = 1; k < nxt; k++) remap[k] = remap[find(k)];
    for (let i = 0; i < labels.length; i++) if (labels[i]) labels[i] = remap[labels[i]];
    return { labels: labels, n: out };
  }

  // ------------------------------------------------------------- distances

  /** Chamfer 3-4 distance transform (edges 3, diagonals 4), divided by 3. */
  function distanceTransform(mask, w, h) {
    const INF = 1e9;
    const d = new Float32Array(w * h);
    for (let i = 0; i < d.length; i++) d[i] = mask[i] ? INF : 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (d[i] === 0) continue;
        let m = d[i];
        if (y > 0) {
          if (d[i - w] + 3 < m) m = d[i - w] + 3;
          if (x > 0 && d[i - w - 1] + 4 < m) m = d[i - w - 1] + 4;
          if (x < w - 1 && d[i - w + 1] + 4 < m) m = d[i - w + 1] + 4;
        }
        if (x > 0 && d[i - 1] + 3 < m) m = d[i - 1] + 3;
        d[i] = m;
      }
    }
    for (let y = h - 1; y >= 0; y--) {
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        if (d[i] === 0) continue;
        let m = d[i];
        if (y < h - 1) {
          if (d[i + w] + 3 < m) m = d[i + w] + 3;
          if (x > 0 && d[i + w - 1] + 4 < m) m = d[i + w - 1] + 4;
          if (x < w - 1 && d[i + w + 1] + 4 < m) m = d[i + w + 1] + 4;
        }
        if (x < w - 1 && d[i + 1] + 3 < m) m = d[i + 1] + 3;
        d[i] = m;
      }
    }
    for (let i = 0; i < d.length; i++) d[i] /= 3;
    return d;
  }

  // ------------------------------------------------------------------ split

  function coreSeeds(dist, mask, w, h, frac) {
    // r_est = median inscribed radius over the local maxima of the distance map
    const vals = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!mask[i] || dist[i] < 1) continue;
        let isMax = true;
        for (let dy = -1; dy <= 1 && isMax; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const yy = y + dy, xx = x + dx;
            if (yy < 0 || yy >= h || xx < 0 || xx >= w) continue;
            if (dist[yy * w + xx] > dist[i]) { isMax = false; break; }
          }
        }
        if (isMax) vals.push(dist[i]);
      }
    }
    if (!vals.length) return [];
    vals.sort((a, b) => a - b);
    const rEst = vals[Math.floor(vals.length / 2)];
    if (rEst < 1.5) return [];
    const thr = frac * rEst;
    const cores = new Uint8Array(w * h);
    for (let i = 0; i < cores.length; i++) cores[i] = mask[i] && dist[i] >= thr ? 1 : 0;
    const { labels, n } = label8(cores, w, h);
    const seeds = [];
    const best = new Float32Array(n + 1).fill(-1);
    const bestIdx = new Int32Array(n + 1);
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i];
      if (l && dist[i] > best[l]) { best[l] = dist[i]; bestIdx[l] = i; }
    }
    for (let l = 1; l <= n; l++) if (best[l] >= 0) seeds.push(bestIdx[l]);
    return seeds;
  }

  function voronoiWithin(mask, seeds, w, h) {
    const out = new Int32Array(w * h);
    const q = new Int32Array(w * h);
    let head = 0, tail = 0;
    for (let s = 0; s < seeds.length; s++) {
      const i = seeds[s];
      if (mask[i] && !out[i]) { out[i] = s + 1; q[tail++] = i; }
    }
    while (head < tail) {
      const i = q[head++];
      const l = out[i];
      const y = (i / w) | 0, x = i % w;
      if (y > 0 && mask[i - w] && !out[i - w]) { out[i - w] = l; q[tail++] = i - w; }
      if (y < h - 1 && mask[i + w] && !out[i + w]) { out[i + w] = l; q[tail++] = i + w; }
      if (x > 0 && mask[i - 1] && !out[i - 1]) { out[i - 1] = l; q[tail++] = i - 1; }
      if (x < w - 1 && mask[i + 1] && !out[i + 1]) { out[i + 1] = l; q[tail++] = i + 1; }
    }
    return out;
  }

  // ---------------------------------------------------------------- metrics

  function hull(points) {
    const pts = points.slice().sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    const uniq = [];
    for (let i = 0; i < pts.length; i++) {
      if (i === 0 || pts[i][0] !== pts[i - 1][0] || pts[i][1] !== pts[i - 1][1]) uniq.push(pts[i]);
    }
    if (uniq.length < 3) return uniq;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const p of uniq) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = uniq.length - 1; i >= 0; i--) {
      const p = uniq[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }

  function hullArea(h) {
    if (h.length < 3) return h.length;
    let a = 0;
    for (let i = 0; i < h.length; i++) {
      const p = h[i], q = h[(i + 1) % h.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return Math.abs(a) / 2;
  }

  /** Minimum caliper width of a convex polygon: the smallest distance between
   *  two parallel support lines, i.e. the minimum Feret diameter. Rotating
   *  calipers over the hull edges, O(h^2) on a hull of a few dozen points. */
  function minCaliperWidth(hp) {
    if (!hp || hp.length < 3) return 0;
    let best = Infinity;
    for (let i = 0; i < hp.length; i++) {
      const a = hp[i], b = hp[(i + 1) % hp.length];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-9) continue;
      const ux = dx / len, uy = dy / len;
      let lo = Infinity, hi = -Infinity;
      for (let j = 0; j < hp.length; j++) {
        const d = -(hp[j][0] - a[0]) * uy + (hp[j][1] - a[1]) * ux;
        if (d < lo) lo = d;
        if (d > hi) hi = d;
      }
      const wgt = hi - lo;
      if (wgt < best) best = wgt;
    }
    return isFinite(best) ? best : 0;
  }

  function measure(labels, n, w, h) {
    const area = new Int32Array(n + 1);
    const sumX = new Float64Array(n + 1);
    const sumY = new Float64Array(n + 1);
    const x0 = new Int32Array(n + 1).fill(1e9);
    const y0 = new Int32Array(n + 1).fill(1e9);
    const x1 = new Int32Array(n + 1).fill(-1);
    const y1 = new Int32Array(n + 1).fill(-1);
    const per = new Int32Array(n + 1);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, l = labels[i];
        if (!l) continue;
        area[l]++;
        sumX[l] += x; sumY[l] += y;
        if (x < x0[l]) x0[l] = x;
        if (x > x1[l]) x1[l] = x;
        if (y < y0[l]) y0[l] = y;
        if (y > y1[l]) y1[l] = y;
        if (y === 0 || !labels[i - w]) per[l]++;
        if (y === h - 1 || !labels[i + w]) per[l]++;
        if (x === 0 || !labels[i - 1]) per[l]++;
        if (x === w - 1 || !labels[i + 1]) per[l]++;
      }
    }
    // boundary points for the convex hull
    const bpts = new Array(n + 1);
    for (let l = 1; l <= n; l++) bpts[l] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, l = labels[i];
        if (!l) continue;
        if ((y === 0 || !labels[i - w]) || (y === h - 1 || !labels[i + w]) ||
            (x === 0 || !labels[i - 1]) || (x === w - 1 || !labels[i + 1])) {
          bpts[l].push([x, y]);
        }
      }
    }
    const PERIM_CORR = Math.PI / 4;
    const objs = [];
    for (let l = 1; l <= n; l++) {
      if (!area[l]) continue;
      const hp = hull(bpts[l]);
      const hA = hp.length >= 3 ? hullArea(hp) : area[l];
      let feret = 0;
      for (let i = 0; i < hp.length; i++) {
        for (let j = i + 1; j < hp.length; j++) {
          const d = Math.hypot(hp[i][0] - hp[j][0], hp[i][1] - hp[j][1]);
          if (d > feret) feret = d;
        }
      }
      const pc = per[l] * PERIM_CORR;
      const circ = pc ? (4 * Math.PI * area[l]) / (pc * pc) : 0;
      const dEq = 2 * Math.sqrt(area[l] / Math.PI);
      const mf = minCaliperWidth(hp);
      objs.push({
        label: l,
        area: area[l],
        perimeter: per[l],
        cx: sumX[l] / area[l],
        cy: sumY[l] / area[l],
        dEqPx: dEq,
        feretPx: feret,
        minFeretPx: mf,
        // 2D shape descriptors on the projected outline:
        //   sphericity  = d_eq / d_maxFeret  (1 = a perfect circle)
        //   aspectRatio = d_minFeret / d_maxFeret (1 = equant)
        sphericity: feret > 0 ? Math.min(1, dEq / feret) : 0,
        aspectRatio: feret > 0 ? Math.min(1, mf / feret) : 0,
        circularity: Math.min(1, circ),
        roundness: feret ? Math.min(1, (4 * area[l]) / (Math.PI * feret * feret)) : 0,
        solidity: hA > 0 ? Math.min(1, area[l] / hA) : 0,
        bbox: [x0[l], y0[l], x1[l], y1[l]],
        touchesBorder: x0[l] === 0 || y0[l] === 0 || x1[l] === w - 1 || y1[l] === h - 1,
      });
    }
    return objs;
  }

  // ------------------------------------------- exact euclidean distance map

  /** 1-D squared distance transform (Felzenszwalb & Huttenlocher). */
  function dt1d(f, n, d, v, z) {
    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const dq = q - v[k];
      d[q] = dq * dq + f[v[k]];
    }
  }

  /** Distance from every mask pixel to the nearest non-mask pixel, in pixels. */
  function edt(mask, w, h) {
    const INF = 1e20;
    const N = Math.max(w, h);
    const f = new Float64Array(N);
    const d = new Float64Array(N);
    const v = new Int32Array(N);
    const z = new Float64Array(N + 1);
    const tmp = new Float64Array(w * h);
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) f[y] = mask[y * w + x] ? INF : 0;
      dt1d(f, h, d, v, z);
      for (let y = 0; y < h; y++) tmp[y * w + x] = d[y];
    }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) f[x] = tmp[row + x];
      dt1d(f, w, d, v, z);
      for (let x = 0; x < w; x++) out[row + x] = Math.sqrt(d[x]);
    }
    return out;
  }

  // ------------------------------------------- h-maxima centres (v3 splitter)

  /** Grey reconstruction by dilation: raise `seed` under the ceiling `ceiling`
   *  without ever exceeding it, flooding from every pixel inwards. Queue based,
   *  so it is linear in the number of pixels the flood visits. */
  function reconstructDilation(seed, ceiling, inside, w, h) {
    const N = w * h;
    const rec = new Float32Array(N);
    const q = [];
    for (let i = 0; i < N; i++) {
      if (!inside[i]) continue;
      const v = seed[i] < ceiling[i] ? seed[i] : ceiling[i];
      rec[i] = v;
      q.push(i);
    }
    let head = 0;
    while (head < q.length) {
      const i = q[head++];
      const v = rec[i];
      const y = (i / w) | 0, x = i % w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (!inside[j]) continue;
          const nv = v < ceiling[j] ? v : ceiling[j];
          if (nv > rec[j]) { rec[j] = nv; q.push(j); }
        }
      }
    }
    return rec;
  }

  /** One marker per particle centre, from the distance map.
   *
   *  A particle is a disc, so its distance map is a dome with its peak at the
   *  centre. Two touching particles leave two domes and a saddle where they
   *  meet. Raw local maxima cannot count particles: one irregular particle has
   *  several bumps on its dome, and a clump's domes are joined by shallow
   *  ridges. The h-maxima transform suppresses every maximum whose height above
   *  the ridge that joins it to a higher one is under `hVal`, which leaves one
   *  maximum per particle and turns a field of clumps into a list of centres.
   *  `hVal` is the depth a neck has to reach to count as a neck, in pixels.
   */
  function hMaximaMarkers(crop, cdist, w, h, hVal, minPeak) {
    const N = w * h;
    const seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      if (!crop[i]) continue;
      const v = cdist[i] - hVal;
      seed[i] = v > 0 ? v : 0;
    }
    const rec = reconstructDilation(seed, cdist, crop, w, h);
    const isMax = new Uint8Array(N);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!crop[i]) continue;
        const v = rec[i];
        let ok = true;
        for (let dy = -1; dy <= 1 && ok; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const j = yy * w + xx;
            if (crop[j] && rec[j] > v) { ok = false; break; }
          }
        }
        if (ok) isMax[i] = 1;
      }
    }
    const { labels, n } = label8(isMax, w, h);
    const peak = new Float32Array(n + 1);
    const sx = new Float64Array(n + 1), sy = new Float64Array(n + 1);
    const cnt = new Int32Array(n + 1);
    for (let i = 0; i < N; i++) {
      const l = labels[i];
      if (!l) continue;
      cnt[l]++;
      sx[l] += i % w;
      sy[l] += (i / w) | 0;
      if (cdist[i] > peak[l]) peak[l] = cdist[i];
    }
    const out = [];
    for (let l = 1; l <= n; l++) {
      if (!cnt[l] || peak[l] < minPeak) continue;
      out.push({ x: sx[l] / cnt[l], y: sy[l] / cnt[l], v: peak[l], area: cnt[l] });
    }
    return out;
  }

  /** Area of a component over the area of its own convex hull.
   *
   *  One body is convex however elongated it is, so its ratio is 1. Two bodies
   *  fused by a neck are not: the hull bridges the neck and the ratio falls.
   *  That is the shape evidence the distance map cannot give, because the union
   *  of two overlapping bodies has no boundary between them. */
  function componentSolidity(mask, pix, s0, s1, w, h) {
    const pts = [];
    let area = 0;
    for (let j = s0; j < s1; j++) {
      const i = pix[j], x = i % w, y = (i / w) | 0;
      area++;
      const up = y > 0 ? mask[i - w] : 0;
      const dn = y < h - 1 ? mask[i + w] : 0;
      const lf = x > 0 ? mask[i - 1] : 0;
      const rt = x < w - 1 ? mask[i + 1] : 0;
      if (!up || !dn || !lf || !rt) pts.push([x, y]);
    }
    if (pts.length < 3) return { solid: 1, aspect: 1 };
    const hp = hull(pts);
    const hA = hullArea(hp);
    // min caliper over max Feret: rotation invariant, unlike a bounding box,
    // and it is the ratio that tells one elongated body from two bodies
    let feret = 0;
    for (let i = 0; i < hp.length; i++) {
      for (let j = i + 1; j < hp.length; j++) {
        const d = Math.hypot(hp[i][0] - hp[j][0], hp[i][1] - hp[j][1]);
        if (d > feret) feret = d;
      }
    }
    const mf = minCaliperWidth(hp);
    return { solid: hA > 0 ? area / hA : 1, aspect: feret > 0 ? mf / feret : 1 };
  }


  // ------------------------------------------- shape model: overlapping discs

  /** Votes for the centres of equal overlapping discs, from the blob's outline.
   *
   *  Two particles that overlap deeply leave no neck: the union is convex, its
   *  distance map has one dome, and every test that asks the outline "is there
   *  a neck here?" answers no. What survives is the shape. Each particle still
   *  contributes its own arc to the union boundary, and at a boundary point the
   *  inward normal points at the centre of the disc that arc belongs to. So
   *  every boundary point votes once, at distance r along its inward normal,
   *  and the votes pile up on the true centres even where the bodies overlap
   *  almost completely. r is the field's own particle radius (the median depth
   *  of the distance-map peaks), so this is a shape model with one parameter
   *  read off the image, not a free fit per blob.
   */
  function discVotes(crop, cdist, cw, ch, r) {
    const N = cw * ch;
    const acc = new Float32Array(N);
    const spread = 0.26;                       // radians either side of the normal
    const angles = [0, spread, -spread];
    const weight = [1, 0.45, 0.45];
    let nb = 0;
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        if (!crop[i]) continue;
        const up = y > 0 ? crop[i - cw] : 0;
        const dn = y < ch - 1 ? crop[i + cw] : 0;
        const lf = x > 0 ? crop[i - 1] : 0;
        const rt = x < cw - 1 ? crop[i + 1] : 0;
        if (up && dn && lf && rt) continue;    // interior pixel: no arc here
        nb++;
        const d = (xx, yy) => (xx < 0 || yy < 0 || xx >= cw || yy >= ch) ? 0 : cdist[yy * cw + xx];
        let gx = d(x + 2, y) - d(x - 2, y);
        let gy = d(x, y + 2) - d(x, y - 2);
        let g = Math.hypot(gx, gy);
        if (!(g > 1e-6)) { gx = cw / 2 - x; gy = ch / 2 - y; g = Math.hypot(gx, gy) || 1; }
        const base = Math.atan2(gy / g, gx / g);
        for (let a = 0; a < 3; a++) {
          const th = base + angles[a];
          const px = x + r * Math.cos(th), py = y + r * Math.sin(th);
          const ix = Math.floor(px), iy = Math.floor(py);
          if (ix < 0 || iy < 0 || ix >= cw - 1 || iy >= ch - 1) continue;
          const fx = px - ix, fy = py - iy, wg = weight[a];
          acc[iy * cw + ix] += wg * (1 - fx) * (1 - fy);
          acc[iy * cw + ix + 1] += wg * fx * (1 - fy);
          acc[(iy + 1) * cw + ix] += wg * (1 - fx) * fy;
          acc[(iy + 1) * cw + ix + 1] += wg * fx * fy;
        }
      }
    }
    // a light blur so one centre is one maximum and not four pixel corners
    const sm = new Float32Array(N);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        let s = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= ch) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= cw) continue;
            s += acc[yy * cw + xx]; c++;
          }
        }
        sm[y * cw + x] = s / c;
      }
    }
    const peaks = [];
    for (let y = 1; y < ch - 1; y++) {
      for (let x = 1; x < cw - 1; x++) {
        const v = sm[y * cw + x];
        if (!(v > 0)) continue;
        let ok = true;
        for (let dy = -1; dy <= 1 && ok; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            if (sm[(y + dy) * cw + (x + dx)] > v) { ok = false; break; }
          }
        }
        if (ok) peaks.push({ x: x, y: y, v: v });
      }
    }
    peaks.sort((a, b) => b.v - a.v);
    return { peaks: peaks, boundary: nb };
  }

  /** Fit a union of equal discs of radius r to one blob and say how well it
   *  fits. Returns the accepted centres, their count and the intersection over
   *  union between the union of the discs and the blob. */
  function fitDiscs(crop, cdist, cw, ch, r, opt) {
    const o = Object.assign({ maxDiscs: 24, sepFrac: 0.80, inFrac: 0.62, minPeak: 0 }, opt || {});
    const got = discVotes(crop, cdist, cw, ch, r);
    const peaks = got.peaks;
    if (!peaks.length) return { centres: [], k: 0, iou: 0, boundary: got.boundary };
    const vmax = peaks[0].v;
    const thr = Math.max(o.minPeak, 0.18 * vmax);
    const rr = r * r;
    const sep = o.sepFrac * r;
    const centres = [];
    const r2 = Math.ceil(r);
    for (const pk of peaks) {
      if (centres.length >= o.maxDiscs) break;
      if (pk.v < thr) break;
      // the disc this centre implies has to sit inside the blob: a long
      // straight edge votes along a line, not at a point, and those votes
      // spread too thin to pass this test
      let inside = 0, total = 0;
      for (let dy = -r2; dy <= r2; dy++) {
        const yy = pk.y + dy;
        if (yy < 0 || yy >= ch) continue;
        for (let dx = -r2; dx <= r2; dx++) {
          const xx = pk.x + dx;
          if (xx < 0 || xx >= cw) continue;
          if (dx * dx + dy * dy > rr) continue;
          total++;
          if (crop[yy * cw + xx]) inside++;
        }
      }
      if (!total || inside / total < o.inFrac) continue;
      let dup = false;
      for (const c of centres) {
        const dx = c.x - pk.x, dy = c.y - pk.y;
        if (dx * dx + dy * dy < sep * sep) { dup = true; break; }
      }
      if (dup) continue;
      centres.push({ x: pk.x, y: pk.y, v: pk.v });
    }
    if (!centres.length) return { centres: [], k: 0, iou: 0, boundary: got.boundary };
    const uni = new Uint8Array(cw * ch);
    let inter = 0, union = 0;
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        let inAny = 0;
        for (const c of centres) {
          const dx = x - c.x, dy = y - c.y;
          if (dx * dx + dy * dy <= rr) { inAny = 1; break; }
        }
        const i = y * cw + x;
        uni[i] = inAny;
        if (inAny) { union++; if (crop[i]) inter++; }
        else if (crop[i]) union++;
      }
    }
    const iou = union ? inter / union : 0;
    // How deep is the blob anywhere the discs do not reach? A union of discs
    // leaves nothing but the threshold's own rim uncovered, a pixel or two. An
    // elongated body fitted with a chain of discs leaves two deep pockets along
    // its flanks, where the chain sags away from a straight side, and that is
    // how a rod is told from two overlapping discs of the same silhouette.
    const gap = new Uint8Array(cw * ch);
    let anyGap = false;
    for (let i = 0; i < gap.length; i++) {
      if (crop[i] && !uni[i]) { gap[i] = 1; anyGap = true; }
    }
    let pocket = 0;
    if (anyGap) {
      const gd = edt(gap, cw, ch);
      for (let i = 0; i < gd.length; i++) if (gd[i] > pocket) pocket = gd[i];
    }
    return { centres: centres, k: centres.length, iou: iou, pocket: pocket, boundary: got.boundary };
  }

  // ------------------------------------------------ v2 segmentation (watershed)

  /**
   * Marker-controlled watershed.
   *
   * The old splitter asked "is there a neck here?" and gave up on dense fields.
   * This one asks "how many particles fit in this blob?", from the blob area
   * divided by a robust single-particle area taken from the distance map, then
   * cuts with a watershed on that distance map. The diameter of a cut piece
   * comes from its inscribed radius, not its area: a piece is a lens, its area
   * is short by exactly the overlap.
   */
  function segmentV2(mask, w, h, minAreaPx, sliverMul, lab, opt) {
    const p = Object.assign({ splitMode: 'hmax', hmaxFrac: 0.30, markerGap: 0.62, neckSolidity: 0.99, neckAspect: 0.50 }, opt || {});
    if (!lab) lab = label8(mask, w, h);
    const labels0 = lab.labels;
    const n0 = lab.n;
    if (!n0) return { labels: labels0, n: 0, diamPx: null, splitFlag: null, rEst: 0, splitComps: 0 };
    const _t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dist = edt(mask, w, h);
    const _t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());

    const count = new Int32Array(n0 + 1);
    for (let i = 0; i < labels0.length; i++) if (labels0[i]) count[labels0[i]]++;
    const start = new Int32Array(n0 + 2);
    for (let k = 1; k <= n0; k++) start[k + 1] = start[k] + count[k];
    const fill = start.slice();
    const pix = new Int32Array(start[n0 + 1]);
    for (let i = 0; i < labels0.length; i++) {
      const l = labels0[i];
      if (l) pix[fill[l]++] = i;
    }

    // One particle's area. Two estimators, and which one is right depends on
    // the field:
    //  * a component whose equivalent radius is close to its own inscribed
    //    radius is one particle, however irregular, so its AREA is honest;
    //  * a blob holding several particles has an equivalent radius many times
    //    its inscribed radius, so only the inscribed radius still means
    //    "one particle" there.
    const compA = [];
    const compR = [];
    for (let k = 1; k <= n0; k++) {
      const A = start[k + 1] - start[k];
      if (!A) continue;
      let m = 0;
      for (let j = start[k]; j < start[k + 1]; j++) {
        const v = dist[pix[j]];
        if (v > m) m = v;
      }
      if (!(m > 0)) continue;
      compA.push(A);
      compR.push(m);
    }
    // Noise blobs and dust are thin: their inscribed radius is a pixel or two.
    // Keep only the components deep enough to be particles before measuring
    // what "one particle" looks like, otherwise a speckle field sets the scale.
    const rs = compR.slice().sort((a, b) => a - b);
    const p90 = rs.length ? rs[Math.min(rs.length - 1, Math.floor(rs.length * 0.9))] : 0;
    const deepEnough = Math.max(2.0, 0.5 * p90);
    const singleAreas = [];
    let rEst = 0;
    for (let i = 0; i < compR.length; i++) {
      if (compR[i] < deepEnough) continue;
      const rEq = Math.sqrt(compA[i] / Math.PI);
      if (rEq / compR[i] < 1.55) singleAreas.push(compA[i]);
    }
    const deepRs = compR.filter((v) => v >= deepEnough).sort((a, b) => a - b);
    // What share of the field looks like one particle? A single particle's
    // equivalent radius is close to its own inscribed radius however irregular
    // it is; a clump's equivalent radius is many times its inscribed radius.
    // When almost nothing qualifies, the field holds no isolated particle to
    // set the single-particle scale, and every diameter downstream is a guess.
    const singleFrac = deepRs.length ? singleAreas.length / deepRs.length : 0;
    // Every component's area against its own inscribed disk: a disk scores 1,
    // two fused particles about 1.7, a sintered island several. This is the
    // quantity that says whether the field holds particles or lumps.
    const lumps = [];
    for (let i = 0; i < compA.length; i++) {
      lumps.push({ A: compA[i], r: +compR[i].toFixed(2), lump: +(compA[i] / (Math.PI * compR[i] * compR[i])).toFixed(2) });
    }
    if (deepRs.length) rEst = deepRs[deepRs.length >> 1];
    if (!(rEst > 1)) rEst = 3;
    let a1;
    if (singleAreas.length >= 4) {
      singleAreas.sort((x, y) => x - y);
      a1 = Math.max(singleAreas[singleAreas.length >> 1], Math.PI * rEst * rEst * 0.8);
      rEst = Math.max(rEst, Math.sqrt(a1 / Math.PI) * 0.9);
    } else {
      a1 = Math.PI * rEst * rEst;
    }
    // ---- pass A: what does one particle look like in this field?
    //
    // A component's inscribed radius is the radius of the clump that component
    // belongs to, not of a particle: in a clumped powder it reads 1.5-2x too
    // large, which makes the area of one particle too large and the expected
    // number of particles in a clump too small. That is why the equal-size
    // clump case used to be measured instead of split. The h-maxima markers are
    // particle centres, so their depth in the distance map is a particle's own
    // radius; when the field yields enough of them, that is the scale used
    // below.
    if (p.splitMode === 'hmax') {
      const peaks = [];
      const hA = Math.max(0.8, p.hmaxFrac * rEst);
      const minPeakA = Math.max(1.2, 0.45 * rEst);
      for (let k = 1; k <= n0; k++) {
        const s0 = start[k], s1 = start[k + 1];
        const A = s1 - s0;
        if (!A || A < a1) continue;
        let bx0 = w, bx1 = -1, by0 = h, by1 = -1;
        for (let j = s0; j < s1; j++) {
          const i = pix[j], x = i % w, y = (i / w) | 0;
          if (x < bx0) bx0 = x;
          if (x > bx1) bx1 = x;
          if (y < by0) by0 = y;
          if (y > by1) by1 = y;
        }
        const cwA = bx1 - bx0 + 1, chA = by1 - by0 + 1;
        const cropA = new Uint8Array(cwA * chA);
        const cdistA = new Float32Array(cwA * chA);
        for (let j = s0; j < s1; j++) {
          const i = pix[j];
          const ci = (((i / w) | 0) - by0) * cwA + ((i % w) - bx0);
          cropA[ci] = 1;
          cdistA[ci] = dist[i];
        }
        const mk = hMaximaMarkers(cropA, cdistA, cwA, chA, hA, minPeakA);
        for (const m of mk) peaks.push(m.v);
      }
      if (peaks.length >= 6) {
        peaks.sort((a, b) => a - b);
        rEst = peaks[peaks.length >> 1];
        a1 = Math.PI * rEst * rEst;
      }
    }
    const minDist = Math.max(3, p.markerGap * rEst);

    const out = new Int32Array(w * h);
    const cap = Math.max(64, n0 * 12);
    const diamPx = new Float32Array(cap);
    const splitFlag = new Uint8Array(cap);
    const seedX = new Float32Array(cap);
    const seedY = new Float32Array(cap);
    let nxt = 0;
    let splitComps = 0;
    const dbgComps = [];

    const cw0 = w, ch0 = h;
    for (let k = 1; k <= n0; k++) {
      const s0 = start[k], s1 = start[k + 1];
      const A = s1 - s0;
      if (!A) continue;
      let bx0 = cw0, bx1 = -1, by0 = ch0, by1 = -1;
      for (let j = s0; j < s1; j++) {
        const i = pix[j], x = i % w, y = (i / w) | 0;
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
      const cw = bx1 - bx0 + 1, ch = by1 - by0 + 1;

      // how many particles are in here? two independent votes:
      //  * the number of particle centres the h-maxima transform finds in the
      //    blob's own distance map (physical evidence)
      //  * the blob area against one particle's area, which can only top the
      //    centre count up and only splits on its own when the blob is far
      //    bigger than any single particle
      let kArea = 1;
      if (A >= 1.7 * a1) kArea = Math.max(1, Math.round(A / a1));
      let strong = [];
      const deep = [];
      let crop = null, cdist = null;
      if (A >= a1) {
        crop = new Uint8Array(cw * ch);
        cdist = new Float32Array(cw * ch);
        for (let j = s0; j < s1; j++) {
          const i = pix[j];
          const ci = (((i / w) | 0) - by0) * cw + ((i % w) - bx0);
          crop[ci] = 1;
          cdist[ci] = dist[i];
        }
        if (p.splitMode === 'hmax') {
          let mk = hMaximaMarkers(crop, cdist, cw, ch, Math.max(0.8, p.hmaxFrac * rEst), Math.max(1.2, 0.45 * rEst));
          mk.sort((a, b) => b.v - a.v);
          for (const m of mk) {
            let ok = true;
            for (const sd of strong) {
              const dx = sd.x - m.x, dy = sd.y - m.y;
              if (dx * dx + dy * dy < minDist * minDist) { ok = false; break; }
            }
            // markers come out in crop coordinates; everything below works in
            // frame coordinates, the same space the old peak list used
            if (ok) strong.push({ x: m.x + bx0, y: m.y + by0, v: m.v });
            if (strong.length >= 256) break;
          }
        } else {
          const thrPeak = 0.66 * rEst;
          const peaksIdx = [];
          for (let j = s0; j < s1; j++) {
            const i = pix[j];
            if (dist[i] >= thrPeak) peaksIdx.push(i);
          }
          peaksIdx.sort((a, b) => dist[b] - dist[a]);
          const peakDist = Math.max(3, 1.12 * rEst);
          for (const i of peaksIdx) {
            const x = i % w, y = (i / w) | 0;
            let ok = true;
            for (const sd of strong) {
              const dx = sd.x - x, dy = sd.y - y;
              if (dx * dx + dy * dy < peakDist * peakDist) { ok = false; break; }
            }
            if (ok) strong.push({ x: x, y: y, v: dist[i] });
            if (strong.length > 64) break;
          }
        }
        const thrDeep = 0.66 * rEst;
        for (let j = s0; j < s1; j++) {
          const i = pix[j];
          if (dist[i] >= thrDeep) deep.push(i);
        }
        deep.sort((a, b) => dist[b] - dist[a]);
      }
      // Two touching particles leave two centres; that is physical evidence.
      // Area alone can also be one large particle, so it only tops the centre
      // count up, and only splits on its own when the blob is far bigger than
      // any single particle.
      let kk = 1;
      if (strong.length >= 2) kk = Math.max(strong.length, Math.min(kArea, Math.round(strong.length * 1.35)));
      // ---- shape model. Deeply overlapped equal particles leave no neck and no
      // second dome, so neither vote above can see them; their arcs still vote
      // for their own centres (see fitDiscs). The fit is used only where it
      // finds more particles than the distance map did AND the union of the
      // fitted discs reproduces the blob, so a plain particle is never turned
      // into two and an elongated body is still caught by the neck guard below.
      let shapeFit = null, fitK = 0, fitIou = 0;
      if (p.shapeModel && crop && A >= 1.45 * a1 && rEst > 1.5) {
        const fd = fitDiscs(crop, cdist, cw, ch, rEst, { maxDiscs: 24, sepFrac: p.shapeSep, inFrac: p.shapeIn });
        fitK = fd.k; fitIou = fd.iou;
        if (fd.k >= 2 && fd.k > kk && fd.iou >= p.shapeIoU && fd.pocket <= p.shapePocket * rEst) {
          shapeFit = fd;
          kk = fd.k;
        }
      }
      // the shape test: a component with no neck in its own outline is one
      // particle even when its distance map shows two bumps, which is what an
      // elongated body looks like
      if (kk > 1 && p.neckSolidity > 0 && !shapeFit) {
        // The veto is for one elongated body with no neck: convex AND elongated.
        // A round blob with two centres inside it is two bodies that overlap
        // almost completely, and its outline is convex too, so convexity alone
        // would keep it whole. Elongation is measured on the hull (min caliper
        // over max Feret), which does not care how the particle is rotated.
        const sh = componentSolidity(mask, pix, s0, s1, w, h);
        if (dbgComps.length) {
          dbgComps[dbgComps.length - 1].solid = +sh.solid.toFixed(3);
          dbgComps[dbgComps.length - 1].shapeAsp = +sh.aspect.toFixed(3);
        }
        if (sh.solid >= p.neckSolidity && sh.aspect < p.neckAspect) kk = 1;
      }
      // A blob with no second centre is one particle, however large its area:
      // an elongated particle has the area of two round ones and splitting it
      // by area alone is exactly the invented split the shape bench catches.
      // The area vote is kept only where centres already exist.
      if (kk > 1) splitComps++;
      if (kk > 1) dbgComps.push({ A: A, kk: kk, kArea: kArea, peaks: strong.length, seeds: 0,
        shape: shapeFit ? shapeFit.k : 0, iou: shapeFit ? +shapeFit.iou.toFixed(3) : 0,
        fitK: fitK, fitIou: +fitIou.toFixed(3)});

      if (kk === 1) {
        nxt++;
        let m = 0;
        for (let j = s0; j < s1; j++) {
          out[pix[j]] = nxt;
          const v = dist[pix[j]];
          if (v > m) m = v;
        }
        if (nxt < cap) diamPx[nxt] = 2 * m;
        continue;
      }
      if (!crop) {
        crop = new Uint8Array(cw * ch);
        cdist = new Float32Array(cw * ch);
        for (let j = s0; j < s1; j++) {
          const i = pix[j];
          const ci = (((i / w) | 0) - by0) * cw + ((i % w) - bx0);
          crop[ci] = 1;
          cdist[ci] = dist[i];
        }
      }

      // seeds: deepest points, thinned to one per particle
      const order = new Int32Array(A);
      for (let j = 0; j < A; j++) order[j] = j;
      const vals = new Float32Array(A);
      for (let j = 0; j < A; j++) {
        const i = pix[s0 + j];
        vals[j] = dist[i];
      }
      const idx = Array.from(order).sort((a, b) => vals[b] - vals[a]);
      const seeds = shapeFit
        ? shapeFit.centres.map((c) => ({ x: c.x + bx0, y: c.y + by0, v: c.v }))
        : strong.slice(0, Math.max(1, Math.round(1.35 * kk)));
      if (!seeds.length) {
        const thr = Math.max(1.2, 0.42 * rEst);
        for (const j of idx) {
          const i = pix[s0 + j];
          if (dist[i] < thr) break;
          const x = i % w, y = (i / w) | 0;
          let ok = true;
          for (const sd of seeds) {
            const dx = sd.x - x, dy = sd.y - y;
            if (dx * dx + dy * dy < minDist * minDist) { ok = false; break; }
          }
          if (ok) seeds.push({ x: x, y: y, v: dist[i] });
          if (seeds.length > 4 * kk + 8) break;
        }
      }
      if (seeds.length < kk) {
        // farthest-point seeding: put the missing seeds where the blob is least covered
        let guard = 0;
        while (seeds.length < kk && guard++ < kk * 4) {
          let bestJ = -1, bestS = -1;
          for (let j = 0; j < deep.length; j += 1) {
            const i = deep[j];
            const x = i % w, y = (i / w) | 0;
            let dmin = Infinity;
            for (const sd of seeds) {
              const dx = sd.x - x, dy = sd.y - y;
              const d2 = dx * dx + dy * dy;
              if (d2 < dmin) dmin = d2;
            }
            const score = Math.sqrt(dmin) * (0.35 + dist[i]);
            if (score > bestS) { bestS = score; bestJ = j; }
          }
          if (bestJ < 0 || Math.sqrt(bestS) < minDist * 0.5) break;
          const i = deep[bestJ];
          seeds.push({ x: i % w, y: (i / w) | 0, v: dist[i] });
        }
      }

      if (seeds.length <= 1) {
        nxt++;
        let m = 0;
        for (let j = s0; j < s1; j++) {
          out[pix[j]] = nxt;
          const v = dist[pix[j]];
          if (v > m) m = v;
        }
        if (nxt < cap) diamPx[nxt] = 2 * m;
        if (dbgComps.length) dbgComps[dbgComps.length - 1].pieces = 1;
        continue;
      }

      if (kk > 1 && dbgComps.length) dbgComps[dbgComps.length - 1].seeds = seeds.length;
      const sub = watershedSub(crop, cdist, cw, ch, seeds.map((sd) => ({ x: sd.x - bx0, y: sd.y - by0 })));

      // one pass: label -> pixel indices, so nothing below rescans the crop
      const members = new Map();
      for (let ci = 0; ci < sub.length; ci++) {
        const l = sub[ci];
        if (!l) continue;
        let arr = members.get(l);
        if (!arr) { arr = []; members.set(l, arr); }
        arr.push(ci);
      }

      // slivers far under a particle join the neighbour they touch most
      const areas = new Map();
      for (const [l, arr] of members) areas.set(l, arr.length);
      const sliver = Math.max(0.15 * a1, 0.28 * (A / Math.max(1, kk))) * (sliverMul == null ? 1 : sliverMul);
      for (const [l, cnt] of areas) {
        if (cnt >= sliver) continue;
        const tally = new Map();
        for (let y = 0; y < ch; y++) {
          for (let x = 0; x < cw; x++) {
            const ci = y * cw + x;
            if (sub[ci] !== l) continue;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              const yy = y + dy, xx = x + dx;
              if (yy < 0 || yy >= ch || xx < 0 || xx >= cw) continue;
              const o = sub[yy * cw + xx];
              if (o && o !== l) tally.set(o, (tally.get(o) || 0) + 1);
            }
          }
        }
        let tgt = 0, tn = -1;
        for (const [o, c] of tally) if (c > tn) { tn = c; tgt = o; }
        if (tgt) {
          for (const ci of members.get(l)) sub[ci] = tgt;
          const dst = members.get(tgt) || [];
          for (const ci of members.get(l)) dst.push(ci);
          members.set(tgt, dst);
          members.delete(l);
        }
      }

      const labelOut = new Map();
      for (const [l, arr] of members) {
        // a piece whose deepest point is far shallower than a particle is the
        // gap between particles, not a particle
        let mm = 0;
        for (const ci of arr) { const v = cdist[ci]; if (v > mm) mm = v; }
        // a lens cut out of a deeply overlapped pair is shallower than a whole
        // particle by geometry, so a shape-fitted piece gets its own floor
        if (mm < (shapeFit ? 0.28 : 0.6) * rEst) continue;
        nxt++;
        labelOut.set(l, nxt);
        let m = 0, mi = -1;
        for (const ci of arr) {
          out[(by0 + ((ci / cw) | 0)) * w + (bx0 + (ci % cw))] = nxt;
          const v = cdist[ci];
          if (v > m) { m = v; mi = ci; }
        }
        if (nxt < cap) {
          // the fitted disc is the particle: its radius is known even where the
          // visible lens is thinner than the body that made it
          diamPx[nxt] = shapeFit ? 2 * rEst : 2 * m;
          splitFlag[nxt] = 1;
          // a cut piece is a lens: its centroid sits off the particle centre,
          // the deepest point is the centre
          if (mi >= 0) {
            seedX[nxt] = bx0 + (mi % cw);
            seedY[nxt] = by0 + ((mi / cw) | 0);
          }
        }
      }
      if (dbgComps.length) {
        dbgComps[dbgComps.length - 1].pieces = labelOut.size;
        dbgComps[dbgComps.length - 1].mem = members.size;
        let subN = 0;
        for (let ci = 0; ci < sub.length; ci++) if (sub[ci]) subN++;
        dbgComps[dbgComps.length - 1].subPix = subN;
        dbgComps[dbgComps.length - 1].memAreas = Array.from(members.values()).map((a) => a.length);
        dbgComps[dbgComps.length - 1].seedPts = seeds.map((sd) => [Math.round(sd.x - bx0), Math.round(sd.y - by0), +sd.v.toFixed(1)]);
      }
    }
    return {
      labels: out, n: nxt,
      diamPx: diamPx.subarray(0, Math.min(nxt + 1, cap)), splitFlag: splitFlag.subarray(0, Math.min(nxt + 1, cap)),
      seedX: seedX.subarray(0, Math.min(nxt + 1, cap)), seedY: seedY.subarray(0, Math.min(nxt + 1, cap)),
      rEst: rEst, a1: a1, splitComps: splitComps, comps: dbgComps, singleFrac: singleFrac, lumps: lumps, deepEnough: deepEnough,
      tEdt: _t1 - _t0, tAll: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - _t0,
    };
  }

  /** Priority-flood watershed inside one blob: pixels join the neighbour that
   *  sits highest on the distance map. */
  function watershedSub(crop, cdist, cw, ch, seeds) {
    const sub = new Int32Array(cw * ch);
    // a seed may sit at a fractional centre (a marker centroid); a typed array
    // silently drops a non-integer index, so the seed pixel has to be an
    // integer inside the crop or the flood never starts
    seeds.forEach((s, i) => {
      let sx = Math.round(s.x), sy = Math.round(s.y);
      if (sx < 0) sx = 0; else if (sx > cw - 1) sx = cw - 1;
      if (sy < 0) sy = 0; else if (sy > ch - 1) sy = ch - 1;
      if (crop[sy * cw + sx] && !sub[sy * cw + sx]) sub[sy * cw + sx] = i + 1;
    });
    const N = cw * ch;
    const order = new Int32Array(N);
    let cnt = 0;
    for (let i = 0; i < N; i++) if (crop[i]) order[cnt++] = i;
    // counting sort by distance, descending
    let maxV = 0;
    for (let i = 0; i < N; i++) if (crop[i] && cdist[i] > maxV) maxV = cdist[i];
    const NB = 512;
    const key = (v) => Math.min(NB - 1, Math.floor((v / (maxV || 1)) * (NB - 1)));
    const hist = new Int32Array(NB + 1);
    for (let i = 0; i < cnt; i++) hist[key(cdist[order[i]])]++;
    const pos = new Int32Array(NB + 1);
    for (let b = NB - 1; b >= 0; b--) pos[b] = pos[b + 1] + hist[b];
    const sorted = new Int32Array(cnt);
    const cur = pos.slice();
    for (let i = 0; i < cnt; i++) {
      const p = order[i];
      const b = key(cdist[p]);
      sorted[cur[b]++] = p;
    }
    for (let i = 0; i < cnt; i++) {
      const p = sorted[i];
      if (sub[p]) continue;
      const x = p % cw, y = (p / cw) | 0;
      let best = -1, bl = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= ch) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= cw) continue;
          const q = yy * cw + xx;
          const l = sub[q];
          if (!l) continue;
          const v = cdist[q];
          if (v > best) { best = v; bl = l; }
        }
      }
      if (bl) sub[p] = bl;
    }
    // A pixel that is a local maximum of its own, and that no seed claimed, is
    // reached before any of its neighbours and is left unlabelled by the pass
    // above. Those pixels used to fall out of the pieces entirely, which
    // shortened the piece areas and, with many centres in one clump, left whole
    // basins out. Sweep them into the strongest labelled neighbour instead,
    // repeating until nothing is left or nothing changes.
    for (let pass = 0; pass < 8; pass++) {
      let left = 0;
      for (let i = 0; i < cnt; i++) {
        const p = sorted[i];
        if (sub[p] || !crop[p]) continue;
        const x = p % cw, y = (p / cw) | 0;
        let best = -1, bl = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= ch) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= cw) continue;
            const q = yy * cw + xx;
            const l = sub[q];
            if (!l) continue;
            const v = cdist[q];
            if (v > best) { best = v; bl = l; }
          }
        }
        if (bl) sub[p] = bl; else left++;
      }
      if (!left) break;
    }
    return sub;
  }

  // ------------------------------------------------- per-particle half maximum

  /** Redraw every particle's boundary at the half-maximum of its own intensity
   *  profile.
   *
   *  One global threshold cuts every particle at the same grey level. That level
   *  sits a fixed distance outside or inside the true edge, and on a small
   *  particle the same band is a much larger fraction of the body: a fixed
   *  boundary error becomes a size error that grows as the particle shrinks.
   *  Each particle here gets its own level, half way between its own peak and
   *  the local background, which is where the edge of a blurred body actually
   *  is whatever its size or brightness. Pixels are then assigned to the
   *  nearest particle, so touching bodies still split at the midline.
   *
   *  The label map keeps its identities: no particle appears or disappears
   *  here, only its area is re-measured.
   */
  function refineHalfMax(img, labels, n, w, h, particlesDark, rEst) {
    const out = new Int32Array(w * h);
    if (!n) return out;
    const bgAll = [];
    for (let i = 0; i < img.length; i += 5) if (!labels[i]) bgAll.push(img[i]);
    bgAll.sort((a, b) => a - b);
    const globalBg = bgAll.length ? bgAll[bgAll.length >> 1] : 0;

    const count = new Int32Array(n + 1);
    for (let i = 0; i < labels.length; i++) if (labels[i]) count[labels[i]]++;
    const start = new Int32Array(n + 2);
    for (let k = 1; k <= n; k++) start[k + 1] = start[k] + count[k];
    const fill = start.slice();
    const pix = new Int32Array(start[n + 1]);
    for (let i = 0; i < labels.length; i++) {
      const l = labels[i];
      if (l) pix[fill[l]++] = i;
    }

    const margin = Math.max(3, Math.min(16, Math.round(0.6 * (rEst || 3)) + 2));
    const vals = [];
    for (let k = 1; k <= n; k++) {
      const s0 = start[k], s1 = start[k + 1];
      if (s1 <= s0) continue;
      const oldArea = s1 - s0;
      let bx0 = w, bx1 = -1, by0 = h, by1 = -1;
      vals.length = 0;
      for (let j = s0; j < s1; j++) {
        const i = pix[j], x = i % w, y = (i / w) | 0;
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
        vals.push(img[i]);
      }
      vals.sort((a, b) => a - b);
      // the peak is the particle's own extreme, taken robustly so one noisy
      // pixel cannot set the level
      const peak = particlesDark
        ? vals[Math.floor((vals.length - 1) * 0.10)]
        : vals[Math.floor((vals.length - 1) * 0.90)];
      const wx0 = Math.max(0, bx0 - margin), wx1 = Math.min(w - 1, bx1 + margin);
      const wy0 = Math.max(0, by0 - margin), wy1 = Math.min(h - 1, by1 + margin);

      // local background: the median of the window's non-particle pixels
      const lv = [];
      for (let y = wy0; y <= wy1; y++) {
        for (let x = wx0; x <= wx1; x++) {
          const i = y * w + x;
          if (!labels[i]) lv.push(img[i]);
        }
      }
      let bg = globalBg;
      if (lv.length >= 12) { lv.sort((a, b) => a - b); bg = lv[lv.length >> 1]; }
      const contrast = Math.abs(peak - bg);
      if (!(contrast > 0.02)) {
        // no usable contrast in this window: leave the particle as it was cut
        for (let j = s0; j < s1; j++) out[pix[j]] = k;
        continue;
      }
      const level = 0.5 * (peak + bg);

      // nearest particle over the window, so two touching bodies meet at their
      // midline instead of swallowing each other
      const ww = wx1 - wx0 + 1, wh = wy1 - wy0 + 1;
      const near = new Int32Array(ww * wh);
      const q = new Int32Array(ww * wh);
      let head = 0, tail = 0;
      for (let y = wy0; y <= wy1; y++) {
        for (let x = wx0; x <= wx1; x++) {
          const l = labels[y * w + x];
          if (!l) continue;
          const ci = (y - wy0) * ww + (x - wx0);
          near[ci] = l;
          q[tail++] = ci;
        }
      }
      while (head < tail) {
        const ci = q[head++];
        const l = near[ci];
        const cx = ci % ww, cy = (ci / ww) | 0;
        if (cx > 0 && !near[ci - 1]) { near[ci - 1] = l; q[tail++] = ci - 1; }
        if (cx < ww - 1 && !near[ci + 1]) { near[ci + 1] = l; q[tail++] = ci + 1; }
        if (cy > 0 && !near[ci - ww]) { near[ci - ww] = l; q[tail++] = ci - ww; }
        if (cy < wh - 1 && !near[ci + ww]) { near[ci + ww] = l; q[tail++] = ci + ww; }
      }

      // the body is what lies on the particle side of its own half maximum,
      // inside this particle's own share of the window
      const region = [];
      for (let y = wy0; y <= wy1; y++) {
        for (let x = wx0; x <= wx1; x++) {
          const ci = (y - wy0) * ww + (x - wx0);
          if (near[ci] !== k) continue;
          const i = y * w + x;
          const v = img[i];
          if (particlesDark ? v <= level : v >= level) region.push(i);
        }
      }
      if (region.length < Math.max(4, 0.25 * oldArea)) {
        // the level cut away most of the particle: the profile is not usable
        // here, so the thresholded body stands
        for (let j = s0; j < s1; j++) out[pix[j]] = k;
        continue;
      }
      for (let r = 0; r < region.length; r++) out[region[r]] = k;
    }
    // a pixel an object claimed keeps that object; pixels left out are the ones
    // the half-maximum boundary put outside every particle
    for (let i = 0; i < labels.length; i++) if (labels[i] && !out[i]) out[i] = 0;
    return out;
  }

  // --------------------------------------------------------------- pipeline

  const DEFAULTS = {
    method: 'otsu',          // otsu | local_otsu
    bgMethod: 'flat',        // off | flat | divide — flat (polynomial surface) measured best
    bgRadiusFrac: 0.18,
    tiles: 6,
    polarity: 'auto',        // auto | dark | bright
    preblur: 1.0,
    smooth: 1,
    split: true,
    seg: 'v2',               // v2 = area-guided watershed, v1 = neck-only splitter
    splitDiam: 'dt',         // dt | area | blend — diameter of a cut piece
    splitFrac: 0.55,
    splitMode: 'hmax',       // hmax = h-maxima centres on the distance map | peaks = old depth peaks
    hmaxFrac: 0.12,          // neck depth that counts as a neck, as a fraction of the particle radius
    markerGap: 0.62,         // two centres closer than this share of a radius are one particle
    neckSolidity: 0.99,      // a component at least this convex has no neck and is not split
    neckAspect: 0.50,        // ...but only while it is this elongated; a round blob with two centres is still split
    shapeModel: true,        // fit a union of equal discs when the distance map cannot see the particles
    shapeIoU: 0.92,          // the fitted union has to reproduce the blob at least this well
    shapeSep: 0.80,          // two fitted centres closer than this share of a radius are one disc
    shapeIn: 0.62,           // share of a fitted disc that has to lie inside the blob
    shapePocket: 0.34,       // the deepest gap between the fitted discs and the blob, in radii
    minAreaPx: 12,
    minDiamPx: 0,            // optional floor on the measured diameter, in pixels
    lowResPx: 12,            // the pixel floor: below this a diameter is not reported
    bgFit: 'masked',         // masked = fit the surface on background pixels only | quartile = old fit
    bgMaskMax: 0.30,         // above this particle coverage the masked fit is skipped
    bgDense: 'tiled',        // tiled = per-tile background percentile above that coverage | quartile = old block quantile
    bgTileModel: 'surface',  // surface = one trimmed quadratic across the tiles | bilinear = median then interpolation
    clahe: false,            // contrast-limited adaptive equalisation before thresholding
    claheTiles: 8,           // CLAHE grid, per axis
    claheClip: 2.0,          // CLAHE clip limit, as a multiple of the tile's mean bin count
    refine: 'none',          // halfmax = per-particle boundary at its own half maximum | none
    aggGuard: true,          // refuse to report a mean from a clumped field
    minRound: 0.75,
    consistency: [0.30, 3.2],
    thresholdOffset: 0,      // manual nudge of the automatic threshold
    excludeBorder: false,
  };

  function detect(rgba, w, h, opts) {
    const p = Object.assign({}, DEFAULTS, opts || {});
    let img = toGray(rgba, w, h);

    if (p.bgMethod !== 'off') {
      if (p.bgMethod === 'flat') {
        // the surface is fitted on background pixels only, so it follows the
        // illumination and not the particles. On a frame too dense for that fit
        // there is no background left to fit under, so the estimate comes from
        // tiles instead: a low-coverage frame keeps the fitted surface, and a
        // dense one gets the tiled estimate rather than the old block quantile.
        const excl = p.bgFit === 'quartile' ? null : coarseParticleMask(img, w, h, p.bgMaskMax);
        if (!excl && p.bgDense !== 'quartile') {
          // Two estimates are possible here: the old block quantile and the
          // tiled one. Both are computed and the one that separates the
          // particles from the background more cleanly is kept, so the tiled
          // estimate can only replace the old path where it is actually better.
          const old = correctIllumination(img, w, h, null);
          const tiled = correctIlluminationTiled(img, w, h, framePolarity(img, w, h), { model: p.bgTileModel });
          img = otsuSeparation(tiled) >= otsuSeparation(old) ? tiled : old;
        } else {
          img = correctIllumination(img, w, h, excl);
        }
      } else {
        // divide by a box blur: the one remaining option besides the surface
        const r = Math.max(6, Math.round(p.bgRadiusFrac * Math.max(w, h)));
        const bg = boxBlur(img, w, h, r);
        for (let i = 0; i < img.length; i++) img[i] /= bg[i] + 1e-3;
      }
    }
    if (p.clahe) img = clahe(img, w, h, { tiles: p.claheTiles, clip: p.claheClip });
    if (p.preblur > 0) img = gaussianBlur(img, w, h, p.preblur);

    const tGlobal = otsu(img) + (p.thresholdOffset || 0);
    let particlesDark;
    if (p.polarity === 'auto') {
      // the frame of a micrograph is almost always background: compare the
      // median of the outer ring with the median of the whole image
      const band = Math.max(2, Math.round(0.04 * Math.min(w, h)));
      const ring = [];
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (y < band || y >= h - band || x < band || x >= w - band) ring.push(img[y * w + x]);
        }
      }
      ring.sort((a, b) => a - b);
      const ringMed = ring[ring.length >> 1];
      const all = Array.from(img).sort((a, b) => a - b);
      const globMed = all[all.length >> 1];
      if (Math.abs(ringMed - globMed) > 0.01) {
        particlesDark = ringMed > globMed;
      } else {
        let darkCount = 0;
        for (let i = 0; i < img.length; i++) if (img[i] < tGlobal) darkCount++;
        particlesDark = darkCount < img.length - darkCount;
        const frac = Math.min(darkCount, img.length - darkCount) / img.length;
        if (frac > 0.55) particlesDark = !particlesDark;
      }
    } else {
      particlesDark = p.polarity === 'dark';
    }

    let mask = new Uint8Array(w * h);
    let threshold = tGlobal;
    if (p.method === 'local_otsu') {
      const tl = localOtsu(img, w, h, p.tiles);
      for (let i = 0; i < mask.length; i++) mask[i] = (particlesDark ? img[i] < tl[i] : img[i] > tl[i]) ? 1 : 0;
      const sorted = Array.from(tl).sort((a, b) => a - b);
      threshold = sorted[sorted.length >> 1];
    } else {
      for (let i = 0; i < mask.length; i++) mask[i] = (particlesDark ? img[i] < threshold : img[i] > threshold) ? 1 : 0;
    }

    if (p.smooth > 0) {
      mask = dilate(mask, w, h, p.smooth);
      mask = erode(mask, w, h, p.smooth);
      mask = erode(mask, w, h, p.smooth);
      mask = dilate(mask, w, h, p.smooth);
    }
    mask = fillHoles(mask, w, h);

    let lab0 = null;
    let { labels, n } = label8(mask, w, h);
    lab0 = { labels: labels, n: n };
    // How much of the mask belongs to bodies cut off by the frame edge? A
    // specimen that runs out of the picture is not a clumped powder, but its
    // components can look like one.
    let borderArea = 0, maskArea0 = 0;
    {
      const touch = new Uint8Array(n + 1);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const l = labels[y * w + x];
          if (!l) continue;
          maskArea0++;
          if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touch[l] = 1;
        }
      }
      for (let i = 0; i < labels.length; i++) {
        const l = labels[i];
        if (l && touch[l]) borderArea++;
      }
    }
    const rawComponents = n;
    let segDiam = null, segSplit = null, segDbg = null, segSeedX = null, segSeedY = null;

    if (p.split && p.seg === 'v2' && n) {
      const sv = segmentV2(mask, w, h, p.minAreaPx, p.sliverMul, lab0, { splitMode: p.splitMode, hmaxFrac: p.hmaxFrac, markerGap: p.markerGap, neckSolidity: p.neckSolidity, neckAspect: p.neckAspect, shapeModel: p.shapeModel, shapeIoU: p.shapeIoU, shapeSep: p.shapeSep, shapeIn: p.shapeIn, shapePocket: p.shapePocket });
      labels = sv.labels;
      n = sv.n;
      segDiam = sv.diamPx;
      segSplit = sv.splitFlag;
      segSeedX = sv.seedX;
      segSeedY = sv.seedY;
      segDbg = sv;
    } else if (p.split && n) {
      // one pass to collect the pixels of every component
      const count = new Int32Array(n + 1);
      for (let i = 0; i < labels.length; i++) if (labels[i]) count[labels[i]]++;
      const start = new Int32Array(n + 2);
      for (let k = 1; k <= n; k++) start[k + 1] = start[k] + count[k];
      const fill = start.slice();
      const pix = new Int32Array(start[n + 1]);
      for (let i = 0; i < labels.length; i++) {
        const l = labels[i];
        if (l) pix[fill[l]++] = i;
      }

      const objs0 = measure(labels, n, w, h);
      const roundAreas = objs0.filter((o) => o.roundness > 0.85 && o.area >= p.minAreaPx).map((o) => o.area);
      const pool = (roundAreas.length ? roundAreas : objs0.map((o) => o.area)).sort((a, b) => a - b);
      const medArea = pool[pool.length >> 1] || 0;

      const out = new Int32Array(w * h);
      let nxt = 0;
      for (let k = 1; k <= n; k++) {
        const s0 = start[k], s1 = start[k + 1];
        const cnt = s1 - s0;
        if (!cnt) continue;
        let bx0 = w, bx1 = -1, by0 = h, by1 = -1;
        for (let j = s0; j < s1; j++) {
          const i = pix[j], x = i % w, y = (i / w) | 0;
          if (x < bx0) bx0 = x;
          if (x > bx1) bx1 = x;
          if (y < by0) by0 = y;
          if (y > by1) by1 = y;
        }
        if (cnt <= 1.35 * medArea) {
          nxt++;
          for (let j = s0; j < s1; j++) out[pix[j]] = nxt;
          continue;
        }
        const cw = bx1 - bx0 + 1, ch = by1 - by0 + 1;
        const crop = new Uint8Array(cw * ch);
        for (let j = s0; j < s1; j++) {
          const i = pix[j];
          crop[(((i / w) | 0) - by0) * cw + (i % w) - bx0] = 1;
        }
        const dist = distanceTransform(crop, cw, ch);
        const seeds = coreSeeds(dist, crop, cw, ch, Math.min(0.75, Math.max(0.35, p.splitFrac * 0.95)));
        if (seeds.length <= 1) {
          nxt++;
          for (let j = s0; j < s1; j++) out[pix[j]] = nxt;
          continue;
        }
        const sub = voronoiWithin(crop, seeds, cw, ch);
        const map = new Map();
        for (let cy = 0; cy < ch; cy++) {
          for (let cx = 0; cx < cw; cx++) {
            const sl = sub[cy * cw + cx];
            if (!sl) continue;
            let target = map.get(sl);
            if (target === undefined) { target = ++nxt; map.set(sl, target); }
            out[(cy + by0) * w + (cx + bx0)] = target;
          }
        }
      }
      labels = out;
      n = nxt;
    }

    // per-particle boundary: each particle's own half-maximum, not one global
    // level for the whole frame (see refineHalfMax)
    let refined = 0;
    if (p.refine === 'halfmax' && n) {
      const before = measure(labels, n, w, h).map((o) => o.area);
      labels = refineHalfMax(img, labels, n, w, h, particlesDark, segDbg ? segDbg.rEst : 0);
      const after = measure(labels, n, w, h).map((o) => o.area);
      let moved = 0;
      for (let i = 0; i < before.length && i < after.length; i++) if (before[i] !== after[i]) moved++;
      refined = before.length ? moved / before.length : 0;
    }

    const objs = measure(labels, n, w, h);
    if (segDiam) {
      // Self-calibration: on particles that were never cut, the area diameter
      // and the inscribed diameter measure the same thing, so their ratio
      // absorbs this image's threshold and edge softness. Cut pieces then get
      // the inscribed diameter scaled by that ratio.
      const ratios = [];
      for (const o of objs) {
        const d = segDiam[o.label] || 0;
        if (d > 2 && !(segSplit && segSplit[o.label])) ratios.push(o.dEqPx / d);
      }
      ratios.sort((a, b) => a - b);
      let kDt = ratios.length >= 3 ? ratios[ratios.length >> 1] : 1;
      if (!(kDt > 0.7 && kDt < 1.4)) kDt = 1;
      segDbg.kDt = kDt;
      for (const o of objs) {
        const d = (segDiam[o.label] || 0) * kDt;
        if (d > 0) {
          o.dDtPx = d;
          o.wasSplit = !!(segSplit && segSplit[o.label]);
          if (o.wasSplit) {
            o.dAreaPx = o.dEqPx;
            o.dDtPx = d;
            if (segSeedX && segSeedX[o.label] > 0) {
              o.cx = segSeedX[o.label];
              o.cy = segSeedY[o.label];
            }
            // the inscribed radius of a cut piece is not shortened by the cut,
            // but it is shortened by an irregular outline and it runs away when
            // the seed lands deep inside a clump, so keep it near the field's
            // own particle size
            const lo = 0.55 * 2 * segDbg.rEst, hi = 1.32 * 2 * segDbg.rEst;
            const dcl = Math.max(lo, Math.min(hi, d));
            if (p.splitDiam === 'dt') o.dEqPx = dcl;
            else if (p.splitDiam === 'blend') o.dEqPx = Math.sqrt(dcl * o.dEqPx);
            // 'area' (the default) keeps dEqPx from the area, which now holds
            // the whole piece: the neck the watershed cut is handed back to the
            // piece it was taken from, so the cut no longer shortens it.
          }
        }
      }
    }
    const rejected = { area: 0, small: 0, round: 0, consistency: 0, border: 0 };
    let kept = [];
    for (const o of objs) {
      if (o.area < p.minAreaPx) { rejected.area++; continue; }
      if (p.minDiamPx > 0 && o.dEqPx < p.minDiamPx) { rejected.small++; continue; }
      // nothing a fifth of the typical particle's width can be a particle
      if (o.dEqPx < 0.42 * 2 * (segDbg ? segDbg.rEst : 0)) { rejected.area++; continue; }
      if (!o.wasSplit) {
        // small particles lose roundness to pixelation, so the floor eases with
        // size; the hard floor stays low enough for elongated particles
        const minRound = Math.max(0.2, p.minRound - 4 / Math.max(4, o.dEqPx));
        if (o.roundness < minRound) { rejected.round++; continue; }
      }
      if (p.excludeBorder && o.touchesBorder) { rejected.border++; continue; }
      kept.push(o);
    }
    if (p.consistency && kept.length >= 5) {
      const ds = kept.map((o) => o.dEqPx).sort((a, b) => a - b);
      const med = ds[ds.length >> 1];
      const lo = 0.35 * med, hi = 2.6 * med;
      kept = kept.filter((o) => {
        if (o.dEqPx >= lo && o.dEqPx <= hi) return true;
        rejected.consistency++;
        return false;
      });
    }

    let maskArea = 0;
    for (let i = 0; i < mask.length; i++) maskArea += mask[i];

    // How much does one particle owe to the pixel grid? A particle a dozen
    // pixels across is measured to about a pixel, so its diameter carries a
    // visible uncertainty; below that the warning is not a formality.
    const pxList = kept.map((o) => o.dEqPx);
    const medianPx = median(pxList);
    const minPx = pxList.length ? Math.min.apply(null, pxList) : 0;
    const nSmall = pxList.filter((d) => d < p.lowResPx).length;
    const lowRes = pxList.length > 0 &&
      (medianPx < p.lowResPx || nSmall > Math.max(2, 0.25 * pxList.length));

    // ---------------------------------------------------------- refusals
    // Two things make a mean meaningless. Both now stop the number instead of
    // printing it with a warning under it.

    // (a) the pixel floor. A particle smaller than the floor is mostly pixel
    // grid, so it is flagged and kept out of the reported statistics; when the
    // median particle or half the field is under the floor, the whole frame is
    // refused: the magnification is too low for this sample.
    const floor = p.lowResPx;
    for (const o of kept) o.belowFloor = o.dEqPx < floor - 0.5;
    const nBelow = kept.filter((o) => o.belowFloor).length;
    const shareBelow = kept.length ? nBelow / kept.length : 0;
    const lowResRefuse = kept.length > 0 && (medianPx < floor - 0.5 || shareBelow >= 0.5);

    // (b) aggregation. A clumped field has no isolated particle to set the
    // single-particle scale, and a mean taken over clumps is a clump size.
    let clusterArea = 0, expPieces = 0, gotPieces = 0;
    if (segDbg && segDbg.comps) {
      for (const c of segDbg.comps) {
        clusterArea += c.A;
        expPieces += c.kk;
        gotPieces += (c.pieces || 0);
      }
    }
    const clusterAreaFrac = maskArea > 0 ? Math.min(1, clusterArea / maskArea) : 0;
    const unresolvedFrac = expPieces > 0 ? Math.max(0, expPieces - gotPieces) / expPieces : 0;
    const pieceShare = kept.length ? kept.filter((o) => o.wasSplit).length / kept.length : 0;
    const singleFrac = segDbg ? segDbg.singleFrac : 1;
    // The splitter knows how many particles it expects in every cluster it
    // found (from the cluster's area against one particle's area) and how many
    // it actually resolved. When a large share of the expected pieces never
    // appeared, the field is a set of clumps the tool could not take apart, and
    // every diameter it would report is a clump diameter.
    const aggReasons = [];
    if (unresolvedFrac > 0.15 && clusterAreaFrac > 0.55) {
      aggReasons.push({ code: 'unresolved', clusterAreaFrac: +clusterAreaFrac.toFixed(2), unresolvedFrac: +unresolvedFrac.toFixed(2) });
    } else if (unresolvedFrac > 0.30) {
      aggReasons.push({ code: 'unresolved', clusterAreaFrac: +clusterAreaFrac.toFixed(2), unresolvedFrac: +unresolvedFrac.toFixed(2) });
    }
    if (singleFrac < 0.15 && rawComponents >= 12 && clusterAreaFrac > 0.4) {
      aggReasons.push({ code: 'no-isolated', singleFrac: +singleFrac.toFixed(2), clusterAreaFrac: +clusterAreaFrac.toFixed(2) });
    }
    // How much of the mask actually became measured particles? When a clump is
    // cut and the pieces are thrown away, a large share of the mask never
    // reaches the statistics; a field of real particles is nearly all covered.
    let keptArea = 0;
    for (const o of kept) keptArea += o.area;
    const maskCoveredFrac = maskArea > 0 ? Math.min(1, keptArea / maskArea) : 0;
    // The spread of particle areas against the median one. Real particles of
    // one synthesis are tight; the lenses cut out of a clump are not.
    const areasSorted = kept.map((o) => o.area).sort((a, b) => a - b);
    const medA = areasSorted.length ? areasSorted[areasSorted.length >> 1] : 0;
    let smallShare = 0, largeShare = 0;
    if (medA > 0) {
      for (const a of areasSorted) {
        if (a < 0.5 * medA) smallShare++;
        else if (a > 2 * medA) largeShare++;
      }
      smallShare /= areasSorted.length;
      largeShare /= areasSorted.length;
    }
    const aggregate = {
      singleFrac: +singleFrac.toFixed(3), clusterAreaFrac: +clusterAreaFrac.toFixed(3),
      unresolvedFrac: +unresolvedFrac.toFixed(3), pieceShare: +pieceShare.toFixed(3),
      maskCoveredFrac: +maskCoveredFrac.toFixed(3), borderFrac: maskArea0 ? +(borderArea / maskArea0).toFixed(3) : 0,
      smallPieceShare: +smallShare.toFixed(3), largePieceShare: +largeShare.toFixed(3),
      expPieces: expPieces, gotPieces: gotPieces, verdict: aggReasons.length ? 'aggregated' : 'ok',
      reasons: aggReasons,
    };
    const refusals = [];
    if (p.aggGuard && aggReasons.length && kept.length >= 4) {
      refusals.push({
        code: 'aggregate',
        reasons: aggReasons.map((r) => r.code),
        metrics: aggregate,
      });
    }
    if (lowResRefuse) {
      refusals.push({
        code: 'lowres',
        medianPx: +medianPx.toFixed(2), floor: floor, shareBelow: +shareBelow.toFixed(2),
      });
    }

    return {
      objects: kept,
      info: {
        threshold: threshold,
        particlesDark: particlesDark,
        rawComponents: rawComponents,
        maskAreaFrac: maskArea / (w * h),
        rejected: rejected,
        medianD: median(kept.map((o) => o.dEqPx)),
        medianPx: medianPx,
        minPx: minPx,
        nSmallPx: nSmall,
        lowResPx: p.lowResPx,
        lowRes: lowRes,
        nBelowFloor: nBelow,
        shareBelowFloor: shareBelow,
        refinedShare: refined,
        aggregate: aggregate,
        refusal: refusals.length ? refusals[0] : null,
        refusals: refusals,
        segR: segDbg ? segDbg.rEst : 0,
        segA1: segDbg ? segDbg.a1 : 0,
        splitComps: segDbg ? segDbg.splitComps : 0,
        pieces: kept.filter((o) => o.wasSplit).length,
        dbgComps: p.dbg ? (segDbg ? segDbg.comps : null) : null,
        tEdt: segDbg ? segDbg.tEdt : 0, tSeg: segDbg ? segDbg.tAll : 0,
      },
    };
  }

  function median(arr) {
    if (!arr.length) return 0;
    const a = arr.slice().sort((x, y) => x - y);
    return a[a.length >> 1];
  }

  function stats(values) {
    const n = values.length;
    if (!n) return { n: 0, mean: 0, sd: 0, median: 0, min: 0, max: 0 };
    let sum = 0;
    for (const v of values) sum += v;
    const mean = sum / n;
    let ss = 0;
    for (const v of values) ss += (v - mean) * (v - mean);
    const sd = n > 1 ? Math.sqrt(ss / (n - 1)) : 0;
    const sorted = values.slice().sort((a, b) => a - b);
    return {
      n: n, mean: mean, sd: sd,
      median: sorted[n >> 1],
      min: sorted[0], max: sorted[n - 1],
    };
  }

  function histogram(values, bins) {
    if (!values.length) return [];
    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);
    const lo = min, hi = max > min ? max : min + 1e-6;
    const out = [];
    for (let i = 0; i < bins; i++) out.push({ x0: lo + (hi - lo) * i / bins, x1: lo + (hi - lo) * (i + 1) / bins, count: 0 });
    for (const v of values) {
      let b = Math.floor(((v - lo) / (hi - lo)) * bins);
      if (b >= bins) b = bins - 1;
      if (b < 0) b = 0;
      out[b].count++;
    }
    return out;
  }

  global.__hull = hull; global.__hullArea = hullArea;

  global.NSEngine = {
    detect: detect, stats: stats, histogram: histogram, edt: edt, segmentV2: segmentV2,
    DEFAULTS: DEFAULTS, toGray: toGray, correctIllumination: correctIllumination,
    illuminationSurface: illuminationSurface, minCaliperWidth: minCaliperWidth,
    hMaximaMarkers: hMaximaMarkers, reconstructDilation: reconstructDilation,
    fitDiscs: fitDiscs, discVotes: discVotes,
  };
})(typeof window !== 'undefined' ? window : globalThis);
