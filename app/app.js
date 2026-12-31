/* NanoSizer — app: images, calibration, detection, batch, agreement, report.
 * No frameworks, no build step. All state lives in S.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const t = (k, v) => NSI18n.t(k, v);
  const MAXSIDE = 2000;
  const MAXIMAGES = 24;

  const S = {
    images: [],
    active: null,
    seq: 0,
    suggest: null,      // pending auto-bar suggestion for the active image
    drawing: false,
    drag: null,
    busy: false,
    ba: null,           // current Bland-Altman analysis
    baLabel: '',
    install: null,
  };

  const A = () => S.images.find((i) => i.id === S.active) || null;

  // ------------------------------------------------------------- helpers

  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  function fmt(x, d) {
    if (x == null || !isFinite(x)) return '—';
    return x.toFixed(d == null ? 1 : d);
  }

  function sorted(arr) { return arr.slice().sort((a, b) => a - b); }

  function median(arr) {
    if (!arr.length) return 0;
    const s = sorted(arr);
    return s[s.length >> 1];
  }

  function percentile(sortedArr, p) {
    if (!sortedArr.length) return null;
    const idx = (sortedArr.length - 1) * p;
    const lo = Math.floor(idx), hi = Math.ceil(idx);
    if (lo === hi) return sortedArr[lo];
    return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (idx - lo);
  }

  /** Lognormal fit by moments of ln(d), plus the DLS-style PDI = (sd/mean)^2. */
  function describe(diams) {
    const n = diams.length;
    if (!n) return null;
    const mean = diams.reduce((a, b) => a + b, 0) / n;
    const sd = n > 1 ? Math.sqrt(diams.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1)) : 0;
    const s = sorted(diams);
    const lns = diams.map((d) => Math.log(Math.max(1e-6, d)));
    const mu = lns.reduce((a, b) => a + b, 0) / n;
    const sig = n > 1 ? Math.sqrt(lns.reduce((a, b) => a + (b - mu) * (b - mu), 0) / (n - 1)) : 0;
    return {
      n, mean, sd, mu, sigma: sig,
      cv: mean ? sd / mean : 0,
      pdi: mean ? (sd / mean) * (sd / mean) : 0,
      d10: percentile(s, 0.10), d50: percentile(s, 0.50), d90: percentile(s, 0.90),
      min: s[0], max: s[n - 1],
      median: percentile(s, 0.5),
    };
  }

  function meanOf(arr) {
    if (!arr.length) return null;
    return arr.reduce((a, b) => a + b, 0) / arr.length;
  }

  function erf(x) {
    const s = x < 0 ? -1 : 1;
    const ax = Math.abs(x);
    const t2 = 1 / (1 + 0.3275911 * ax);
    const y = 1 - ((((1.061405429 * t2 - 1.453152027) * t2 + 1.421413741) * t2 - 0.284496736) * t2 + 0.254829592) * t2 * Math.exp(-ax * ax);
    return s * y;
  }
  function normCdf(x) { return 0.5 * (1 + erf(x / Math.SQRT2)); }

  function downloadBlob(text, name, type) {
    const blob = new Blob([text], { type: type || 'text/csv;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  }

  // ---------------------------------------------------------- image load

  function loadFile(file) {
    return new Promise((resolve) => {
      if (!file || !/^image\//.test(file.type)) { alert(t('errImage')); resolve(null); return; }
      const url = URL.createObjectURL(file);
      const img = new Image();
      const metaPromise = (file.arrayBuffer
        ? file.arrayBuffer().then((buf) => {
          try { return NSCalibrate.parseBytes(buf.slice(0, Math.min(buf.byteLength, 24 * 1024 * 1024)), file.name); }
          catch (e) { return NSCalibrate.fromFilename(file.name); }
        }).catch(() => NSCalibrate.fromFilename(file.name))
        : Promise.resolve(NSCalibrate.fromFilename(file.name)));

      img.onload = () => {
        URL.revokeObjectURL(url);
        let w = img.naturalWidth, h = img.naturalHeight;
        if (Math.max(w, h) > MAXSIDE) {
          const k = MAXSIDE / Math.max(w, h);
          w = Math.round(w * k); h = Math.round(h * k);
        }
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const cx = c.getContext('2d', { willReadFrequently: true });
        cx.drawImage(img, 0, 0, w, h);
        metaPromise.then((meta) => {
          const rec = {
            id: ++S.seq,
            name: file.name || ('image ' + S.seq),
            w, h,
            data: cx.getImageData(0, 0, w, h),
            base: c,
            thumb: makeThumb(c),
            bar: null, barNm: 50, result: null, ms: 0, opts: null,
            cal: null, meta: meta || { barNm: null, mag: null },
            bars: null,
          };
          S.images.push(rec);
          if (S.images.length > MAXIMAGES) S.images.splice(0, S.images.length - MAXIMAGES);
          setActive(rec.id);
          resolve(rec);
        });
      };
      img.onerror = () => { alert(t('errOpen')); resolve(null); };
      img.src = url;
    });
  }

  function makeThumb(canvas) {
    const w = 180, h = Math.max(1, Math.round((canvas.height / canvas.width) * w));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(canvas, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.72);
  }

  function setActive(id) {
    S.active = id;
    S.suggest = null;
    const a = A();
    $('step2').hidden = !a;
    $('step3').hidden = !a;
    $('results').hidden = !(a && a.result);
    $('compare').hidden = S.images.length < 2;
    $('batch').hidden = S.images.length < 2;
    if (a) {
      const view = $('view');
      view.width = a.w; view.height = a.h;
      $('stage').classList.add('on');
      $('barNm').value = a.barNm;
      $('stageHint').classList.remove('hide');
      $('stageHint').textContent = t('drawHint');
      $('activeName').textContent = a.name;
    }
    renderThumbs();
    $('drop').classList.toggle('compact', S.images.length > 0);
    redraw();
    refreshCalFields();
    renderCalSuggestions(null);
    if (a && a.result) renderResults();
    renderCompare();
    renderBatch();
    renderProfiles();
  }

  function renderThumbs() {
    const box = $('thumbs');
    box.innerHTML = '';
    S.images.forEach((a) => {
      const d = el('div', 'thumb' + (a.id === S.active ? ' on' : ''));
      d.innerHTML = '<img src="' + a.thumb + '" alt=""><span class="nm"></span><button class="x" type="button">×</button>';
      d.querySelector('.nm').textContent = a.name;
      d.addEventListener('click', (e) => {
        if (e.target.classList.contains('x')) return;
        setActive(a.id);
      });
      d.querySelector('.x').addEventListener('click', (e) => {
        e.stopPropagation();
        removeImage(a.id);
      });
      box.appendChild(d);
    });
  }

  function removeImage(id) {
    S.images = S.images.filter((a) => a.id !== id);
    if (S.active === id) S.active = S.images.length ? S.images[S.images.length - 1].id : null;
    if (!S.images.length) {
      $('stage').classList.remove('on');
      $('step2').hidden = true;
      $('step3').hidden = true;
      $('results').hidden = true;
      $('compare').hidden = true;
      $('batch').hidden = true;
      S.active = null;
      renderThumbs();
      renderBatch();
      return;
    }
    setActive(S.active);
  }

  // ------------------------------------------------------------- drawing

  function redraw() {
    const a = A();
    if (!a) return;
    const view = $('view');
    const ctx = view.getContext('2d');
    ctx.clearRect(0, 0, view.width, view.height);
    ctx.drawImage(a.base, 0, 0);
    const lw = Math.max(2, Math.round(view.width / 400));

    if (a.result) drawOverlay(ctx, view.width, view.height, lw, a);

    if (a.bar) {
      ctx.save();
      ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#7fe0c4';
      ctx.lineWidth = lw;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(a.bar.x1, a.bar.y1);
      ctx.lineTo(a.bar.x2, a.bar.y2);
      ctx.stroke();
      ctx.restore();
    }
    if (S.suggest) {
      const s = S.suggest;
      ctx.save();
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = Math.max(2, lw);
      ctx.strokeRect(s.x0 - 3, s.y0 - 3, (s.x1 - s.x0) + 6, (s.y1 - s.y0) + 6);
      ctx.restore();
    }
  }

  function drawOverlay(ctx, w, h, lw, a) {
    const objs = a.result.objects;
    const k = nmPerPxOf(a);
    ctx.save();
    ctx.lineWidth = Math.max(1, lw * 0.7);
    ctx.strokeStyle = 'rgba(255,86,72,.95)';
    ctx.font = Math.max(9, Math.round(w / 90)) + 'px ui-monospace, Menlo, monospace';
    ctx.fillStyle = 'rgba(255,140,120,.98)';
    const every = objs.length > 70 ? Math.ceil(objs.length / 70) : 1;
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      const r = o.dEqPx / 2;
      ctx.beginPath();
      ctx.arc(o.cx, o.cy, Math.max(1.5, r), 0, Math.PI * 2);
      ctx.stroke();
      if (k && i % every === 0 && objs.length <= 120) {
        ctx.fillText((o.dEqPx * k).toFixed(1), o.cx + r + 2, o.cy - r);
      }
    }
    ctx.restore();
  }

  // --------------------------------------------------------- calibration

  function barPxOf(a) {
    if (!a || !a.bar) return null;
    return Math.hypot(a.bar.x2 - a.bar.x1, a.bar.y2 - a.bar.y1);
  }

  function nmPerPxOf(a) {
    if (!a) return null;
    if (a.cal && a.cal.nmPerPx > 0) return a.cal.nmPerPx;
    const bp = barPxOf(a);
    const nm = parseFloat(a.barNm);
    if (!bp || !nm || nm <= 0) return null;
    return nm / bp;
  }

  function calSourceText(cal) {
    if (!cal) return '—';
    if (cal.source === 'manual') return t('calSourceManual');
    if (cal.source === 'profile') return t('calSourceProfile') + (cal.label ? ' · ' + cal.label : '');
    if (cal.source === 'metadata') return t('calSourceMeta') + (cal.label ? ' · ' + cal.label : '');
    if (cal.source === 'ocr') {
      const c = cal.confidence != null ? ' · ' + Math.round(cal.confidence * 100) + '%' : '';
      return t('calSourceOcr') + (cal.label ? ' · ' + cal.label : '') + c;
    }
    return cal.label || '—';
  }

  function refreshCalFields() {
    const a = A();
    if (!a) return;
    const bp = barPxOf(a);
    $('barPx').textContent = bp ? bp.toFixed(1) + ' px' : '—';
    const k = nmPerPxOf(a);
    $('nmPerPx').textContent = k ? k.toFixed(4) + ' nm/px' : '—';
    $('calSource').textContent = calSourceText(a.cal);
    const tag = $('calTag');
    if (k) {
      tag.textContent = t('calOk');
      tag.className = 'tag ok';
      $('stageHint').classList.add('hide');
    } else {
      tag.textContent = t('calNo');
      tag.className = 'tag warn';
      $('stageHint').classList.remove('hide');
    }
    if (a.cal && a.cal.nmPerPx && a.bar) {
      $('barNm').value = +(a.cal.nmPerPx * bp).toFixed(4);
      a.barNm = +(a.cal.nmPerPx * bp).toFixed(4);
    }
  }

  function applyCal(cand) {
    const a = A();
    if (!a || !cand) return;
    if (cand.bar && cand.bar.len > 0 && cand.bar.x1 != null && cand.bar.x1 !== cand.bar.x0) {
      const y = (cand.bar.y0 + cand.bar.y1) / 2;
      a.bar = { x1: cand.bar.x0, y1: y, x2: cand.bar.x1 + 1, y2: y };
      a.barNm = cand.valueNm || a.barNm;
    }
    try {
    a.cal = {
      source: cand.source,
      nmPerPx: cand.nmPerPx,
      label: cand.label || (cand.name || ''),
      profileId: cand.profileId || null,
      confidence: cand.confidence != null ? cand.confidence : null,
      layer: cand.layer,
    };
    S.suggest = null;
    renderCalSuggestions(null);
    redraw();
    refreshCalFields();
    if (a.result) renderResults();
    renderBatch();
    } catch (err) { console.error('applyCal inner', err); }
  }

  function canvasPoint(e) {
    const view = $('view');
    const r = view.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(view.width - 1, ((e.clientX - r.left) / r.width) * view.width)),
      y: Math.max(0, Math.min(view.height - 1, ((e.clientY - r.top) / r.height) * view.height)),
    };
  }

  function attachPointer() {
    const view = $('view');
    view.addEventListener('pointerdown', (e) => {
      const a = A();
      if (!a || S.busy) return;
      view.setPointerCapture(e.pointerId);
      S.drawing = true;
      S.drag = canvasPoint(e);
      a.bar = { x1: S.drag.x, y1: S.drag.y, x2: S.drag.x, y2: S.drag.y };
      $('stageHint').textContent = t('drawHint2');
      $('stageHint').classList.remove('hide');
      redraw();
    });
    view.addEventListener('pointermove', (e) => {
      const a = A();
      if (!S.drawing || !S.drag || !a) return;
      const p = canvasPoint(e);
      a.bar.x2 = p.x; a.bar.y2 = p.y;
      redraw();
    });
    const end = () => {
      const a = A();
      if (!S.drawing || !a) return;
      S.drawing = false;
      const bp = barPxOf(a);
      if (bp && bp < 8) a.bar = null;
      if (a.bar) {
        S.suggest = null;
        a.cal = { source: 'manual', nmPerPx: (parseFloat($('barNm').value) || 0) / bp, label: '' };
        if (!(a.cal.nmPerPx > 0)) a.cal = null;
      }
      redraw();
      refreshCalFields();
      if (window.__syncMinDiam) window.__syncMinDiam();
      if (a.result) renderResults();
      renderBatch();
    };
    view.addEventListener('pointerup', end);
    view.addEventListener('pointercancel', end);
  }

  // -------------------------------------------------------------- autobar

  function grayOf(a) {
    return NSEngine.toGray(a.data.data, a.w, a.h);
  }

  function findBars(a) {
    if (a.bars && a.bars.gray) return a.bars;
    const gray = grayOf(a);
    let list = [];
    try { list = NSAutoBar.find(gray, a.w, a.h) || []; } catch (e) { list = []; }
    a.bars = { gray: gray, list: list };
    return a.bars;
  }

  // -------------------------------------------------------- auto calibration

  function autoCalibrate() {
    const a = A();
    if (!a || S.busy) return;
    const btn = $('autoCal');
    btn.disabled = true;
    const span = btn.querySelector('span');
    const prev = span ? span.textContent : '';
    if (span) span.textContent = t('autoCalRunning');
    setTimeout(() => {
      let res = { all: [], best: null };
      try {
        const bars = findBars(a);
        const objs = a.result ? a.result.objects : [];
        res = NSCalibrate.autoCalibrate({
          gray: bars.gray, w: a.w, h: a.h, meta: a.meta,
          bars: bars.list, barPx: barPxOf(a) || 0,
          particlePxMedian: median(objs.map((o) => o.dEqPx)),
          count: objs.length,
        });
      } catch (err) {
        res = { all: [], best: null };
      }
      btn.disabled = false;
      if (span) span.textContent = prev || t('autoCal');
      const best = res.best;
      if (best && best.layer === 'A') {
        // a profile needs no confirmation: apply it, then show the rest
        try { applyCal(best); } catch (err) { console.error('applyCal', err); }
      }
      renderCalSuggestions(res);
    }, 20);
  }

  function whyText(code) {
    const map = {
      barShort: 'whyBarShort', factorRange: 'whyFactorRange', labelRange: 'whyLabelRange',
      particleRange: 'whyParticleRange', noValue: 'whyNoValue',
    };
    return map[code] ? t(map[code]) : '';
  }

  function renderCalSuggestions(res) {
    const box = $('calSuggest');
    if (!box) return;
    box.innerHTML = '';
    if (!res) return;
    if (!res.all || !res.all.length) {
      const p = el('p', 'suggestnone');
      p.textContent = t('autoCalNone');
      box.appendChild(p);
      return;
    }
    const seen = new Set();
    res.all.slice(0, 6).forEach((c) => {
      const key = c.source + '|' + (c.label || '') + '|' + Math.round(c.nmPerPx * 1e4);
      if (seen.has(key)) return;
      seen.add(key);
      const row = el('div', 'calrow' + (c.ok ? '' : ' bad'));
      const badge = el('span', 'laybadge l' + c.layer, c.layer);
      const main = el('div', 'calmain');
      const title = el('b');
      title.textContent = (c.detail || c.label || c.source);
      const meta = el('i');
      const bits = [];
      if (c.nmPerPx) bits.push(c.nmPerPx.toFixed(4) + ' nm/px');
      if (c.barPx) bits.push(Math.round(c.barPx) + ' px');
      if (c.valueNm) bits.push(c.valueNm + ' nm');
      if (c.confidence != null && c.layer !== 'A') bits.push(t('autoCalConf') + ' ' + Math.round(c.confidence * 100) + '%');
      if (!c.ok) bits.push(t('autoCalRejected') + ': ' + whyText(c.code));
      else if (c.warn) bits.push(whyText(c.warn) || c.warn);
      meta.textContent = bits.join(' · ');
      main.appendChild(title);
      main.appendChild(meta);
      row.appendChild(badge);
      row.appendChild(main);
      if (c.ok) {
        const b = el('button', 'mini2', t('autoCalUse'));
        b.type = 'button';
        b.addEventListener('click', () => applyCal(c));
        row.appendChild(b);
      }
      box.appendChild(row);
    });
  }

  // ------------------------------------------------------------- profiles

  function renderProfiles() {
    const sel = $('profSel');
    if (!sel) return;
    const list = NSCalibrate.profiles.list();
    const activeId = NSCalibrate.profiles.activeId();
    sel.innerHTML = '';
    const none = el('option', null, t('profNone'));
    none.value = '';
    sel.appendChild(none);
    list.forEach((p) => {
      const o = el('option', null,
        (p.id === activeId ? '★ ' : '') + p.name + ' · ' + p.nmPerPx.toFixed(4) + ' nm/px' + (p.mag ? ' · ' + p.mag + 'x' : ''));
      o.value = p.id;
      sel.appendChild(o);
    });
    const a = A();
    if (a && a.cal && a.cal.profileId) sel.value = a.cal.profileId;
    else if (activeId) sel.value = activeId;

    const hint = $('profHint');
    if (!list.length) hint.textContent = t('profNoneHint');
    else {
      const act = list.find((p) => p.id === activeId);
      hint.textContent = act
        ? t('profActive') + ': ' + act.name + ' · ' + act.nmPerPx.toFixed(4) + ' nm/px' + (act.mag ? ' · ' + act.mag + 'x' : '')
        : list.length + ' × ' + t('profTitle');
    }
  }

  function saveProfile() {
    const a = A();
    if (!a) return;
    const k = nmPerPxOf(a);
    if (!k) { alert(t('profNeedCal')); return; }
    const name = ($('profName').value || '').trim() || a.name.replace(/\.[^.]+$/, '');
    if (!name) { alert(t('profNeedName')); return; }
    const mag = parseFloat($('profMag').value) || (a.meta && a.meta.mag) || null;
    const rec = NSCalibrate.profiles.save({ name: name, nmPerPx: k, mag: mag, note: '' });
    NSCalibrate.profiles.setActive(rec.id);
    $('profName').value = '';
    renderProfiles();
    const hint = $('profHint');
    if (hint) hint.textContent = t('profSaved') + ' ' + rec.name + ' · ' + rec.nmPerPx.toFixed(4) + ' nm/px';
    renderBatch();
  }

  function useProfile() {
    const a = A();
    if (!a) return;
    const id = $('profSel').value;
    const p = id ? NSCalibrate.profiles.get(id) : null;
    if (!p) return;
    applyCal({
      layer: 'A', source: 'profile', profileId: p.id, name: p.name,
      nmPerPx: p.nmPerPx, confidence: 1, ok: true, detail: p.name,
    });
    renderProfiles();
  }

  function deleteProfile() {
    const id = $('profSel').value;
    if (!id) return;
    NSCalibrate.profiles.remove(id);
    renderProfiles();
  }

  // ------------------------------------------------------------ detection

  function options() {
    return {
      method: $('method').value,
      bgMethod: $('bgMethod').value,
      polarity: $('polarity').value,
      preblur: parseFloat($('preblur').value),
      minAreaPx: parseInt($('minArea').value, 10),
      minDiamPx: 0,
      // the "smallest diameter measured" slider is the pixel floor: below it a
      // diameter is the pixel grid, so the tool refuses to report it
      lowResPx: parseFloat($('minDiam').value) || 12,
      minRound: parseFloat($('minRound').value),
      thresholdOffset: parseFloat($('thrOffset').value),
      split: $('split').checked,
      excludeBorder: $('excludeBorder').checked,
      aggGuard: !$('aggOverride').checked,
      seg: 'v2',
      splitDiam: 'dt',
    };
  }

  function runOne(a, opts) {
    return new Promise((resolve) => {
      const t0 = performance.now();
      let res;
      try {
        res = NSEngine.detect(a.data.data, a.w, a.h, opts || options());
      } catch (err) {
        alert(t('errRun') + err.message);
        resolve(false);
        return;
      }
      a.result = res;
      a.ms = Math.round(performance.now() - t0);
      a.opts = opts || options();
      resolve(true);
    });
  }

  function run() {
    const a = A();
    if (!a || S.busy) return;
    S.busy = true;
    const btn = $('run');
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = t('running');
    setTimeout(() => {
      runOne(a).then((ok) => {
        S.busy = false;
        btn.disabled = false;
        btn.textContent = prev;
        if (!ok) return;
        $('results').hidden = false;
        redraw();
        renderResults();
        renderCompare();
        renderBatch();
        if (!a.cal) autoCalibrate();
      });
    }, 16);
  }

  function activeProfileFor(a) {
    const p = NSCalibrate.profiles.byMag(a.meta && a.meta.mag);
    if (p) return p;
    const id = NSCalibrate.profiles.activeId();
    return id ? NSCalibrate.profiles.get(id) : null;
  }

  async function batchRun() {
    if (S.busy || !S.images.length) return;
    S.busy = true;
    const btn = $('batchRun');
    btn.disabled = true;
    const status = $('batchStatus');
    const opts = options();

    for (const a of S.images) {
      status.textContent = t('batchRunOne', { name: a.name });
      await new Promise((r) => setTimeout(r, 8));
      if (!a.cal) {
        const p = activeProfileFor(a);
        if (p) {
          a.cal = { source: 'profile', nmPerPx: p.nmPerPx, label: p.name, profileId: p.id, confidence: 1, layer: 'A' };
        }
      }
      await runOne(a, opts);
    }
    btn.disabled = false;
    S.busy = false;
    status.textContent = t('batchDone', { n: S.images.length });
    const a = A();
    if (a && a.result) {
      $('results').hidden = false;
      redraw();
      renderResults();
    }
    renderBatch();
    renderCompare();
  }

  // -------------------------------------------------------------- results

  function currentDiameters(a) {
    const k = nmPerPxOf(a) || 1;
    // a particle under the pixel floor is not measured, so it is not counted
    return a.result.objects.filter((o) => !o.belowFloor).map((o) => o.dEqPx * k);
  }

  function shapeStats(a) {
    const objs = a.result.objects.filter((o) => !o.belowFloor);
    const k = nmPerPxOf(a);
    return {
      feretMax: meanOf(objs.map((o) => o.feretPx * (k || 1))),
      feretMin: meanOf(objs.map((o) => o.minFeretPx * (k || 1))),
      aspect: meanOf(objs.map((o) => o.aspectRatio)),
      sphericity: meanOf(objs.map((o) => o.sphericity)),
      roundness: meanOf(objs.map((o) => o.roundness)),
    };
  }

  function renderResults() {
    const a = A();
    if (!a || !a.result) return;
    const k = nmPerPxOf(a);
    const d = currentDiameters(a);
    const st = describe(d);
    const refusal = a.result.info && a.result.info.refusal;
    renderRefusal(a, refusal);
    $('results').classList.toggle('refused', !!refusal);
    if (refusal) {
      // no number is reported: the refusal says why, the tiles stay empty
      $('resSummary').textContent = a.w + '×' + a.h + ' px · ' + a.ms + ' ' + t('ms') + ' · ' + t('refusedTag');
      ['tMean','tSd','tCv','tPdi','tN','tD10','tD50','tD90','tFeret','tFeretMin','tAspect','tSpher','tRange']
        .forEach((id) => { const e = $(id); if (e) e.innerHTML = '—'; });
      drawHistogram([], null, k);
      $('tbl').querySelector('tbody').innerHTML = '';
      const csvBtn = $('csv'); if (csvBtn) csvBtn.disabled = true;
      const repBtn = $('report'); if (repBtn) repBtn.disabled = true;
      return;
    }
    const csvBtn = $('csv'); if (csvBtn) csvBtn.disabled = false;
    const repBtn = $('report'); if (repBtn) repBtn.disabled = false;
    if (!st) {
      // detection found nothing: say so instead of leaving stale numbers
      $('resSummary').textContent = t('nNone');
      $('notes').innerHTML = '';
      ['tMean','tSd','tCv','tPdi','tN','tD10','tD50','tD90','tFeret','tFeretMin','tAspect','tSpher','tRange']
        .forEach((id) => { const e = $(id); if (e) e.textContent = '—'; });
      $('tbl').querySelector('tbody').innerHTML = '';
      return;
    }
    const sh = shapeStats(a);
    const unit = k ? 'nm' : 'px';
    const dec = k ? 2 : 1;

    $('resSummary').textContent =
      st.n + ' · ' + a.w + '×' + a.h + ' px · ' + a.ms + ' ' + t('ms') +
      (k ? '' : ' · ' + t('noCalText'));

    $('tMean').innerHTML = fmt(st.mean, dec) + '<small>' + unit + '</small>';
    $('tSd').innerHTML = fmt(st.sd, dec) + '<small>' + unit + '</small>';
    $('tCv').textContent = (st.cv * 100).toFixed(1) + '%';
    $('tPdi').textContent = st.pdi.toFixed(3);
    $('tN').textContent = st.n;
    $('tD10').innerHTML = fmt(st.d10, dec) + '<small>' + unit + '</small>';
    $('tD50').innerHTML = fmt(st.d50, dec) + '<small>' + unit + '</small>';
    $('tD90').innerHTML = fmt(st.d90, dec) + '<small>' + unit + '</small>';
    $('tFeret').innerHTML = fmt(sh.feretMax, dec) + '<small>' + unit + '</small>';
    $('tFeretMin').innerHTML = fmt(sh.feretMin, dec) + '<small>' + unit + '</small>';
    $('tAspect').textContent = fmt(sh.aspect, 3);
    $('tSpher').textContent = fmt(sh.sphericity, 3);
    $('tRange').textContent = fmt(st.min, dec) + ' – ' + fmt(st.max, dec);
    $('tRange').setAttribute('dir', 'ltr');

    drawHistogram(d, st, k);
    fillTable(a, k);
    renderNotes(a, st, k);
  }

  /** The refusal panel: what stopped the number, in plain words. */
  function renderRefusal(a, refusal) {
    const box = $('refusal');
    if (!box) return;
    if (!refusal) { box.hidden = true; return; }
    const info = a.result.info;
    box.hidden = false;
    $('refuseTitle').textContent = refusal.code === 'aggregate' ? t('refuseAggTitle') : t('refuseLowTitle');
    let txt;
    if (refusal.code === 'aggregate') {
      const m = (refusal.metrics || info.aggregate || {});
      txt = t('refuseAggTxt', {
        share: Math.round((m.clusterAreaFrac || 0) * 100),
        got: m.gotPieces || 0,
        exp: m.expPieces || 0,
      });
      if ((refusal.reasons || []).indexOf('no-isolated') >= 0) txt += ' ' + t('refuseNoIsolatedTxt');
    } else {
      txt = t('refuseLowTxt', {
        px: (refusal.medianPx || 0).toFixed(1),
        below: Math.round((refusal.shareBelow || 0) * 100),
        lim: refusal.floor || 12,
      });
    }
    $('refuseTxt').textContent = txt;
  }

  function renderNotes(a, st, k) {
    const box = $('notes');
    box.innerHTML = '';
    const add = (cls, title, text) => {
      const n = el('div', 'note' + (cls ? ' ' + cls : ''));
      n.innerHTML = '<b></b><span></span>';
      n.querySelector('b').textContent = title;
      n.querySelector('span').textContent = text;
      box.appendChild(n);
    };
    const info = a.result.info;
    if (!k) add('bad', t('noCalNote'), t('noCalText'));
    if (info.maskAreaFrac > 0.45) add('', t('nDense'), t('nDenseTxt'));
    const rej = info.rejected || {};
    if ((rej.round || 0) > Math.max(8, st.n * 0.6)) add('', t('nRejected'), t('nRejectedTxt', { n: rej.round }));
    if (st.n < 30) add('', t('nSmall'), t('nSmallTxt', { n: st.n }));
    if (st.mean && st.sd / st.mean > 0.45) add('', t('nWide'), t('nWideTxt'));
    if (info.pieces > 0) add('', t('nSplit'), t('nSplitTxt', { n: info.pieces }));
    if (info.nBelowFloor > 0) {
      add('bad', t('nBelowFloor'), t('nBelowFloorTxt', {
        n: info.nBelowFloor,
        lim: info.lowResPx || 12,
      }));
    }
  }

  function fillTable(a, k) {
    const tb = $('tbl').querySelector('tbody');
    const objs = a.result.objects.slice().sort((x, y) => y.dEqPx - x.dEqPx).slice(0, 400);
    tb.innerHTML = objs.map((o, i) =>
      '<tr><td>' + (i + 1) + '</td><td>' + o.cx.toFixed(0) + '</td><td>' + o.cy.toFixed(0) +
      '</td><td>' + (o.dEqPx * (k || 1)).toFixed(k ? 2 : 1) +
      '</td><td>' + (o.feretPx * (k || 1)).toFixed(k ? 2 : 1) +
      '</td><td>' + (o.minFeretPx * (k || 1)).toFixed(k ? 2 : 1) +
      '</td><td>' + o.aspectRatio.toFixed(3) +
      '</td><td>' + o.sphericity.toFixed(3) +
      '</td><td>' + o.roundness.toFixed(2) + '</td><td>' + o.area + '</td></tr>').join('');
  }

  // ------------------------------------------------------------ histogram

  function drawHistogram(values, st, k) {
    const cv = $('hist');
    const dpr = window.devicePixelRatio || 1;
    const rect = cv.getBoundingClientRect();
    const W = Math.max(320, rect.width || 700);
    const H = Math.max(150, rect.height || 190);
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.direction = 'ltr';
    ctx.clearRect(0, 0, W, H);
    if (!values.length) return;

    const nb = Math.min(18, Math.max(7, Math.round(Math.sqrt(values.length))));
    const lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
    const span = hi > lo ? hi - lo : Math.max(1e-6, lo * 0.1);
    const x0 = lo - span * 0.04, x1 = hi + span * 0.04;
    const bins = new Array(nb).fill(0);
    const bw = (x1 - x0) / nb;
    for (const v of values) {
      let b = Math.floor((v - x0) / bw);
      if (b < 0) b = 0;
      if (b >= nb) b = nb - 1;
      bins[b]++;
    }
    const fit = [];
    if (st && st.sigma > 0) {
      for (let i = 0; i < nb; i++) {
        const a0 = x0 + i * bw, a1 = a0 + bw;
        const p = normCdf((Math.log(Math.max(1e-9, a1)) - st.mu) / st.sigma) -
                  normCdf((Math.log(Math.max(1e-9, a0)) - st.mu) / st.sigma);
        fit.push(p * st.n);
      }
    }
    let curveMax = 0;
    if (st && st.sigma > 0) {
      for (let i = 0; i <= 120; i++) {
        const v = x0 + ((x1 - x0) * i) / 120;
        const z = (Math.log(Math.max(1e-9, v)) - st.mu) / st.sigma;
        const dens = Math.exp(-0.5 * z * z) / (v * st.sigma * Math.sqrt(2 * Math.PI));
        curveMax = Math.max(curveMax, dens * bw * st.n);
      }
    }
    const maxC = Math.max(Math.max.apply(null, bins), fit.length ? Math.max.apply(null, fit) : 0, curveMax) * 1.06;

    const padL = 34, padR = 8, padT = 10, padB = 24;
    const pw = W - padL - padR, ph = H - padT - padB;
    const css = getComputedStyle(document.documentElement);
    const cLine = css.getPropertyValue('--line').trim() || 'rgba(255,255,255,.1)';
    const cDim = css.getPropertyValue('--dim').trim() || '#6b7180';
    const cAcc = css.getPropertyValue('--accent').trim() || '#7fe0c4';
    const cWarn = css.getPropertyValue('--warn').trim() || '#ffd166';

    ctx.strokeStyle = cLine;
    ctx.fillStyle = cDim;
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.lineWidth = 1;
    ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const y = padT + ph * (i / 4);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.fillText(String(Math.round(maxC * (1 - i / 4))), padL - 5, y + 3);
    }

    const cw = pw / nb;
    ctx.fillStyle = cAcc;
    ctx.globalAlpha = 0.72;
    bins.forEach((c, i) => {
      const hh = (c / maxC) * ph;
      ctx.fillRect(padL + i * cw + 1, padT + ph - hh, Math.max(1, cw - 2), hh);
    });
    ctx.globalAlpha = 1;

    if (st && st.sigma > 0) {
      ctx.strokeStyle = cWarn;
      ctx.lineWidth = 2;
      ctx.beginPath();
      const N = 96;
      for (let i = 0; i <= N; i++) {
        const v = x0 + ((x1 - x0) * i) / N;
        const z = (Math.log(Math.max(1e-9, v)) - st.mu) / st.sigma;
        const dens = Math.exp(-0.5 * z * z) / (v * st.sigma * Math.sqrt(2 * Math.PI));
        const perBin = dens * bw * st.n;
        const y = padT + ph - Math.min(1.05, perBin / maxC) * ph;
        const x = padL + ((v - x0) / (x1 - x0)) * pw;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    if (st && st.mean >= x0 && st.mean <= x1) {
      const mx = padL + ((st.mean - x0) / (x1 - x0)) * pw;
      ctx.strokeStyle = cDim;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(mx, padT); ctx.lineTo(mx, padT + ph); ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = cDim;
    const ticks = 5;
    for (let i = 0; i < ticks; i++) {
      const v = x0 + ((x1 - x0) * i) / (ticks - 1);
      const x = padL + (pw * i) / (ticks - 1);
      ctx.textAlign = i === 0 ? 'left' : i === ticks - 1 ? 'right' : 'center';
      ctx.fillText(v.toFixed(hi - lo < 10 ? 1 : 0), x, H - 7);
    }
  }

  // ---------------------------------------------------------------- batch

  function renderBatch() {
    const tbl = $('batchTbl');
    if (!tbl) return;
    const tb = tbl.querySelector('tbody');
    tb.innerHTML = '';
    const anyResult = S.images.some((a) => a.result);
    $('batchEmpty').hidden = anyResult || S.images.length < 2;
    S.images.forEach((a) => {
      const k = nmPerPxOf(a);
      const st = a.result ? describe(currentDiameters(a)) : null;
      const sh = a.result ? shapeStats(a) : null;
      const tr = document.createElement('tr');
      const cells = [
        a.name,
        st ? st.n : '—',
        st && k ? st.mean.toFixed(2) : '—',
        st && k ? st.sd.toFixed(2) : '—',
        st ? (st.cv * 100).toFixed(1) + '%' : '—',
        st && k ? st.d50.toFixed(2) : '—',
        sh && k ? sh.feretMax.toFixed(2) : '—',
        sh ? sh.sphericity.toFixed(3) : '—',
        k ? a.cal.source : t('batchNoCal'),
        !a.result ? '—' : (k ? t('batchOk') : t('batchNoCal')),
      ];
      cells.forEach((c, i) => {
        const td = document.createElement('td');
        td.textContent = c;
        if (i === 0) td.className = 'namecell';
        if ((i === 8 || i === 9) && a.result && !k) td.className = 'badcell';
        tr.appendChild(td);
      });
      tr.addEventListener('click', () => setActive(a.id));
      tb.appendChild(tr);
    });
  }

  function exportBatchCsv() {
    const rows = ['image,index,cx_px,cy_px,area_px,perimeter_px,d_eq_px,feret_max_px,feret_min_px,sphericity,aspect_ratio,roundness,solidity,d_nm,feret_max_nm,feret_min_nm,calibration,was_split,below_floor'];
    let count = 0;
    S.images.forEach((a) => {
      if (!a.result) return;
      const k = nmPerPxOf(a);
      const src = a.cal ? a.cal.source : '';
      a.result.objects.forEach((o, i) => {
        rows.push([
          '"' + String(a.name).replace(/"/g, '""') + '"', i + 1, o.cx.toFixed(1), o.cy.toFixed(1),
          o.area, o.perimeter, o.dEqPx.toFixed(2), o.feretPx.toFixed(2), o.minFeretPx.toFixed(2),
          o.sphericity.toFixed(4), o.aspectRatio.toFixed(4), o.roundness.toFixed(3), o.solidity.toFixed(3),
          k ? (o.dEqPx * k).toFixed(3) : '', k ? (o.feretPx * k).toFixed(3) : '', k ? (o.minFeretPx * k).toFixed(3) : '',
          src, o.wasSplit ? 1 : 0, o.belowFloor ? 1 : 0,
        ].join(','));
        count++;
      });
    });
    if (!count) { alert(t('batchEmpty')); return; }
    downloadBlob(rows.join('\n'), 'nanosizer-batch.csv');
  }

  // ----------------------------------------------------------- comparison

  function renderCompare() {
    const box = $('cmp');
    if (!box) return;
    box.innerHTML = '';
    $('compare').hidden = S.images.length < 2;
    $('cmpEmpty').hidden = S.images.some((a) => a.result);
    S.images.slice(0, 4).forEach((a) => {
      const k = nmPerPxOf(a);
      const st = a.result ? describe(currentDiameters(a)) : null;
      const c = el('div', 'cmpcard' + (a.id === S.active ? ' on' : ''));
      c.innerHTML =
        '<img src="' + a.thumb + '" alt="">' +
        '<div class="cmpbody"><h4></h4>' +
        '<div class="cmprow"><span>' + t('cmpN') + '</span><b>' + (st ? st.n : '—') + '</b></div>' +
        '<div class="cmprow"><span>' + t('cmpMean') + '</span><b>' + (st && k ? st.mean.toFixed(2) : '—') + '</b></div>' +
        '<div class="cmprow"><span>' + t('cmpSd') + '</span><b>' + (st && k ? st.sd.toFixed(2) : '—') + '</b></div>' +
        '<div class="cmprow"><span>' + t('cmpCv') + '</span><b>' + (st ? (st.cv * 100).toFixed(1) + '%' : '—') + '</b></div>' +
        '<div class="cmprow"><span>' + t('cmpPdi') + '</span><b>' + (st ? st.pdi.toFixed(3) : '—') + '</b></div>' +
        '<div class="cmpactions"><button class="mini2" type="button"></button></div></div>';
      c.querySelector('h4').textContent = a.name;
      const b = c.querySelector('button');
      b.textContent = t('cmpSet');
      b.addEventListener('click', () => setActive(a.id));
      box.appendChild(c);
    });
  }

  // ------------------------------------------------------------- agreement

  function renderBA() {
    const stats = $('baStats');
    const cv = $('baPlot');
    if (!stats || !cv) return;
    stats.innerHTML = '';
    const st = S.ba;
    if (!st || !st.ok) {
      NSAgree.draw(cv, null, { emptyText: t('baNeedPairs') });
      return;
    }
    const cell = (label, value, cls) => {
      const d = el('div', 'bacell' + (cls ? ' ' + cls : ''));
      d.innerHTML = '<span></span><b></b>';
      d.querySelector('span').textContent = label;
      const bb = d.querySelector('b');
      bb.textContent = value;
      bb.setAttribute('dir', 'ltr');
      stats.appendChild(d);
    };
    cell(t('baN'), String(st.n));
    cell(t('baBias'), st.bias.toFixed(2) + ' nm', 'key');
    cell(t('baSd'), st.sd.toFixed(2) + ' nm');
    cell(t('baLoa'), st.loa[0].toFixed(2) + ' … ' + st.loa[1].toFixed(2) + ' nm');
    cell(t('baWithin'), st.within + ' / ' + st.n + ' · ' + st.pctWithin.toFixed(1) + '%');
    cell(t('baSlope'), st.slope.toFixed(3) + (st.n > 2 ? ' ± ' + (1.96 * st.slopeSe).toFixed(3) : ''));
    if (st.pctBias != null) cell(t('baPct'), st.pctBias.toFixed(1) + ' ± ' + st.pctSd.toFixed(1) + ' %');
    NSAgree.draw(cv, st, {});
  }

  function loadBAText(text, label) {
    const parsed = NSAgree.parsePairs(text);
    const status = $('baStatus');
    if (parsed.pairs.length < 2) {
      status.textContent = t('baError');
      S.ba = null;
      renderBA();
      return;
    }
    S.ba = NSAgree.analyse(parsed.pairs);
    S.baLabel = label || '';
    status.textContent = t('baLoaded', { n: parsed.pairs.length, skipped: parsed.skipped }) +
      (label ? ' · ' + label : '');
    renderBA();
  }

  function demoBA() {
    const v = window.NSVALID || {};
    const pairs = v.demoPairs || [];
    if (!pairs.length) { $('baStatus').textContent = t('baError'); return; }
    const text = 'tool,manual\n' + pairs.map((p) => p[0].toFixed(2) + ',' + p[1].toFixed(2)).join('\n');
    loadBAText(text, t('baDemoNote'));
  }

  // ------------------------------------------------------------------ csv

  function exportCsv() {
    const a = A();
    if (!a || !a.result) return;
    const k = nmPerPxOf(a);
    const lines = ['index,cx_px,cy_px,area_px,perimeter_px,d_eq_px,feret_max_px,feret_min_px,sphericity,aspect_ratio,roundness,solidity,d_nm,feret_max_nm,feret_min_nm,calibration,was_split,below_floor'];
    a.result.objects.forEach((o, i) => {
      lines.push([
        i + 1, o.cx.toFixed(1), o.cy.toFixed(1), o.area, o.perimeter,
        o.dEqPx.toFixed(2), o.feretPx.toFixed(2), o.minFeretPx.toFixed(2),
        o.sphericity.toFixed(4), o.aspectRatio.toFixed(4), o.roundness.toFixed(3), o.solidity.toFixed(3),
        k ? (o.dEqPx * k).toFixed(3) : '', k ? (o.feretPx * k).toFixed(3) : '', k ? (o.minFeretPx * k).toFixed(3) : '',
        a.cal ? a.cal.source : '', o.wasSplit ? 1 : 0, o.belowFloor ? 1 : 0,
      ].join(','));
    });
    downloadBlob(lines.join('\n'), 'nanosizer-' + (a.name.replace(/\.[^.]+$/, '') || 'particles') + '.csv');
  }

  // --------------------------------------------------------------- report

  function fillReportSheet() {
    const a = A();
    if (!a || !a.result) return false;
    const k = nmPerPxOf(a) || 1;
    const d = currentDiameters(a);
    const st = describe(d);
    const sh = shapeStats(a);
    const sheet = $('reportSheet');
    const imgUrl = $('view').toDataURL('image/jpeg', 0.9);
    const histUrl = $('hist').toDataURL('image/png');
    const rows = [
      [t('count'), st.n],
      [t('mean'), st.mean.toFixed(2) + ' nm'],
      [t('sd'), st.sd.toFixed(2) + ' nm'],
      [t('cv'), (st.cv * 100).toFixed(1) + ' %'],
      [t('pdi'), st.pdi.toFixed(3)],
      [t('d10'), st.d10.toFixed(2) + ' nm'],
      [t('d50'), st.d50.toFixed(2) + ' nm'],
      [t('d90'), st.d90.toFixed(2) + ' nm'],
      [t('range'), st.min.toFixed(1) + ' – ' + st.max.toFixed(1) + ' nm'],
    ];
    const shapeRows = [
      [t('feret'), sh.feretMax.toFixed(2) + ' nm'],
      [t('feretMin'), sh.feretMin.toFixed(2) + ' nm'],
      [t('aspect'), sh.aspect.toFixed(3)],
      [t('sphericity'), sh.sphericity.toFixed(3)],
      [t('roundness'), sh.roundness.toFixed(3)],
    ];
    const cal = a.cal
      ? calSourceText(a.cal) + ' · ' + (nmPerPxOf(a) || 0).toFixed(4) + ' nm/px' +
        (a.bar ? ' · ' + barPxOf(a).toFixed(1) + ' px' : '')
      : '—';
    const o = a.opts || options();
    const params = [
      ['method', o.method], ['bg', o.bgMethod], ['polarity', o.polarity],
      ['preblur', o.preblur], ['minArea', o.minAreaPx + ' px²'],
      ['minRound', o.minRound], ['split', o.split ? 'on' : 'off'],
    ].map((p) => p[0] + ': ' + p[1]).join(' · ');

    sheet.innerHTML =
      '<h1>' + t('repTitle') + '</h1>' +
      '<div class="meta">' + t('repTool') + ' · ' + t('repDate') + ': ' + new Date().toLocaleString() + ' · ' + a.name + '</div>' +
      '<div class="cols"><div><h2>' + t('repImage') + '</h2><img src="' + imgUrl + '"></div>' +
      '<div><h2>' + t('repStats') + '</h2><div class="kpis">' +
      '<div class="kpi"><b>' + st.mean.toFixed(2) + '</b><span>' + t('mean') + ' (nm)</span></div>' +
      '<div class="kpi"><b>' + st.sd.toFixed(2) + '</b><span>' + t('sd') + ' (nm)</span></div>' +
      '<div class="kpi"><b>' + st.n + '</b><span>' + t('count') + '</span></div>' +
      '</div>' +
      '<table>' + rows.map((r) => '<tr><th>' + r[0] + '</th><td>' + r[1] + '</td></tr>').join('') + '</table>' +
      '<h2>' + t('repShape') + '</h2><table>' + shapeRows.map((r) => '<tr><th>' + r[0] + '</th><td>' + r[1] + '</td></tr>').join('') + '</table>' +
      '<h2>' + t('repCal') + '</h2><div class="note">' + cal + '</div>' +
      '<h2>' + t('repParams') + '</h2><div class="note">' + params + '</div>' +
      '</div></div>' +
      '<h2>' + t('repDist') + '</h2><img src="' + histUrl + '" style="width:100%">' +
      '<div class="note">' + t('repNote') + '</div>' +
      '<div class="credit">' + t('repCredit') + '</div>';
    return true;
  }

  function buildReport() {
    if (fillReportSheet()) window.print();
  }

  // ------------------------------------------------------------ Nano Atlas

  function openAtlas() {
    const a = A();
    const k = nmPerPxOf(a);
    if (!a || !a.result || !k) { alert(t('needCal')); return; }
    const st = describe(currentDiameters(a));
    const d = Math.min(100, Math.max(1, +st.mean.toFixed(1)));
    const url = 'https://henosci01-lang.github.io/nanoatlas/?d=' + d + '&m=' + $('material').value + '&lang=' + (NSI18n.lang === 'en' ? 'en' : 'ar');
    window.open(url, '_blank', 'noopener');
  }

  // ---------------------------------------------------------------- theme

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
    try { localStorage.setItem('nanosizer.theme', theme); } catch (e) { /* ignore */ }
    const btn = $('themeBtn');
    if (btn) btn.setAttribute('aria-label', theme === 'light' ? t('themeBtnDark') : t('themeBtn'));
    const a = A();
    if (a && a.result) { renderResults(); }
    if (S.ba) renderBA();
  }

  // ------------------------------------------------------------ validation

  // numbers are printed exactly as the report prints them: two decimals, a
  // signed bias, and the unit where the report carries one
  function fx(v, d) { return (v >= 0 ? '+' : '\u2212') + Math.abs(v).toFixed(d == null ? 2 : d); }
  function fd(v, d) { return Number(v).toFixed(d == null ? 2 : d); }

  function fillValidation() {
    const v = window.NSVALID;
    if (!v) return;
    const setRows = (tableId, rows) => {
      const tb = document.getElementById(tableId).querySelector('tbody');
      tb.innerHTML = rows.map((r) => '<tr class="' + (r.cls || '') + '">' +
        r.cells.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('');
    };
    if (v.size) {
      setRows('validTbl', v.size.map((r) => ({
        cls: r.bad ? 'bad' : '',
        cells: [r.case, r.truth, r.found, fx(r.bias) + ' nm', fd(r.rmse), fd(r.meanMeas) + ' \u2192 ' + fd(r.meanTrue)],
      })));
    }
    if (v.sizeDefault) {
      setRows('defaultBgTbl', v.sizeDefault.map((r) => ({
        cls: r.bad ? 'bad' : '',
        cells: [r.case, r.found, fx(r.bias) + ' nm', fd(r.rmse), fd(r.meanMeas)],
      })));
    }
    if (v.clumps) {
      setRows('clumpTbl', v.clumps.map((r) => ({
        cls: r.onFound < r.truth ? 'bad' : '',
        cells: [r.case, r.truth, r.onFound, r.offFound, r.pieces, fx(r.onBias) + ' nm'],
      })));
    }
    if (v.aggregated) {
      setRows('aggTbl', v.aggregated.map((r) => ({
        cls: r.refused ? 'bad' : '',
        cells: [r.case, r.truth, r.foundBefore == null ? '\u2014' : r.foundBefore, r.found,
          fd(r.meanMeas) + ' nm', r.refused ? t('vAggRefused') : t('vAggMeasured')],
      })));
    }
    if (v.lowres) {
      setRows('lowResTbl', v.lowres.map((r) => ({
        cls: r.refusal ? 'bad' : '',
        cells: [r.case, fd(r.medianPx, 1) + ' px', r.found, fx(r.bias) + ' nm', fd(r.rmse),
          r.refusal ? t('vAggRefused') : t('vAggMeasured')],
      })));
    }
    if (v.real) {
      setRows('realTbl', v.real.map((r) => ({
        cells: [r.image, r.cal, r.published, r.measured, r.diff],
      })));
    }
    if (v.ocr) {
      const k = $('ocrKpis');
      const pct = (n) => (v.ocr.total ? ((100 * n) / v.ocr.total).toFixed(0) + '%' : '—');
      k.innerHTML =
        '<div class="kpi"><b>' + pct(v.ocr.exact) + '</b><span>' + t('vOcrExact') + ' · ' + v.ocr.exact + '/' + v.ocr.total + '</span></div>' +
        '<div class="kpi"><b>' + pct(v.ocr.rejected) + '</b><span>' + t('vOcrRejected') + ' · ' + v.ocr.rejected + '</span></div>' +
        '<div class="kpi"><b>' + v.ocr.wrongAccepted + '</b><span>' + t('vOcrWrong') + '</span></div>';
      setRows('ocrTbl', v.ocr.rows.map((r) => ({
        cls: r.status === 'wrong' ? 'bad' : '',
        cells: [r.case, r.read, r.status === 'exact' ? '✓' : '—', r.status === 'rejected' ? '✓' : '—', r.status === 'wrong' ? '✓' : '—'],
      })));
    }
    if (v.overlap) {
      setRows('overlapTbl', v.overlap.map((r) => ({
        cls: r.onFound < r.truth ? 'bad' : '',
        cells: [fd(r.sep, 1) + ' \u00d7', r.truth, r.offFound, r.onFound,
          r.onRefusal ? t('vOverlapRefused') : (r.onFound >= r.truth ? t('vAggMeasured')
            : (r.onFound === 0 ? t('vOverlapNone') : t('vOverlapPartial')))],
      })));
    }
    if (v.clahe) {
      setRows('claheTbl', v.clahe.map((r) => ({
        cls: r.onFound < r.offFound ? 'bad' : '',
        cells: [r.case, fx(r.offBias), r.onFound ? fx(r.onBias) : '\u2014',
          fd(r.offRmse), r.onFound ? fd(r.onRmse) : '\u2014', r.onFound],
      })));
    }
    if (v.bgModel) {
      const q = {};
      (v.denseBg || []).forEach((d) => { q[d.case] = d.quartFound; });
      setRows('denseTbl', v.bgModel.map((r) => ({
        cells: [r.case, r.truth, q[r.case] === undefined ? '\u2014' : q[r.case],
          r.bilFound, r.surfFound, fd(r.bilRmse) + ' \u2192 ' + fd(r.surfRmse)],
      })));
    }
    if (v.bar) {
      const k2 = $('barKpis');
      const sum = v.barSummary || {};
      if (k2) {
        const pub = v.bar.filter((r) => r.set && r.set.indexOf('published') === 0);
        const found = pub.filter((r) => r.barFound).length;
        const read = pub.filter((r) => r.labelRead).length;
        k2.innerHTML =
          '<div class="kpi"><b>' + found + '/' + pub.length + '</b><span>' + t('vBarFound') + '</span></div>' +
          '<div class="kpi"><b>' + read + '/' + pub.length + '</b><span>' + t('vBarRead') + '</span></div>' +
          '<div class="kpi"><b>' + (v.ocr ? v.ocr.exact + '/' + v.ocr.total : '\u2014') + '</b><span>' + t('vOcrExact') + '</span></div>';
      }
      setRows('barTbl', v.bar.map((r) => ({
        cls: r.barFound ? '' : 'bad',
        cells: [r.image, r.set, r.barFound ? '\u2713' : '\u2014', r.labelRead ? '\u2713' : '\u2014'],
      })));
    }
    if (v.illum) {
      setRows('illumTbl', v.illum.map((r) => ({
        cells: [r.method, r.found + ' (' + r.matched + ')', fx(r.bias), fd(r.rmse)],
      })));
    }
    if (v.shape) {
      setRows('shapeTbl', v.shape.map((r) => ({
        cells: [r.aspectTrue, fd(r.aspectMeas, 3), fd(r.sphericity, 3), r.n],
      })));
    }
    if (v.agree) {
      setRows('agreeTbl', [{
        cells: [v.agree.n, fx(v.agree.bias), fd(v.agree.sd),
          '\u2212' + fd(Math.abs(v.agree.loa[0])) + ' \u2026 +' + fd(v.agree.loa[1]),
          v.agree.within + '%', fd(v.agree.slope, 3)],
      }]);
    }
  }

  // ----------------------------------------------------------------- init

  function init() {
    NSI18n.init();

    let theme = 'dark';
    try { theme = localStorage.getItem('nanosizer.theme') || 'dark'; } catch (e) { /* ignore */ }
    applyTheme(theme);

    // upload
    const drop = $('drop');
    const file = $('file');
    drop.addEventListener('click', () => file.click());
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') file.click(); });
    file.addEventListener('change', async () => {
      const files = Array.from(file.files || []);
      for (const f of files) await loadFile(f);
      file.value = '';
    });
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault(); drop.classList.add('over');
    }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault(); drop.classList.remove('over');
    }));
    drop.addEventListener('drop', async (e) => {
      const files = Array.from((e.dataTransfer.files) || []);
      for (const f of files) await loadFile(f);
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!S.images.length && e.dataTransfer.files && e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
    });

    attachPointer();

    $('run').addEventListener('click', run);
    $('runAll').addEventListener('click', batchRun);
    $('batchRun').addEventListener('click', batchRun);
    $('batchCsv').addEventListener('click', exportBatchCsv);
    $('csv').addEventListener('click', exportCsv);
    $('report').addEventListener('click', buildReport);
    $('atlas').addEventListener('click', openAtlas);
    $('autoCal').addEventListener('click', autoCalibrate);
    $('profUse').addEventListener('click', useProfile);
    $('profSave').addEventListener('click', saveProfile);
    $('profDel').addEventListener('click', deleteProfile);
    $('profAct').addEventListener('click', () => {
      const id = $('profSel').value;
      NSCalibrate.profiles.setActive(id || null);
      renderProfiles();
    });
    $('profSel').addEventListener('change', () => { /* applied with the button */ });

    $('redraw').addEventListener('click', () => {
      const a = A();
      if (!a) return;
      a.bar = null;
      a.cal = null;
      $('stageHint').textContent = t('drawHint');
      $('stageHint').classList.remove('hide');
      redraw();
      refreshCalFields();
      if (window.__syncMinDiam) window.__syncMinDiam();
      renderBatch();
    });
    $('barNm').addEventListener('input', () => {
      const a = A();
      if (!a) return;
      a.barNm = parseFloat($('barNm').value) || 0;
      const bp = barPxOf(a);
      if (a.bar && bp > 0 && a.barNm > 0) a.cal = { source: 'manual', nmPerPx: a.barNm / bp, label: '' };
      else if (a.bar) a.cal = null;
      refreshCalFields();
      if (window.__syncMinDiam) window.__syncMinDiam();
      if (a.result) renderResults();
      renderBatch();
    });

    const minDiamIn = $('minDiam');
    if (minDiamIn) {
      const syncMinDiam = () => {
        const v = parseFloat(minDiamIn.value) || 0;
        $('minDiamVal').textContent = v ? v.toFixed(0) : '0';
        const a = A();
        const k = a ? nmPerPxOf(a) : 0;
        $('minDiamNm').textContent = v && k ? '· ' + (v * k).toFixed(1) + ' nm' : '';
      };
      minDiamIn.addEventListener('input', syncMinDiam);
      window.__syncMinDiam = syncMinDiam;
    }

    ['preblur', 'minArea', 'minRound', 'thrOffset'].forEach((id) => {
      const inp = $(id);
      const out = $(id + 'Val');
      inp.addEventListener('input', () => {
        out.textContent = id === 'preblur' ? parseFloat(inp.value).toFixed(1)
          : id === 'thrOffset' ? parseFloat(inp.value).toFixed(3) : inp.value;
      });
    });

    $('baImport').addEventListener('click', () => $('baFile').click());
    $('baFile').addEventListener('change', async () => {
      const f = ($('baFile').files || [])[0];
      if (!f) return;
      try {
        const text = await f.text();
        loadBAText(text, f.name);
      } catch (e) {
        $('baStatus').textContent = t('errCsv');
      }
      $('baFile').value = '';
    });
    $('baDemo').addEventListener('click', demoBA);
    $('baClear').addEventListener('click', () => {
      S.ba = null;
      S.baLabel = '';
      $('baStatus').textContent = '';
      renderBA();
    });

    $('langBtn').addEventListener('click', () => {
      NSI18n.setLang(NSI18n.lang === 'ar' ? 'en' : 'ar');
    });
    $('themeBtn').addEventListener('click', () => {
      const now = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      applyTheme(now);
    });

    document.addEventListener('ns:lang', () => {
      $('langBtn').textContent = t('langBtn');
      const a = A();
      if (a) {
        $('activeName').textContent = a.name;
        if (a.result) { renderResults(); renderCompare(); renderBatch(); }
        refreshCalFields();
      if (window.__syncMinDiam) window.__syncMinDiam();
      }
      if (a && !a.result) $('stageHint').textContent = t('drawHint');
      renderProfiles();
      renderBA();
      fillValidation();
      applyTheme(document.documentElement.getAttribute('data-theme'));
    });

    window.addEventListener('resize', () => {
      const a = A();
      if (a && a.result) renderResults();
      if (S.ba) renderBA();
    });

    fillValidation();
    renderProfiles();
    renderBA();
    $('langBtn').textContent = t('langBtn');

    // PWA: install prompt + offline cache
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      S.install = e;
      const b = $('installBtn');
      if (b) { b.hidden = false; b.title = t('installHint'); }
    });
    const ib = $('installBtn');
    if (ib) ib.addEventListener('click', async () => {
      if (!S.install) return;
      S.install.prompt();
      try { await S.install.userChoice; } catch (e) { /* ignore */ }
      S.install = null;
      ib.hidden = true;
    });
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !/nosw/.test(location.search)) {
      navigator.serviceWorker.register('sw.js').catch(() => { /* offline cache is optional */ });
    }
  }

  // --------------------------------------------------------- harness API

  function summaryOf(a) {
    if (!a || !a.result) return null;
    const k = nmPerPxOf(a);
    const st = describe(currentDiameters(a));
    const sh = shapeStats(a);
    return {
      name: a.name, n: st.n, mean: st.mean, sd: st.sd, cv: st.cv, d50: st.d50,
      feretMax: sh.feretMax, feretMin: sh.feretMin, aspect: sh.aspect,
      sphericity: sh.sphericity, cal: a.cal, nmPerPx: k, ms: a.ms,
      meta: a.meta, barPx: barPxOf(a), ms_px: a.ms,
    };
  }

  window.NanoSizer = {
    loadFile,
    setLang: (l) => NSI18n.setLang(l),
    setTheme: (th) => applyTheme(th),
    setBar: (x1, y1, x2, y2, nm) => {
      const a = A();
      if (!a) return;
      a.bar = { x1, y1, x2, y2 };
      $('barNm').value = nm;
      a.barNm = nm;
      a.cal = { source: 'manual', nmPerPx: nm / Math.hypot(x2 - x1, y2 - y1), label: '' };
      redraw();
      refreshCalFields();
      if (window.__syncMinDiam) window.__syncMinDiam();
      if (a.result) renderResults();
    },
    setOptions: (o) => {
      if (o.method) $('method').value = o.method;
      if (o.bgMethod) $('bgMethod').value = o.bgMethod;
      if (o.polarity) $('polarity').value = o.polarity;
      if (o.preblur != null) { $('preblur').value = o.preblur; $('preblurVal').textContent = (+o.preblur).toFixed(1); }
      if (o.minAreaPx != null) { $('minArea').value = o.minAreaPx; $('minAreaVal').textContent = o.minAreaPx; }
      if (o.minRound != null) { $('minRound').value = o.minRound; $('minRoundVal').textContent = (+o.minRound).toFixed(2); }
      if (o.thresholdOffset != null) { $('thrOffset').value = o.thresholdOffset; $('thrOffsetVal').textContent = (+o.thresholdOffset).toFixed(3); }
      if (o.split != null) $('split').checked = !!o.split;
      if (o.excludeBorder != null) $('excludeBorder').checked = !!o.excludeBorder;
      if (o.aggGuard != null) $('aggOverride').checked = !o.aggGuard;
    },
    run: () => new Promise((resolve) => {
      const a = A();
      if (!a) { resolve(null); return; }
      runOne(a).then((ok) => {
        if (!ok) { resolve(null); return; }
        try {
          $('results').hidden = false;
          redraw();
          renderResults();
          renderCompare();
          renderBatch();
        } catch (err) { /* never leave the caller waiting */ }
        resolve(summaryOf(a));
      }).catch(() => resolve(null));
    }),
    runAll: () => batchRun(),
    autoCalibrate: () => new Promise((resolve) => {
      const a = A();
      if (!a) { resolve(null); return; }
      autoCalibrate();
      setTimeout(() => resolve({ cal: a.cal, meta: a.meta }), 900);
    }),
    applyCal: (c) => applyCal(c),
    setActive: (id) => setActive(id),
    profiles: () => NSCalibrate.profiles,
    summary: () => summaryOf(A()),
    summaries: () => S.images.map(summaryOf),
    state: S,
    ba: (text) => { loadBAText(text, 'api'); return S.ba; },
    demoBA,
    report: buildReport,
    fillReportSheet,
    renderCal: (res) => renderCalSuggestions(res),
    setBA: (pairs) => {
      S.ba = NSAgree.analyse(pairs.map((p) => ({ tool: p[0], manual: p[1] })));
      renderBA();
      return S.ba;
    },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
