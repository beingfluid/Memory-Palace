/**
 * SNEGif — a small local GIF89a encoder (no libraries, no network).
 *
 *   SNEGif.encode(frames, opts) → Uint8Array
 *     frames: [{ data: Uint8ClampedArray RGBA, width, height, delay (ms) }]   (all the same size)
 *     opts:   { loop: 0 (forever) | n, colors: 2..256 }
 *   SNEGif.encodeAsync(frames, opts, onProgress) → Promise<Uint8Array>  (yields between frames)
 *   SNEGif.encodeInWorker(frames, opts, onProgress) → Promise<Uint8Array>  (this file as a Worker; falls back to async)
 *
 * Each frame gets its own palette (median cut on sampled pixels) and LZW-compressed indices.
 * Also works as a Web Worker script: postMessage({ frames, opts }) → { gif } / { progress } / { error }.
 */
(function (root) {
  'use strict';

  // ── Palette: median cut on up to ~20k sampled pixels ──
  function buildPalette(rgba, maxColors) {
    maxColors = Math.max(2, Math.min(256, maxColors || 256));
    var n = rgba.length >> 2, step = Math.max(1, Math.floor(n / 20000));
    var pts = [];
    for (var i = 0; i < n; i += step) { var o = i << 2; pts.push([rgba[o], rgba[o + 1], rgba[o + 2]]); }
    var boxes = [pts];
    while (boxes.length < maxColors) {
      // split the box with the widest channel range (largest boxes first)
      var bi = -1, best = -1, ch = 0;
      for (var b = 0; b < boxes.length; b++) {
        var box = boxes[b];
        if (box.length < 2) { continue; }
        var r = range(box);
        var w = Math.max(r[0], r[1], r[2]);
        var score = w * Math.log(box.length + 1);
        if (w > 0 && score > best) { best = score; bi = b; ch = r[0] >= r[1] && r[0] >= r[2] ? 0 : r[1] >= r[2] ? 1 : 2; }
      }
      if (bi < 0) { break; }
      var sel = boxes[bi];
      sel.sort(function (a, c) { return a[ch] - c[ch]; });
      var mid = sel.length >> 1;
      boxes.splice(bi, 1, sel.slice(0, mid), sel.slice(mid));
    }
    var pal = boxes.filter(function (bx) { return bx.length; }).map(function (bx) {
      var s = [0, 0, 0];
      bx.forEach(function (px) { s[0] += px[0]; s[1] += px[1]; s[2] += px[2]; });
      return [Math.round(s[0] / bx.length), Math.round(s[1] / bx.length), Math.round(s[2] / bx.length)];
    });
    if (!pal.length) { pal.push([0, 0, 0]); }
    return pal;
  }

  function range(box) {
    var lo = [255, 255, 255], hi = [0, 0, 0];
    for (var i = 0; i < box.length; i++) {
      for (var c = 0; c < 3; c++) { var v = box[i][c]; if (v < lo[c]) { lo[c] = v; } if (v > hi[c]) { hi[c] = v; } }
    }
    return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  }

  /** RGBA → palette indices (nearest colour, cached per 15-bit colour). */
  function mapPixels(rgba, pal) {
    var n = rgba.length >> 2, out = new Uint8Array(n), cache = new Int16Array(32768).fill(-1);
    for (var i = 0; i < n; i++) {
      var o = i << 2, r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
      var key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      var idx = cache[key];
      if (idx < 0) {
        var bd = 1e9;
        for (var k = 0; k < pal.length; k++) {
          var dr = r - pal[k][0], dg = g - pal[k][1], db = b - pal[k][2];
          var d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
          if (d < bd) { bd = d; idx = k; }
        }
        cache[key] = idx;
      }
      out[i] = idx;
    }
    return out;
  }

  // ── LZW (GIF variant, variable code size up to 12 bits) ──
  function lzw(indices, minCodeSize) {
    var clear = 1 << minCodeSize, eoi = clear + 1;
    var bytes = [], cur = 0, bits = 0;
    var codeSize = minCodeSize + 1, next = eoi + 1;
    var dict = new Map();
    function emit(code) {
      cur |= code << bits; bits += codeSize;
      while (bits >= 8) { bytes.push(cur & 255); cur >>>= 8; bits -= 8; }
    }
    emit(clear);
    if (!indices.length) { emit(eoi); if (bits > 0) { bytes.push(cur & 255); } return bytes; }
    var prefix = indices[0];
    for (var i = 1; i < indices.length; i++) {
      var k = indices[i], key = prefix * 4096 + k, hit = dict.get(key);
      if (hit !== undefined) { prefix = hit; continue; }
      emit(prefix);
      if (next < 4096) {
        dict.set(key, next++);
        if (next > (1 << codeSize) && codeSize < 12) { codeSize++; }
      } else {
        emit(clear); dict.clear(); codeSize = minCodeSize + 1; next = eoi + 1;
      }
      prefix = k;
    }
    emit(prefix);
    emit(eoi);
    if (bits > 0) { bytes.push(cur & 255); }
    return bytes;
  }

  // ── Byte writer ──
  function Writer() { this.a = []; }
  Writer.prototype.byte = function (b) { this.a.push(b & 255); };
  Writer.prototype.word = function (w) { this.a.push(w & 255, (w >> 8) & 255); };
  Writer.prototype.str = function (s) { for (var i = 0; i < s.length; i++) { this.a.push(s.charCodeAt(i)); } };
  Writer.prototype.bytes = function (arr) { for (var i = 0; i < arr.length; i++) { this.a.push(arr[i]); } };
  Writer.prototype.blocks = function (arr) {
    for (var i = 0; i < arr.length; i += 255) {
      var len = Math.min(255, arr.length - i);
      this.a.push(len);
      for (var j = 0; j < len; j++) { this.a.push(arr[i + j]); }
    }
    this.a.push(0);
  };

  function palBits(n) { var b = 1; while ((1 << b) < n) { b++; } return b; }   // 1..8

  function header(w, frames, opts) {
    var width = frames[0].width, height = frames[0].height;
    w.str('GIF89a');
    w.word(width); w.word(height);
    w.byte(0x00);   // no global colour table (each frame has its own)
    w.byte(0); w.byte(0);
    // Netscape loop extension
    w.byte(0x21); w.byte(0xFF); w.byte(11); w.str('NETSCAPE2.0'); w.byte(3); w.byte(1); w.word(opts.loop == null ? 0 : opts.loop); w.byte(0);
  }

  function writeFrame(w, f, opts) {
    var pal = buildPalette(f.data, opts.colors || 256);
    var bitsN = palBits(pal.length), size = 1 << bitsN;
    var idx = mapPixels(f.data, pal);
    // Graphic control extension: delay in 1/100 s
    w.byte(0x21); w.byte(0xF9); w.byte(4); w.byte(0x00); w.word(Math.max(2, Math.round((f.delay || 500) / 10))); w.byte(0); w.byte(0);
    // Image descriptor with local colour table
    w.byte(0x2C); w.word(0); w.word(0); w.word(f.width); w.word(f.height);
    w.byte(0x80 | (bitsN - 1));
    for (var i = 0; i < size; i++) { var c = pal[i] || [0, 0, 0]; w.byte(c[0]); w.byte(c[1]); w.byte(c[2]); }
    var minCode = Math.max(2, bitsN);
    w.byte(minCode);
    w.blocks(lzw(idx, minCode));
  }

  function check(frames) {
    if (!frames || !frames.length) { throw new Error('No frames to encode.'); }
    var w0 = frames[0].width, h0 = frames[0].height;
    frames.forEach(function (f, i) {
      if (f.width !== w0 || f.height !== h0) { throw new Error('Frame ' + (i + 1) + ' has a different size.'); }
      if (!f.data || f.data.length !== f.width * f.height * 4) { throw new Error('Frame ' + (i + 1) + ' has no RGBA data of the right size.'); }
    });
  }

  function encode(frames, opts) {
    opts = opts || {};
    check(frames);
    var w = new Writer();
    header(w, frames, opts);
    frames.forEach(function (f) { writeFrame(w, f, opts); });
    w.byte(0x3B);
    return new Uint8Array(w.a);
  }

  function encodeAsync(frames, opts, onProgress) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      try { check(frames); } catch (e) { reject(e); return; }
      var w = new Writer(), i = 0;
      header(w, frames, opts);
      (function nextFrame() {
        try {
          if (i >= frames.length) { w.byte(0x3B); resolve(new Uint8Array(w.a)); return; }
          writeFrame(w, frames[i], opts);
          i++;
          if (onProgress) { onProgress(i / frames.length); }
          setTimeout(nextFrame, 0);
        } catch (e) { reject(e); }
      })();
    });
  }

  var SCRIPT_URL = (function () {
    try { return typeof document !== 'undefined' && document.currentScript ? document.currentScript.src : ''; } catch (_) { return ''; }
  })();

  function encodeInWorker(frames, opts, onProgress) {
    if (typeof Worker === 'undefined' || !SCRIPT_URL) { return encodeAsync(frames, opts, onProgress); }
    return new Promise(function (resolve, reject) {
      var wk;
      try { wk = new Worker(SCRIPT_URL); } catch (_) { encodeAsync(frames, opts, onProgress).then(resolve, reject); return; }
      wk.onmessage = function (e) {
        var d = e.data || {};
        if (d.progress != null) { if (onProgress) { onProgress(d.progress); } return; }
        wk.terminate();
        if (d.error) { reject(new Error(d.error)); } else { resolve(new Uint8Array(d.gif)); }
      };
      wk.onerror = function (e) { wk.terminate(); encodeAsync(frames, opts, onProgress).then(resolve, reject); if (e && e.preventDefault) { e.preventDefault(); } };
      wk.postMessage({ frames: frames, opts: opts || {} });
    });
  }

  // ── Browser helper: screenshots + captions → GIF Blob (pages with a DOM / canvas only) ──
  function loadImg(src) {
    return new Promise(function (resolve) {
      if (!src) { resolve(null); return; }
      var im = new Image();
      im.onload = function () { resolve(im); };
      im.onerror = function () { resolve(null); };
      im.src = src;
    });
  }

  function wrapText(ctx, text, maxW, maxLines) {
    var words = String(text || '').split(/\s+/), lines = [], cur = '';
    words.forEach(function (w) {
      var t = cur ? cur + ' ' + w : w;
      if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else { cur = t; }
    });
    if (cur) { lines.push(cur); }
    if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,2}$/, '…'); } // cap-ok: caption drawn into a GIF frame (pixels, not stored text)
    return lines;
  }

  /**
   * items: [{ src (data URL or null), caption, marker: { x, y } (0..1 of the image, optional) }]
   * opts: { width (default 640), maxHeight (420), delay (1200 ms), title }  → Promise<{ blob, width, height, frames }>
   */
  async function fromImages(items, opts, onProgress) {
    opts = opts || {};
    var width = Math.max(160, Math.min(1000, opts.width || 640));
    var imgs = [];
    for (var i = 0; i < items.length; i++) { imgs.push(await loadImg(items[i].src)); }
    var ratio = 0;
    imgs.forEach(function (im) { if (im && im.width) { ratio = Math.max(ratio, im.height / im.width); } });
    var picH = Math.round(Math.min(opts.maxHeight || 420, width * (ratio || 0.6)));
    var capH = 46, height = picH + capH;
    var cv = document.createElement('canvas');
    cv.width = width; cv.height = height;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    var frames = [];
    items.forEach(function (it, n) {
      var im = imgs[n];
      ctx.fillStyle = '#fff5fa'; ctx.fillRect(0, 0, width, height);
      var box = { x: 0, y: 0, w: width, h: picH };
      if (im) {
        var s = Math.min(width / im.width, picH / im.height);
        box = { w: Math.round(im.width * s), h: Math.round(im.height * s) };
        box.x = Math.round((width - box.w) / 2); box.y = Math.round((picH - box.h) / 2);
        ctx.drawImage(im, box.x, box.y, box.w, box.h);
      } else {
        ctx.fillStyle = '#fce7f3'; ctx.fillRect(0, 0, width, picH);
        ctx.fillStyle = '#9d174d'; ctx.font = '600 15px "Segoe UI", Arial, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('(no screenshot for this step)', width / 2, picH / 2);
        ctx.textAlign = 'left';
      }
      if (im && it.marker && isFinite(it.marker.x) && isFinite(it.marker.y)) {
        var mx = box.x + it.marker.x * box.w, my = box.y + it.marker.y * box.h;
        ctx.beginPath(); ctx.arc(mx, my, 13, 0, Math.PI * 2); ctx.fillStyle = 'rgba(226, 0, 116, 0.25)'; ctx.fill();
        ctx.lineWidth = 3; ctx.strokeStyle = '#e20074'; ctx.stroke();
        ctx.beginPath(); ctx.arc(mx, my, 3.5, 0, Math.PI * 2); ctx.fillStyle = '#e20074'; ctx.fill();
      }
      ctx.fillStyle = '#e20074'; ctx.fillRect(0, picH, width, capH);
      ctx.fillStyle = '#ffffff'; ctx.font = '600 12.5px "Segoe UI", Arial, sans-serif';
      var head = (n + 1) + '/' + items.length + '  ';
      var lines = wrapText(ctx, head + String(it.caption || ''), width - 20, 2);
      lines.forEach(function (l, k) { ctx.fillText(l, 10, picH + 18 + k * 16); });
      frames.push({ data: ctx.getImageData(0, 0, width, height).data, width: width, height: height, delay: it.delay || opts.delay || 1200 });
    });
    var bytes = await encodeInWorker(frames, { loop: 0, colors: 128 }, onProgress);
    return { blob: new Blob([bytes], { type: 'image/gif' }), width: width, height: height, frames: frames.length };
  }

  var api = { encode: encode, encodeAsync: encodeAsync, encodeInWorker: encodeInWorker, buildPalette: buildPalette, mapPixels: mapPixels, lzw: lzw,
    fromImages: fromImages };

  // Running as a Worker: encode on request
  var isWorker = typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope && typeof document === 'undefined';
  if (isWorker) {
    root.onmessage = function (e) {
      try {
        var frames = (e.data && e.data.frames) || [], opts = (e.data && e.data.opts) || {};
        check(frames);
        var w = new Writer();
        header(w, frames, opts);
        frames.forEach(function (f, i) { writeFrame(w, f, opts); root.postMessage({ progress: (i + 1) / frames.length }); });
        w.byte(0x3B);
        var out = new Uint8Array(w.a);
        root.postMessage({ gif: out.buffer }, [out.buffer]);
      } catch (err) { root.postMessage({ error: err && err.message || String(err) }); }
    };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (root && !root.SNEGif) { root.SNEGif = api; }
})(typeof self !== 'undefined' ? self : this);
