/* NanoSizer agreement — Bland-Altman against values measured by hand.
 *
 * "The tool agrees with manual measurement" is a claim; this turns it into
 * numbers: bias, the 95% limits of agreement, the share of pairs inside them,
 * and whether the difference grows with size (proportional bias).
 *
 * Input is paired: for the same particle, the tool's diameter and the value a
 * person measured. The importer takes a CSV with two columns, in either order,
 * with or without a header row.
 */
(function (global) {
  'use strict';

  function splitLine(line, delim) {
    return line.split(delim).map((s) => s.trim().replace(/^"|"$/g, ''));
  }

  function detectDelim(line) {
    const counts = [[',', (line.match(/,/g) || []).length],
      [';', (line.match(/;/g) || []).length],
      ['\t', (line.match(/\t/g) || []).length]];
    counts.sort((a, b) => b[1] - a[1]);
    return counts[0][1] > 0 ? counts[0][0] : ',';
  }

  function toNum(s) {
    if (s == null) return NaN;
    const v = parseFloat(String(s).replace(',', '.').replace(/[^0-9.+\-eE]/g, ''));
    return isFinite(v) ? v : NaN;
  }

  /**
   * Parse paired values.
   * Header names are honoured when present ("tool"/"auto"/"nanosizer" vs
   * "manual"/"hand"/"reference"), otherwise the last two numeric columns are
   * used, so a leading index column is ignored.
   */
  function parsePairs(text) {
    const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim().length);
    if (!lines.length) return { pairs: [], skipped: 0, header: null, order: 'tool,manual' };
    const delim = detectDelim(lines[0]);
    let header = null;
    let first = 0;
    const cells0 = splitLine(lines[0], delim);
    if (cells0.some((c) => /[a-zA-Z\u0600-\u06ff]/.test(c))) { header = cells0; first = 1; }
    let iTool = -1, iManual = -1;
    if (header) {
      header.forEach((h, i) => {
        const k = h.toLowerCase();
        if (iTool < 0 && /(tool|auto|nano|software|imagej|our)/.test(k)) iTool = i;
        if (iManual < 0 && /(manual|hand|ref|truth|known|measured)/.test(k)) iManual = i;
      });
    }
    const pairs = [];
    let skipped = 0;
    for (let i = first; i < lines.length; i++) {
      const cells = splitLine(lines[i], delim);
      let a, b;
      if (iTool >= 0 && iManual >= 0 && cells[iTool] != null && cells[iManual] != null) {
        a = toNum(cells[iTool]); b = toNum(cells[iManual]);
      } else {
        const nums = cells.map(toNum).filter((v) => isFinite(v));
        if (nums.length >= 2) { a = nums[nums.length - 2]; b = nums[nums.length - 1]; }
      }
      if (isFinite(a) && isFinite(b)) pairs.push({ tool: a, manual: b });
      else skipped++;
    }
    return {
      pairs: pairs, skipped: skipped, header: header,
      order: iTool >= 0 && iManual >= 0 && iTool > iManual ? 'manual,tool' : 'tool,manual',
    };
  }

  function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }

  function sd(a) {
    if (a.length < 2) return 0;
    const m = mean(a);
    let s = 0;
    for (const v of a) s += (v - m) * (v - m);
    return Math.sqrt(s / (a.length - 1));
  }

  function quantile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = (sorted.length - 1) * p;
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  }

  /** Bland-Altman statistics: difference = tool - manual. */
  function analyse(pairs) {
    const n = pairs.length;
    if (n < 2) return { n: n, ok: false };
    const diffs = pairs.map((p) => p.tool - p.manual);
    const means = pairs.map((p) => (p.tool + p.manual) / 2);
    const bias = mean(diffs);
    const sdd = sd(diffs);
    const lo = bias - 1.96 * sdd, hi = bias + 1.96 * sdd;
    const within = diffs.filter((d) => d >= lo && d <= hi).length;
    // proportional bias: least-squares slope of difference on mean
    const mm = mean(means);
    let sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) {
      sxy += (means[i] - mm) * (diffs[i] - bias);
      sxx += (means[i] - mm) * (means[i] - mm);
    }
    const slope = sxx > 0 ? sxy / sxx : 0;
    const intercept = bias - slope * mm;
    let resid = 0;
    for (let i = 0; i < n; i++) {
      const pred = intercept + slope * means[i];
      resid += (diffs[i] - pred) * (diffs[i] - pred);
    }
    const seSlope = sxx > 0 && n > 2 ? Math.sqrt(resid / (n - 2) / sxx) : 0;
    // relative agreement, only where the reference is far from zero
    const pct = [];
    for (const p of pairs) {
      if (Math.abs(p.manual) > 1e-9) pct.push((100 * (p.tool - p.manual)) / p.manual);
    }
    const sortedDiffs = diffs.slice().sort((a, b) => a - b);
    return {
      n: n, ok: true,
      bias: bias, sd: sdd, loa: [lo, hi],
      loaSe: sdd * Math.sqrt(3 / n),           // SE of a limit of agreement
      within: within, pctWithin: (100 * within) / n,
      meanTool: mean(pairs.map((p) => p.tool)),
      meanManual: mean(pairs.map((p) => p.manual)),
      slope: slope, slopeSe: seSlope,
      intercept: intercept,
      slopeCi: [slope - 1.96 * seSlope, slope + 1.96 * seSlope],
      pctBias: pct.length ? mean(pct) : null,
      pctSd: pct.length ? sd(pct) : null,
      medianDiff: quantile(sortedDiffs, 0.5),
      minDiff: sortedDiffs[0], maxDiff: sortedDiffs[n - 1],
      points: pairs.map((p, i) => ({ x: means[i], y: diffs[i] })),
    };
  }

  /** Draw the plot: difference against the mean of the two methods. */
  function draw(cv, st, opts) {
    const o = opts || {};
    const dpr = window.devicePixelRatio || 1;
    const rect = cv.getBoundingClientRect();
    const W = Math.max(280, rect.width || 640);
    const H = Math.max(160, rect.height || 240);
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.direction = 'ltr';
    ctx.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement);
    const cLine = css.getPropertyValue('--line').trim() || 'rgba(255,255,255,.1)';
    const cDim = css.getPropertyValue('--dim').trim() || '#6b7180';
    const cAcc = css.getPropertyValue('--accent').trim() || '#7fe0c4';
    const cWarn = css.getPropertyValue('--warn').trim() || '#ffd166';
    if (!st || !st.ok) {
      ctx.fillStyle = cDim;
      ctx.font = '12px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(o.emptyText || '—', W / 2, H / 2);
      return;
    }
    const xs = st.points.map((p) => p.x);
    const ys = st.points.map((p) => p.y).concat([st.loa[0], st.loa[1], 0]);
    let x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    let y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    if (x1 - x0 < 1e-6) { x0 -= 1; x1 += 1; }
    if (y1 - y0 < 1e-6) { y0 -= 1; y1 += 1; }
    const padX = (x1 - x0) * 0.06, padY = (y1 - y0) * 0.12;
    x0 -= padX; x1 += padX; y0 -= padY; y1 += padY;
    const padL = 46, padR = 10, padT = 12, padB = 30;
    const pw = W - padL - padR, ph = H - padT - padB;
    const X = (v) => padL + ((v - x0) / (x1 - x0)) * pw;
    const Y = (v) => padT + ph - ((v - y0) / (y1 - y0)) * ph;

    ctx.strokeStyle = cLine;
    ctx.fillStyle = cDim;
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.lineWidth = 1;
    ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const v = y0 + ((y1 - y0) * i) / 4;
      const y = Y(v);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.fillText(v.toFixed(Math.abs(y1 - y0) < 10 ? 1 : 0), padL - 5, y + 3);
    }
    ctx.textAlign = 'center';
    for (let i = 0; i <= 4; i++) {
      const v = x0 + ((x1 - x0) * i) / 4;
      const x = X(v);
      ctx.textAlign = i === 0 ? 'left' : i === 4 ? 'right' : 'center';
      ctx.fillText(v.toFixed(Math.abs(x1 - x0) < 10 ? 1 : 0), x, H - 10);
    }
    // zero difference, bias, limits of agreement
    const line = (v, color, dash, width) => {
      if (v < y0 || v > y1) return;
      ctx.save();
      ctx.setLineDash(dash || []);
      ctx.strokeStyle = color;
      ctx.lineWidth = width || 1.4;
      ctx.beginPath();
      ctx.moveTo(padL, Y(v));
      ctx.lineTo(W - padR, Y(v));
      ctx.stroke();
      ctx.restore();
    };
    line(0, cDim, [3, 3], 1);
    line(st.bias, cAcc, [], 1.8);
    line(st.loa[0], cWarn, [5, 4], 1.4);
    line(st.loa[1], cWarn, [5, 4], 1.4);

    ctx.fillStyle = cAcc;
    for (const p of st.points) {
      ctx.beginPath();
      ctx.arc(X(p.x), Y(p.y), 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = cAcc;
    ctx.fillText('bias ' + st.bias.toFixed(2), padL + 4, Y(st.bias) - 5);
    ctx.fillStyle = cWarn;
    if (st.loa[1] < y1) ctx.fillText('+' + st.loa[1].toFixed(2), padL + 4, Y(st.loa[1]) - 5);
    if (st.loa[0] > y0) ctx.fillText(st.loa[0].toFixed(2), padL + 4, Y(st.loa[0]) + 13);
  }

  global.NSAgree = { parsePairs: parsePairs, analyse: analyse, draw: draw };
})(typeof window !== 'undefined' ? window : globalThis);
