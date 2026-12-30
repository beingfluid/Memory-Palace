/*
 * ✏️ Whiteboard animation — motion, emphasis, morph, camera paths, hand travel and the sound-effect track.
 * Pure (no DOM, no network). Classic script (self.SNEWhiteboardMotion) + module.exports. Used by the core
 * (normalising, plan, camera) and the engine (poses, marks, transitions, hand, sfx).
 *
 * Everything is a function of time, so a frame looks the same whenever it is drawn (seek anywhere = same picture).
 *
 * - character motion (element.motion = [{type, startMs?|cue?, durationMs?, repeat?: n|'loop', from?}]):
 *   blink / wave / nod / bob / talk / walk-in / walk-out / jump / point / shrug / look-left / look-right.
 *   Rigged art carries <g data-part="head|eyes|mouth|brows|arm-left|arm-right|legs|body|prop" data-pivot="x y">
 *   groups (pivot in the art's viewBox); parts are rotated / scaled / moved around their pivot. Art without parts gets
 *   a gentle whole-element fallback (bob / scale / tilt).
 * - emphasis (element.emphasis = [{type, atMs?|cue?, durationMs?, color?}]): pulse / shake / wiggle / pop / glow move
 *   the element; circle / underline / arrow-to are marks the hand draws around / under / towards it.
 * - morph pairing (morphKey, library id, same drawing / icon / text) + box interpolation; camera path keyframes;
 *   the board-canvas camera curve; hand travel with an arc and a settle pause, tremble, speed variation.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEWhiteboardMotion = api; }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var MOTIONS = ['blink', 'wave', 'nod', 'bob', 'talk', 'walk-in', 'walk-out', 'jump', 'point', 'shrug', 'look-left', 'look-right'];
  var EMPHASIS = ['pulse', 'shake', 'wiggle', 'pop', 'circle', 'underline', 'arrow-to', 'glow'];
  /** marks the hand draws */
  var MARKS = { circle: 1, underline: 1, 'arrow-to': 1 };
  var NEW_TRANSITIONS = ['morph', 'zoom-through', 'page-turn', 'slide-left'];
  var SKINS = ['light', 'medium', 'dark', 'robot'];
  var PARTS = ['head', 'eyes', 'mouth', 'brows', 'arm-left', 'arm-right', 'legs', 'body', 'prop'];
  /** one cycle (ms) of each motion; blink when looping = one blink every LOOP_BLINK ms */
  var MOTION_MS = { blink: 220, wave: 1600, nod: 900, bob: 1300, talk: 2000, 'walk-in': 1500, 'walk-out': 1500, jump: 750,
    point: 1800, shrug: 1100, 'look-left': 1300, 'look-right': 1300 };
  var LOOP_BLINK = 3400;
  var EMPHASIS_MS = { pulse: 900, shake: 600, wiggle: 750, pop: 520, circle: 950, underline: 700, 'arrow-to': 1000, glow: 1400 };
  var SFX_TYPES = ['marker', 'chalk', 'pen', 'tap', 'pop', 'whoosh', 'ding', 'erase'];

  // ── small helpers ──
  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function str(v) { return v == null ? '' : String(v); }
  function num(v, def, lo, hi) {
    var n = typeof v === 'string' && v.trim() !== '' ? +v : v;
    if (typeof n !== 'number' || !isFinite(n)) { return def; }
    if (lo != null && n < lo) { n = lo; }
    if (hi != null && n > hi) { n = hi; }
    return n;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function hex(v) {
    var s = str(v).trim();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) { s = '#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3); }
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : null;
  }
  function f2(n) { return String(Math.round(n * 100) / 100); }
  function easeInOut(t) { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOutCubic(t) { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }
  function easeOutBack(t) { var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); }
  function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function hashStr(s) {
    var h = 2166136261;
    s = str(s);
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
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
  var CORE = null;
  function core() {
    if (CORE) { return CORE; }
    CORE = (root && root.SNEWhiteboard) || null;
    if (!CORE && typeof require === 'function' && typeof __dirname === 'string') {
      try { CORE = require(__dirname + '/whiteboard-core.js'); } catch (_) { CORE = null; }
    }
    return CORE;
  }

  // ── normalising (called by the core) ──
  function normRepeat(v) {
    if (v === 'loop') { return 'loop'; }
    return Math.round(num(v, 1, 1, 1000));
  }
  /** element.motion → [{type, startMs|null, cue, durationMs|null, repeat, from}] */
  function normMotion(list) {
    if (!Array.isArray(list)) { return []; }
    var out = [];
    list.forEach(function (m) {
      if (typeof m === 'string') { m = { type: m }; }
      if (!isObj(m) || MOTIONS.indexOf(m.type) < 0) { return; }
      var o = { type: m.type, startMs: num(m.startMs, null, 0, 3600000), cue: str(m.cue).trim(), durationMs: num(m.durationMs, null, 60, 600000),
        repeat: normRepeat(m.repeat) };
      if (m.from === 'left' || m.from === 'right') { o.from = m.from; }
      out.push(o);
    });
    return out;
  }
  /** element.emphasis → [{type, atMs|null, cue, durationMs|null, color|null}] */
  function normEmphasis(list) {
    if (!Array.isArray(list)) { return []; }
    var out = [];
    list.forEach(function (m) {
      if (typeof m === 'string') { m = { type: m }; }
      if (!isObj(m) || EMPHASIS.indexOf(m.type) < 0) { return; }
      out.push({ type: m.type, atMs: num(m.atMs != null ? m.atMs : m.startMs, null, 0, 3600000), cue: str(m.cue).trim(),
        durationMs: num(m.durationMs, null, 60, 600000), color: hex(m.color) });
    });
    return out;
  }
  /** scene.cameraPath → [{x, y, zoom, atMs}] sorted by time (x / y = view centre in scene px, null = the stage centre) */
  function normCameraPath(list, W, H) {
    if (!Array.isArray(list)) { return []; }
    var out = [];
    list.forEach(function (k) {
      if (!isObj(k)) { return; }
      var at = num(k.atMs, null, 0, 3600000);
      if (at == null) { return; }
      out.push({ x: num(k.x, null, -W, 2 * W), y: num(k.y, null, -H, 2 * H), zoom: num(k.zoom, 1, 1, 4), atMs: Math.round(at) });
    });
    out.sort(function (a, b) { return a.atMs - b.atMs; });
    return out;
  }
  function normHandStyle(o) {
    o = isObj(o) ? o : {};
    return { skin: SKINS.indexOf(o.skin) >= 0 ? o.skin : 'light', sleeve: hex(o.sleeve), rest: o.rest === true };
  }
  function normSfx(o) {
    o = isObj(o) ? o : {};
    return { on: o.on === true, volume: num(o.volume, 0.4, 0, 1) };
  }
  /** a library id / morph key: an identifier, kept whole */
  function normKey(v) { var s = str(v).trim(); return /^[\w:.\- ]+$/.test(s) ? s : ''; }

  // ── times ──
  function cueAt(words, cue) {
    var W = core();
    if (!cue || !words || !words.length || !W) { return null; }
    var k = W.findCue(words, cue, 0);
    return k >= 0 ? words[k].start : null;
  }
  function lastWordEnd(words) { return words && words.length ? words[words.length - 1].end : 0; }
  /**
   * resolved times of an element's motions and emphasis (ms from the scene's drawing start).
   * el = a timed element (startMs / endMs), entry = its plan entry (duration), words = [{word, start, end}] (else entry.words).
   * → {motion: [{type, start, end, cycle, repeat, loop, from}], emphasis: [{type, start, end, color}]}
   */
  function motionTimes(el, entry, words) {
    el = el || {}; entry = entry || {};
    words = Array.isArray(words) ? words : entry.words || [];
    var dur = Math.max(1, num(entry.duration, 4000)), endMs = num(el.endMs, num(el.startMs, 0) + num(el.drawMs, 0));
    var start0 = num(el.startMs, 0), motion = [], emphasis = [];
    (el.motion || []).forEach(function (m) {
      var cycle = m.durationMs || MOTION_MS[m.type] || 1000, loop = m.repeat === 'loop', n = loop ? 1 : (m.repeat || 1);
      if (m.type === 'blink' && loop && !m.durationMs) { cycle = LOOP_BLINK; }
      var st = m.startMs != null ? m.startMs : cueAt(words, m.cue);
      if (st == null) {
        if (m.type === 'walk-in') { st = start0; }
        else if (m.type === 'walk-out') { st = Math.max(endMs, dur - cycle * n - 150); }
        else if (m.type === 'talk') {
          var w0 = (words || []).filter(function (w) { return w.end > endMs; })[0];
          st = w0 ? Math.max(endMs, w0.start) : endMs;
        } else { st = endMs + 150; }
      }
      var end = loop ? Math.max(st + cycle, dur) : st + cycle * n;
      if (m.type === 'talk' && !m.durationMs && !loop && words && words.length && lastWordEnd(words) > st) { end = Math.max(st + 200, lastWordEnd(words)); cycle = end - st; }
      var o = { type: m.type, start: Math.round(st), end: Math.round(end), cycle: Math.round(cycle), repeat: loop ? 'loop' : n, loop: loop };
      if (m.from) { o.from = m.from; }
      if (m.auto) { o.auto = true; }
      motion.push(o);
    });
    (el.emphasis || []).forEach(function (m) {
      var d = m.durationMs || EMPHASIS_MS[m.type] || 800;
      var st = m.atMs != null ? m.atMs : cueAt(words, m.cue);
      if (st == null) { st = endMs + 250; }
      // a mark can't be drawn around something that isn't on the board yet
      if (MARKS[m.type]) { st = Math.max(st, start0); }
      emphasis.push({ type: m.type, start: Math.round(st), end: Math.round(st + d), color: m.color || null, mark: !!MARKS[m.type] });
    });
    return { motion: motion, emphasis: emphasis };
  }
  function hasPart(el, name) {
    return !!(el && el.kind === 'svg' && el.svg && el.svg.indexOf('data-part="' + name + '"') >= 0);
  }
  /**
   * the plan's motion data of one scene (mutates the timed elements of the entry):
   * e.motions / e.emphases = resolved times, auto 'talk' on the first character with a mouth while the narration plays
   * (project.autoTalk, default on), e.morphFrom = the id of the matching element of the previous scene (morph).
   */
  function planScene(project, entry, prevEntry) {
    if (!entry) { return entry; }
    var els = entry.elements || [], words = entry.words || [];
    var talker = null;
    if (project && project.autoTalk !== false && words.length && !els.some(function (e) { return (e.motion || []).some(function (m) { return m.type === 'talk'; }); })) {
      talker = els.filter(function (e) { return hasPart(e, 'mouth'); })[0] || null;
    }
    els.forEach(function (e) {
      var r = motionTimes(e, entry, words);
      if (e === talker) {
        // the auto talk follows the spoken words (from the first word once the character is on the board)
        var ts = Math.max(e.startMs || 0, words[0].start), te = Math.max(ts + 200, lastWordEnd(words));
        r.motion.push({ type: 'talk', start: Math.round(ts), end: Math.round(te), cycle: Math.round(te - ts), repeat: 1, loop: false, auto: true });
      }
      e.motions = r.motion; e.emphases = r.emphasis;
    });
    if (prevEntry && entry.scene && entry.scene.transition === 'morph') {
      var pairs = morphPairs(prevEntry.elements || [], els);
      els.forEach(function (e) { if (pairs[e.id]) { e.morphFrom = pairs[e.id]; } });
      entry.morph = pairs;
    }
    return entry;
  }

  // ── rigged parts ──
  function parsePivot(v) {
    var a = str(v).trim().split(/[\s,]+/).map(Number);
    return a.length === 2 && isFinite(a[0]) && isFinite(a[1]) ? [a[0], a[1]] : null;
  }
  /**
   * parts of a content tree (plain nodes; data-part groups in the art's viewBox units):
   * {parts: {name: {pivot, bbox: {x, y, w, h}, side: -1 left | 1 right}}, bbox, count}
   */
  function partsInfo(content) {
    var W = core(), parts = {}, all = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }, count = 0;
    function grow(b, pts) { pts.forEach(function (p) { b.x0 = Math.min(b.x0, p[0]); b.y0 = Math.min(b.y0, p[1]); b.x1 = Math.max(b.x1, p[0]); b.y1 = Math.max(b.y1, p[1]); }); }
    (function walk(n, cur, inDefs) {
      if (!n || !n.attrs) { return; }
      var d = inDefs || /^(defs|clipPath|mask|pattern|symbol|marker|linearGradient|radialGradient|filter)$/.test(n.tag);
      var name = n.attrs['data-part'], mine = cur;
      if (name && !d && !parts[name]) { mine = parts[name] = { name: name, pivot: parsePivot(n.attrs['data-pivot']), b: { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity } }; count++; }
      if (!d && W && W.DRAWABLE[n.tag]) {
        var pts = [];
        W.pathSubpaths(W.leafToPath(n)).forEach(function (sp) { pts = pts.concat(sp.points); });
        grow(all, pts);
        if (mine) { grow(mine.b, pts); }
      }
      (n.children || []).forEach(function (c) { walk(c, mine, d); });
    })(content, null, false);
    var box = isFinite(all.x0) ? { x: all.x0, y: all.y0, w: all.x1 - all.x0, h: all.y1 - all.y0 } : { x: 0, y: 0, w: 100, h: 100 };
    var cx = box.x + box.w / 2;
    Object.keys(parts).forEach(function (k) {
      var p = parts[k], b = p.b;
      p.bbox = isFinite(b.x0) ? { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 } : { x: box.x, y: box.y, w: box.w, h: box.h };
      delete p.b;
      p.side = p.bbox.x + p.bbox.w / 2 >= cx ? 1 : -1;
      if (!p.pivot) {
        var bb = p.bbox, top = /^(arm|legs)/.test(k), bottom = /^(head|body|prop)$/.test(k);
        if (/^arm/.test(k)) { p.pivot = [p.side > 0 ? bb.x : bb.x + bb.w, bb.y]; }
        else { p.pivot = [bb.x + bb.w / 2, top ? bb.y : bottom ? bb.y + bb.h : bb.y + bb.h / 2]; }
      }
    });
    return { parts: parts, bbox: box, count: count };
  }
  /** copy-on-write: nodes whose data-part has transforms get them prepended (the rest of the tree is shared) */
  function applyParts(node, tfs) {
    if (!node || !node.attrs || !tfs) { return node; }
    var name = node.attrs['data-part'], list = name ? tfs[name] : null;
    var kids = node.children || [], changed = !!(list && list.length), out = null;
    for (var i = 0; i < kids.length; i++) {
      var c = kids[i], nc = c && c.tag !== '#text' ? applyParts(c, tfs) : c;
      if (nc !== c) {
        if (!out) { out = kids.slice(0, i); }
        changed = true;
      }
      if (out) { out.push(nc); }
    }
    if (!changed) { return node; }
    var copy = { tag: node.tag, attrs: {}, children: out || kids };
    Object.keys(node.attrs).forEach(function (k) { copy.attrs[k] = node.attrs[k]; });
    if (node.text != null) { copy.text = node.text; }
    if (list && list.length) { copy.attrs.transform = list.join(' ') + (node.attrs.transform ? ' ' + node.attrs.transform : ''); }
    return copy;
  }

  // ── poses ──
  function rot(p, deg) { return 'rotate(' + f2(deg) + ' ' + f2(p.pivot[0]) + ' ' + f2(p.pivot[1]) + ')'; }
  function scl(p, sx, sy, at) {
    var c = at || [p.bbox.x + p.bbox.w / 2, p.bbox.y + p.bbox.h / 2];
    return 'translate(' + f2(c[0]) + ' ' + f2(c[1]) + ') scale(' + (Math.round(sx * 1000) / 1000) + ' ' + (Math.round(sy * 1000) / 1000) + ') translate(' + f2(-c[0]) + ' ' + f2(-c[1]) + ')';
  }
  function mv(dx, dy) { return 'translate(' + f2(dx) + ' ' + f2(dy) + ')'; }
  /** 0 → 1 → hold → 0 over a cycle: in for the first `a`, out for the last `b` */
  function hold(q, a, b) { return q < a ? smooth(q / a) : q > 1 - b ? smooth((1 - q) / b) : 1; }
  /** mouth openness at a time: per syllable of the spoken word, else a generic chatter */
  function mouthOpen(t, m, words) {
    var ws = (words || []).filter(function (w) { return w.start <= t && t < w.end; })[0];
    if (ws) {
      var W = core(), syl = 1;
      var letters = str(ws.word).toLowerCase().replace(/[^a-zà-ÿ]/g, ''), mm = letters.replace(/e$/, '').match(/[aeiouyà-ÿ]+/g);
      syl = Math.max(1, mm ? mm.length : 1);
      if (W && W.normWord && !W.normWord(ws.word)) { return 0; }
      return Math.abs(Math.sin(Math.PI * syl * (t - ws.start) / Math.max(60, ws.end - ws.start)));
    }
    if (words && words.length) { return 0; }
    return Math.abs(Math.sin((t - m.start) * 0.019)) * 0.85;
  }
  /**
   * pose of one element at a time (ms from the scene's drawing start).
   * el: timed + laid element (e.motions / e.emphases from planScene), info: partsInfo (null = no rig),
   * opts: {S (stage {w, h}), words}.
   * → {parts: {name: [transform…]}, whole: [transform…] (scene px), hidden, forceDrawn, glow 0..1, active}
   */
  function poseAt(el, t, info, opts) {
    opts = opts || {};
    var S = opts.S || { w: 1920, h: 1080 }, res = { parts: {}, whole: [], hidden: false, forceDrawn: false, glow: 0, active: false };
    var motions = el.motions || [], emph = el.emphases || [];
    if (!motions.length && !emph.length) { return res; }
    var rig = info && info.count ? info.parts : null, vb = info ? info.bbox : { x: 0, y: 0, w: 100, h: 100 };
    var cx = el.x + el.w / 2, by = el.y + el.h, cy = el.y + el.h / 2;
    function part(n) { return rig && rig[n] ? rig[n] : null; }
    function add(n, tf) { (res.parts[n] = res.parts[n] || []).push(tf); res.active = true; }
    function whole(tf) { res.whole.push(tf); res.active = true; }
    function aboutBottom(sx, sy) { return 'translate(' + f2(cx) + ' ' + f2(by) + ') scale(' + (Math.round(sx * 1000) / 1000) + ' ' + (Math.round(sy * 1000) / 1000) + ') translate(' + f2(-cx) + ' ' + f2(-by) + ')'; }
    function rotBottom(deg) { return 'rotate(' + f2(deg) + ' ' + f2(cx) + ' ' + f2(by) + ')'; }
    function armRaise(p, deg) { return rot(p, -p.side * deg); }
    motions.forEach(function (m) {
      if (m.type === 'walk-in') {
        res.forceDrawn = true;
        if (t < m.start) { res.hidden = true; return; }
      }
      if (m.type === 'walk-out' && t >= m.end) { res.hidden = true; return; }
      if (t < m.start || t >= m.end) { return; }
      var span = t - m.start, k = Math.floor(span / m.cycle), q = (span - k * m.cycle) / m.cycle, P;
      switch (m.type) {
        case 'blink': {
          var bq = m.loop ? (span - k * m.cycle) / Math.min(200, m.cycle) : q;
          if (bq >= 1) { return; }
          var s = 1 - 0.9 * Math.sin(Math.PI * clamp(bq, 0, 1));
          if ((P = part('eyes'))) { add('eyes', scl(P, 1, s)); if (part('brows')) { add('brows', mv(0, P.bbox.h * 0.15 * (1 - s))); } }
          else { whole(aboutBottom(1, 1 - 0.012 * (1 - s))); }
          break;
        }
        case 'wave': {
          var up = hold(q, 0.16, 0.16), osc = Math.sin(q * Math.PI * 6) * 16 * up;
          if ((P = part('arm-right') || part('arm-left'))) { add(P.name, armRaise(P, 125 * up + osc)); }
          else { whole(rotBottom(Math.sin(q * Math.PI * 6) * 3 * up)); }
          break;
        }
        case 'nod': {
          var nd = Math.sin(q * Math.PI * 2);
          nd = nd > 0 ? nd : nd * 0.35;
          if ((P = part('head'))) { add('head', mv(0, P.bbox.h * 0.07 * nd)); add('head', scl(P, 1, 1 - 0.04 * nd, [P.pivot[0], P.pivot[1]])); }
          else { whole(aboutBottom(1, 1 - 0.025 * nd)); }
          break;
        }
        case 'bob': whole(mv(0, -el.h * 0.025 * Math.sin(q * Math.PI * 2))); break;
        case 'talk': {
          var o = mouthOpen(t, m, opts.words);
          if ((P = part('mouth'))) { add('mouth', scl(P, 1 + 0.1 * o, 1 + 1.2 * o, [P.bbox.x + P.bbox.w / 2, P.bbox.y])); }
          else { whole(aboutBottom(1 + 0.006 * o, 1 + 0.012 * o)); }
          if (part('head')) { add('head', mv(0, -part('head').bbox.h * 0.012 * o)); }
          break;
        }
        case 'walk-in': case 'walk-out': {
          var near = cx < S.w / 2 ? 'left' : 'right', side = m.from || near;
          var off = side === 'left' ? -(el.x + el.w + 60) : S.w - el.x + 60;
          var pos = m.type === 'walk-in' ? off * (1 - easeOutCubic(q * 1.05 > 1 ? 1 : q * 1.05)) : off * Math.pow(q, 2.2);
          var steps = Math.max(2, Math.round(m.cycle / 330)), ph = q * Math.PI * steps;
          var dir = off < 0 ? -1 : 1, faceIn = m.type === 'walk-in' ? -dir : dir;
          whole(mv(pos, -Math.abs(Math.sin(ph)) * el.h * 0.03));
          if ((P = part('legs'))) { add('legs', rot(P, Math.sin(ph) * 9)); }
          if ((P = part('arm-left'))) { add('arm-left', rot(P, Math.sin(ph) * 10)); }
          if ((P = part('arm-right'))) { add('arm-right', rot(P, -Math.sin(ph) * 10)); }
          if (!rig) { whole(rotBottom(faceIn * 2.5 * Math.abs(Math.sin(ph)))); }
          break;
        }
        case 'jump': {
          var air = clamp((q - 0.2) / 0.6, 0, 1), hgt = 4 * air * (1 - air);
          var sq = q < 0.2 ? Math.sin(Math.PI * q / 0.2) : q > 0.8 ? Math.sin(Math.PI * (q - 0.8) / 0.2) : 0;
          whole(mv(0, -el.h * 0.22 * hgt));
          whole(aboutBottom(1 + 0.06 * sq, 1 - 0.09 * sq + 0.03 * hgt));
          if ((P = part('arm-left'))) { add('arm-left', armRaise(P, 60 * hgt)); }
          if ((P = part('arm-right'))) { add('arm-right', armRaise(P, 60 * hgt)); }
          break;
        }
        case 'point': {
          var pu = hold(q, 0.18, 0.2);
          if ((P = part('arm-right') || part('arm-left'))) { add(P.name, armRaise(P, 78 * pu)); }
          else { whole(rotBottom(3 * pu)); }
          break;
        }
        case 'shrug': {
          var sh = hold(q, 0.25, 0.3);
          var did = false;
          if ((P = part('arm-left'))) { add('arm-left', armRaise(P, 32 * sh)); did = true; }
          if ((P = part('arm-right'))) { add('arm-right', armRaise(P, 32 * sh)); did = true; }
          if ((P = part('head'))) { add('head', mv(0, P.bbox.h * 0.08 * sh)); did = true; }
          if ((P = part('brows'))) { add('brows', mv(0, -P.bbox.h * 0.8 * sh - vb.h * 0.006 * sh)); did = true; }
          if (!did) { whole(aboutBottom(1 + 0.02 * sh, 1 - 0.02 * sh)); }
          break;
        }
        case 'look-left': case 'look-right': {
          var lk = hold(q, 0.2, 0.2), d = m.type === 'look-left' ? -1 : 1, did2 = false;
          if ((P = part('eyes'))) { add('eyes', mv(d * Math.max(P.bbox.w * 0.12, vb.w * 0.012) * lk, 0)); did2 = true; }
          if ((P = part('head'))) { add('head', rot(P, d * 6 * lk)); did2 = true; }
          if (!did2) { whole('translate(' + f2(d * el.w * 0.012 * lk) + ' 0)'); }
          break;
        }
      }
    });
    emph.forEach(function (m) {
      if (m.mark || t < m.start || t >= m.end) { return; }
      var q = (t - m.start) / Math.max(1, m.end - m.start), s;
      if (m.type === 'pulse') { s = 1 + 0.08 * Math.abs(Math.sin(2 * Math.PI * q)); whole('translate(' + f2(cx) + ' ' + f2(cy) + ') scale(' + (Math.round(s * 1000) / 1000) + ') translate(' + f2(-cx) + ' ' + f2(-cy) + ')'); }
      else if (m.type === 'shake') { whole(mv(el.w * 0.03 * Math.sin(q * Math.PI * 10) * (1 - q), 0)); }
      else if (m.type === 'wiggle') { whole('rotate(' + f2(5 * Math.sin(q * Math.PI * 8) * (1 - q)) + ' ' + f2(cx) + ' ' + f2(cy) + ')'); }
      else if (m.type === 'pop') {
        s = q < 0.35 ? 1 + 0.2 * easeOutCubic(q / 0.35) : 1 + 0.2 * (1 - easeOutBack((q - 0.35) / 0.65));
        whole('translate(' + f2(cx) + ' ' + f2(cy) + ') scale(' + (Math.round(s * 1000) / 1000) + ') translate(' + f2(-cx) + ' ' + f2(-cy) + ')');
      } else if (m.type === 'glow') { res.glow = Math.max(res.glow, Math.sin(Math.PI * q)); res.active = true; }
    });
    return res;
  }

  // ── marks the hand draws (circle / underline / arrow-to), absolute scene px ──
  /** → {strokes: [[[x,y]…]…], len} for a laid element box */
  function markGeometry(type, box, S, seed) {
    var W = core(), rnd = rng(seed || 1), strokes = [];
    var pad = Math.max(18, Math.min(box.w, box.h) * 0.12);
    var sk = function (pts, closed) { return W ? W.sketchStrokes(pts, { sketch: 0.5, width: 6, closed: false, seed: seed, overshoot: !closed })[0] : pts; };
    if (type === 'circle') {
      var cx = box.x + box.w / 2, cy = box.y + box.h / 2, rx = box.w / 2 + pad, ry = box.h / 2 + pad, a0 = -2.35 + (rnd() - 0.5) * 0.3, turn = 2 * Math.PI * 1.1;
      var pts = [];
      for (var i = 0; i <= 72; i++) {
        var a = a0 + turn * i / 72, r = 1 + 0.035 * Math.sin(a * 2 + rnd() * 0.2) + (i > 60 ? 0.05 * (i - 60) / 12 : 0);
        pts.push([cx + Math.cos(a) * rx * r, cy + Math.sin(a) * ry * r]);
      }
      strokes.push(sk(pts, true));
    } else if (type === 'underline') {
      var y = box.y + box.h + pad * 0.35, x0 = box.x - box.w * 0.02, x1 = box.x + box.w * 1.03, u = [];
      for (var j = 0; j <= 24; j++) { var f = j / 24; u.push([lerp(x0, x1, f), y + Math.sin(f * Math.PI) * pad * 0.18 - f * pad * 0.25]); }
      strokes.push(sk(u, false));
    } else {
      // arrow-to: from the side with the most room, curving towards the element
      var bx = box.x + box.w / 2, byy = box.y + box.h / 2, dx = bx < S.w / 2 ? 1 : -1, dy = byy < S.h / 2 ? 1 : -1;
      var reach = Math.max(box.w, box.h) / 2 + Math.min(S.w, S.h) * 0.22;
      var sx = clamp(bx + dx * reach * 0.85, S.w * 0.04, S.w * 0.96), sy = clamp(byy + dy * reach * 0.6, S.h * 0.05, S.h * 0.95);
      var vx = bx - sx, vy = byy - sy, L = Math.sqrt(vx * vx + vy * vy) || 1;
      // stop at the box edge (+ a gap)
      var tEdge = Math.min(box.w / 2 / Math.max(1e-6, Math.abs(vx / L)), box.h / 2 / Math.max(1e-6, Math.abs(vy / L)));
      var stop = Math.max(L * 0.3, L - tEdge - pad * 0.8);
      var ex = sx + vx / L * stop, ey = sy + vy / L * stop, mx = (sx + ex) / 2 - vy / L * stop * 0.22 * dx * dy, my = (sy + ey) / 2 + vx / L * stop * 0.22 * dx * dy;
      var shaft = [];
      for (var k = 0; k <= 20; k++) { var tt = k / 20, mt = 1 - tt; shaft.push([mt * mt * sx + 2 * mt * tt * mx + tt * tt * ex, mt * mt * sy + 2 * mt * tt * my + tt * tt * ey]); }
      shaft = sk(shaft, false);
      strokes.push(shaft);
      var e1 = shaft[shaft.length - 1], e0 = shaft[Math.max(0, shaft.length - 4)], ang = Math.atan2(e1[1] - e0[1], e1[0] - e0[0]), hs = Math.max(26, Math.min(S.w, S.h) * 0.03);
      strokes.push([[e1[0] - Math.cos(ang - 0.5) * hs, e1[1] - Math.sin(ang - 0.5) * hs], [e1[0], e1[1]], [e1[0] - Math.cos(ang + 0.5) * hs, e1[1] - Math.sin(ang + 0.5) * hs]]);
    }
    var len = 0;
    strokes.forEach(function (s) { len += W ? W.polyLength(s) : 0; });
    return { strokes: strokes, len: len };
  }

  // ── morph ──
  function morphKeyOf(el) {
    if (!el) { return null; }
    if (el.morphKey) { return 'k:' + el.morphKey; }
    if (el.lib) { return 'l:' + el.lib; }
    if (el.kind === 'svg' && el.svg) { return 's:' + hashStr(el.svg); }
    if (el.kind === 'icon' && el.icon) { return 'i:' + el.icon; }
    if (el.kind === 'text' && str(el.text).trim()) { return 't:' + str(el.text).trim().toLowerCase().replace(/\s+/g, ' '); }
    if (el.kind === 'image' && el.src) { return 'm:' + hashStr(el.src); }
    return null;
  }
  /** {curId: prevId} — explicit morph keys first, then library id / same drawing / icon / text, each element once */
  function morphPairs(prevEls, curEls) {
    var used = {}, out = {};
    function pass(explicit) {
      (curEls || []).forEach(function (c) {
        if (out[c.id]) { return; }
        var k = morphKeyOf(c);
        if (!k || (explicit && !c.morphKey)) { return; }
        var p = (prevEls || []).filter(function (x) { return !used[x.id] && morphKeyOf(x) === k; })[0];
        if (p) { used[p.id] = 1; out[c.id] = p.id; }
      });
    }
    pass(true); pass(false);
    return out;
  }
  /** the same picture on both sides (then no cross-fade is needed) */
  function morphSame(a, b) {
    if (!a || !b || a.kind !== b.kind) { return false; }
    if (a.kind === 'svg') { return a.svg === b.svg; }
    if (a.kind === 'icon') { return a.icon === b.icon && a.color === b.color; }
    if (a.kind === 'text') { return a.text === b.text && a.color === b.color && Math.abs(a.size / b.size - a.w / b.w) < 0.02; }
    return false;
  }
  function lerpBox(a, b, q) { return { x: lerp(a.x, b.x, q), y: lerp(a.y, b.y, q), w: lerp(a.w, b.w, q), h: lerp(a.h, b.h, q) }; }
  /** transform (scene px) that maps box a onto box b */
  function boxMap(a, b) {
    var sx = b.w / Math.max(1e-6, a.w), sy = b.h / Math.max(1e-6, a.h);
    return 'translate(' + f2(b.x) + ' ' + f2(b.y) + ') scale(' + (Math.round(sx * 10000) / 10000) + ' ' + (Math.round(sy * 10000) / 10000) + ') translate(' + f2(-a.x) + ' ' + f2(-a.y) + ')';
  }

  // ── camera ──
  function hasCameraPath(scene) {
    return !!(scene && Array.isArray(scene.cameraPath) && scene.cameraPath.length && (scene.camera === 'path' || scene.camera === 'static' || !scene.camera));
  }
  /** camera {zoom, x, y} on keyframes at a time (ease in-out between keyframes, held before the first / after the last) */
  function cameraPathAt(path, t, S) {
    var home = { zoom: 1, x: S.w / 2, y: S.h / 2 };
    if (!path || !path.length) { return home; }
    function cam(k) { return { zoom: k.zoom || 1, x: k.x == null ? S.w / 2 : k.x, y: k.y == null ? S.h / 2 : k.y }; }
    if (t <= path[0].atMs) { return cam(path[0]); }
    for (var i = 1; i < path.length; i++) {
      if (t < path[i].atMs) {
        var a = cam(path[i - 1]), b = cam(path[i]), q = easeInOut((t - path[i - 1].atMs) / Math.max(1, path[i].atMs - path[i - 1].atMs));
        // zoom in a log scale so a zoom feels even
        return { zoom: Math.exp(lerp(Math.log(a.zoom), Math.log(b.zoom), q)), x: lerp(a.x, b.x, q), y: lerp(a.y, b.y, q) };
      }
    }
    return cam(path[path.length - 1]);
  }
  /** board canvas: the camera between two scene centres on a gentle curve (+ a zoom-out dip) */
  function boardCurve(a, b, q) {
    var e = easeInOut(q), dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
    var bend = Math.sin(Math.PI * e) * d * 0.14;
    return { x: lerp(a.x, b.x, e) - dy / d * bend, y: lerp(a.y, b.y, e) + dx / d * bend,
      zoom: lerp(a.zoom, b.zoom, e) * (1 - 0.22 * Math.sin(Math.PI * clamp(q, 0, 1))) };
  }

  // ── the hand ──
  /** from a to b at q: cubic ease, an arc above the straight line, a short settle at the end; lift 0..1 */
  function travelArc(a, b, q, lift, settle) {
    var st = settle == null ? 0.18 : settle, qq = clamp(q / (1 - st), 0, 1), e = easeInOut(qq);
    var dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy);
    var arc = Math.sin(Math.PI * e), side = d * 0.07 * arc;
    var x = a.x + dx * e + (d ? -dy / d * side : 0), y = a.y + dy * e + (d ? dx / d * side * 0.4 : 0) - arc * (lift || 0);
    // the settle: a tiny overshoot that comes to rest
    if (q > 1 - st && q < 1) { var s = (q - (1 - st)) / st; y += Math.sin(Math.PI * s) * Math.min(4, d * 0.01); }
    return { x: x, y: y, lift: arc * clamp(d / 300, 0, 1) };
  }
  /** a small natural tremble while writing (scene px, deterministic per time) */
  function tremble(ms, k) {
    k = k || 1;
    return { x: (0.9 * Math.sin(ms * 0.047) + 0.5 * Math.sin(ms * 0.113 + 1.3)) * k, y: (0.8 * Math.sin(ms * 0.059 + 0.7) + 0.45 * Math.sin(ms * 0.131)) * k };
  }
  /** speed variation of a reveal: same start / end, faster and slower stretches (monotonic) */
  function speedWarp(p, seed) {
    p = clamp(p, 0, 1);
    var r = rng(seed || 1), k = 2 + Math.floor(r() * 3), A = 0.22 + r() * 0.12, ph = r() < 0.5 ? 1 : -1;
    return clamp(p - ph * A * Math.sin(2 * Math.PI * k * p) / (2 * Math.PI * k), 0, 1);
  }
  function restPoint(S) { return { x: S.w * 0.955, y: S.h * 0.93 }; }

  // ── sound-effect track ──
  var DING_RE = /(^|-)(check|badge-check|circle-check|square-check|thumbs-up|trophy|award|party-popper|star)(-|$)/;
  /**
   * → [{startMs, type, durationMs, gain, strokes?: [[s, e]] (ms from startMs)}] sorted by time.
   * plan = SNEWhiteboard.plan(project) (or a timeline with elements); opts.strokesOf(entry, el) → strokes of a drawing,
   * opts.elementsOf(entry) → laid elements (default entry.elements).
   */
  function sfxTrack(project, plan, opts) {
    opts = opts || {};
    var W = core(), out = [], tex = W && W.textureOf ? W.textureOf(project) : 'marker';
    var scratch = tex === 'chalk' ? 'chalk' : tex === 'pen' ? 'pen' : 'marker';
    var HE = (W && W.HAND_EFFECTS) || { draw: 1, write: 1, 'highlight-sweep': 1, erase: 1 };
    function push(o) { if (o.durationMs > 0 && isFinite(o.startMs)) { o.startMs = Math.round(o.startMs); o.durationMs = Math.round(o.durationMs); out.push(o); } }
    ((plan && plan.scenes) || []).forEach(function (s) {
      var base = s.drawStart != null ? s.drawStart : s.start;
      if (s.index > 0 && s.transitionMs > 0) {
        var tt = s.scene && s.scene.transition;
        push({ startMs: s.start, type: tt === 'erase' ? 'erase' : 'whoosh', durationMs: s.transitionMs, gain: tt === 'erase' ? 0.5 : 0.45 });
      }
      var els = opts.elementsOf ? opts.elementsOf(s) : (s.elements || []);
      els.forEach(function (e) {
        var walkIn = (e.motion || []).some(function (m) { return m.type === 'walk-in'; });
        if (HE[e.effect] && e.drawMs > 0 && !walkIn && !e.morphFrom) {
          var strokes = opts.strokesOf ? opts.strokesOf(s, e) : null;
          push({ startMs: base + e.startMs, type: 'tap', durationMs: 60, gain: 0.5 });
          push({ startMs: base + e.startMs, type: e.effect === 'highlight-sweep' ? 'marker' : scratch, durationMs: e.drawMs, gain: 0.55,
            strokes: strokes && strokes.length ? strokes : [[0, e.drawMs]] });
        }
        if (e.effect === 'pop') { push({ startMs: base + e.startMs, type: 'pop', durationMs: 320, gain: 0.6 }); }
        if (e.effect === 'slide') { push({ startMs: base + e.startMs, type: 'whoosh', durationMs: Math.max(300, e.drawMs), gain: 0.25 }); }
        var ding = e.effect === 'count' || (e.kind === 'icon' && DING_RE.test(e.icon || '')) || (e.kind === 'text' && /^\s*[✓✔☑✅]/.test(e.text || '')) ||
          /check/i.test(e.lib || '');
        if (ding) { push({ startMs: base + e.endMs, type: 'ding', durationMs: 1100, gain: 0.5 }); }
        if (e.exit && e.exit.effect === 'erase') { push({ startMs: base + e.exit.start, type: 'erase', durationMs: e.exit.end - e.exit.start, gain: 0.45 }); }
        (e.emphases || []).forEach(function (m) {
          if (m.mark) {
            push({ startMs: base + m.start, type: 'tap', durationMs: 60, gain: 0.45 });
            push({ startMs: base + m.start, type: scratch, durationMs: m.end - m.start, gain: 0.5, strokes: [[0, m.end - m.start]] });
          } else if (m.type === 'pop') { push({ startMs: base + m.start, type: 'pop', durationMs: 320, gain: 0.55 }); }
        });
        (e.motions || []).forEach(function (m) {
          if (m.type === 'jump') {
            for (var j = 0; m.start + j * m.cycle < m.end && j < 500; j++) { push({ startMs: base + m.start + j * m.cycle + m.cycle * 0.8, type: 'tap', durationMs: 60, gain: 0.35 }); } // cap-ok: repeat count guard
          } else if (m.type === 'walk-in' || m.type === 'walk-out') {
            var steps = Math.max(2, Math.round(m.cycle / 330));
            for (var k = 0; k < steps; k++) { push({ startMs: base + m.start + (k + 0.5) * m.cycle / steps, type: 'tap', durationMs: 50, gain: 0.18 }); }
          }
        });
      });
    });
    out.sort(function (a, b) { return a.startMs - b.startMs || SFX_TYPES.indexOf(a.type) - SFX_TYPES.indexOf(b.type); });
    return out;
  }

  return {
    MOTIONS: MOTIONS, EMPHASIS: EMPHASIS, MARKS: MARKS, NEW_TRANSITIONS: NEW_TRANSITIONS, SKINS: SKINS, PARTS: PARTS,
    MOTION_MS: MOTION_MS, EMPHASIS_MS: EMPHASIS_MS, SFX_TYPES: SFX_TYPES, LOOP_BLINK: LOOP_BLINK,
    normMotion: normMotion, normEmphasis: normEmphasis, normCameraPath: normCameraPath, normHandStyle: normHandStyle, normSfx: normSfx,
    normKey: normKey,
    motionTimes: motionTimes, planScene: planScene, hasPart: hasPart,
    partsInfo: partsInfo, applyParts: applyParts, poseAt: poseAt, mouthOpen: mouthOpen,
    markGeometry: markGeometry,
    morphKeyOf: morphKeyOf, morphPairs: morphPairs, morphSame: morphSame, lerpBox: lerpBox, boxMap: boxMap,
    hasCameraPath: hasCameraPath, cameraPathAt: cameraPathAt, boardCurve: boardCurve,
    travelArc: travelArc, tremble: tremble, speedWarp: speedWarp, restPoint: restPoint,
    sfxTrack: sfxTrack, easeInOut: easeInOut, hashStr: hashStr, rng: rng
  };
}));
