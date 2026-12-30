/**
 * ✏️ Whiteboard — 🎨 brand kits. Classic script (window.SNEWhiteboardBrand) + module.exports for the tests.
 *
 * A kit: {id, name, logo (data:image/png|jpeg|webp|gif;base64 or a sanitised data:image/svg+xml; ≤ 2 MB), logoW, logoH,
 * colors [≤ 8 hex], font hand-stroke|hand|sans|serif, ink (#hex), board (white|paper|grid|chalk|glass),
 * intro {on, text}, outro {on, text, url}, watermark {on, corner tl|tr|bl|br, opacity 0.1–1}}.
 * Stored in chrome.storage.local `sne_whiteboard_brand` = {v: 1, active: <kit id>, kits: [kit, …]} (a bare kit is read
 * as a list of one). Applying a kit to a project = palette (ink first, then the kit colours) + font + board, then the
 * brand parts are refreshed: everything with an id starting `brand` is removed and drawn again — an intro scene
 * (`brandintro`: the logo drawn in, the tagline written), an outro scene (`brandoutro`) and a watermark logo in a corner
 * of every other scene (`brandwm<n>`, appears at once, no hand). No engine change: they are ordinary elements / scenes.
 * DOM is built with createElement / textContent only; nothing is cut.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEWhiteboardBrand = api; }
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  var KEY = 'sne_whiteboard_brand';
  var MAX_LOGO_BYTES = 2 * 1024 * 1024; // cap-ok: 2 MB file-size guard for the logo picture (bytes, not text)
  var MAX_COLORS = 8;                    // cap-ok: number of brand colours (entries, not text)
  var FONTS = ['hand-stroke', 'hand', 'sans', 'serif'];
  var BOARDS = ['white', 'paper', 'grid', 'chalk', 'glass'];
  var CORNERS = ['tl', 'tr', 'bl', 'br'];
  var BRAND_RE = /^brand/;

  function str(x) { return x == null ? '' : String(x); }
  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function hex(c) {
    var s = str(c).trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) { return s.toLowerCase(); }
    if (/^#[0-9a-fA-F]{3}$/.test(s)) { return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase(); }
    return null;
  }
  function num(v, d, lo, hi) { v = Number(v); if (!isFinite(v)) { return d; } return Math.max(lo, Math.min(hi, v)); }
  function core(o) { return (o && o.core) || (root && root.SNEWhiteboard) || null; }
  function uid() { return 'bk' + Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36); }

  // ── logo ──
  function b64ToText(b64) {
    if (typeof atob === 'function') { try { return decodeURIComponent(escape(atob(b64))); } catch (e) { return atob(b64); } }
    return Buffer.from(b64, 'base64').toString('utf8'); // eslint-disable-line no-undef
  }
  function textToB64(t) {
    if (typeof btoa === 'function') { return btoa(unescape(encodeURIComponent(t))); }
    return Buffer.from(t, 'utf8').toString('base64'); // eslint-disable-line no-undef
  }
  function decodedBytes(b64) { var s = str(b64).replace(/\s+/g, ''); return Math.floor(s.length * 3 / 4) - (/==$/.test(s) ? 2 : /=$/.test(s) ? 1 : 0); }
  /** the SVG text of an svg data URL (base64 or percent-encoded), or '' */
  function svgTextOf(url) {
    var m = /^data:image\/svg\+xml(;charset=[\w-]+)?(;base64)?,([\s\S]*)$/i.exec(str(url));
    if (!m) { return ''; }
    try { return m[2] ? b64ToText(m[3].replace(/\s+/g, '')) : decodeURIComponent(m[3]); } catch (e) { return ''; }
  }
  /**
   * a logo picture checked: {ok, kind: 'image'|'svg', url, svg?, bytes, error?}. Raster pictures must be png / jpeg / webp /
   * gif base64 data URLs ≤ 2 MB; SVG is sanitised (the core's allowlist + SNEImageGen when loaded) and stored again as base64.
   */
  function checkLogo(url, opts) {
    var s = str(url).replace(/\s+/g, '');
    if (!s) { return { ok: false, error: 'No picture.' }; }
    var r = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/i.exec(s);
    if (r) {
      var bytes = decodedBytes(r[2]);
      if (bytes > MAX_LOGO_BYTES) { return { ok: false, error: 'The logo is larger than 2 MB.' }; }
      return { ok: true, kind: 'image', url: 'data:image/' + r[1].toLowerCase().replace('jpg', 'jpeg') + ';base64,' + r[2], bytes: bytes };
    }
    if (/^data:image\/svg\+xml/i.test(s)) {
      var text = svgTextOf(str(url));
      if (text.length > MAX_LOGO_BYTES * 2) { return { ok: false, error: 'The logo is larger than 2 MB.' }; } // cap-ok: size guard
      var W = core(opts), clean = W && W.sanitizeSvg ? W.sanitizeSvg(text) : '';
      if (!clean) { return { ok: false, error: 'The SVG could not be used (nothing drawable left after cleaning).' }; }
      return { ok: true, kind: 'svg', svg: clean, url: 'data:image/svg+xml;base64,' + textToB64(clean), bytes: clean.length };
    }
    return { ok: false, error: 'Use a PNG, JPEG, WebP, GIF or SVG picture.' };
  }

  // ── kit + store ──
  function normalize(k) {
    k = isObj(k) ? k : {};
    var colors = [];
    (Array.isArray(k.colors) ? k.colors : []).forEach(function (c) { var h = hex(c); if (h && colors.length < MAX_COLORS && colors.indexOf(h) < 0) { colors.push(h); } });
    var logo = k.logo ? checkLogo(k.logo) : null;
    var intro = isObj(k.intro) ? k.intro : {}, outro = isObj(k.outro) ? k.outro : {}, wm = isObj(k.watermark) ? k.watermark : {};
    var url = str(outro.url).trim();
    if (url && !/^(https?:\/\/|mailto:)/i.test(url) && !/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(url)) { url = ''; }
    return {
      id: /^[A-Za-z][\w-]{0,60}$/.test(str(k.id)) ? str(k.id) : uid(), // cap-ok: identifier
      name: str(k.name).trim() || 'My brand',
      logo: logo && logo.ok ? logo.url : '',
      logoW: num(k.logoW, 1, 1, 100000), logoH: num(k.logoH, 1, 1, 100000),
      colors: colors,
      font: FONTS.indexOf(k.font) >= 0 ? k.font : 'hand-stroke',
      ink: hex(k.ink) || '',
      board: BOARDS.indexOf(k.board) >= 0 ? k.board : 'white',
      intro: { on: intro.on === true, text: str(intro.text) },
      outro: { on: outro.on === true, text: str(outro.text), url: url },
      watermark: { on: wm.on === true, corner: CORNERS.indexOf(wm.corner) >= 0 ? wm.corner : 'br', opacity: num(wm.opacity, 0.6, 0.1, 1) },
      updatedAt: num(k.updatedAt, 0, 0, 1e15)
    };
  }
  function normalizeStore(s) {
    if (isObj(s) && !Array.isArray(s.kits) && (s.name != null || s.colors || s.logo)) { s = { kits: [s] }; }
    s = isObj(s) ? s : {};
    var kits = [], seen = {};
    (Array.isArray(s.kits) ? s.kits : []).forEach(function (k) { var n = normalize(k); if (seen[n.id]) { n.id = uid(); } seen[n.id] = 1; kits.push(n); });
    var active = kits.filter(function (k) { return k.id === s.active; })[0];
    return { v: 1, active: active ? active.id : (kits[0] ? kits[0].id : ''), kits: kits };
  }
  function activeKit(store) { var s = normalizeStore(store); return s.kits.filter(function (k) { return k.id === s.active; })[0] || null; }
  function upsert(store, kit) {
    var s = normalizeStore(store), n = normalize(Object.assign({}, kit, { updatedAt: Date.now() })), i = s.kits.map(function (k) { return k.id; }).indexOf(n.id);
    if (i >= 0) { s.kits[i] = n; } else { s.kits.push(n); }
    s.active = n.id;
    return s;
  }
  function remove(store, id) { var s = normalizeStore(store); s.kits = s.kits.filter(function (k) { return k.id !== id; }); if (s.active === id) { s.active = s.kits[0] ? s.kits[0].id : ''; } return s; }
  function exportJson(store) { var s = normalizeStore(store); return JSON.stringify({ format: 'sne-whiteboard-brand', v: 1, kits: s.kits }, null, 2); }
  /** kits of an exported file merged into the store (new ids where they clash) → {store, added} */
  function importJson(store, text) {
    var o;
    try { o = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { throw new Error('Not a brand kit file: ' + e.message); }
    if (!isObj(o) || (o.format && o.format !== 'sne-whiteboard-brand')) { throw new Error('Not a brand kit file.'); }
    var list = Array.isArray(o.kits) ? o.kits : [o], s = normalizeStore(store), ids = {}, added = 0;
    s.kits.forEach(function (k) { ids[k.id] = 1; });
    list.forEach(function (k) { var n = normalize(k); if (ids[n.id]) { n.id = uid(); } ids[n.id] = 1; s.kits.push(n); added++; });
    if (!s.active && s.kits[0]) { s.active = s.kits[0].id; }
    return { store: s, added: added };
  }

  // ── applying a kit to a project ──
  function sizeOf(p, W) { return W && W.sizeOf ? W.sizeOf(p) : { w: 1920, h: 1080 }; }
  /** the logo as an element: an image (raster) or an svg element (its own colours kept) */
  function logoElement(kit, box, extra, W) {
    var c = checkLogo(kit.logo, { core: W });
    if (!c.ok) { return null; }
    var e = c.kind === 'svg' ? { kind: 'svg', svg: c.svg, color: null } : { kind: 'image', src: c.url };
    return Object.assign(e, box, extra || {});
  }
  /** a box of the logo's aspect ratio fitted into (w × h) at the centre point */
  function fitBox(kit, cx, cy, maxW, maxH) {
    var ar = (kit.logoW || 1) / (kit.logoH || 1), w = maxW, h = w / ar;
    if (h > maxH) { h = maxH; w = h * ar; }
    return { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w: Math.round(w), h: Math.round(h) };
  }
  function introScene(kit, project, W) {
    var S = sizeOf(project, W), els = [], hasLogo = !!kit.logo, k = Math.min(S.w, S.h) / 1080;
    var tag = str(kit.intro.text).trim() || kit.name;
    var logoBox = fitBox(kit, S.w / 2, S.h * (tag ? 0.4 : 0.5), S.w * 0.42, S.h * (tag ? 0.42 : 0.6));
    var lg = hasLogo ? logoElement(kit, logoBox, { id: 'brandintro-logo', effect: 'draw', startMs: 300, z: 1 }, W) : null;
    if (lg) { if (lg.kind === 'image') { lg.effect = 'fade'; lg.drawMs = 900; } els.push(lg); }
    if (tag) {
      els.push({ id: 'brandintro-text', kind: 'text', text: tag, size: Math.round(84 * k), align: 'center', effect: 'write', color: kit.ink || null,
        x: Math.round(S.w * 0.1), y: Math.round(lg ? logoBox.y + logoBox.h + S.h * 0.06 : S.h * 0.42), w: Math.round(S.w * 0.8), h: Math.round(140 * k), z: 2 });
    }
    return { id: 'brandintro', title: 'Intro — ' + kit.name, narration: '', transition: 'none', camera: 'static', minMs: 3200, holdMs: 900, elements: els };
  }
  function outroScene(kit, project, W) {
    var S = sizeOf(project, W), els = [], k = Math.min(S.w, S.h) / 1080;
    var text = str(kit.outro.text).trim() || 'Thank you!', url = str(kit.outro.url).trim();
    var logoBox = fitBox(kit, S.w / 2, S.h * 0.32, S.w * 0.34, S.h * 0.32);
    var lg = kit.logo ? logoElement(kit, logoBox, { id: 'brandoutro-logo', effect: 'draw', startMs: 200, z: 1 }, W) : null;
    if (lg) { if (lg.kind === 'image') { lg.effect = 'fade'; lg.drawMs = 800; } els.push(lg); }
    var ty = lg ? logoBox.y + logoBox.h + S.h * 0.05 : S.h * 0.36;
    els.push({ id: 'brandoutro-text', kind: 'text', text: text, size: Math.round(76 * k), align: 'center', effect: 'write', color: kit.ink || null,
      x: Math.round(S.w * 0.1), y: Math.round(ty), w: Math.round(S.w * 0.8), h: Math.round(120 * k), z: 2 });
    if (url) {
      els.push({ id: 'brandoutro-url', kind: 'text', text: url, size: Math.round(48 * k), align: 'center', effect: 'write', color: kit.colors[0] || null,
        x: Math.round(S.w * 0.1), y: Math.round(ty + 140 * k), w: Math.round(S.w * 0.8), h: Math.round(80 * k), z: 3 });
    }
    return { id: 'brandoutro', title: 'Outro — ' + kit.name, narration: '', transition: 'fade', camera: 'static', minMs: 3600, holdMs: 1400, elements: els };
  }
  function watermarkElement(kit, project, n, W) {
    if (!kit.logo) { return null; }
    var S = sizeOf(project, W), m = Math.round(Math.min(S.w, S.h) * 0.03), h = Math.round(Math.min(S.w, S.h) * 0.09), ar = (kit.logoW || 1) / (kit.logoH || 1), w = Math.round(h * ar);
    if (w > S.w * 0.22) { w = Math.round(S.w * 0.22); h = Math.round(w / ar); }
    var c = kit.watermark.corner, x = c === 'tl' || c === 'bl' ? m : S.w - m - w, y = c === 'tl' || c === 'tr' ? m : S.h - m - h;
    return logoElement(kit, { x: x, y: y, w: w, h: h }, { id: 'brandwm' + n, effect: 'fade', startMs: 0, drawMs: 50, opacity: kit.watermark.opacity, z: 100000 }, W);
  }
  function isBrandId(id) { return BRAND_RE.test(str(id)); }
  /** the project without any brand parts (intro / outro scenes, watermarks) */
  function strip(project) {
    var p = JSON.parse(JSON.stringify(project || {}));
    p.scenes = (p.scenes || []).filter(function (s) { return !isBrandId(s.id); }).map(function (s) { s.elements = (s.elements || []).filter(function (e) { return !isBrandId(e.id); }); return s; });
    return p;
  }
  /** what a project has of the brand: {intro, outro, watermarks} */
  function brandParts(project) {
    var o = { intro: false, outro: false, watermarks: 0 };
    (project.scenes || []).forEach(function (s) {
      if (s.id === 'brandintro') { o.intro = true; }
      if (s.id === 'brandoutro') { o.outro = true; }
      (s.elements || []).forEach(function (e) { if (/^brandwm/.test(e.id)) { o.watermarks++; } });
    });
    return o;
  }
  /** the palette of a kit: ink first, then the kit colours, then the project's own colours */
  function paletteOf(kit, current) {
    var out = [], push = function (c) { var h = hex(c); if (h && out.indexOf(h) < 0 && out.length < 6) { out.push(h); } }; // cap-ok: the core keeps 6 palette colours
    push(kit.ink); kit.colors.forEach(push); (current || []).forEach(push);
    while (out.length < 6) { out.push('#1f2937'); }
    return out;
  }
  /**
   * a kit applied to a project → a new plain project (not normalised). opts {palette, font, board, intro, outro, watermark}
   * (each defaults to on for the look, and to the kit's own switch for intro / outro / watermark).
   */
  function apply(project, kit, opts) {
    opts = opts || {}; kit = normalize(kit);
    var W = core(opts), p = strip(project);
    var on = function (k, d) { return opts[k] == null ? d : !!opts[k]; };
    if (on('palette', true) && (kit.colors.length || kit.ink)) { p.palette = paletteOf(kit, p.palette); }
    if (on('font', true)) { p.font = kit.font === 'hand-stroke' && W && W.hasHandFont && !W.hasHandFont() ? 'hand' : kit.font; }
    if (on('board', true)) { p.board = kit.board; if (kit.board === 'chalk') { p.hand = 'chalk'; } else if (p.hand === 'chalk') { p.hand = 'marker'; } }
    if (on('watermark', kit.watermark.on) && kit.logo) {
      p.scenes.forEach(function (s, i) { var e = watermarkElement(kit, p, i + 1, W); if (e) { s.elements.push(e); } });
    }
    if (on('intro', kit.intro.on)) { p.scenes.unshift(introScene(kit, p, W)); if (p.scenes[1] && p.scenes[1].transition === 'none') { p.scenes[1].transition = 'fade'; } }
    if (on('outro', kit.outro.on)) { p.scenes.push(outroScene(kit, p, W)); }
    return p;
  }

  // ── storage ──
  function storage() { var c = root && root.chrome; return c && c.storage && c.storage.local ? c.storage.local : null; }
  function load() {
    var st = storage();
    if (!st) { var raw = null; try { raw = JSON.parse((root.localStorage && root.localStorage.getItem(KEY)) || 'null'); } catch (e) { raw = null; } return Promise.resolve(normalizeStore(raw)); }
    return new Promise(function (resolve) { st.get(KEY, function (r) { resolve(normalizeStore(r && r[KEY])); }); });
  }
  function save(store) {
    var s = normalizeStore(store), st = storage();
    if (!st) { try { root.localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* full */ } return Promise.resolve(s); }
    return new Promise(function (resolve) { var o = {}; o[KEY] = s; st.set(o, function () { resolve(s); }); });
  }

  // ── UI (Project panel → 🎨 Brand) ──
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) { return; }
      if (k === 'text') { n.textContent = str(v); } else if (k === 'class') { n.className = v; } else if (k.indexOf('on') === 0 && typeof v === 'function') { n.addEventListener(k.slice(2), v); } else if (k === 'value') { n.value = v; } else if (k === 'checked') { n.checked = !!v; } else { n.setAttribute(k, v === true ? '' : str(v)); }
    });
    (kids || []).forEach(function (c) { if (c != null) { n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); } });
    return n;
  }
  function btn(text, fn, o) { o = o || {}; return el('button', { type: 'button', class: 'sne-btn sne-btn--' + (o.variant || 'secondary') + ' sne-btn--sm', text: text, title: o.title || null, disabled: !!o.disabled, onclick: fn }); }
  function say(app, text, kind) { if (app && app.toast) { app.toast(text, kind); } }
  function readDataUrl(file) { return new Promise(function (resolve, reject) { var r = new FileReader(); r.onload = function () { resolve(String(r.result)); }; r.onerror = function () { reject(r.error); }; r.readAsDataURL(file); }); }
  function pictureSize(url) { return new Promise(function (resolve) { var im = new Image(); im.onload = function () { resolve({ w: im.naturalWidth || 1, h: im.naturalHeight || 1 }); }; im.onerror = function () { resolve({ w: 1, h: 1 }); }; im.src = url; }); }
  function download(app, blob, name) {
    if (app && app.download) { app.download(blob, name); return; }
    var a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.appendChild(a); a.click(); a.remove();
  }

  /** apply the active kit to the open project (one undo step) */
  function applyToApp(app, kit, opts) {
    if (!app || !app.commit) { return; }
    app.commit(function (d) { var out = apply(d, kit, opts); Object.keys(d).forEach(function (k) { delete d[k]; }); Object.assign(d, out); });
  }

  /** the kit editor (a <dialog>): resolves with the edited kit or null */
  function editKit(kit) {
    var k = normalize(kit || {});
    return new Promise(function (resolve) {
      var dlg = el('dialog', { class: 'wb-dialog wb-dialog--wide wbw-brand-dlg', 'aria-label': 'Edit the brand kit' });
      var name = el('input', { class: 'sne-input', type: 'text', value: k.name, 'aria-label': 'Brand name' });
      var logoImg = el('img', { class: 'wbw-logo-prev', alt: 'Logo preview', src: k.logo || null });
      var logoErr = el('p', { class: 'wb-err', role: 'alert', hidden: true });
      var file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.svg', 'aria-label': 'Logo file' });
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) { return; }
        if (f.size > MAX_LOGO_BYTES) { logoErr.textContent = 'The logo is larger than 2 MB.'; logoErr.hidden = false; return; }
        readDataUrl(f).then(function (u) {
          var c = checkLogo(u);
          if (!c.ok) { logoErr.textContent = c.error; logoErr.hidden = false; return; }
          logoErr.hidden = true;
          return pictureSize(c.url).then(function (sz) { k.logo = c.url; k.logoW = sz.w; k.logoH = sz.h; logoImg.src = c.url; });
        });
      });
      var colors = el('div', { class: 'wbw-colors' });
      function drawColors() {
        while (colors.firstChild) { colors.removeChild(colors.firstChild); }
        k.colors.forEach(function (c, i) {
          var inp = el('input', { type: 'color', class: 'wb-color', value: c, title: 'Brand colour ' + (i + 1), 'aria-label': 'Brand colour ' + (i + 1) });
          inp.addEventListener('change', function () { k.colors[i] = inp.value; });
          colors.appendChild(el('span', { class: 'wbw-color' }, [inp, el('button', { type: 'button', class: 'wbw-x', 'aria-label': 'Remove colour ' + (i + 1), title: 'Remove', text: '✕', onclick: function () { k.colors.splice(i, 1); drawColors(); } })]));
        });
        if (k.colors.length < MAX_COLORS) { colors.appendChild(btn('＋ Colour', function () { k.colors.push('#e20074'); drawColors(); }, { variant: 'ghost' })); }
      }
      drawColors();
      function sel(vals, cur, labels) { var s = el('select', { class: 'sne-input' }); vals.forEach(function (v, i) { s.appendChild(el('option', { value: v, text: labels ? labels[i] : v })); }); s.value = cur; return s; }
      var font = sel(FONTS, k.font, ['Handwriting stroke', 'Hand', 'Sans', 'Serif']), board = sel(BOARDS, k.board);
      var ink = el('input', { type: 'color', class: 'wb-color', value: k.ink || '#1f2937', 'aria-label': 'Ink colour' });
      var inkOn = el('input', { type: 'checkbox', checked: !!k.ink });
      var introOn = el('input', { type: 'checkbox', checked: k.intro.on }), introText = el('input', { class: 'sne-input', type: 'text', value: k.intro.text, placeholder: 'Tagline (empty = the brand name)' });
      var outroOn = el('input', { type: 'checkbox', checked: k.outro.on }), outroText = el('input', { class: 'sne-input', type: 'text', value: k.outro.text, placeholder: 'Thank you!' });
      var outroUrl = el('input', { class: 'sne-input', type: 'text', value: k.outro.url, placeholder: 'www.example.com (shown as text)' });
      var wmOn = el('input', { type: 'checkbox', checked: k.watermark.on }), wmCorner = sel(CORNERS, k.watermark.corner, ['Top left', 'Top right', 'Bottom left', 'Bottom right']);
      var wmOp = el('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(k.watermark.opacity), 'aria-label': 'Watermark opacity' });
      function field(label, c) { return el('label', { class: 'wb-field' }, [el('span', { text: label }), c]); }
      var form = el('div', { class: 'wb-form' }, [
        el('h2', { class: 'wb-dialog-title', text: '🎨 Brand kit' }),
        field('Name', name),
        el('div', { class: 'wbw-logo-row' }, [logoImg, el('div', { class: 'wb-form' }, [field('Logo (PNG, JPEG, WebP, GIF or SVG, ≤ 2 MB)', file), logoErr,
          k.logo ? btn('Remove the logo', function () { k.logo = ''; logoImg.removeAttribute('src'); }, { variant: 'ghost' }) : null])]),
        field('Colours (up to 8)', colors),
        el('div', { class: 'wb-row' }, [field('Font', font), field('Board', board), el('label', { class: 'wb-field' }, [el('span', { text: 'Ink' }), el('span', { class: 'wbw-inline' }, [inkOn, ink])])]),
        el('label', { class: 'wb-check' }, [introOn, ' Intro scene: the logo is drawn in, then the tagline']), introText,
        el('label', { class: 'wb-check' }, [outroOn, ' Outro scene: logo, closing line and address']), el('div', { class: 'wb-row' }, [outroText, outroUrl]),
        el('label', { class: 'wb-check' }, [wmOn, ' Watermark: the logo in a corner of every scene']), el('div', { class: 'wb-row' }, [field('Corner', wmCorner), field('Opacity', wmOp)]),
        el('div', { class: 'wb-dialog-actions' }, [btn('Cancel', function () { done(null); }, { variant: 'ghost' }), btn('💾 Save kit', function () {
          k.name = name.value; k.font = font.value; k.board = board.value; k.ink = inkOn.checked ? ink.value : '';
          k.intro = { on: introOn.checked, text: introText.value }; k.outro = { on: outroOn.checked, text: outroText.value, url: outroUrl.value };
          k.watermark = { on: wmOn.checked, corner: wmCorner.value, opacity: Number(wmOp.value) };
          done(normalize(k));
        }, { variant: 'primary' })])
      ]);
      dlg.appendChild(form);
      document.body.appendChild(dlg);
      var finished = false;
      function done(v) { if (finished) { return; } finished = true; try { dlg.close(); } catch (e) { /* closed */ } dlg.remove(); resolve(v); }
      dlg.addEventListener('cancel', function (ev) { ev.preventDefault(); done(null); });
      try { dlg.showModal(); } catch (e) { dlg.setAttribute('open', ''); }
      name.focus();
    });
  }

  /** the Project panel section: kit picker, edit, apply, intro / outro, remove, import / export */
  function panel(app) {
    var box = el('div', { class: 'wb-form wbw-brand' });
    var state = { store: normalizeStore(null) };
    function render() {
      while (box.firstChild) { box.removeChild(box.firstChild); }
      var s = state.store, kit = activeKit(s), parts = app && app.project ? brandParts(app.project()) : { intro: false, outro: false, watermarks: 0 };
      if (!s.kits.length) {
        box.appendChild(el('p', { class: 'wb-hint', text: 'A brand kit keeps your logo, colours and font in one place: apply it to any project, add an intro / outro scene and a watermark logo.' }));
      } else {
        var pick = el('select', { class: 'sne-input', 'aria-label': 'Brand kit' });
        s.kits.forEach(function (k) { pick.appendChild(el('option', { value: k.id, text: k.name })); });
        pick.value = s.active;
        pick.addEventListener('change', function () { state.store.active = pick.value; save(state.store).then(function (n) { state.store = n; render(); }); });
        var sw = el('span', { class: 'wbw-swatches', 'aria-hidden': 'true' });
        [kit.ink].concat(kit.colors).filter(Boolean).forEach(function (c) { var i = el('i'); i.style.background = c; sw.appendChild(i); });
        box.appendChild(el('div', { class: 'wbw-kit' }, [kit.logo ? el('img', { class: 'wbw-kit-logo', alt: '', src: kit.logo }) : el('span', { class: 'wbw-kit-logo wbw-kit-logo--none', text: '🎨' }), pick, sw]));
        box.appendChild(el('div', { class: 'wb-actions' }, [
          btn('✓ Apply to this project', function () { applyToApp(app, kit); say(app, '🎨 "' + kit.name + '" applied.', 'success'); render(); }, { variant: 'primary', title: 'Palette, font and board — plus the intro / outro / watermark switched on in the kit' }),
          btn('✎ Edit', function () { editKit(kit).then(function (k) { if (k) { save(upsert(state.store, k)).then(function (n) { state.store = n; render(); }); } }); }, { variant: 'ghost' })
        ]));
        box.appendChild(el('div', { class: 'wb-actions' }, [
          btn(parts.intro ? '↻ Intro scene' : '＋ Intro scene', function () { applyToApp(app, kit, { palette: false, font: false, board: false, intro: true, outro: parts.outro, watermark: parts.watermarks > 0 }); render(); }, { variant: 'ghost', title: 'The logo drawn in, the tagline written' }),
          btn(parts.outro ? '↻ Outro scene' : '＋ Outro scene', function () { applyToApp(app, kit, { palette: false, font: false, board: false, intro: parts.intro, outro: true, watermark: parts.watermarks > 0 }); render(); }, { variant: 'ghost' }),
          btn(parts.watermarks ? '↻ Watermark' : '＋ Watermark', function () { if (!kit.logo) { say(app, 'Add a logo to the kit first.', 'warning'); return; } applyToApp(app, kit, { palette: false, font: false, board: false, intro: parts.intro, outro: parts.outro, watermark: true }); render(); }, { variant: 'ghost', title: 'The logo in a corner of every scene' })
        ]));
        if (parts.intro || parts.outro || parts.watermarks) {
          box.appendChild(el('p', { class: 'wb-hint', text: 'In this project: ' + [parts.intro ? 'intro' : '', parts.outro ? 'outro' : '', parts.watermarks ? parts.watermarks + ' watermark' + (parts.watermarks === 1 ? '' : 's') : ''].filter(Boolean).join(' · ') }));
          box.appendChild(btn('Remove the brand parts', function () { if (app && app.commit) { app.commit(function (d) { var out = strip(d); Object.keys(d).forEach(function (k) { delete d[k]; }); Object.assign(d, out); }); } render(); }, { variant: 'ghost' }));
        }
      }
      var imp = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
      imp.addEventListener('change', function () {
        var f = imp.files && imp.files[0]; if (!f) { return; }
        f.text().then(function (t) { var r = importJson(state.store, t); return save(r.store).then(function (n) { state.store = n; render(); say(app, r.added + ' brand kit' + (r.added === 1 ? '' : 's') + ' imported.', 'success'); }); }).catch(function (e) { say(app, e.message, 'danger'); });
      });
      box.appendChild(el('div', { class: 'wb-actions' }, [
        btn('＋ New kit', function () { editKit({ name: 'My brand', colors: ((app && app.project && app.project().palette) || []).slice(1, 4) }).then(function (k) { if (k) { save(upsert(state.store, k)).then(function (n) { state.store = n; render(); }); } }); }, { variant: 'ghost' }),
        s.kits.length ? btn('⬇ Export', function () { download(app, new Blob([exportJson(state.store)], { type: 'application/json' }), 'whiteboard-brand-kits.json'); }, { variant: 'ghost' }) : null,
        btn('⬆ Import…', function () { imp.value = ''; imp.click(); }, { variant: 'ghost' }),
        kit ? btn('🗑', function () {
          var ask = root.SNEUI && root.SNEUI.confirm ? root.SNEUI.confirm('Delete the brand kit "' + kit.name + '"?', { title: 'Delete brand kit', danger: true, okLabel: 'Delete' }) : Promise.resolve(root.confirm('Delete the brand kit?'));
          ask.then(function (ok) { if (ok) { save(remove(state.store, kit.id)).then(function (n) { state.store = n; render(); }); } });
        }, { variant: 'ghost', title: 'Delete this kit' }) : null, imp
      ]));
    }
    render();
    load().then(function (s) { state.store = s; render(); });
    // keep the section open across the inspector's redraws (every change redraws the Project panel)
    setTimeout(function () {
      var d = box.closest ? box.closest('details') : null;
      if (d) { d.addEventListener('toggle', function () { api.wantOpen = d.open; }); }
    }, 0);
    return box;
  }

  var api = { KEY: KEY, MAX_LOGO_BYTES: MAX_LOGO_BYTES, FONTS: FONTS, BOARDS: BOARDS, CORNERS: CORNERS,
    checkLogo: checkLogo, normalize: normalize, normalizeStore: normalizeStore, activeKit: activeKit, upsert: upsert, remove: remove,
    exportJson: exportJson, importJson: importJson, apply: apply, strip: strip, brandParts: brandParts, isBrandId: isBrandId,
    introScene: introScene, outroScene: outroScene, watermarkElement: watermarkElement, paletteOf: paletteOf,
    load: load, save: save, panel: panel, editKit: editKit, applyToApp: applyToApp, wantOpen: false };
  return api;
});
