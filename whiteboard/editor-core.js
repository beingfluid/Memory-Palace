/**
 * ✏️ Whiteboard animation — pure editor helpers (no DOM). window.WhiteboardEditorCore + module.exports.
 * Geometry of the stage editor (boxes, rotated quads, resize handles, snapping guides, align / distribute, nudging,
 * "Fix layout"), the timeline (word times, word snapping, waveform peaks, zoom), captions (SRT / VTT fallback when
 * the core has no toSrt / toVtt), palette presets and feature probes of the core (which new fields it keeps).
 * Board coordinates are the project's pixel size (SNEWhiteboard.sizeOf). Nothing here cuts text.
 */
(function (root) {
  'use strict';

  function str(x) { return x == null ? '' : String(x); }
  function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function r1(v) { return Math.round(v * 10) / 10; }

  // ── palettes ──
  var PALETTES = [
    // ink first, then the accent (the project default is "classic": black + strong markers, pink accent)
    { id: 'classic', name: 'Classic marker', colors: ['#1f2937', '#e20074', '#1d6fd8', '#14a35a', '#f59e0b', '#e03131'] },
    { id: 'brand', name: 'Brand pink', colors: ['#1f2937', '#e20074', '#b8005d', '#f58cc3', '#6b7280', '#0f766e'] },
    { id: 'marker', name: 'Bold marker', colors: ['#111827', '#e11d48', '#1d4ed8', '#15803d', '#ea580c', '#0e7490'] },
    { id: 'pastel', name: 'Soft pastel', colors: ['#4b5563', '#f48fb1', '#8ec5ff', '#8fd8b0', '#ffd780', '#ffab91'] },
    { id: 'blueprint', name: 'Blueprint', colors: ['#f1f6ff', '#ffd43b', '#9ed0ff', '#b2f2bb', '#ffc078', '#ffa8c5'], board: 'blueprint', hand: 'marker' },
    { id: 'chalk', name: 'Chalk', colors: ['#f3f6ef', '#f9a8d4', '#93c5fd', '#86efac', '#fde68a', '#fca5a5'], board: 'chalk', hand: 'chalk' },
    { id: 'mono', name: 'Monochrome', colors: ['#111827', '#374151', '#6b7280', '#9ca3af', '#4b5563', '#1f2937'] }
  ];
  function paletteById(id) { return PALETTES.filter(function (p) { return p.id === id; })[0] || null; }
  function paletteMatch(colors) {
    var c = (colors || []).join(',').toLowerCase();
    return (PALETTES.filter(function (p) { return p.colors.join(',').toLowerCase() === c; })[0] || {}).id || '';
  }

  // ── boxes ──
  function boxOf(e) {
    if (!e) { return { x: 0, y: 0, w: 0, h: 0 }; }
    if (Array.isArray(e.points) && e.points.length >= 2) {
      var xs = e.points.map(function (p) { return p[0]; }), ys = e.points.map(function (p) { return p[1]; });
      var x0 = Math.min.apply(null, xs), y0 = Math.min.apply(null, ys);
      return { x: x0, y: y0, w: Math.max(4, Math.max.apply(null, xs) - x0), h: Math.max(4, Math.max.apply(null, ys) - y0) };
    }
    return { x: num(e.x, 0), y: num(e.y, 0), w: Math.max(1, num(e.w, 1)), h: Math.max(1, num(e.h, 1)) };
  }
  /** the four corners of a (rotated) element in board coordinates, clockwise from the top left */
  function quadOf(e) {
    var b = boxOf(e), a = (num(e && e.rotate, 0)) * Math.PI / 180, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(function (p) {
      var dx = p[0] - cx, dy = p[1] - cy;
      return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
    });
  }
  /** axis-aligned bounds of the rotated element */
  function boundsOf(e) {
    var q = quadOf(e), xs = q.map(function (p) { return p[0]; }), ys = q.map(function (p) { return p[1]; });
    var x = Math.min.apply(null, xs), y = Math.min.apply(null, ys);
    return { x: x, y: y, w: Math.max.apply(null, xs) - x, h: Math.max.apply(null, ys) - y };
  }
  function unionBox(list) {
    if (!list || !list.length) { return null; }
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    list.forEach(function (b) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); });
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function intersects(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }
  function contains(outer, p) { return p[0] >= outer.x && p[0] <= outer.x + outer.w && p[1] >= outer.y && p[1] <= outer.y + outer.h; }
  /** is a board point inside the (rotated) element? */
  function hitEl(e, x, y, pad) {
    var b = boxOf(e), a = -(num(e && e.rotate, 0)) * Math.PI / 180, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    var dx = x - cx, dy = y - cy, lx = cx + dx * Math.cos(a) - dy * Math.sin(a), ly = cy + dx * Math.sin(a) + dy * Math.cos(a);
    pad = pad || 0;
    return lx >= b.x - pad && lx <= b.x + b.w + pad && ly >= b.y - pad && ly <= b.y + b.h + pad;
  }
  /** the topmost element (highest z, later in the list on ties) under a board point */
  function hitTest(elements, x, y, pad) {
    var list = (elements || []).map(function (e, i) { return { e: e, i: i }; })
      .sort(function (a, b) { return (num(b.e.z, 0) - num(a.e.z, 0)) || (b.i - a.i); });
    for (var k = 0; k < list.length; k++) { if (hitEl(list[k].e, x, y, pad)) { return list[k].e; } }
    return null;
  }
  /** elements whose bounds intersect the marquee box */
  function inMarquee(elements, box) {
    var m = { x: Math.min(box.x, box.x + box.w), y: Math.min(box.y, box.y + box.h), w: Math.abs(box.w), h: Math.abs(box.h) };
    return (elements || []).filter(function (e) { return intersects(boundsOf(e), m); });
  }

  // ── moving / resizing ──
  /** patch that moves an element (points too) */
  function movePatch(e, dx, dy) {
    var p = { x: Math.round(num(e.x, 0) + dx), y: Math.round(num(e.y, 0) + dy) };
    if (Array.isArray(e.points)) { p.points = e.points.map(function (q) { return [Math.round(q[0] + dx), Math.round(q[1] + dy)]; }); }
    return p;
  }
  /** patch that puts an element into a new (unrotated) box; points are scaled, text size follows when asked */
  function boxPatch(e, nb, o) {
    o = o || {};
    var ob = boxOf(e), p = { x: Math.round(nb.x), y: Math.round(nb.y), w: Math.max(4, Math.round(nb.w)), h: Math.max(4, Math.round(nb.h)) };
    if (Array.isArray(e.points)) {
      var sx = ob.w ? nb.w / ob.w : 1, sy = ob.h ? nb.h / ob.h : 1;
      p.points = e.points.map(function (q) { return [Math.round(nb.x + (q[0] - ob.x) * sx), Math.round(nb.y + (q[1] - ob.y) * sy)]; });
    }
    if (o.scaleText && e.kind === 'text' && ob.h) { p.size = Math.max(8, Math.min(400, Math.round(num(e.size, 56) * nb.h / ob.h))); }
    return p;
  }
  /** a library result (one element or a list) as a list of plain copies */
  function asList(x) { return (Array.isArray(x) ? x : x ? [x] : []).filter(function (e) { return e && typeof e === 'object' && e.kind; }).map(function (e) { return JSON.parse(JSON.stringify(e)); }); }
  /**
   * elements (one group) scaled and moved so their bounds fit the box, centred, aspect kept; o.up = may grow
   * (default only for groups smaller than half the box). Texts keep their wrap (size and box scale together).
   */
  function fitGroup(els, box, o) {
    o = o || {};
    var list = asList(els);
    if (!list.length) { return list; }
    list.forEach(function (e) { if (!Array.isArray(e.points) && (e.x == null || e.y == null)) { e.x = num(e.x, 0); e.y = num(e.y, 0); } });
    var ub = unionBox(list.map(boxOf));
    var k = Math.min(box.w / Math.max(1, ub.w), box.h / Math.max(1, ub.h));
    if (!o.up && k > 1) { k = (ub.w < box.w / 2 && ub.h < box.h / 2) ? Math.min(k, 2) : 1; }
    var ox = box.x + (box.w - ub.w * k) / 2, oy = box.y + (box.h - ub.h * k) / 2;
    return list.map(function (e) {
      var b = boxOf(e), nb = { x: ox + (b.x - ub.x) * k, y: oy + (b.y - ub.y) * k, w: b.w * k, h: b.h * k };
      var p = boxPatch(e, nb, {});
      if (e.kind === 'text') { p.size = Math.max(8, Math.min(400, Math.round(num(e.size, 56) * k))); }
      return Object.assign(e, p);
    });
  }
  var HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  /**
   * a handle drag in the element's own (unrotated) frame: box b, handle id, local delta (dx, dy), keep ratio →
   * the new local box; then rotated back so the opposite corner / edge stays where it was on the board.
   */
  function resizeBox(b, handle, dx, dy, o) {
    o = o || {};
    var min = o.min || 8, x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
    if (/w/.test(handle)) { x0 = Math.min(x1 - min, x0 + dx); }
    if (/e/.test(handle)) { x1 = Math.max(x0 + min, x1 + dx); }
    if (/n/.test(handle)) { y0 = Math.min(y1 - min, y0 + dy); }
    if (/s/.test(handle)) { y1 = Math.max(y0 + min, y1 + dy); }
    var nb = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    if (o.ratio && b.w && b.h && handle.length === 2) {
      var k = Math.max(nb.w / b.w, nb.h / b.h);
      var w = b.w * k, h = b.h * k;
      nb = { x: /w/.test(handle) ? b.x + b.w - w : b.x, y: /n/.test(handle) ? b.y + b.h - h : b.y, w: w, h: h };
    }
    var a = num(o.rotate, 0) * Math.PI / 180;
    if (a) {
      // keep the fixed point (opposite handle) in place on the board
      var fx = /w/.test(handle) ? 1 : /e/.test(handle) ? 0 : 0.5, fy = /n/.test(handle) ? 1 : /s/.test(handle) ? 0 : 0.5;
      var oc = { x: b.x + b.w / 2, y: b.y + b.h / 2 }, nc = { x: nb.x + nb.w / 2, y: nb.y + nb.h / 2 };
      var ofix = { x: b.x + b.w * fx - oc.x, y: b.y + b.h * fy - oc.y }, nfix = { x: nb.x + nb.w * fx - nc.x, y: nb.y + nb.h * fy - nc.y };
      var rot = function (p) { return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) }; };
      var wo = rot(ofix), wn = rot(nfix);
      var cxw = oc.x + wo.x - wn.x, cyw = oc.y + wo.y - wn.y;
      nb = { x: cxw - nb.w / 2, y: cyw - nb.h / 2, w: nb.w, h: nb.h };
    }
    return nb;
  }
  /** rotation (degrees, snapped to 15° with snap) from the element centre to a board point */
  function angleTo(cx, cy, x, y, snap) {
    var deg = Math.atan2(y - cy, x - cx) * 180 / Math.PI + 90;
    if (deg > 180) { deg -= 360; }
    if (snap) { deg = Math.round(deg / 15) * 15; }
    return Math.round(deg);
  }

  // ── snapping ──
  /** candidate lines of a box: x = left, centre, right; y = top, middle, bottom */
  function linesOf(b) { return { x: [b.x, b.x + b.w / 2, b.x + b.w], y: [b.y, b.y + b.h / 2, b.y + b.h] }; }
  /**
   * moving box b (already moved by the raw delta) against other boxes + the board (edges and centre lines):
   * → {dx, dy, guides: [{axis: 'x'|'y', pos, from, to}]} — the extra shift to snap and the lines to draw
   */
  function snapBox(b, others, board, th) {
    th = th == null ? 6 : th;
    var me = linesOf(b), tx = [], ty = [];
    if (board) {
      tx.push({ v: 0, from: 0, to: board.h }, { v: board.w / 2, from: 0, to: board.h, center: true }, { v: board.w, from: 0, to: board.h });
      ty.push({ v: 0, from: 0, to: board.w }, { v: board.h / 2, from: 0, to: board.w, center: true }, { v: board.h, from: 0, to: board.w });
    }
    (others || []).forEach(function (o) {
      var L = linesOf(o);
      L.x.forEach(function (v) { tx.push({ v: v, from: Math.min(o.y, b.y), to: Math.max(o.y + o.h, b.y + b.h) }); });
      L.y.forEach(function (v) { ty.push({ v: v, from: Math.min(o.x, b.x), to: Math.max(o.x + o.w, b.x + b.w) }); });
    });
    function best(mine, targets) {
      var out = null;
      mine.forEach(function (m) {
        targets.forEach(function (t) {
          var d = t.v - m;
          if (Math.abs(d) <= th && (!out || Math.abs(d) < Math.abs(out.d))) { out = { d: d, t: t }; }
        });
      });
      return out;
    }
    var bx = best(me.x, tx), by = best(me.y, ty), guides = [];
    var dx = bx ? bx.d : 0, dy = by ? by.d : 0;
    if (bx) { guides.push({ axis: 'x', pos: bx.t.v, from: bx.t.from, to: bx.t.to, center: !!bx.t.center }); }
    if (by) { guides.push({ axis: 'y', pos: by.t.v, from: by.t.from, to: by.t.to, center: !!by.t.center }); }
    return { dx: dx, dy: dy, guides: guides };
  }

  // ── align / distribute ──
  /** how: left|center|right|top|middle|bottom; ref box = the selection bounds (or the board for one element) */
  function alignPatches(els, how, ref) {
    var out = {};
    els.forEach(function (e) {
      var b = boundsOf(e), dx = 0, dy = 0;
      if (how === 'left') { dx = ref.x - b.x; }
      if (how === 'center') { dx = ref.x + ref.w / 2 - (b.x + b.w / 2); }
      if (how === 'right') { dx = ref.x + ref.w - (b.x + b.w); }
      if (how === 'top') { dy = ref.y - b.y; }
      if (how === 'middle') { dy = ref.y + ref.h / 2 - (b.y + b.h / 2); }
      if (how === 'bottom') { dy = ref.y + ref.h - (b.y + b.h); }
      if (dx || dy) { out[e.id] = movePatch(e, dx, dy); }
    });
    return out;
  }
  /** equal gaps between ≥ 3 elements along x ('h') or y ('v') */
  function distributePatches(els, axis) {
    var out = {};
    if (!els || els.length < 3) { return out; }
    var list = els.map(function (e) { return { e: e, b: boundsOf(e) }; });
    var X = axis === 'v' ? 'y' : 'x', Wd = axis === 'v' ? 'h' : 'w';
    list.sort(function (a, b) { return a.b[X] - b.b[X]; });
    var first = list[0].b, last = list[list.length - 1].b;
    var span = last[X] + last[Wd] - first[X], sum = list.reduce(function (s, x) { return s + x.b[Wd]; }, 0);
    var gap = (span - sum) / (list.length - 1), pos = first[X];
    list.forEach(function (x) {
      var d = pos - x.b[X];
      if (Math.abs(d) > 0.5) { out[x.e.id] = movePatch(x.e, axis === 'v' ? 0 : d, axis === 'v' ? d : 0); }
      pos += x.b[Wd] + gap;
    });
    return out;
  }

  /**
   * "Fix layout": every element inside the board (margin), overlapping elements pushed apart (smallest overlap axis,
   * a few rounds); elements bigger than the board are shrunk to fit. → {id: patch}
   */
  function fixLayout(elements, board, o) {
    o = o || {};
    var m = o.margin == null ? Math.round(Math.min(board.w, board.h) * 0.03) : o.margin;
    var boxes = (elements || []).map(function (e) { return { e: e, b: boxOf(e), moved: false }; });
    boxes.forEach(function (x) {
      var b = x.b, maxW = board.w - 2 * m, maxH = board.h - 2 * m;
      if (b.w > maxW || b.h > maxH) { var k = Math.min(maxW / b.w, maxH / b.h); b.w *= k; b.h *= k; x.scaled = true; }
    });
    function inside(b) {
      var nx = clamp(b.x, m, board.w - m - b.w), ny = clamp(b.y, m, board.h - m - b.h);
      var ch = nx !== b.x || ny !== b.y; b.x = nx; b.y = ny; return ch;
    }
    boxes.forEach(function (x) { if (inside(x.b)) { x.moved = true; } });
    for (var round = 0; round < 40; round++) {
      var any = false;
      for (var i = 0; i < boxes.length; i++) {
        for (var j = i + 1; j < boxes.length; j++) {
          var a = boxes[i].b, b = boxes[j].b;
          if (!intersects(a, b) || nested(a, b) || nested(b, a)) { continue; }
          var ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
          var mover = boxes[j].e.kind === 'highlight' ? null : boxes[j];
          if (!mover) { continue; }
          var g = 8;
          if (ox < oy) { var sx = (b.x + b.w / 2 >= a.x + a.w / 2 ? 1 : -1) * (ox + g); b.x += sx; }
          else { var sy = (b.y + b.h / 2 >= a.y + a.h / 2 ? 1 : -1) * (oy + g); b.y += sy; }
          inside(b); mover.moved = true; any = true;
        }
      }
      if (!any) { break; }
    }
    var out = {};
    boxes.forEach(function (x) {
      if (!x.moved && !x.scaled) { return; }
      out[x.e.id] = boxPatch(x.e, x.b, { scaleText: !!x.scaled });
    });
    return out;
  }
  /** b lies (almost) completely inside a — a label in a shape, a text in a callout: meant to overlap */
  function nested(a, b) { var t = 4; return b.x >= a.x - t && b.y >= a.y - t && b.x + b.w <= a.x + a.w + t && b.y + b.h <= a.y + a.h + t; }
  /** pairs of overlapping element ids (highlights ignored) — shown as a hint */
  function overlaps(elements) {
    var out = [], list = (elements || []).filter(function (e) { return e.kind !== 'highlight'; });
    for (var i = 0; i < list.length; i++) { for (var j = i + 1; j < list.length; j++) { if (intersects(boxOf(list[i]), boxOf(list[j]))) { out.push([list[i].id, list[j].id]); } } }
    return out;
  }

  // ── words / cues ──
  var WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu;
  function wordsOf(text) {
    var out = [], m, t = str(text);
    try { WORD_RE.lastIndex = 0; while ((m = WORD_RE.exec(t))) { out.push({ word: m[0], at: m.index }); } } catch (e) {
      t.split(/\s+/).forEach(function (w) { if (w) { out.push({ word: w.replace(/^[^\w]+|[^\w]+$/g, ''), at: t.indexOf(w) }); } });
    }
    return out.filter(function (w) { return w.word; });
  }
  /** estimate word times (ms from the narration start): ~150 wpm, longer words longer, pauses at punctuation */
  function estimateWordTimes(text, o) {
    o = o || {};
    var t = str(text), ws = wordsOf(t), rate = num(o.rate, 1) || 1;
    if (!ws.length) { return []; }
    var units = ws.map(function (w, i) {
      var next = i + 1 < ws.length ? t.slice(w.at + w.word.length, ws[i + 1].at) : t.slice(w.at + w.word.length);
      var pause = /[.!?]/.test(next) ? 1.6 : /[,;:–—]/.test(next) ? 0.7 : 0;
      return { w: w, len: 0.6 + Math.min(2.4, w.word.length * 0.12), pause: pause };
    });
    var totalUnits = units.reduce(function (s, u) { return s + u.len + u.pause; }, 0);
    var target = num(o.durationMs, 0) > 0 ? num(o.durationMs, 0) : ws.length / (150 * rate) * 60000 + units.filter(function (u) { return u.pause > 1; }).length * 250 / rate;
    var k = target / totalUnits, at = 0;
    return units.map(function (u, i) {
      var s = at, e = at + u.len * k; at = e + u.pause * k;
      return { word: u.w.word, startMs: Math.round(s), endMs: Math.round(e), index: i };
    });
  }
  /** any word-time list (core wordTimes / own estimate) → [{word, startMs, endMs, index}] */
  function normWords(list) {
    if (list && !Array.isArray(list) && Array.isArray(list.words)) { list = list.words; }
    return (Array.isArray(list) ? list : []).map(function (w, i) {
      if (!w) { return null; }
      var word = str(w.word != null ? w.word : w.text != null ? w.text : w.w), s = num(w.startMs != null ? w.startMs : w.start != null ? w.start : w.t, NaN);
      var e = num(w.endMs != null ? w.endMs : w.end, NaN);
      if (!word || !isFinite(s)) { return null; }
      return { word: word, startMs: Math.round(s), endMs: Math.round(isFinite(e) ? e : s + 250), index: i };
    }).filter(Boolean);
  }
  function wordTimes(Wb, text, o) {
    if (Wb && typeof Wb.wordTimes === 'function') {
      try { var r = normWords(Wb.wordTimes(text, o || {})); if (r.length) { return r; } } catch (e) { /* own estimate */ }
    }
    return estimateWordTimes(text, o);
  }
  function foldWord(w) { return str(w).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); }
  /** the first word time matching a cue (a word or a phrase: its first word, then the following ones) */
  function cueTime(words, cue) {
    var parts = wordsOf(cue).map(function (w) { return foldWord(w.word); }).filter(Boolean);
    if (!parts.length) { return null; }
    for (var i = 0; i < words.length; i++) {
      var ok = true;
      for (var j = 0; j < parts.length; j++) { if (!words[i + j] || foldWord(words[i + j].word) !== parts[j]) { ok = false; break; } }
      if (ok) { return words[i]; }
    }
    return null;
  }
  function cueInText(text, cue) { return !!cueTime(estimateWordTimes(text), cue); }
  /** the word nearest a time (within th ms) */
  function nearestWord(words, ms, th) {
    var best = null;
    (words || []).forEach(function (w) { var d = Math.abs(w.startMs - ms); if (d <= th && (!best || d < Math.abs(best.startMs - ms))) { best = w; } });
    return best;
  }
  /** snap a time to the closest target (word starts, other bar edges) within th ms */
  function snapTime(ms, targets, th) {
    var best = null;
    (targets || []).forEach(function (t) { var d = Math.abs(t - ms); if (d <= th && (best == null || d < Math.abs(best - ms))) { best = t; } });
    return best == null ? ms : best;
  }

  // ── captions (fallback when SNEWhiteboard has no toSrt / toVtt) ──
  /**
   * timeline scenes ({id, drawStart}) + narration + word times per scene → caption cues, one per sentence part
   * (≤ maxWords words, every word kept: long sentences become several cues)
   */
  function captionCues(project, timeline, wordsMap, o) {
    o = o || {};
    var maxWords = o.maxWords || 12, out = [];
    ((timeline && timeline.scenes) || []).forEach(function (te, i) {
      var sc = (project.scenes || [])[i];
      if (!sc || !str(sc.narration).trim()) { return; }
      var words = (wordsMap && wordsMap[te.id]) || estimateWordTimes(sc.narration, { rate: project.voice && project.voice.rate });
      var cur = [], first = 0;
      var text = str(sc.narration), tw = wordsOf(text), same = tw.length === words.length;
      function flush(k) {
        if (!cur.length) { return; }
        // the original words with their punctuation when the word lists line up, else the words joined
        var t = same ? text.slice(tw[first].at, tw[k + 1] ? tw[k + 1].at : text.length).trim() : cur.map(function (w) { return w.word; }).join(' ');
        out.push({ startMs: te.drawStart + cur[0].startMs, endMs: te.drawStart + cur[cur.length - 1].endMs + 200, text: t });
        cur = []; first = k + 1;
      }
      words.forEach(function (w, k) {
        cur.push(w);
        var raw = same && tw[k] ? text.slice(tw[k].at + tw[k].word.length, tw[k + 1] ? tw[k + 1].at : text.length) : '';
        if (/[.!?]/.test(raw) || cur.length >= maxWords) { flush(k); }
      });
      flush(words.length - 1);
    });
    for (var k = 0; k + 1 < out.length; k++) { if (out[k].endMs > out[k + 1].startMs) { out[k].endMs = out[k + 1].startMs; } }
    return out;
  }
  function stamp(ms, sep) {
    ms = Math.max(0, Math.round(ms));
    var h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, f = ms % 1000;
    function p(n, l) { n = String(n); while (n.length < l) { n = '0' + n; } return n; }
    return p(h, 2) + ':' + p(m, 2) + ':' + p(s, 2) + sep + p(f, 3);
  }
  function toSrt(cues) { return cues.map(function (c, i) { return (i + 1) + '\n' + stamp(c.startMs, ',') + ' --> ' + stamp(c.endMs, ',') + '\n' + c.text + '\n'; }).join('\n'); }
  function toVtt(cues) { return 'WEBVTT\n\n' + cues.map(function (c) { return stamp(c.startMs, '.') + ' --> ' + stamp(c.endMs, '.') + '\n' + c.text + '\n'; }).join('\n'); }

  // ── audio ──
  /** min / max peaks of a channel in n buckets (for the timeline waveform) */
  function peaks(data, n) {
    n = Math.max(1, Math.floor(n));
    var out = [], len = data ? data.length : 0, step = len / n;
    for (var i = 0; i < n; i++) {
      var a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step)), lo = 0, hi = 0;
      for (var j = a; j < b && j < len; j += Math.max(1, Math.floor((b - a) / 64))) { var v = data[j]; if (v < lo) { lo = v; } if (v > hi) { hi = v; } }
      out.push([lo, hi]);
    }
    return out;
  }
  /** voice segments [{startMs, ms}] → gain steps for the music (duck to `low` while the voice speaks, 250 ms ramps) */
  function duckSteps(segments, totalMs, base, low) {
    var steps = [{ t: 0, g: base }];
    (segments || []).slice().sort(function (a, b) { return a.startMs - b.startMs; }).forEach(function (s) {
      steps.push({ t: Math.max(0, s.startMs - 250), g: base }, { t: s.startMs, g: low }, { t: s.startMs + s.ms, g: low }, { t: Math.min(totalMs, s.startMs + s.ms + 250), g: base });
    });
    return steps;
  }

  // ── timeline / zoom / export ──
  var ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3];
  function nextZoom(cur, dir) {
    var list = ZOOMS.slice();
    if (dir > 0) { for (var i = 0; i < list.length; i++) { if (list[i] > cur + 0.001) { return list[i]; } } return list[list.length - 1]; }
    for (var j = list.length - 1; j >= 0; j--) { if (list[j] < cur - 0.001) { return list[j]; } }
    return list[0];
  }
  /** a tick step (ms) for a timeline scale k (px per ms) that keeps labels ≥ 70 px apart */
  function tickStep(k) {
    var steps = [100, 250, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000];
    for (var i = 0; i < steps.length; i++) { if (steps[i] * k >= 70) { return steps[i]; } }
    return steps[steps.length - 1];
  }
  function etaText(frac, elapsedMs) {
    if (!(frac > 0.02) || !(elapsedMs > 500)) { return 'estimating the time left…'; }
    var left = elapsedMs * (1 - frac) / frac, s = Math.round(left / 1000);
    return s < 60 ? 'about ' + s + ' s left' : 'about ' + Math.floor(s / 60) + ' min ' + (s % 60) + ' s left';
  }
  var RESOLUTIONS = [{ w: 720, label: '720p' }, { w: 1080, label: '1080p (Full HD)' }, { w: 1440, label: '1440p' }, { w: 2160, label: '2160p (4K)' }];
  /** the output width for a resolution (height-based like video: 1080p = 1920 × 1080 for 16:9, 1080 × 1080 square …) */
  function widthFor(res, board) {
    var short = Math.min(board.w, board.h), k = res / short;
    return Math.round(board.w * k / 2) * 2;
  }

  // ── core feature probe ──
  /** which of the new fields the loaded core keeps (normalize drops unknown ones) */
  function probe(Wb) {
    var out = {};
    if (!Wb || typeof Wb.normalize !== 'function') { return out; }
    var p;
    try {
      p = Wb.normalize({ style: { sketch: 0.6, texture: 'chalk' }, canvas: 'board', captions: { on: true, style: 'karaoke' }, handScale: 1.3, font: 'hand-stroke',
        scenes: [{ camera: 'zoom-in', pos: { x: 100, y: 50 }, elements: [{ kind: 'text', text: 'a', cue: 'a', sketch: 0.4, fillStyle: 'hatch', handScale: 1.4,
          exitMs: 900, exitEffect: 'erase', focus: true }, { kind: 'shape', shape: 'rect', fillStyle: 'hatch', fill: '#e20074' }] }] });
    } catch (e) { return out; }
    var s = p.scenes[0] || {}, e = (s.elements || [])[0] || {}, sh = (s.elements || [])[1] || {};
    out.style = !!(p.style && p.style.sketch != null);
    out.texture = !!(p.style && p.style.texture);
    out.canvas = p.canvas === 'board';
    out.captions = !!(p.captions && p.captions.on);
    out.camera = s.camera === 'zoom-in';
    out.pos = !!(s.pos && s.pos.x != null);
    out.cue = e.cue === 'a';
    out.sketch = e.sketch != null;
    out.fillStyle = sh.fillStyle === 'hatch' || e.fillStyle === 'hatch';
    out.handScale = e.handScale != null || p.handScale != null;
    out.handScaleOn = p.handScale != null ? 'project' : e.handScale != null ? 'element' : '';
    out.handStroke = p.font === 'hand-stroke';
    out.exit = e.exitMs != null;
    out.focus = e.focus === true;
    out.wordTimes = typeof Wb.wordTimes === 'function';
    out.toSrt = typeof Wb.toSrt === 'function';
    out.toVtt = typeof Wb.toVtt === 'function';
    return out;
  }
  /** a list from the core when it has one, else the given default */
  function listOr(Wb, key, def) { var v = Wb && Wb[key]; return Array.isArray(v) && v.length ? v.slice() : def.slice(); }

  var api = {
    PALETTES: PALETTES, paletteById: paletteById, paletteMatch: paletteMatch, HANDLES: HANDLES, ZOOMS: ZOOMS, RESOLUTIONS: RESOLUTIONS,
    boxOf: boxOf, quadOf: quadOf, boundsOf: boundsOf, unionBox: unionBox, intersects: intersects, contains: contains,
    hitEl: hitEl, hitTest: hitTest, inMarquee: inMarquee, movePatch: movePatch, boxPatch: boxPatch, resizeBox: resizeBox, angleTo: angleTo, asList: asList, fitGroup: fitGroup,
    snapBox: snapBox, alignPatches: alignPatches, distributePatches: distributePatches, fixLayout: fixLayout, overlaps: overlaps,
    wordsOf: wordsOf, estimateWordTimes: estimateWordTimes, normWords: normWords, wordTimes: wordTimes, foldWord: foldWord, cueTime: cueTime,
    cueInText: cueInText, nearestWord: nearestWord, snapTime: snapTime, captionCues: captionCues, stamp: stamp, toSrt: toSrt, toVtt: toVtt,
    peaks: peaks, duckSteps: duckSteps, nextZoom: nextZoom, tickStep: tickStep, etaText: etaText, widthFor: widthFor, probe: probe, listOr: listOr,
    r1: r1, clamp: clamp
  };
  if (root) { root.WhiteboardEditorCore = api; }
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
