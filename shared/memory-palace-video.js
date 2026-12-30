/**
 * 🏛 Memory palace → whiteboard video. Pure: no DOM, no network. Classic script (self.SNEPalaceVideo), also module.exports.
 *
 * build(palace, opts) → { project, json, notes, stats, layout }: a whiteboard project (format sne-whiteboard) in which a character walks
 * from station to station while the walk script is narrated: intro → (zone →) station scenes → end. The modes are the guided walk's
 * (SNEPalaceLearn.walkScript): study = the items with the narration, recall = the place first and the items after a pause, blind = places only.
 * Item pictures (Item.art) and station photos are drawn too; an item without a picture gets a numbered circle.
 *
 * The JSON is written raw: the whiteboard core's toJSON() drops the motion fields while the motion module isn't loaded, and this page
 * does not need either module. The whiteboard page validates the file when it opens it. Needs SNEPalace, SNEPalaceLearn and
 * SNEWhiteboardLibrary (whiteboard/library.js); a page loads the library on demand.
 *
 * opts: mode (study), reverse, from, to (station numbers), character (standing), size (hd | ppt | square | vertical), board (paper),
 * voice (true), lang, rate, captions (false), zones (true), perScene (3, items per scene), photos (true), pause (seconds per station, 5),
 * tint (true: pale zone colour behind each station on the white board), hasIcon (fn: does the icon exist?), library, id.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEPalaceVideo = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ── loading ──
  function globals() { return typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : {}); }
  function load(name, file) {
    var g = globals();
    if (g[name]) { return g[name]; }
    if (typeof require === 'function') { try { return require(file); } catch (e) { return null; } }
    return null;
  }
  function C() { var c = load('SNEPalace', './memory-palace-core.js'); if (!c) { throw new Error('memory-palace-core.js is not loaded'); } return c; }
  function L() { var l = load('SNEPalaceLearn', './memory-palace-learn.js'); if (!l) { throw new Error('memory-palace-learn.js is not loaded'); } return l; }
  function LIB(o) {
    var l = (o && o.library) || load('SNEWhiteboardLibrary', '../whiteboard/library.js');
    if (!l) { throw new Error('whiteboard/library.js is not loaded'); }
    return l;
  }

  // ── constants ──
  var LINE_H = 1.28;               // the whiteboard's line height
  var TEXT_W = 0.62;               // width of one character as a share of the font size (a little wide on purpose)
  var MAX_IMAGE_CHARS = 20 * 1024 * 1024;   // data URLs in one project (characters ≈ bytes)
  var SIZES = [
    { id: 'hd', label: 'Widescreen 16:9 (1920 × 1080)', w: 1920, h: 1080 },
    { id: 'ppt', label: 'Slides 16:9 (1600 × 900)', w: 1600, h: 900 },
    { id: 'square', label: 'Square (1080 × 1080)', w: 1080, h: 1080 },
    { id: 'vertical', label: 'Vertical 9:16 (1080 × 1920)', w: 1080, h: 1920 }
  ];
  var MODES = ['study', 'recall', 'blind'];
  var BOARDS = ['paper', 'white', 'grid', 'glass', 'chalk', 'blueprint'];
  var DARK = { chalk: 1, blueprint: 1 };
  var INK = { white: '#1f2937', paper: '#2b2a28', grid: '#1f2937', glass: '#1f2937', chalk: '#f1f5f9', blueprint: '#e0f2fe' };
  var CHARACTER_IDS = ['standing', 'woman', 'man-beard', 'person-afro', 'person-hijab', 'person-braids', 'it-admin', 'older-person', 'child', 'robot'];
  var DEFAULTS = { mode: 'study', reverse: false, character: 'standing', size: 'hd', board: 'paper', voice: true, lang: 'en', rate: 1,
    captions: false, zones: true, perScene: 3, photos: true, pause: 5, tint: true };
  var PINK = '#e20074';

  // ── small helpers ──
  function str(v) { return v == null ? '' : String(v); }
  function oneLine(v) { return str(v).replace(/\s+/g, ' ').trim(); }
  function num(v, lo, hi, d) { v = +v; if (!isFinite(v)) { return d; } return v < lo ? lo : v > hi ? hi : v; }
  function r(v) { return Math.round(v); }
  function slug(v) { var s = oneLine(v).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); return s || 'palace'; }
  function hexOf(name) { var h = C().COLOR_HEX; return h[name] || (/^#[0-9a-f]{6}$/i.test(str(name)) ? str(name).toLowerCase() : h.pink); }
  /** a hex colour mixed with white (k = 0 the colour, 1 white) */
  function mix(hex, k) {
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!m) { return '#ffffff'; }
    function ch(h) { var v = parseInt(h, 16); return Math.max(0, Math.min(255, Math.round(v + (255 - v) * k))); }
    return '#' + [m[1], m[2], m[3]].map(function (h) { var s = ch(h).toString(16); return s.length < 2 ? '0' + s : s; }).join('');
  }
  function sizeOf(id) {
    for (var i = 0; i < SIZES.length; i++) { if (SIZES[i].id === id) { return SIZES[i]; } }
    return SIZES[0];
  }
  function uid() { return 'pw' + Date.now().toString(36) + Math.floor(Math.random() * 1e8).toString(36); }

  function options(o) {
    o = o || {};
    var d = DEFAULTS, mode = MODES.indexOf(o.mode) >= 0 ? o.mode : d.mode;
    return {
      mode: mode, reverse: o.reverse === true, from: o.from, to: o.to, character: str(o.character) || d.character, size: sizeOf(o.size).id,
      board: BOARDS.indexOf(o.board) >= 0 ? o.board : d.board, voice: o.voice !== false,
      lang: /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(str(o.lang)) ? str(o.lang) : d.lang, rate: num(o.rate, 0.5, 2, d.rate),
      captions: o.captions === true, zones: o.zones !== false, perScene: r(num(o.perScene, 1, 6, d.perScene)), photos: o.photos !== false,
      pause: num(o.pause, 1, 60, d.pause), tint: o.tint !== false, hasIcon: typeof o.hasIcon === 'function' ? o.hasIcon : null, library: o.library || null,
      id: str(o.id)
    };
  }

  // ── text measuring (the whiteboard wraps with the font's real widths; this estimate is a little wider) ──
  function wrapLines(text, w, size) {
    var max = Math.max(1, Math.floor(w / (size * TEXT_W))), lines = [];
    str(text).split(/\r?\n/).forEach(function (para) {
      var words = para.split(/\s+/).filter(Boolean), cur = '';
      if (!words.length) { lines.push(''); return; }
      words.forEach(function (wd) {
        while (wd.length > max) {   // a word longer than a line is broken, never cut
          if (cur) { lines.push(cur); cur = ''; }
          lines.push(wd.substring(0, max));
          wd = wd.substring(max);
        }
        var t = cur ? cur + ' ' + wd : wd;
        if (cur && t.length > max) { lines.push(cur); cur = wd; } else { cur = t; }
      });
      lines.push(cur);
    });
    return lines;
  }
  /** the text at its size, or smaller until it fits maxLines (never below min; the lines then run on) */
  function fit(text, w, size, o) {
    o = o || {};
    var s = Math.max(1, size), min = Math.max(1, o.min || 10), maxLines = o.maxLines || 99;
    var lines = wrapLines(text, w, s);
    while (lines.length > maxLines && s > min) { s = Math.max(min, Math.floor(s * 0.93)); lines = wrapLines(text, w, s); }
    return { lines: lines, size: s, h: r(lines.length * s * LINE_H) };
  }
  function tdur(chars, per, base, max) { return r(Math.min(max, per * chars + base)); }

  // ── layout of one picture size ──
  function frame(sizeId) {
    var S = sizeOf(sizeId), W = S.w, H = S.h, k = Math.min(W, H) / 1080;
    var tall = H >= W * 1.25, land = W >= H * 1.25;
    var f = { id: S.id, W: W, H: H, k: k, tall: tall, land: land, layout: tall ? 'stack' : 'side' };
    f.m = r(W * (tall ? 0.055 : land ? 0.045 : 0.05));
    f.gap = r(20 * k);
    f.minSize = r(26 * k);
    f.metaSize = r((land ? 34 : 30) * k);
    f.titleSize = r((land ? 84 : tall ? 78 : 64) * k);
    f.descSize = r((land ? 40 : tall ? 38 : 34) * k);
    f.itemSize = r((land ? 46 : tall ? 46 : 40) * k);
    f.tile = r((land ? 130 : tall ? 150 : 110) * k);
    if (tall) {
      var th = r(H * 0.19);
      f.char = { h: th, w: r(th * 0.625), x: f.m, y: r(H * 0.735) };
      f.col = { x: f.m, y: r(H * 0.04), w: W - 2 * f.m, bottom: r(H * 0.715) };
      f.photo = { x: f.char.x + f.char.w + r(W * 0.03), y: f.char.y, h: f.char.h };
      f.photo.w = W - f.m - f.photo.x;
      f.strip = { x: f.m, y: r(H * 0.945), w: W - 2 * f.m, h: r(H * 0.045) };
    } else {
      var ch = r(H * (land ? 0.5 : 0.46)), cx;
      f.char = { h: ch, w: r(ch * 0.625), x: f.m, y: r(H * 0.9) - ch };
      cx = f.m + f.char.w + r(W * 0.03);
      f.col = { x: cx, y: r(H * 0.045), w: W - f.m - cx, bottom: r(H * 0.905) };
      f.strip = { x: f.m, y: r(H * 0.93), w: W - 2 * f.m, h: r(H * 0.062) };
    }
    return f;
  }
  // ── elements (plain whiteboard elements; the page fills in the rest of the defaults) ──
  function timing(e, o) {
    if (o.drawMs) { e.drawMs = o.drawMs; }
    if (o.startMs != null) { e.startMs = o.startMs; }
    if (o.cue) { e.cue = o.cue; }
    return e;
  }
  function textEl(text, x, y, w, fitted, o) {
    o = o || {};
    // the lines are broken here, so the whiteboard shows as many lines as the layout made room for
    var shown = fitted.lines && fitted.lines.length > 1 ? fitted.lines.join('\n') : text;
    var e = { kind: 'text', text: shown, x: r(x), y: r(y), w: r(w), h: Math.max(4, fitted.h), size: fitted.size, align: o.align || 'left', effect: o.effect || 'write' };
    if (o.color) { e.color = o.color; }
    if (o.font) { e.font = o.font; }
    return timing(e, o);
  }
  function shapeEl(shape, x, y, w, h, o) {
    var e = { kind: 'shape', shape: shape, x: r(x), y: r(y), w: r(w), h: r(h), stroke: o.stroke || 4, fill: o.fill || 'none', effect: o.effect || 'draw' };
    if (o.color) { e.color = o.color; }
    return timing(e, o);
  }
  function iconEl(name, x, y, s, o) {
    var e = { kind: 'icon', icon: name, x: r(x), y: r(y), w: r(s), h: r(s), stroke: o.stroke || 2.5, effect: o.effect || 'draw' };
    if (o.color) { e.color = o.color; }
    if (o.from) { e.from = { x: r(o.from.x), y: r(o.from.y) }; }
    return timing(e, o);
  }

  // ── scenes ──
  function newScene(c, title) {
    var id = 'sc' + (++c.k);
    var S = { id: id, title: title, boxes: [], n: 0, est: 0,
      sc: { id: id, title: title, narration: '', minMs: 3000, holdMs: 1200, transition: 'none', transitionMs: 700, camera: 'static', elements: [] } };
    S.add = function (el, group) {
      S.n++; el.id = id + 'e' + S.n; el.z = S.n;
      S.sc.elements.push(el);
      S.boxes.push({ id: el.id, group: group || '', kind: el.kind, x: el.x, y: el.y, w: el.w, h: el.h });
      return el;
    };
    c.scenes.push(S);
    return S;
  }
  function tokens(text) { return str(text).split(/\s+/).filter(function (t) { return t !== ''; }); }
  function estimateMs(text, rate) { return r(tokens(text).length * 400 / (rate || 1)); }   // the whiteboard counts 150 words a minute
  function finish(c, S, o) {
    var sc = S.sc, est = estimateMs(o.narration, c.o.rate);
    sc.narration = o.narration || '';
    sc.minMs = c.o.voice ? 2500 : Math.max(3500, est + 400);
    sc.holdMs = o.holdMs == null ? 1200 : r(o.holdMs);
    sc.transition = o.transition || 'none';
    if (o.bg) { sc.bg = o.bg; }
    S.est = Math.max(sc.minMs, est + 200) + sc.holdMs + (sc.transition === 'none' ? 0 : sc.transitionMs);
    return S;
  }

  // ── the route strip: one picture with a dot per walked station, and the footprints on the one you are at ──
  function stripGeom(f, n) {
    var s = f.strip, pad = r(s.h * 0.55), usable = Math.max(1, s.w - 2 * pad), step = n > 1 ? usable / (n - 1) : 0;
    return { pad: pad, step: step, x: function (i) { return n > 1 ? pad + step * (i - 1) : s.w / 2; } };
  }
  function f1(v) { return Math.round(v * 10) / 10; }
  function stripSvg(c, cur, hi, plainAs) {
    var f = c.f, st = c.stations, n = st.length, g = stripGeom(f, n), s = f.strip, cy = s.h / 2;
    var dotR = Math.max(2.4 * f.k, Math.min(9 * f.k, g.step ? g.step * 0.32 : 9 * f.k)), sw = Math.max(2, 3.2 * f.k);
    var ring = Math.min(s.h * 0.46, Math.max(dotR * 2.2, 14 * f.k));
    var out = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + s.w + ' ' + s.h + '">'], i;
    function state(k) {
      if (cur) { return k < cur ? 'done' : k === cur ? 'now' : 'todo'; }
      if (hi) { return k >= hi[0] && k <= hi[1] ? 'done' : 'todo'; }
      return plainAs || 'plain';
    }
    for (i = 1; i < n; i++) {
      var solid = state(i) === 'done' && (state(i + 1) === 'done' || state(i + 1) === 'now');
      out.push('<line x1="' + f1(g.x(i)) + '" y1="' + f1(cy) + '" x2="' + f1(g.x(i + 1)) + '" y2="' + f1(cy) + '" stroke="' +
        (solid ? hexOf(st[i - 1].zoneColor) : '#94a3b8') + '" stroke-width="' + f1(sw) + '"' + (solid ? '' : ' opacity="0.45"') + '/>');
    }
    for (i = 1; i <= n; i++) {
      var sx = state(i), zc = hexOf(st[i - 1].zoneColor);
      if (sx === 'now') {
        out.push('<circle cx="' + f1(g.x(i)) + '" cy="' + f1(cy) + '" r="' + f1(ring) + '" fill="#ffffff" stroke="' + PINK + '" stroke-width="' + f1(sw) + '"/>');
      } else {
        out.push('<circle cx="' + f1(g.x(i)) + '" cy="' + f1(cy) + '" r="' + f1(dotR) + '" fill="' + zc + '"' +
          (sx === 'todo' ? ' opacity="0.38"' : sx === 'plain' ? ' opacity="0.8"' : '') + '/>');
      }
    }
    out.push('</svg>');
    return { svg: out.join(''), ring: ring };
  }
  /** cur = the station number now (1-based, 0 = none), hi = [first, last] of a zone to light up, prev = the station before (the footprints walk from there) */
  function emitStrip(S, c, cur, hi, prev, plainAs) {
    var f = c.f, s = f.strip, g = stripGeom(f, c.stations.length), sv = stripSvg(c, cur, hi, plainAs);
    S.add({ kind: 'svg', x: s.x, y: s.y, w: s.w, h: s.h, svg: sv.svg, effect: 'fade', startMs: 0, drawMs: 600 }, 'strip');
    if (cur && c.hasIcon('footprints')) {
      var ws = r(sv.ring * 1.25), y = s.y + s.h / 2 - ws / 2, x = s.x + g.x(cur) - ws / 2;
      var fx = prev ? s.x + g.x(prev) - ws / 2 : s.x - ws;
      S.add(iconEl('footprints', x, y, ws, { color: PINK, stroke: 2.5, effect: 'slide', from: { x: fx, y: y }, startMs: 400, drawMs: 900 }), 'walker');
    }
  }

  // ── the character ──
  function emitChar(S, c, o) {
    var f = c.f, el = null;
    try {
      el = c.lib.element('character', c.character, { x: f.char.x, y: f.char.y, h: f.char.h, color: c.ink, expression: o.expression || 'happy', pose: o.pose || 'stand', size: f.id });
    } catch (e) { el = null; }
    if (!el) { c.noChar = true; return null; }
    el.x = f.char.x; el.y = f.char.y;
    el.effect = o.quick ? 'fade' : 'draw'; el.startMs = 0; el.drawMs = o.quick ? 300 : 700;
    el.motion = o.motion || [];
    return S.add(el, 'char');
  }

  // ── pictures of items ──
  function imageOk(src) { return /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,[A-Za-z0-9+\/=\s]+$/i.test(str(src)); }
  function budget(c, text) { var n = str(text).length; if (c.bytes + n > MAX_IMAGE_CHARS) { return false; } c.bytes += n; return true; }
  /** draws the picture of an item in a square tile; returns the kind drawn, '' when it can't be (the caller draws a numbered circle) */
  function emitArt(S, c, art, x, y, s, cue, group) {
    var f = c.f, hx = art.color ? hexOf(art.color) : c.zoneHx, light = mix(hx, 0.86), sw = Math.max(2, 3 * f.k), e;
    if (art.kind === 'icon') {
      if (!c.hasIcon(art.name)) { c.unknownIcons++; return ''; }
      S.add(shapeEl('circle', x, y, s, s, { color: hx, fill: light, stroke: sw, effect: 'pop', drawMs: 420, cue: cue }), group);
      var is = r(s * 0.56);
      S.add(iconEl(art.name, x + (s - is) / 2, y + (s - is) / 2, is, { color: hx, stroke: 2.5, effect: 'draw', drawMs: 900, cue: cue }), group);
      return 'icon';
    }
    if (art.kind === 'emoji') {
      S.add(shapeEl('circle', x, y, s, s, { color: hx, fill: light, stroke: sw, effect: 'pop', drawMs: 420, cue: cue }), group);
      var es = r(s * 0.5), eh = r(es * LINE_H);
      S.add(textEl(art.emoji, x, y + (s - eh) / 2, s, { size: es, h: eh }, { align: 'center', font: 'sans', effect: 'pop', drawMs: 450, cue: cue }), group);
      return 'emoji';
    }
    if (art.kind === 'svg') {
      if (!budget(c, art.data)) { c.skippedArt++; return ''; }
      S.add(shapeEl('roundrect', x, y, s, s, { color: hx, fill: light, stroke: sw, effect: 'pop', drawMs: 420, cue: cue }), group);
      var pad = r(s * 0.08);
      e = { kind: 'svg', svg: art.data, x: r(x + pad), y: r(y + pad), w: s - 2 * pad, h: s - 2 * pad, effect: 'draw' };
      if (c.dark) { e.color = '#1f2937'; }   // currentColor in a sketch must read on the light tile
      S.add(timing(e, { drawMs: 1500, cue: cue }), group);
      return 'svg';
    }
    if (art.kind === 'photo') {
      if (!imageOk(art.data) || !budget(c, art.data)) { c.skippedArt++; return ''; }
      S.add(timing({ kind: 'image', src: art.data, x: r(x), y: r(y), w: s, h: s, effect: 'fade' }, { drawMs: 700, cue: cue }), group);
      S.add(shapeEl('roundrect', x, y, s, s, { color: hx, fill: 'none', stroke: sw, effect: 'draw', drawMs: 600, cue: cue }), group);
      return 'photo';
    }
    return '';
  }

  // ── one item as a row: a tile (picture or number), its text and its detail ──
  function makeRow(c, it, idx, wid) {
    var f = c.f, gap = r(18 * f.k), tile = f.tile, tw = Math.max(r(wid - tile - gap), r(140 * f.k));
    var main = oneLine(it.text), sub = oneLine(it.detail);
    if (!main && sub) { main = sub; sub = ''; }
    if (!main && !sub) { main = oneLine(it.image); }
    var t = main ? fit(main, tw, f.itemSize, { maxLines: 3, min: f.minSize }) : null;
    var d = sub ? fit(sub, tw, r(f.itemSize * 0.72), { maxLines: 2, min: r(f.minSize * 0.85) }) : null;
    var body = (t ? t.h : 0) + (d ? d.h + r(4 * f.k) : 0);
    return { it: it, idx: idx, tile: tile, gap: gap, tw: tw, main: main, sub: sub, t: t, d: d, body: body, h: Math.max(tile, body) };
  }
  function emitRow(S, c, row, x, y, cue, group) {
    var f = c.f, art = row.it.art, drawn = '';
    if (art && typeof art === 'object') { drawn = emitArt(S, c, art, x, y, row.tile, cue, group); }
    if (drawn) { c.art[drawn]++; } else {
      var zc = c.zoneHx, d = row.tile, ns = r(d * 0.44), nh = r(ns * LINE_H);
      S.add(shapeEl('circle', x, y, d, d, { color: zc, fill: mix(zc, 0.86), stroke: Math.max(2, 3 * f.k), effect: 'pop', drawMs: 420, cue: cue }), group);
      S.add(textEl(String(row.idx + 1), x, y + (d - nh) / 2, d, { size: ns, h: nh }, { align: 'center', color: zc, drawMs: 350, cue: cue }), group);
      c.art.badge++;
    }
    var tx = x + row.tile + row.gap, ty = y + Math.max(0, r((row.h - row.body) / 2));
    if (row.t) { S.add(textEl(row.main, tx, ty, row.tw, row.t, { cue: cue, drawMs: tdur(row.main.length, 30, 300, 1400) }), group); ty += row.t.h + r(4 * f.k); }
    if (row.d) { S.add(textEl(row.sub, tx, ty, row.tw, row.d, { color: c.subInk, cue: cue, drawMs: tdur(row.sub.length, 22, 300, 1800) }), group); }
  }
  /** rows → scenes: [[row indexes]…]; the first scene may hold none (the header alone fills it), a row too big for any scene stands alone */
  function pack(n, hFirst, hCont, availFirst, availCont, perScene, gap, allowEmpty) {
    var chunks = [], cur = [], used = 0, scene = 0, i, avail, h, need;
    for (i = 0; i < n; i++) {
      avail = scene === 0 ? availFirst : availCont; h = scene === 0 ? hFirst[i] : hCont[i];
      need = cur.length ? h + gap : h;
      if (cur.length >= perScene || used + need > avail) {
        if (cur.length) { chunks.push(cur); cur = []; used = 0; scene++; h = hCont[i]; need = h; }
        else if (scene === 0 && allowEmpty !== false) { chunks.push([]); scene++; h = hCont[i]; need = h; }
      }
      cur.push(i); used += need;
    }
    if (cur.length || !chunks.length) { chunks.push(cur); }
    return chunks;
  }

  // ── narration and cues ──
  function normWord(w) { return str(w).toLowerCase().replace(/[^0-9a-zÀ-ɏͰ-ϿЀ-ӿ]+/g, ''); }
  function occurrences(words, parts) {
    var n = 0, i, k, ok;
    for (i = 0; i + parts.length <= words.length; i++) {
      ok = true;
      for (k = 0; k < parts.length; k++) { if (words[i + k] !== parts[k]) { ok = false; break; } }
      if (ok) { n++; }
    }
    return n;
  }
  /** a short phrase of the item text (1–3 words) that is spoken exactly once in the narration, else '' (then the item just follows the one before) */
  function cueFor(narrationWords, text) {
    var tk = tokens(text), s, len, win, parts;
    for (s = 0; s < tk.length && s < 4; s++) {
      for (len = 1; len <= 3 && s + len <= tk.length; len++) {
        win = tk.slice(s, s + len); parts = win.map(normWord);
        if (parts.some(function (p) { return !p; })) { break; }
        if (occurrences(narrationWords, parts) === 1) { return win.join(' '); }
      }
    }
    return '';
  }
  function cuesFor(narration, rows) {
    var words = tokens(narration).map(normWord);
    return rows.map(function (row) { return row.main ? cueFor(words, row.main) : ''; });
  }
  // the parts of a station's narration are the guided walk's own sentences (L().say / L().sentence), so a split station reads like an unsplit one
  function pics(items) {
    return items.filter(function (i) { return str(i.image).trim(); }).map(function (i) { return L().sentence('Picture it: ' + str(i.image).trim()); }).join(' ');
  }
  function sayPart(items, first) { var s = L().say(items); return s ? (first ? 'Here you placed: ' : 'Also here: ') + s : ''; }

  // ── the header of a station scene: where you are, the name, the description ──
  function metaLine(st) { return 'Station ' + st.number + ' of ' + st.total + (oneLine(st.zone) ? ' · ' + oneLine(st.zone) : ''); }
  function headerPlan(c, st, o) {
    var f = c.f, x = f.col.x, w = f.col.w, y = f.col.y, parts = [], zc = c.tx(hexOf(st.zoneColor)), mark = null;
    var meta = metaLine(st) + (o.tag ? ' · ' + o.tag : '');
    var m = fit(meta, w, f.metaSize, { maxLines: 2, min: r(f.minSize * 0.8) });
    parts.push({ group: 'meta', text: meta, fitted: m, x: x, y: y, w: w, color: zc, drawMs: tdur(meta.length, 22, 300, 1500) });
    y += m.h + r(6 * f.k);
    if (st.marker && !o.compact && !o.noMarker) {
      var isz = r(f.metaSize * 1.1), mg = r(12 * f.k), mw = w - isz - mg, mt = 'Marker: ' + oneLine(st.marker);
      var mf = fit(mt, mw, r(f.metaSize * 0.92), { maxLines: 2, min: r(f.minSize * 0.8) });
      mark = { icon: { x: x, y: y, s: isz }, text: mt, fitted: mf, x: x + isz + mg, y: y, w: mw };
      y += Math.max(isz, mf.h) + r(6 * f.k);
    }
    var ts = o.big ? r(f.titleSize * 1.25) : o.compact ? r(f.titleSize * 0.78) : f.titleSize;
    var tname = oneLine(st.name) || ('Station ' + st.number), t = fit(tname, w, ts, { maxLines: 2, min: f.minSize });
    parts.push({ group: 'title', text: tname, fitted: t, x: x, y: y, w: w, color: zc, drawMs: tdur(tname.length, 40, 400, 1600) });
    y += t.h + r(8 * f.k);
    if (o.desc && oneLine(st.description)) {
      var dtxt = oneLine(st.description), df = fit(dtxt, w, f.descSize, { maxLines: 3, min: f.minSize });
      parts.push({ group: 'desc', text: dtxt, fitted: df, x: x, y: y, w: w, color: null, drawMs: tdur(dtxt.length, 20, 300, 2200) });
      y += df.h + r(8 * f.k);
    }
    return { parts: parts, mark: mark, bottom: y + f.gap };
  }
  function emitHeader(S, c, plan) {
    plan.parts.forEach(function (p) {
      S.add(textEl(p.text, p.x, p.y, p.w, p.fitted, { color: p.color, drawMs: p.drawMs }), p.group);
      if (p.group === 'meta' && plan.mark) {
        var m = plan.mark;
        if (c.hasIcon('star')) { S.add(iconEl('star', m.icon.x, m.icon.y, m.icon.s, { color: c.amber, stroke: 2.5, drawMs: 700 }), 'marker'); }
        S.add(textEl(m.text, m.x, m.y, m.w, m.fitted, { color: c.amber, drawMs: tdur(m.text.length, 22, 300, 1500) }), 'marker');
      }
    });
  }

  // ── recall: the places first, as empty circles ──
  function slotsPlan(c, w, count, avail) {
    var f = c.f, d = f.tile, gap = r(18 * f.k), label = 'What did you place here?';
    var q = fit(label, w, f.itemSize, { maxLines: 2, min: f.minSize });
    var cols = Math.max(1, Math.floor((w + gap) / (d + gap)));
    var rowsFit = Math.max(1, Math.floor((avail - q.h) / (d + gap)));
    return { label: label, q: q, cols: cols, show: Math.min(count, cols * Math.min(2, rowsFit)), count: count, d: d, gap: gap, w: w };
  }
  function emitSlots(S, c, sp, y) {
    var f = c.f, x = f.col.x, zc = c.zoneHx, tcol = c.tx(zc), qs = r(sp.d * 0.5), qh = r(qs * LINE_H), i;
    S.add(textEl(sp.label, x, y, sp.w, sp.q, { drawMs: tdur(sp.label.length, 30, 300, 1400) }), 'prompt');
    y += sp.q.h + sp.gap;
    for (i = 0; i < sp.show; i++) {
      var sx = x + (i % sp.cols) * (sp.d + sp.gap), sy = y + Math.floor(i / sp.cols) * (sp.d + sp.gap);
      S.add(shapeEl('circle', sx, sy, sp.d, sp.d, { color: zc, fill: mix(zc, 0.9), stroke: Math.max(2, 3 * f.k), effect: 'pop', drawMs: 420 }), 'slot' + (i + 1));
      S.add(textEl('?', sx, sy + (sp.d - qh) / 2, sp.d, { size: qs, h: qh }, { align: 'center', color: tcol, drawMs: 300 }), 'slot' + (i + 1));
    }
    if (sp.count > sp.show) {
      var more = '+ ' + (sp.count - sp.show) + ' more', mf = fit(more, sp.w, f.descSize, { maxLines: 1, min: f.minSize });
      S.add(textEl(more, x, y + Math.ceil(sp.show / sp.cols) * (sp.d + sp.gap), sp.w, mf, { color: c.subInk, drawMs: 500 }), 'prompt');
    }
  }

  // ── the photo of a station ──
  function photoBox(c, bottom) {
    var f = c.f;
    if (f.layout === 'stack') { return { x: f.photo.x, y: f.photo.y, w: f.photo.w, h: f.photo.h, itemsW: f.col.w }; }
    if (!f.land) { return null; }
    var iw = r(f.col.w * 0.6), g = r(28 * f.k), x = f.col.x + iw + g, w = f.col.x + f.col.w - x, h = Math.min(f.col.bottom - bottom, r(w * 0.75));
    return h > 80 * f.k ? { x: x, y: bottom, w: w, h: h, itemsW: iw } : null;
  }
  /** the station photo and where it goes, or null (off, none, no room in this layout, or over the size budget) */
  function photoFor(c, st, bottom) {
    if (!c.o.photos || !st.photo) { return { box: null }; }
    var pb = photoBox(c, bottom);
    if (!pb) { c.photoLayoutSkips++; return { box: null }; }
    if (!imageOk(st.photo) || !budget(c, st.photo)) { c.skippedPhotos++; return { box: pb, photo: null }; }
    return { box: pb, photo: { x: pb.x, y: pb.y, w: pb.w, h: pb.h, src: st.photo } };
  }
  function emitPhoto(S, c, ph) {
    var f = c.f;
    S.add(timing({ kind: 'image', src: ph.src, x: ph.x, y: ph.y, w: ph.w, h: ph.h, effect: 'fade' }, { drawMs: 900 }), 'photo');
    S.add(shapeEl('roundrect', ph.x, ph.y, ph.w, ph.h, { color: c.zoneHx, fill: 'none', stroke: Math.max(3, 5 * f.k), effect: 'draw', drawMs: 900 }), 'photo');
  }

  // ── one station scene (every mode builds its scenes with this) ──
  function renderStation(c, st, p) {
    var f = c.f, S = newScene(c, p.title), y, motion = [];
    c.zoneHx = hexOf(st.zoneColor);
    if (p.walk) { motion.push({ type: 'walk-in', startMs: 0, durationMs: 1100, from: 'left' }); }
    if (p.pointCue) { motion.push({ type: 'point', cue: p.pointCue, durationMs: 1800 }); }
    motion.push({ type: 'blink', repeat: 'loop' });
    emitChar(S, c, { motion: motion, quick: !p.walk });
    emitStrip(S, c, st.step, null, p.walk ? st.step - 1 : st.step);
    emitHeader(S, c, p.hd);
    y = p.hd.bottom;
    (p.rows || []).forEach(function (row, i) {
      emitRow(S, c, row, f.col.x, y, p.cues ? p.cues[i] : '', 'item' + (row.idx + 1));
      y += row.h + c.rowGap;
    });
    if (p.slots) { emitSlots(S, c, p.slots, y); }
    if (p.photo) { emitPhoto(S, c, p.photo); }
    return finish(c, S, { narration: p.narration, holdMs: p.hold, transition: p.transition || 'slide-left', bg: p.bg });
  }
  function tintOf(c, st) { return c.o.tint && c.o.board === 'white' ? mix(hexOf(st.zoneColor), 0.94) : null; }
  function firstCue(cues) { for (var i = 0; i < cues.length; i++) { if (cues[i]) { return cues[i]; } } return ''; }

  /** the items of a station over one or more scenes; head = the header plans of the first and the next scenes */
  function itemScenes(c, st, o) {
    var f = c.f, items = st.items, sizeOfRows = function (rows) { return rows.map(function (x) { return x.h; }); };
    var wFirst = o.wFirst || f.col.w;
    var rowsA = items.map(function (it, k) { return makeRow(c, it, k, wFirst); });
    var rowsB = wFirst === f.col.w ? rowsA : items.map(function (it, k) { return makeRow(c, it, k, f.col.w); });
    var chunks = pack(items.length, sizeOfRows(rowsA), sizeOfRows(rowsB), f.col.bottom - o.head[0].bottom, f.col.bottom - o.head[1].bottom, c.o.perScene, c.rowGap, o.allowEmpty);
    var single = chunks.length === 1, seenItems = false, out = [];
    chunks.forEach(function (ids, ci) {
      var first = ci === 0, rows = ids.map(function (i) { return first ? rowsA[i] : rowsB[i]; }), its = ids.map(function (i) { return items[i]; });
      var firstItems = ids.length > 0 && !seenItems, narration;
      if (ids.length) { seenItems = true; }
      narration = o.narrate(its, { first: first, firstItems: firstItems, single: single });
      var cues = cuesFor(narration, rows);
      out.push({ rows: rows, cues: cues, pointCue: firstCue(cues), narration: narration, first: first, last: ci === chunks.length - 1, hd: first ? o.head[0] : o.head[1] });
    });
    return out;
  }

  // ── study: everything is shown and told ──
  function planStudy(c, st) {
    var f = c.f, hd1 = headerPlan(c, st, { desc: true }), hd2 = headerPlan(c, st, { compact: true, tag: 'continued' });
    var pf = photoFor(c, st, hd1.bottom), tint = tintOf(c, st);
    var list = itemScenes(c, st, {
      head: [hd1, hd2], wFirst: pf.box ? pf.box.itemsW : 0,
      narrate: function (its, k) {
        if (k.single) { return st.say; }
        return [k.first ? st.cue : '', sayPart(its, k.firstItems), pics(its)].filter(Boolean).join(' ');
      }
    });
    list.forEach(function (s, i) {
      renderStation(c, st, { title: i === 0 ? 'Station ' + st.number + ': ' + oneLine(st.name) : oneLine(st.name) + ' (continued)', hd: s.hd, rows: s.rows, cues: s.cues,
        pointCue: s.pointCue, walk: i === 0, photo: i === 0 ? pf.photo : null, narration: s.narration, hold: s.last ? c.o.pause * 1000 : 1200,
        transition: i === 0 ? 'slide-left' : 'fade', bg: tint });
    });
  }

  // ── recall: the place and empty circles, a pause to remember, then the items ──
  function planRecall(c, st) {
    var f = c.f, items = st.items, hd1 = headerPlan(c, st, { desc: true }), hd2 = headerPlan(c, st, { compact: true, tag: 'the items', noMarker: true });
    var pf = photoFor(c, st, hd1.bottom), tint = tintOf(c, st);
    var sp = items.length ? slotsPlan(c, pf.box ? pf.box.itemsW : f.col.w, items.length, f.col.bottom - hd1.bottom) : null;
    renderStation(c, st, { title: 'Station ' + st.number + ': ' + oneLine(st.name), hd: hd1, slots: sp, walk: true, photo: pf.photo, bg: tint, transition: 'slide-left',
      narration: items.length ? st.cue : [st.cue, st.reveal].filter(Boolean).join(' '), hold: items.length ? c.o.pause * 2000 : 1500 });
    if (!items.length) { return; }
    var list = itemScenes(c, st, {
      head: [hd2, hd2], allowEmpty: false,
      narrate: function (its, k) { return k.single ? st.reveal : sayPart(its, k.firstItems); }
    });
    list.forEach(function (s, i) {
      renderStation(c, st, { title: 'Station ' + st.number + ': ' + oneLine(st.name) + ' (items' + (list.length > 1 ? ' ' + (i + 1) : '') + ')', hd: s.hd, rows: s.rows,
        cues: s.cues, pointCue: s.pointCue, walk: false, narration: s.narration, hold: s.last ? Math.max(1500, c.o.pause * 500) : 1200, transition: 'fade', bg: tint });
    });
  }

  // ── blind: a big number and the name, then a pause with eyes closed ──
  function planBlind(c, st) {
    var f = c.f, hd = headerPlan(c, st, { big: true, noMarker: true });
    var S = newScene(c, 'Station ' + st.number + ': ' + oneLine(st.name)), zc = hexOf(st.zoneColor), tcol = c.tx(zc);
    c.zoneHx = zc;
    emitChar(S, c, { motion: [{ type: 'walk-in', startMs: 0, durationMs: 1100, from: 'left' }, { type: 'blink', repeat: 'loop' }] });
    emitStrip(S, c, st.step, null, st.step - 1);
    emitHeader(S, c, hd);
    var ns = r(f.titleSize * 2.4), nt = String(st.number), nf = fit(nt, f.col.w, ns, { maxLines: 1, min: f.minSize });
    if (hd.bottom + nf.h < f.col.bottom) { S.add(textEl(nt, f.col.x, hd.bottom, f.col.w, nf, { color: tcol, drawMs: 600 }), 'number'); }
    finish(c, S, { narration: st.cue, holdMs: c.o.pause * 2000, transition: 'slide-left', bg: tintOf(c, st) });
  }

  // ── the intro, the zone cards and the end ──
  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }
  function sceneIntro(c, st) {
    var f = c.f, S = newScene(c, 'Intro'), x = f.col.x, w = f.col.w, y = Math.max(f.col.y, r(f.H * (f.tall ? 0.1 : 0.17)));
    emitChar(S, c, { motion: [{ type: 'walk-in', startMs: 0, durationMs: 1100, from: 'left' }, { type: 'wave', startMs: 1300, durationMs: 1800, repeat: 2 }, { type: 'blink', repeat: 'loop' }] });
    emitStrip(S, c, 0, null, 0, 'plain');
    var title = oneLine(st.title) || 'Memory palace', tf = fit(title, w, r(f.titleSize * 1.2), { maxLines: 3, min: f.minSize });
    S.add(textEl(title, x, y, w, tf, { color: c.tx(PINK), drawMs: tdur(title.length, 40, 500, 1800) }), 'title');
    y += tf.h + r(14 * f.k);
    var sub = c.modeLabel + (st.reverse ? ' · backwards' : '') + ' · ' + plural(st.stations, 'station') + ' · ' + plural(st.items, 'item');
    var sf = fit(sub, w, f.metaSize, { maxLines: 2, min: r(f.minSize * 0.8) });
    S.add(textEl(sub, x, y, w, sf, { color: c.subInk, drawMs: tdur(sub.length, 22, 300, 1600) }), 'meta');
    y += sf.h + r(14 * f.k);
    var topic = oneLine(c.p.topic);
    if (topic) {
      var tt = 'Topic: ' + topic, ttf = fit(tt, w, f.descSize, { maxLines: 3, min: f.minSize });
      if (y + ttf.h <= f.col.bottom) { S.add(textEl(tt, x, y, w, ttf, { drawMs: tdur(tt.length, 20, 300, 2000) }), 'desc'); }
    }
    return finish(c, S, { narration: st.say, holdMs: 800, transition: 'none' });
  }
  function sceneZone(c, st, range) {
    var f = c.f, S = newScene(c, oneLine(st.name) || 'Zone'), x = f.col.x, w = f.col.w, y = f.col.y + r(f.H * 0.04), zc = hexOf(st.color), tcol = c.tx(zc);
    c.zoneHx = zc;
    emitChar(S, c, { motion: [{ type: 'walk-in', startMs: 0, durationMs: 1100, from: 'left' }, { type: 'blink', repeat: 'loop' }] });
    emitStrip(S, c, 0, range && range[0] ? range : null, 0, 'plain');
    var lab = 'Zone · ' + plural(st.stations, 'station'), lf = fit(lab, w, f.metaSize, { maxLines: 2, min: r(f.minSize * 0.8) });
    S.add(textEl(lab, x, y, w, lf, { color: tcol, drawMs: tdur(lab.length, 22, 300, 1500) }), 'meta');
    y += lf.h + r(8 * f.k);
    var name = oneLine(st.name) || 'Zone', nf = fit(name, w, r(f.titleSize * 1.1), { maxLines: 2, min: f.minSize });
    S.add(textEl(name, x, y, w, nf, { color: tcol, drawMs: tdur(name.length, 40, 400, 1600) }), 'title');
    y += nf.h + r(12 * f.k);
    var notes = oneLine(st.notes);
    if (notes) {
      var df = fit(notes, w, f.descSize, { maxLines: 4, min: f.minSize });
      if (y + df.h <= f.col.bottom) { S.add(textEl(notes, x, y, w, df, { drawMs: tdur(notes.length, 20, 300, 2200) }), 'desc'); }
    }
    return finish(c, S, { narration: st.say, holdMs: 800, transition: 'slide-left', bg: c.o.tint && c.o.board === 'white' ? mix(zc, 0.94) : null });
  }
  function sceneEnd(c, st, stats) {
    var f = c.f, S = newScene(c, 'The end'), x = f.col.x, w = f.col.w, y = Math.max(f.col.y, r(f.H * (f.tall ? 0.1 : 0.17)));
    emitChar(S, c, { motion: [{ type: 'walk-in', startMs: 0, durationMs: 1100, from: 'left' }, { type: 'jump', startMs: 1400, durationMs: 750, repeat: 2 }, { type: 'blink', repeat: 'loop' }] });
    emitStrip(S, c, 0, null, 0, 'done');
    var head = 'Well walked!', hf = fit(head, w, r(f.titleSize * 1.2), { maxLines: 2, min: f.minSize });
    S.add(textEl(head, x, y, w, hf, { color: c.tx(PINK), drawMs: tdur(head.length, 50, 500, 1400) }), 'title');
    y += hf.h + r(12 * f.k);
    var title = oneLine(c.p.title) || 'Memory palace', tf = fit(title, w, r(f.titleSize * 0.7), { maxLines: 2, min: f.minSize });
    S.add(textEl(title, x, y, w, tf, { drawMs: tdur(title.length, 40, 400, 1600) }), 'meta');
    y += tf.h + r(12 * f.k);
    var line = plural(stats.stations, 'station') + ' · ' + plural(stats.items, 'item'), lf = fit(line, w, f.metaSize, { maxLines: 2, min: r(f.minSize * 0.8) });
    S.add(textEl(line, x, y, w, lf, { color: c.subInk, drawMs: tdur(line.length, 22, 300, 1400) }), 'stats');
    y += lf.h + r(14 * f.k);
    var tip = 'Walk it again soon: the second walk is where the memory sets.', pf = fit(tip, w, f.descSize, { maxLines: 3, min: f.minSize });
    if (y + pf.h <= f.col.bottom) { S.add(textEl(tip, x, y, w, pf, { color: c.subInk, drawMs: tdur(tip.length, 20, 300, 2200) }), 'desc'); }
    return finish(c, S, { narration: st.say, holdMs: 2500, transition: 'fade' });
  }

  // ── the characters that can walk (they need arms, legs and a mouth to move) ──
  function characters(o) {
    var lib = LIB(o), have = {}, out = [];
    (lib.characters || []).forEach(function (a) { have[a.id] = a; });
    CHARACTER_IDS.forEach(function (id) {
      var a = have[id], sv;
      if (!a) { return; }
      sv = str(a.svg);
      if (sv.indexOf('data-part="legs"') < 0 || sv.indexOf('data-part="arm-right"') < 0 || sv.indexOf('data-part="mouth"') < 0) { return; }
      out.push({ id: id, name: a.name, posable: !!(a.poses && a.poses.length) });
    });
    return out;
  }
  function hashOf(text) { var h = 7, i; text = str(text); for (i = 0; i < text.length; i++) { h = (h * 31 + text.charCodeAt(i)) % 1000003; } return h; }
  function toJson(project) { return JSON.stringify(Object.assign({ format: 'sne-whiteboard' }, project), null, 2); }
  function fileName(palace) { return slug(palace && palace.title) + '-walk.whiteboard.json'; }

  /** the whole video as a whiteboard project: { project, json, notes, stats, layout } */
  function build(palace, opts) {
    var o = options(opts), p = C().normalize(palace, { notes: [] }), lib = LIB(o), notes = [], f = frame(o.size), dark = !!DARK[o.board];
    var script = L().walkScript(p, { mode: o.mode, reverse: o.reverse, from: o.from, to: o.to }), steps = script.steps, i;
    if (!script.stations) { throw new Error('This palace has no stations to walk.'); }
    var cid = o.character;
    if (!characters({ library: lib }).some(function (x) { return x.id === cid; })) {
      if (cid !== 'standing') { notes.push('The character "' + cid + '" is not available here; "standing" is used.'); }
      cid = 'standing';
    }
    var modeLabel = o.mode, wm = L().WALK_MODES || [];
    for (i = 0; i < wm.length; i++) { if (wm[i].id === o.mode) { modeLabel = wm[i].label; } }
    var c = {
      o: o, p: p, f: f, lib: lib, character: cid, dark: dark, ink: INK[o.board], modeLabel: modeLabel,
      stations: steps.filter(function (s) { return s.type === 'station'; }), scenes: [], k: 0, bytes: 0,
      art: { icon: 0, emoji: 0, svg: 0, photo: 0, badge: 0 }, unknownIcons: 0, skippedArt: 0, skippedPhotos: 0, photoLayoutSkips: 0, noChar: false,
      rowGap: r(16 * f.k), subInk: dark ? '#cbd5e1' : '#64748b', amber: dark ? '#fbbf24' : '#b45309', zoneHx: PINK,
      hasIcon: function (name) { return o.hasIcon ? !!o.hasIcon(name) : true; },
      tx: function (hx) { return dark ? mix(hx, 0.45) : hx; }
    };
    var zoneRange = {}, zi = -1;
    steps.forEach(function (s, k) {
      if (s.type === 'zone') { zi = k; zoneRange[k] = [0, 0]; }
      else if (s.type === 'station' && zi >= 0) { var rg = zoneRange[zi]; if (!rg[0]) { rg[0] = s.step; } rg[1] = s.step; }
    });
    var intro = steps[0];
    steps.forEach(function (s, k) {
      if (s.type === 'intro') { sceneIntro(c, s); }
      else if (s.type === 'zone') { if (o.zones) { sceneZone(c, s, zoneRange[k]); } }
      else if (s.type === 'station') { (o.mode === 'recall' ? planRecall : o.mode === 'blind' ? planBlind : planStudy)(c, s); }
      else if (s.type === 'end') { sceneEnd(c, s, { stations: intro.stations, items: intro.items }); }
    });
    if (c.noChar) { notes.push('The character could not be drawn, so the video has none.'); }
    if (c.unknownIcons) { notes.push(plural(c.unknownIcons, 'item picture') + (c.unknownIcons === 1 ? ' uses an icon' : ' use icons') + ' that ' + (c.unknownIcons === 1 ? 'is' : 'are') + ' not in the icon library; a numbered circle is drawn instead.'); }
    if (c.skippedArt) { notes.push(plural(c.skippedArt, 'item picture') + ' left out (too many or too large for one video); a numbered circle is drawn instead.'); }
    if (c.skippedPhotos) { notes.push(plural(c.skippedPhotos, 'station photo') + ' left out (too large for one video, or not a valid picture).'); }
    if (c.photoLayoutSkips) { notes.push(plural(c.photoLayoutSkips, 'station photo') + (c.photoLayoutSkips === 1 ? ' is' : ' are') + ' not shown: this picture size has no room for them (widescreen and vertical do).'); }
    var seconds = 0, continued = 0;
    c.scenes.forEach(function (S) { seconds += S.est / 1000; if (/\((continued|items)/.test(S.title)) { continued++; } });
    var project = {
      v: 1, id: /^[A-Za-z][\w-]{0,80}$/.test(o.id) ? o.id : uid(), title: (oneLine(p.title) || 'Memory palace') + ' (' + modeLabel + ')', size: o.size, board: o.board, fps: 30, speed: 1,
      font: 'hand-stroke', voice: { on: o.voice, lang: o.lang, rate: o.rate }, style: { sketch: 0.5, texture: null, seed: hashOf(p.id) }, handScale: 1, canvas: 'scenes',
      captions: { on: o.captions, style: 'bar' }, autoTalk: true, scenes: c.scenes.map(function (S) { return S.sc; })
    };
    var items = 0, photos = 0;
    c.stations.forEach(function (s) { items += s.items.length; });
    c.scenes.forEach(function (S) { S.boxes.forEach(function (b) { if (b.group === 'photo' && b.kind === 'image') { photos++; } }); });
    return {
      project: project, json: toJson(project), notes: notes,
      stats: { scenes: c.scenes.length, stations: script.stations, items: items, seconds: r(seconds), art: c.art, photos: photos, continued: continued, imageMB: Math.round(c.bytes / 1e5) / 10 },
      layout: c.scenes.map(function (S) { return { id: S.id, title: S.title, boxes: S.boxes }; })
    };
  }

  return { __v: 1, build: build, toJson: toJson, fileName: fileName, characters: characters, options: options, frame: frame, cueFor: cueFor, normWord: normWord,
    MAX_IMAGE_CHARS: MAX_IMAGE_CHARS, SIZES: SIZES, MODES: MODES, BOARDS: BOARDS, DEFAULTS: DEFAULTS, CHARACTER_IDS: CHARACTER_IDS };
}));
