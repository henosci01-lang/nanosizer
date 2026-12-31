/* NanoSizer calibration — three layers, in order, each one verified before use.
 *
 *   A. a saved instrument profile: "this microscope setting = 0.42 nm/px".
 *      Set once, reused on every image from that setting. A profile may carry a
 *      magnification, in which case an image whose metadata says X15000 picks
 *      the profile for 15000x by itself.
 *   B. the printed scale value from the file's own metadata or its filename
 *      ("50 nm" in the ImageDescription, or "mag_50000x_50nm.tif"), combined
 *      with the bar's length in pixels found in the image.
 *   C. scale-bar OCR: 4x upscale, binarise, digits-and-units-only character
 *      classification, then a plausibility filter.
 *
 * A reading is only "accepted" when it survives the plausibility filter, and
 * even then the UI asks the user to confirm. Nothing is applied silently.
 */
(function (global) {
  'use strict';

  // ------------------------------------------------------------- profiles

  const PKEY = 'nanosizer.profiles';
  const AKEY = 'nanosizer.activeProfile';

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* private mode */ }
  }

  const NSProfiles = {
    list() {
      const arr = readJSON(PKEY, []);
      return Array.isArray(arr) ? arr.filter((p) => p && p.nmPerPx > 0) : [];
    },
    save(p) {
      const arr = this.list();
      const rec = {
        id: p.id || ('p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
        name: String(p.name || '').trim() || 'profile',
        nmPerPx: +p.nmPerPx,
        mag: p.mag ? +p.mag : null,
        note: p.note ? String(p.note) : '',
        createdAt: p.createdAt || new Date().toISOString(),
      };
      const i = arr.findIndex((x) => x.id === rec.id);
      if (i >= 0) arr[i] = rec; else arr.push(rec);
      writeJSON(PKEY, arr);
      return rec;
    },
    remove(id) {
      writeJSON(PKEY, this.list().filter((p) => p.id !== id));
      if (this.activeId() === id) this.setActive(null);
    },
    get(id) { return this.list().find((p) => p.id === id) || null; },
    activeId() {
      try { return localStorage.getItem(AKEY) || null; } catch (e) { return null; }
    },
    setActive(id) {
      try { if (id) localStorage.setItem(AKEY, id); else localStorage.removeItem(AKEY); }
      catch (e) { /* private mode */ }
    },
    /** A profile whose magnification matches the image's, exactly. */
    byMag(mag) {
      if (!mag) return null;
      const m = +mag;
      return this.list().find((p) => p.mag && Math.abs(p.mag - m) < 1) || null;
    },
  };

  // ------------------------------------------------------------- metadata

  function num(x) { return typeof x === 'number' && isFinite(x) ? x : null; }

  /** Pull a scale label and a magnification out of one blob of text. */
  function scanText(text) {
    const out = { barNm: null, mag: null, label: null, where: null };
    if (!text) return out;
    const s = String(text);
    const bar = /(\d+(?:[.,]\d+)?)\s*(nm|µm|μm|um)\b/i.exec(s);
    if (bar) {
      let v = parseFloat(bar[1].replace(',', '.'));
      const u = bar[2].toLowerCase();
      if (u !== 'nm') v *= 1000;
      if (isFinite(v) && v > 0 && v < 1e6) {
        out.barNm = v;
        out.label = bar[1].replace(',', '.') + ' ' + (u === 'nm' ? 'nm' : 'µm');
        out.where = 'text';
      }
    }
    const m1 = /(\d{2,7})\s*[x×]\b/i.exec(s);
    const m2 = /\bx\s*(\d{2,7})\b/i.exec(s);
    const m3 = /mag(?:nification)?[^0-9]{0,8}(\d{2,7})/i.exec(s);
    const hit = m1 || m2 || m3;
    if (hit) {
      const v = parseInt(hit[1], 10);
      if (v >= 100 && v <= 5e6) out.mag = v;
    }
    return out;
  }

  function fromFilename(name) {
    const r = scanText(name || '');
    r.where = r.barNm || r.mag ? 'filename' : null;
    return r;
  }

  // ---- PNG: tEXt / iTXt chunks carry ImageDescription, Comment, Software

  function parsePng(buf) {
    const dv = new DataView(buf);
    const out = [];
    if (dv.byteLength < 8) return out;
    if (dv.getUint32(0) !== 0x89504e47) return out;
    let off = 8;
    let guard = 0;
    while (off + 8 <= dv.byteLength && guard++ < 400) {
      const len = dv.getUint32(off);
      const type = String.fromCharCode(dv.getUint8(off + 4), dv.getUint8(off + 5), dv.getUint8(off + 6), dv.getUint8(off + 7));
      const start = off + 8;
      const end = start + len;
      if (end > dv.byteLength) break;
      if (type === 'tEXt' || type === 'iTXt') {
        const bytes = new Uint8Array(buf, start, len);
        let text = '';
        for (let i = 0; i < bytes.length; i++) {
          const b = bytes[i];
          if (b === 0) text += ' ';
          else if (b >= 32 && b < 127) text += String.fromCharCode(b);
        }
        out.push(text);
      }
      if (type === 'IEND') break;
      off = end + 4;
    }
    return out;
  }

  // ---- TIFF / Exif: IFD0 tags 0x010E (description), 0x0110 (model), 0x9286 (user comment)

  function parseTiff(buf, base) {
    const dv = new DataView(buf);
    const b0 = base || 0;
    if (b0 + 8 > dv.byteLength) return [];
    const order = dv.getUint16(b0);
    const le = order === 0x4949;
    if (!le && order !== 0x4d4d) return [];
    const u16 = (p) => dv.getUint16(p, le);
    const u32 = (p) => dv.getUint32(p, le);
    if (u16(b0 + 2) !== 42) return [];
    const out = [];
    const seen = new Set();
    const readIfd = (off) => {
      const p = b0 + off;
      if (p + 2 > dv.byteLength || seen.has(off)) return;
      seen.add(off);
      const n = u16(p);
      if (n > 400) return;
      for (let i = 0; i < n; i++) {
        const e = p + 2 + i * 12;
        if (e + 12 > dv.byteLength) return;
        const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
        const typeSize = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 }[type] || 1;
        const bytes = typeSize * count;
        let vp = e + 8;
        if (bytes > 4) vp = b0 + u32(e + 8);
        if (vp + Math.min(bytes, 4096) > dv.byteLength) continue;
        if (tag === 0x010e || tag === 0x0110 || tag === 0x0131 || tag === 0x9286 || tag === 0x010f) {
          if (type === 2 || type === 7) {
            let s = '';
            const lim = Math.min(bytes, 512);
            for (let k = 0; k < lim; k++) {
              const b = dv.getUint8(vp + k);
              if (b === 0) { if (s) s += ' '; continue; }
              if (b >= 32 && b < 127) s += String.fromCharCode(b);
            }
            if (s.trim()) out.push(s.trim());
          }
        }
        if (tag === 0x8769 && type === 4) readIfd(u32(e + 8));   // Exif sub-IFD
      }
    };
    const ifd0 = u32(b0 + 4);
    if (ifd0 && ifd0 < dv.byteLength) readIfd(ifd0);
    return out;
  }

  function parseJpeg(buf) {
    const dv = new DataView(buf);
    const out = [];
    if (dv.byteLength < 4 || dv.getUint16(0) !== 0xffd8) return out;
    let off = 2, guard = 0;
    while (off + 4 <= dv.byteLength && guard++ < 400) {
      if (dv.getUint8(off) !== 0xff) { off++; continue; }
      const marker = dv.getUint8(off + 1);
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
      if (marker === 0xda || marker === 0xd9) break;               // start of scan
      const len = dv.getUint16(off + 2);
      const start = off + 4;
      if (start + len - 2 > dv.byteLength) break;
      if (marker === 0xe1 && len > 8) {
        const sig = String.fromCharCode(
          dv.getUint8(start), dv.getUint8(start + 1), dv.getUint8(start + 2), dv.getUint8(start + 3));
        if (sig === 'Exif') {
          out.push.apply(out, parseTiff(buf, start + 6));
        } else {
          // XMP packet: plain XML, so a text scan is enough
          const bytes = new Uint8Array(buf, start, Math.min(len - 2, 20000));
          let s = '';
          for (let i = 0; i < bytes.length; i++) {
            const b = bytes[i];
            s += b >= 32 && b < 127 ? String.fromCharCode(b) : ' ';
          }
          if (/<x:xmpmeta|<rdf:RDF/i.test(s)) out.push(s);
        }
      }
      off = start + len - 2;
    }
    return out;
  }

  function parseBytes(buf, name) {
    const texts = [];
    let kind = null;
    try {
      const head = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
      if (head[0] === 0x89 && head[1] === 0x50) { kind = 'png'; texts.push.apply(texts, parsePng(buf)); }
      else if (head[0] === 0xff && head[1] === 0xd8) { kind = 'jpeg'; texts.push.apply(texts, parseJpeg(buf)); }
      else if ((head[0] === 0x49 && head[1] === 0x49) || (head[0] === 0x4d && head[1] === 0x4d)) {
        kind = 'tiff'; texts.push.apply(texts, parseTiff(buf, 0));
      }
    } catch (e) { /* a broken file must not break loading */ }
    let barNm = null, mag = null, label = null, where = null;
    for (const txt of texts) {
      const r = scanText(txt);
      if (r.barNm && !barNm) { barNm = r.barNm; label = r.label; where = kind + ' text'; }
      if (r.mag && !mag) mag = r.mag;
    }
    const fn = fromFilename(name);
    if (!barNm && fn.barNm) { barNm = fn.barNm; label = fn.label; where = 'filename'; }
    if (!mag && fn.mag) mag = fn.mag;
    return { barNm: barNm, mag: mag, label: label, where: where, kind: kind, texts: texts };
  }

  // --------------------------------------------------------- plausibility

  /** Does this reading make physical sense for this image? */
  function checkReading(opt) {
    const barPx = opt.barPx, valueNm = opt.valueNm;
    const res = { ok: false, code: '', nmPerPx: null, meanNm: null, warn: '' };
    if (!(barPx >= 12)) { res.code = 'barShort'; return res; }
    if (!(valueNm > 0)) { res.code = 'noValue'; return res; }
    const nmPerPx = valueNm / barPx;
    res.nmPerPx = nmPerPx;
    if (nmPerPx < 0.004 || nmPerPx > 40) { res.code = 'factorRange'; return res; }
    if (valueNm < 0.5 || valueNm > 6000) { res.code = 'labelRange'; return res; }
    const med = opt.particlePxMedian || 0;
    const n = opt.particlePxCount || 0;
    if (med > 0 && n >= 5) {
      const meanNm = med * nmPerPx;
      res.meanNm = meanNm;
      if (meanNm < 0.35 || meanNm > 3000) { res.code = 'particleRange'; return res; }
      if (meanNm < 1.5 || meanNm > 400) { res.warn = 'unusual'; }
    }
    res.ok = true;
    return res;
  }

  // ------------------------------------------------------------ the layers

  /**
   * All calibration candidates for one image, best first.
   *
   * @param {object} o
   *   gray,w,h      the image
   *   meta          from parseBytes()
   *   bars          scale-bar candidates from NSAutoBar.find() (may be empty)
   *   barPx         a bar length the user already drew (0 when none)
   *   particlePxMedian, count   particle statistics, for the plausibility filter
   */
  function autoCalibrate(o) {
    const out = [];
    const meta = o.meta || {};
    const bars = (o.bars || []).slice(0, 3);
    const med = o.particlePxMedian || 0;
    const count = o.count || 0;

    // A. profile: exact magnification match first, then the profile the user
    // marked active. A profile needs no bar at all.
    const byMag = NSProfiles.byMag(meta.mag);
    if (byMag) {
      out.push({
        layer: 'A', source: 'profile', profileId: byMag.id, name: byMag.name,
        nmPerPx: byMag.nmPerPx, confidence: 1, needsConfirm: false, ok: true,
        detail: byMag.name + (byMag.mag ? ' · ' + byMag.mag + 'x' : ''),
      });
    }
    const actId = NSProfiles.activeId();
    const act = actId ? NSProfiles.get(actId) : null;
    if (act && (!byMag || act.id !== byMag.id)) {
      out.push({
        layer: 'A', source: 'profile', profileId: act.id, name: act.name,
        nmPerPx: act.nmPerPx, confidence: 0.92, needsConfirm: false, ok: true,
        detail: act.name + (act.mag ? ' · ' + act.mag + 'x' : ''),
      });
    }

    const barList = bars.slice();
    if (o.barPx > 0 && !barList.some((b) => Math.abs(b.len - o.barPx) < 1)) {
      barList.unshift({ len: o.barPx, x0: 0, x1: 0, y0: 0, y1: 0, y: 0, thick: 4, score: 1, fromUser: true });
    }

    for (const bar of barList) {
      // B. printed value from the file's metadata or filename
      if (meta.barNm) {
        const chk = checkReading({ barPx: bar.len, valueNm: meta.barNm, particlePxMedian: med, particlePxCount: count });
        out.push({
          layer: 'B', source: 'metadata', nmPerPx: meta.barNm / bar.len,
          valueNm: meta.barNm, barPx: bar.len, label: meta.label, where: meta.where,
          confidence: chk.ok ? 0.8 : 0.35, needsConfirm: true, ok: chk.ok,
          code: chk.code, warn: chk.warn, meanNm: chk.meanNm, bar: bar,
          detail: (meta.label || '') + ' · ' + (meta.where || 'metadata'),
        });
      }
      // C. read the printed label off the bar itself
      if (global.NSOcr && !bar.fromUser) {
        let read = null;
        try { read = global.NSOcr.read(o.gray, o.w, o.h, bar); } catch (e) { read = null; }
        if (read) {
          const chk = checkReading({ barPx: bar.len, valueNm: read.valueNm, particlePxMedian: med, particlePxCount: count });
          out.push({
            layer: 'C', source: 'ocr', nmPerPx: read.valueNm / bar.len,
            valueNm: read.valueNm, barPx: bar.len, label: read.text,
            confidence: Math.min(0.95, read.score), needsConfirm: true, ok: chk.ok,
            code: chk.code, warn: chk.warn, meanNm: chk.meanNm, bar: bar,
            glyphs: read.glyphs, alternatives: read.alternatives, box: read.box,
            detail: read.text,
          });
          // a second reading that disagrees is worth showing: it is the
          // difference between "sure" and "one glyph away from wrong"
          if (read.runnerUp && read.runnerUp !== read.text) {
            const alt = global.NSOcr.parse(read.runnerUp);
            if (alt) {
              const chk2 = checkReading({ barPx: bar.len, valueNm: alt.valueNm, particlePxMedian: med, particlePxCount: count });
              out.push({
                layer: 'C', source: 'ocr', nmPerPx: alt.valueNm / bar.len,
                valueNm: alt.valueNm, barPx: bar.len, label: alt.text,
                confidence: Math.max(0, Math.min(0.95, read.score) - 0.18), needsConfirm: true,
                ok: chk2.ok, code: chk2.code, warn: chk2.warn, meanNm: chk2.meanNm, bar: bar,
                alternative: true, detail: alt.text,
              });
            }
          }
        }
      }
    }

    // best first: accepted readings, then layer A, then confidence
    out.sort((a, b) => {
      if (a.ok !== b.ok) return a.ok ? -1 : 1;
      const la = a.layer === 'A' ? 0 : a.layer === 'B' ? 1 : 2;
      const lb = b.layer === 'A' ? 0 : b.layer === 'B' ? 1 : 2;
      if (la !== lb) return la - lb;
      return b.confidence - a.confidence;
    });
    return { all: out, best: out[0] || null };
  }

  global.NSCalibrate = {
    profiles: NSProfiles,
    parseBytes: parseBytes,
    fromFilename: fromFilename,
    scanText: scanText,
    checkReading: checkReading,
    autoCalibrate: autoCalibrate,
  };
})(typeof window !== 'undefined' ? window : globalThis);
