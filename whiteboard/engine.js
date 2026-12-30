/*
 * ✏️ Whiteboard animation — player + exporter. Classic script (window.SNEWhiteboardEngine) + module.exports.
 *
 * Every frame is first built as plain nodes ({tag, attrs, children, text}) from the project (SNEWhiteboard core), then
 * either patched into one inline <svg> (the player) or serialised to a standalone SVG string (svgAt / exports). No
 * HTML-string parsing anywhere: the DOM is built with createElementNS; imported SVG is parsed by the core's allowlist parser.
 *
 * Look: strokes are roughened by the core (deterministic per element seed, so frames are stable: double overshooting
 * strokes for shapes / lines / arrows, a slight wobble on icons / drawings), fills can be solid / hatch / cross-hatch /
 * scribble (the hand draws the hatching after the outline), 'hand-stroke' text is written glyph stroke by glyph stroke
 * with the single-stroke font, textures marker / pen / chalk (an SVG grain filter) / clean.
 * Motion: each element reveals its strokes in order (dasharray / dashoffset, lengths from getTotalLength in the player,
 * the core's geometry as fallback) with pen lifts between strokes; the hand enters from off-screen, travels between
 * elements, exits at the end; the camera follows / zooms per scene; the 'board' canvas pans across one big board.
 * Speed: finished elements and finished scenes are cached node objects; the DOM patch skips any subtree whose node
 * object is unchanged, so a frame only touches what moves.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEWhiteboardEngine = api; }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var C = null;
  function core() {
    if (C) { return C; }
    C = (root && root.SNEWhiteboard) || null;
    if (!C && typeof require === 'function') { C = require('../shared/whiteboard-core.js'); }
    return C;
  }

  /** motion helpers (shared/whiteboard-motion.js) and own sound effects (whiteboard/sfx.js), loaded before the engine */
  var MO = null, SFXL = null;
  function mo() {
    if (MO) { return MO; }
    MO = (root && root.SNEWhiteboardMotion) || null;
    if (!MO && typeof require === 'function') { try { MO = require('../shared/whiteboard-motion.js'); } catch (_) { MO = null; } }
    return MO;
  }
  function sfxLib() {
    if (SFXL) { return SFXL; }
    SFXL = (root && root.SNEWhiteboardSfx) || null;
    if (!SFXL && typeof require === 'function') { try { SFXL = require('./sfx.js'); } catch (_) { SFXL = null; } }
    return SFXL;
  }

  function h(tag, attrs, children) { return { tag: tag, attrs: attrs || {}, children: children || [] }; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function fmt(n) { return String(Math.round(n * 100) / 100); }
  function r3(n) { return Math.round(n * 1000) / 1000; }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function easeInOut(t) { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOutBack(t) { var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }
  function tri(t) { var f = t - Math.floor(t); return f < 0.5 ? f * 2 : 2 - f * 2; }
  function dist(a, b) { return Math.sqrt(Math.pow(a[0] - b[0], 2) + Math.pow(a[1] - b[1], 2)); }
  function cloneNode(n) {
    if (!n) { return n; }
    var c = { tag: n.tag, attrs: {}, children: (n.children || []).map(cloneNode) };
    Object.keys(n.attrs || {}).forEach(function (k) { c.attrs[k] = n.attrs[k]; });
    if (n.text != null) { c.text = n.text; }
    return c;
  }
  function luminance(hexc) {
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hexc || '');
    if (!m) { return 1; }
    return (0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16)) / 255;
  }
  /** small identity cache (WeakMap when there is one) */
  function idCache() {
    if (typeof WeakMap === 'function') { return new WeakMap(); }
    var keys = [], vals = [];
    return { get: function (k) { var i = keys.indexOf(k); return i < 0 ? undefined : vals[i]; },
      set: function (k, v) { var i = keys.indexOf(k); if (i < 0) { keys.push(k); vals.push(v); } else { vals[i] = v; } } };
  }
  function newCtx() { return { cache: {}, prep: idCache(), track: idCache(), done: idCache(), board: {}, caps: null, count: {} }; }
  function ctxOf(ctx) {
    ctx = ctx || {};
    if (!ctx.prep) { ctx.prep = idCache(); }
    if (!ctx.track) { ctx.track = idCache(); }
    if (!ctx.done) { ctx.done = idCache(); }
    if (!ctx.board) { ctx.board = {}; }
    if (!ctx.cache) { ctx.cache = {}; }
    if (!ctx.count) { ctx.count = {}; }
    return ctx;
  }

  // ── board ──
  function boardOf(project, scene) {
    var W = core(), bg = scene && scene.bg;
    if (project.canvas !== 'board') {
      if (bg && W.BOARDS.indexOf(bg) >= 0) { return { name: bg, style: W.boardStyle(bg) }; }
      if (bg && /^#/.test(bg)) { return { name: 'color', style: { bg: bg, ink: luminance(bg) < 0.45 ? '#f3f6ef' : '#1f2937' } }; }
    }
    return { name: project.board, style: W.boardStyle(project.board) };
  }
  function boardNodes(board, Wd, Ht, prefix, ox, oy) {
    ox = ox || 0; oy = oy || 0;
    var st = board.style, defs = [], nodes = [h('rect', { x: ox, y: oy, width: Wd, height: Ht, fill: st.bg })];
    if (board.name === 'grid' || board.name === 'paper' || board.name === 'blueprint') {
      var pid = prefix + 'pat', step = board.name === 'paper' ? 56 : board.name === 'blueprint' ? 60 : 48;
      var pat = h('pattern', { id: pid, width: step, height: step, patternUnits: 'userSpaceOnUse' },
        board.name !== 'paper' ?
          [h('path', { d: 'M' + step + ' 0 L0 0 L0 ' + step, fill: 'none', stroke: st.line, 'stroke-width': 1.5 })] :
          [h('path', { d: 'M0 ' + (step - 1) + ' H' + step, fill: 'none', stroke: st.line, 'stroke-width': 1.5 })]);
      defs.push(pat);
      nodes.push(h('rect', { x: ox, y: oy, width: Wd, height: Ht, fill: 'url(#' + pid + ')' }));
    } else if (board.name === 'chalk') {
      var gid = prefix + 'vig';
      defs.push(h('radialGradient', { id: gid, cx: '50%', cy: '50%', r: '75%' }, [
        h('stop', { offset: '60%', 'stop-color': st.bg, 'stop-opacity': 0 }), h('stop', { offset: '100%', 'stop-color': st.edge, 'stop-opacity': 0.9 })]));
      nodes.push(h('rect', { x: ox, y: oy, width: Wd, height: Ht, fill: 'url(#' + gid + ')' }));
    } else if (board.name === 'glass') {
      var lid = prefix + 'gl';
      defs.push(h('linearGradient', { id: lid, x1: 0, y1: 0, x2: 1, y2: 1 }, [
        h('stop', { offset: '0%', 'stop-color': st.bg2 }), h('stop', { offset: '100%', 'stop-color': st.bg })]));
      nodes.push(h('rect', { x: ox, y: oy, width: Wd, height: Ht, fill: 'url(#' + lid + ')' }));
      var m = Math.round(Math.min(Wd, Ht) * 0.03);
      nodes.push(h('rect', { x: ox + m, y: oy + m, width: Wd - 2 * m, height: Ht - 2 * m, rx: m, fill: 'none', stroke: '#ffffff', 'stroke-width': 3, opacity: 0.8 }));
    }
    return { defs: defs, nodes: nodes };
  }

  // ── shared defs of every frame: chalk grain, hand shadow + shading ──
  var SHARED_DEFS = null;
  function sharedDefs() {
    if (SHARED_DEFS) { return SHARED_DEFS; }
    SHARED_DEFS = h('defs', {}, [
      h('filter', { id: 'wb-chalk', filterUnits: 'userSpaceOnUse', x: '-200', y: '-200', width: '4400', height: '4400' }, [
        h('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.85', numOctaves: '2', seed: '7', result: 'n' }),
        h('feColorMatrix', { 'in': 'n', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -2.4 0 0 0 1.75', result: 'm' }),
        h('feComposite', { 'in': 'SourceGraphic', in2: 'm', operator: 'in', result: 'c' }),
        h('feDisplacementMap', { 'in': 'c', in2: 'n', scale: '2.6', xChannelSelector: 'R', yChannelSelector: 'G' })
      ]),
      // element drop shadow (opt-in per element: el.shadow) — subtle, soft, slightly down-right
      h('filter', { id: 'wb-soft-shadow', x: '-20%', y: '-20%', width: '150%', height: '150%' }, [
        h('feGaussianBlur', { 'in': 'SourceAlpha', stdDeviation: '5', result: 'b' }),
        h('feOffset', { 'in': 'b', dx: '7', dy: '9', result: 'o' }),
        h('feColorMatrix', { 'in': 'o', type: 'matrix', values: '0 0 0 0 0.08  0 0 0 0 0.1  0 0 0 0 0.16  0 0 0 0.2 0', result: 's' }),
        h('feMerge', {}, [h('feMergeNode', { 'in': 's' }), h('feMergeNode', { 'in': 'SourceGraphic' })])
      ]),
      h('filter', { id: 'wbh-shadow', x: '-30%', y: '-30%', width: '170%', height: '170%' }, [
        h('feGaussianBlur', { 'in': 'SourceAlpha', stdDeviation: '10', result: 'b' }),
        h('feOffset', { 'in': 'b', dx: '16', dy: '22', result: 'o' }),
        h('feColorMatrix', { 'in': 'o', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.28 0', result: 's' }),
        h('feMerge', {}, [h('feMergeNode', { 'in': 's' }), h('feMergeNode', { 'in': 'SourceGraphic' })])
      ]),
      h('linearGradient', { id: 'wbh-skin', x1: '0', y1: '0', x2: '0', y2: '1' }, [
        h('stop', { offset: '0%', 'stop-color': '#f8d4b4' }), h('stop', { offset: '100%', 'stop-color': '#e3a983' })]),
      h('linearGradient', { id: 'wbh-sleeve', x1: '0', y1: '0', x2: '1', y2: '1' }, [
        h('stop', { offset: '0%', 'stop-color': '#3f5373' }), h('stop', { offset: '100%', 'stop-color': '#26344d' })]),
      h('linearGradient', { id: 'wbh-barrel', x1: '0', y1: '0', x2: '0', y2: '1' }, [
        h('stop', { offset: '0%', 'stop-color': '#ffffff' }), h('stop', { offset: '55%', 'stop-color': '#eef2f7' }), h('stop', { offset: '100%', 'stop-color': '#b9c3d0' })]),
      h('linearGradient', { id: 'wbh-wood', x1: '0', y1: '0', x2: '0', y2: '1' }, [
        h('stop', { offset: '0%', 'stop-color': '#d8a066' }), h('stop', { offset: '100%', 'stop-color': '#9a6232' })])
    ]);
    return SHARED_DEFS;
  }

  // ── element preparation (cached per element object + look) ──
  function parseStyle(s) {
    var o = {};
    String(s || '').split(';').forEach(function (kv) { var i = kv.indexOf(':'); if (i > 0) { o[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); } });
    return o;
  }
  /** Paint every visible stroke / fill of a parsed SVG tree in one colour (keeps 'none', 'transparent' and url(#…)). */
  function recolorTree(node, color) {
    if (!node || !node.attrs) { return; }
    ['stroke', 'fill', 'stop-color', 'color'].forEach(function (k) {
      var v = node.attrs[k];
      if (v != null && v !== '' && !/^(none|transparent|inherit)$/i.test(String(v)) && !/^url\(/i.test(String(v))) { node.attrs[k] = color; }
    });
    if (node.attrs.style) {
      node.attrs.style = String(node.attrs.style).replace(/(^|;)\s*(stroke|fill)\s*:\s*(?!none|transparent|url\()[^;]+/gi, '$1$2:' + color);
    }
    (node.children || []).forEach(function (c) { recolorTree(c, color); });
  }
  function prefixIds(node, prefix) {
    var a = node.attrs || {};
    Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (k === 'id') { a[k] = prefix + v; return; }
      if ((k === 'href' || k === 'xlink:href') && /^#/.test(v)) { a[k] = '#' + prefix + v.slice(1); return; }
      if (/url\(\s*#/.test(v)) { a[k] = v.replace(/url\(\s*#([\w.-]+)\s*\)/g, function (_, id) { return 'url(#' + prefix + id + ')'; }); }
    });
    (node.children || []).forEach(function (c) { prefixIds(c, prefix); });
  }
  var INHERIT = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin'];
  function addPart(prep, node, info) {
    var idx = prep.parts.length, key = prep.id + ':' + idx;
    node.attrs['data-wb-part'] = key;
    node._part = idx; node._temp = !!info.temp;
    prep.parts.push({ key: key, len: info.len, points: info.points, temp: !!info.temp, kind: info.kind || 'outline', speed: info.speed || 1 });
    return node;
  }
  /** stroke passes of one subpath: the exact path when sketch is 0, else the core's roughened copies */
  function strokePasses(prep, sp, o) {
    var W = core();
    if (!(o.sketch > 0)) { return [{ d: sp.d, points: sp.points }]; }
    var passes = W.sketchStrokes(sp.points, { sketch: o.sketch, unit: 1 / (prep.map.s || 1), width: o.widthPx, closed: sp.closed,
      double: o.double, seed: W.hashStr(prep.id + ':' + prep.parts.length + ':' + prep.seed), wave: o.wave });
    return passes.map(function (pts) { return { d: W.pointsPath(pts), points: pts }; });
  }
  /**
   * Replace each drawable leaf (outside defs) with a group: a fill layer (marked _fill) and stroke paths per subpath
   * (marked _part; _temp when the leaf had no stroke and the outline is only drawn while the fill fades in).
   */
  function expand(node, inh, prep, defsDepth, tempW, look) {
    var st = parseStyle(node.attrs && node.attrs.style), mine = {};
    INHERIT.forEach(function (k) { var v = st[k] != null ? st[k] : node.attrs && node.attrs[k]; mine[k] = v != null ? v : inh[k]; });
    var inDefs = defsDepth || /^(defs|clipPath|mask|pattern|symbol|marker|linearGradient|radialGradient|filter)$/.test(node.tag);
    var kids = [];
    (node.children || []).forEach(function (c) {
      if (c.tag === '#text') { kids.push(c); return; }
      var W = core();
      if (!inDefs && W.DRAWABLE[c.tag]) {
        var cs = parseStyle(c.attrs.style), r = {};
        INHERIT.forEach(function (k) { var v = cs[k] != null ? cs[k] : c.attrs[k]; r[k] = v != null ? v : mine[k]; });
        var fill = r.fill == null ? '#000000' : r.fill, stroke = r.stroke == null ? 'none' : r.stroke;
        if (c.tag === 'line') { fill = 'none'; }
        var wrap = h('g', {});
        if (c.attrs.transform) { wrap.attrs.transform = c.attrs.transform; }
        if (c.attrs.opacity) { wrap.attrs.opacity = c.attrs.opacity; }
        if (c.attrs['data-part']) { wrap.attrs['data-part'] = c.attrs['data-part']; if (c.attrs['data-pivot']) { wrap.attrs['data-pivot'] = c.attrs['data-pivot']; } }
        var hasFill = fill !== 'none' && fill !== 'transparent';
        if (hasFill) {
          var fl = cloneNode(c);
          delete fl.attrs.transform; delete fl.attrs.opacity; delete fl.attrs.style;
          fl.attrs.fill = fill; fl.attrs.stroke = 'none'; fl._fill = true;
          if (cs['fill-opacity'] || c.attrs['fill-opacity']) { fl.attrs['fill-opacity'] = cs['fill-opacity'] || c.attrs['fill-opacity']; }
          if (c.attrs['fill-rule'] || cs['fill-rule']) { fl.attrs['fill-rule'] = c.attrs['fill-rule'] || cs['fill-rule']; }
          wrap.children.push(fl); prep.fills.push(fl); prep.hasFill = true;
        }
        var temp = false, sc = stroke, sw = r['stroke-width'] == null ? 1 : r['stroke-width'];
        if (stroke === 'none' || stroke === 'transparent') {
          if (!hasFill) { kids.push(wrap); return; }
          temp = true; sc = /^#|^rgb|^[a-z]+$/i.test(fill) && !/^url/i.test(fill) ? fill : prep.ink; sw = tempW;
        }
        var swPx = (parseFloat(sw) || 1) * (prep.map.s || 1);
        W.pathSubpaths(W.leafToPath(c)).forEach(function (sp) {
          var len0 = W.polyLength(sp.points);
          if (!(len0 > 0)) { return; }
          strokePasses(prep, sp, { sketch: temp ? 0 : look.sketch, widthPx: swPx, double: look.double && !temp, wave: look.wave }).forEach(function (ps, pi) {
            var len = W.polyLength(ps.points);
            if (!(len > 0)) { return; }
            var wk = !temp && look.widthK > 1 ? look.widthK : 1;
            var pn = h('path', { d: ps.d, fill: 'none', stroke: sc, 'stroke-width': pi && look.second ? r3((parseFloat(sw) || 1) * look.second * wk) : (wk > 1 ? r3((parseFloat(sw) || 1) * wk) : sw),
              'stroke-linecap': r['stroke-linecap'] || 'round', 'stroke-linejoin': r['stroke-linejoin'] || 'round' });
            if (look.opacity < 1 && !temp) { pn.attrs['stroke-opacity'] = look.opacity; }
            addPart(prep, pn, { len: len, points: ps.points, temp: temp, speed: pi ? 1.6 : 1 });
            wrap.children.push(pn);
          });
        });
        kids.push(wrap);
        return;
      }
      var n2 = { tag: c.tag, attrs: {}, children: [] };
      Object.keys(c.attrs || {}).forEach(function (k) { n2.attrs[k] = c.attrs[k]; });
      var e2 = expand(c, mine, prep, inDefs, tempW, look);
      n2.children = e2.children;
      if (!inDefs && /^(text|use|image)$/.test(c.tag)) { n2._fade = true; prep.fades.push(n2); }
      kids.push(n2);
    });
    return { children: kids };
  }
  /** the look of strokes: roughness, double strokes, texture */
  function lookOf(el, project) {
    var W = core(), sk = W.sketchOf(project, el), tex = W.textureOf(project), kind = el.kind;
    var double = sk > 0 && (kind === 'shape' || kind === 'line' || kind === 'arrow');
    var wob = kind === 'icon' || kind === 'svg' ? sk * 0.55 : kind === 'highlight' ? sk * 0.5 : sk;
    // marker texture: a broader, marker-like line for shapes / lines / arrows / handwriting (pen stays thin)
    var widthK = tex === 'marker' && (kind === 'shape' || kind === 'line' || kind === 'arrow' || kind === 'text') ? 1.25 : 1;
    return { sketch: wob, double: double, texture: tex, opacity: tex === 'marker' ? 0.9 : 1,
      second: tex === 'pen' ? 0.55 : 0.75, wave: kind === 'icon' ? 120 : 240, widthK: widthK };
  }
  /** a colour mixed toward white (t 0..1) — the lighter tones of shading / colour passes */
  function tint(hexc, t) {
    var m = /^#([0-9a-f]{6})/i.exec(String(hexc || ''));
    if (!m) { return '#f9c4dd'; }
    var n = parseInt(m[1], 16), r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
    function mix(v) { var x = Math.round(v + (255 - v) * t); return (x < 16 ? '0' : '') + x.toString(16); }
    return '#' + mix(r) + mix(g) + mix(b);
  }
  /** closed rings (content coords) of an SVG tree's drawable leaves, outside defs / transforms, bigger than minArea */
  function treeRings(W, node, minArea) {
    var out = [];
    (function walk(n, skip) {
      (n.children || []).forEach(function (c) {
        if (!c || c.tag === '#text') { return; }
        var sk = skip || !!(c.attrs && c.attrs.transform) || /^(defs|clipPath|mask|pattern|symbol|marker|linearGradient|radialGradient|filter)$/.test(c.tag);
        if (!sk && W.DRAWABLE[c.tag] && c.tag !== 'line') {
          W.pathSubpaths(W.leafToPath(c)).forEach(function (sp) {
            if (!sp.closed || sp.points.length < 3) { return; }
            var a = 0, p = sp.points;
            for (var i = 0; i < p.length; i++) { var q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
            if (Math.abs(a / 2) >= minArea) { out.push(p); }
          });
        }
        walk(c, sk);
      });
    })(node, false);
    return out;
  }
  function prepKey(el, project, board) {
    return board.name + board.style.bg + '|' + project.font + '|' + (project.style ? project.style.sketch + '/' + project.style.texture + '/' + project.style.seed : '') +
      '|' + project.board + project.hand;
  }
  /** seq of the reveal: draw spans (part index, weight px) and pen lifts (from → to, weight px) */
  function buildSeq(prep) {
    var s = prep.map.s || 1, seq = [], acc = 0, prevEnd = null, lift = prep.liftK == null ? 0.3 : prep.liftK;
    prep.parts.forEach(function (pt, i) {
      var p0 = pt.points[0], p1 = pt.points[pt.points.length - 1];
      if (prevEnd && !pt.temp) {
        var d = dist(prevEnd, p0) * s, w = d > 0.5 ? d * lift + (prep.liftC || 6) : 0;
        if (w > 0) { seq.push({ t: 'lift', from: prevEnd, to: p0, a: acc, w: w, dpx: d }); acc += w; }
      }
      var dw = pt.temp ? 0 : pt.len * s / (pt.speed || 1) * (pt.kind === 'fill' ? 0.6 : 1);
      seq.push({ t: 'draw', i: i, a: acc, w: dw }); acc += dw;
      if (!pt.temp) { prevEnd = p1; }
    });
    prep.seq = seq; prep.W = acc;
    var firstDraw = prep.parts.filter(function (p) { return !p.temp; })[0] || prep.parts[0];
    var lastDraw = prep.parts.filter(function (p) { return !p.temp; }).pop() || prep.parts[prep.parts.length - 1];
    prep.first = firstDraw ? firstDraw.points[0] : null;
    prep.last = lastDraw ? lastDraw.points[lastDraw.points.length - 1] : null;
  }
  function textNodeOf(prep, el, project, text) {
    var W = core(), fk = prep.font === 'hand-stroke' ? 'hand' : (prep.font || 'hand'), size = el.size, lh = size * W.LINE_H, lines = W.wrapText(text, el.w, size, fk);
    var anchor = el.align === 'center' ? 'middle' : el.align === 'right' ? 'end' : 'start';
    var ax = el.align === 'center' ? el.w / 2 : el.align === 'right' ? el.w : 0;
    var t = h('text', { 'font-family': W.FONTS[fk] || W.FONTS.hand, 'font-size': size, fill: prep.ink, 'text-anchor': anchor, 'xml:space': 'preserve' });
    lines.forEach(function (ln, i) { t.children.push({ tag: 'tspan', attrs: { x: fmt(ax), y: fmt(size * 0.95 + i * lh) }, children: [], text: ln.text }); });
    return t;
  }
  /** glyph strokes of a text as a content group with parts ('hand-stroke' font) */
  function strokeTextContent(prep, el, project, text, register) {
    var W = core(), size = el.size, lines = W.wrapText(text, el.w, size, 'hand-stroke');
    var strokes = W.handStrokes(lines, { size: size, align: el.align, w: el.w, sketch: W.sketchOf(project, el), seed: W.hashStr(el.id) });
    var sw = r3(Math.max(1.6, size * 0.075 * (el.stroke ? Math.min(2.5, el.stroke / 6) : 1)) * (prep.look && prep.look.widthK > 1 ? 1.15 : 1));
    var g = h('g', { fill: 'none', stroke: prep.ink, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    var sk = W.sketchOf(project, el) * 0.3;
    strokes.forEach(function (s, i) {
      var pts = sk > 0 && s.points.length > 2 ? W.sketchStrokes(s.points, { sketch: sk, width: sw, seed: W.hashStr(el.id + 'g' + i), wave: size * 1.4, overshoot: false })[0] : s.points;
      var pn = h('path', { d: W.pointsPath(pts) });
      if (register) { addPart(prep, pn, { len: Math.max(0.5, W.polyLength(pts)), points: pts }); }
      g.children.push(pn);
    });
    return { node: g, lines: lines };
  }
  function prepare(el, project, board, ctx) {
    ctx = ctxOf(ctx);
    var W = core(), key = prepKey(el, project, board);
    var hit = ctx.prep.get(el);
    if (hit && hit.key === key) { return hit; }
    var ink = el.color || (el.kind === 'highlight' ? '#fde047' : board.style.ink);
    var look = lookOf(el, project);
    var prep = { id: el.id, key: key, el: el, ink: ink, mode: 'parts', parts: [], fills: [], fades: [], hasFill: false,
      map: { s: 1, tx: 0, ty: 0 }, content: null, look: look, seed: project.style ? project.style.seed : 1, done: null };
    var wdt = el.w, ht = el.h, base = null, extra = null;
    if (el.kind === 'text') {
      prep.font = W.textFont(project, el);
      if (prep.font === 'hand-stroke') {
        prep.liftK = 0.18; prep.liftC = Math.max(3, el.size * 0.06);
        var st = strokeTextContent(prep, el, project, el.text, true);
        prep.lines = st.lines; prep.content = st.node;
      } else {
        prep.mode = 'text';
        prep.lines = W.wrapText(el.text, wdt, el.size, prep.font);
      }
    } else if (el.kind === 'image') {
      prep.mode = 'image';
    } else if (el.kind === 'shape') {
      var solid = el.fill !== 'none' && el.fillStyle === 'solid' && !el.colorize;
      var leafA = { d: W.shapePath(el.shape, 0, 0, wdt, ht) }, softFill = null;
      if (el.fillStyle === 'gradient-soft') {
        // a soft top-light gradient, faded in after the outline like a solid fill
        var gc = el.fill !== 'none' ? el.fill : tint(ink, 0.55), gid = 'wbg-' + el.id;
        softFill = h('defs', {}, [h('linearGradient', { id: gid, x1: '0', y1: '0', x2: '0.35', y2: '1' }, [
          h('stop', { offset: '0%', 'stop-color': tint(gc, 0.62), 'stop-opacity': '0.9' }), h('stop', { offset: '100%', 'stop-color': gc, 'stop-opacity': '0.85' })])]);
        leafA.fill = 'url(#' + gid + ')';
      } else if (el.fillStyle === 'shade' && el.fill !== 'none') { leafA.fill = el.fill; leafA['fill-opacity'] = '0.3'; }
      base = h('g', { fill: solid ? el.fill : 'none', stroke: ink, 'stroke-width': el.stroke }, [h('path', leafA)]);
      if (/^(hatch|cross-hatch|scribble|shade|marker)$/.test(el.fillStyle)) { extra = el.fillStyle; }
      if (el.colorize && !extra) { extra = 'marker'; }
    } else if (el.kind === 'line' || el.kind === 'arrow') {
      var pts = (el.points || [[el.x, el.y + el.h / 2], [el.x + el.w, el.y + el.h / 2]]).map(function (p) { return [p[0] - el.x, p[1] - el.y]; });
      var kids = [h('path', { d: W.pointsPath(pts) })];
      if (el.kind === 'arrow') { kids.push(h('path', { d: W.arrowHeadPath(pts, Math.max(16, el.stroke * 4)) })); }
      base = h('g', { fill: 'none', stroke: ink, 'stroke-width': el.stroke }, kids);
    } else if (el.kind === 'highlight') {
      base = h('g', { fill: 'none', stroke: ink, 'stroke-width': ht, 'stroke-linecap': 'butt' }, [h('path', { d: 'M0 ' + fmt(ht / 2) + ' H' + fmt(wdt) })]);
      look = prep.look = { sketch: look.sketch * 0.4, double: false, texture: look.texture, opacity: 1, second: 1, wave: 400 };
    } else if (el.kind === 'icon') {
      var s = Math.min(wdt, ht) / 24;
      prep.map = { s: s, tx: (wdt - 24 * s) / 2, ty: (ht - 24 * s) / 2 };
      // icons keep a marker-like weight: at least 2.2 % of their size on screen
      base = h('g', { fill: el.fill === 'none' ? 'none' : el.fill, stroke: ink, 'stroke-width': Math.max(el.stroke, Math.min(wdt, ht) * 0.022) / s, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
        W.iconNodes(el.icon));
      if (!base.children.length) { base.children.push(h('path', { d: W.shapePath('roundrect', 2, 2, 20, 20) })); }
    } else if (el.kind === 'svg') {
      var tree = W.parseSvg(el.svg);
      var vb = W.viewBoxOf(tree);
      var sv = Math.min(wdt / vb.w, ht / vb.h);
      prep.map = { s: sv, tx: (wdt - vb.w * sv) / 2 - vb.x * sv, ty: (ht - vb.h * sv) / 2 - vb.y * sv };
      base = h('g', {}, tree ? tree.children.map(cloneNode) : []);
      if (tree) {
        ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin'].forEach(function (k) { if (tree.attrs[k] != null) { base.attrs[k] = tree.attrs[k]; } });
      }
      prefixIds(base, 'w' + el.id + '-');
      // The element's own colour wins over the colours baked into the drawing (library art, AI doodles), so the
      // inspector's colour works on them: every visible stroke / fill takes it ('none' and url(#…) paints stay).
      if (el.color) { recolorTree(base, el.color); }
    }
    if (base) {
      var tempW = Math.max(0.5, 2.5 / (prep.map.s || 1));
      var ex = expand(base, {}, prep, false, tempW, look);
      var g = h('g', {}, ex.children);
      ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin'].forEach(function (k) { if (base.attrs[k] != null) { g.attrs[k] = base.attrs[k]; } });
      if (extra) {
        // hatch / cross-hatch / scribble: strokes the hand draws after the outline (below it in the picture)
        var rings = W.pathSubpaths(W.shapePath(el.shape, 0, 0, wdt, ht)).map(function (sp) { return sp.points; });
        var gap = clamp(Math.min(wdt, ht) / 9, 10, 30), fc = el.fill !== 'none' ? el.fill : ink, fw = r3(Math.max(2, el.stroke * 0.55));
        var fillOpts = { gap: gap, seed: W.hashStr(el.id + ':' + prep.seed) };
        if (extra === 'marker') {
          // broad marker streaks: the fill colour (or a light tint of the palette accent), wide, a little transparent
          gap = clamp(Math.min(wdt, ht) / 7, 12, 40); fw = r3(gap * 1.25); fillOpts = { gap: gap, width: fw, seed: fillOpts.seed };
          fc = el.fill !== 'none' ? el.fill : tint((project.palette && project.palette[1]) || '#e20074', 0.55);
        } else if (extra === 'shade') {
          fc = el.fill !== 'none' ? el.fill : tint(ink, 0.45); fw = r3(Math.max(2, el.stroke * 0.45));
        }
        var hg = h('g', { fill: 'none', stroke: fc, 'stroke-width': fw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        if (extra === 'marker') { hg.attrs['stroke-opacity'] = 0.62; }
        if (extra === 'scribble') {
          var cid = 'wbf-' + el.id;
          hg.attrs['clip-path'] = 'url(#' + cid + ')';
          g.children.unshift(h('defs', {}, [h('clipPath', { id: cid }, [h('path', { d: W.shapePath(el.shape, 0, 0, wdt, ht) })])]));
        }
        W.fillStrokes(rings, extra, fillOpts).forEach(function (pts, i) {
          var p2 = look.sketch > 0 ? W.sketchStrokes(pts, { sketch: look.sketch * 0.5, width: fw, seed: W.hashStr(el.id + 'h' + i) })[0] : pts;
          var pn = h('path', { d: W.pointsPath(p2) });
          if (look.opacity < 1 && extra !== 'marker') { pn.attrs['stroke-opacity'] = look.opacity; }
          addPart(prep, pn, { len: W.polyLength(p2), points: p2, kind: 'fill' });
          hg.children.push(pn);
        });
        g.children.splice(extra === 'scribble' ? 1 : 0, 0, hg);
      }
      if (softFill) { g.children.unshift(softFill); }
      if (el.colorize && el.kind === 'svg' && tree) {
        // colour pass: the closed regions of the drawing painted in with marker streaks after the outline (below it)
        var cvb = W.viewBoxOf(tree), cRings = treeRings(W, base, cvb.w * cvb.h * 0.004);
        var cgap = clamp(Math.min(cvb.w, cvb.h) / 22, 4, 40), cw = r3(cgap * 1.25);
        var ccol = el.fill !== 'none' ? el.fill : tint((project.palette && project.palette[1]) || '#e20074', 0.55);
        var cg = h('g', { fill: 'none', stroke: ccol, 'stroke-width': cw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-opacity': 0.62 });
        cRings.forEach(function (ring, ri) {
          W.fillStrokes([ring], 'marker', { gap: cgap, width: cw, seed: W.hashStr(el.id + 'c' + ri + ':' + prep.seed) }).forEach(function (pts) {
            var pn = h('path', { d: W.pointsPath(pts) });
            addPart(prep, pn, { len: W.polyLength(pts), points: pts, kind: 'fill' });
            cg.children.push(pn);
          });
        });
        if (cg.children.length) { g.children.unshift(cg); }
      }
      if (prep.map.s !== 1 || prep.map.tx || prep.map.ty) {
        g.attrs.transform = 'translate(' + fmt(prep.map.tx) + ' ' + fmt(prep.map.ty) + ') scale(' + Math.round(prep.map.s * 10000) / 10000 + ')';
      }
      prep.content = g;
    }
    if (prep.content && el.shadow && !(W.DARK_BOARDS && W.DARK_BOARDS[board.name])) {
      // a soft drop shadow (element px, outside the content's scale) — left out on dark boards (chalk, blueprint)
      prep.content = h('g', { filter: 'url(#wb-soft-shadow)' }, [prep.content]);
    }
    if (prep.content) {
      prep.total = prep.parts.reduce(function (sum, p) { return sum + p.len; }, 0);
      buildSeq(prep);
    }
    ctx.prep.set(el, prep);
    return prep;
  }

  // ── one element at a progress ──
  function cloneWith(node, fn) {
    var c = { tag: node.tag, attrs: {}, children: [] };
    Object.keys(node.attrs || {}).forEach(function (k) { c.attrs[k] = node.attrs[k]; });
    if (node.text != null) { c.text = node.text; }
    fn(node, c);
    c.children = (node.children || []).map(function (k) { return k.tag === '#text' ? { tag: '#text', text: k.text } : cloneWith(k, fn); });
    return c;
  }
  function localToAbs(el, x, y, slide) {
    var r = (el.rotate || 0) * Math.PI / 180, cx = el.w / 2, cy = el.h / 2;
    var dx = x - cx, dy = y - cy;
    var rx = cx + dx * Math.cos(r) - dy * Math.sin(r), ry = cy + dx * Math.sin(r) + dy * Math.cos(r);
    return { x: rx + el.x + (slide ? slide.x : 0), y: ry + el.y + (slide ? slide.y : 0) };
  }
  /** reveal of a parts element at a progress 0..1: shown length per part + the pen point (content coords) */
  function revealAt(prep, q, opts) {
    var W = core(), r = q * prep.W, shown = [], pen = null, lifted = 0, liftK = 0, i;
    for (i = 0; i < prep.parts.length; i++) { shown.push(0); }
    for (i = 0; i < prep.seq.length; i++) {
      var sg = prep.seq[i];
      if (sg.t === 'draw') {
        var pt = prep.parts[sg.i];
        if (r >= sg.a + sg.w) { shown[sg.i] = pt.len; continue; }
        if (r > sg.a || (sg.w === 0 && r >= sg.a)) {
          var f = sg.w > 0 ? (r - sg.a) / sg.w : 1;
          shown[sg.i] = pt.len * f;
          if (!pen && !pt.temp) {
            var lp = opts && opts.pointAt ? opts.pointAt(pt.key, f) : null;
            pen = lp || W.pointAtLength(pt.points, f * pt.len);
            pen = { x: pen.x, y: pen.y };
          }
        }
        if (!pen && r <= sg.a && !pt.temp) { pen = { x: pt.points[0][0], y: pt.points[0][1] }; }
        if (r < sg.a + sg.w) { break; }
      } else if (r < sg.a + sg.w) {
        if (r >= sg.a) {
          // travel in the first 82 %, then a short rest on the board before the stroke starts
          var g = easeInOut(Math.min(1, (r - sg.a) / sg.w / 0.82));
          pen = { x: sg.from[0] + (sg.to[0] - sg.from[0]) * g, y: sg.from[1] + (sg.to[1] - sg.from[1]) * g };
          lifted = Math.sin(Math.PI * g) * Math.min(26, 6 + sg.dpx * 0.18);
          liftK = Math.sin(Math.PI * g) * clamp(sg.dpx / 160, 0, 1);
        }
        break;
      }
    }
    if (!pen && prep.last) { pen = { x: prep.last[0], y: prep.last[1] }; }
    return { shown: shown, pen: pen, lifted: lifted, lift: liftK };
  }
  function numberFormat(src, v) {
    var dec = (/\.(\d+)$/.exec(src.replace(/,/g, '')) || [0, ''])[1].length;
    var s = Math.abs(v).toFixed(dec), parts = s.split('.');
    if (/,/.test(src)) { parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
    return (v < 0 ? '-' : '') + parts.join('.');
  }
  /** a text with every number counted up to q of its value */
  function countText(text, q) {
    return String(text).replace(/\d[\d,]*(\.\d+)?/g, function (m) {
      var v = parseFloat(m.replace(/,/g, ''));
      return isFinite(v) ? numberFormat(m, v * q) : m;
    });
  }
  /** → {node, hand: {x, y, tool?} | null, drawing, progress} for one timed element at lt (ms from the scene's drawing start) */
  function renderElement(el, prep, lt, project, S, opts) {
    opts = opts || {};
    if (lt < el.startMs) { return null; }
    var ex = el.exit, exitQ = ex && lt >= ex.start ? clamp((lt - ex.start) / Math.max(1, ex.end - ex.start), 0, 1) : -1;
    if (exitQ >= 1) { return null; }
    var p = el.drawMs > 0 ? clamp((lt - el.startMs) / el.drawMs, 0, 1) : 1;
    var cacheable = p >= 1 && exitQ < 0 && opts.cache !== false;
    if (cacheable && prep.done) { return prep.done; }
    var drawing = p < 1, hand = null, eff = el.effect, op = el.opacity, extra = '', slide = null, W = core();
    if (eff === 'fade') { op *= p; }
    if (eff === 'pop') {
      var k = 0.3 + 0.7 * easeOutBack(p);
      op *= Math.min(1, p * 2.5);
      extra = ' translate(' + fmt(el.w / 2) + ' ' + fmt(el.h / 2) + ') scale(' + Math.round(k * 1000) / 1000 + ') translate(' + fmt(-el.w / 2) + ' ' + fmt(-el.h / 2) + ')';
    }
    if (eff === 'slide') {
      var from = el.from || { x: el.x, y: el.y + S.h * 0.25 }, e = easeOutCubic(p);
      slide = { x: (from.x - el.x) * (1 - e), y: (from.y - el.y) * (1 - e) };
      op *= Math.min(1, 0.2 + p * 2);
    }
    if (eff === 'grow' && p < 1) {
      var gq = easeOutCubic(p), vertical = el.kind === 'shape' && el.h >= el.w && /^(rect|roundrect)$/.test(el.shape);
      var horizontal = el.kind === 'shape' && !vertical && /^(rect|roundrect)$/.test(el.shape);
      if (vertical) { extra = ' translate(0 ' + fmt(el.h) + ') scale(1 ' + r3(Math.max(0.001, gq)) + ') translate(0 ' + fmt(-el.h) + ')'; }
      else if (horizontal) { extra = ' scale(' + r3(Math.max(0.001, gq)) + ' 1)'; }
      else if (el.kind !== 'line' && el.kind !== 'arrow') {
        extra = ' translate(' + fmt(el.w / 2) + ' ' + fmt(el.h) + ') scale(' + r3(Math.max(0.001, gq)) + ') translate(' + fmt(-el.w / 2) + ' ' + fmt(-el.h) + ')';
      }
    }
    if (exitQ >= 0 && ex.effect === 'fade') { op *= 1 - exitQ; }
    var linesGrow = eff === 'grow' && (el.kind === 'line' || el.kind === 'arrow');
    var reveal = eff === 'draw' || eff === 'write' || eff === 'erase' || linesGrow;
    var sweep = eff === 'highlight-sweep';
    var revealP = sweep ? clamp(p / 0.62, 0, 1) : p, sweepP = sweep ? clamp((p - 0.62) / 0.38, 0, 1) : 0;
    if (sweep) { reveal = true; }
    if (reveal && !sweep && prep.mode === 'parts' && revealP > 0 && revealP < 1 && mo()) { revealP = mo().speedWarp(revealP, W.hashStr(el.id)); }
    var g = h('g', { 'data-wb-id': el.id });
    var tf = (slide ? 'translate(' + fmt(slide.x) + ' ' + fmt(slide.y) + ') ' : '') + 'translate(' + fmt(el.x) + ' ' + fmt(el.y) + ')';
    if (el.rotate) { tf += ' rotate(' + fmt(el.rotate) + ' ' + fmt(el.w / 2) + ' ' + fmt(el.h / 2) + ')'; }
    g.attrs.transform = tf + extra;
    if (op < 1) { g.attrs.opacity = Math.round(op * 1000) / 1000; }
    var handTool = null;

    if (sweep && sweepP > 0) {
      // the marker highlight under the element (each text line, else the box), swept left → right
      var bandC = el.fill !== 'none' ? el.fill : '#fde047', bands = [];
      if (el.kind === 'text' && prep.lines) {
        var lh0 = el.size * W.LINE_H;
        prep.lines.forEach(function (ln, i) {
          var lx = el.align === 'center' ? (el.w - ln.width) / 2 : el.align === 'right' ? el.w - ln.width : 0;
          bands.push({ x: lx - el.size * 0.15, y: el.size * 0.95 + i * lh0 - el.size * 0.62, w: ln.width + el.size * 0.3, h: el.size * 0.72 });
        });
      } else { bands.push({ x: 0, y: el.h * 0.2, w: el.w, h: el.h * 0.6 }); }
      var tot = bands.reduce(function (s, b) { return s + b.w; }, 0), shownW = sweepP * tot, accB = 0;
      var bg = h('g', { fill: bandC, opacity: 0.55 });
      bands.forEach(function (b) {
        var wv = clamp(shownW - accB, 0, b.w); accB += b.w;
        if (wv <= 0) { return; }
        bg.children.push(h('rect', { x: fmt(b.x), y: fmt(b.y), width: fmt(wv), height: fmt(b.h), rx: fmt(b.h * 0.18) }));
        if (wv < b.w && !hand) { hand = { x: b.x + wv, y: b.y + b.h * 0.7 }; }
      });
      g.children.push(bg);
    }

    if (eff === 'count' && el.kind === 'text') {
      var ctext = countText(el.text, easeOutCubic(p));
      if (prep.font === 'hand-stroke' && W.canHandStroke(ctext)) {
        var cn = strokeTextContent(prep, el, project, ctext, false).node;
        g.children.push(cn);
      } else { g.children.push(textNodeOf(prep, el, project, ctext)); }
    } else if (prep.mode === 'text') {
      var fk = prep.font || project.font, size = el.size, lh = size * W.LINE_H, lines = prep.lines;
      var anchor = el.align === 'center' ? 'middle' : el.align === 'right' ? 'end' : 'start';
      var ax = el.align === 'center' ? el.w / 2 : el.align === 'right' ? el.w : 0;
      var t = h('text', { 'font-family': W.FONTS[fk] || W.FONTS.hand, 'font-size': size, fill: prep.ink, 'text-anchor': anchor, 'xml:space': 'preserve' });
      lines.forEach(function (ln, i) { t.children.push({ tag: 'tspan', attrs: { x: fmt(ax), y: fmt(size * 0.95 + i * lh) }, children: [], text: ln.text }); });
      if (reveal && revealP < 1) {
        var total = lines.reduce(function (s, l) { return s + Math.max(1, l.text.length); }, 0), shown = revealP * total, before = 0, startPt = null, th = null;
        var cid = 'wbc-' + el.id, cp = h('clipPath', { id: cid });
        lines.forEach(function (ln, i) {
          var n = Math.max(1, ln.text.length), f = clamp((shown - before) / n, 0, 1);
          var lx = el.align === 'center' ? (el.w - ln.width) / 2 : el.align === 'right' ? el.w - ln.width : 0;
          var top = size * 0.95 + i * lh - size * 1.05;
          var rw = f >= 1 ? el.w + 4 * size : ln.width * f;
          var rx = f >= 1 ? -2 * size : lx;
          cp.children.push(h('rect', { x: fmt(rx), y: fmt(top), width: fmt(Math.max(0, rw)), height: fmt(lh) }));
          if (f > 0 && f < 1 && !th) { th = { x: lx + ln.width * f, y: size * 0.95 + i * lh - size * 0.3 }; }
          if (f < 1 && !startPt) { startPt = { x: lx + ln.width * f, y: size * 0.95 + i * lh - size * 0.3 }; }
          before += n;
        });
        if (!hand) { hand = th || startPt; }
        t.attrs['clip-path'] = 'url(#' + cid + ')';
        g.children.push(h('defs', {}, [cp]));
      }
      g.children.push(t);
    } else if (prep.mode === 'image') {
      var img = h('image', { x: 0, y: 0, width: fmt(el.w), height: fmt(el.h), href: el.src, preserveAspectRatio: 'xMidYMid meet' });
      if (!el.src) { img = h('rect', { x: 0, y: 0, width: fmt(el.w), height: fmt(el.h), fill: 'none', stroke: prep.ink, 'stroke-dasharray': '12 10', 'stroke-width': 3 }); }
      if (reveal && revealP < 1) {
        var iid = 'wbi-' + el.id;
        g.children.push(h('defs', {}, [h('clipPath', { id: iid }, [h('rect', { x: 0, y: 0, width: fmt(el.w * revealP), height: fmt(el.h) })])]));
        img.attrs['clip-path'] = 'url(#' + iid + ')';
        hand = { x: el.w * revealP, y: el.h * (0.15 + 0.7 * tri(revealP * 5)) };
      }
      g.children.push(img);
    } else if (prep.content) {
      var solidFill = prep.hasFill;
      var outlineP = reveal ? (solidFill ? Math.min(1, revealP / 0.85) : revealP) : 1;
      var fillP = reveal ? (solidFill ? clamp((revealP - 0.85) / 0.15, 0, 1) : (revealP >= 1 ? 1 : 0)) : 1;
      var rv = reveal && outlineP < 1 ? revealAt(prep, outlineP, opts) : null;
      var node = cloneWith(prep.content, function (src, c) {
        if (src._fill && reveal) { if (fillP < 1) { c.attrs.opacity = Math.round(fillP * 1000) / 1000; } }
        if (src._fade && reveal) { if (fillP < 1) { c.attrs.opacity = Math.round(Math.max(fillP, outlineP >= 1 ? fillP : 0) * 1000) / 1000; } }
        if (src._part != null) {
          var pt = prep.parts[src._part];
          if (!rv) {
            if (pt.temp) { c.attrs.opacity = Math.round((reveal ? 1 - fillP : 0) * 1000) / 1000; if (!reveal || fillP >= 1) { c.attrs.visibility = 'hidden'; } }
            return;
          }
          var sh = rv.shown[src._part];
          if (sh <= 0) { c.attrs.visibility = 'hidden'; return; }
          if (sh >= pt.len && !pt.temp) { return; }
          var len = (opts.lengthOf && opts.lengthOf(pt.key)) || pt.len;
          var L = len * 1.002 + 0.5;
          c.attrs['stroke-dasharray'] = fmt(L) + ' ' + fmt(L);
          c.attrs['stroke-dashoffset'] = fmt(L - len * (sh / pt.len));
        }
      });
      g.children.push(node);
      if (rv && rv.pen && !linesGrow) {
        hand = { x: prep.map.tx + prep.map.s * rv.pen.x, y: prep.map.ty + prep.map.s * rv.pen.y - rv.lifted, lift: rv.lift };
      }
    }
    if (exitQ >= 0 && ex.effect === 'erase') {
      var eid = 'wbx-' + el.id, pad = Math.max(el.w, el.h) * 0.2;
      g.children.unshift(h('defs', {}, [h('clipPath', { id: eid }, [h('rect', { x: fmt(el.w * exitQ), y: fmt(-pad), width: fmt(el.w * (1 - exitQ) + pad), height: fmt(el.h + 2 * pad) })])]));
      var wrapE = h('g', { 'clip-path': 'url(#' + eid + ')' }, g.children.slice(1));
      g.children = [g.children[0], wrapE];
      hand = { x: el.w * exitQ, y: el.h * (0.15 + 0.7 * tri(exitQ * 3)) }; handTool = 'eraser';
    }
    var handOn = (reveal && drawing) || handTool;
    var handAbs = hand && handOn ? localToAbs(el, hand.x, hand.y, null) : null;
    if (handAbs && handTool) { handAbs.tool = handTool; }
    if (handAbs && hand.lift) { handAbs.lift = hand.lift; }
    var res = { node: g, hand: handAbs, drawing: drawing || exitQ >= 0, progress: p };
    if (cacheable) { prep.done = res; }
    return res;
  }

  // ── the hand (own artwork; tip at 0,0, tool axis along +x; rotated so the hand sits below-right) ──
  var SKIN_LINE = '#b5734f';
  function fingerPath(x0, y0, x1, y1, r) {
    var a = Math.atan2(y1 - y0, x1 - x0), nx = -Math.sin(a) * r, ny = Math.cos(a) * r;
    return 'M' + fmt(x0 + nx) + ' ' + fmt(y0 + ny) + ' L' + fmt(x1 + nx) + ' ' + fmt(y1 + ny) +
      ' A' + fmt(r) + ' ' + fmt(r) + ' 0 0 0 ' + fmt(x1 - nx) + ' ' + fmt(y1 - ny) + ' L' + fmt(x0 - nx) + ' ' + fmt(y0 - ny) +
      ' A' + fmt(r) + ' ' + fmt(r) + ' 0 0 0 ' + fmt(x0 + nx) + ' ' + fmt(y0 + ny) + ' Z';
  }
  function skin(d, extra) { var a = { d: d, fill: 'url(#wbh-skin)', stroke: SKIN_LINE, 'stroke-width': 2.4, 'stroke-linejoin': 'round' }; Object.keys(extra || {}).forEach(function (k) { a[k] = extra[k]; }); return h('path', a); }
  function toolArt(type, ink) {
    if (type === 'pen') {
      return [h('path', { d: 'M0 0 L34 -7 L34 7 Z', fill: '#c7ced8', stroke: '#5b6573', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }),
        h('path', { d: 'M0 0 L9 -2 L9 2 Z', fill: ink }),
        h('rect', { x: 32, y: -10, width: 300, height: 20, rx: 9, fill: '#1f2937' }),
        h('rect', { x: 36, y: -8, width: 290, height: 5, rx: 2.5, fill: '#4b5563', opacity: 0.7 }),
        h('rect', { x: 268, y: -11, width: 12, height: 22, fill: '#c7ced8' }),
        h('path', { d: 'M282 -11 L330 -11 L330 -16 L338 -16 L338 11 L282 11 Z', fill: '#374151' })];
    }
    if (type === 'chalk') {
      return [h('path', { d: 'M2 -9 L8 -12 L120 -12 Q126 -12 126 -6 L126 6 Q126 12 120 12 L8 12 L1 8 L-1 2 L1 -4 Z', fill: '#f7f6f0', stroke: '#cfcab8', 'stroke-width': 1.6 }),
        h('path', { d: 'M14 -6 L40 -6 M22 4 L58 4 M70 -5 L96 -5', stroke: '#e3dfd2', 'stroke-width': 2, 'stroke-linecap': 'round' })];
    }
    if (type === 'brush') {
      return [h('path', { d: 'M0 0 C10 -6 24 -11 40 -12 L40 12 C24 11 10 6 0 0 Z', fill: ink, stroke: '#1f2937', 'stroke-width': 1.2, opacity: 0.95 }),
        h('path', { d: 'M40 -13 L64 -11 L64 11 L40 13 Z', fill: '#c9cfd8', stroke: '#6b7280', 'stroke-width': 1.4 }),
        h('path', { d: 'M64 -10 C150 -14 250 -9 330 -6 L330 6 C250 9 150 14 64 10 Z', fill: 'url(#wbh-wood)', stroke: '#7a4a22', 'stroke-width': 1.6 })];
    }
    if (type === 'eraser') {
      return [h('rect', { x: -78, y: -6, width: 156, height: 20, rx: 4, fill: '#57534e' }),
        h('rect', { x: -82, y: -62, width: 164, height: 58, rx: 10, fill: '#2f6fb5', stroke: '#1e4f86', 'stroke-width': 2.5 }),
        h('rect', { x: -70, y: -52, width: 140, height: 14, rx: 7, fill: '#ffffff', opacity: 0.25 })];
    }
    // marker
    return [h('path', { d: 'M0 0 L26 -10 L26 10 Z', fill: '#2b2b2b' }),
      h('path', { d: 'M0 0 L10 -4 L10 4 Z', fill: ink }),
      h('rect', { x: 25, y: -13, width: 18, height: 26, rx: 3, fill: '#4b5563' }),
      h('rect', { x: 42, y: -17, width: 262, height: 34, rx: 11, fill: 'url(#wbh-barrel)', stroke: '#8a96a8', 'stroke-width': 2 }),
      h('rect', { x: 130, y: -17, width: 70, height: 34, fill: ink, opacity: 0.9 }),
      h('rect', { x: 140, y: -11, width: 50, height: 5, rx: 2.5, fill: '#ffffff', opacity: 0.35 }),
      h('rect', { x: 288, y: -18, width: 30, height: 36, rx: 8, fill: ink })];
  }
  function taperPath(x0, y0, r0, x1, y1, r1) {
    var a = Math.atan2(y1 - y0, x1 - x0), sx = -Math.sin(a), sy = Math.cos(a);
    return 'M' + fmt(x0 + sx * r0) + ' ' + fmt(y0 + sy * r0) + ' L' + fmt(x1 + sx * r1) + ' ' + fmt(y1 + sy * r1) +
      ' A' + fmt(r1) + ' ' + fmt(r1) + ' 0 0 0 ' + fmt(x1 - sx * r1) + ' ' + fmt(y1 - sy * r1) +
      ' L' + fmt(x0 - sx * r0) + ' ' + fmt(y0 - sy * r0) + ' A' + fmt(r0) + ' ' + fmt(r0) + ' 0 0 0 ' + fmt(x0 + sx * r0) + ' ' + fmt(y0 + sy * r0) + ' Z';
  }
  function nail(x, y, a, r) {
    var rx = r * 0.75, ry = r * 0.55;
    return h('ellipse', { cx: fmt(x), cy: fmt(y), rx: fmt(rx), ry: fmt(ry), transform: 'rotate(' + fmt(a * 180 / Math.PI) + ' ' + fmt(x) + ' ' + fmt(y) + ')',
      fill: '#fbe6d6', stroke: SKIN_LINE, 'stroke-width': 1.4, opacity: 0.95 });
  }
  function handArt(type, ink) {
    var tool = toolArt(type, ink);
    var sleeve = function (d) { return h('path', { d: d, fill: 'url(#wbh-sleeve)', stroke: '#1d283b', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }); };
    if (type === 'eraser') {
      // a hand gripping the eraser from above, the arm going up-right off the board
      return [h('g', { filter: 'url(#wbh-shadow)' }, [
        sleeve('M120 -110 C260 -110 600 60 1900 760 L1700 1080 C700 420 300 120 110 -20 Z'),
        tool[0], tool[1], tool[2],
        skin('M-76 -60 C-74 -118 10 -150 96 -138 C150 -128 172 -86 150 -52 C126 -20 40 -18 -40 -24 C-62 -28 -76 -40 -76 -60 Z'),
        skin(taperPath(-40, -78, 17, -64, -44, 14)), skin(taperPath(-6, -88, 17, -22, -50, 14)), skin(taperPath(30, -92, 16, 22, -54, 13)),
        skin(taperPath(64, -88, 15, 66, -54, 12)), skin(taperPath(120, -96, 18, 116, -40, 15))])];
    }
    var off = type === 'chalk' ? 48 : type === 'pen' ? 16 : type === 'brush' ? 30 : 0;
    var hand = h('g', off ? { transform: 'translate(' + off + ' 0)' } : {}, [
      // the arm runs far off the board (so it never ends inside the picture)
      sleeve('M292 -70 C520 -90 1200 120 2400 760 L2160 1160 C1100 560 520 270 280 150 Z'),
      h('path', { d: 'M300 -66 C336 -10 338 90 288 148', fill: 'none', stroke: '#c9d3e3', 'stroke-width': 9, 'stroke-linecap': 'round', opacity: 0.55 }),
      // fingers curled under the tool (behind the palm edge)
      skin(taperPath(214, 30, 19, 140, 38, 16)),
      skin(taperPath(226, 62, 18, 156, 70, 15)),
      skin(taperPath(232, 92, 16, 172, 100, 13)),
      // back of the hand
      skin('M128 -52 C150 -88 250 -98 300 -64 C340 -36 346 56 318 104 C292 146 214 156 168 128 C134 108 112 50 116 6 C118 -20 120 -38 128 -52 Z'),
      skin('M188 -70 C206 -60 214 -50 218 -38 M240 -76 C258 -64 266 -52 268 -40', { fill: 'none', 'stroke-width': 2, opacity: 0.5 }),
      skin('M250 40 C270 60 280 80 282 102', { fill: 'none', 'stroke-width': 2, opacity: 0.4 })
    ]);
    var front = h('g', off ? { transform: 'translate(' + off + ' 0)' } : {}, [
      // index finger along the top of the tool, thumb across the front
      skin(taperPath(232, -54, 21, 70, -24, 14)),
      nail(80, -28, Math.atan2(30, -162) + Math.PI, 13),
      skin('M150 -36 C140 -30 138 -22 142 -14', { fill: 'none', 'stroke-width': 1.8, opacity: 0.55 }),
      skin(taperPath(262, 70, 24, 104, 24, 15)),
      nail(114, 26, Math.atan2(46, 158), 13)
    ]);
    return [h('g', { filter: 'url(#wbh-shadow)' }, [hand].concat(tool).concat([front]))];
  }
  var HAND_ART = {};
  function handArtCached(type, ink) { var k = type + ink; if (!HAND_ART[k]) { HAND_ART[k] = handArt(type, ink); } return HAND_ART[k]; }
  /** hand skins: gradient id, outline, nail; robot = metal */
  var SKIN_LOOK = { light: null, medium: ['url(#wbh-skin-medium)', '#8a5534', '#ecc9ae'], dark: ['url(#wbh-skin-dark)', '#3f2416', '#c79c84'],
    robot: ['url(#wbh-skin-robot)', '#5b6573', '#cfd6df'] };
  function darker(hexc, k) {
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hexc || '');
    if (!m) { return '#1d283b'; }
    return '#' + [m[1], m[2], m[3]].map(function (x) { var v = Math.round(parseInt(x, 16) * (1 - k)); return (v < 16 ? '0' : '') + v.toString(16); }).join('');
  }
  function mapPaint(nodes, map) {
    return nodes.map(function walk(n) {
      var c = { tag: n.tag, attrs: {}, children: (n.children || []).map(walk) };
      Object.keys(n.attrs || {}).forEach(function (k) { var v = n.attrs[k]; c.attrs[k] = map[v] != null && (k === 'fill' || k === 'stroke' || k === 'filter') ? map[v] : v; });
      if (n.text != null) { c.text = n.text; }
      return c;
    });
  }
  /** the hand in a skin / sleeve (project.handStyle) and with the lifted shadow (cached) */
  function handArtStyled(type, ink, style, lifted) {
    var skinL = style && SKIN_LOOK[style.skin], sleeve = style && style.sleeve ? style.sleeve : (style && style.skin === 'robot' ? '#4b5563' : null);
    if (!skinL && !sleeve && !lifted) { return handArtCached(type, ink); }
    var key = type + ink + '|' + (style ? style.skin + sleeve : '') + '|' + (lifted ? 1 : 0);
    if (HAND_ART[key]) { return HAND_ART[key]; }
    var map = {};
    if (skinL) { map['url(#wbh-skin)'] = skinL[0]; map[SKIN_LINE] = skinL[1]; map['#fbe6d6'] = skinL[2]; }
    if (sleeve) { map['url(#wbh-sleeve)'] = sleeve; map['#1d283b'] = darker(sleeve, 0.45); }
    if (lifted) { map['url(#wbh-shadow)'] = 'url(#wbh-shadow-lift)'; }
    HAND_ART[key] = mapPaint(handArtCached(type, ink), map);
    return HAND_ART[key];
  }
  function handNode(type, ink, pt, S, angle, scale, style, lift) {
    var lf = clamp(+lift || 0, 0, 1);
    var k = S.h / 1080 * 0.62 * (scale || 1) * (1 + 0.07 * lf);   // about a fifth of the stage wide at handScale 1 (was 1.3: the hand covered half the board)
    var ang = angle == null ? (type === 'eraser' ? -4 + 8 * clamp(pt.x / S.w, 0, 1) : 26 + 14 * clamp(pt.x / S.w, -0.2, 1.4) - 8 * clamp(pt.y / S.h, -0.2, 1.4)) : angle;
    return h('g', { 'data-wb-hand': type, 'pointer-events': 'none', transform: 'translate(' + fmt(pt.x) + ' ' + fmt(pt.y) + ') rotate(' + fmt(ang) + ') scale(' + Math.round(k * 1000) / 1000 + ')' },
      handArtStyled(type, ink, style, lf > 0.35));
  }

  // ── hand choreography: enter, travel between elements, exit ──
  var ENTER_MS = 750, EXIT_MS = 700, IDLE_MS = 2600;
  function offscreen(S) { return { x: S.w * 1.12, y: S.h * 1.32 }; }
  /** per scene: [{id, start, end, p0, p1, tool}] of the elements the hand draws / erases (scene px, in time order) */
  function handTrack(project, entry, ctx) {
    ctx = ctxOf(ctx);
    var hit = ctx.track.get(entry);
    if (hit && hit.key === project.hand + project.board) { return hit.list; }
    var W = core(), S = W.sizeOf(project), board = boardOf(project, entry.scene), list = [];
    W.sceneElements(entry, S).forEach(function (el) {
      var prep = prepare(el, project, board, ctx), p0 = null, p1 = null;
      if (W.HAND_EFFECTS[el.effect] && !noHandDraw(el)) {
        if (prep.mode === 'parts' && prep.first) {
          p0 = localToAbs(el, prep.map.tx + prep.map.s * prep.first[0], prep.map.ty + prep.map.s * prep.first[1]);
          p1 = localToAbs(el, prep.map.tx + prep.map.s * prep.last[0], prep.map.ty + prep.map.s * prep.last[1]);
        } else if (prep.mode === 'text' && prep.lines && prep.lines.length) {
          var l0 = prep.lines[0], lN = prep.lines[prep.lines.length - 1], sz = el.size, n = prep.lines.length - 1;
          var lx0 = el.align === 'center' ? (el.w - l0.width) / 2 : el.align === 'right' ? el.w - l0.width : 0;
          var lxN = el.align === 'center' ? (el.w - lN.width) / 2 : el.align === 'right' ? el.w - lN.width : 0;
          p0 = localToAbs(el, lx0, sz * 0.65); p1 = localToAbs(el, lxN + lN.width, sz * 0.65 + n * sz * W.LINE_H);
        } else if (prep.mode === 'image') {
          p0 = localToAbs(el, 0, el.h * 0.15); p1 = localToAbs(el, el.w, el.h * 0.5);
        }
        if (el.effect === 'highlight-sweep' && p1) { p1 = localToAbs(el, el.w, el.h * 0.7); }
        if (p0 && el.drawMs > 0) { list.push({ id: el.id, start: el.startMs, end: el.endMs, p0: p0, p1: p1, tool: project.hand }); }
      }
      if (el.exit && el.exit.effect === 'erase') {
        list.push({ id: el.id, start: el.exit.start, end: el.exit.end, p0: localToAbs(el, 0, el.h * 0.15), p1: localToAbs(el, el.w, el.h * 0.5), tool: 'eraser' });
      }
      // emphasis marks (circle / underline / arrow-to) are drawn by the hand too
      (el.emphases || []).forEach(function (m, mi) {
        if (!m.mark) { return; }
        var g = markGeom(el, m, mi, S, ctx);
        if (!g || !g.strokes.length) { return; }
        var a = g.strokes[0][0], lastS = g.strokes[g.strokes.length - 1], b = lastS[lastS.length - 1];
        list.push({ id: el.id + '~m' + mi, start: m.start, end: m.end, p0: { x: a[0], y: a[1] }, p1: { x: b[0], y: b[1] }, tool: project.hand });
      });
    });
    list.sort(function (a, b) { return a.start - b.start; });
    ctx.track.set(entry, { key: project.hand + project.board, list: list });
    return list;
  }
  function travel(a, b, q, lift) {
    if (mo()) { return mo().travelArc(a, b, clamp(q, 0, 1), lift); }
    var e = easeInOut(q), x = a.x + (b.x - a.x) * e, y = a.y + (b.y - a.y) * e;
    return { x: x, y: y - Math.sin(Math.PI * e) * lift };
  }
  /** where the hand is between drawings at a time (scene px) — null when it is off-screen */
  function handIdleAt(track, t, S, opts) {
    if (!track.length) { return null; }
    var rest = opts && opts.rest && mo() ? mo().restPoint(S) : null;
    var off = offscreen(S), prev = null, next = null;
    for (var i = 0; i < track.length; i++) {
      if (track[i].start <= t && t < track[i].end) { return null; } // drawing: the element gives the point
      if (track[i].end <= t) { prev = track[i]; } else if (!next && track[i].start > t) { next = track[i]; }
    }
    var res = null, tool = (next || prev).tool;
    if (!prev && next) {
      if (t >= next.start - ENTER_MS) { res = travel(off, next.p0, (t - (next.start - ENTER_MS)) / ENTER_MS, 0); tool = next.tool; }
    } else if (prev && next) {
      var gap = next.start - prev.end;
      if (gap > IDLE_MS && rest) {
        // a long pause in the narration: the hand rests at the side of the board instead of leaving
        if (t - prev.end < EXIT_MS) { res = travel(prev.p1, rest, (t - prev.end) / EXIT_MS, 30); tool = prev.tool; }
        else if (t >= next.start - ENTER_MS) { res = travel(rest, next.p0, (t - (next.start - ENTER_MS)) / ENTER_MS, 30); tool = next.tool; }
        else { res = { x: rest.x, y: rest.y + Math.sin((t - prev.end) * 0.0021) * 3, lift: 0 }; tool = prev.tool; }
      } else if (gap > IDLE_MS) {
        if (t - prev.end < EXIT_MS) { res = travel(prev.p1, off, (t - prev.end) / EXIT_MS, 0); tool = prev.tool; }
        else if (t >= next.start - ENTER_MS) { res = travel(off, next.p0, (t - (next.start - ENTER_MS)) / ENTER_MS, 0); tool = next.tool; }
      } else {
        var dd = Math.sqrt(Math.pow(next.p0.x - prev.p1.x, 2) + Math.pow(next.p0.y - prev.p1.y, 2));
        res = travel(prev.p1, next.p0, gap > 0 ? (t - prev.end) / gap : 1, Math.min(60, dd * 0.12));
        tool = prev.tool === next.tool ? next.tool : (t - prev.end < gap / 2 ? prev.tool : next.tool);
      }
    } else if (prev && !next) {
      if (t - prev.end < EXIT_MS) { res = travel(prev.p1, off, (t - prev.end) / EXIT_MS, 0); tool = prev.tool; }
    }
    if (res) { res.tool = tool; }
    return res;
  }

  // ── motion: character poses, emphasis, marks the hand draws, new transitions (v3) ──
  function hasWalkIn(el) { return (el.motion || []).some(function (m) { return m.type === 'walk-in'; }); }
  /** elements the hand doesn't draw: they walk in already drawn, or glide in from the previous scene (morph) */
  function noHandDraw(el) { return !!(el.morphFrom || hasWalkIn(el)); }
  function marksCache(ctx) { if (!ctx.marks) { ctx.marks = idCache(); } return ctx.marks; }
  /** geometry of one emphasis mark of a laid element (cached per element object) */
  function markGeom(el, m, mi, S, ctx) {
    var M = mo();
    if (!M) { return null; }
    var c = marksCache(ctxOf(ctx)), list = c.get(el);
    if (!list) { list = []; c.set(el, list); }
    if (!list[mi]) { list[mi] = M.markGeometry(m.type, { x: el.x, y: el.y, w: el.w, h: el.h }, S, core().hashStr(el.id + '~' + mi)); }
    return list[mi];
  }
  /** one mark at a time: {node, pen (scene px) | null while it is being drawn} */
  function markNode(project, el, m, mi, lt, S, ctx) {
    var W = core(), g = markGeom(el, m, mi, S, ctx);
    if (!g || lt < m.start) { return null; }
    var q = clamp((lt - m.start) / Math.max(1, m.end - m.start), 0, 1), color = m.color || (project.palette && project.palette[1]) || '#e20074';
    var sw = Math.max(5, Math.min(S.w, S.h) * 0.0065), shown = q * g.len, acc = 0, pen = null;
    var grp = h('g', { 'data-wb-mark': el.id + ':' + m.type, fill: 'none', stroke: color, 'stroke-width': fmt(sw), 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none' });
    if (W.textureOf(project) === 'marker') { grp.attrs['stroke-opacity'] = 0.92; }
    g.strokes.forEach(function (pts) {
      var L = W.polyLength(pts), vis = clamp(shown - acc, 0, L);
      acc += L;
      if (vis <= 0) { return; }
      var pn = h('path', { d: W.pointsPath(pts) });
      if (vis < L) {
        var D = L * 1.002 + 0.5;
        pn.attrs['stroke-dasharray'] = fmt(D) + ' ' + fmt(D); pn.attrs['stroke-dashoffset'] = fmt(D - vis);
        var pp = W.pointAtLength(pts, vis); pen = { x: pp.x, y: pp.y };
      }
      grp.children.push(pn);
    });
    if (q < 1 && !pen) { var lastS = g.strokes[g.strokes.length - 1], lp = lastS[lastS.length - 1]; pen = { x: lp[0], y: lp[1] }; }
    return { node: grp, pen: q < 1 ? pen : null };
  }
  /** pose of an element at lt (null without motions / emphasis); the rig of its drawing is read once per prep */
  function poseFor(el, prep, lt, S, entry) {
    var M = mo();
    if (!M || ((!el.motions || !el.motions.length) && (!el.emphases || !el.emphases.length))) { return null; }
    if (prep._rig === undefined) { prep._rig = prep.content && el.kind === 'svg' ? M.partsInfo(prep.content) : null; }
    return M.poseAt(el, lt, prep._rig, { S: S, words: entry && entry.words });
  }
  /** the element node with its pose (copy-on-write: the cached node is never changed) */
  function posedNode(node, pose) {
    var M = mo(), n = node;
    if (Object.keys(pose.parts).length) { n = M.applyParts(n, pose.parts); }
    if (pose.glow > 0) {
      n = h('g', {}, [h('g', { filter: 'url(#wbm-glow)', opacity: r3(Math.min(1, pose.glow)), 'pointer-events': 'none', 'data-wb-glow': '1' }, [n]), n]);
    }
    if (pose.whole.length) { n = h('g', { transform: pose.whole.join(' ') }, [n]); }
    return n;
  }
  /** extra defs of every frame: skins, the lifted hand shadow, glow, page-turn shading */
  var MOTION_DEFS = null;
  function motionDefs() {
    if (MOTION_DEFS) { return MOTION_DEFS; }
    function grad(id, a, b) { return h('linearGradient', { id: id, x1: '0', y1: '0', x2: '0', y2: '1' }, [h('stop', { offset: '0%', 'stop-color': a }), h('stop', { offset: '100%', 'stop-color': b })]); }
    MOTION_DEFS = h('defs', {}, [
      grad('wbh-skin-medium', '#dcaa83', '#b97a52'), grad('wbh-skin-dark', '#8d5a3b', '#5e3a24'), grad('wbh-skin-robot', '#eef1f5', '#9aa5b4'),
      h('filter', { id: 'wbh-shadow-lift', x: '-40%', y: '-40%', width: '190%', height: '190%' }, [
        h('feGaussianBlur', { 'in': 'SourceAlpha', stdDeviation: '16', result: 'b' }),
        h('feOffset', { 'in': 'b', dx: '30', dy: '40', result: 'o' }),
        h('feColorMatrix', { 'in': 'o', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.2 0', result: 's' }),
        h('feMerge', {}, [h('feMergeNode', { 'in': 's' }), h('feMergeNode', { 'in': 'SourceGraphic' })])
      ]),
      h('filter', { id: 'wbm-glow', x: '-30%', y: '-30%', width: '160%', height: '160%' }, [
        h('feMorphology', { 'in': 'SourceAlpha', operator: 'dilate', radius: '6', result: 'd' }),
        h('feGaussianBlur', { 'in': 'd', stdDeviation: '14', result: 'b' }),
        h('feFlood', { 'flood-color': '#fde047', 'flood-opacity': '0.95', result: 'c' }),
        h('feComposite', { 'in': 'c', in2: 'b', operator: 'in' })
      ]),
      h('linearGradient', { id: 'wbt-fold', x1: '0', y1: '0', x2: '1', y2: '0' }, [h('stop', { offset: '0%', 'stop-color': '#cfd5dd' }), h('stop', { offset: '70%', 'stop-color': '#f4f6f8' }), h('stop', { offset: '100%', 'stop-color': '#e2e6eb' })]),
      h('linearGradient', { id: 'wbt-shade', x1: '0', y1: '0', x2: '1', y2: '0' }, [h('stop', { offset: '0%', 'stop-color': '#000000', 'stop-opacity': '0.28' }), h('stop', { offset: '100%', 'stop-color': '#000000', 'stop-opacity': '0' })]),
      h('linearGradient', { id: 'wbt-shade-l', x1: '1', y1: '0', x2: '0', y2: '0' }, [h('stop', { offset: '0%', 'stop-color': '#000000', 'stop-opacity': '0.25' }), h('stop', { offset: '100%', 'stop-color': '#000000', 'stop-opacity': '0' })])
    ]);
    return MOTION_DEFS;
  }
  function about(cx, cy, k) { return 'translate(' + fmt(cx) + ' ' + fmt(cy) + ') scale(' + r3(k) + ') translate(' + fmt(-cx) + ' ' + fmt(-cy) + ')'; }
  /**
   * the v3 scene transitions: morph (matching elements glide from their old box to the new one, the rest fades),
   * zoom-through, page-turn, slide-left. Pushes the layers onto the frame root.
   */
  function transitionV3(type, q, P) {
    var W = core(), S = P.S, root2 = P.root, prevG = P.prevG, curG = P.curG, e1 = easeInOut(q);
    if (type === 'zoom-through') {
      prevG = h('g', { transform: about(S.w / 2, S.h / 2, 1 + 2.4 * Math.pow(e1, 1.6)), opacity: r3(1 - clamp(q * 1.6 - 0.25, 0, 1)) }, [prevG]);
      curG = h('g', { transform: about(S.w / 2, S.h / 2, 0.55 + 0.45 * easeOutCubic(clamp((q - 0.2) / 0.8, 0, 1))), opacity: r3(clamp((q - 0.25) / 0.6, 0, 1)) }, [curG]);
      root2.children.push(curG, prevG);
    } else if (type === 'page-turn') {
      // the old page folds over from the right edge, its back shows, a shadow falls on the new page
      var sx = 1 - e1, edge = sx * S.w, fold = Math.min(S.w * 0.45 * (1 - sx), edge);
      root2.children.push(curG);
      if (sx > 0.002) {
        root2.children.push(h('g', { transform: 'scale(' + r3(sx) + ' 1)' }, [prevG]));
        root2.children.push(h('rect', { x: fmt(edge), y: 0, width: fmt(Math.min(S.w * 0.08, S.w - edge) + 1), height: S.h, fill: 'url(#wbt-shade)' }));
        if (fold > 1) { root2.children.push(h('rect', { x: fmt(edge - fold), y: 0, width: fmt(fold), height: S.h, fill: 'url(#wbt-fold)', opacity: 0.96 })); }
      }
    } else if (type === 'slide-left') {
      var off = (1 - easeOutCubic(q)) * S.w;
      root2.children.push(h('g', { transform: 'translate(' + fmt(-0.25 * easeOutCubic(q) * S.w) + ' 0)', opacity: r3(1 - 0.35 * q) }, [prevG]));
      root2.children.push(h('rect', { x: fmt(off - 44), y: 0, width: 44, height: S.h, fill: 'url(#wbt-shade-l)' }));
      root2.children.push(h('g', { transform: 'translate(' + fmt(off) + ' 0)' }, [curG]));
    } else if (type === 'morph') {
      var M = mo(), pairs = (P.entry && P.entry.morph) || {}, prevIds = {};
      Object.keys(pairs).forEach(function (k) { prevIds[pairs[k]] = 1; });
      var rest = renderScene(P.project, P.prevE, P.prevE.duration, P.ctx, { hand: false, skipIds: prevIds }, 'pm' + P.index + '-');
      root2.children.push(curG, h('g', { transform: P.pc, opacity: r3(1 - e1) }, [rest.group]));
      var layer = h('g', { transform: P.cc, 'data-wb-morph': '1' }), pEls = W.sceneElements(P.prevE, S), cEls = W.sceneElements(P.entry, S);
      var boardP = boardOf(P.project, P.prevE.scene), boardC = boardOf(P.project, P.entry.scene);
      cEls.forEach(function (c) {
        var pid = pairs[c.id];
        if (!pid || !M) { return; }
        var pe = pEls.filter(function (x) { return x.id === pid; })[0];
        if (!pe) { return; }
        var pr = renderElement(pe, prepare(pe, P.project, boardP, P.ctx), Math.max(P.prevE.duration, pe.endMs), P.project, S, {});
        var cr = renderElement(c, prepare(c, P.project, boardC, P.ctx), c.endMs + 1, P.project, S, {});
        var ba = { x: pe.x, y: pe.y, w: pe.w, h: pe.h }, bc = { x: c.x, y: c.y, w: c.w, h: c.h }, box = M.lerpBox(ba, bc, e1);
        var same = M.morphSame(pe, c);
        if (pr && !same) { layer.children.push(h('g', { transform: M.boxMap(ba, box), opacity: r3(1 - e1) }, [pr.node])); }
        if (cr) { layer.children.push(h('g', same ? { transform: M.boxMap(bc, box) } : { transform: M.boxMap(bc, box), opacity: r3(e1) }, [cr.node])); }
      });
      root2.children.push(layer);
    }
  }

  // ── sound effects (synthesised, whiteboard/sfx.js) ──
  /** stroke windows of a drawing (ms from its start) from the reveal sequence */
  function strokesOf(project, entry, el, ctx) {
    var prep = prepare(el, project, boardOf(project, entry.scene), ctx), out = [];
    if (prep.mode === 'parts' && prep.seq && prep.W > 0) {
      prep.seq.forEach(function (sg) {
        if (sg.t !== 'draw' || !(sg.w > 0)) { return; }
        var a = sg.a / prep.W * el.drawMs, b = (sg.a + sg.w) / prep.W * el.drawMs, last = out[out.length - 1];
        if (last && a - last[1] < 6) { last[1] = b; } else { out.push([a, b]); }
      });
    } else if (prep.mode === 'text' && prep.lines) {
      var tot = prep.lines.reduce(function (s, l) { return s + Math.max(1, l.text.length); }, 0), acc = 0;
      prep.lines.forEach(function (l) { var n = Math.max(1, l.text.length); out.push([acc / tot * el.drawMs, (acc + n) / tot * el.drawMs]); acc += n; });
    }
    return out;
  }
  function planOf(project, timeline, opts) {
    var W = core(), p = opts && opts.normalized ? project : W.normalize(project);
    var pl = timeline && timeline.scenes && timeline.scenes.length && timeline.scenes[0].elements ? timeline :
      W.plan(p, { narrationMs: opts && opts.narrationMs, narrationWords: opts && opts.narrationWords });
    return { p: p, pl: pl };
  }
  /** [{startMs, type, durationMs, gain, strokes?}] of a project (timeline = a plan, else it is planned here) */
  function sfxTrack(project, timeline, opts) {
    opts = opts || {};
    var M = mo();
    if (!M) { return []; }
    var W = core(), x = planOf(project, timeline, opts), S = W.sizeOf(x.p), ctx = opts.ctx || newCtx();
    return M.sfxTrack(x.p, x.pl, { elementsOf: function (entry) { return W.sceneElements(entry, S); }, strokesOf: function (entry, el) { return strokesOf(x.p, entry, el, ctx); } });
  }
  /** the sound effects of a project as one AudioBuffer (OfflineAudioContext); opts {sampleRate, volume} */
  function renderSfx(project, timeline, opts) {
    opts = opts || {};
    var L = sfxLib();
    if (!L) { return Promise.reject(new Error('The sound effects (whiteboard/sfx.js) are not loaded.')); }
    var x = planOf(project, timeline, opts), track = sfxTrack(x.p, x.pl, { normalized: true, ctx: opts.ctx });
    return L.render(track, x.pl.total, { sampleRate: opts.sampleRate || 44100, volume: opts.volume != null ? opts.volume : (x.p.sfx ? x.p.sfx.volume : 0.4), OfflineAudioContext: opts.OfflineAudioContext });
  }

  // ── captions ──
  function captionsOf(project, pl, ctx) {
    if (ctx.caps && ctx.caps.plan === pl) { return ctx.caps.cues; }
    var cues = core().captionCues(project, pl, null);
    ctx.caps = { plan: pl, cues: cues };
    return cues;
  }
  /** caption nodes at a time (screen space): bar | subtitle | karaoke */
  function captionNodes(project, pl, ms, ctx, style) {
    var W = core(), S = W.sizeOf(project), cues = captionsOf(project, pl, ctxOf(ctx)), cue = null;
    for (var i = 0; i < cues.length; i++) { if (cues[i].start <= ms && ms < cues[i].end) { cue = cues[i]; break; } }
    if (!cue) { return null; }
    style = style || (project.captions && project.captions.style) || 'bar';
    var fs = Math.round(Math.min(S.w, S.h) * 0.046), maxW = S.w * 0.82, lh = fs * 1.28;
    // lines of words (estimate with the sans width; nothing is cut — a long caption gets more lines)
    var lines = [], cur = [], cw = fs * W.CHAR_W.sans;
    cue.words.forEach(function (w) {
      var len = cur.reduce(function (s, x) { return s + x.word.length + 1; }, 0);
      if (cur.length && (len + w.word.length) * cw > maxW) { lines.push(cur); cur = []; }
      cur.push(w);
    });
    if (cur.length) { lines.push(cur); }
    var boxH = lines.length * lh + fs * 0.7, y0 = S.h - boxH - S.h * 0.045, g = h('g', { 'data-wb-captions': style, 'pointer-events': 'none' });
    if (style === 'bar') {
      g.children.push(h('rect', { x: 0, y: fmt(y0 - fs * 0.25), width: S.w, height: fmt(boxH + fs * 0.5), fill: '#111827', opacity: 0.78 }));
    }
    lines.forEach(function (ln, li) {
      var y = y0 + fs * 0.35 + (li + 0.8) * lh;
      var t = h('text', { x: fmt(S.w / 2), y: fmt(y), 'text-anchor': 'middle', 'font-family': W.FONTS.sans, 'font-size': fs, 'font-weight': '600',
        fill: '#ffffff', 'xml:space': 'preserve' });
      if (style !== 'bar') { t.attrs.stroke = '#111827'; t.attrs['stroke-width'] = fmt(fs * 0.16); t.attrs['paint-order'] = 'stroke'; t.attrs['stroke-linejoin'] = 'round'; }
      if (style === 'karaoke') {
        ln.forEach(function (w, k) {
          var on = w.start <= ms && ms < w.end, past = w.end <= ms;
          t.children.push({ tag: 'tspan', attrs: { fill: on ? '#ffd23f' : past ? '#ffffff' : '#cbd5e1' }, children: [], text: (k ? ' ' : '') + w.word });
        });
      } else { t.text = ln.map(function (w) { return w.word; }).join(' '); }
      g.children.push(t);
    });
    return g;
  }

  // ── scenes / frames ──
  function camTransform(cam, S, ox, oy) {
    if (!cam || (cam.zoom === 1 && Math.abs(cam.x - S.w / 2 - (ox || 0)) < 0.01 && Math.abs(cam.y - S.h / 2 - (oy || 0)) < 0.01 && !ox && !oy)) { return ''; }
    return 'translate(' + fmt(S.w / 2) + ' ' + fmt(S.h / 2) + ') scale(' + r3(cam.zoom) + ') translate(' + fmt(-(cam.x + (ox || 0))) + ' ' + fmt(-(cam.y + (oy || 0))) + ')';
  }
  /**
   * one scene at drawLocal (ms from its drawing start). opts.noBoard = no own background (board canvas), opts.offset = {x, y}.
   * A finished scene (opts.finished) is cached whole.
   */
  function renderScene(project, entry, drawLocal, ctx, opts, prefix) {
    ctx = ctxOf(ctx); opts = opts || {};
    var W = core(), S = W.sizeOf(project), board = boardOf(project, entry.scene);
    if (opts.finished && !opts.selected) {
      var dk = ctx.done.get(entry);
      if (dk && dk.prefix === prefix && dk.key === prepKey({}, project, board)) { return dk.res; }
    }
    var g = h('g', { 'data-wb-scene': entry.id }), hand = null, inkOfHand = board.style.ink, drawingId = null;
    if (!opts.noBoard) {
      var bk = prefix + '|' + board.name + board.style.bg, bn = ctx.board[bk];
      if (!bn) { bn = ctx.board[bk] = boardNodes(board, S.w, S.h, prefix); bn.defsNode = bn.defs.length ? h('defs', {}, bn.defs) : null; }
      if (bn.defsNode) { g.children.push(bn.defsNode); }
      bn.nodes.forEach(function (n) { g.children.push(n); });
    }
    if (opts.offset) { g.attrs.transform = 'translate(' + fmt(opts.offset.x) + ' ' + fmt(opts.offset.y) + ')'; }
    var els = W.sceneElements(entry, S), layer = g;
    if (W.textureOf(project) === 'chalk') {
      // chalk grain over the scene's drawing (one filter for the layer, in scene px)
      layer = h('g', { filter: 'url(#wb-chalk)' });
      g.children.push(layer);
    }
    var marks = [], markPen = null;
    els.forEach(function (el) {
      if (opts.skipIds && opts.skipIds[el.id]) { return; }
      var prep = prepare(el, project, board, ctx);
      var pose = poseFor(el, prep, drawLocal, S, entry);
      if (pose && pose.hidden) { return; }
      // walk-in / morphed elements come already drawn (the hand doesn't draw them)
      var lt = drawLocal;
      if (((pose && pose.forceDrawn) || el.morphFrom) && drawLocal >= 0) { lt = Math.max(drawLocal, el.endMs); }
      var r = renderElement(el, prep, lt, project, S, opts);
      if (!r) { return; }
      layer.children.push(pose && pose.active ? posedNode(r.node, pose) : r.node);
      if (r.hand && lt === drawLocal) { hand = r.hand; inkOfHand = prep.ink; drawingId = el.id; }
      (el.emphases || []).forEach(function (m, mi) {
        if (!m.mark) { return; }
        var mk = markNode(project, el, m, mi, drawLocal, S, ctx);
        if (!mk) { return; }
        marks.push(mk.node);
        if (mk.pen && !markPen) { markPen = mk.pen; }
      });
    });
    marks.forEach(function (n) { layer.children.push(n); });
    if (!hand && markPen) { hand = { x: markPen.x, y: markPen.y }; drawingId = null; inkOfHand = (project.palette && project.palette[1]) || inkOfHand; }
    // a small natural tremble while the pen is on the board
    if (hand && !hand.tool && mo()) { var tw = mo().tremble(drawLocal, S.h / 1080); hand = { x: hand.x + tw.x, y: hand.y + tw.y, lift: hand.lift }; }
    if (opts.selected) {
      els.forEach(function (el) {
        if (el.id !== opts.selected) { return; }
        g.children.push(h('rect', { 'data-wb-select': el.id, x: fmt(el.x - 6), y: fmt(el.y - 6), width: fmt(el.w + 12), height: fmt(el.h + 12), fill: 'none',
          stroke: '#e20074', 'stroke-width': 2, 'stroke-dasharray': '8 6', transform: el.rotate ? 'rotate(' + fmt(el.rotate) + ' ' + fmt(el.x + el.w / 2) + ' ' + fmt(el.y + el.h / 2) + ')' : '' }));
      });
    }
    var tool = hand && hand.tool ? hand.tool : null;
    if (!hand && project.hand && project.hand !== 'none' && opts.hand !== false) {
      var idle = handIdleAt(handTrack(project, entry, ctx), drawLocal, S, { rest: !!(project.handStyle && project.handStyle.rest) });
      if (idle) { hand = idle; tool = idle.tool; }
    }
    var res = { group: g, hand: hand, tool: tool, ink: inkOfHand, board: board, drawingId: drawingId, elements: els };
    if (opts.finished && !opts.selected) { ctx.done.set(entry, { prefix: prefix, key: prepKey({}, project, board), res: res }); }
    return res;
  }
  function locate(pl, ms) {
    var list = pl.scenes;
    if (!list.length) { return null; }
    var t = clamp(ms, 0, pl.total);
    for (var i = 0; i < list.length; i++) { if (t < list[i].end || i === list.length - 1) { return { index: i, entry: list[i], local: t - list[i].start }; } }
    return null;
  }
  function handOf(project, hand, tool, ink, S) {
    var type = tool || project.hand;
    if (!hand || !project.hand || project.hand === 'none') { return null; }
    if (type === 'none') { type = 'marker'; }
    return handNode(type, ink || '#1f2937', hand, S, null, project.handScale, project.handStyle, hand.lift);
  }
  /** a frame as nodes: {svg, hand, sceneIndex, sceneId, drawingId, transition, camera, elements} */
  function buildFrame(project, pl, ms, ctx, opts) {
    opts = opts || {}; ctx = ctxOf(ctx);
    var W = core(), S = W.sizeOf(project), loc = locate(pl, ms);
    var root = h('svg', { xmlns: NS, viewBox: '0 0 ' + S.w + ' ' + S.h, width: opts.width || S.w, height: opts.height || S.h,
      // the page's own font rule (shared/ui-font.js) leaves elements with an inline font-family alone
      style: 'font-family: ' + W.FONTS.sans.replace(/"/g, "'") });
    if (!loc) { return { svg: root, hand: null, sceneIndex: -1 }; }
    root.children.push(sharedDefs());
    root.children.push(motionDefs());
    var e = loc.entry, hand = null, ink = null, tool = null, tr = null, cur, cam = null;
    var showCaps = opts.captions != null ? opts.captions : !!(project.captions && project.captions.on);
    if (project.canvas === 'board' && pl.canvas === 'board') {
      var bb = W.boardBounds(project), bkey = 'board|' + project.board, bnodes = ctx.board[bkey];
      if (!bnodes) { bnodes = ctx.board[bkey] = boardNodes(boardOf(project, null), bb.w, bb.h, 'bd-', bb.x, bb.y); bnodes.defsNode = bnodes.defs.length ? h('defs', {}, bnodes.defs) : null; }
      var camG = h('g', { 'data-wb-camera': 'board' });
      if (bnodes.defsNode) { camG.children.push(bnodes.defsNode); }
      bnodes.nodes.forEach(function (n) { camG.children.push(n); });
      for (var i = 0; i < loc.index; i++) {
        var ent = pl.scenes[i];
        camG.children.push(renderScene(project, ent, ent.duration, ctx, { noBoard: true, offset: ent.pos, finished: true, hand: false }, 'b' + i + '-').group);
      }
      var local = loc.local - e.transitionMs;
      cur = renderScene(project, e, local, ctx, { noBoard: true, offset: e.pos, lengthOf: opts.lengthOf, pointAt: opts.pointAt, selected: opts.selected }, 'b' + loc.index + '-');
      camG.children.push(cur.group);
      var camCur = W.cameraAt(project, e, Math.max(0, local)), gx = e.pos.x + camCur.x, gy = e.pos.y + camCur.y, z = camCur.zoom;
      if (loc.index > 0 && e.transitionMs > 0 && loc.local < e.transitionMs) {
        var q = clamp(loc.local / e.transitionMs, 0, 1), pe = pl.scenes[loc.index - 1], cp = W.cameraAt(project, pe, pe.duration), qe = easeInOut(q);
        var bcv = mo() ? mo().boardCurve({ x: pe.pos.x + cp.x, y: pe.pos.y + cp.y, zoom: cp.zoom }, { x: gx, y: gy, zoom: z }, q) : null;
        if (bcv) { gx = bcv.x; gy = bcv.y; z = bcv.zoom; } else {
          gx = (pe.pos.x + cp.x) + (gx - (pe.pos.x + cp.x)) * qe; gy = (pe.pos.y + cp.y) + (gy - (pe.pos.y + cp.y)) * qe;
          z = (cp.zoom + (z - cp.zoom) * qe) * (1 - 0.22 * Math.sin(Math.PI * q));
        }
        tr = { type: 'pan', q: q };
      }
      cam = { zoom: z, x: gx, y: gy };
      camG.attrs.transform = 'translate(' + fmt(S.w / 2) + ' ' + fmt(S.h / 2) + ') scale(' + r3(z) + ') translate(' + fmt(-gx) + ' ' + fmt(-gy) + ')';
      if (cur.hand) { hand = { x: cur.hand.x + e.pos.x, y: cur.hand.y + e.pos.y, lift: cur.hand.lift }; tool = cur.tool; ink = cur.ink; }
      var hn = handOf(project, hand, tool, ink, S);
      if (hn) { camG.children.push(hn); } else { hand = null; }
      root.children.push(camG);
    } else if (loc.index > 0 && e.transitionMs > 0 && loc.local < e.transitionMs) {
      var q2 = clamp(loc.local / e.transitionMs, 0, 1), prevE = pl.scenes[loc.index - 1];
      var prev = renderScene(project, prevE, prevE.duration, ctx, { finished: true, hand: false }, 'p' + loc.index + '-');
      var lin = loc.local - e.transitionMs;
      cur = renderScene(project, e, lin, ctx, {}, 's' + loc.index + '-');
      tr = { type: e.scene.transition, q: q2 };
      var type = e.scene.transition, pc = camTransform(W.cameraAt(project, prevE, prevE.duration), S), cc = camTransform(W.cameraAt(project, e, 0), S);
      var prevG = h('g', { transform: pc }, [prev.group]), curG = h('g', { transform: cc }, [cur.group]);
      if (type === 'morph' || type === 'zoom-through' || type === 'page-turn' || type === 'slide-left') {
        transitionV3(type, q2, { S: S, root: root, prevG: prevG, curG: curG, project: project, entry: e, prevE: prevE, ctx: ctx, pc: pc, cc: cc, index: loc.index });
      } else if (type === 'fade') {
        curG.attrs.opacity = fmt(q2);
        root.children.push(prevG, curG);
        if (cur.hand) { hand = cur.hand; tool = cur.tool; ink = cur.ink; }
      } else if (type === 'pan') {
        var eq = easeOutCubic(q2);
        prevG = h('g', { transform: 'translate(' + fmt(-eq * S.w) + ' 0)' }, [prevG]);
        curG = h('g', { transform: 'translate(' + fmt((1 - eq) * S.w) + ' 0)' }, [curG]);
        root.children.push(prevG, curG);
      } else if (type === 'wipe') {
        root.children.push(h('defs', {}, [h('clipPath', { id: 'wbt-wipe' }, [h('rect', { x: 0, y: 0, width: fmt(q2 * S.w), height: S.h })])]));
        curG.attrs['clip-path'] = 'url(#wbt-wipe)';
        root.children.push(prevG, curG);
      } else {
        root.children.push(h('defs', {}, [h('clipPath', { id: 'wbt-erase' }, [h('rect', { x: fmt(q2 * S.w), y: 0, width: fmt((1 - q2) * S.w + 1), height: S.h })])]));
        prevG.attrs['clip-path'] = 'url(#wbt-erase)';
        root.children.push(curG, prevG);
        hand = { x: q2 * S.w, y: S.h * (0.2 + 0.6 * tri(q2 * 4)) }; ink = prev.ink; tool = 'eraser';
      }
      cam = W.cameraAt(project, e, 0);
      var hn2 = handOf(project, hand, tool, ink, S);
      if (hn2) { (type === 'erase' ? root : curG).children.push(hn2); } else { hand = null; }
    } else {
      var lt = loc.local - e.transitionMs;
      cur = renderScene(project, e, lt, ctx, opts, 's' + loc.index + '-');
      cam = W.cameraAt(project, e, lt);
      var sg = h('g', { 'data-wb-camera': e.scene.camera || 'static', transform: camTransform(cam, S) }, [cur.group]);
      hand = cur.hand; ink = cur.ink; tool = cur.tool;
      var hn3 = handOf(project, hand, tool, ink, S);
      if (hn3) { sg.children.push(hn3); } else { hand = null; }
      root.children.push(sg);
    }
    if (showCaps) {
      var cn = captionNodes(project, pl, clamp(ms, 0, pl.total), ctx, opts.captionStyle);
      if (cn) { root.children.push(cn); }
    }
    return { svg: root, hand: hand, tool: hand ? (tool || project.hand) : null, sceneIndex: loc.index, sceneId: e.id, drawingId: cur && cur.drawingId, transition: tr,
      camera: cam, elements: cur ? cur.elements : [] };
  }

  /** a standalone SVG string of one frame (no DOM needed; path lengths from the core's geometry unless given) */
  function frameSvg(project, ms, opts) {
    opts = opts || {};
    var W = core(), p = opts.normalized ? project : W.normalize(project);
    var pl = opts.plan || W.plan(p, { narrationMs: opts.narrationMs, narrationWords: opts.narrationWords });
    var fr = buildFrame(p, pl, ms, opts.ctx || newCtx(), { lengthOf: opts.lengthOf, width: opts.width, height: opts.height, captions: opts.captions, captionStyle: opts.captionStyle });
    return '<?xml version="1.0" encoding="UTF-8"?>' + W.toXml(fr.svg);
  }

  // ── DOM patching (subtrees whose node object didn't change are skipped) ──
  function createDom(doc, v, reg) {
    if (v.tag === '#text') { return doc.createTextNode ? doc.createTextNode(v.text || '') : null; }
    var el = doc.createElementNS(NS, v.tag);
    el.__wbTag = v.tag; el.__wbA = {};
    if (reg) { reg.dirty = true; }
    updateDom(doc, el, v, reg);
    return el;
  }
  function updateDom(doc, el, v, reg) {
    if (el.__wbV === v) { return; }
    var prev = el.__wbA || {}, next = v.attrs || {};
    Object.keys(prev).forEach(function (k) { if (next[k] == null || next[k] === '') { el.removeAttribute(k); } });
    Object.keys(next).forEach(function (k) {
      var val = next[k];
      if (val == null || val === '' || k === 'xmlns') { return; }
      val = String(val);
      if (prev[k] !== val) { el.setAttribute(k, val); if (k === 'data-wb-part' && reg) { reg.dirty = true; } }
    });
    el.__wbA = {};
    Object.keys(next).forEach(function (k) { if (next[k] != null && next[k] !== '') { el.__wbA[k] = String(next[k]); } });
    el.__wbV = v;
    if (v.text != null && !(v.children && v.children.length)) {
      if (el.textContent !== v.text) { el.textContent = v.text; }
      return;
    }
    var kids = v.children || [], dom = el.childNodes ? Array.prototype.slice.call(el.childNodes) : [];
    kids.forEach(function (kv, i) {
      var d = dom[i];
      if (d && kv.tag === '#text' && d.nodeType === 3) { if (d.nodeValue !== kv.text) { d.nodeValue = kv.text; } return; }
      if (d && d.__wbTag === kv.tag) { updateDom(doc, d, kv, reg); return; }
      var n = createDom(doc, kv, reg);
      if (!n) { return; }
      if (d) { el.replaceChild ? el.replaceChild(n, d) : (el.insertBefore(n, d), el.removeChild(d)); } else { el.appendChild(n); }
    });
    var now = el.childNodes ? Array.prototype.slice.call(el.childNodes) : [];
    for (var j = now.length - 1; j >= kids.length; j--) { el.removeChild(now[j]); }
  }
  function collectParts(el, map) {
    if (!el || el.nodeType !== 1) { return; }
    var k = el.__wbA && el.__wbA['data-wb-part'];
    if (k) { map[k] = el; }
    var kids = el.childNodes ? Array.prototype.slice.call(el.childNodes) : [];
    kids.forEach(function (c) { collectParts(c, map); });
  }

  // ── the hand-stroke font: loaded by the page, else injected once from the extension's own files ──
  var fontWaiters = [];
  var fontReady = null;
  function ensureHandFont() {
    if (fontReady) { return fontReady; }
    var W = core();
    if (!W || W.hasHandFont()) { fontReady = Promise.resolve(true); return fontReady; }
    var doc = root && root.document;
    if (!doc || !doc.createElement || !doc.head) { fontReady = Promise.resolve(false); return fontReady; }
    fontReady = new Promise(function (resolve) {
      var cs = doc.currentScript || null, base = cs && cs.src ? cs.src : '';
      var s = doc.createElement('script');
      s.src = base ? base.replace(/whiteboard\/engine\.js(\?.*)?$/, 'shared/whiteboard-hand-font.js') : '../shared/whiteboard-hand-font.js';
      s.onload = function () { if (root.SNEWhiteboardHandFont) { W.setHandFont(root.SNEWhiteboardHandFont); } resolve(W.hasHandFont()); fontWaiters.slice().forEach(function (f) { try { f(); } catch (_) { /* player gone */ } }); };
      s.onerror = function () { resolve(false); };
      doc.head.appendChild(s);
    });
    return fontReady;
  }
  if (root && root.document && root.document.currentScript) { ensureHandFont(); }

  // ── player ──
  function createPlayer(container, project, opts) {
    opts = opts || {};
    var W = core();
    var doc = opts.document || (container && container.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    var win = opts.window || (typeof window !== 'undefined' ? window : null);
    var now = opts.now || function () { return win && win.performance ? win.performance.now() : Date.now(); };
    var raf = opts.raf || function (f) { return win && win.requestAnimationFrame ? win.requestAnimationFrame(f) : setTimeout(function () { f(now()); }, 16); };
    var caf = opts.caf || function (id) { if (win && win.cancelAnimationFrame) { win.cancelAnimationFrame(id); } else { clearTimeout(id); } };
    var st = { p: null, plan: null, t: 0, playing: false, raf: null, last: 0, ls: {}, ctx: newCtx(), lengths: {}, parts: {},
      selected: null, scene: -1, narration: opts.narrationMs || null, words: opts.narrationWords || null, drag: null, destroyed: false,
      reg: { dirty: true }, frameMs: 0, sfx: { gen: 0, plan: null, buf: null, src: null, ac: null, own: false } };
    var svg = doc.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'sne-wb-stage');
    svg.__wbTag = 'svg'; svg.__wbA = {};
    if (container) { container.appendChild(svg); }

    function emit(ev, data) { (st.ls[ev] || []).slice().forEach(function (f) { try { f(data); } catch (_) { /* listener errors don't stop playback */ } }); }
    function lengthOf(key) { return st.lengths[key] || null; }
    function pointAt(key, frac) {
      var n = st.parts[key], L = st.lengths[key];
      if (!n || !L || typeof n.getPointAtLength !== 'function') { return null; }
      try { var pt = n.getPointAtLength(frac * L); return pt && isFinite(pt.x) ? { x: pt.x, y: pt.y } : null; } catch (_) { return null; }
    }
    function measure() {
      var added = false;
      Object.keys(st.parts).forEach(function (k) {
        if (st.lengths[k] != null) { return; }
        var n = st.parts[k];
        if (n && typeof n.getTotalLength === 'function') {
          try { var L = n.getTotalLength(); if (L > 0 && isFinite(L)) { st.lengths[k] = L; added = true; } else { st.lengths[k] = 0; } } catch (_) { st.lengths[k] = 0; }
        } else { st.lengths[k] = 0; }
      });
      return added;
    }
    var lastFrame = null;
    function draw(ms) {
      var fr = buildFrame(st.p, st.plan, ms, st.ctx, { lengthOf: lengthOf, pointAt: pointAt, selected: opts.interactive ? st.selected : null });
      fr.svg.attrs.width = ''; fr.svg.attrs.height = '';
      fr.svg.attrs['class'] = 'sne-wb-stage';
      st.reg.dirty = false;
      updateDom(doc, svg, fr.svg, st.reg);
      if (st.reg.dirty) { st.parts = {}; collectParts(svg, st.parts); }
      return fr;
    }
    function renderAt(ms) {
      if (st.destroyed) { return null; }
      var t0 = now();
      st.t = clamp(+ms || 0, 0, st.plan.total);
      var fr = draw(st.t);
      if (st.reg.dirty && measure()) { dropDone(); fr = draw(st.t); }
      lastFrame = fr;
      st.frameMs = now() - t0;
      if (fr.sceneIndex !== st.scene) { st.scene = fr.sceneIndex; emit('scene', { index: fr.sceneIndex, id: fr.sceneId }); }
      return fr;
    }
    /** measured lengths changed: finished nodes built with estimated lengths are rebuilt */
    function dropDone() { st.ctx.done = idCache(); st.ctx.prep = idCache(); }
    function replan() {
      st.plan = W.plan(st.p, { narrationMs: st.narration, narrationWords: st.words }); st.ctx = newCtx();
      if (st.sfx) { st.sfx.buf = null; st.sfx.plan = null; if (st.playing) { sfxStart(); } }
    }
    function setProject(p) {
      st.p = W.normalize(p); replan(); st.lengths = {}; st.reg.dirty = true;
      if (st.t > st.plan.total) { st.t = st.plan.total; }
      renderAt(st.t);
    }
    // ── live sound effects (project.sfx.on): one synthesised buffer per plan, started at the play position ──
    function sfxOn() { return !!(st.p && st.p.sfx && st.p.sfx.on) && opts.sfx !== false; }
    function sfxAudio() {
      if (st.sfx.ac) { return st.sfx.ac; }
      if (opts.audioContext) { st.sfx.ac = opts.audioContext; return st.sfx.ac; }
      var AC = win && (win.AudioContext || win.webkitAudioContext);
      if (!AC) { return null; }
      try { st.sfx.ac = new AC(); st.sfx.own = true; } catch (_) { st.sfx.ac = null; }
      return st.sfx.ac;
    }
    function sfxStop() {
      st.sfx.gen++;
      if (st.sfx.src) { try { st.sfx.src.stop(); } catch (_) { /* not started */ } try { st.sfx.src.disconnect(); } catch (_) { /* gone */ } st.sfx.src = null; }
    }
    function sfxStart() {
      sfxStop();
      if (!sfxOn() || !st.playing) { return; }
      var ac = sfxAudio();
      if (!ac) { return; }
      var gen = st.sfx.gen, plan = st.plan;
      var get = st.sfx.plan === plan && st.sfx.buf ? Promise.resolve(st.sfx.buf) :
        renderSfx(st.p, plan, { normalized: true, sampleRate: ac.sampleRate || 44100 }).then(function (b) { if (st.plan === plan) { st.sfx.plan = plan; st.sfx.buf = b; } return b; });
      get.then(function (buf) {
        if (gen !== st.sfx.gen || !st.playing || st.destroyed || !buf) { return; }
        if (ac.state === 'suspended' && ac.resume) { ac.resume(); }
        var off = st.t / 1000;
        if (off >= buf.duration) { return; }
        var src = ac.createBufferSource();
        src.buffer = buf; src.connect(ac.destination); src.start(0, off);
        st.sfx.src = src;
      }).catch(function () { /* no sound effects, the picture still plays */ });
    }
    function tick() {
      if (!st.playing) { return; }
      var n = now(), dt = n - st.last; st.last = n;
      var t = st.t + dt;
      if (t >= st.plan.total) {
        renderAt(st.plan.total); emit('time', st.t);
        st.playing = false; st.raf = null; sfxStop(); emit('end', st.t); return;
      }
      renderAt(t); emit('time', st.t);
      st.raf = raf(tick);
    }
    function play() {
      if (st.playing || st.destroyed) { return; }
      if (st.t >= st.plan.total) { st.t = 0; }
      st.playing = true; st.last = now(); st.raf = raf(tick);
      sfxStart();
    }
    function pause() { st.playing = false; if (st.raf != null) { caf(st.raf); st.raf = null; } sfxStop(); }

    // interactive: select + drag
    function svgScale() {
      var r = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null, S = W.sizeOf(st.p);
      return r && r.width ? S.w / r.width : 1;
    }
    function idOf(target) {
      var n = target;
      while (n && n !== svg) { var id = n.getAttribute && n.getAttribute('data-wb-id'); if (id) { return id; } n = n.parentNode; }
      return null;
    }
    function findEl(id) {
      var hit = null;
      st.p.scenes.forEach(function (s) { s.elements.forEach(function (e) { if (e.id === id) { hit = e; } }); });
      return hit;
    }
    /** the timed copy in the plan (what is drawn) — moved along while dragging */
    function findPlanned(id) {
      var hit = null;
      st.plan.scenes.forEach(function (s) { s.elements.forEach(function (e) { if (e.id === id) { hit = { el: e, entry: s }; } }); });
      return hit;
    }
    function shown(id) { return (lastFrame && lastFrame.elements || []).filter(function (e) { return e.id === id; })[0]; }
    function onDown(e) {
      var id = idOf(e.target);
      st.selected = id;
      emit('select', id);
      if (id) {
        var el = findEl(id), s = shown(id) || el;
        if (el && el.x == null) { el.x = s.x; el.y = s.y; }
        st.drag = { id: id, sx: e.clientX, sy: e.clientY, x: el.x, y: el.y, points: el.points ? el.points.map(function (p) { return p.slice(); }) : null, moved: false, k: svgScale() };
        if (svg.setPointerCapture && e.pointerId != null) { try { svg.setPointerCapture(e.pointerId); } catch (_) { /* not capturable */ } }
        if (e.preventDefault) { e.preventDefault(); }
      }
      renderAt(st.t);
    }
    function onMove(e) {
      var d = st.drag;
      if (!d) { return; }
      var dx = (e.clientX - d.sx) * d.k, dy = (e.clientY - d.sy) * d.k;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) < 2) { return; }
      d.moved = true;
      var el = findEl(d.id);
      if (!el) { return; }
      el.x = Math.round(d.x + dx); el.y = Math.round(d.y + dy);
      if (d.points) { el.points = d.points.map(function (p) { return [Math.round(p[0] + dx), Math.round(p[1] + dy)]; }); }
      var pp = findPlanned(d.id);
      if (pp) {
        pp.el.x = el.x; pp.el.y = el.y; if (el.points) { pp.el.points = el.points.map(function (p) { return p.slice(); }); }
        pp.entry._laidFor = null; st.ctx.done = idCache(); st.ctx.track = idCache();
      }
      renderAt(st.t);
    }
    function onUp() {
      var d = st.drag; st.drag = null;
      if (d && d.moved) { var el = findEl(d.id); if (el) { emit('change', { id: el.id, x: el.x, y: el.y, points: el.points || null }); } }
    }
    if (opts.interactive && svg.addEventListener) {
      svg.addEventListener('pointerdown', onDown);
      svg.addEventListener('pointermove', onMove);
      svg.addEventListener('pointerup', onUp);
      svg.addEventListener('pointercancel', onUp);
    }
    function onFont() { if (!st.destroyed) { setProject(st.p); } }
    fontWaiters.push(onFont);

    setProject(project);
    return {
      setProject: setProject,
      /** spoken lengths {sceneId: ms} and (optional) real word boundaries {sceneId: [{word, start, end}]} */
      setNarration: function (map, words) {
        st.narration = map || null; if (words !== undefined) { st.words = words || null; }
        replan(); renderAt(Math.min(st.t, st.plan.total));
      },
      play: play, pause: pause,
      toggle: function () { if (st.playing) { pause(); } else { play(); } },
      seek: function (ms) { renderAt(ms); emit('time', st.t); if (st.playing) { sfxStart(); } },
      time: function () { return st.t; },
      duration: function () { return st.plan.total; },
      isPlaying: function () { return st.playing; },
      on: function (ev, fn) { (st.ls[ev] = st.ls[ev] || []).push(fn); return function () { st.ls[ev] = (st.ls[ev] || []).filter(function (f) { return f !== fn; }); }; },
      renderAt: renderAt,
      svgAt: function (ms, o) {
        o = o || {};
        var fr = buildFrame(st.p, st.plan, clamp(+ms || 0, 0, st.plan.total), st.ctx, { lengthOf: lengthOf, captions: o.captions, captionStyle: o.captionStyle });
        return '<?xml version="1.0" encoding="UTF-8"?>' + W.toXml(fr.svg);
      },
      frameAt: function (ms) { return buildFrame(st.p, st.plan, clamp(+ms || 0, 0, st.plan.total), st.ctx, { lengthOf: lengthOf }); },
      timeline: function () { return W.projectTimeline(st.p, { narrationMs: st.narration, narrationWords: st.words }); },
      plan: function () { return st.plan; },
      project: function () { return st.p; },
      captions: function () { return W.captionCues(st.p, st.plan, null); },
      /** the sound-effect track of the current plan [{startMs, type, durationMs, gain}] */
      sfxTrack: function () { return sfxTrack(st.p, st.plan, { normalized: true }); },
      toSrt: function () { return W.toSrt(st.p, st.plan, null); },
      toVtt: function () { return W.toVtt(st.p, st.plan, null); },
      select: function (id) { st.selected = id || null; renderAt(st.t); },
      selected: function () { return st.selected; },
      /** how long the last frame took to build + patch (ms) */
      frameTime: function () { return st.frameMs; },
      /** render every scene once at its end so all stroke lengths are measured (exports use them) */
      measureAll: function () {
        var keep = st.t;
        st.plan.scenes.forEach(function (s) { renderAt(s.drawStart + Math.max(0, s.duration - 1)); });
        renderAt(keep);
        return Object.keys(st.lengths).length;
      },
      element: function () { return svg; },
      destroy: function () {
        pause(); st.destroyed = true;
        if (st.sfx.own && st.sfx.ac && st.sfx.ac.close) { try { st.sfx.ac.close(); } catch (_) { /* closed */ } }
        fontWaiters = fontWaiters.filter(function (f) { return f !== onFont; });
        if (svg.removeEventListener) { ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'].forEach(function (t, i) { svg.removeEventListener(t, [onDown, onMove, onUp, onUp][i]); }); }
        if (svg.parentNode) { svg.parentNode.removeChild(svg); }
        st.ls = {};
      }
    };
  }

  // ── exports (browser) ──
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, Math.max(0, ms)); }); }
  function loadSvgImage(svgText) {
    return new Promise(function (resolve, reject) {
      var url = null, blob;
      try { blob = new Blob([svgText], { type: 'image/svg+xml' }); url = URL.createObjectURL(blob); } catch (_) { url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgText); }
      var im = new Image();
      im.onload = function () {
        var done = function () { resolve({ img: im, release: function () { if (url && url.indexOf('blob:') === 0) { URL.revokeObjectURL(url); } } }); };
        if (im.decode) { im.decode().then(done, done); } else { done(); }
      };
      im.onerror = function () { if (url && url.indexOf('blob:') === 0) { URL.revokeObjectURL(url); } reject(new Error('A frame could not be drawn.')); };
      im.src = url;
    });
  }
  function hiddenPlayer(project, opts) {
    var div = document.createElement('div');
    div.setAttribute('aria-hidden', 'true');
    div.style.cssText = 'position:fixed;left:-20000px;top:0;width:640px;height:360px;visibility:hidden;pointer-events:none';
    document.body.appendChild(div);
    var pl = createPlayer(div, project, { narrationMs: opts && opts.narrationMs, narrationWords: opts && opts.narrationWords });
    try { pl.measureAll(); } catch (_) { /* lengths stay estimates */ }
    return { player: pl, done: function () { pl.destroy(); if (div.parentNode) { div.parentNode.removeChild(div); } } };
  }
  var LINES = { 720: 1, 1080: 1, 1440: 1, 2160: 1 };
  /**
   * output size: width 720 / 1080 / 1440 / 2160 = that many lines on the short side (720p … 4K, even numbers);
   * any other number = the pixel width; nothing = the project size.
   */
  function outSize(project, width, maxW) {
    var S = core().sizeOf(core().normalize(project)), w;
    if (LINES[+width]) { var k = +width / Math.min(S.w, S.h); w = S.w * k; }
    else { w = +width || S.w; }
    w = Math.round(clamp(w, 64, maxW || 3840));
    var hh = Math.round(S.h * w / S.w);
    return { w: w - (w % 2), h: hh - (hh % 2), S: S };
  }
  /** a supported recorder type: opts format 'mp4' prefers MP4, 'auto' takes MP4 when there is one, else WebM first */
  function pickMime(pref, format) {
    var webm = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    var mp4 = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4'];
    var list = [pref].concat(format === 'mp4' || format === 'auto' ? mp4.concat(webm) : webm.concat(mp4)).filter(Boolean);
    if (typeof MediaRecorder === 'undefined') { return ''; }
    for (var i = 0; i < list.length; i++) { try { if (MediaRecorder.isTypeSupported(list[i])) { return list[i]; } } catch (_) { /* try the next */ } }
    return '';
  }
  /** recorder types in order of preference that the browser lists (format 'mp4' / 'auto' put MP4 first) */
  function mimeCandidates(pref, format) {
    var list = [pref].concat(format === 'mp4' || format === 'auto' ?
      ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'] :
      ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4']).filter(Boolean);
    var seen = {};
    return list.filter(function (m) {
      if (seen[m]) { return false; }
      seen[m] = 1;
      try { return MediaRecorder.isTypeSupported(m); } catch (_) { return false; }
    });
  }
  function abortErr() { var e = new Error('Export stopped.'); e.name = 'AbortError'; return e; }
  function bitrateFor(size, fps) { return Math.round(clamp(size.w * size.h * (fps || 30) * 0.12, 2e6, 4e7)); }

  /**
   * frame-accurate video: every frame is drawn from its own SVG, the recorder is paced in real time.
   * opts: {width (720|1080|1440|2160 = lines, else px), fps, bitrate, format 'webm'|'mp4'|'auto', mime, captions (burn in),
   *        captionStyle, audio: [{buffer, startMs}], signal, onProgress(f, {frame, frames, elapsedMs, etaMs})}
   */
  function exportVideo(project, opts) {
    opts = opts || {};
    if (typeof MediaRecorder === 'undefined') { return Promise.reject(new Error('This browser can\'t record video here (no MediaRecorder).')); }
    if (!pickMime(opts.mime, opts.format)) { return Promise.reject(new Error('No supported video format (WebM / MP4) in this browser.')); }
    var list = mimeCandidates(opts.mime, opts.format), tried = [];
    var wantSfx = opts.sfx === true || (opts.sfx == null && core().normalize(project).sfx && core().normalize(project).sfx.on);
    // an encoder that is listed can still give no data (seen with VP9 in headless Edge): the next type is tried
    function attempt(i) {
      if (i >= list.length || i > 2) { return Promise.reject(new Error('The video encoder of this browser gave no data (tried ' + tried.join(', ') + ').')); }
      tried.push(list[i]);
      return recordVideo(project, opts, list[i]).then(function (blob) { return blob.size > 0 ? blob : attempt(i + 1); });
    }
    return ensureHandFont().then(function () {
      if (!wantSfx) { return null; }
      return renderSfx(project, null, { sampleRate: 48000, narrationMs: opts.narrationMs, narrationWords: opts.narrationWords }).then(function (buf) {
        var o2 = {};
        Object.keys(opts).forEach(function (k) { o2[k] = opts[k]; });
        o2.audio = (opts.audio || []).concat([{ buffer: buf, startMs: 0 }]);
        opts = o2;
      }, function () { /* no sound effects: the video is still made */ });
    }).then(function () { return attempt(0); });
  }
  function recordVideo(project, opts, mime) {
    var hp = hiddenPlayer(project, opts), pl = hp.player;
    var fps = clamp(+opts.fps || pl.project().fps, 1, 60), frameMs = 1000 / fps, total = pl.duration();
    var size = outSize(pl.project(), opts.width), cv = document.createElement('canvas');
    cv.width = size.w; cv.height = size.h;
    var g = cv.getContext('2d');
    var stream = cv.captureStream(0), track = stream.getVideoTracks()[0];
    var ac = null, srcs = [];
    if (opts.audio && opts.audio.length) {
      var AC = root.AudioContext || root.webkitAudioContext;
      if (AC) {
        ac = new AC();
        var dest = ac.createMediaStreamDestination();
        opts.audio.forEach(function (a) {
          if (!a || !a.buffer) { return; }
          var s = ac.createBufferSource(); s.buffer = a.buffer; s.connect(dest); srcs.push({ s: s, at: Math.max(0, +a.startMs || 0) / 1000 });
        });
        dest.stream.getAudioTracks().forEach(function (t) { stream.addTrack(t); });
      }
    }
    var rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: +opts.bitrate || bitrateFor(size, fps) });
    var chunks = [];
    rec.ondataavailable = function (e) { if (e.data && e.data.size) { chunks.push(e.data); } };
    var stopped = new Promise(function (resolve) { rec.onstop = function () { resolve(); }; });
    var n = Math.max(1, Math.ceil(total / frameMs)); // cap-ok: frame count of the video
    var capOpts = { captions: opts.captions, captionStyle: opts.captionStyle };
    function prep(i) { return loadSvgImage(pl.svgAt(Math.min(total, i * frameMs), capOpts)); }
    function cleanup() {
      try { track.stop(); } catch (_) { /* already stopped */ }
      if (ac) { try { ac.close(); } catch (_) { /* closed */ } }
      hp.done();
    }
    return (async function () {
      try {
        var t0 = Date.now();
        var first = await prep(0);
        if (ac && ac.state === 'suspended') { await ac.resume(); }
        // the first frame is on the canvas before the recorder starts, and the encoder gets a moment to start up
        g.fillStyle = '#ffffff'; g.fillRect(0, 0, size.w, size.h);
        g.drawImage(first.img, 0, 0, size.w, size.h);
        rec.start(1000);
        if (track.requestFrame) { track.requestFrame(); }
        await sleep(200);
        if (ac) { var base = ac.currentTime + 0.05; srcs.forEach(function (x) { x.s.start(base + x.at); }); }
        var curImg = first, next = null;
        for (var i = 0; i < n; i++) {
          if (opts.signal && opts.signal.aborted) { throw abortErr(); }
          g.fillStyle = '#ffffff'; g.fillRect(0, 0, size.w, size.h);
          g.drawImage(curImg.img, 0, 0, size.w, size.h);
          curImg.release();
          if (track.requestFrame) { track.requestFrame(); }
          if (opts.onProgress) {
            var el = Date.now() - t0;
            opts.onProgress((i + 1) / n, { frame: i + 1, frames: n, elapsedMs: el, etaMs: Math.round(el / (i + 1) * (n - i - 1)), mime: mime, width: size.w, height: size.h });
          }
          next = i + 1 < n ? prep(i + 1) : null;
          var ready = false, val = null;
          if (next) { next.then(function (v) { ready = true; val = v; }, function () { ready = true; }); }
          await sleep(frameMs);
          if (next && !ready) {
            var paused = false;
            if (rec.state === 'recording' && rec.pause) { rec.pause(); paused = true; }
            if (ac && ac.state === 'running') { await ac.suspend(); }
            val = await next;
            if (ac && ac.state === 'suspended') { await ac.resume(); }
            if (paused && rec.state === 'paused') { rec.resume(); }
          } else if (next) { val = await next; }
          curImg = val;
        }
        rec.stop();
        await stopped;
        var blob = new Blob(chunks, { type: mime.split(';')[0] });
        blob.mime = mime;
        return blob;
      } catch (e) {
        try { if (rec.state !== 'inactive') { rec.stop(); } } catch (_) { /* stopped */ }
        throw e;
      } finally { cleanup(); }
    })();
  }

  async function drawFrame(pl, ms, cv, g, o) {
    var im = await loadSvgImage(pl.svgAt(ms, o));
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(im.img, 0, 0, cv.width, cv.height);
    im.release();
  }
  /** GIF (≤ 12 fps, ≤ 800 px); long videos get a lower frame rate / width — notes on blob.notes */
  async function exportGif(project, opts) {
    opts = opts || {};
    var gif = root.SNEGif;
    if (!gif) { throw new Error('The GIF encoder (shared/gif-encoder.js) is not loaded.'); }
    await ensureHandFont();
    var hp = hiddenPlayer(project, opts), pl = hp.player, notes = [], capOpts = { captions: opts.captions, captionStyle: opts.captionStyle };
    try {
      var total = pl.duration(), fps = clamp(Math.round(+opts.fps || 10), 1, 12); // cap-ok: GIF frame rate limit
      var size = outSize(pl.project(), Math.min(800, +opts.width || 640), 800); // cap-ok: GIF width limit
      var frames = Math.ceil(total / 1000 * fps);
      if (frames > 1500) { // cap-ok: GIF frame count limit (memory)
        fps = Math.max(1, Math.floor(1500 / (total / 1000))); frames = Math.ceil(total / 1000 * fps);
        notes.push('The video is long, so the GIF uses ' + fps + ' frames per second.');
      }
      var budget = 150e6; // cap-ok: pixel memory for the GIF frames
      if (frames * size.w * size.h > budget) {
        var nw = Math.max(160, Math.floor(Math.sqrt(budget / frames * size.S.w / size.S.h)));
        size = outSize(pl.project(), nw, 800);
        notes.push('The GIF is ' + size.w + ' px wide to fit in memory.');
      }
      var cv = document.createElement('canvas'); cv.width = size.w; cv.height = size.h;
      var g = cv.getContext('2d', { willReadFrequently: true }), list = [], delay = Math.round(1000 / fps);
      for (var i = 0; i < frames; i++) {
        if (opts.signal && opts.signal.aborted) { throw abortErr(); }
        await drawFrame(pl, Math.min(total, i * 1000 / fps), cv, g, capOpts);
        list.push({ data: g.getImageData(0, 0, size.w, size.h).data, width: size.w, height: size.h, delay: delay });
        if (opts.onProgress) { opts.onProgress(0.5 * (i + 1) / frames); }
      }
      var bytes = await gif.encodeInWorker(list, { loop: 0, colors: 128 }, function (f) { if (opts.onProgress) { opts.onProgress(0.5 + 0.5 * f); } });
      var blob = new Blob([bytes], { type: 'image/gif' });
      blob.notes = notes;
      if (opts.onNote) { notes.forEach(opts.onNote); }
      return blob;
    } finally { hp.done(); }
  }
  /** one frame as PNG */
  async function exportPng(project, ms, opts) {
    opts = opts || {};
    await ensureHandFont();
    var hp = hiddenPlayer(project, opts);
    try {
      var size = outSize(hp.player.project(), opts.width), cv = document.createElement('canvas');
      cv.width = size.w; cv.height = size.h;
      await drawFrame(hp.player, clamp(+ms || 0, 0, hp.player.duration()), cv, cv.getContext('2d'), { captions: opts.captions, captionStyle: opts.captionStyle });
      return await new Promise(function (r, j) { cv.toBlob(function (b) { if (b) { r(b); } else { j(new Error('PNG could not be made.')); } }, 'image/png'); });
    } finally { hp.done(); }
  }
  /** every frame on a canvas: onFrame(canvas, index, ms) (may return a Promise) */
  async function exportFrames(project, opts) {
    opts = opts || {};
    await ensureHandFont();
    var hp = hiddenPlayer(project, opts);
    try {
      var pl = hp.player, fps = clamp(+opts.fps || pl.project().fps, 1, 60), total = pl.duration(), n = Math.max(1, Math.ceil(total / 1000 * fps));
      var size = outSize(pl.project(), opts.width), cv = document.createElement('canvas'); cv.width = size.w; cv.height = size.h;
      var g = cv.getContext('2d');
      for (var i = 0; i < n; i++) {
        if (opts.signal && opts.signal.aborted) { throw abortErr(); }
        await drawFrame(pl, Math.min(total, i * 1000 / fps), cv, g, { captions: opts.captions, captionStyle: opts.captionStyle });
        if (opts.onFrame) { await opts.onFrame(cv, i, i * 1000 / fps); }
      }
      return n;
    } finally { hp.done(); }
  }

  return {
    NS: NS, createPlayer: createPlayer, frameSvg: frameSvg, buildFrame: buildFrame, renderElement: renderElement, prepare: prepare,
    handArt: handArt, boardNodes: boardNodes, pickMime: pickMime, loadSvgImage: loadSvgImage,
    exportVideo: exportVideo, exportGif: exportGif, exportPng: exportPng, exportFrames: exportFrames,
    // v2
    handTrack: handTrack, handIdleAt: handIdleAt, captionNodes: captionNodes, renderScene: renderScene, revealAt: revealAt,
    outSize: outSize, countText: countText, ensureHandFont: ensureHandFont, newContext: newCtx,
    // v3 motion + sound
    sfxTrack: sfxTrack, renderSfx: renderSfx, motionDefs: motionDefs, markNode: markNode, handNode: handNode, handArtStyled: handArtStyled,
    travel: travel, transitionV3: transitionV3,
    HAND_TYPES: ['marker', 'pen', 'chalk', 'brush', 'eraser']
  };
}));
