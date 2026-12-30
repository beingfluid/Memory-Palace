/**
 * 🔤 One font library for the whole extension (Themes, the extension's own pages, the EPUB reader).
 *   bundled   fonts/google/pack.json + woff2 files: ~40 Google Fonts families (English + Marathi / Devanagari: latin,
 *             latin-ext, devanagari parts), offline
 *   added     chrome.storage.local sne_font_library {fonts: [{id, family, category, source: 'google'|'file', faces:
 *             [{weight, style, unicodeRange, data (base64)}], size, at}]} — a Google family downloaded once when picked
 *             (background/fonts-bg.js: only fonts.googleapis.com CSS + fonts.gstatic.com files, nothing else is sent)
 *             or a font file / Google Fonts ZIP the user added
 *   installed any font on this computer, by name (nothing to load)
 * Fonts are registered with the FontFace API from bytes (no URL, so no request and no CSP font-src involvement).
 * Pages and content scripts get font bytes from the service worker: SNE_FONT_GET {id} → {font}.
 * Extension UI font: sne_ui_font {family, id?, category?} (default Comic Sans MS) → shared/ui-font.js.
 */
(function (root) {
  'use strict';
  var KEY = 'sne_font_library', UI_KEY = 'sne_ui_font';
  var MAX_FAMILY_BYTES = 1500 * 1024, MAX_TOTAL_BYTES = 6 * 1024 * 1024, MAX_FONTS = 24;
  var KEEP_SUBSETS = ['latin', 'latin-ext', 'devanagari'];
  var WEIGHTS = { thin: 100, hairline: 100, extralight: 200, ultralight: 200, light: 300, regular: 400, normal: 400, book: 400,
    medium: 500, semibold: 600, demibold: 600, bold: 700, extrabold: 800, ultrabold: 800, black: 900, heavy: 900 };
  var FORMATS = { ttf: 'truetype', otf: 'opentype', woff: 'woff', woff2: 'woff2' };
  var GENERIC = { s: 'sans-serif', r: 'serif', d: 'sans-serif', h: 'cursive', m: 'monospace' };
  // Marathi / Hindi text falls back to Windows' Devanagari fonts when a Latin-only font is chosen
  var DEVANAGARI_FALLBACK = '"Nirmala UI", "Mangal", "Kokila"';
  var DEFAULT_UI = { family: 'Comic Sans MS', id: 'comic-neue', category: 'h' };

  function extOf(name) { var m = /\.([a-z0-9]+)$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }
  function isFontFile(name) { return !!FORMATS[extOf(name)]; }
  function fontId(family) { return String(family || 'font').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'font'; } // cap-ok: identifier / file name (OS and platform naming rules), not text
  function cleanFamily(f) { return String(f || '').replace(/["'\\;{}<>()]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80); } // cap-ok: security: CSS font-family sanitising
  /** '"Open Sans", "Nirmala UI", "Mangal", "Kokila", sans-serif' */
  function stackFor(family, category) {
    var f = cleanFamily(family);
    if (!f) { return ''; }
    return '"' + f + '", ' + DEVANAGARI_FALLBACK + ', ' + (GENERIC[category] || 'sans-serif');
  }
  /** "OpenSans_Condensed-SemiBoldItalic.ttf" → {family: 'Open Sans Condensed', weight: '600', style: 'italic', variable} */
  function faceFromName(fileName) {
    var base = String(fileName || '').split(/[\\/]/).pop().replace(/\.[a-z0-9]+$/i, '');
    var variable = /variablefont|\[[a-z,]+\]|-vf$/i.test(base);
    var famPart = base.split(/-|\[/)[0], stylePart = base.slice(famPart.length).replace(/^[-[]/, '');
    if (variable) { stylePart = stylePart.replace(/variablefont.*$|\[.*$|vf$/i, ''); }
    var sp = stylePart.toLowerCase().replace(/[^a-z]/g, '');
    var italic = /italic|oblique/.test(sp);
    var weight = variable ? '100 900' : String(WEIGHTS[sp.replace(/italic|oblique/g, '')] || 400);
    var family = famPart.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim();
    return { family: family || 'Custom font', weight: weight, style: italic ? 'italic' : 'normal', variable: variable };
  }
  /** The files of one family → what covers it: the variable font(s), else up to 8 static faces (400 / 700 first) */
  function pickFaces(files) {
    var list = (files || []).filter(function (f) { return f && isFontFile(f.name); }).map(function (f) { return Object.assign({ file: f }, faceFromName(f.name)); });
    var vars = list.filter(function (f) { return f.variable; });
    if (vars.length) { return vars.slice(0, 2); }
    var seen = {};
    var rank = function (f) { var w = Number(f.weight); return (w === 400 ? 0 : w === 700 ? 1 : 2 + Math.abs(w - 500) / 100) + (f.style === 'italic' ? 0.5 : 0); };
    return list.sort(function (a, b) { return rank(a) - rank(b); })
      .filter(function (f) { var k = f.weight + f.style; if (seen[k]) { return false; } seen[k] = 1; return true; }).slice(0, 8);
  }

  // ── Google Fonts ──
  var listCache = null;
  /** The bundled family list (shared/google-fonts-list.js) → [{family, category, weights, italic, devanagari, variable}] */
  function parseList(str) {
    if (!str && listCache) { return listCache; }
    var src = str || root.SNEGoogleFontsList || '';
    var out = String(src).split('\n').filter(Boolean).map(function (row, i) {
      var p = row.split('|');
      return { family: p[0], category: p[1] || 's', weights: p[2] || '400', italic: p[3] === '1', devanagari: /d/.test(p[4] || ''), variable: /v/.test(p[4] || ''), rank: i };
    });
    if (!str) { listCache = out; }
    return out;
  }
  function fold(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); }
  /** search by name; opts {devanagari, category, limit} — exact / prefix matches first, then popularity */
  function searchList(list, q, opts) {
    var o = opts || {}, f = fold(q), lim = o.limit || 60;
    var hits = (list || []).filter(function (x) {
      return (!o.devanagari || x.devanagari) && (!o.category || x.category === o.category) && (!f || fold(x.family).indexOf(f) >= 0);
    });
    if (f) { hits.sort(function (a, b) { var A = fold(a.family), B = fold(b.family); return ((A === f ? 0 : A.indexOf(f) === 0 ? 1 : 2) - (B === f ? 0 : B.indexOf(f) === 0 ? 1 : 2)) || a.rank - b.rank; }); }
    return hits.slice(0, lim);
  }
  function weightsOf(spec) {
    if (/^\d+-\d+$/.test(spec)) { var a = spec.split('-').map(Number); return [400, 700].filter(function (w) { return w >= a[0] && w <= a[1]; }); }
    return String(spec).split(',').map(Number).filter(function (w) { return w === 400 || w === 700; });
  }
  /** css2 URL for regular + bold (+ italics when the family has them, for text fonts) */
  function googleCssUrl(entry) {
    var ws = weightsOf(entry.weights);
    if (!ws.length) { ws = [Number(String(entry.weights).split(/[-,]/)[0]) || 400]; }
    var ital = entry.italic && (entry.category === 's' || entry.category === 'r');
    var q = ital ? ':ital,wght@' + [0, 1].map(function (i) { return ws.map(function (w) { return i + ',' + w; }).join(';'); }).join(';') : ':wght@' + ws.join(';');
    return 'https://fonts.googleapis.com/css2?family=' + encodeURIComponent(entry.family).replace(/%20/g, '+') + q + '&display=swap';
  }
  /** Google's CSS → [{subset, weight, style, unicodeRange, url}] for the kept subsets, gstatic URLs only */
  function parseFontCss(css, keep) {
    var subsets = keep || KEEP_SUBSETS, out = [], re = /\/\*\s*([a-z0-9-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g, m;
    while ((m = re.exec(String(css || '')))) {
      var body = m[2], url = (/url\(\s*['"]?(https:\/\/fonts\.gstatic\.com\/[^)'"\s]+)['"]?\s*\)/.exec(body) || [])[1];
      if (subsets.indexOf(m[1]) < 0 || !url) { continue; }
      out.push({ subset: m[1], url: url, style: /font-style:\s*italic/.test(body) ? 'italic' : 'normal',
        weight: (/font-weight:\s*([\d ]+);/.exec(body) || [0, '400'])[1].trim(),
        unicodeRange: ((/unicode-range:\s*([^;]+);/.exec(body) || [])[1] || '').trim() });
    }
    return out;
  }

  // ── library ──
  function normalizeStore(s) {
    var fonts = (s && Array.isArray(s.fonts) ? s.fonts : []).filter(function (f) {
      return f && /^[a-z0-9-]{1,48}$/.test(f.id || '') && cleanFamily(f.family) && Array.isArray(f.faces) && f.faces.length;
    });
    return { fonts: fonts.slice(0, MAX_FONTS) };
  }
  function sizeOf(font) { return (font.faces || []).reduce(function (n, f) { return n + Math.floor(String(f.data || '').length * 3 / 4); }, 0); }
  /** '' when it fits, else the reason */
  function checkAdd(store, font) {
    var s = normalizeStore(store), size = sizeOf(font);
    if (size > MAX_FAMILY_BYTES) { return 'This font is ' + Math.round(size / 1024) + ' KB — the limit is ' + Math.round(MAX_FAMILY_BYTES / 1024) + ' KB per font (pick fewer weights, or the .woff2 files).'; }
    var others = s.fonts.filter(function (f) { return f.id !== font.id; });
    if (others.length >= MAX_FONTS) { return 'At most ' + MAX_FONTS + ' added fonts — remove one first.'; }
    var total = others.reduce(function (n, f) { return n + sizeOf(f); }, 0) + size;
    if (total > MAX_TOTAL_BYTES) { return 'Added fonts would use ' + Math.round(total / 1024) + ' KB — the limit is ' + Math.round(MAX_TOTAL_BYTES / 1024) + ' KB in all.'; }
    return '';
  }
  function toBase64(bytes) {
    var u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), out = '', CH = 0x8000;
    for (var i = 0; i < u.length; i += CH) { out += String.fromCharCode.apply(null, u.subarray(i, i + CH)); }
    return typeof btoa === 'function' ? btoa(out) : Buffer.from(out, 'binary').toString('base64');
  }
  function fromBase64(b64) {
    var bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
    var u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) { u[i] = bin.charCodeAt(i); }
    return u;
  }

  // ── browser: get a font's bytes from the service worker and register it in a document ──
  function ask(msg) {
    return new Promise(function (resolve) {
      try { chrome.runtime.sendMessage(msg, function (r) { void chrome.runtime.lastError; resolve(r || null); }); } catch (e) { resolve(null); }
    });
  }
  var fontCache = {};
  function get(id) {
    if (!id) { return Promise.resolve(null); }
    if (!fontCache[id]) { fontCache[id] = ask({ type: 'SNE_FONT_GET', id: id }).then(function (r) { if (!r || !r.font) { delete fontCache[id]; } return r && r.font; }); }
    return fontCache[id];
  }
  var docs = typeof WeakMap === 'function' ? new WeakMap() : null;
  /** register `font` ({family, faces}) in `doc` (another frame's document works: its own FontFace is used) */
  function load(font, doc) {
    var d = doc || document, win = d.defaultView || root, FF = win.FontFace;
    if (!font || !d.fonts || typeof FF !== 'function') { return Promise.resolve(0); }
    var seen = docs && (docs.get(d) || {});
    var key = font.id + ':' + (font.at || 0);
    if (seen && seen[key]) { return seen[key]; }
    var p = Promise.all(font.faces.map(function (f) {
      try {
        var desc = { weight: String(f.weight || '400'), style: f.style || 'normal', display: 'swap' };
        if (f.unicodeRange) { desc.unicodeRange = f.unicodeRange; }
        var ff = new FF(font.family, fromBase64(f.data).buffer, desc);
        d.fonts.add(ff);
        return ff.load().then(function () { return 1; }, function () { return 0; });
      } catch (e) { return 0; }
    })).then(function (r) { return r.reduce(function (a, b) { return a + b; }, 0); });
    if (seen) { seen[key] = p; docs.set(d, seen); }
    return p;
  }
  /** get + load; `id` may be empty (installed font) */
  function use(id, doc) { return get(id).then(function (f) { return f ? load(f, doc) : 0; }); }
  function forget(id) { if (id) { delete fontCache[id]; } else { fontCache = {}; } }

  var api = { KEY: KEY, UI_KEY: UI_KEY, DEFAULT_UI: DEFAULT_UI, KEEP_SUBSETS: KEEP_SUBSETS, DEVANAGARI_FALLBACK: DEVANAGARI_FALLBACK,
    MAX_FAMILY_BYTES: MAX_FAMILY_BYTES, MAX_TOTAL_BYTES: MAX_TOTAL_BYTES, MAX_FONTS: MAX_FONTS, FORMATS: FORMATS, GENERIC: GENERIC,
    extOf: extOf, isFontFile: isFontFile, fontId: fontId, cleanFamily: cleanFamily, stackFor: stackFor, faceFromName: faceFromName, pickFaces: pickFaces,
    parseList: parseList, searchList: searchList, googleCssUrl: googleCssUrl, parseFontCss: parseFontCss,
    normalizeStore: normalizeStore, sizeOf: sizeOf, checkAdd: checkAdd, toBase64: toBase64, fromBase64: fromBase64,
    ask: ask, get: get, load: load, use: use, forget: forget };
  root.SNEFonts = api;
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
})(typeof self !== 'undefined' ? self : this);
