/*
 * ✏️ Whiteboard animation — pure core (no DOM, no network). Classic script (self.SNEWhiteboard) + module.exports.
 *
 * Project model, validation / clamping, SVG sanitising + parsing into plain nodes ({tag, attrs, children, text}),
 * auto timing (draw times from complexity, stretched to the narration), the project timeline, simple layout, path
 * geometry (path data → flattened polylines, length, point at length, per-subpath "d" strings) used by the engine for
 * the stroke-by-stroke reveal and the hand position. Nothing here cuts text.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEWhiteboard = api; }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var SIZES = { hd: { w: 1920, h: 1080 }, square: { w: 1080, h: 1080 }, vertical: { w: 1080, h: 1920 }, ppt: { w: 1600, h: 900 } };
  var BOARDS = ['white', 'paper', 'grid', 'chalk', 'glass', 'blueprint'];
  var HANDS = ['marker', 'pen', 'chalk', 'none', 'brush'];
  var EFFECTS = ['draw', 'write', 'fade', 'pop', 'slide', 'count', 'grow', 'highlight-sweep', 'erase'];
  var TRANSITIONS = ['none', 'wipe', 'pan', 'erase', 'fade', 'morph', 'zoom-through', 'page-turn', 'slide-left'];
  var KINDS = ['text', 'icon', 'svg', 'shape', 'image', 'arrow', 'highlight', 'line'];
  var SHAPES = ['rect', 'roundrect', 'circle', 'ellipse', 'triangle', 'diamond', 'star', 'cloud', 'bubble'];
  var FONT_KEYS = ['hand', 'sans', 'serif', 'hand-stroke'];
  var TEXTURES = ['marker', 'pen', 'chalk', 'clean'];
  /** shade = soft one-side shading strokes, marker = broad marker streaks, gradient-soft = a soft colour gradient */
  var FILL_STYLES = ['solid', 'hatch', 'cross-hatch', 'scribble', 'none', 'shade', 'marker', 'gradient-soft'];
  /** boards where a drop shadow doesn't read (dark boards): element shadows are left out there */
  var DARK_BOARDS = { chalk: 1, blueprint: 1 };
  var CAMERAS = ['static', 'follow', 'zoom-in', 'pan', 'path'];
  var CANVASES = ['scenes', 'board'];
  var CAPTION_STYLES = ['bar', 'subtitle', 'karaoke'];
  var EXIT_EFFECTS = ['none', 'fade', 'erase'];
  /** effects the hand draws (it travels to these elements); the others appear without the hand */
  var HAND_EFFECTS = { draw: 1, write: 1, 'highlight-sweep': 1, erase: 1 };
  var FPS = [24, 30, 60];
  /** font stacks: system / bundled-by-name fonts only (an SVG drawn as an image can't load web fonts) */
  var FONTS = {
    hand: '"Comic Neue", "Comic Sans MS", "Segoe Print", "Bradley Hand", cursive',
    sans: '"Segoe UI", "Helvetica Neue", Arial, sans-serif',
    serif: 'Georgia, "Times New Roman", serif'
  };
  /** 'hand-stroke' is drawn from the single-stroke font; characters it doesn't have fall back to the hand font stack */
  FONTS['hand-stroke'] = FONTS.hand;
  /** average glyph width as a share of the font size (estimate used for wrapping — same in player and export) */
  var CHAR_W = { hand: 0.56, sans: 0.53, serif: 0.5, 'hand-stroke': 0.56 };
  /** writing pace per font (ms per character at speed 1): stroke-by-stroke handwriting is slower than a clip reveal */
  var MS_PER_CHAR_BY_FONT = { hand: 35, sans: 35, serif: 35, 'hand-stroke': 62 };
  var LINE_H = 1.28;
  /** board colours: bg + the default ink */
  var BOARD_STYLE = {
    white: { bg: '#ffffff', ink: '#1f2937' },
    paper: { bg: '#fbf6ea', ink: '#2b2a28', line: '#e6dcc4' },
    grid: { bg: '#ffffff', ink: '#1f2937', line: '#dbe3ee' },
    chalk: { bg: '#29463a', ink: '#f3f6ef', edge: '#1d3329' },
    glass: { bg: '#eef5f8', ink: '#1f2937', bg2: '#ffffff' },
    blueprint: { bg: '#1d4f8f', ink: '#f1f6ff', line: '#3d6fae', edge: '#163e72' }
  };
  /** classic marker: black ink, brand pink accent, strong marker blue / green / orange / red */
  var DEFAULT_PALETTE = ['#1f2937', '#e20074', '#1d6fd8', '#14a35a', '#f59e0b', '#e03131'];
  var BLUEPRINT_PALETTE = ['#f1f6ff', '#ffd43b', '#9ed0ff', '#b2f2bb', '#ffc078', '#ffa8c5'];
  var CHALK_PALETTE = ['#f3f6ef', '#f9a8d4', '#93c5fd', '#86efac', '#fde68a', '#fca5a5'];
  var DEFAULT_SIZE = { text: [900, 200], icon: [220, 220], svg: [420, 320], shape: [320, 220], image: [480, 320],
    arrow: [300, 40], highlight: [520, 70], line: [300, 20] };

  var MS_PER_CHAR = 35;
  var LEAD_MS = 300;
  var CAM_MAX_ZOOM = 1.6;
  var GAP_MS = 180;
  var TRANSITION_MS = 800;

  // ── small helpers ──
  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function num(v, def, lo, hi) {
    var n = typeof v === 'string' && v.trim() !== '' ? +v : v;
    if (typeof n !== 'number' || !isFinite(n)) { return def; }
    if (lo != null && n < lo) { n = lo; }
    if (hi != null && n > hi) { n = hi; }
    return n;
  }
  function numOrNull(v, lo, hi) { var n = num(v, null, lo, hi); return n == null ? null : n; }
  function oneOf(v, list, def) { return list.indexOf(v) >= 0 ? v : def; }
  function str(v) { return v == null ? '' : String(v); }
  function hex(v) {
    var s = str(v).trim();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) { s = '#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3); }
    return /^#[0-9a-fA-F]{6}$/.test(s) || /^#[0-9a-fA-F]{8}$/.test(s) ? s.toLowerCase() : null;
  }
  function round(n, d) { var f = Math.pow(10, d == null ? 2 : d); return Math.round(n * f) / f; }
  function fmt(n) { return String(round(n, 3)); }
  var seq = 0;
  function uid(prefix) {
    seq = (seq + 1) % 1679616;
    return (prefix || 'wb') + Date.now().toString(36) + seq.toString(36) + Math.floor(Math.random() * 46656).toString(36);
  }
  function safeId(v) { var s = str(v); return /^[A-Za-z][\w-]{0,80}$/.test(s) ? s : ''; } // cap-ok: identifier
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  /** motion / emphasis / morph / camera-path helpers (shared/whiteboard-motion.js; loaded before the core in the page) */
  var motionSrc = { m: null, tried: false };
  function motion() {
    if (motionSrc.m) { return motionSrc.m; }
    var m = root && root.SNEWhiteboardMotion;
    if (!m && !motionSrc.tried && typeof require === 'function' && typeof __dirname === 'string') {
      motionSrc.tried = true;
      try { m = require(__dirname + '/whiteboard-motion.js'); } catch (_) { m = null; }
    }
    if (m) { motionSrc.m = m; }
    return m || null;
  }

  var boardSrc = { m: null, tried: false };
  /** board-mode helpers (shared/whiteboard-board-core.js; loaded after the core in the page) */
  function boardMod() {
    if (boardSrc.m) { return boardSrc.m; }
    var m = root && root.SNEWhiteboardBoard;
    if (!m && !boardSrc.tried && typeof require === 'function' && typeof __dirname === 'string') {
      boardSrc.tried = true;
      try { m = require(__dirname + '/whiteboard-board-core.js'); } catch (_) { m = null; }
    }
    if (m) { boardSrc.m = m; }
    return m || null;
  }

  // ── SVG: parse into plain nodes, allowlisted ──
  var SVG_TAGS = {};
  ('svg g path rect circle ellipse line polyline polygon text tspan defs linearGradient radialGradient stop clipPath mask ' +
    'pattern symbol use marker title desc filter feGaussianBlur feOffset feBlend feColorMatrix feMerge feMergeNode feFlood ' +
    'feComposite feDropShadow feMorphology').split(' ').forEach(function (t) { SVG_TAGS[t.toLowerCase()] = t; });
  var NAME_OK = /^[a-zA-Z_][-a-zA-Z0-9_:.]*$/;
  function decodeEntities(v) {
    return String(v).replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)); })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }
  function safeAttr(tag, name, value) {
    var ln = name.toLowerCase();
    if (!NAME_OK.test(name) || /^on/.test(ln) || ln === 'style' && /expression|javascript|@import|behavior|binding|url\(\s*['"]?(?!#)/i.test(value)) { return false; }
    var dv = String(value).replace(/[\s\u0000-\u001f]+/g, '');
    if (/(javascript|vbscript|data):/i.test(dv)) { return false; }
    if (ln === 'href' || ln === 'xlink:href' || ln === 'src') { return /^#[\w.-]+$/.test(String(value).trim()); }
    if (/url\(/i.test(value) && /url\(\s*['"]?(?!#)/i.test(value)) { return false; }
    if (ln.indexOf('xmlns:') === 0 && ln !== 'xmlns:xlink') { return false; }
    return true;
  }
  /** markup → node tree ({tag, attrs, children, text}); only allowlisted tags / attributes; null without an <svg> root */
  function parseSvg(markup) {
    var s = str(markup).replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
      .replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[\s\S]*?>/gi, '');
    var re = /<\/?([a-zA-Z][\w:.-]*)((?:\s+[^\s=\/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g;
    var top = { tag: '#root', attrs: {}, children: [] }, stack = [top], drop = [], m, last = 0;
    while ((m = re.exec(s))) {
      var txt = s.slice(last, m.index);
      last = re.lastIndex;
      var cur = stack[stack.length - 1];
      if (!drop.length && txt && cur !== top && /^(text|tspan|title|desc)$/.test(cur.tag)) {
        var t = decodeEntities(txt.replace(/[<>]/g, ''));
        if (t.trim()) { cur.children.push({ tag: '#text', text: t }); }
      }
      var closing = m[0].charAt(1) === '/';
      var name = m[1].toLowerCase().replace(/^svg:/, '');
      var self1 = m[3] === '/';
      var tag = SVG_TAGS[name];
      if (closing) {
        if (drop.length) { if (drop[drop.length - 1] === name) { drop.pop(); } continue; }
        if (stack.length > 1 && stack[stack.length - 1].tag === tag) { stack.pop(); }
        continue;
      }
      if (drop.length || !tag || (tag !== 'svg' && stack.length === 1)) {
        if (!self1 && (drop.length || stack.length > 1)) { drop.push(name); }
        continue;
      }
      var node = { tag: tag, attrs: {}, children: [] };
      var are = /([^\s=\/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g, a;
      while ((a = are.exec(m[2] || ''))) {
        var v = decodeEntities(a[2] != null ? a[2] : a[3] != null ? a[3] : a[4] != null ? a[4] : '');
        if (safeAttr(tag, a[1], v)) { node.attrs[a[1]] = v; }
      }
      cur.children.push(node);
      if (!self1) { stack.push(node); }
    }
    var rootNode = top.children.filter(function (n) { return n.tag === 'svg'; })[0];
    return rootNode || null;
  }
  function escXml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  /** node tree → markup (attribute values and text escaped) */
  function toXml(node) {
    if (!node) { return ''; }
    if (node.tag === '#text') { return escXml(node.text || ''); }
    var keys = Object.keys(node.attrs || {});
    var a = keys.map(function (k) { var v = node.attrs[k]; return v == null ? '' : ' ' + k + '="' + escXml(v) + '"'; }).join('');
    var kids = (node.children || []).map(toXml).join('');
    if (node.text != null && !kids) { kids = escXml(node.text); }
    return '<' + node.tag + a + (kids ? '>' + kids + '</' + node.tag + '>' : '/>');
  }
  function ownSanitize(markup) {
    var n = parseSvg(markup);
    if (!n) { return ''; }
    n.attrs.xmlns = 'http://www.w3.org/2000/svg';
    return toXml(n);
  }
  function imageGen() {
    if (root && root.SNEImageGen && root.SNEImageGen.sanitizeSvg) { return root.SNEImageGen; }
    return null;
  }
  /** safe SVG markup or '' (SNEImageGen.sanitizeSvg when loaded, then our own allowlist on top) */
  function sanitizeSvg(markup) {
    var s = str(markup);
    if (!/<svg[\s>]/i.test(s)) { return ''; }
    var ig = imageGen();
    if (ig) { s = ig.sanitizeSvg(s); if (!s) { return ''; } }
    return ownSanitize(s);
  }

  // ── geometry: path data → absolute commands, flattened points ──
  function scanPath(d) {
    var s = str(d), i = 0, out = [];
    var numRe = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
    function skip() { while (i < s.length && /[\s,]/.test(s.charAt(i))) { i++; } }
    function readNum() {
      skip(); numRe.lastIndex = i;
      var m = numRe.exec(s);
      if (!m || m.index !== i) { return null; }
      i = numRe.lastIndex; return +m[0];
    }
    function readFlag() { skip(); var c = s.charAt(i); if (c === '0' || c === '1') { i++; return +c; } return null; }
    var cmd = null;
    while (i < s.length) {
      skip();
      if (i >= s.length) { break; }
      var c = s.charAt(i);
      if (/[MmLlHhVvCcSsQqTtAaZz]/.test(c)) { cmd = c; i++; if (c === 'Z' || c === 'z') { out.push({ c: 'Z' }); cmd = null; continue; } }
      else if (!cmd) { i++; continue; }
      var n = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 }[cmd.toUpperCase()];
      var args = [], ok = true;
      for (var k = 0; k < n; k++) {
        var v = cmd.toUpperCase() === 'A' && (k === 3 || k === 4) ? readFlag() : readNum();
        if (v == null) { ok = false; break; }
        args.push(v);
      }
      if (!ok) { break; }
      out.push({ c: cmd, a: args });
      if (cmd === 'M') { cmd = 'L'; } else if (cmd === 'm') { cmd = 'l'; }
    }
    return out;
  }
  function arcPoints(x1, y1, rx, ry, phi, fa, fs, x2, y2) {
    if (x1 === x2 && y1 === y2) { return []; }
    rx = Math.abs(rx); ry = Math.abs(ry);
    if (!rx || !ry) { return [[x2, y2]]; }
    var p = phi * Math.PI / 180, cp = Math.cos(p), sp = Math.sin(p);
    var dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    var x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
    var lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
    if (lam > 1) { var sl = Math.sqrt(lam); rx *= sl; ry *= sl; }
    var num1 = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    var den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    var co = den ? Math.sqrt(Math.max(0, num1 / den)) : 0;
    if (fa === fs) { co = -co; }
    var cxp = co * rx * y1p / ry, cyp = -co * ry * x1p / rx;
    var cx = cp * cxp - sp * cyp + (x1 + x2) / 2, cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
    function ang(ux, uy, vx, vy) { var a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; }
    var t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    var dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!fs && dt > 0) { dt -= 2 * Math.PI; } else if (fs && dt < 0) { dt += 2 * Math.PI; }
    var steps = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 16)));
    var pts = [];
    for (var k = 1; k <= steps; k++) {
      var t = t1 + dt * k / steps;
      pts.push([cx + rx * Math.cos(t) * cp - ry * Math.sin(t) * sp, cy + rx * Math.cos(t) * sp + ry * Math.sin(t) * cp]);
    }
    pts[pts.length - 1] = [x2, y2];
    return pts;
  }
  /** path data → [{d (absolute, this subpath only), points: [[x,y]…], closed}] */
  function pathSubpaths(d) {
    var cmds = scanPath(d), subs = [], cur = null, x = 0, y = 0, sx = 0, sy = 0, lc = null, lq = null, prev = '';
    function start(nx, ny) { cur = { parts: ['M' + fmt(nx) + ' ' + fmt(ny)], points: [[nx, ny]], closed: false }; subs.push(cur); sx = nx; sy = ny; }
    function ensure() { if (!cur) { start(x, y); } }
    cmds.forEach(function (o) {
      var c = o.c, a = o.a || [], rel = c !== c.toUpperCase() && c !== 'Z', C = c.toUpperCase(), i;
      var ox = rel ? x : 0, oy = rel ? y : 0;
      if (C === 'M') { x = ox + a[0]; y = oy + a[1]; start(x, y); lc = lq = null; prev = 'M'; return; }
      if (C === 'Z') {
        if (cur) { cur.parts.push('Z'); if (x !== sx || y !== sy) { cur.points.push([sx, sy]); } cur.closed = true; x = sx; y = sy; cur = null; }
        lc = lq = null; prev = 'Z'; return;
      }
      ensure();
      if (C === 'L' || C === 'H' || C === 'V') {
        var nx, ny;
        if (C === 'L') { nx = ox + a[0]; ny = oy + a[1]; }
        else if (C === 'H') { nx = ox + a[0]; ny = y; }
        else { nx = x; ny = oy + a[0]; }
        cur.parts.push('L' + fmt(nx) + ' ' + fmt(ny)); cur.points.push([nx, ny]); x = nx; y = ny; lc = lq = null;
      } else if (C === 'C' || C === 'S') {
        var c1x, c1y, c2x, c2y, ex, ey;
        if (C === 'C') { c1x = ox + a[0]; c1y = oy + a[1]; c2x = ox + a[2]; c2y = oy + a[3]; ex = ox + a[4]; ey = oy + a[5]; }
        else { c1x = lc && /[CS]/.test(prev) ? 2 * x - lc[0] : x; c1y = lc && /[CS]/.test(prev) ? 2 * y - lc[1] : y; c2x = ox + a[0]; c2y = oy + a[1]; ex = ox + a[2]; ey = oy + a[3]; }
        cur.parts.push('C' + [c1x, c1y, c2x, c2y, ex, ey].map(fmt).join(' '));
        for (i = 1; i <= 14; i++) {
          var t = i / 14, mt = 1 - t;
          cur.points.push([mt * mt * mt * x + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * ex,
            mt * mt * mt * y + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * ey]);
        }
        lc = [c2x, c2y]; lq = null; x = ex; y = ey;
      } else if (C === 'Q' || C === 'T') {
        var qx, qy, qex, qey;
        if (C === 'Q') { qx = ox + a[0]; qy = oy + a[1]; qex = ox + a[2]; qey = oy + a[3]; }
        else { qx = lq && /[QT]/.test(prev) ? 2 * x - lq[0] : x; qy = lq && /[QT]/.test(prev) ? 2 * y - lq[1] : y; qex = ox + a[0]; qey = oy + a[1]; }
        cur.parts.push('Q' + [qx, qy, qex, qey].map(fmt).join(' '));
        for (i = 1; i <= 10; i++) {
          var u = i / 10, mu = 1 - u;
          cur.points.push([mu * mu * x + 2 * mu * u * qx + u * u * qex, mu * mu * y + 2 * mu * u * qy + u * u * qey]);
        }
        lq = [qx, qy]; lc = null; x = qex; y = qey;
      } else if (C === 'A') {
        var ax = ox + a[5], ay = oy + a[6];
        cur.parts.push('A' + [a[0], a[1], a[2], a[3], a[4], ax, ay].map(fmt).join(' '));
        arcPoints(x, y, a[0], a[1], a[2], a[3], a[4], ax, ay).forEach(function (p) { cur.points.push(p); });
        x = ax; y = ay; lc = lq = null;
      }
      prev = C;
    });
    return subs.map(function (s) { return { d: s.parts.join(' '), points: s.points, closed: s.closed }; });
  }
  function polyLength(pts) {
    var L = 0;
    for (var i = 1; i < pts.length; i++) { L += Math.sqrt(Math.pow(pts[i][0] - pts[i - 1][0], 2) + Math.pow(pts[i][1] - pts[i - 1][1], 2)); }
    return L;
  }
  /** point (+ direction angle in degrees) at a length along a polyline */
  function pointAtLength(pts, len) {
    if (!pts || !pts.length) { return { x: 0, y: 0, angle: 0 }; }
    if (pts.length === 1 || len <= 0) { return { x: pts[0][0], y: pts[0][1], angle: 0 }; }
    var acc = 0;
    for (var i = 1; i < pts.length; i++) {
      var dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], seg = Math.sqrt(dx * dx + dy * dy);
      if (acc + seg >= len && seg > 0) {
        var f = (len - acc) / seg;
        return { x: pts[i - 1][0] + dx * f, y: pts[i - 1][1] + dy * f, angle: Math.atan2(dy, dx) * 180 / Math.PI };
      }
      acc += seg;
    }
    var l = pts[pts.length - 1];
    return { x: l[0], y: l[1], angle: 0 };
  }
  function pathLength(d) { return pathSubpaths(d).reduce(function (s, p) { return s + polyLength(p.points); }, 0); }
  /** a drawable leaf (path / rect / circle / ellipse / line / polyline / polygon) → path data, or '' */
  function leafToPath(node) {
    var a = node.attrs || {}, n = function (k, d) { return num(a[k], d == null ? 0 : d); };
    switch (node.tag) {
      case 'path': return str(a.d);
      case 'rect': {
        var x = n('x'), y = n('y'), w = n('width'), h = n('height'), rx = num(a.rx, num(a.ry, 0)), ry = num(a.ry, rx);
        if (w <= 0 || h <= 0) { return ''; }
        rx = Math.min(Math.max(0, rx), w / 2); ry = Math.min(Math.max(0, ry), h / 2);
        if (!rx || !ry) { return 'M' + fmt(x) + ' ' + fmt(y) + ' H' + fmt(x + w) + ' V' + fmt(y + h) + ' H' + fmt(x) + ' Z'; }
        return 'M' + fmt(x + rx) + ' ' + fmt(y) + ' H' + fmt(x + w - rx) + ' A' + fmt(rx) + ' ' + fmt(ry) + ' 0 0 1 ' + fmt(x + w) + ' ' + fmt(y + ry) +
          ' V' + fmt(y + h - ry) + ' A' + fmt(rx) + ' ' + fmt(ry) + ' 0 0 1 ' + fmt(x + w - rx) + ' ' + fmt(y + h) + ' H' + fmt(x + rx) +
          ' A' + fmt(rx) + ' ' + fmt(ry) + ' 0 0 1 ' + fmt(x) + ' ' + fmt(y + h - ry) + ' V' + fmt(y + ry) + ' A' + fmt(rx) + ' ' + fmt(ry) + ' 0 0 1 ' + fmt(x + rx) + ' ' + fmt(y) + ' Z';
      }
      case 'circle': case 'ellipse': {
        var cx = n('cx'), cy = n('cy'), erx = node.tag === 'circle' ? n('r') : n('rx'), ery = node.tag === 'circle' ? n('r') : n('ry');
        if (erx <= 0 || ery <= 0) { return ''; }
        return 'M' + fmt(cx + erx) + ' ' + fmt(cy) + ' A' + fmt(erx) + ' ' + fmt(ery) + ' 0 1 1 ' + fmt(cx - erx) + ' ' + fmt(cy) +
          ' A' + fmt(erx) + ' ' + fmt(ery) + ' 0 1 1 ' + fmt(cx + erx) + ' ' + fmt(cy) + ' Z';
      }
      case 'line': return 'M' + fmt(n('x1')) + ' ' + fmt(n('y1')) + ' L' + fmt(n('x2')) + ' ' + fmt(n('y2'));
      case 'polyline': case 'polygon': {
        var nums = str(a.points).trim().split(/[\s,]+/).map(Number).filter(isFinite);
        if (nums.length < 4) { return ''; }
        var d = 'M' + fmt(nums[0]) + ' ' + fmt(nums[1]);
        for (var i = 2; i + 1 < nums.length; i += 2) { d += ' L' + fmt(nums[i]) + ' ' + fmt(nums[i + 1]); }
        return node.tag === 'polygon' ? d + ' Z' : d;
      }
      default: return '';
    }
  }
  var DRAWABLE = { path: 1, rect: 1, circle: 1, ellipse: 1, line: 1, polyline: 1, polygon: 1 };

  /** shape outline as path data inside the box x, y, w, h */
  function shapePath(shape, x, y, w, h) {
    var r, i, d, cx = x + w / 2, cy = y + h / 2;
    switch (shape) {
      case 'roundrect': r = Math.min(w, h) * 0.18; return leafToPath({ tag: 'rect', attrs: { x: x, y: y, width: w, height: h, rx: r } });
      case 'circle': r = Math.min(w, h) / 2; return leafToPath({ tag: 'circle', attrs: { cx: cx, cy: cy, r: r } });
      case 'ellipse': return leafToPath({ tag: 'ellipse', attrs: { cx: cx, cy: cy, rx: w / 2, ry: h / 2 } });
      case 'triangle': return 'M' + fmt(cx) + ' ' + fmt(y) + ' L' + fmt(x + w) + ' ' + fmt(y + h) + ' L' + fmt(x) + ' ' + fmt(y + h) + ' Z';
      case 'diamond': return 'M' + fmt(cx) + ' ' + fmt(y) + ' L' + fmt(x + w) + ' ' + fmt(cy) + ' L' + fmt(cx) + ' ' + fmt(y + h) + ' L' + fmt(x) + ' ' + fmt(cy) + ' Z';
      case 'star': {
        d = '';
        for (i = 0; i < 10; i++) {
          var ang = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? 0.42 : 1;
          var px = cx + Math.cos(ang) * w / 2 * rr, py = cy + Math.sin(ang) * h / 2 * rr;
          d += (i ? ' L' : 'M') + fmt(px) + ' ' + fmt(py);
        }
        return d + ' Z';
      }
      case 'cloud': {
        var n = 9, pts = [];
        for (i = 0; i < n; i++) { var t = -Math.PI / 2 + i * 2 * Math.PI / n; pts.push([cx + Math.cos(t) * w * 0.4, cy + Math.sin(t) * h * 0.36]); }
        d = 'M' + fmt(pts[0][0]) + ' ' + fmt(pts[0][1]);
        for (i = 1; i <= n; i++) {
          var p = pts[i % n], q = pts[i - 1], ch = Math.sqrt(Math.pow(p[0] - q[0], 2) + Math.pow(p[1] - q[1], 2));
          d += ' A' + fmt(ch * 0.58) + ' ' + fmt(ch * 0.58) + ' 0 0 1 ' + fmt(p[0]) + ' ' + fmt(p[1]);
        }
        return d + ' Z';
      }
      case 'bubble': {
        var bh = h * 0.78; r = Math.min(w, bh) * 0.2;
        return 'M' + fmt(x + r) + ' ' + fmt(y) + ' H' + fmt(x + w - r) + ' Q' + fmt(x + w) + ' ' + fmt(y) + ' ' + fmt(x + w) + ' ' + fmt(y + r) +
          ' V' + fmt(y + bh - r) + ' Q' + fmt(x + w) + ' ' + fmt(y + bh) + ' ' + fmt(x + w - r) + ' ' + fmt(y + bh) + ' H' + fmt(x + w * 0.36) +
          ' L' + fmt(x + w * 0.16) + ' ' + fmt(y + h) + ' L' + fmt(x + w * 0.22) + ' ' + fmt(y + bh) + ' H' + fmt(x + r) +
          ' Q' + fmt(x) + ' ' + fmt(y + bh) + ' ' + fmt(x) + ' ' + fmt(y + bh - r) + ' V' + fmt(y + r) + ' Q' + fmt(x) + ' ' + fmt(y) + ' ' + fmt(x + r) + ' ' + fmt(y) + ' Z';
      }
      default: return leafToPath({ tag: 'rect', attrs: { x: x, y: y, width: w, height: h } });
    }
  }
  /** arrow head (two strokes) at the end of a polyline */
  function arrowHeadPath(points, size) {
    if (!points || points.length < 2) { return ''; }
    var a = points[points.length - 2], b = points[points.length - 1];
    var ang = Math.atan2(b[1] - a[1], b[0] - a[0]), s = size || 24, sp = Math.PI / 7;
    var l = [b[0] - Math.cos(ang - sp) * s, b[1] - Math.sin(ang - sp) * s], r = [b[0] - Math.cos(ang + sp) * s, b[1] - Math.sin(ang + sp) * s];
    return 'M' + fmt(l[0]) + ' ' + fmt(l[1]) + ' L' + fmt(b[0]) + ' ' + fmt(b[1]) + ' L' + fmt(r[0]) + ' ' + fmt(r[1]);
  }
  function pointsPath(points) {
    return points.map(function (p, i) { return (i ? 'L' : 'M') + fmt(p[0]) + ' ' + fmt(p[1]); }).join(' ');
  }

  // ── icons (Lucide through SNEPresenterIcons) ──
  var iconSrc = { lib: null, data: null, tried: false };
  function icons() {
    var lib = iconSrc.lib || (root && root.SNEPresenterIcons) || null;
    var data = iconSrc.data || (root && root.SNELucide) || null;
    if ((!lib || !data) && !iconSrc.tried && typeof require === 'function' && typeof __dirname === 'string') {
      iconSrc.tried = true;
      try { lib = lib || require(__dirname + '/../presenter/js/icon-library-core.js'); } catch (_) { /* not available */ }
      try { data = data || require(__dirname + '/../libs/lucide/icons.js'); } catch (_) { /* not available */ }
      iconSrc.lib = lib; iconSrc.data = data;
    }
    return { lib: lib, data: data };
  }
  function setIconSource(lib, data) { iconSrc.lib = lib || null; iconSrc.data = data || null; iconSrc.tried = true; }
  /** Lucide icon markup (24 × 24 viewBox) or '' when the icon data isn't loaded / the name is unknown */
  function iconSvg(name, color, stroke) {
    var s = icons();
    if (!s.lib || !s.data || !s.data.icons || !s.data.icons[name]) { return ''; }
    return s.lib.svg(s.data, name, { color: hex(color) || '#1f2937', stroke: num(stroke, 2, 0.5, 4) });
  }
  /** Lucide icon geometry as plain nodes (24 × 24 user units), [] when not available */
  function iconNodes(name) {
    var s = icons(), list = s.data && s.data.icons && s.data.icons[name];
    if (!list) { return []; }
    return list.filter(function (n) { return DRAWABLE[n[0]]; }).map(function (n) {
      var attrs = {};
      Object.keys(n[1] || {}).forEach(function (k) { if (/^[a-z][a-z0-9-]*$/i.test(k) && !/^on/i.test(k)) { attrs[k] = str(n[1][k]); } });
      return { tag: n[0], attrs: attrs, children: [] };
    });
  }
  function hasIcon(name) { var s = icons(); return !!(s.data && s.data.icons && s.data.icons[name]); }

  // ── model ──
  function sizeOf(p) { return SIZES[(p && p.size) || 'hd'] || SIZES.hd; }
  function boardStyle(board) { return BOARD_STYLE[board] || BOARD_STYLE.white; }
  function defaultEffect(kind) { return kind === 'text' ? 'write' : kind === 'image' ? 'fade' : 'draw'; }

  function normPoints(v, W, H) {
    if (!Array.isArray(v)) { return null; }
    var out = [];
    v.forEach(function (p) {
      var x = Array.isArray(p) ? p[0] : p && p.x, y = Array.isArray(p) ? p[1] : p && p.y;
      x = num(x, null, -W, 2 * W); y = num(y, null, -H, 2 * H);
      if (x != null && y != null) { out.push([round(x, 2), round(y, 2)]); }
    });
    return out.length >= 2 ? out : null;
  }
  function normElement(e, ctx, index) {
    if (!isObj(e) || KINDS.indexOf(e.kind) < 0) { return null; }
    var W = ctx.W, H = ctx.H, kind = e.kind, def = DEFAULT_SIZE[kind];
    var el = { id: '', kind: kind };
    var id = safeId(e.id);
    if (!id || ctx.ids[id]) { id = uid('e'); while (ctx.ids[id]) { id = uid('e'); } }
    ctx.ids[id] = 1; el.id = id;
    el.points = (kind === 'line' || kind === 'arrow') ? normPoints(e.points, W, H) : null;
    el.x = numOrNull(e.x, -W, 2 * W); el.y = numOrNull(e.y, -H, 2 * H);
    el.w = num(e.w, def[0], 4, 4 * W); el.h = num(e.h, def[1], 4, 4 * H);
    if (el.points) {
      var xs = el.points.map(function (p) { return p[0]; }), ys = el.points.map(function (p) { return p[1]; });
      el.x = Math.min.apply(null, xs); el.y = Math.min.apply(null, ys);
      el.w = Math.max(4, Math.max.apply(null, xs) - el.x); el.h = Math.max(4, Math.max.apply(null, ys) - el.y);
    }
    el.rotate = num(e.rotate, 0, -360, 360);
    el.color = hex(e.color);
    el.stroke = num(e.stroke, kind === 'highlight' ? el.h : 6, 0.5, 400);
    el.fill = e.fill === 'none' || e.fill == null || e.fill === '' ? 'none' : (hex(e.fill) || 'none');
    el.opacity = num(e.opacity, kind === 'highlight' ? 0.45 : 1, 0, 1);
    el.text = kind === 'text' ? str(e.text) : '';
    el.size = num(e.size, 56, 8, 400);
    el.align = oneOf(e.align, ['left', 'center', 'right'], 'left');
    el.icon = kind === 'icon' && /^[a-z0-9][a-z0-9-]*$/.test(str(e.icon)) ? str(e.icon) : '';
    el.svg = kind === 'svg' ? sanitizeSvg(e.svg) : '';
    el.src = kind === 'image' && /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,[A-Za-z0-9+\/=\s]+$/i.test(str(e.src)) ? str(e.src).replace(/\s+/g, '') : '';
    el.shape = oneOf(e.shape, SHAPES, 'rect');
    el.effect = oneOf(e.effect, EFFECTS, defaultEffect(kind));
    if (kind === 'text' && el.effect === 'draw') { el.effect = 'write'; }
    el.startMs = numOrNull(e.startMs, 0, 3600000);
    el.drawMs = numOrNull(e.drawMs, 50, 600000);
    el.from = isObj(e.from) && num(e.from.x, null) != null && num(e.from.y, null) != null ?
      { x: num(e.from.x, 0, -2 * W, 3 * W), y: num(e.from.y, 0, -2 * H, 3 * H) } : null;
    el.z = Math.round(num(e.z, index, -100000, 100000));
    // v2 fields (hand-drawn look, fills, camera focus, narration cue, exits, per-element font)
    el.sketch = numOrNull(e.sketch, 0, 1);
    // hatch / scribble without a fill colour use the ink; 'solid' needs a fill colour
    el.fillStyle = oneOf(e.fillStyle, FILL_STYLES, el.fill !== 'none' ? 'solid' : 'none');
    if (el.fillStyle === 'solid' && el.fill === 'none') { el.fillStyle = 'none'; }
    // colour pass (the fill painted in with marker streaks after the outline) and a soft drop shadow
    el.colorize = e.colorize === true;
    el.shadow = e.shadow === true;
    el.focus = e.focus === true;
    el.cue = str(e.cue).trim();
    el.exitMs = numOrNull(e.exitMs, 0, 3600000);
    el.exitEffect = oneOf(e.exitEffect, EXIT_EFFECTS, el.effect === 'erase' ? 'erase' : 'none');
    el.eraseMs = numOrNull(e.eraseMs, 50, 600000);
    el.font = FONT_KEYS.indexOf(e.font) >= 0 ? e.font : null;
    // v3 motion: character motions, emphasis, morph key / library id (shared/whiteboard-motion.js)
    var Mo = motion();
    if (Mo) {
      el.motion = Mo.normMotion(e.motion); el.emphasis = Mo.normEmphasis(e.emphasis);
      el.morphKey = Mo.normKey(e.morphKey); el.lib = Mo.normKey(e.lib);
    }
    // 🗂 board tag (sticky / frame / connector parts — shared/whiteboard-board-core.js); only set when there is one
    var Bd = e.board ? boardMod() : null, tag = Bd ? Bd.normTag(e.board) : null;
    if (tag) { el.board = tag; }
    return el;
  }
  function normScene(s, ctx, index) {
    s = isObj(s) ? s : {};
    var id = safeId(s.id);
    if (!id || ctx.ids[id]) { id = uid('s'); while (ctx.ids[id]) { id = uid('s'); } }
    ctx.ids[id] = 1;
    var bg = BOARDS.indexOf(s.bg) >= 0 ? s.bg : hex(s.bg);
    var out = {
      id: id, title: str(s.title), narration: str(s.narration),
      minMs: num(s.minMs, 4000, 500, 3600000), holdMs: num(s.holdMs, 1200, 0, 600000),
      transition: oneOf(s.transition, TRANSITIONS, index ? 'none' : 'none'),
      transitionMs: num(s.transitionMs, TRANSITION_MS, 100, 10000),
      camera: oneOf(s.camera, CAMERAS, 'static'),
      elements: []
    };
    if (bg) { out.bg = bg; }
    var Ms = motion();
    if (Ms) { out.cameraPath = Ms.normCameraPath(s.cameraPath, ctx.W, ctx.H); }
    if (isObj(s.pos) && num(s.pos.x, null) != null && num(s.pos.y, null) != null) {
      out.pos = { x: num(s.pos.x, 0, -1e6, 1e6), y: num(s.pos.y, 0, -1e6, 1e6) };
    }
    (Array.isArray(s.elements) ? s.elements : []).forEach(function (e, i) { var n = normElement(e, ctx, i); if (n) { out.elements.push(n); } });
    return out;
  }
  /** validated copy of a project (unknown fields dropped, numbers clamped, colours checked, ids unique, SVG sanitised) */
  function normalize(p) {
    p = isObj(p) ? p : {};
    var size = SIZES[p.size] ? p.size : 'hd', S = SIZES[size];
    var ctx = { W: S.w, H: S.h, ids: {} };
    var fps = num(p.fps, 30);
    fps = FPS.reduce(function (best, f) { return Math.abs(f - fps) < Math.abs(best - fps) ? f : best; }, 30);
    var board = oneOf(p.board, BOARDS, 'white');
    var base = board === 'chalk' ? CHALK_PALETTE : board === 'blueprint' ? BLUEPRINT_PALETTE : DEFAULT_PALETTE;
    var palette = [];
    for (var i = 0; i < 6; i++) { palette.push(Array.isArray(p.palette) && hex(p.palette[i]) || base[i]); }
    var voice = isObj(p.voice) ? p.voice : {};
    var music = null;
    if (isObj(p.music) && /^data:audio\/[\w.+-]+;base64,[A-Za-z0-9+\/=\s]+$/i.test(str(p.music.src))) {
      music = { src: str(p.music.src).replace(/\s+/g, ''), name: str(p.music.name), volume: num(p.music.volume, 0.3, 0, 1) };
    }
    var out = {
      v: 1, id: safeId(p.id) || uid('wb'), title: str(p.title), size: size, board: board,
      hand: oneOf(p.hand, HANDS, board === 'chalk' ? 'chalk' : 'marker'),
      fps: fps, speed: num(p.speed, 1, 0.5, 2), font: oneOf(p.font, FONT_KEYS, 'hand'), palette: palette,
      voice: { on: voice.on === true, lang: /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(str(voice.lang)) ? str(voice.lang) : 'en', rate: num(voice.rate, 1, 0.5, 2) },
      music: music,
      style: normStyle(p.style),
      handScale: num(p.handScale, 1, 0.4, 2.5),
      canvas: oneOf(p.canvas, CANVASES, 'scenes'),
      captions: { on: isObj(p.captions) && p.captions.on === true, style: oneOf(isObj(p.captions) ? p.captions.style : '', CAPTION_STYLES, 'bar') },
      autoTalk: p.autoTalk !== false,
      handStyle: motion() ? motion().normHandStyle(p.handStyle) : { skin: 'light', sleeve: null, rest: false },
      sfx: motion() ? motion().normSfx(p.sfx) : { on: false, volume: 0.4 },
      scenes: []
    };
    ctx.ids[out.id] = 1;
    (Array.isArray(p.scenes) ? p.scenes : []).forEach(function (s, k) { out.scenes.push(normScene(s, ctx, k)); });
    if (!out.scenes.length) { out.scenes.push(normScene({ title: 'Scene 1' }, ctx, 0)); }
    return out;
  }
  /** project style: {sketch 0..1 (default 0.6; 0 = clean vector), texture marker|pen|chalk|clean|null (null = by board / hand), seed} */
  function normStyle(s) {
    s = isObj(s) ? s : {};
    return { sketch: num(s.sketch, 0.6, 0, 1), texture: TEXTURES.indexOf(s.texture) >= 0 ? s.texture : null,
      seed: Math.round(num(s.seed, 1, 0, 2147483647)) };
  }
  /** the texture in effect: the project's, else chalk on a chalk board / with the chalk hand, pen with the pen, marker */
  function textureOf(p) {
    var t = p && p.style && p.style.texture;
    if (TEXTURES.indexOf(t) >= 0) { return t; }
    if (p && (p.board === 'chalk' || p.hand === 'chalk')) { return 'chalk'; }
    if (p && p.hand === 'pen') { return 'pen'; }
    return 'marker';
  }
  /** sketchiness of one element (its own value, else the project's) */
  function sketchOf(p, el) {
    if (el && el.sketch != null && isFinite(el.sketch)) { return clamp01(el.sketch); }
    if (textureOf(p) === 'clean') { return 0; }
    return clamp01(p && p.style ? p.style.sketch : 0.6);
  }
  function clamp01(v) { v = +v; return !isFinite(v) ? 0 : v < 0 ? 0 : v > 1 ? 1 : v; }
  function newProject(opts) {
    opts = isObj(opts) ? opts : {};
    var p = {};
    Object.keys(opts).forEach(function (k) { p[k] = opts[k]; });
    if (!p.title) { p.title = 'Untitled whiteboard'; }
    if (!p.font) { p.font = 'hand-stroke'; }
    if (!Array.isArray(p.scenes) || !p.scenes.length) { p.scenes = [{ title: 'Scene 1' }]; }
    return normalize(p);
  }
  function newScene(opts) { return normScene(opts || {}, { W: 1920, H: 1080, ids: {} }, 1); }

  // ── single-stroke handwriting font ('hand-stroke', Hershey Sans 1-stroke — shared/whiteboard-hand-font.js) ──
  var handFontSrc = { data: null, tried: false };
  function handFont() {
    if (handFontSrc.data) { return handFontSrc.data; }
    var d = root && root.SNEWhiteboardHandFont;
    if (!d && !handFontSrc.tried && typeof require === 'function' && typeof __dirname === 'string') {
      handFontSrc.tried = true;
      try { d = require(__dirname + '/whiteboard-hand-font.js'); } catch (_) { /* not available */ }
    }
    if (d && d.glyphs) { handFontSrc.data = d; }
    return handFontSrc.data;
  }
  function setHandFont(data) { handFontSrc.data = data && data.glyphs ? data : null; handFontSrc.tried = true; }
  function hasHandFont() { return !!handFont(); }
  /** characters the font doesn't have but that read the same */
  var HAND_MAP = {};
  [[0x2018, "'"], [0x2019, "'"], [0x201a, ','], [0x201b, "'"], [0x201e, '"'], [0x2032, "'"], [0x2033, '"'], [0xa0, ' '], [9, ' '],
    [0x2010, '-'], [0x2011, '-'], [0x2012, '-'], [0x2212, '-'], [0x2022, String.fromCharCode(0xb7)], [0x2009, ' '], [0x202f, ' ']]
    .forEach(function (p) { HAND_MAP[String.fromCharCode(p[0])] = p[1]; });
  var ELLIPSIS = new RegExp(String.fromCharCode(0x2026), 'g');
  function handText(text) { return str(text).replace(ELLIPSIS, '...').replace(/\r\n?/g, '\n'); }
  function handGlyph(ch) {
    var f = handFont();
    if (!f) { return null; }
    return f.glyphs[ch] || (HAND_MAP[ch] != null ? f.glyphs[HAND_MAP[ch]] : null) || null;
  }
  /** every character (newlines aside) can be written with the single-stroke font */
  function canHandStroke(text) {
    if (!handFont()) { return false; }
    var t = handText(text);
    for (var i = 0; i < t.length; i++) { var c = t.charAt(i); if (c !== '\n' && !handGlyph(c)) { return false; } }
    return true;
  }
  var HAND_TRACK = 0.03; // letter spacing, share of the font size
  function handAdvance(ch, size) {
    var g = handGlyph(ch), f = handFont();
    return ((g ? g[0] : (f ? f.space : 378)) / 1000 + HAND_TRACK) * size;
  }
  function handWidth(s, size) { var w = 0; for (var i = 0; i < s.length; i++) { w += handAdvance(s.charAt(i), size); } return w; }
  /** the font in effect for a text element ('hand-stroke' falls back to 'hand' for text it can't write) */
  function textFont(project, el) {
    var f = (el && el.font) || (project && project.font) || 'hand';
    if (f === 'hand-stroke' && !canHandStroke(el ? el.text : '')) { return 'hand'; }
    return f;
  }
  function wrapHand(text, w, size) {
    var lines = [], t = handText(text);
    t.split('\n').forEach(function (para) {
      var words = para.split(/ +/).filter(function (x) { return x !== ''; }), cur = '';
      if (!words.length) { lines.push(''); return; }
      words.forEach(function (wd) {
        while (handWidth(wd, size) > w && wd.length > 1) {
          if (cur) { lines.push(cur); cur = ''; }
          var k = 1;
          while (k < wd.length && handWidth(wd.slice(0, k + 1), size) <= w) { k++; }
          lines.push(wd.slice(0, k)); wd = wd.slice(k);
        }
        var cand = cur ? cur + ' ' + wd : wd;
        if (cur && handWidth(cand, size) > w) { lines.push(cur); cur = wd; } else { cur = cand; }
      });
      lines.push(cur);
    });
    return lines.map(function (l) { return { text: l, width: handWidth(l, size) }; });
  }
  /**
   * glyph strokes of wrapped lines, in writing order, in element-local px: [{points: [[x,y]…], line, char}].
   * opts: {size, align, w, lineH, sketch (0..1: small per-glyph tilt / baseline drift), seed}
   */
  function handStrokes(lines, opts) {
    opts = opts || {};
    var size = opts.size || 56, k = size / 1000, lh = opts.lineH || size * LINE_H, out = [], w = opts.w || 0;
    var sk = clamp01(opts.sketch == null ? 0 : opts.sketch), rnd = rng(hashStr('txt' + (opts.seed || 0))), slant = sk * 0.16;
    (lines || []).forEach(function (ln, li) {
      var x = opts.align === 'center' ? (w - ln.width) / 2 : opts.align === 'right' ? w - ln.width : 0;
      var base = size * 0.95 + li * lh;
      for (var i = 0; i < ln.text.length; i++) {
        var ch = ln.text.charAt(i), g = handGlyph(ch), adv = handAdvance(ch, size);
        var r1 = rnd(), r2 = rnd(), r3 = rnd();
        if (g && g[1].length) {
          var tilt = (r1 - 0.5) * 2 * 3 * sk * Math.PI / 180, dy = (r2 - 0.5) * size * 0.035 * sk + Math.sin(i * 0.55 + li) * size * 0.012 * sk;
          var sc = 1 + (r3 - 0.5) * 0.05 * sk, cx = x + adv / 2, cs = Math.cos(tilt), sn = Math.sin(tilt);
          g[1].forEach(function (st) {
            var pts = [];
            for (var j = 0; j + 1 < st.length; j += 2) {
              var px = x + st[j] * k * sc + st[j + 1] * k * slant, py = base - st[j + 1] * k * sc + dy;
              var ddx = px - cx, ddy = py - base;
              pts.push([round(cx + ddx * cs - ddy * sn, 2), round(base + ddx * sn + ddy * cs, 2)]);
            }
            if (pts.length === 1) { pts.push([pts[0][0] + 0.01, pts[0][1]]); }
            out.push({ points: pts, line: li, char: ch });
          });
        }
        x += adv;
      }
    });
    return out;
  }

  // ── hand-drawn look: deterministic roughening, hatch / scribble fills ──
  function hashStr(s) {
    var h = 2166136261;
    s = str(s);
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  /** small seeded random generator (mulberry32) */
  function rng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function resample(pts, step) {
    if (!pts || pts.length < 2) { return (pts || []).slice(); }
    var out = [pts[0]];
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy);
      var n = Math.max(1, Math.ceil(L / step));
      for (var k = 1; k <= n; k++) { out.push([a[0] + dx * k / n, a[1] + dy * k / n]); }
    }
    return out;
  }
  function wobble(pts, amp, rnd, wave, shift) {
    var p1 = rnd() * 6.283, p2 = rnd() * 6.283, f1 = 6.283 / (wave * (0.75 + rnd() * 0.6)), f2 = 6.283 / (wave * 0.33 * (0.75 + rnd() * 0.6));
    var s = 0, out = [], n = pts.length, sx = shift ? shift[0] : 0, sy = shift ? shift[1] : 0;
    for (var i = 0; i < n; i++) {
      if (i) { s += Math.sqrt(Math.pow(pts[i][0] - pts[i - 1][0], 2) + Math.pow(pts[i][1] - pts[i - 1][1], 2)); }
      var a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy) || 1;
      var o = amp * (0.68 * Math.sin(s * f1 + p1) + 0.32 * Math.sin(s * f2 + p2));
      out.push([round(pts[i][0] - dy / L * o + sx, 2), round(pts[i][1] + dx / L * o + sy, 2)]);
    }
    return out;
  }
  function extendEnds(pts, a, b) {
    if (pts.length < 2) { return pts; }
    var p0 = pts[0], p1 = pts[1], q0 = pts[pts.length - 1], q1 = pts[pts.length - 2];
    var d0 = Math.sqrt(Math.pow(p0[0] - p1[0], 2) + Math.pow(p0[1] - p1[1], 2)) || 1, d1 = Math.sqrt(Math.pow(q0[0] - q1[0], 2) + Math.pow(q0[1] - q1[1], 2)) || 1;
    var out = pts.slice();
    out[0] = [round(p0[0] + (p0[0] - p1[0]) / d0 * a, 2), round(p0[1] + (p0[1] - p1[1]) / d0 * a, 2)];
    out[out.length - 1] = [round(q0[0] + (q0[0] - q1[0]) / d1 * b, 2), round(q0[1] + (q0[1] - q1[1]) / d1 * b, 2)];
    return out;
  }
  /**
   * roughened copies of one stroke (deterministic for a seed): [[x,y]…] per pass.
   * opts: {sketch 0..1, unit (user units per output px, default 1), width (stroke px), closed, double (two passes),
   *        seed, wave (px, bow length), overshoot (false = open strokes end where they end)} — the geometry stays where it
   *        was (offsets of a few px only).
   */
  function sketchStrokes(points, opts) {
    opts = opts || {};
    var sk = clamp01(opts.sketch == null ? 0.6 : opts.sketch), u = opts.unit > 0 ? opts.unit : 1;
    if (!points || points.length < 2 || sk <= 0) { return [points ? points.slice() : []]; }
    var len = polyLength(points), lenPx = len / u;
    var wpx = opts.width > 0 ? opts.width : 4;
    var amp = Math.min(sk * (2.4 + wpx * 0.22), Math.max(0.6, lenPx * 0.035)) * u;
    var rnd = rng(opts.seed == null ? 7 : opts.seed), wave = (opts.wave || 240) * u;
    var step = Math.max(2 * u, Math.min(14 * u, len / 24));
    var base = resample(points, step), passes = [];
    var ov = sk * (5 + wpx * 0.8) * u, n = opts.double ? 2 : 1;
    for (var p = 0; p < n; p++) {
      var shift = p ? [(rnd() - 0.5) * amp * 1.4, (rnd() - 0.5) * amp * 1.4] : null;
      var pts = base;
      if (opts.closed) {
        // start a little further along (second pass) and run past the start — the loop overlaps like a real pen
        var extra = [], acc = 0;
        for (var i = 1; i < base.length && acc < ov * 1.6; i++) {
          acc += Math.sqrt(Math.pow(base[i][0] - base[i - 1][0], 2) + Math.pow(base[i][1] - base[i - 1][1], 2));
          extra.push(base[i]);
        }
        pts = base.concat(extra);
      }
      var w = wobble(pts, amp * (p ? 0.85 : 1), rnd, wave, shift);
      if (!opts.closed && opts.overshoot !== false) { w = extendEnds(w, ov * (0.2 + 0.8 * rnd()), ov * (0.3 + 0.7 * rnd())); }
      passes.push(w);
    }
    return passes;
  }
  /** polygon rings (closed point lists) → hatch segments [[x1,y1],[x2,y2]] at an angle (deg), gap apart (even-odd) */
  function hatchSegments(rings, opts) {
    opts = opts || {};
    var ang = (opts.angle == null ? -45 : opts.angle) * Math.PI / 180, gap = Math.max(2, opts.gap || 14);
    var cs = Math.cos(-ang), sn = Math.sin(-ang), edges = [], lo = Infinity, hi = -Infinity;
    (rings || []).forEach(function (r) {
      for (var i = 0; i < r.length; i++) {
        var a = r[i], b = r[(i + 1) % r.length];
        var ax = a[0] * cs - a[1] * sn, ay = a[0] * sn + a[1] * cs, bx = b[0] * cs - b[1] * sn, by = b[0] * sn + b[1] * cs;
        if (ay === by) { continue; }
        edges.push([ax, ay, bx, by]);
        lo = Math.min(lo, ay, by); hi = Math.max(hi, ay, by);
      }
    });
    var rows = [];
    if (!edges.length) { return rows; }
    var icos = Math.cos(ang), isin = Math.sin(ang);
    function back(x, y) { return [round(x * icos - y * isin, 2), round(x * isin + y * icos, 2)]; }
    for (var y = lo + gap / 2; y < hi; y += gap) {
      var xs = [];
      edges.forEach(function (e) {
        var y0 = Math.min(e[1], e[3]), y1 = Math.max(e[1], e[3]);
        if (y < y0 || y >= y1) { return; }
        xs.push(e[0] + (y - e[1]) * (e[2] - e[0]) / (e[3] - e[1]));
      });
      xs.sort(function (a, b) { return a - b; });
      var row = [];
      for (var k = 0; k + 1 < xs.length; k += 2) {
        var inset = Math.min(gap * 0.25, (xs[k + 1] - xs[k]) * 0.2);
        if (xs[k + 1] - xs[k] > 2 * inset + 0.5) { row.push([back(xs[k] + inset, y), back(xs[k + 1] - inset, y)]); }
      }
      rows.push(row);
    }
    return rows;
  }
  /**
   * shade / marker fill strokes (deterministic for opts.seed):
   * - marker: broad streaks over the whole region at -18°, ends a little uneven (inset by half the marker width);
   * - shade: thin diagonal strokes on the far side only (the 38 % of the region furthest along 45°), like pencil shading.
   * opts {gap, width (marker width, user units), seed, side (0..1 share for shade)}
   */
  function looseFillStrokes(rings, style, opts) {
    var gap = opts.gap || 14, out = [], rnd = rng(opts.seed == null ? 11 : opts.seed);
    if (style === 'marker') {
      var mw = opts.width > 0 ? opts.width : gap * 1.1;
      hatchSegments(rings, { angle: opts.angle == null ? -18 : opts.angle, gap: gap }).forEach(function (row, i) {
        row.forEach(function (seg) {
          var a = seg[0], b = seg[1], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy);
          if (L < mw * 0.6) { return; }
          var ux = dx / L, uy = dy / L, i0 = mw * (0.35 + rnd() * 0.3), i1 = mw * (0.35 + rnd() * 0.3);
          if (L - i0 - i1 < mw * 0.3) { i0 = i1 = Math.max(0, (L - mw * 0.3) / 2); }
          var p = [round(a[0] + ux * i0, 2), round(a[1] + uy * i0, 2)], q = [round(b[0] - ux * i1, 2), round(b[1] - uy * i1, 2)];
          out.push(i % 2 ? [q, p] : [p, q]);
        });
      });
      return out;
    }
    // shade: keep the part of each 45° stroke that lies beyond the threshold along the shading direction
    var share = opts.side > 0 && opts.side < 1 ? opts.side : 0.38, dirx = Math.SQRT1_2, diry = Math.SQRT1_2, lo = Infinity, hi = -Infinity;
    (rings || []).forEach(function (r) { r.forEach(function (p) { var d = p[0] * dirx + p[1] * diry; lo = Math.min(lo, d); hi = Math.max(hi, d); }); });
    if (!(hi > lo)) { return out; }
    var thr = hi - (hi - lo) * share;
    hatchSegments(rings, { angle: opts.angle == null ? 50 : opts.angle, gap: gap * 0.75 }).forEach(function (row, i) {
      row.forEach(function (seg) {
        var a = seg[0], b = seg[1], da = a[0] * dirx + a[1] * diry, db = b[0] * dirx + b[1] * diry;
        if (da < thr && db < thr) { return; }
        if (da < thr) { var t = (thr - da) / (db - da); a = [round(a[0] + (b[0] - a[0]) * t, 2), round(a[1] + (b[1] - a[1]) * t, 2)]; }
        else if (db < thr) { var t2 = (thr - db) / (da - db); b = [round(b[0] + (a[0] - b[0]) * t2, 2), round(b[1] + (a[1] - b[1]) * t2, 2)]; }
        if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) < gap * 0.4) { return; }
        out.push(i % 2 ? [b, a] : [a, b]);
      });
    });
    return out;
  }
  /**
   * fill strokes for a fill style inside polygon rings: [[x,y]…] polylines in drawing order.
   * hatch = parallel strokes, cross-hatch = two directions, scribble = one zig-zag per region.
   */
  function fillStrokes(rings, style, opts) {
    opts = opts || {};
    var gap = opts.gap || 14, out = [];
    if (style === 'shade' || style === 'marker') { return looseFillStrokes(rings, style, opts); }
    function lines(angle) { hatchSegments(rings, { angle: angle, gap: gap }).forEach(function (row, i) {
      row.forEach(function (seg) { out.push(i % 2 ? [seg[1], seg[0]] : [seg[0], seg[1]]); });
    }); }
    if (style === 'hatch') { lines(opts.angle == null ? -45 : opts.angle); }
    else if (style === 'cross-hatch') { lines(-45); lines(45); }
    else if (style === 'scribble') {
      // one zig-zag per region: each row's segment joins the open chain whose end is nearest (a far jump starts a new one)
      var rows = hatchSegments(rings, { angle: opts.angle == null ? -32 : opts.angle, gap: gap * 0.7 }), open = [], done = [];
      rows.forEach(function (row, i) {
        var next = [];
        row.forEach(function (seg) {
          var a = i % 2 ? seg[1] : seg[0], b = i % 2 ? seg[0] : seg[1], best = -1, bd = gap * 2.6;
          open.forEach(function (c, k) {
            var e = c[c.length - 1], d = Math.sqrt(Math.pow(e[0] - a[0], 2) + Math.pow(e[1] - a[1], 2));
            if (d < bd) { bd = d; best = k; }
          });
          var ch = best >= 0 ? open.splice(best, 1)[0] : [];
          ch.push(a, b); next.push(ch);
        });
        open.forEach(function (c) { done.push(c); });
        open = next;
      });
      open.concat(done).forEach(function (c) { if (c.length >= 2) { out.push(c); } });
    }
    return out;
  }

  // ── narration: word times, cues, captions ──
  function normWord(w) { return str(w).toLowerCase().replace(/[^0-9a-zÀ-ɏͰ-ϿЀ-ӿ]+/g, ''); }
  function syllables(w) {
    var s = str(w).toLowerCase(), letters = s.replace(/[^a-zÀ-ɏ]/g, '');
    var digits = s.replace(/[^0-9]/g, '').length;
    if (!letters) { return Math.max(1, Math.round(digits * 0.9) || Math.ceil(s.length / 3)); }
    var m = letters.replace(/e$/, '').match(/[aeiouyà-ÿ]+/g);
    return Math.max(1, (m ? m.length : 1) + Math.round(digits * 0.9));
  }
  /**
   * estimated word timing of a narration: [{word (as written), start, end}] in ms from the narration start.
   * opts: {rate (1), durationMs (scale to this spoken length)}. Punctuation adds pauses. Nothing of the text is dropped.
   */
  function wordTimes(narration, opts) {
    opts = opts || {};
    var rate = num(opts.rate, 1, 0.25, 4), toks = str(narration).split(/\s+/).filter(function (t) { return t !== ''; });
    var raw = [], t = 0;
    toks.forEach(function (tok) {
      var d = Math.max(150, syllables(tok) * 210) / rate;
      raw.push({ word: tok, start: t, end: t + d });
      t += d + 40 / rate;
      if (/[.!?]["')\]]*$/.test(tok)) { t += 420 / rate; } else if (/[;:]["')\]]*$/.test(tok)) { t += 300 / rate; } else if (/[,–—-]["')\]]*$/.test(tok)) { t += 220 / rate; }
    });
    var total = raw.length ? raw[raw.length - 1].end : 0, want = num(opts.durationMs, 0, 0), f = want > 0 && total > 0 ? want / total : 1;
    return raw.map(function (r) { return { word: r.word, start: Math.round(r.start * f), end: Math.round(r.end * f) }; });
  }
  /** index of the first word of a cue phrase in a word list (from `from` on, else from the start), -1 when not spoken */
  function findCue(words, cue, from) {
    var parts = str(cue).split(/\s+/).map(normWord).filter(Boolean);
    if (!parts.length || !words || !words.length) { return -1; }
    function at(i) { for (var k = 0; k < parts.length; k++) { if (!words[i + k] || normWord(words[i + k].word) !== parts[k]) { return false; } } return true; }
    var i;
    for (i = Math.max(0, from || 0); i < words.length; i++) { if (at(i)) { return i; } }
    for (i = 0; i < Math.min(from || 0, words.length); i++) { if (at(i)) { return i; } }
    return -1;
  }
  function cleanWords(list) {
    if (!Array.isArray(list)) { return null; }
    var out = [];
    list.forEach(function (w) {
      if (!w || w.word == null) { return; }
      var s = num(w.start, null, 0), e = num(w.end, null, 0);
      if (s == null) { return; }
      out.push({ word: str(w.word), start: Math.round(s), end: Math.round(e == null || e < s ? s : e) });
    });
    return out;
  }
  /** caption cues of a plan / timeline: [{start, end, text, sceneId, words: [{word, start, end}] (absolute ms)}] */
  function captionCues(project, timeline, words) {
    var out = [], list = (timeline && timeline.scenes) || [];
    list.forEach(function (s) {
      var sc = (project.scenes || []).filter(function (x) { return x.id === s.id; })[0];
      var ws = cleanWords(words && words[s.id]) || s.words || (sc && sc.narration ? wordTimes(sc.narration, {
        rate: project.voice && project.voice.rate, durationMs: s.narrationMs || estimateNarrationMs(sc.narration, project.voice && project.voice.rate) }) : []);
      var base = s.drawStart != null ? s.drawStart : s.start, cur = [], chars = 0;
      function flush() {
        if (!cur.length) { return; }
        out.push({ start: base + cur[0].start, end: base + cur[cur.length - 1].end, text: cur.map(function (w) { return w.word; }).join(' '),
          sceneId: s.id, words: cur.map(function (w) { return { word: w.word, start: base + w.start, end: base + w.end }; }) });
        cur = []; chars = 0;
      }
      ws.forEach(function (w) {
        if (cur.length && chars + w.word.length + 1 > 42) { flush(); }
        cur.push(w); chars += w.word.length + 1;
        if (/[.!?;]["')\]]*$/.test(w.word)) { flush(); }
      });
      flush();
    });
    // a cue stays a little after its last word, never into the next one, and at least 700 ms when there is room
    for (var i = 0; i < out.length; i++) {
      var next = out[i + 1] ? out[i + 1].start : Infinity;
      out[i].end = Math.min(next, Math.max(out[i].end + 250, out[i].start + 700));
    }
    return out;
  }
  function stamp(ms, sep) {
    ms = Math.max(0, Math.round(ms));
    var h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, f = ms % 1000;
    function p(n, w) { n = String(n); while (n.length < w) { n = '0' + n; } return n; }
    return p(h, 2) + ':' + p(m, 2) + ':' + p(s, 2) + sep + p(f, 3);
  }
  /** SubRip captions of the narration (timeline = projectTimeline / plan; words = optional {sceneId: [{word,start,end}]}) */
  function toSrt(project, timeline, words) {
    return captionCues(project, timeline || projectTimeline(project), words).map(function (c, i) {
      return (i + 1) + '\n' + stamp(c.start, ',') + ' --> ' + stamp(c.end, ',') + '\n' + c.text + '\n';
    }).join('\n');
  }
  function toVtt(project, timeline, words) {
    return 'WEBVTT\n\n' + captionCues(project, timeline || projectTimeline(project), words).map(function (c) {
      return stamp(c.start, '.') + ' --> ' + stamp(c.end, '.') + '\n' + c.text.replace(/-->/g, '→') + '\n';
    }).join('\n');
  }

  // ── text wrapping (estimate; nothing is cut — long words are broken by characters) ──
  function wrapText(text, w, size, font) {
    if (font === 'hand-stroke' && canHandStroke(text)) { return wrapHand(text, w, size); }
    var cw = size * (CHAR_W[font] || CHAR_W.hand), max = Math.max(1, Math.floor(w / cw)), lines = [];
    str(text).split(/\r?\n/).forEach(function (para) {
      var words = para.split(/\s+/).filter(function (x) { return x !== ''; }), cur = '';
      if (!words.length) { lines.push(''); return; }
      words.forEach(function (wd) {
        while (wd.length > max) {
          if (cur) { lines.push(cur); cur = ''; }
          lines.push(wd.slice(0, max)); wd = wd.slice(max);
        }
        var t = cur ? cur + ' ' + wd : wd;
        if (t.length > max && cur) { lines.push(cur); cur = wd; } else { cur = t; }
      });
      lines.push(cur);
    });
    return lines.map(function (l) { return { text: l, width: l.length * cw }; });
  }

  // ── timing ──
  function svgComplexity(markup) {
    var tree = parseSvg(markup), total = 0, count = 0;
    if (!tree) { return { length: 0, count: 0, diag: 1 }; }
    (function walk(n, inDefs) {
      (n.children || []).forEach(function (c) {
        var d = inDefs || /^(defs|clipPath|mask|pattern|symbol|marker)$/.test(c.tag);
        if (!d && DRAWABLE[c.tag]) { count++; total += pathLength(leafToPath(c)); }
        walk(c, d);
      });
    })(tree, false);
    var vb = viewBoxOf(tree);
    return { length: total, count: count, diag: Math.sqrt(vb.w * vb.w + vb.h * vb.h) || 1 };
  }
  function viewBoxOf(tree) {
    var a = (tree && tree.attrs) || {}, v = str(a.viewBox).trim().split(/[\s,]+/).map(Number);
    if (v.length === 4 && v.every(isFinite) && v[2] > 0 && v[3] > 0) { return { x: v[0], y: v[1], w: v[2], h: v[3] }; }
    var w = num(parseFloat(a.width), 100, 1), h = num(parseFloat(a.height), 100, 1);
    return { x: 0, y: 0, w: w, h: h };
  }
  /** natural draw time of one element at speed 1 */
  function drawEstimate(el, opts) {
    var eff = el.effect, font = (el && el.font) || (opts && opts.font) || 'hand';
    if (font === 'hand-stroke' && el.kind === 'text' && !canHandStroke(el.text)) { font = 'hand'; }
    if (eff === 'fade') { return 600; }
    if (eff === 'pop') { return 450; }
    if (eff === 'slide') { return 700; }
    if (eff === 'count') { return 1400; }
    if (eff === 'grow') { return 900; }
    if (eff === 'highlight-sweep') {
      var sweep = Math.min(1500, 500 + el.w * 0.45);
      return el.kind === 'text' ? Math.max(400, str(el.text).replace(/\s+/g, ' ').trim().length * (MS_PER_CHAR_BY_FONT[font] || MS_PER_CHAR)) + sweep : sweep;
    }
    var fillExtra = el.kind === 'shape' ? ({ hatch: 550, 'cross-hatch': 950, scribble: 800, shade: 500, marker: 650 }[el.fillStyle] || 0) : 0;
    if (el.colorize && (el.kind === 'shape' || el.kind === 'svg')) { fillExtra += 700; }
    switch (el.kind) {
      case 'text': return Math.max(400, str(el.text).replace(/\s+/g, ' ').trim().length * (MS_PER_CHAR_BY_FONT[font] || MS_PER_CHAR));
      case 'icon': {
        var len = iconNodes(el.icon).reduce(function (s, n) { return s + pathLength(leafToPath(n)); }, 0);
        return len ? Math.min(4000, Math.max(600, 500 + len * 12)) : 1200;
      }
      case 'svg': {
        var c = svgComplexity(el.svg);
        return Math.min(9000, Math.max(800, 600 + c.length / c.diag * 450 + c.count * 60)) + (el.colorize ? 1200 : 0);
      }
      case 'shape': return (/^(star|cloud|bubble)$/.test(el.shape) ? 1000 : 700) + fillExtra;
      case 'line': case 'arrow': {
        var pl = el.points ? polyLength(el.points) : el.w;
        return Math.min(2500, 400 + pl * 0.45 + (el.kind === 'arrow' ? 250 : 0));
      }
      case 'highlight': return Math.min(1500, 350 + el.w * 0.4);
      case 'image': return 900;
      default: return 700;
    }
  }
  function orderOf(elements) {
    return (elements || []).map(function (e, i) { return { e: e, i: i }; })
      .sort(function (a, b) { return (a.e.z || 0) - (b.e.z || 0) || a.i - b.i; }).map(function (x) { return x.e; });
  }
  /**
   * elements of a scene with resolved startMs / drawMs / endMs (ms from the scene's drawing start), in draw order.
   * opts: {speed (default 1), narrationMs (spoken length: the scene is stretched so drawing spans it), gapMs}
   */
  function autoTiming(scene, opts) {
    opts = opts || {};
    var speed = num(opts.speed, 1, 0.5, 2), gap = num(opts.gapMs, GAP_MS, 0) / speed;
    var list = orderOf(scene && scene.elements).map(function (e) { var c = clone(e); c._auto = c.startMs == null; c._autoDraw = c.drawMs == null; return c; });
    // narration cues first: an element with a cue starts when its word is spoken (words: [{word, start, end}])
    var words = Array.isArray(opts.words) ? opts.words : null, cued = 0, wi = 0;
    if (!words && scene && scene.narration && list.some(function (e) { return e._auto && e.cue; })) {
      words = wordTimes(scene.narration, { rate: opts.rate, durationMs: num(opts.narrationMs, 0, 0) || estimateNarrationMs(scene.narration, opts.rate) });
    }
    list.forEach(function (e) {
      if (!e._auto || !e.cue || !words) { return; }
      var k = findCue(words, e.cue, wi);
      if (k < 0) { return; }
      e._cueMs = words[k].start; e._cueWord = k; wi = k + 1; cued++;
    });
    var t = LEAD_MS;
    list.forEach(function (e) {
      if (e._autoDraw) { e.drawMs = Math.round(drawEstimate(e, opts) / speed); }
      if (e._cueMs != null) { e.startMs = Math.round(e._cueMs); e.cueMs = e.startMs; }
      else if (e._auto) { e.startMs = Math.round(t); }
      e.endMs = e.startMs + e.drawMs;
      t = Math.max(t, e.endMs + gap);
    });
    var natural = list.reduce(function (m, e) { return Math.max(m, e.endMs); }, 0);
    var nar = num(opts.narrationMs, 0, 0);
    var autos = list.filter(function (e) { return e._auto; });
    if (nar > natural && autos.length && natural > LEAD_MS && !cued) {
      var f = (nar - LEAD_MS) / (natural - LEAD_MS);
      list.forEach(function (e) {
        if (e._auto) { e.startMs = Math.round(LEAD_MS + (e.startMs - LEAD_MS) * f); }
        if (e._autoDraw && e._auto) { e.drawMs = Math.round(e.drawMs * f); }
        e.endMs = e.startMs + e.drawMs;
      });
    }
    list.forEach(function (e) { delete e._auto; delete e._autoDraw; delete e._cueMs; delete e._cueWord; });
    return list;
  }
  /** exit window of a timed element inside its scene: {start, end, effect} or null */
  function exitOf(e, sceneDur, speed) {
    var eff = e.exitEffect || 'none';
    if (eff === 'none') { return null; }
    var dur = Math.round((e.eraseMs != null ? e.eraseMs : 650) / (speed || 1));
    var st = e.exitMs != null ? e.exitMs : (e.effect === 'erase' ? sceneDur - dur - 200 : null);
    if (st == null) { return null; }
    st = Math.max(st, e.endMs);
    return { start: st, end: st + dur, effect: eff };
  }
  /** board canvas: top-left of a scene's frame on the big board (scene.pos, else an automatic grid) */
  function scenePos(project, index) {
    var S = sizeOf(project), list = (project && project.scenes) || [], s = list[index];
    if (s && s.pos) { return { x: s.pos.x, y: s.pos.y }; }
    var cols = Math.max(1, Math.ceil(Math.sqrt(list.length || 1)));
    return { x: (index % cols) * Math.round(S.w * 1.15), y: Math.floor(index / cols) * Math.round(S.h * 1.15) };
  }
  /** the board area every scene covers (+ a margin), for the board background */
  function boardBounds(project) {
    var S = sizeOf(project), x0 = 0, y0 = 0, x1 = S.w, y1 = S.h;
    ((project && project.scenes) || []).forEach(function (s, i) {
      var p = scenePos(project, i);
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + S.w); y1 = Math.max(y1, p.y + S.h);
    });
    var m = Math.round(Math.max(S.w, S.h) * 0.6);
    return { x: x0 - m, y: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m };
  }
  /** a scene's elements laid out (layoutSuggest), cached on the plan entry */
  function sceneElements(entry, size) {
    if (!entry) { return []; }
    if (entry._laid && entry._laidFor === entry.elements) { return entry._laid; }
    var laid = layoutSuggest(entry.elements, size);
    try {
      Object.defineProperty(entry, '_laid', { value: laid, writable: true, configurable: true, enumerable: false });
      Object.defineProperty(entry, '_laidFor', { value: entry.elements, writable: true, configurable: true, enumerable: false });
    } catch (_) { entry._laid = laid; entry._laidFor = entry.elements; }
    return laid;
  }
  function boxOf(el) { return { x: el.x || 0, y: el.y || 0, w: el.w || 1, h: el.h || 1 }; }
  function smooth(t) { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function lerpCam(a, b, t) { return { zoom: lerp(a.zoom, b.zoom, t), x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) }; }
  function fitCam(box, S, pad, maxZ) {
    var z = Math.min(S.w / Math.max(1, box.w * pad), S.h / Math.max(1, box.h * pad));
    z = Math.max(1, Math.min(maxZ || CAM_MAX_ZOOM, z));
    return { zoom: z, x: box.x + box.w / 2, y: box.y + box.h / 2 };
  }
  function clampCam(c, S) {
    var hw = S.w / (2 * c.zoom), hh = S.h / (2 * c.zoom);
    return { zoom: c.zoom, x: Math.max(hw, Math.min(S.w - hw, c.x)), y: Math.max(hh, Math.min(S.h - hh, c.y)) };
  }
  /**
   * camera of a scene at a time (ms from its drawing start): {zoom, x, y} = view centre in scene px.
   * scene.camera: static | follow (gently zooms / pans to the element being drawn, max 1.6×) | zoom-in (slow Ken Burns) |
   * pan (slow sideways move); element focus: true zooms to that element while it draws, then back.
   */
  function cameraAt(project, entry, local) {
    var S = sizeOf(project), home = { zoom: 1, x: S.w / 2, y: S.h / 2 };
    if (!entry) { return home; }
    var mode = (entry.scene && entry.scene.camera) || 'static', dur = Math.max(1, entry.duration || 1), els = sceneElements(entry, S);
    var t = local, cam = home, Mc = motion();
    if (Mc && Mc.hasCameraPath(entry.scene)) {
      cam = Mc.cameraPathAt(entry.scene.cameraPath, t, S);
    } else if (mode === 'zoom-in') {
      var q = smooth(t / dur), first = els.filter(function (e) { return e.focus; })[0] || els[0];
      var tx = first ? first.x + first.w / 2 : S.w / 2, ty = first ? first.y + first.h / 2 : S.h / 2;
      cam = { zoom: 1 + 0.16 * q, x: lerp(S.w / 2, tx, 0.35 * q), y: lerp(S.h / 2, ty, 0.35 * q) };
    } else if (mode === 'pan') {
      var qp = Math.max(0, Math.min(1, t / dur));
      cam = { zoom: 1.12, x: S.w / 2 + (qp - 0.5) * S.w * 0.09, y: S.h / 2 };
    } else if (mode === 'follow') {
      var seq = els.slice().sort(function (a, b) { return a.startMs - b.startMs; }), MOVE = 900;
      cam = home;
      var prevEnd = -Infinity;
      for (var i = 0; i < seq.length; i++) {
        var e = seq[i], tgt = fitCam(boxOf(e), S, 2.4, CAM_MAX_ZOOM);
        var mv = Math.min(MOVE, Math.max(300, e.startMs - Math.max(0, prevEnd)));
        if (t < e.startMs - mv) { break; }
        if (t < e.startMs) { cam = lerpCam(cam, tgt, smooth((t - (e.startMs - mv)) / mv)); break; }
        cam = tgt; prevEnd = e.endMs;
      }
      var lastEnd = seq.reduce(function (m, x) { return Math.max(m, x.endMs); }, 0);
      if (seq.length && t > lastEnd + 500) { cam = lerpCam(cam, home, smooth((t - lastEnd - 500) / 1200)); }
    }
    // focus elements: zoom to the element while it draws, then back
    var best = null, bw = 0;
    els.forEach(function (e) {
      if (!e.focus) { return; }
      var w = smooth((t - (e.startMs - 700)) / 700) * (1 - smooth((t - e.endMs - 300) / 800));
      if (w > bw) { bw = w; best = e; }
    });
    if (best && bw > 0) { cam = lerpCam(cam, fitCam(boxOf(best), S, 1.9, CAM_MAX_ZOOM), bw); }
    return clampCam(cam, S);
  }
  function lastEnd(timed) { return timed.reduce(function (m, e) { return Math.max(m, e.endMs); }, 0); }
  /** length of a scene's drawing part (without the transition into it) */
  function sceneDuration(scene, opts) {
    opts = opts || {};
    var timed = opts.timed || autoTiming(scene, opts), nar = num(opts.narrationMs, 0, 0);
    return Math.round(Math.max(scene.minMs || 4000, lastEnd(timed), nar ? nar + 200 : 0) + (scene.holdMs == null ? 1200 : scene.holdMs));
  }
  function estimateNarrationMs(text, rate) {
    var t = str(text).trim();
    if (!t) { return 0; }
    var words = t.split(/\s+/).length, r = num(rate, 1, 0.25, 4);
    var pauses = (t.match(/[.!?;:](\s|$)/g) || []).length;
    return Math.round(words / (150 * r) * 60000 + pauses * 250 / r);
  }
  function narrationFor(project, scene, map) {
    if (map && map[scene.id] != null && isFinite(map[scene.id])) { return Math.max(0, +map[scene.id]); }
    if (project.voice && project.voice.on && scene.narration) { return estimateNarrationMs(scene.narration, project.voice.rate); }
    return 0;
  }
  /** everything the player needs: per scene the timed elements and its place on the timeline */
  function plan(project, opts) {
    opts = opts || {};
    var p = project, speed = num(p.speed, 1, 0.5, 2), t = 0, scenes = [], board = p.canvas === 'board';
    var rate = p.voice && p.voice.rate;
    (p.scenes || []).forEach(function (s, i) {
      var nar = narrationFor(p, s, opts.narrationMs);
      var real = cleanWords(opts.narrationWords && opts.narrationWords[s.id]);
      var words = real || (s.narration ? wordTimes(s.narration, { rate: rate, durationMs: nar || estimateNarrationMs(s.narration, rate) }) : []);
      var timed = autoTiming(s, { speed: speed, narrationMs: nar, words: words, rate: rate, font: p.font });
      var tr = i && (board || (s.transition && s.transition !== 'none')) ? Math.round((s.transitionMs || TRANSITION_MS) / speed) : 0;
      var dur = sceneDuration(s, { timed: timed, narrationMs: nar });
      timed.forEach(function (e) { var x = exitOf(e, dur, speed); if (x) { e.exit = x; } });
      var entry = { id: s.id, index: i, scene: s, elements: timed, narrationMs: nar, start: t, transitionMs: tr, drawStart: t + tr, duration: dur, end: t + tr + dur,
        words: words, wordsReal: !!real };
      if (board) { entry.pos = scenePos(p, i); }
      if (motion()) { motion().planScene(p, entry, scenes[i - 1] || null); }
      scenes.push(entry);
      t += tr + dur;
    });
    return { total: t, scenes: scenes, canvas: board ? 'board' : 'scenes' };
  }
  /** {total, scenes: [{id, index, start, end, transitionMs, drawStart, duration, narrationMs}]} */
  function projectTimeline(project, opts) {
    var pl = plan(project, opts);
    return { total: pl.total, scenes: pl.scenes.map(function (s) {
      return { id: s.id, index: s.index, start: s.start, end: s.end, transitionMs: s.transitionMs, drawStart: s.drawStart, duration: s.duration, narrationMs: s.narrationMs,
        words: s.words };
    }) };
  }
  /** the scene at a time: {index, id, local (ms from the scene start), entry} (clamped to the project) */
  function sceneAt(timeline, ms) {
    var list = (timeline && timeline.scenes) || [];
    if (!list.length) { return null; }
    var t = Math.max(0, num(ms, 0));
    for (var i = 0; i < list.length; i++) {
      if (t < list[i].end || i === list.length - 1) {
        var e = list[i];
        return { index: i, id: e.id, local: Math.min(t, e.end) - e.start, entry: e };
      }
    }
    return null;
  }

  // ── layout ──
  /** elements without x / y placed on a simple grid (margins 8 %), sizes fitted to their cell (aspect kept) */
  function layoutSuggest(elements, size) {
    var S = typeof size === 'string' ? (SIZES[size] || SIZES.hd) : (size && size.w ? size : SIZES.hd);
    var list = (elements || []).map(function (e) { return clone(e); });
    var todo = list.filter(function (e) { return !(isFinite(e.x) && e.x !== null && isFinite(e.y) && e.y !== null); });
    if (!todo.length) { return list; }
    var n = todo.length, ratio = S.w / S.h;
    var cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * ratio)))), rows = Math.ceil(n / cols);
    var mx = S.w * 0.08, my = S.h * 0.08, cw = (S.w - 2 * mx) / cols, ch = (S.h - 2 * my) / rows, pad = Math.min(cw, ch) * 0.08;
    todo.forEach(function (e, i) {
      var c = i % cols, r = Math.floor(i / cols);
      var def = DEFAULT_SIZE[e.kind] || [300, 200];
      var w = e.w || def[0], h = e.h || def[1], s = Math.min(1, (cw - 2 * pad) / w, (ch - 2 * pad) / h);
      e.w = round(w * s, 1); e.h = round(h * s, 1);
      e.x = round(mx + c * cw + (cw - e.w) / 2, 1); e.y = round(my + r * ch + (ch - e.h) / 2, 1);
      if (e.points) { e.points = [[e.x, e.y + e.h / 2], [e.x + e.w, e.y + e.h / 2]]; }
    });
    return list;
  }

  // ── JSON / stats ──
  function toJSON(project) {
    var p = normalize(project), o = { format: 'sne-whiteboard' };
    Object.keys(p).forEach(function (k) { o[k] = p[k]; });
    return JSON.stringify(o, null, 2);
  }
  function fromJSON(text) {
    var o;
    try { o = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { throw new Error('Not a whiteboard file: ' + e.message); }
    if (!isObj(o) || (o.format && o.format !== 'sne-whiteboard') || (!Array.isArray(o.scenes) && o.v == null)) {
      throw new Error('Not a whiteboard file.');
    }
    return normalize(o);
  }
  function stats(project, opts) {
    var p = project, byKind = {}, elements = 0, words = 0, chars = 0;
    KINDS.forEach(function (k) { byKind[k] = 0; });
    (p.scenes || []).forEach(function (s) {
      var t = str(s.narration).trim();
      if (t) { words += t.split(/\s+/).length; chars += t.length; }
      (s.elements || []).forEach(function (e) { elements++; byKind[e.kind] = (byKind[e.kind] || 0) + 1; });
    });
    var tl = projectTimeline(p, opts);
    return { scenes: (p.scenes || []).length, elements: elements, byKind: byKind, words: words, chars: chars,
      narrationMs: estimateNarrationMs((p.scenes || []).map(function (s) { return s.narration; }).join(' '), p.voice && p.voice.rate), duration: tl.total };
  }

  return {
    SIZES: SIZES, BOARDS: BOARDS, HANDS: HANDS, EFFECTS: EFFECTS, TRANSITIONS: TRANSITIONS, KINDS: KINDS, SHAPES: SHAPES,
    FONTS: FONTS, FONT_KEYS: FONT_KEYS, CHAR_W: CHAR_W, LINE_H: LINE_H, BOARD_STYLE: BOARD_STYLE, DEFAULT_PALETTE: DEFAULT_PALETTE,
    DEFAULT_SIZE: DEFAULT_SIZE, MS_PER_CHAR: MS_PER_CHAR, LEAD_MS: LEAD_MS,
    newProject: newProject, newScene: newScene, normalize: normalize, normElement: function (e, size) {
      var S = SIZES[size] || SIZES.hd; return normElement(e, { W: S.w, H: S.h, ids: {} }, 0);
    },
    sanitizeSvg: sanitizeSvg, parseSvg: parseSvg, toXml: toXml, viewBoxOf: viewBoxOf,
    autoTiming: autoTiming, drawEstimate: drawEstimate, sceneDuration: sceneDuration, projectTimeline: projectTimeline, plan: plan,
    sceneAt: sceneAt, estimateNarrationMs: estimateNarrationMs,
    iconSvg: iconSvg, iconNodes: iconNodes, hasIcon: hasIcon, setIconSource: setIconSource,
    layoutSuggest: layoutSuggest, toJSON: toJSON, fromJSON: fromJSON, stats: stats,
    wrapText: wrapText, sizeOf: sizeOf, boardStyle: boardStyle, hex: hex, uid: uid,
    pathSubpaths: pathSubpaths, pathLength: pathLength, polyLength: polyLength, pointAtLength: pointAtLength,
    leafToPath: leafToPath, shapePath: shapePath, arrowHeadPath: arrowHeadPath, pointsPath: pointsPath, DRAWABLE: DRAWABLE,
    // v2: hand-drawn look, handwriting font, camera, board canvas, narration sync, captions
    TEXTURES: TEXTURES, FILL_STYLES: FILL_STYLES, CAMERAS: CAMERAS, CANVASES: CANVASES, CAPTION_STYLES: CAPTION_STYLES,
    EXIT_EFFECTS: EXIT_EFFECTS, HAND_EFFECTS: HAND_EFFECTS, MS_PER_CHAR_BY_FONT: MS_PER_CHAR_BY_FONT, CAM_MAX_ZOOM: CAM_MAX_ZOOM,
    textureOf: textureOf, sketchOf: sketchOf, hashStr: hashStr, rng: rng, sketchStrokes: sketchStrokes, resample: resample,
    hatchSegments: hatchSegments, fillStrokes: fillStrokes, DARK_BOARDS: DARK_BOARDS, BLUEPRINT_PALETTE: BLUEPRINT_PALETTE,
    handFont: handFont, setHandFont: setHandFont, hasHandFont: hasHandFont, handGlyph: handGlyph, canHandStroke: canHandStroke,
    handText: handText, handWidth: handWidth, handStrokes: handStrokes, textFont: textFont,
    wordTimes: wordTimes, findCue: findCue, normWord: normWord, captionCues: captionCues, toSrt: toSrt, toVtt: toVtt,
    cameraAt: cameraAt, sceneElements: sceneElements, scenePos: scenePos, boardBounds: boardBounds, exitOf: exitOf,
    // v3 motion (shared/whiteboard-motion.js): resolved motion / emphasis times of a timed element in its plan entry
    motionTimes: function (el, scenePlan, words) { var m = motion(); return m ? m.motionTimes(el, scenePlan, words) : { motion: [], emphasis: [] }; },
    motion: motion
  };
}));
