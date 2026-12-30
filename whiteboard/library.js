/*
 * ✏️ Whiteboard animation — content library (own artwork, nothing third-party). Classic script
 * (self.SNEWhiteboardLibrary) + module.exports. No DOM, no network.
 *
 * - characters (48, rigged: <g data-part data-pivot> groups head / eyes / brows / mouth / body / arm-left / arm-right /
 *   legs / prop; 7 expressions, 14 poses for the standing people) and props (70): single-colour line-art SVG (fill none, round strokes, no text), written in a small
 *   spec language ('M.. L.. Q.. C.. Z' paths with absolute commands only, 'c cx cy r', 'e cx cy rx ry',
 *   'r x y w h rx'; '|n' = own stroke width) so people can be composed, moved, scaled and mirrored as numbers —
 *   never with SVG transforms (the engine's hand would not follow them);
 * - callouts (bubbles, sticky notes, frames, tags, numbers, badges) and arrows as builders sized to a text / two points;
 * - scene templates (24) that lay out a title + items for 16:9, 1:1 and 9:16 with nothing overlapping or cut
 *   (boxes shrink until checkLayout passes; text never below MIN_TEXT px on a 1080 board — items that don't fit come
 *   back as `overflow` for a next scene);
 * - search / element / templateFor / categories / list / recolor / checkLayout.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEWhiteboardLibrary = api; }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var CORE = null;
  function core() {
    if (CORE) { return CORE; }
    var c = (root && root.SNEWhiteboard) || (typeof self !== 'undefined' && self.SNEWhiteboard) || null;
    if (!c && typeof require === 'function') { try { c = require('../shared/whiteboard-core.js'); } catch (_) { c = null; } }
    if (c) { CORE = c; }
    return c;
  }
  var FALLBACK = {
    SIZES: { hd: { w: 1920, h: 1080 }, square: { w: 1080, h: 1080 }, vertical: { w: 1080, h: 1920 }, ppt: { w: 1600, h: 900 } },
    CHAR_W: { hand: 0.56, sans: 0.53, serif: 0.5 }, LINE_H: 1.28,
    DEFAULT_PALETTE: ['#1f2937', '#e20074', '#2563eb', '#16a34a', '#f59e0b', '#dc2626']
  };
  function C(name) { var c = core(); return c && c[name] != null ? c[name] : FALLBACK[name]; }

  // ── small helpers ──
  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function str(v) { return v == null ? '' : String(v); }
  function r1(n) { return Math.round(n * 10) / 10; }
  function f2(n) { return String(Math.round(n * 100) / 100); }
  function hex(v) {
    var s = str(v).trim();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) { s = '#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3); }
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : null;
  }
  function sizeOf(size) {
    var S = C('SIZES');
    if (typeof size === 'string' && S[size]) { return { w: S[size].w, h: S[size].h }; }
    if (isObj(size) && size.w > 0 && size.h > 0) { return { w: +size.w, h: +size.h }; }
    return { w: S.hd.w, h: S.hd.h };
  }
  function sizeKey(S) {
    var all = C('SIZES'), k;
    for (k in all) { if (all[k].w === S.w && all[k].h === S.h) { return k; } }
    return null;
  }

  // ── spec language: parse, transform, emit ──
  function tokens(spec) { return str(spec).match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) || []; }
  /** one spec → {type: path|c|e|r, sw, d | nums} */
  function parse(spec) {
    var s = str(spec), sw = null, bar = s.indexOf('|');
    if (bar >= 0) { sw = +s.slice(bar + 1); s = s.slice(0, bar); }
    var t = s.trim(), first = t.charAt(0);
    if ((first === 'c' || first === 'e' || first === 'r') && t.charAt(1) === ' ') {
      return { type: first, sw: sw, nums: t.slice(2).trim().split(/\s+/).map(Number) };
    }
    var tk = tokens(t), cmds = [], cur = null, i;
    for (i = 0; i < tk.length; i++) {
      if (/[A-Za-z]/.test(tk[i])) { cur = { c: tk[i].toUpperCase(), n: [] }; cmds.push(cur); }
      else if (cur) { cur.n.push(+tk[i]); }
    }
    return { type: 'path', sw: sw, cmds: cmds };
  }
  function tp(t, x, y) {
    var X = t.flip ? (t.fw - x) : x;
    return [t.dx + X * t.s, t.dy + y * t.s];
  }
  function unparse(p) {
    var tail = p.sw != null ? ' |' + f2(p.sw) : '';
    if (p.type !== 'path') { return p.type + ' ' + p.nums.map(f2).join(' ') + tail; }
    return p.cmds.map(function (c) { return c.c + c.n.map(f2).join(' '); }).join(' ') + tail;
  }
  /**
   * rig groups: a spec list may hold {part, pivot: [x, y], items: [...]} objects (character rigging: head, eyes,
   * mouth, brows, arm-left, arm-right, legs, body, prop). They become <g data-part data-pivot> in the markup; a
   * mirror swaps arm-left / arm-right (the names are the viewer's left / right in the picture).
   */
  function G(part, px, py, items) { return { part: part, pivot: [px, py], items: (items || []).filter(function (x) { return x != null; }) }; }
  function isGroup(x) { return !!x && typeof x === 'object' && Array.isArray(x.items); }
  function leafCount(items) { return items.reduce(function (n, x) { return n + (isGroup(x) ? leafCount(x.items) : 1); }, 0); }
  var MIRROR_PART = { 'arm-left': 'arm-right', 'arm-right': 'arm-left' };
  /** move / scale / mirror specs as numbers: t = {dx, dy, s, flip, fw (mirror width)} */
  function xf(specs, t) {
    t = { dx: t.dx || 0, dy: t.dy || 0, s: t.s == null ? 1 : t.s, flip: !!t.flip, fw: t.fw || 200 };
    return specs.map(function (spec) {
      if (isGroup(spec)) {
        var pv = tp(t, spec.pivot[0], spec.pivot[1]);
        return { part: t.flip && MIRROR_PART[spec.part] ? MIRROR_PART[spec.part] : spec.part, pivot: pv, items: xf(spec.items, t) };
      }
      var p = parse(spec), n = p.nums, q;
      if (p.type === 'c') { q = tp(t, n[0], n[1]); p.nums = [q[0], q[1], n[2] * t.s]; }
      else if (p.type === 'e') { q = tp(t, n[0], n[1]); p.nums = [q[0], q[1], n[2] * t.s, n[3] * t.s]; }
      else if (p.type === 'r') {
        var a = tp(t, n[0], n[1]), b = tp(t, n[0] + n[2], n[1] + n[3]);
        p.nums = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), (n[4] || 0) * t.s];
      } else {
        p.cmds.forEach(function (c) {
          for (var i = 0; i + 1 < c.n.length; i += 2) { q = tp(t, c.n[i], c.n[i + 1]); c.n[i] = q[0]; c.n[i + 1] = q[1]; }
        });
      }
      if (p.sw != null) { p.sw = p.sw * t.s; }
      return unparse(p);
    });
  }
  function leafXml(spec) {
    if (isGroup(spec)) {
      if (!spec.items.length) { return ''; }
      return '<g data-part="' + spec.part + '" data-pivot="' + f2(spec.pivot[0]) + ' ' + f2(spec.pivot[1]) + '">' + spec.items.map(leafXml).join('') + '</g>';
    }
    var p = parse(spec), n = p.nums, sw = p.sw != null ? ' stroke-width="' + f2(p.sw) + '"' : '';
    if (p.type === 'c') { return '<circle cx="' + f2(n[0]) + '" cy="' + f2(n[1]) + '" r="' + f2(n[2]) + '"' + sw + '/>'; }
    if (p.type === 'e') { return '<ellipse cx="' + f2(n[0]) + '" cy="' + f2(n[1]) + '" rx="' + f2(n[2]) + '" ry="' + f2(n[3]) + '"' + sw + '/>'; }
    if (p.type === 'r') {
      return '<rect x="' + f2(n[0]) + '" y="' + f2(n[1]) + '" width="' + f2(n[2]) + '" height="' + f2(n[3]) + '"' +
        (n[4] ? ' rx="' + f2(n[4]) + '"' : '') + sw + '/>';
    }
    return '<path d="' + unparse({ type: 'path', cmds: p.cmds }) + '"' + sw + '/>';
  }
  /** specs → standalone line-art SVG markup */
  function svgOf(specs, vb, color, sw) {
    var col = hex(color) || '#1f2937';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + f2(vb[0]) + ' ' + f2(vb[1]) + '" fill="none" stroke="' + col +
      '" stroke-width="' + f2(sw || 5) + '" stroke-linecap="round" stroke-linejoin="round">' + specs.map(leafXml).join('') + '</svg>';
  }
  /** a markup's stroke colour replaced (fill / stroke attributes that hold a hex colour) */
  function recolor(markup, color) {
    var col = hex(color);
    if (!col) { return str(markup); }
    return str(markup).replace(/(stroke|fill)="#[0-9a-fA-F]{3,8}"/g, function (_, a) { return a + '="' + col + '"'; });
  }

  // ── people (frame 200 × 320; head centre 100,56; neck 100,92; shoulders 78 / 122,110; hip 100,198) ──
  var CAP = 'M68 58 C62 6 138 6 132 58';
  var HAIR = {
    short: [CAP, 'M70 41 Q86 26 102 35 Q116 26 130 41'],
    long: [CAP, 'M70 41 Q86 26 102 35 Q116 26 130 41', 'M68 58 Q62 86 66 110', 'M132 58 Q138 86 134 110'],
    bun: [CAP, 'c 100 13 10', 'M74 40 Q100 27 126 40'],
    curly: ['M69 64 Q57 50 67 39 Q63 22 82 21 Q90 7 105 15 Q121 7 128 25 Q144 31 134 46 Q145 57 131 65'],
    ponytail: [CAP, 'M72 40 Q100 27 128 40', 'M131 38 Q164 44 158 84 Q155 100 143 104'],
    spiky: ['M69 52 L70 30 L82 36 L88 16 L98 30 L106 12 L114 30 L124 18 L126 36 L134 30 L131 52'],
    side: [CAP, 'M70 50 Q78 28 128 40'],
    bald: [],
    hardhat: ['M64 50 Q64 10 100 10 Q136 10 136 50', 'M56 51 L144 51', 'M100 10 L100 26 |4'],
    afro: ['M67 70 Q53 66 57 52 Q48 38 61 29 Q61 12 80 13 Q90 1 104 7 Q120 1 129 15 Q147 15 143 31 Q155 41 147 54 Q151 67 133 70'],
    hijab: ['M66 66 Q58 14 100 12 Q142 14 134 66 Q136 100 112 106 L88 106 Q64 100 66 66', 'M72 60 Q72 28 100 26 Q128 28 128 60'],
    braids: [CAP, 'M70 41 Q86 26 102 35 Q116 26 130 41', 'M67 62 L60 76 L69 86 L60 98 L68 110', 'M133 62 L140 76 L131 86 L140 98 L132 110'],
    grey: ['M68 60 Q62 44 74 38', 'M132 60 Q138 44 126 38', 'M84 30 Q100 24 116 30 |3']
  };
  var EYES = {
    dot: ['c 89 57 3', 'c 111 57 3'], happy: ['M83 59 Q89 51 95 59', 'M105 59 Q111 51 117 59'], wide: ['c 89 56 5', 'c 111 56 5'],
    up: ['c 92 53 3', 'c 114 53 3'], wink: ['c 89 57 3', 'M105 58 Q111 53 117 58'], closed: ['M83 57 Q89 61 95 57', 'M105 57 Q111 61 117 57']
  };
  var MOUTH = {
    smile: 'M88 70 Q100 80 112 70', grin: 'M86 68 Q100 88 114 68 Z', neutral: 'M92 73 L108 73',
    frown: 'M90 77 Q100 68 110 77', o: 'c 100 74 5', wavy: 'M88 74 Q94 69 100 74 Q106 79 112 74', side: 'M94 75 Q103 72 110 75',
    shout: 'M89 70 Q100 66 111 70 Q108 84 100 84 Q92 84 89 70 Z'
  };
  var BROWS = {
    up: ['M81 44 Q89 38 96 43', 'M104 43 Q111 38 119 44'],
    high: ['M80 40 Q89 33 97 39', 'M103 39 Q111 33 120 40'],
    think: ['M82 46 L95 44', 'M105 42 Q112 37 119 41'],
    worry: ['M82 43 L95 47', 'M105 47 L118 43'],
    angry: ['M81 41 L96 48', 'M104 48 L119 41'],
    sad: ['M82 47 L95 42', 'M105 42 L118 47']
  };
  /** expressions = swappable face parts (eyes / mouth / brows; brows null = none) */
  var EXPRESSIONS = {
    happy: { eyes: 'happy', mouth: 'grin', brows: 'up' },
    neutral: { eyes: 'dot', mouth: 'neutral', brows: null },
    sad: { eyes: 'dot', mouth: 'frown', brows: 'sad' },
    surprised: { eyes: 'wide', mouth: 'o', brows: 'high' },
    angry: { eyes: 'dot', mouth: 'shout', brows: 'angry' },
    thinking: { eyes: 'up', mouth: 'side', brows: 'think' },
    wink: { eyes: 'wink', mouth: 'smile', brows: 'up' }
  };
  var TORSO = {
    full: ['M76 104 Q100 92 124 104 L122 196 Q100 202 78 196 Z'],
    dress: ['M76 104 Q100 92 124 104 L134 196 Q100 206 66 196 Z'],
    desk: ['M77 150 L76 104 Q100 92 124 104 L123 150'],
    top: ['M77 112 L76 104 Q100 92 124 104 L123 112', 'M78 174 L78 196 Q100 202 122 196 L122 174'],
    none: []
  };
  // right arm poses (shoulder at 122,110); the left arm is the same mirrored
  var ARM = {
    down: ['M122 110 Q140 150 138 188', 'c 137 196 6.5'],
    hip: ['M122 110 L152 140 L128 164', 'c 124 167 6.5'],
    wave: ['M122 110 Q156 98 158 56', 'c 160 48 6.5', 'M172 36 Q180 46 176 58 |3', 'M182 28 Q192 42 186 60 |3'],
    up: ['M122 110 Q150 82 150 40', 'c 151 32 6.5'],
    point: ['M122 110 Q150 118 174 110', 'c 181 109 7', 'M188 107 L197 105'],
    pointup: ['M122 110 Q148 100 150 62', 'c 150 55 6.5', 'M151 48 L152 30 |4.5'],
    thumb: ['M122 110 Q152 126 160 106', 'r 152 88 22 20 6', 'M157 88 L157 70 Q159 63 165 66 L166 88 |4.5'],
    chin: ['M122 110 L148 148 L114 100', 'c 109 96 6.5'],
    face: ['M122 110 L146 138 L120 76', 'M96 64 Q100 50 118 54 Q128 58 124 72 Q110 78 98 72 Z'],
    head: ['M122 110 L156 84 L137 57', 'c 134 50 6.5'],
    type: ['M122 110 Q140 140 126 148', 'c 124 152 7'],
    hold: ['M122 110 L142 148 L116 158', 'c 110 158 6.5'],
    phone: ['M122 110 L150 142 L134 88', 'c 132 82 6.5'],
    shrug: ['M122 110 L150 134 L164 106', 'c 167 99 6.5'],
    open: ['M122 110 Q150 122 168 102', 'c 174 97 6.5'],
    shake: ['M122 110 Q146 140 168 146', 'c 175 147 6.5'],
    back: ['M122 110 Q146 128 158 156', 'c 161 163 6.5'],
    mag: ['M122 110 Q146 112 150 96', 'c 152 90 6.5'],
    doc: ['M122 110 L148 136 L142 148', 'c 139 151 7'],
    reach: ['M122 110 Q148 88 158 52', 'c 160 44 6.5'],
    sign: ['M122 110 L152 82 L150 22', 'c 150 15 6.5'],
    carry: ['M122 110 L146 146 L130 166', 'c 126 168 6.5'],
    marker: ['M122 110 Q152 104 168 72', 'c 172 66 6.5', 'M177 61 L188 48 |5'],
    tuck: ['M122 110 Q142 140 132 170', 'c 128 174 6.5'],
    cane: ['M122 110 Q144 150 150 184', 'c 151 190 6.5'],
    none: []
  };
  var LEGS = {
    stand: ['M90 198 L88 250 L86 298 L70 300', 'M110 198 L112 250 L114 298 L130 300'],
    walk: ['M90 198 L80 250 L70 296 L54 298', 'M110 198 L120 248 L134 292 L150 290'],
    walk2: ['M110 198 L120 250 L130 296 L146 298', 'M90 198 L80 248 L66 292 L50 290'],
    run: ['M92 198 L70 232 L46 250 L38 238', 'M108 198 L132 238 L120 290 L138 296'],
    sit: ['M86 198 L84 296 L70 298', 'M114 198 L116 296 L130 298'],
    chair: ['M90 196 L146 198 L148 292 L166 296', 'M110 198 L158 204 L160 294 L178 298'],
    wheel: ['M88 196 L134 200 L136 262 L152 266', 'M110 198 L146 204 L148 262 L164 266'],
    none: []
  };
  /** poses = arm / leg sets for the standing people ({left, right, legs}) */
  var POSES = {
    stand: { left: 'down', right: 'down', legs: 'stand' }, wave: { right: 'wave' }, point: { right: 'point' },
    'point-up': { right: 'pointup' }, 'thumbs-up': { right: 'thumb' }, shrug: { left: 'shrug', right: 'shrug' },
    hips: { left: 'hip', right: 'hip' }, cheer: { left: 'up', right: 'up' }, think: { right: 'chin' }, present: { right: 'open' },
    walk: { left: 'back', right: 'down', legs: 'walk' }, run: { left: 'up', right: 'back', legs: 'run' }, facepalm: { right: 'face' },
    stressed: { left: 'head', right: 'head' }
  };
  var EXTRAS = {
    collar: ['M88 101 L100 113 L112 101'],
    tie: ['M88 101 L100 109 L112 101', 'M100 109 L94 119 L100 152 L106 119 Z'],
    glasses: ['c 89 57 9 |4', 'c 111 57 9 |4', 'M98 57 L102 57 |4'],
    headset: ['M66 54 Q66 14 100 14 Q134 14 134 54', 'r 58 46 12 22 5', 'r 130 46 12 22 5', 'M64 68 Q70 86 90 84 |4', 'c 94 84 4'],
    beard: ['M70 66 Q74 98 100 100 Q126 98 130 66'],
    mustache: ['M88 66 Q94 61 100 65 Q106 61 112 66 |4'],
    buttons: ['c 100 132 2.5', 'c 100 156 2.5'],
    badge: ['M88 101 L100 140 L112 101 |3', 'r 90 140 20 26 3', 'M94 150 L106 150 |3', 'M94 157 L103 157 |3']
  };
  function face(o) {
    var x = EXPRESSIONS[o.expression] || null, eyes = o.eyes || 'dot', mouth = o.mouth || 'smile', brows = o.brows || null;
    if (x) { eyes = x.eyes; mouth = x.mouth; brows = x.brows; }
    return { eyes: eyes, mouth: mouth, brows: brows };
  }
  function faceParts(o) {
    var f = face(o);
    return [G('eyes', 100, 57, EYES[f.eyes] || EYES.dot), f.brows ? G('brows', 100, 44, BROWS[f.brows] || []) : null, G('mouth', 100, 74, [MOUTH[f.mouth] || MOUTH.smile])];
  }
  function withPose(o) {
    var p = o.pose && POSES[o.pose], out = {}, k;
    for (k in o) { if (Object.prototype.hasOwnProperty.call(o, k)) { out[k] = o[k]; } }
    if (p) { for (k in p) { out[k] = p[k]; } }
    return out;
  }
  /** a person as rig groups (frame 200 × 320): head (eyes, brows, mouth) → body → arms → legs */
  function person(o) {
    o = withPose(o || {});
    var head = ['c 100 56 32'].concat(HAIR[o.hair || 'short'] || []).concat(faceParts(o));
    (o.extras || []).forEach(function (x) { if (/^(glasses|headset|beard|mustache)$/.test(x)) { head = head.concat(EXTRAS[x]); } });
    var body = ['M100 88 L100 97'].concat(TORSO[o.torso || 'full']);
    (o.extras || []).forEach(function (x) { if (/^(collar|tie|buttons|badge)$/.test(x)) { body = body.concat(EXTRAS[x]); } });
    var L = ARM[o.left || 'down'] || [], R = ARM[o.right || 'down'] || [], legs = LEGS[o.legs || 'stand'] || [];
    var out = [G('head', 100, 92, head), G('body', 100, 198, body)];
    if (L.length) { out.push(G('arm-left', 78, 110, xf(L, { flip: true, fw: 200 }))); }
    if (R.length) { out.push(G('arm-right', 122, 110, R)); }
    if (legs.length) { out.push(G('legs', 100, 198, legs)); }
    return out;
  }
  /** head + shoulders (frame 200 × 180) */
  function bust(o) {
    o = o || {};
    var head = ['c 100 56 32'].concat(HAIR[o.hair || 'short'] || []).concat(faceParts(o));
    if (o.glasses) { head = head.concat(EXTRAS.glasses); }
    return [G('head', 100, 92, head), G('body', 100, 180, ['M100 88 L100 97', 'M56 180 Q56 112 100 102 Q144 112 144 180'])];
  }
  function M(base, o) {
    var out = {}, k;
    for (k in base) { out[k] = base[k]; }
    if (o && o.expression) { out.expression = o.expression; }
    if (o && o.pose && base.__posable) { out.pose = o.pose; }
    return out;
  }
  function E(o) { return { expression: o && o.expression }; }
  function P(id, base) { base.__posable = true; return function (o) { return person(M(base, o)); }; }

  /** character: make(o {expression, pose}) → rig groups; flags {posable} */
  function ch(id, name, tags, vb, make, cat) {
    var specs = make({});
    return { id: id, name: name, tags: tags, vb: vb, make: make, specs: specs, category: cat, sw: 5, posable: !!make.posable };
  }
  function posable(fn) { fn.posable = true; return fn; }
  var CHARACTERS = [
    ch('standing', 'Person standing', ['person', 'standing', 'neutral', 'idle', 'user'], [200, 320],
      posable(P('standing', { hair: 'short', extras: ['collar'] })), 'people'),
    ch('waving', 'Person waving', ['person', 'wave', 'hello', 'greeting', 'welcome', 'hi'], [200, 320],
      posable(P('waving', { hair: 'long', mouth: 'grin', right: 'wave' })), 'people'),
    ch('thinking', 'Person thinking', ['person', 'thinking', 'idea', 'wonder', 'consider', 'question'], [200, 320], function (o) {
      return person(M({ hair: 'side', brows: 'think', mouth: 'neutral', right: 'chin', left: 'hold' }, o)).concat([G('prop', 165, 20, ['c 150 32 4', 'c 165 19 6', 'c 183 8 7'])]);
    }, 'emotions'),
    ch('pointing-right', 'Person pointing right', ['person', 'point', 'right', 'show', 'explain', 'this'], [200, 320],
      posable(P('pr', { hair: 'spiky', right: 'point', extras: ['collar'] })), 'people'),
    ch('pointing-left', 'Person pointing left', ['person', 'point', 'left', 'show', 'explain', 'this'], [200, 320], function (o) {
      return xf(person(M({ hair: 'spiky', right: 'point', extras: ['collar'] }, o)), { flip: true, fw: 200 });
    }, 'people'),
    ch('presenting', 'Person presenting at a board', ['person', 'present', 'presentation', 'board', 'teacher', 'training', 'chart', 'talk'], [360, 320], function (o) {
      return person(M({ hair: 'bun', right: 'point', left: 'hip', extras: ['collar'] }, o)).concat([G('prop', 280, 160, [
        'r 210 30 140 112 6', 'M240 142 L226 300', 'M320 142 L334 300', 'M226 122 L250 98 L276 110 L330 58', 'M314 58 L330 58 L330 74',
        'M226 54 L262 54 |3', 'M226 70 L250 70 |3'])]);
    }, 'work'),
    ch('laptop', 'Person at a laptop', ['person', 'laptop', 'computer', 'work', 'typing', 'office', 'remote', 'desk'], [200, 320], function (o) {
      return person(M({ hair: 'short', torso: 'desk', left: 'type', right: 'type', legs: 'none' }, o)).concat([G('prop', 100, 212, [
        'r 58 150 84 56 6', 'c 100 178 6', 'M14 212 L186 212', 'M28 212 L28 306', 'M172 212 L172 306'])]);
    }, 'work'),
    ch('phone', 'Person on the phone', ['person', 'phone', 'call', 'talk', 'contact', 'support', 'mobile'], [200, 320], function (o) {
      return person(M({ hair: 'ponytail', right: 'phone', left: 'hip' }, o)).concat([G('prop', 132, 65, ['r 124 50 16 30 4'])]);
    }, 'work'),
    ch('celebrating', 'Person celebrating', ['person', 'celebrate', 'success', 'win', 'happy', 'yay', 'done', 'joy'], [200, 320], function (o) {
      return person(M({ hair: 'curly', eyes: 'happy', mouth: 'grin', left: 'up', right: 'up' }, o)).concat([G('prop', 100, 60, [
        'M22 40 L32 52 |3', 'M178 18 L188 6 |3', 'M24 96 L12 102 |3', 'M178 92 L192 98 |3', 'M14 60 L26 64 |3', 'M184 58 L194 50 |3'])]);
    }, 'emotions'),
    ch('confused', 'Person confused', ['person', 'confused', 'question', 'unsure', 'problem', 'lost', 'why', 'help'], [200, 320], function (o) {
      return person(M({ hair: 'short', brows: 'up', mouth: 'wavy', left: 'shrug', right: 'shrug' }, o)).concat([G('prop', 161, 28, [
        'M148 18 Q148 4 161 4 Q174 4 174 17 Q174 28 161 32 L161 42', 'c 161 52 3'])]);
    }, 'emotions'),
    ch('stressed', 'Person stressed', ['person', 'stress', 'stressed', 'worried', 'overload', 'pressure', 'deadline', 'busy'], [200, 320], function (o) {
      return person(M({ hair: 'spiky', brows: 'worry', mouth: 'wavy', left: 'head', right: 'head' }, o)).concat([G('prop', 100, 40, [
        'M167 20 Q159 34 167 41 Q175 34 167 20 Z', 'M33 20 Q25 34 33 41 Q41 34 33 20 Z', 'M178 64 Q172 74 178 79 Q184 74 178 64 Z'])]);
    }, 'emotions'),
    ch('team', 'Team of three', ['team', 'group', 'people', 'colleagues', 'together', 'staff', 'crew'], [360, 320], function (o) {
      return xf(person(M({ hair: 'long', mouth: 'smile' }, E(o))), { s: 0.72, dx: 0, dy: 88 })
        .concat(xf(person(M({ hair: 'short', mouth: 'grin', extras: ['tie'] }, E(o))), { s: 0.72, dx: 108, dy: 88 }))
        .concat(xf(person(M({ hair: 'curly', mouth: 'smile' }, E(o))), { s: 0.72, dx: 216, dy: 88 }));
    }, 'groups'),
    ch('handshake', 'Two people shaking hands', ['handshake', 'deal', 'agreement', 'partner', 'partnership', 'welcome', 'onboarding'], [330, 320], function (o) {
      return person(M({ hair: 'short', right: 'shake', extras: ['tie'] }, E(o)))
        .concat(xf(person(M({ hair: 'bun', right: 'shake' }, E(o))), { flip: true, fw: 200, dx: 130 }));
    }, 'groups'),
    ch('agent', 'Service desk agent with headset', ['agent', 'service desk', 'support', 'headset', 'help desk', 'call center', 'operator'], [260, 320], function (o) {
      return person(M({ hair: 'bald', torso: 'desk', left: 'type', right: 'type', legs: 'none', extras: ['headset'] }, o)).concat([G('prop', 130, 212, [
        'r 176 108 74 54 5', 'M213 162 L213 180', 'M196 182 L230 182', 'r 70 192 62 10 3', 'M10 212 L252 212', 'M26 212 L26 306', 'M236 212 L236 306'])]);
    }, 'work'),
    ch('customer', 'Customer at a counter', ['customer', 'counter', 'shop', 'service', 'reception', 'client', 'request'], [360, 320], function (o) {
      return person(M({ hair: 'ponytail', right: 'open' }, o)).concat([G('prop', 275, 238, [
        'r 200 170 150 136 6', 'M200 204 L350 204', 'M266 170 Q266 146 284 146 Q302 146 302 170', 'M284 146 L284 138', 'r 226 228 98 46 6', 'M242 244 L306 244 |3', 'M242 258 L290 258 |3'])]);
    }, 'work'),
    ch('manager', 'Manager with a clipboard', ['manager', 'clipboard', 'boss', 'lead', 'plan', 'review', 'checklist'], [200, 320], function (o) {
      return person(M({ hair: 'side', left: 'down', right: 'hip', extras: ['tie', 'glasses'] }, o)).concat([G('prop', 37, 210, [
        'r 14 182 46 62 4', 'r 27 176 20 10 3', 'M22 202 L26 206 L32 198 |3', 'M38 202 L52 202 |3', 'M22 220 L26 224 L32 216 |3', 'M38 220 L52 220 |3'])]);
    }, 'work'),
    ch('developer', 'Developer at a code screen', ['developer', 'code', 'coding', 'programmer', 'software', 'script', 'engineer', 'it'], [320, 320], function (o) {
      return person(M({ hair: 'spiky', right: 'none', left: 'down', legs: 'sit', extras: ['glasses'] }, o)).concat([
        G('arm-right', 122, 110, ['M122 110 Q160 150 184 174', 'c 190 178 6.5']),
        G('prop', 240, 196, ['M60 206 L140 206', 'M66 206 L64 304', 'M134 206 L136 304',
          'M172 196 L314 196', 'M186 196 L186 306', 'M300 196 L300 306', 'r 196 78 108 78 6', 'M250 156 L250 184', 'M232 186 L268 186',
          'M222 102 L212 114 L222 126 |4', 'M240 98 L232 130 |4', 'M250 102 L260 114 L250 126 |4', 'M270 104 L292 104 |3', 'M270 116 L286 116 |3', 'M270 128 L294 128 |3'])]);
    }, 'tech'),
    ch('engineer', 'Support engineer fixing a server', ['engineer', 'server', 'fix', 'repair', 'maintenance', 'wrench', 'it', 'infrastructure', 'support'], [340, 320], function (o) {
      return person(M({ hair: 'hardhat', right: 'none', left: 'hip' }, o)).concat([
        G('arm-right', 122, 110, ['M122 110 Q156 128 176 120', 'c 182 118 6.5']),
        G('prop', 282, 170, ['M188 114 L210 104', 'M210 104 Q214 90 228 92 L220 102 L228 112 Q216 118 210 104',
          'r 236 34 92 272 8', 'r 248 50 68 52 4', 'r 248 116 68 52 4', 'r 248 182 68 52 4', 'c 262 76 4', 'c 262 142 4', 'c 262 208 4',
          'M276 76 L304 76 |3', 'M276 142 L304 142 |3', 'M276 208 L304 208 |3', 'M282 260 L304 282 |3'])]);
    }, 'tech'),
    ch('magnifier', 'Person with a magnifier', ['search', 'magnifier', 'investigate', 'find', 'analyse', 'analysis', 'detective', 'research', 'look'], [200, 320], function (o) {
      return person(M({ hair: 'short', right: 'mag', brows: 'think', mouth: 'o' }, o)).concat([G('prop', 160, 70, ['c 176 44 24', 'M156 82 L164 65', 'M164 38 Q166 30 174 28 |3'])]);
    }, 'work'),
    ch('idea', 'Person with a lightbulb idea', ['idea', 'lightbulb', 'insight', 'solution', 'innovation', 'eureka', 'creative', 'answer'], [200, 380], function (o) {
      return xf(person(M({ hair: 'long', eyes: 'happy', mouth: 'grin', right: 'reach' }, o)), { dy: 60 }).concat([G('prop', 100, 40, [
        'M100 4 Q130 4 130 32 Q130 48 118 56 L116 64 L84 64 L82 56 Q70 48 70 32 Q70 4 100 4 Z', 'M86 72 L114 72',
        'M92 50 L96 34 L100 42 L104 34 L108 50 |3', 'M58 20 L46 14 |3', 'M142 20 L154 14 |3', 'M60 46 L48 50 |3', 'M140 46 L152 50 |3'])]);
    }, 'emotions'),
    ch('climbing', 'Person climbing steps', ['climb', 'steps', 'stairs', 'progress', 'growth', 'career', 'improve', 'goal', 'level'], [320, 320], function (o) {
      return xf(person(M({ hair: 'short', right: 'reach', left: 'back', legs: 'none' }, o)).concat([
        G('legs', 100, 198, ['M90 198 L84 250 L80 298 L64 300', 'M110 198 L146 192 L150 218 L166 218'])]), { s: 0.62, dx: 65, dy: 77 }).concat([G('prop', 160, 240, [
        'M10 312 L80 312 L80 262 L150 262 L150 212 L220 212 L220 162 L310 162', 'M290 162 L290 112', 'M290 114 L314 122 L290 130'])]);
    }, 'people'),
    ch('running', 'Person running', ['run', 'running', 'fast', 'speed', 'quick', 'hurry', 'sprint', 'agile'], [200, 320], function (o) {
      return person(M({ hair: 'ponytail', mouth: 'grin', right: 'back', left: 'up', legs: 'run' }, o)).concat([G('prop', 18, 160, ['M6 130 L30 130 |3', 'M2 160 L26 160 |3', 'M10 190 L32 190 |3'])]);
    }, 'people'),
    ch('reading', 'Person reading a document', ['read', 'reading', 'document', 'report', 'study', 'learn', 'paper', 'review'], [200, 320], function (o) {
      return person(M({ hair: 'bun', torso: 'top', left: 'doc', right: 'doc', extras: ['glasses'] }, o)).concat([G('prop', 100, 143, [
        'r 62 112 76 62 4', 'M74 128 L126 128 |3', 'M74 142 L120 142 |3', 'M74 156 L112 156 |3'])]);
    }, 'people'),
    ch('meeting', 'People in a meeting', ['meeting', 'table', 'discussion', 'workshop', 'team', 'conference', 'standup'], [360, 300], function (o) {
      return xf(bust(M({ hair: 'long' }, E(o))), { s: 0.7, dx: 0, dy: 84 }).concat(xf(bust(M({ hair: 'short', glasses: true, mouth: 'grin' }, E(o))), { s: 0.7, dx: 110, dy: 84 }))
        .concat(xf(bust(M({ hair: 'curly' }, E(o))), { s: 0.7, dx: 220, dy: 84 })).concat([G('prop', 180, 250, [
          'M10 210 L350 210', 'M32 210 L32 296', 'M328 210 L328 296', 'r 150 194 60 12 3', 'M60 202 L100 202 |3', 'M262 202 L300 202 |3'])]);
    }, 'groups'),
    ch('crowd', 'A crowd', ['crowd', 'audience', 'people', 'users', 'customers', 'community', 'public'], [360, 236], function (o) {
      return xf(bust(M({ hair: 'spiky' }, E(o))), { s: 0.56, dx: -4, dy: 0 }).concat(xf(bust(M({ hair: 'bun' }, E(o))), { s: 0.56, dx: 84, dy: -4 }))
        .concat(xf(bust(M({ hair: 'side' }, E(o))), { s: 0.56, dx: 172, dy: 0 })).concat(xf(bust(M({ hair: 'ponytail' }, E(o))), { s: 0.56, dx: 260, dy: -4 }))
        .concat(xf(bust(M({ hair: 'long', mouth: 'grin' }, E(o))), { s: 0.7, dx: 26, dy: 106 }))
        .concat(xf(bust(M({ hair: 'short' }, E(o))), { s: 0.7, dx: 110, dy: 102 }))
        .concat(xf(bust(M({ hair: 'curly' }, E(o))), { s: 0.7, dx: 194, dy: 106 }));
    }, 'groups'),
    ch('robot', 'Friendly robot assistant', ['robot', 'ai', 'assistant', 'bot', 'automation', 'chatbot', 'virtual agent', 'copilot'], [200, 320], function (o) {
      var x = EXPRESSIONS[o && o.expression], mouth = !x ? 'M84 84 Q100 94 116 84' : x.mouth === 'frown' ? 'M84 90 Q100 80 116 90' : x.mouth === 'o' || x.mouth === 'shout' ? 'c 100 86 6' : x.mouth === 'neutral' || x.mouth === 'side' ? 'M86 87 L114 87' : 'M84 84 Q100 94 116 84';
      return [
        G('head', 100, 106, ['M100 30 L100 14', 'c 100 9 6', 'r 52 30 96 72 18', G('eyes', 100, 62, ['c 80 62 9', 'c 120 62 9']), G('mouth', 100, 86, [mouth]), 'r 40 52 12 26 4', 'r 148 52 12 26 4']),
        G('body', 100, 206, ['M92 102 L92 112', 'M108 102 L108 112', 'r 56 112 88 94 14', 'c 100 148 14', 'M88 148 L112 148 |3', 'M100 136 L100 160 |3', 'M80 184 L120 184']),
        G('arm-right', 144, 126, ['M144 126 Q170 112 172 76', 'c 172 68 6.5', 'M184 52 Q192 62 188 74 |3']),
        G('arm-left', 56, 126, ['M56 126 Q34 150 38 186', 'c 38 194 6.5']),
        G('legs', 100, 206, ['M82 206 L82 274 L68 282', 'M118 206 L118 274 L132 282'])];
    }, 'tech'),

    // ── more people: poses, everyday props, diverse hair styles, ages and abilities ──
    ch('sitting-chair', 'Person sitting on a chair', ['person', 'sitting', 'chair', 'seat', 'wait', 'relax', 'listen'], [200, 320], function (o) {
      return person(M({ hair: 'side', legs: 'chair', left: 'down', right: 'down', extras: ['collar'] }, o)).concat([G('prop', 110, 250, [
        'M56 208 L138 208', 'M56 208 L50 116', 'M60 208 L58 306', 'M132 208 L134 306'])]);
    }, 'people'),
    ch('whiteboard-writer', 'Person writing on a whiteboard', ['whiteboard', 'writing', 'teacher', 'explain', 'workshop', 'brainstorm', 'marker'], [360, 320], function (o) {
      return person(M({ hair: 'bun', right: 'marker', left: 'down' }, o)).concat([G('prop', 270, 160, [
        'r 194 20 156 132 6', 'M220 152 L208 304', 'M324 152 L336 304', 'M210 52 Q224 40 238 52 Q252 64 266 52 Q280 40 294 52 |3',
        'M210 80 L300 80 |3', 'M210 104 L262 104 |3', 'M210 128 L240 128 |3'])]);
    }, 'work'),
    ch('holding-sign', 'Person holding a sign', ['sign', 'placard', 'announce', 'message', 'protest', 'notice', 'banner'], [200, 390], function (o) {
      return xf(person(M({ hair: 'curly', mouth: 'grin', left: 'sign', right: 'sign' }, o)), { dy: 70 }).concat([G('prop', 100, 44, [
        'r 14 8 172 70 6', 'M40 34 L160 34 |4', 'M54 54 L146 54 |4'])]);
    }, 'people'),
    ch('pointing-up', 'Person pointing up', ['person', 'point', 'up', 'attention', 'idea', 'important', 'note'], [200, 320],
      posable(P('pu', { hair: 'short', right: 'pointup', brows: 'up', extras: ['collar'] })), 'people'),
    ch('thumbs-up', 'Person giving a thumbs up', ['thumbs up', 'thumb', 'ok', 'good', 'approve', 'like', 'great', 'yes'], [200, 320],
      posable(P('tu', { hair: 'ponytail', eyes: 'happy', mouth: 'grin', right: 'thumb' })), 'emotions'),
    ch('shrug', 'Person shrugging', ['shrug', 'dunno', 'unsure', 'whatever', 'unknown', 'maybe', 'no idea'], [200, 320],
      posable(P('sh', { hair: 'spiky', mouth: 'side', brows: 'up', left: 'shrug', right: 'shrug' })), 'emotions'),
    ch('facepalm', 'Person facepalming', ['facepalm', 'mistake', 'oops', 'frustrated', 'embarrassed', 'fail', 'error', 'doh'], [200, 320], function (o) {
      return person(M({ hair: 'short', mouth: 'frown', brows: 'sad', left: 'down', right: 'face' }, o));
    }, 'emotions'),
    ch('holding-box', 'Person holding a box', ['box', 'package', 'parcel', 'delivery', 'carry', 'move', 'shipping', 'release'], [200, 320], function (o) {
      return person(M({ hair: 'long', left: 'carry', right: 'carry' }, o)).concat([G('prop', 100, 184, [
        'r 58 150 84 64 4', 'M58 168 L142 168', 'M90 150 L90 168 M110 150 L110 168 |4'])]);
    }, 'work'),
    ch('walking-1', 'Person walking (step 1)', ['walk', 'walking', 'go', 'move', 'journey', 'commute', 'step'], [200, 320], function (o) {
      return person(M({ hair: 'short', left: 'back', right: 'down', legs: 'walk', extras: ['collar'] }, o));
    }, 'people'),
    ch('walking-2', 'Person walking (step 2)', ['walk', 'walking', 'go', 'move', 'journey', 'commute', 'step'], [200, 320], function (o) {
      return person(M({ hair: 'short', left: 'down', right: 'back', legs: 'walk2', extras: ['collar'] }, o));
    }, 'people'),
    ch('laptop-carry', 'Person carrying a laptop', ['laptop', 'carry', 'office', 'commute', 'remote', 'hybrid', 'work'], [200, 320], function (o) {
      return person(M({ hair: 'braids', right: 'tuck', left: 'down' }, o)).concat([G('prop', 136, 156, ['r 126 120 20 74 4', 'M131 128 L131 186 |3'])]);
    }, 'work'),
    ch('woman', 'Woman in a dress', ['woman', 'person', 'lady', 'female', 'user', 'standing'], [200, 320],
      posable(P('wo', { hair: 'long', torso: 'dress' })), 'people'),
    ch('man-beard', 'Man with a beard', ['man', 'person', 'beard', 'male', 'user', 'standing'], [200, 320],
      posable(P('mb', { hair: 'short', extras: ['beard', 'mustache', 'buttons'] })), 'people'),
    ch('person-afro', 'Person with afro hair', ['person', 'afro', 'curly', 'user', 'standing', 'diverse'], [200, 320],
      posable(P('pa', { hair: 'afro', extras: ['collar'] })), 'people'),
    ch('person-hijab', 'Woman wearing a hijab', ['person', 'hijab', 'headscarf', 'woman', 'user', 'diverse'], [200, 320],
      posable(P('ph', { hair: 'hijab', torso: 'dress' })), 'people'),
    ch('person-braids', 'Person with braids', ['person', 'braids', 'girl', 'user', 'standing', 'diverse'], [200, 320],
      posable(P('pb', { hair: 'braids', extras: ['buttons'] })), 'people'),
    ch('wheelchair', 'Person in a wheelchair', ['wheelchair', 'accessibility', 'disability', 'inclusive', 'accessible', 'user', 'person'], [200, 320], function (o) {
      return person(M({ hair: 'short', legs: 'wheel', left: 'down', right: 'down', extras: ['collar'] }, o)).concat([G('prop', 100, 250, [
        'c 86 250 50', 'c 86 250 6', 'M86 206 L86 294 |3', 'M42 250 L130 250 |3', 'c 160 290 12', 'M72 204 L150 204 L156 270 L160 278',
        'M140 270 L172 270', 'M72 204 L62 124 L44 120'])]);
    }, 'people'),
    ch('older-person', 'Older person with a cane', ['older', 'senior', 'elderly', 'grandparent', 'retired', 'cane', 'person'], [200, 320], function (o) {
      return person(M({ hair: 'grey', right: 'cane', extras: ['glasses', 'mustache', 'buttons'] }, o)).concat([G('prop', 156, 240, ['M151 190 L157 300', 'M150 190 Q150 174 164 176'])]);
    }, 'people'),
    ch('child', 'Child with a balloon', ['child', 'kid', 'young', 'boy', 'girl', 'family', 'balloon'], [200, 320], function (o) {
      return xf(person(M({ hair: 'ponytail', eyes: 'happy', mouth: 'grin', right: 'up' }, o)), { s: 0.66, dx: 30, dy: 108 }).concat([G('prop', 160, 70, [
        'e 160 40 26 32', 'M158 72 Q150 96 130 128 |3', 'M156 72 L164 72 |3'])]);
    }, 'people'),
    ch('agent-female', 'Call-centre agent with headset', ['agent', 'call center', 'call centre', 'support', 'headset', 'service desk', 'help desk', 'woman'], [260, 320], function (o) {
      return person(M({ hair: 'long', mouth: 'smile', torso: 'desk', left: 'type', right: 'type', legs: 'none', extras: ['headset'] }, o)).concat([G('prop', 130, 212, [
        'r 176 108 74 54 5', 'M213 162 L213 180', 'M196 182 L230 182', 'r 70 192 62 10 3', 'M10 212 L252 212', 'M26 212 L26 306', 'M236 212 L236 306'])]);
    }, 'work'),
    ch('portrait', 'Portrait (head and shoulders)', ['portrait', 'face', 'avatar', 'profile', 'person', 'bust', 'speaker'], [200, 180], function (o) {
      return bust(M({ hair: 'short', mouth: 'smile' }, o));
    }, 'people'),
    ch('it-admin', 'IT admin with an ID badge', ['admin', 'it', 'administrator', 'badge', 'id', 'security', 'sysadmin', 'access'], [200, 320],
      posable(P('ia', { hair: 'side', right: 'thumb', extras: ['badge', 'glasses'] })), 'tech')
  ];

  // ── props (frame 200 × 200) ──
  function gear(cx, cy, r1, r2, n) {
    var d = '', i, step = Math.PI * 2 / n;
    for (i = 0; i < n; i++) {
      var a = i * step, pts = [[a - step * 0.5, r1], [a - step * 0.22, r1], [a - step * 0.14, r2], [a + step * 0.14, r2], [a + step * 0.22, r1]];
      pts.forEach(function (p, k) {
        d += (i === 0 && k === 0 ? 'M' : ' L') + f2(cx + Math.cos(p[0]) * p[1]) + ' ' + f2(cy + Math.sin(p[0]) * p[1]);
      });
    }
    return d + ' Z';
  }
  function starPath(cx, cy, r, inner, n) {
    var d = '';
    for (var i = 0; i < n * 2; i++) {
      var a = -Math.PI / 2 + i * Math.PI / n, rr = i % 2 ? r * inner : r;
      d += (i ? ' L' : 'M') + f2(cx + Math.cos(a) * rr) + ' ' + f2(cy + Math.sin(a) * rr);
    }
    return d + ' Z';
  }
  function network() {
    var c = [100, 100], cr = 18, nodes = [[38, 46], [162, 40], [176, 134], [102, 178], [26, 140]], out = ['c 100 100 18'];
    nodes.forEach(function (n) {
      out.push('c ' + n[0] + ' ' + n[1] + ' 12');
      var dx = n[0] - c[0], dy = n[1] - c[1], L = Math.sqrt(dx * dx + dy * dy), ux = dx / L, uy = dy / L;
      out.push('M' + f2(c[0] + ux * (cr + 6)) + ' ' + f2(c[1] + uy * (cr + 6)) + ' L' + f2(n[0] - ux * 18) + ' ' + f2(n[1] - uy * 18));
    });
    out.push('M50 46 L150 41 |3', 'M36 152 L90 175 |3');
    return out;
  }
  function pr(id, name, cat, tags, specs, vb) { return { id: id, name: name, category: cat, tags: tags, vb: vb || [200, 200], specs: specs, sw: 6 }; }
  var PROPS = [
    pr('laptop', 'Laptop', 'tech', ['computer', 'notebook', 'work', 'device', 'pc'], ['r 40 40 120 80 8', 'r 52 52 96 56 3', 'M44 120 L40 132', 'M156 120 L160 132', 'M20 132 L180 132 L168 152 L32 152 Z', 'M86 142 L114 142']),
    pr('monitor', 'Monitor', 'tech', ['screen', 'display', 'desktop', 'computer', 'dashboard'], ['r 24 30 152 104 8', 'r 36 42 128 80 3', 'M90 134 L84 162', 'M110 134 L116 162', 'M64 166 L136 166']),
    pr('phone', 'Phone', 'tech', ['mobile', 'smartphone', 'app', 'call', 'device'], ['r 62 16 76 168 14', 'r 72 42 56 110 4', 'M90 29 L110 29', 'c 100 166 6']),
    pr('server', 'Server rack', 'tech', ['server', 'rack', 'datacenter', 'hardware', 'infrastructure', 'host'], ['r 50 14 100 170 8', 'r 62 28 76 36 4', 'r 62 76 76 36 4', 'r 62 124 76 36 4', 'c 78 46 4', 'c 78 94 4', 'c 78 142 4', 'M96 46 L126 46 |4', 'M96 94 L126 94 |4', 'M96 142 L126 142 |4', 'M64 184 L64 192', 'M136 184 L136 192']),
    pr('cloud', 'Cloud', 'tech', ['cloud', 'saas', 'hosting', 'online', 'internet', 'weather'], ['M54 146 Q22 146 22 116 Q22 88 52 86 Q56 52 92 50 Q122 48 134 78 Q146 68 160 76 Q180 84 178 106 Q190 114 188 128 Q186 146 166 146 Z']),
    pr('database', 'Database', 'data', ['database', 'db', 'storage', 'data', 'table', 'sql', 'records'], ['e 100 46 60 20', 'M40 46 L40 150', 'M160 46 L160 150', 'M40 82 Q100 122 160 82', 'M40 116 Q100 156 160 116', 'M40 150 Q100 190 160 150']),
    pr('gears', 'Gears', 'tech', ['gears', 'settings', 'configuration', 'process', 'automation', 'engine', 'mechanism'], [gear(80, 112, 46, 60, 10), 'c 80 112 16', gear(148, 58, 22, 32, 8), 'c 148 58 6.5']),
    pr('shield-lock', 'Shield with lock', 'symbols', ['security', 'secure', 'protect', 'lock', 'privacy', 'shield', 'safe', 'compliance'], ['M100 18 L162 42 Q162 130 100 182 Q38 130 38 42 Z', 'r 74 92 52 42 6', 'M86 92 L86 80 Q86 64 100 64 Q114 64 114 80 L114 92', 'c 100 109 5', 'M100 114 L100 122']),
    pr('key', 'Key', 'symbols', ['key', 'access', 'password', 'login', 'credential', 'unlock'], ['c 58 100 32', 'c 58 100 11', 'M90 100 L178 100', 'M150 100 L150 124', 'M168 100 L168 118']),
    pr('envelope', 'Envelope', 'communication', ['email', 'mail', 'message', 'letter', 'notification', 'inbox'], ['r 22 48 156 106 8', 'M28 56 L100 112 L172 56', 'M28 148 L82 102', 'M172 148 L118 102']),
    pr('chat', 'Chat bubble', 'communication', ['chat', 'message', 'comment', 'conversation', 'talk', 'feedback'], ['M40 34 L160 34 Q178 34 178 52 L178 112 Q178 130 160 130 L92 130 L58 162 L64 130 L40 130 Q22 130 22 112 L22 52 Q22 34 40 34 Z', 'c 70 82 6', 'c 100 82 6', 'c 130 82 6']),
    pr('calendar', 'Calendar', 'time', ['calendar', 'date', 'schedule', 'deadline', 'plan', 'event', 'day'], ['r 26 36 148 140 10', 'M26 72 L174 72', 'M64 22 L64 48', 'M136 22 L136 48', 'r 46 90 26 22 3', 'r 87 90 26 22 3', 'r 128 90 26 22 3', 'r 46 132 26 22 3', 'r 87 132 26 22 3', 'M130 142 L138 150 L152 134']),
    pr('clock', 'Clock', 'time', ['time', 'clock', 'hours', 'duration', 'schedule', 'sla', 'wait'], ['c 100 100 74', 'M100 100 L100 56', 'M100 100 L134 118', 'M100 34 L100 44', 'M166 100 L156 100', 'M100 166 L100 156', 'M34 100 L44 100', 'c 100 100 4']),
    pr('hourglass', 'Hourglass', 'time', ['hourglass', 'waiting', 'time', 'timer', 'pending', 'patience'], ['M50 22 L150 22', 'M50 178 L150 178', 'M64 22 Q64 78 100 100 Q136 78 136 22', 'M64 178 Q64 122 100 100 Q136 122 136 178', 'M84 58 L116 58 Q108 78 100 86 Q92 78 84 58 Z', 'M78 170 Q100 138 122 170']),
    pr('rocket', 'Rocket', 'business', ['rocket', 'launch', 'start', 'startup', 'go live', 'release', 'growth', 'fast'], ['M100 14 Q142 50 138 122 L62 122 Q58 50 100 14 Z', 'c 100 70 14', 'M62 96 L38 138 L64 130', 'M138 96 L162 138 L136 130', 'M78 128 Q84 162 100 186 Q116 162 122 128', 'M92 132 Q96 152 100 162 Q104 152 108 132']),
    pr('target', 'Target with arrow', 'business', ['target', 'goal', 'aim', 'objective', 'focus', 'kpi', 'hit'], ['c 90 110 72', 'c 90 110 48', 'c 90 110 24', 'c 90 110 4', 'M90 110 L176 24', 'M166 34 L166 12', 'M166 34 L188 34']),
    pr('trophy', 'Trophy', 'business', ['trophy', 'award', 'win', 'winner', 'success', 'prize', 'achievement'], ['M58 24 L142 24 L138 80 Q134 116 100 120 Q66 116 62 80 Z', 'M60 38 Q28 38 34 68 Q40 90 64 92', 'M140 38 Q172 38 166 68 Q160 90 136 92', 'M100 120 L100 146', 'r 70 146 60 16 4', 'r 56 162 88 18 4', starPath(100, 64, 20, 0.45, 5)]),
    pr('lightbulb', 'Light bulb', 'symbols', ['idea', 'lightbulb', 'insight', 'innovation', 'tip', 'solution', 'think'], ['M100 18 Q156 18 156 74 Q156 104 130 124 L126 142 L74 142 L70 124 Q44 104 44 74 Q44 18 100 18 Z', 'M78 154 L122 154', 'M82 166 L118 166', 'M92 178 L108 178', 'M86 110 L94 80 L100 96 L106 80 L114 110 |4']),
    pr('magnifier', 'Magnifier', 'symbols', ['search', 'find', 'magnifier', 'zoom', 'investigate', 'analyse', 'look'], ['c 84 84 56', 'M56 72 Q60 54 78 48 |4', 'M126 118 L180 172 L170 182 L116 128 Z']),
    pr('chart-bars', 'Bar chart', 'data', ['chart', 'bars', 'statistics', 'report', 'data', 'metrics', 'analytics', 'kpi'], ['M30 22 L30 176 L182 176', 'r 48 112 26 64 3', 'r 88 80 26 96 3', 'r 128 44 26 132 3']),
    pr('chart-pie', 'Pie chart', 'data', ['chart', 'pie', 'share', 'percentage', 'split', 'distribution', 'data'], ['c 100 104 72', 'M100 104 L100 32', 'M100 104 L168 128', 'M100 104 L46 152']),
    pr('chart-up', 'Line chart going up', 'data', ['chart', 'growth', 'increase', 'up', 'trend', 'improve', 'profit', 'rise'], ['M28 22 L28 176 L182 176', 'M44 150 L82 112 L114 128 L170 54', 'M146 52 L172 52 L172 78']),
    pr('chart-down', 'Line chart going down', 'data', ['chart', 'decline', 'decrease', 'down', 'drop', 'loss', 'fall', 'reduce'], ['M28 22 L28 176 L182 176', 'M44 54 L82 92 L114 78 L170 150', 'M146 152 L172 152 L172 126']),
    pr('coins', 'Coins', 'business', ['money', 'coins', 'cost', 'budget', 'price', 'savings', 'finance', 'cash', 'revenue'], ['e 78 152 48 14', 'M30 152 L30 166 Q78 194 126 166 L126 152', 'e 78 126 48 14', 'M30 126 L30 140 Q78 168 126 140', 'c 150 72 36', 'c 150 72 26', 'M158 60 Q150 54 142 60 Q138 70 150 72 Q162 74 158 84 Q150 90 142 84', 'M150 52 L150 92 |4']),
    pr('ticket', 'Ticket', 'business', ['ticket', 'pass', 'voucher', 'event', 'request', 'entry'], ['M22 58 L178 58 L178 86 Q164 100 178 114 L178 142 L22 142 L22 114 Q36 100 22 86 Z', 'M64 66 L64 76 M64 88 L64 98 M64 110 L64 120 M64 128 L64 134 |4', 'M84 84 L152 84', 'M84 104 L136 104', 'M84 122 L146 122']),
    pr('clipboard', 'Clipboard checklist', 'business', ['clipboard', 'checklist', 'todo', 'tasks', 'audit', 'review', 'plan', 'list'], ['r 40 28 120 162 10', 'r 72 16 56 26 6', 'r 56 64 20 20 3', 'M60 74 L66 80 L74 68 |4', 'M88 74 L142 74', 'r 56 102 20 20 3', 'M60 112 L66 118 L74 106 |4', 'M88 112 L142 112', 'r 56 140 20 20 3', 'M88 150 L130 150']),
    pr('document', 'Document', 'business', ['document', 'file', 'page', 'report', 'paper', 'contract', 'policy', 'article'], ['M46 16 L124 16 L158 50 L158 184 L46 184 Z', 'M124 16 L124 50 L158 50', 'M66 80 L138 80', 'M66 104 L138 104', 'M66 128 L138 128', 'M66 152 L112 152']),
    pr('folder', 'Folder', 'business', ['folder', 'files', 'archive', 'directory', 'organise', 'project'], ['M20 50 L80 50 L94 66 L180 66 L180 160 L20 160 Z', 'M20 86 L180 86']),
    pr('flag', 'Flag', 'symbols', ['flag', 'milestone', 'goal', 'finish', 'start', 'country', 'mark'], ['M50 16 L50 186', 'M50 26 Q90 10 120 30 Q150 46 172 30 L172 98 Q150 114 120 98 Q90 82 50 98', 'M30 186 L70 186']),
    pr('map-pin', 'Map pin', 'places', ['location', 'pin', 'map', 'place', 'here', 'address', 'site'], ['M100 184 Q38 112 38 80 Q38 18 100 18 Q162 18 162 80 Q162 112 100 184 Z', 'c 100 78 22']),
    pr('globe', 'Globe', 'places', ['globe', 'world', 'global', 'international', 'internet', 'web', 'earth'], ['c 100 100 74', 'M26 100 L174 100', 'e 100 100 32 74', 'M37 62 L163 62', 'M37 138 L163 138']),
    pr('house', 'House', 'places', ['house', 'home', 'building', 'residence', 'local', 'start'], ['M28 98 L100 30 L172 98', 'M46 82 L46 174 L154 174 L154 82', 'M86 174 L86 126 L114 126 L114 174', 'r 122 104 22 22 2', 'M134 64 L134 40 L150 40 L150 78']),
    pr('building', 'Office building', 'places', ['office', 'building', 'company', 'enterprise', 'business', 'headquarters', 'organisation'], ['r 52 18 96 166 4', 'r 66 34 24 20 2', 'r 110 34 24 20 2', 'r 66 68 24 20 2', 'r 110 68 24 20 2', 'r 66 102 24 20 2', 'r 110 102 24 20 2', 'M88 184 L88 152 L112 152 L112 184', 'M22 184 L178 184']),
    pr('factory', 'Factory', 'places', ['factory', 'manufacturing', 'production', 'industry', 'plant', 'operations'], ['M20 178 L20 98 L60 122 L60 98 L100 122 L100 98 L140 122 L140 40 L170 40 L170 178 Z', 'r 34 142 18 14 2', 'r 74 142 18 14 2', 'r 114 142 18 14 2', 'M154 34 Q144 22 156 16 Q166 10 162 4 |4']),
    pr('truck', 'Truck', 'transport', ['truck', 'delivery', 'shipping', 'logistics', 'transport', 'fleet'], ['r 14 52 112 84 6', 'M126 76 L160 76 L184 104 L184 136 L126 136 Z', 'M136 84 L157 84 L172 104 L136 104 Z', 'c 48 148 16', 'c 154 148 16', 'c 48 148 5', 'c 154 148 5']),
    pr('warning', 'Warning sign', 'symbols', ['warning', 'alert', 'caution', 'risk', 'danger', 'issue', 'attention'], ['M100 22 L182 166 L18 166 Z', 'M100 72 L100 120', 'c 100 142 5']),
    pr('check-badge', 'Check badge', 'symbols', ['check', 'done', 'yes', 'approved', 'success', 'ok', 'complete', 'pass'], ['c 100 100 72', 'M64 102 L90 128 L140 74']),
    pr('cross-badge', 'Cross badge', 'symbols', ['cross', 'no', 'wrong', 'rejected', 'error', 'fail', 'cancel'], ['c 100 100 72', 'M70 70 L130 130', 'M130 70 L70 130']),
    pr('question', 'Question mark', 'symbols', ['question', 'help', 'faq', 'unknown', 'ask', 'why', 'how'], ['M64 70 Q64 26 100 26 Q140 26 140 64 Q140 92 108 104 Q100 108 100 124 L100 136', 'c 100 164 7']),
    pr('heart', 'Heart', 'symbols', ['heart', 'love', 'like', 'care', 'favourite', 'health', 'customer'], ['M100 172 Q24 120 24 72 Q24 30 64 30 Q90 30 100 58 Q110 30 136 30 Q176 30 176 72 Q176 120 100 172 Z']),
    pr('star', 'Star', 'symbols', ['star', 'favourite', 'rating', 'quality', 'best', 'review', 'excellent'], [starPath(100, 106, 84, 0.42, 5)]),
    pr('puzzle', 'Puzzle pieces', 'symbols', ['puzzle', 'fit', 'integration', 'solution', 'piece', 'together', 'match'], [
      'M24 40 L68 40 Q62 20 80 20 Q98 20 92 40 L112 40 L112 64 Q132 58 132 76 Q132 94 112 88 L112 112 L24 112 Z',
      'M96 124 L130 124 Q124 104 142 104 Q160 104 154 124 L180 124 L180 184 L96 184 L96 160 Q76 166 76 148 Q76 130 96 136 Z']),
    pr('stairs', 'Ladder', 'business', ['ladder', 'stairs', 'steps', 'climb', 'career', 'progress', 'levels'], ['M62 18 L62 186', 'M138 18 L138 186', 'M62 44 L138 44', 'M62 78 L138 78', 'M62 112 L138 112', 'M62 146 L138 146', 'M62 178 L138 178']),
    pr('road', 'Road with arrow', 'transport', ['road', 'roadmap', 'path', 'journey', 'way', 'direction', 'future'], ['M68 186 L92 44', 'M132 186 L108 44', 'M100 176 L100 154 M100 134 L100 116 M100 98 L100 84 M100 70 L100 60 |5', 'M84 40 L100 16 L116 40 Z']),
    pr('bridge', 'Bridge', 'places', ['bridge', 'connect', 'link', 'integration', 'gap', 'transition'], ['M10 130 L190 130', 'M10 130 Q100 30 190 130', 'M46 98 L46 130', 'M73 85 L73 130', 'M100 80 L100 130', 'M127 85 L127 130', 'M154 98 L154 130', 'M10 130 L10 150', 'M190 130 L190 150', 'M20 166 Q40 156 60 166 Q80 176 100 166 Q120 156 140 166 Q160 176 180 166 |4']),
    pr('mountain', 'Mountain with flag', 'places', ['mountain', 'summit', 'goal', 'challenge', 'peak', 'achievement', 'top'], ['M10 178 L74 70 L104 118 L130 82 L190 178 Z', 'M58 98 L66 106 L74 96 L82 106 L91 98 |4', 'M74 70 L74 22', 'M74 24 L108 36 L74 48']),
    pr('network', 'Network nodes', 'tech', ['network', 'nodes', 'connections', 'graph', 'system', 'integration', 'relationships', 'cmdb'], network()),
    pr('api-plug', 'API plug', 'tech', ['api', 'plug', 'integration', 'connector', 'connect', 'interface', 'rest'], ['r 60 78 80 62 12', 'M80 78 L80 46', 'M120 78 L120 46', 'M100 140 Q100 174 140 174 Q170 174 176 192', 'M42 92 L24 110 L42 128 |5', 'M158 92 L176 110 L158 128 |5']),
    pr('incident-card', 'Incident card', 'business', ['incident', 'ticket', 'case', 'issue', 'request', 'record', 'task', 'itsm'], ['r 20 28 160 144 10', 'M20 64 L180 64', 'c 42 46 6.5', 'M60 46 L150 46', 'M40 90 L160 90', 'M40 112 L136 112', 'M40 134 L116 134', 'M150 118 L170 152 L130 152 Z', 'M150 130 L150 140 |4']),
    // ── more props: service desk, agile, security, integration, office ──
    pr('headset', 'Headset', 'communication', ['headset', 'headphones', 'support', 'call', 'service desk', 'audio', 'agent'], ['M40 118 Q40 30 100 30 Q160 30 160 118', 'r 26 104 30 54 10', 'r 144 104 30 54 10', 'M152 158 Q152 184 116 184 |5', 'r 94 176 22 14 6']),
    pr('id-badge', 'ID badge', 'symbols', ['badge', 'id', 'identity', 'employee', 'access', 'login', 'user', 'card'], ['M76 14 L100 50 L124 14 |4', 'r 46 50 108 138 10', 'r 84 44 32 14 4', 'c 100 104 22', 'M66 166 Q100 128 134 166', 'M70 178 L130 178 |4']),
    pr('certificate', 'Certificate', 'business', ['certificate', 'diploma', 'certified', 'training', 'qualification', 'award', 'compliance'], ['r 16 28 168 124 6', 'r 28 40 144 100 3', 'M60 68 L140 68', 'M70 90 L130 90 |4', 'M76 110 L124 110 |4', 'c 150 146 20', 'M140 164 L134 192 L146 184 L152 194 L158 164']),
    pr('coffee', 'Coffee cup', 'office', ['coffee', 'break', 'cup', 'drink', 'morning', 'tea', 'pause'], ['M44 70 L144 70 L134 176 Q132 188 120 188 L68 188 Q56 188 54 176 Z', 'M140 92 Q178 92 176 120 Q174 148 134 148', 'M72 54 Q62 42 72 30 Q82 18 72 8 |4', 'M100 54 Q90 42 100 30 Q110 18 100 8 |4', 'M128 54 Q118 42 128 30 Q138 18 128 8 |4']),
    pr('bug', 'Software bug', 'tech', ['bug', 'defect', 'error', 'issue', 'insect', 'debug', 'problem', 'software'], ['e 100 118 40 54', 'M62 102 L138 102', 'M100 66 L100 170', 'c 100 52 18', 'M90 36 L78 14', 'M110 36 L122 14', 'M62 90 L30 72', 'M60 120 L24 120', 'M64 150 L32 170', 'M138 90 L170 72', 'M140 120 L176 120', 'M136 150 L168 170']),
    pr('sticky-wall', 'Sticky notes wall', 'office', ['sticky notes', 'post-it', 'brainstorm', 'ideas', 'workshop', 'wall', 'retro'], ['r 12 18 54 48 2', 'r 74 14 54 48 2', 'r 136 20 54 48 2', 'r 16 80 54 48 2', 'r 78 76 54 48 2', 'r 140 84 54 48 2', 'r 44 140 54 48 2', 'r 106 144 54 48 2', 'M22 38 L54 38 |3', 'M84 34 L116 34 |3', 'M146 42 L178 42 |3', 'M88 96 L120 96 |3']),
    pr('kanban', 'Kanban board', 'business', ['kanban', 'board', 'agile', 'scrum', 'backlog', 'sprint', 'tasks', 'workflow'], ['r 10 20 180 166 8', 'M70 20 L70 186', 'M130 20 L130 186', 'M10 48 L190 48', 'M22 34 L58 34 |3', 'M82 34 L118 34 |3', 'M142 34 L178 34 |3', 'r 18 58 44 28 3', 'r 18 96 44 28 3', 'r 78 58 44 28 3', 'r 138 58 44 28 3', 'r 138 96 44 28 3', 'r 138 134 44 28 3']),
    pr('stopwatch', 'SLA stopwatch', 'time', ['stopwatch', 'sla', 'timer', 'deadline', 'response time', 'breach', 'countdown'], ['c 100 114 68', 'M100 114 L100 70', 'M100 114 L132 130', 'M84 22 L116 22', 'M100 22 L100 46', 'M148 56 L162 42', 'M154 36 L170 50', 'c 100 114 5', 'M100 60 Q142 62 154 98 |4']),
    pr('alarm-bell', 'Alarm bell', 'symbols', ['alarm', 'bell', 'alert', 'notification', 'urgent', 'major incident', 'ring'], ['M100 28 Q146 28 148 86 L150 128 L170 152 L30 152 L50 128 L52 86 Q54 28 100 28 Z', 'M84 152 Q86 178 100 178 Q114 178 116 152', 'M100 28 L100 14', 'M28 54 Q18 72 22 94 |4', 'M172 54 Q182 72 178 94 |4', 'M14 42 Q2 68 8 100 |4', 'M186 42 Q198 68 192 100 |4']),
    pr('dashboard', 'Dashboard screen', 'data', ['dashboard', 'report', 'monitoring', 'kpi', 'analytics', 'screen', 'metrics'], ['r 14 24 172 122 8', 'M86 146 L80 176', 'M114 146 L120 176', 'M58 180 L142 180', 'M28 52 L80 52 |3', 'c 56 100 22', 'M56 100 L56 78 |4', 'M56 100 L74 112 |4', 'M98 128 L98 104 M114 128 L114 88 M130 128 L130 98 M146 128 L146 76 |8', 'M150 56 L160 46 L172 54 |4']),
    pr('api-gateway', 'API gateway', 'tech', ['api', 'gateway', 'integration', 'endpoint', 'rest', 'routing', 'proxy'], ['r 70 58 60 84 8', 'M70 100 L18 100', 'M18 70 L18 130', 'M130 80 L176 52', 'M130 100 L176 100', 'M130 120 L176 148', 'c 182 50 8', 'c 182 100 8', 'c 182 150 8', 'M86 82 L114 82 |3', 'M86 100 L114 100 |3', 'M86 118 L114 118 |3']),
    pr('firewall', 'Firewall', 'tech', ['firewall', 'security', 'block', 'wall', 'protect', 'network', 'threat'], ['r 16 72 168 112 4', 'M16 100 L184 100', 'M16 128 L184 128', 'M16 156 L184 156', 'M58 72 L58 100 M120 72 L120 100 M88 100 L88 128 M150 100 L150 128 M58 128 L58 156 M120 128 L120 156 M88 156 L88 184 M150 156 L150 184 |4', 'M100 66 Q70 46 86 26 Q90 42 100 38 Q96 20 112 8 Q114 32 128 38 Q134 54 110 66']),
    pr('vpn-tunnel', 'VPN tunnel', 'tech', ['vpn', 'tunnel', 'secure connection', 'remote', 'encrypted', 'network', 'private'], ['M20 150 L20 100 Q20 40 100 40 Q180 40 180 100 L180 150', 'M50 150 L50 104 Q50 70 100 70 Q150 70 150 104 L150 150', 'M10 150 L190 150', 'r 82 98 36 30 4', 'M90 98 L90 90 Q90 80 100 80 Q110 80 110 90 L110 98', 'M30 180 L80 180 M120 180 L170 180 |4', 'M158 172 L170 180 L158 188 |4']),
    pr('cloud-upload', 'Cloud upload', 'tech', ['upload', 'cloud', 'sync', 'backup', 'send', 'publish', 'deploy'], ['M54 140 Q22 140 22 110 Q22 82 52 80 Q56 46 92 44 Q122 42 134 72 Q146 62 160 70 Q180 78 178 100 Q190 108 188 122 Q186 140 166 140 Z', 'M100 190 L100 100', 'M78 122 L100 100 L122 122']),
    pr('cloud-download', 'Cloud download', 'tech', ['download', 'cloud', 'sync', 'restore', 'get', 'import', 'fetch'], ['M54 140 Q22 140 22 110 Q22 82 52 80 Q56 46 92 44 Q122 42 134 72 Q146 62 160 70 Q180 78 178 100 Q190 108 188 122 Q186 140 166 140 Z', 'M100 96 L100 186', 'M78 164 L100 186 L122 164']),
    pr('inbox-count', 'Email inbox with a count', 'communication', ['inbox', 'email', 'unread', 'messages', 'notifications', 'mail', 'count'], ['r 14 70 142 98 8', 'M20 78 L85 126 L150 78', 'M20 160 L68 114', 'M150 160 L102 114', 'c 160 46 30', 'M150 30 Q166 24 170 34 Q172 44 160 46 Q174 48 172 58 Q168 70 150 64 |5']),
    pr('robot-arm', 'Robot arm automation', 'tech', ['robot', 'automation', 'arm', 'rpa', 'manufacturing', 'gears', 'workflow'], ['r 26 170 64 18 4', 'M58 170 L58 140', 'c 58 130 10', 'M64 122 L104 66', 'c 110 60 10', 'M120 60 L156 72', 'M156 72 L176 58 M156 72 L178 88 |5', gear(150, 150, 18, 26, 8), 'c 150 150 6']),
    pr('handshake', 'Handshake', 'business', ['handshake', 'deal', 'agreement', 'partner', 'trust', 'contract', 'welcome'], ['M10 88 L54 88 L86 72 Q100 66 112 74 L150 100', 'M10 128 L52 128 L84 150 Q96 156 106 148 L150 118', 'M190 88 L150 88 L128 80', 'M190 128 L154 128', 'M98 116 Q110 106 122 116 M90 126 Q104 116 116 126 M84 136 Q96 128 108 136 |4', 'M54 76 L54 140', 'M150 76 L150 140']),
    pr('contract', 'Contract with a pen', 'business', ['contract', 'signature', 'sign', 'agreement', 'pen', 'approval', 'legal'], ['M30 16 L120 16 L150 46 L150 184 L30 184 Z', 'M120 16 L120 46 L150 46', 'M50 70 L130 70 |4', 'M50 92 L130 92 |4', 'M50 114 L106 114 |4', 'M50 156 Q60 140 68 154 Q76 168 86 150 Q92 140 100 156 L118 156 |4', 'M142 174 L186 98 L196 104 L152 180 Z', 'M142 174 L138 190 L152 180']),
    pr('megaphone', 'Megaphone', 'communication', ['megaphone', 'announce', 'announcement', 'broadcast', 'marketing', 'news', 'loud'], ['M40 84 L40 124 L66 124 L150 168 L150 40 L66 84 Z', 'M66 84 L66 124', 'M150 40 Q168 104 150 168', 'M54 124 L64 160 L82 160 L76 130', 'M168 70 L188 58 |4', 'M172 104 L194 104 |4', 'M168 138 L188 150 |4']),
    pr('calendar-check', 'Calendar with a check', 'time', ['calendar', 'done', 'scheduled', 'booked', 'confirmed', 'date', 'deadline met'], ['r 26 36 148 140 10', 'M26 72 L174 72', 'M64 22 L64 48', 'M136 22 L136 48', 'M62 124 L90 150 L140 98 |10'])
  ];

  var RIG_PARTS = ['head', 'eyes', 'brows', 'mouth', 'body', 'arm-left', 'arm-right', 'legs', 'prop'];
  var ART = {};
  CHARACTERS.forEach(function (a) { a.kind = 'character'; ART['character:' + a.id] = a; });
  PROPS.forEach(function (a) { a.kind = 'prop'; ART['prop:' + a.id] = a; });
  function artOf(kind, id) { return ART[(kind === 'characters' ? 'character' : kind === 'props' ? 'prop' : kind) + ':' + id] || null; }
  /** the specs of an art piece for a variant (characters: {expression, pose}) */
  function specsOf(a, opts) {
    if (!a.make || !opts || !(opts.expression || opts.pose)) { return a.specs; }
    return a.make({ expression: EXPRESSIONS[opts.expression] ? opts.expression : null, pose: POSES[opts.pose] ? opts.pose : null });
  }
  /** SVG markup of a character / prop in a colour; characters also take {expression, pose} */
  function markup(kind, id, opts) {
    var a = artOf(kind, id);
    if (!a) { return ''; }
    opts = opts || {};
    return svgOf(specsOf(a, opts), a.vb, opts.color, opts.stroke || a.sw);
  }
  function publicArt(a) {
    var o = { id: a.id, name: a.name, tags: a.tags.slice(), category: a.category, viewBox: '0 0 ' + a.vb[0] + ' ' + a.vb[1], w: a.vb[0], h: a.vb[1],
      paths: leafCount(a.specs), svg: svgOf(a.specs, a.vb, '#1f2937', a.sw) };
    if (a.kind === 'character') { o.expressions = Object.keys(EXPRESSIONS); o.poses = a.posable ? Object.keys(POSES) : []; }
    return o;
  }

  // ── text measuring (the core's wrap when loaded, else the same estimate) ──
  function wrap(text, w, size, font) {
    var c = core();
    if (c && c.wrapText) { return c.wrapText(text, w, size, font); }
    var cw = size * (C('CHAR_W')[font] || 0.56), max = Math.max(1, Math.floor(w / cw)), lines = [];
    str(text).split(/\r?\n/).forEach(function (para) {
      var words = para.split(/\s+/).filter(Boolean), cur = '';
      if (!words.length) { lines.push(''); return; }
      words.forEach(function (wd) {
        while (wd.length > max) { if (cur) { lines.push(cur); cur = ''; } lines.push(wd.slice(0, max)); wd = wd.slice(max); }
        var t = cur ? cur + ' ' + wd : wd;
        if (t.length > max && cur) { lines.push(cur); cur = wd; } else { cur = t; }
      });
      lines.push(cur);
    });
    return lines.map(function (l) { return { text: l, width: l.length * cw }; });
  }
  var MEASURED = {}, MEASURED_N = 0;
  function measure(text, w, size, font) {
    var key = font + '|' + r1(w) + '|' + r1(size) + '|' + text, hit = MEASURED[key];
    if (hit) { return hit; }
    if (MEASURED_N > 20000) { MEASURED = {}; MEASURED_N = 0; }
    MEASURED_N++;
    return (MEASURED[key] = measureNow(text, w, size, font));
  }
  function measureNow(text, w, size, font) {
    var lines = wrap(text, w, size, font);
    // the 'hand' estimate and the single-stroke handwriting wrap differently: a template must fit either way
    // (new projects write with 'hand-stroke'), so the longer of the two wraps counts
    if (!font || font === 'hand' || font === 'hand-stroke') {
      var alt = wrap(text, w, size, font === 'hand-stroke' ? 'hand' : 'hand-stroke');
      if (alt.length > lines.length || (alt.length === lines.length && alt.reduce(function (m, l) { return Math.max(m, l.width); }, 0) > lines.reduce(function (m, l) { return Math.max(m, l.width); }, 0))) { lines = alt; }
    }
    return { lines: lines.length, h: lines.length * size * C('LINE_H'), width: lines.reduce(function (m, l) { return Math.max(m, l.width); }, 0) };
  }
  /** biggest size ≤ max whose wrapped text fits w × h (never below min; nothing is cut) */
  function fitSize(text, w, h, max, min, font) {
    var s = max, m, cw = C('CHAR_W')[font] || 0.56;
    var longest = (str(text).match(/[^\s]+/g) || ['']).reduce(function (a, x) { return Math.max(a, x.length); }, 0);
    while (s > min) {
      m = measure(text, w, s, font);
      if (m.h <= h && longest * s * cw <= w) { return { size: r1(s), h: m.h, width: m.width }; }
      s = Math.max(min, s - Math.max(1, s * 0.06));
    }
    m = measure(text, w, min, font);
    return { size: r1(min), h: m.h, width: m.width };
  }

  // ── geometry helpers for builders ──
  function ellipsePts(cx, cy, rx, ry, a0, a1, n) {
    var pts = [];
    for (var i = 0; i <= n; i++) { var a = a0 + (a1 - a0) * i / n; pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); }
    return pts;
  }
  function polyD(pts, close) { return pts.map(function (p, i) { return (i ? 'L' : 'M') + f2(p[0]) + ' ' + f2(p[1]); }).join(' ') + (close ? ' Z' : ''); }
  function seeded(seed) { var s = Math.abs(Math.floor(seed)) % 2147483647 || 7; return function () { s = s * 16807 % 2147483647; return (s - 1) / 2147483646; }; }
  function wobblyRect(x, y, w, h, amp, seed) {
    var rnd = seeded(seed || (w * 31 + h * 7)), pts = [], step = Math.max(40, Math.min(w, h) / 3);
    function edge(x0, y0, x1, y1) {
      var L = Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0)), n = Math.max(2, Math.round(L / step));
      for (var i = 0; i < n; i++) {
        var t = i / n, j = i === 0 ? 0 : (rnd() - 0.5) * 2 * amp;
        var nx = -(y1 - y0) / L, ny = (x1 - x0) / L;
        pts.push([x0 + (x1 - x0) * t + nx * j, y0 + (y1 - y0) * t + ny * j]);
      }
    }
    edge(x, y, x + w, y); edge(x + w, y, x + w, y + h); edge(x + w, y + h, x, y + h); edge(x, y + h, x, y);
    pts.push([x + amp * 0.6, y - amp * 0.4]);
    return polyD(pts, false);
  }
  function roundRectD(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    return 'M' + f2(x + r) + ' ' + f2(y) + ' L' + f2(x + w - r) + ' ' + f2(y) + ' Q' + f2(x + w) + ' ' + f2(y) + ' ' + f2(x + w) + ' ' + f2(y + r) +
      ' L' + f2(x + w) + ' ' + f2(y + h - r) + ' Q' + f2(x + w) + ' ' + f2(y + h) + ' ' + f2(x + w - r) + ' ' + f2(y + h) +
      ' L' + f2(x + r) + ' ' + f2(y + h) + ' Q' + f2(x) + ' ' + f2(y + h) + ' ' + f2(x) + ' ' + f2(y + h - r) +
      ' L' + f2(x) + ' ' + f2(y + r) + ' Q' + f2(x) + ' ' + f2(y) + ' ' + f2(x + r) + ' ' + f2(y) + ' Z';
  }
  function bumpy(cx, cy, rx, ry, n, out) {
    var d = '', prev = null;
    for (var i = 0; i <= n; i++) {
      var a = -Math.PI / 2 + i * 2 * Math.PI / n, p = [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
      if (!prev) { d = 'M' + f2(p[0]) + ' ' + f2(p[1]); }
      else {
        var am = a - Math.PI / n, q = [cx + Math.cos(am) * rx * (1 + out), cy + Math.sin(am) * ry * (1 + out)];
        d += ' Q' + f2(q[0]) + ' ' + f2(q[1]) + ' ' + f2(p[0]) + ' ' + f2(p[1]);
      }
      prev = p;
    }
    return d + ' Z';
  }

  // ── callouts: frames sized to a text ──
  // inner text area as shares of the body (w, h) and the tail's height share
  var CALLOUT_DEFS = [
    { id: 'speech-round', name: 'Round speech bubble', tags: ['speech', 'bubble', 'say', 'talk', 'quote'], fx: 0.7, fy: 0.62, tail: 0.24 },
    { id: 'speech-cloud', name: 'Cloud speech bubble', tags: ['speech', 'cloud', 'bubble', 'say'], fx: 0.66, fy: 0.56, tail: 0.24 },
    { id: 'speech-rect', name: 'Rectangular speech bubble', tags: ['speech', 'bubble', 'box', 'say', 'chat'], fx: 0.86, fy: 0.72, tail: 0.24 },
    { id: 'shout', name: 'Shout bubble', tags: ['shout', 'boom', 'alert', 'exclaim', 'loud', 'wow'], fx: 0.56, fy: 0.5, tail: 0 },
    { id: 'thought', name: 'Thought bubble', tags: ['thought', 'think', 'idea', 'dream', 'cloud'], fx: 0.66, fy: 0.56, tail: 0.28 },
    { id: 'sticky', name: 'Sticky note', tags: ['sticky', 'note', 'post-it', 'reminder', 'memo'], fx: 0.8, fy: 0.74, tail: 0 },
    { id: 'banner', name: 'Banner ribbon', tags: ['banner', 'ribbon', 'title', 'headline', 'heading'], fx: 0.66, fy: 0.56, tail: 0 },
    { id: 'frame-rounded', name: 'Rounded frame', tags: ['frame', 'box', 'card', 'panel', 'rounded'], fx: 0.86, fy: 0.76, tail: 0 },
    { id: 'frame-hand', name: 'Hand-drawn box', tags: ['frame', 'box', 'hand-drawn', 'sketch', 'border'], fx: 0.86, fy: 0.74, tail: 0 },
    { id: 'polaroid', name: 'Polaroid frame', tags: ['polaroid', 'photo', 'picture', 'frame', 'memory'], fx: 0.84, fy: 0.2, tail: 0 },
    { id: 'tag', name: 'Label tag', tags: ['tag', 'label', 'price', 'category', 'badge'], fx: 0.68, fy: 0.7, tail: 0 },
    { id: 'number', name: 'Numbered circle', tags: ['number', 'step', 'circle', 'count', 'order', 'one', 'two', 'three'], fx: 0.62, fy: 0.62, tail: 0 },
    { id: 'badge', name: 'Badge', tags: ['badge', 'medal', 'award', 'rosette', 'seal', 'certified'], fx: 0.6, fy: 0.42, tail: 0 }
  ];
  /** frame path specs in local px (w × h box, stroke inset p); tail: left|right */
  function calloutSpecs(type, w, h, p, def, tail) {
    var right = tail === 'right', body = h - h * def.tail, i;
    function mx(x) { return right ? w - x : x; }
    switch (type) {
      case 'speech-round': {
        var cx = w / 2, cy = body / 2, rx = w / 2 - p, ry = body / 2 - p;
        var aL = right ? Math.PI * 0.42 : Math.PI * 0.58, aR = right ? Math.PI * 0.30 : Math.PI * 0.70;
        var a0 = Math.min(aL, aR), a1 = Math.max(aL, aR);
        var pts = ellipsePts(cx, cy, rx, ry, a1, a0 + Math.PI * 2, 56);
        pts.push([mx(w * 0.2), h - p]);
        return [polyD(pts, true)];
      }
      case 'speech-cloud': case 'thought': {
        var out = [bumpy(w / 2, body / 2, w / 2 - p - w * 0.04, body / 2 - p - body * 0.06, 11, 0.14)];
        if (type === 'thought') {
          var tb = h - body;
          out.push('c ' + f2(mx(w * 0.26)) + ' ' + f2(body + tb * 0.22) + ' ' + f2(Math.max(4, tb * 0.2)));
          out.push('c ' + f2(mx(w * 0.18)) + ' ' + f2(body + tb * 0.62) + ' ' + f2(Math.max(3, tb * 0.13)));
          out.push('c ' + f2(mx(w * 0.12)) + ' ' + f2(h - p - Math.max(2, tb * 0.07)) + ' ' + f2(Math.max(2, tb * 0.07)));
        } else {
          var crx = w / 2 - p - w * 0.04, cry = body / 2 - p - body * 0.06;
          function ey(x) { var u = (x - w / 2) / crx; return body / 2 + cry * Math.sqrt(Math.max(0, 1 - u * u)) * 1.04; }
          out.push('M' + f2(mx(w * 0.3)) + ' ' + f2(ey(w * 0.3)) + ' L' + f2(mx(w * 0.16)) + ' ' + f2(h - p) + ' L' + f2(mx(w * 0.42)) + ' ' + f2(ey(w * 0.42)));
        }
        return out;
      }
      case 'speech-rect': {
        var r = Math.min(w, body) * 0.14, bx0 = p, bx1 = w - p, by0 = p, by1 = body - p;
        var ta = right ? w * 0.64 : w * 0.22, tb = right ? w * 0.78 : w * 0.36, tip = right ? w * 0.86 : w * 0.14;
        return ['M' + f2(bx0 + r) + ' ' + f2(by0) + ' L' + f2(bx1 - r) + ' ' + f2(by0) + ' Q' + f2(bx1) + ' ' + f2(by0) + ' ' + f2(bx1) + ' ' + f2(by0 + r) +
          ' L' + f2(bx1) + ' ' + f2(by1 - r) + ' Q' + f2(bx1) + ' ' + f2(by1) + ' ' + f2(bx1 - r) + ' ' + f2(by1) +
          ' L' + f2(tb) + ' ' + f2(by1) + ' L' + f2(tip) + ' ' + f2(h - p) + ' L' + f2(ta) + ' ' + f2(by1) +
          ' L' + f2(bx0 + r) + ' ' + f2(by1) + ' Q' + f2(bx0) + ' ' + f2(by1) + ' ' + f2(bx0) + ' ' + f2(by1 - r) +
          ' L' + f2(bx0) + ' ' + f2(by0 + r) + ' Q' + f2(bx0) + ' ' + f2(by0) + ' ' + f2(bx0 + r) + ' ' + f2(by0) + ' Z'];
      }
      case 'shout': {
        var d = '', n = 18;
        for (i = 0; i < n * 2; i++) {
          var an = -Math.PI / 2 + i * Math.PI / n, k = i % 2 ? 0.8 : 1;
          d += (i ? ' L' : 'M') + f2(w / 2 + Math.cos(an) * (w / 2 - p) * k) + ' ' + f2(h / 2 + Math.sin(an) * (h / 2 - p) * k);
        }
        return [d + ' Z'];
      }
      case 'sticky': {
        var fo = Math.min(w, h) * 0.18;
        return ['M' + f2(p) + ' ' + f2(p) + ' L' + f2(w - p) + ' ' + f2(p) + ' L' + f2(w - p) + ' ' + f2(h - p - fo) + ' L' + f2(w - p - fo) + ' ' + f2(h - p) + ' L' + f2(p) + ' ' + f2(h - p) + ' Z',
          'M' + f2(w - p) + ' ' + f2(h - p - fo) + ' L' + f2(w - p - fo) + ' ' + f2(h - p - fo) + ' L' + f2(w - p - fo) + ' ' + f2(h - p),
          'M' + f2(w * 0.4) + ' ' + f2(p) + ' L' + f2(w * 0.6) + ' ' + f2(p) + ' |' + f2(p * 2.2)];
      }
      case 'banner': {
        var x0 = w * 0.12, x1 = w * 0.88, y0 = p, y1 = h * 0.78, dy = h * 0.2;
        return ['M' + f2(x0) + ' ' + f2(y0) + ' L' + f2(x1) + ' ' + f2(y0) + ' L' + f2(x1) + ' ' + f2(y1) + ' L' + f2(x0) + ' ' + f2(y1) + ' Z',
          'M' + f2(x0) + ' ' + f2(y0 + dy) + ' L' + f2(p) + ' ' + f2(y0 + dy) + ' L' + f2(w * 0.06) + ' ' + f2((y0 + dy + h - p) / 2) + ' L' + f2(p) + ' ' + f2(h - p) + ' L' + f2(x0 + w * 0.04) + ' ' + f2(h - p) + ' L' + f2(x0) + ' ' + f2(y1),
          'M' + f2(x1) + ' ' + f2(y0 + dy) + ' L' + f2(w - p) + ' ' + f2(y0 + dy) + ' L' + f2(w * 0.94) + ' ' + f2((y0 + dy + h - p) / 2) + ' L' + f2(w - p) + ' ' + f2(h - p) + ' L' + f2(x1 - w * 0.04) + ' ' + f2(h - p) + ' L' + f2(x1) + ' ' + f2(y1),
          'M' + f2(x0 + w * 0.04) + ' ' + f2(h - p) + ' L' + f2(x0) + ' ' + f2(y1), 'M' + f2(x1 - w * 0.04) + ' ' + f2(h - p) + ' L' + f2(x1) + ' ' + f2(y1)];
      }
      case 'frame-rounded': return [roundRectD(p, p, w - 2 * p, h - 2 * p, Math.min(w, h) * 0.12)];
      case 'frame-hand': return [wobblyRect(p * 2, p * 2, w - 4 * p, h - 4 * p, Math.max(3, Math.min(w, h) * 0.022), w * 13 + h)];
      case 'polaroid': {
        var m = Math.min(w, h) * 0.06;
        return [roundRectD(p, p, w - 2 * p, h - 2 * p, Math.min(w, h) * 0.02), 'r ' + f2(p + m) + ' ' + f2(p + m) + ' ' + f2(w - 2 * p - 2 * m) + ' ' + f2(h * 0.7 - p - m) + ' 2'];
      }
      case 'tag': return ['M' + f2(w * 0.22) + ' ' + f2(p) + ' L' + f2(w - p) + ' ' + f2(p) + ' L' + f2(w - p) + ' ' + f2(h - p) + ' L' + f2(w * 0.22) + ' ' + f2(h - p) + ' L' + f2(p) + ' ' + f2(h / 2) + ' Z',
        'c ' + f2(w * 0.2) + ' ' + f2(h / 2) + ' ' + f2(Math.max(3, h * 0.08))];
      case 'number': return ['c ' + f2(w / 2) + ' ' + f2(h / 2) + ' ' + f2(Math.min(w, h) / 2 - p)];
      case 'badge': {
        var rr = Math.min(w, h * 0.72) / 2 - p, bcx = w / 2, bcy = rr + p;
        return [starPath(bcx, bcy, rr, 0.9, 16), 'c ' + f2(bcx) + ' ' + f2(bcy) + ' ' + f2(rr * 0.78),
          'M' + f2(bcx - rr * 0.5) + ' ' + f2(bcy + rr * 0.8) + ' L' + f2(bcx - rr * 0.7) + ' ' + f2(h - p) + ' L' + f2(bcx - rr * 0.35) + ' ' + f2(h - p - rr * 0.18) + ' L' + f2(bcx - rr * 0.12) + ' ' + f2(h - p) + ' L' + f2(bcx - rr * 0.1) + ' ' + f2(bcy + rr * 0.92),
          'M' + f2(bcx + rr * 0.5) + ' ' + f2(bcy + rr * 0.8) + ' L' + f2(bcx + rr * 0.7) + ' ' + f2(h - p) + ' L' + f2(bcx + rr * 0.35) + ' ' + f2(h - p - rr * 0.18) + ' L' + f2(bcx + rr * 0.12) + ' ' + f2(h - p) + ' L' + f2(bcx + rr * 0.1) + ' ' + f2(bcy + rr * 0.92)];
      }
      default: return [roundRectD(p, p, w - 2 * p, h - 2 * p, 8)];
    }
  }
  /** inner text box of a callout (local px) */
  function calloutInner(type, w, h, def) {
    var body = h - h * def.tail;
    if (type === 'polaroid') { return { x: w * 0.08, y: h * 0.72, w: w * 0.84, h: h * 0.22 }; }
    if (type === 'tag') { return { x: w * 0.3, y: h * 0.15, w: w * 0.64, h: h * 0.7 }; }
    if (type === 'badge') { var rr = Math.min(w, h * 0.72) / 2; return { x: w / 2 - rr * 0.55, y: rr - rr * 0.55, w: rr * 1.1, h: rr * 1.1 }; }
    if (type === 'number') { var nr = Math.min(w, h) / 2; return { x: w / 2 - nr * 0.62, y: h / 2 - nr * 0.62, w: nr * 1.24, h: nr * 1.24 }; }
    return { x: w * (1 - def.fx) / 2, y: body * (1 - def.fy) / 2, w: w * def.fx, h: body * def.fy };
  }
  /**
   * a callout sized to a text → [frame (svg), text]. opts {text, x, y, w (outer width), size (font px), maxH, color,
   * textColor, font, tail: left|right, stroke, idPrefix, effect}
   */
  function callout(type, opts) {
    opts = opts || {};
    var def = CALLOUT_DEFS.filter(function (d) { return d.id === type; })[0] || CALLOUT_DEFS[7];
    var text = str(opts.text), font = opts.font || 'hand', w = opts.w || 520, size = opts.size || 44, sw = opts.stroke || 8;
    var innerW = calloutInner(def.id, w, 1000, def).w;
    var h;
    if (def.id === 'number' || def.id === 'badge') { h = def.id === 'number' ? w : w * 1.3; }
    else if (def.id === 'polaroid') { h = w * 1.05; }
    else {
      var m = measure(text, innerW * 0.92, size, font), body = m.h / def.fy + sw * 2;
      if (opts.maxH && body / (1 - def.tail) > opts.maxH) { body = opts.maxH * (1 - def.tail); }
      h = body / (1 - def.tail);
      if (def.id === 'tag') { h = Math.max(h, m.h / def.fy); }
    }
    var x = opts.x || 0, y = opts.y || 0, inner = calloutInner(def.id, w, h, def);
    var color = hex(opts.color) || '#1f2937', pre = opts.idPrefix || 'co';
    var frame = { kind: 'svg', id: pre + '-frame', name: def.name, x: r1(x), y: r1(y), w: r1(w), h: r1(h), color: color, effect: opts.effect || 'draw',
      svg: svgOf(calloutSpecs(def.id, w, h, sw, def, opts.tail), [w, h], color, sw) };
    var out = [frame];
    if (text) {
      var big = def.id === 'number' || def.id === 'badge', fit = fitSize(text, inner.w * 0.92, inner.h, big ? Math.max(size, inner.h * 0.8) : size, Math.max(10, size * 0.4), font);
      out.push({ kind: 'text', id: pre + '-text', text: text, x: r1(x + inner.x + inner.w * 0.04), y: r1(y + inner.y + (inner.h - fit.h) / 2),
        w: r1(inner.w * 0.92), h: r1(fit.h), size: fit.size, align: 'center', color: hex(opts.textColor) || null, effect: 'write' });
    }
    return out;
  }

  // ── arrows ──
  var ARROW_DEFS = [
    { id: 'straight', name: 'Straight arrow', tags: ['arrow', 'straight', 'next', 'to'] },
    { id: 'curved-left', name: 'Curved arrow (left)', tags: ['arrow', 'curved', 'bend'] },
    { id: 'curved-right', name: 'Curved arrow (right)', tags: ['arrow', 'curved', 'bend'] },
    { id: 'loop', name: 'Loop arrow', tags: ['arrow', 'loop', 'repeat', 'cycle'] },
    { id: 'zigzag', name: 'Zig-zag arrow', tags: ['arrow', 'zigzag', 'bumpy', 'path'] },
    { id: 'double', name: 'Double-headed arrow', tags: ['arrow', 'both', 'exchange', 'two-way', 'sync'] },
    { id: 'dashed', name: 'Dashed arrow', tags: ['arrow', 'dashed', 'optional', 'maybe'] },
    { id: 'swoosh', name: 'Hand-drawn swoosh', tags: ['arrow', 'swoosh', 'sketch', 'hand-drawn'] },
    { id: 'bracket', name: 'Bracket', tags: ['bracket', 'group', 'range'] },
    { id: 'brace', name: 'Curly brace', tags: ['brace', 'group', 'together', 'sum'] },
    { id: 'squiggle', name: 'Underline squiggle', tags: ['underline', 'squiggle', 'emphasis', 'highlight'] },
    { id: 'circle-around', name: 'Circle around', tags: ['circle', 'around', 'mark', 'emphasis', 'focus'] },
    { id: 'cross-out', name: 'Cross out', tags: ['cross', 'out', 'strike', 'no', 'wrong'] },
    { id: 'checkmark', name: 'Checkmark', tags: ['check', 'tick', 'yes', 'done', 'ok'] }
  ];
  function pt(p) { return Array.isArray(p) ? [+p[0], +p[1]] : [+(p && p.x) || 0, +(p && p.y) || 0]; }
  function base(kind, id, opts) {
    var e = { kind: kind, id: id, color: hex(opts.color) || null, stroke: opts.stroke || 6, effect: 'draw' };
    if (opts.cue) { e.cue = opts.cue; }
    return e;
  }
  function withPoints(e, pts) {
    e.points = pts.map(function (p) { return [r1(p[0]), r1(p[1])]; });
    var xs = e.points.map(function (p) { return p[0]; }), ys = e.points.map(function (p) { return p[1]; });
    e.x = Math.min.apply(null, xs); e.y = Math.min.apply(null, ys);
    e.w = Math.max(4, Math.max.apply(null, xs) - e.x); e.h = Math.max(4, Math.max.apply(null, ys) - e.y);
    return e;
  }
  function svgBox(id, specsAbs, bbox, opts) {
    var pad = (opts.stroke || 6) * 2, x = bbox.x - pad, y = bbox.y - pad, w = bbox.w + 2 * pad, h = bbox.h + 2 * pad;
    var local = xf(specsAbs, { dx: -x, dy: -y });
    var e = base('svg', id, opts);
    e.x = r1(x); e.y = r1(y); e.w = r1(w); e.h = r1(h);
    e.svg = svgOf(local, [w, h], opts.color || '#1f2937', opts.stroke || 6);
    return e;
  }
  /** arrow / mark builders: (from, to, opts) → element(s); circle-around / cross-out / checkmark take from / to as box corners */
  function arrow(type, from, to, opts) {
    opts = opts || {};
    var a = pt(from), b = pt(to), dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy) || 1, ux = dx / L, uy = dy / L;
    var nx = -uy, ny = ux, id = opts.id || 'ar', pts = [], i, n;
    function along(t, off) { return [a[0] + dx * t + nx * off, a[1] + dy * t + ny * off]; }
    switch (type) {
      case 'curved-left': case 'curved-right': {
        var bend = (type === 'curved-left' ? -1 : 1) * (opts.bend || 0.28) * L;
        for (i = 0; i <= 18; i++) { var t = i / 18; pts.push(along(t, 4 * t * (1 - t) * bend)); }
        return [withPoints(base('arrow', id, opts), pts)];
      }
      case 'loop': {
        var lr = Math.min(L * 0.12, 80), span = 0.24;
        for (i = 0; i <= 10; i++) { pts.push(along(0.38 * i / 10, 0)); }
        for (i = 1; i <= 32; i++) { var th = i * Math.PI * 2 / 32, q0 = along(0.38 + span * i / 32, 0); pts.push([q0[0] + ux * lr * Math.sin(th) - nx * lr * (1 - Math.cos(th)), q0[1] + uy * lr * Math.sin(th) - ny * lr * (1 - Math.cos(th))]); }
        for (i = 1; i <= 10; i++) { pts.push(along(0.38 + span + (1 - 0.38 - span) * i / 10, 0)); }
        return [withPoints(base('arrow', id, opts), pts)];
      }
      case 'zigzag': {
        n = Math.max(3, Math.round(L / 70)); var amp = Math.min(30, L * 0.08);
        pts.push(a);
        for (i = 1; i < n * 2; i++) { pts.push(along(i / (n * 2), (i % 2 ? 1 : -1) * amp)); }
        pts.push(b);
        return [withPoints(base('arrow', id, opts), pts)];
      }
      case 'double': {
        var mid = along(0.5, 0);
        return [withPoints(base('arrow', id + '-a', opts), [mid, b]), withPoints(base('arrow', id + '-b', opts), [mid, a])];
      }
      case 'dashed': {
        var dash = Math.max(18, (opts.stroke || 6) * 3.5), segs = [], s = 0;
        while (s < L - dash * 0.5) { var e1 = Math.min(L, s + dash); segs.push('M' + f2(a[0] + ux * s) + ' ' + f2(a[1] + uy * s) + ' L' + f2(a[0] + ux * e1) + ' ' + f2(a[1] + uy * e1)); s += dash * 1.8; }
        var hs = Math.max(16, (opts.stroke || 6) * 4), sp = Math.PI / 7, ang = Math.atan2(dy, dx);
        segs.push('M' + f2(b[0] - Math.cos(ang - sp) * hs) + ' ' + f2(b[1] - Math.sin(ang - sp) * hs) + ' L' + f2(b[0]) + ' ' + f2(b[1]) + ' L' + f2(b[0] - Math.cos(ang + sp) * hs) + ' ' + f2(b[1] - Math.sin(ang + sp) * hs));
        return [svgBox(id, [segs.join(' ')], { x: Math.min(a[0], b[0]) - hs, y: Math.min(a[1], b[1]) - hs, w: Math.abs(dx) + 2 * hs, h: Math.abs(dy) + 2 * hs }, opts)];
      }
      case 'swoosh': {
        var bw = (opts.bend || 0.22) * L;
        for (i = 0; i <= 24; i++) { var tt = i / 24; pts.push(along(tt, Math.sin(tt * Math.PI) * bw * (1 - tt * 0.6) - Math.sin(tt * Math.PI * 2) * bw * 0.25)); }
        return [withPoints(base('arrow', id, opts), pts)];
      }
      case 'bracket': case 'brace': {
        var dep = opts.depth || Math.min(40, L * 0.12), sg = opts.side === 'left' ? -1 : 1, d;
        if (type === 'bracket') {
          d = 'M' + f2(a[0] + nx * dep * sg) + ' ' + f2(a[1] + ny * dep * sg) + ' L' + f2(a[0]) + ' ' + f2(a[1]) + ' L' + f2(b[0]) + ' ' + f2(b[1]) + ' L' + f2(b[0] + nx * dep * sg) + ' ' + f2(b[1] + ny * dep * sg);
        } else {
          var q1 = along(0.02, dep * 0.5 * sg), m1 = along(0.25, dep * 0.5 * sg), tip = along(0.5, -dep * 0.5 * sg), m2 = along(0.75, dep * 0.5 * sg);
          var q2 = along(0.98, dep * 0.5 * sg), c1 = along(0.45, dep * 0.5 * sg), c2 = along(0.55, dep * 0.5 * sg);
          d = 'M' + f2(a[0] + nx * dep * sg) + ' ' + f2(a[1] + ny * dep * sg) + ' Q' + f2(q1[0]) + ' ' + f2(q1[1]) + ' ' + f2(m1[0]) + ' ' + f2(m1[1]) +
            ' Q' + f2(c1[0]) + ' ' + f2(c1[1]) + ' ' + f2(tip[0]) + ' ' + f2(tip[1]) + ' Q' + f2(c2[0]) + ' ' + f2(c2[1]) + ' ' + f2(m2[0]) + ' ' + f2(m2[1]) +
            ' Q' + f2(q2[0]) + ' ' + f2(q2[1]) + ' ' + f2(b[0] + nx * dep * sg) + ' ' + f2(b[1] + ny * dep * sg);
        }
        var bx = [a[0], b[0], a[0] + nx * dep * sg, b[0] + nx * dep * sg, a[0] - nx * dep * sg], by = [a[1], b[1], a[1] + ny * dep * sg, b[1] + ny * dep * sg, a[1] - ny * dep * sg];
        var mnx = Math.min.apply(null, bx), mny = Math.min.apply(null, by);
        return [svgBox(id, [d], { x: mnx, y: mny, w: Math.max.apply(null, bx) - mnx, h: Math.max.apply(null, by) - mny }, opts)];
      }
      case 'squiggle': {
        n = Math.max(4, Math.round(L / 40));
        var sa = opts.amp || Math.min(12, L * 0.04);
        for (i = 0; i <= n * 4; i++) { pts.push(along(i / (n * 4), Math.sin(i / 4 * Math.PI * 2 / 2 * 1) * sa)); }
        return [withPoints(base('line', id, opts), pts)];
      }
      case 'circle-around': {
        var x0 = Math.min(a[0], b[0]), y0 = Math.min(a[1], b[1]), w0 = Math.abs(dx), h0 = Math.abs(dy), cx = x0 + w0 / 2, cy = y0 + h0 / 2;
        var rx = w0 / 2 * 1.22, ry = h0 / 2 * 1.3, cp = [];
        for (i = 0; i <= 40; i++) { var ca = -Math.PI * 0.75 + i * Math.PI * 2.15 / 40, g = 1 + 0.06 * (i / 40); cp.push([cx + Math.cos(ca) * rx * g, cy + Math.sin(ca) * ry * g]); }
        return [svgBox(id, [polyD(cp, false)], { x: cx - rx * 1.07, y: cy - ry * 1.07, w: rx * 2.14, h: ry * 2.14 }, opts)];
      }
      case 'cross-out': {
        var cx0 = Math.min(a[0], b[0]), cy0 = Math.min(a[1], b[1]), cw = Math.abs(dx), chh = Math.abs(dy);
        return [svgBox(id, ['M' + f2(cx0) + ' ' + f2(cy0 + chh * 0.1) + ' Q' + f2(cx0 + cw * 0.5) + ' ' + f2(cy0 + chh * 0.45) + ' ' + f2(cx0 + cw) + ' ' + f2(cy0 + chh * 0.92),
          'M' + f2(cx0 + cw) + ' ' + f2(cy0 + chh * 0.06) + ' Q' + f2(cx0 + cw * 0.48) + ' ' + f2(cy0 + chh * 0.5) + ' ' + f2(cx0 + cw * 0.02) + ' ' + f2(cy0 + chh * 0.95)],
        { x: cx0, y: cy0, w: cw, h: chh }, opts)];
      }
      case 'checkmark': {
        var kx = Math.min(a[0], b[0]), ky = Math.min(a[1], b[1]), kw = Math.abs(dx), kh = Math.abs(dy);
        return [svgBox(id, ['M' + f2(kx) + ' ' + f2(ky + kh * 0.55) + ' L' + f2(kx + kw * 0.36) + ' ' + f2(ky + kh) + ' L' + f2(kx + kw) + ' ' + f2(ky)], { x: kx, y: ky, w: kw, h: kh }, opts)];
      }
      default: return [withPoints(base('arrow', id, opts), [a, b])];
    }
  }

  // ── layout check (also used by the templates' fit loop) ──
  function isConnector(e) { return e.kind === 'arrow' || e.kind === 'line' || /(^|-)conn/.test(str(e.id)); }
  function boxOf(e) { return { x: +e.x || 0, y: +e.y || 0, w: +e.w || 0, h: +e.h || 0 }; }
  function inside(p, b, tol, e) {
    if (e && e.kind === 'shape' && (e.shape === 'circle' || e.shape === 'ellipse')) {
      var rx = b.w / 2 - tol, ry = b.h / 2 - tol, dx = p[0] - (b.x + b.w / 2), dy = p[1] - (b.y + b.h / 2);
      return rx > 0 && ry > 0 && (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) < 1;
    }
    return p[0] > b.x + tol && p[0] < b.x + b.w - tol && p[1] > b.y + tol && p[1] < b.y + b.h - tol;
  }
  function overlapKind(a, b, tol) {
    var ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (ix <= tol || iy <= tol) { return 'none'; }
    function contains(o, i) { return i.x >= o.x - tol && i.y >= o.y - tol && i.x + i.w <= o.x + o.w + tol && i.y + i.h <= o.y + o.h + tol; }
    if (contains(a, b) || contains(b, a)) { return 'contains'; }
    return 'overlap';
  }
  /** problems of a scene's layout: outside the stage, partial overlaps, connector ends inside boxes → [{type, a, b}] */
  function checkLayout(scene, size) {
    var S = sizeOf(size), els = (scene && scene.elements) || [], issues = [], tol = 1.5, i, j;
    els.forEach(function (e) {
      var b = boxOf(e);
      if (b.x < -tol || b.y < -tol || b.x + b.w > S.w + tol || b.y + b.h > S.h + tol) { issues.push({ type: 'outside', a: e.id }); }
    });
    var solid = els.filter(function (e) { return !isConnector(e); });
    for (i = 0; i < solid.length; i++) {
      for (j = i + 1; j < solid.length; j++) {
        if (overlapKind(boxOf(solid[i]), boxOf(solid[j]), tol) === 'overlap') { issues.push({ type: 'overlap', a: solid[i].id, b: solid[j].id }); }
      }
    }
    els.filter(function (e) { return isConnector(e) && e.points; }).forEach(function (e) {
      [e.points[0], e.points[e.points.length - 1]].forEach(function (p) {
        solid.forEach(function (s) { if (inside(p, boxOf(s), 2, s)) { issues.push({ type: 'connector', a: e.id, b: s.id }); } });
      });
    });
    return issues;
  }

  // ── templates ──
  var STOP = {};
  ('a an the and or but of to in on at for with by from as is are was were be been being it its this that these those our your their ' +
    'my we you they i he she them his her us all any some no not into over under about after before then than so very more most less ' +
    'can will would should could may might must do does did done get got make made have has had new first next last step steps also just ' +
    'how what why when where who which use using one two three four five six').split(' ').forEach(function (w) { STOP[w] = 1; });
  /** first "noun-like" word of a text (first word of 3+ letters that isn't a stop word) — the narration cue */
  function firstNoun(text) {
    var words = str(text).match(/[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'-]*/g) || [];
    for (var i = 0; i < words.length; i++) { var w = words[i].replace(/'s$/, ''); if (w.length >= 3 && !STOP[w.toLowerCase()]) { return w; } }
    return words[0] || '';
  }
  function itemsOf(opts) {
    return (Array.isArray(opts.items) ? opts.items : []).map(function (it) {
      if (typeof it === 'string' || typeof it === 'number') { return { text: String(it) }; }
      if (!isObj(it)) { return null; }
      return { text: str(it.text), icon: str(it.icon), character: str(it.character), prop: str(it.prop), number: it.number == null ? '' : str(it.number), side: str(it.side) };
    }).filter(function (x) { return x && (x.text || x.number || x.icon || x.prop || x.character); });
  }

  function newCtx(opts, s) {
    var S = sizeOf(opts.size), pal = Array.isArray(opts.palette) && opts.palette.length >= 3 ? opts.palette : C('DEFAULT_PALETTE');
    var W = S.w, H = S.h;
    return {
      W: W, H: H, k: Math.min(W, H) / 1080, s: s, portrait: H > W * 1.15, landscape: W > H * 1.15, square: !(H > W * 1.15) && !(W > H * 1.15),
      mx: W * 0.06, my: H * 0.06, ink: hex(pal[0]) || '#1f2937', accent: hex(opts.accent) || hex(pal[1]) || '#e20074', second: hex(pal[2]) || '#2563eb',
      good: hex(pal[3]) || '#16a34a', bad: hex(pal[5]) || '#dc2626', font: opts.font || 'hand', els: [], seq: 0, pre: opts.idPrefix || 'wb'
    };
  }
  function nid(c, role) { c.seq++; return c.pre + '-' + role + c.seq; }
  function add(c, e) { e.z = c.els.length; c.els.push(e); return e; }
  /** a text element fitted into a box: o {max, min, align, valign, color, effect, cue, bold} */
  /** smallest text on a template, in px on a 1080 board (readable in a video); scaled with the board */
  var MIN_TEXT = 32;
  function T(c, role, text, box, o) {
    o = o || {};
    var floor = (c.floor == null ? MIN_TEXT : c.floor) * c.k;
    var max = Math.max(floor, (o.max || 56) * c.k * c.s), min = Math.max(floor, (o.min || 22) * c.k * Math.min(1, c.s + 0.25));
    if (min > max) { min = max; }
    var iw = box.w * 0.92, fit = fitSize(text, iw, box.h, max, min, c.font);
    // text taller than its box (even at the smallest size) counts as a layout problem: fewer items / smaller boxes next
    if (fit.h > box.h + 2) { c.over = (c.over || 0) + 1; }
    var y = box.y, vg = o.valign || 'top';
    if (vg === 'middle') { y = box.y + (box.h - fit.h) / 2; } else if (vg === 'bottom') { y = box.y + box.h - fit.h; }
    var align = o.align || 'left', x = box.x + box.w * 0.04;
    var e = { kind: 'text', id: nid(c, role), text: text, x: r1(x), y: r1(y), w: r1(iw), h: r1(fit.h), size: fit.size, align: align,
      color: o.color || null, effect: o.effect || 'write' };
    if (o.cue) { e.cue = o.cue; }
    e._width = fit.width;
    return add(c, e);
  }
  /** box height a label needs at the smallest template text size (inner text area = 76 % of the box) */
  function needH(c, text, w) {
    var floor = (c.floor == null ? MIN_TEXT : c.floor) * c.k;
    return measure(text, w * 0.92, floor, c.font).h / 0.76 + 4 * c.k;
  }
  /** a character / prop fitted into a box (aspect kept, centred; o.align left|right|center) */
  function A(c, role, kind, id, box, o) {
    o = o || {};
    var a = artOf(kind, id);
    if (!a || box.w < 8 || box.h < 8) { return null; }
    var s = Math.min(box.w / a.vb[0], box.h / a.vb[1]), w = a.vb[0] * s, h = a.vb[1] * s;
    var x = o.align === 'left' ? box.x : o.align === 'right' ? box.x + box.w - w : box.x + (box.w - w) / 2;
    var y = o.valign === 'top' ? box.y : o.valign === 'middle' ? box.y + (box.h - h) / 2 : box.y + box.h - h;
    if (o.valign == null) { y = box.y + (box.h - h) / 2; }
    var color = hex(o.color) || c.ink;
    var e = { kind: 'svg', id: nid(c, role), name: a.name, x: r1(x), y: r1(y), w: r1(w), h: r1(h), color: color, effect: 'draw',
      svg: svgOf(specsOf(a, o), a.vb, color, a.sw) };
    if (o.cue) { e.cue = o.cue; }
    return add(c, e);
  }
  /** item art: its character / prop / Lucide icon */
  function itemArt(c, role, it, box, o) {
    o = o || {};
    if (it.character && artOf('character', it.character)) { return A(c, role, 'character', it.character, box, o); }
    if (it.prop && artOf('prop', it.prop)) { return A(c, role, 'prop', it.prop, box, o); }
    if (it.icon && /^[a-z0-9][a-z0-9-]*$/.test(it.icon)) {
      var sz = Math.min(box.w, box.h), e = { kind: 'icon', id: nid(c, role), icon: it.icon, x: r1(box.x + (box.w - sz) / 2), y: r1(box.y + (box.h - sz) / 2),
        w: r1(sz), h: r1(sz), color: o.color || null, stroke: 2, effect: 'draw' };
      if (o.cue) { e.cue = o.cue; }
      return add(c, e);
    }
    return null;
  }
  function hasArt(it) { return !!(it.character && artOf('character', it.character) || it.prop && artOf('prop', it.prop) || it.icon); }
  function S(c, role, specs, box, o) {
    o = o || {};
    var color = hex(o.color) || c.ink, sw = o.stroke || 6 * c.k;
    var e = { kind: 'svg', id: nid(c, role), name: o.name || role, x: r1(box.x), y: r1(box.y), w: r1(box.w), h: r1(box.h), color: color, effect: o.effect || 'draw',
      svg: svgOf(xf(specs, { dx: 0, dy: 0 }), [box.w, box.h], color, sw) };
    if (o.cue) { e.cue = o.cue; }
    return add(c, e);
  }
  function frameBox(c, role, type, box, o) {
    var def = CALLOUT_DEFS.filter(function (d) { return d.id === type; })[0];
    var sw = 6 * c.k;
    return S(c, role, calloutSpecs(type, box.w, box.h, sw, def, (o && o.tail) || 'left'), box, { color: o && o.color, stroke: sw, cue: o && o.cue, name: def.name });
  }
  function numberEl(c, role, label, cx, cy, r, o) {
    o = o || {};
    var e = { kind: 'shape', id: nid(c, role), shape: 'circle', x: r1(cx - r), y: r1(cy - r), w: r1(2 * r), h: r1(2 * r), color: o.color || c.accent, stroke: Math.max(3, 6 * c.k), fill: 'none', effect: 'draw' };
    if (o.cue) { e.cue = o.cue; }
    add(c, e);
    T(c, role + 't', label, { x: cx - r * 0.72, y: cy - r * 0.72, w: r * 1.44, h: r * 1.44 }, { max: r * 1.1 / c.k / c.s, min: 14, align: 'center', valign: 'middle', color: o.color || c.accent, cue: o.cue });
  }
  function conn(c, role, kind, pts, o) {
    o = o || {};
    var e = { kind: kind, id: nid(c, role + '-conn'), color: o.color || null, stroke: Math.max(3, (o.stroke || 6) * c.k), effect: 'draw' };
    if (o.cue) { e.cue = o.cue; }
    withPoints(e, pts);
    return add(c, e);
  }
  function squiggle(c, cx, y, w, o) {
    var n = Math.max(4, Math.round(w / (40 * c.k))), amp = 7 * c.k, pts = [];
    for (var i = 0; i <= n * 4; i++) { pts.push([cx - w / 2 + w * i / (n * 4), y + Math.sin(i / 4 * Math.PI) * amp]); }
    return conn(c, 'under', 'line', pts, { color: (o && o.color) || c.accent, stroke: 5 });
  }
  /** the title band at the top → bottom y of what was placed */
  function titleBlock(c, text, o) {
    o = o || {};
    if (!text) { return c.my; }
    var h = (c.portrait ? 0.1 : c.square ? 0.13 : 0.15) * c.H;
    var e = T(c, 'title', text, { x: c.mx, y: c.my, w: c.W - 2 * c.mx, h: h }, { max: o.max || 88, min: 30, align: 'center', valign: 'middle', effect: 'write' });
    if (o.under === false) { return e.y + e.h + 26 * c.k * c.s; }
    var uw = Math.min(e._width || e.w, c.W * 0.5);
    squiggle(c, c.W / 2, e.y + e.h + 14 * c.k, Math.max(120 * c.k, uw * 0.7));
    return e.y + e.h + 44 * c.k * c.s;
  }
  function area(c, top) { var y = top + 10 * c.k; return { x: c.mx, y: y, w: c.W - 2 * c.mx, h: c.H - c.my - y }; }
  function cueOf(it) { return firstNoun(it.text) || ''; }

  /** list rows with a marker (number | check | box | arrow | dot) */
  function listRows(c, items, ar, marker, o) {
    o = o || {};
    var n = items.length, cols = o.cols || 1, rows = Math.ceil(n / cols), gapX = 40 * c.k, colW = (ar.w - gapX * (cols - 1)) / cols;
    var rowH = Math.min(ar.h / Math.max(1, rows), (o.maxRow || 170) * c.k);
    var top = ar.y + (o.center ? (ar.h - rowH * rows) / 2 : 0);
    items.forEach(function (it, i) {
      var col = cols > 1 ? Math.floor(i / rows) : 0, row = cols > 1 ? i % rows : i;
      var x = ar.x + col * (colW + gapX), y = top + row * rowH, mk = Math.min(rowH * 0.62, 74 * c.k * c.s), cue = cueOf(it);
      var my = y + (rowH - mk) / 2;
      if (marker === 'number') { numberEl(c, 'num', String(i + 1), x + mk / 2, my + mk / 2, mk / 2, { cue: cue }); }
      else if (marker === 'box' || marker === 'check') {
        var sw = 5 * c.k, specs = ['r ' + f2(sw) + ' ' + f2(sw) + ' ' + f2(mk - 2 * sw) + ' ' + f2(mk - 2 * sw) + ' ' + f2(mk * 0.14)];
        if (marker === 'check') { specs.push('M' + f2(mk * 0.24) + ' ' + f2(mk * 0.52) + ' L' + f2(mk * 0.44) + ' ' + f2(mk * 0.72) + ' L' + f2(mk * 0.8) + ' ' + f2(mk * 0.24) + ' |' + f2(sw * 1.4)); }
        S(c, 'mark', specs, { x: x, y: my, w: mk, h: mk }, { color: marker === 'check' ? c.good : c.ink, stroke: sw, cue: cue });
      } else if (marker === 'cross') {
        S(c, 'mark', ['M' + f2(mk * 0.2) + ' ' + f2(mk * 0.2) + ' L' + f2(mk * 0.8) + ' ' + f2(mk * 0.8), 'M' + f2(mk * 0.8) + ' ' + f2(mk * 0.2) + ' L' + f2(mk * 0.2) + ' ' + f2(mk * 0.8)],
          { x: x, y: my, w: mk, h: mk }, { color: c.bad, stroke: 7 * c.k, cue: cue });
      } else if (marker === 'arrow') {
        S(c, 'mark', ['M' + f2(mk * 0.08) + ' ' + f2(mk / 2) + ' L' + f2(mk * 0.86) + ' ' + f2(mk / 2), 'M' + f2(mk * 0.56) + ' ' + f2(mk * 0.22) + ' L' + f2(mk * 0.88) + ' ' + f2(mk / 2) + ' L' + f2(mk * 0.56) + ' ' + f2(mk * 0.78)],
          { x: x, y: my, w: mk, h: mk }, { color: c.accent, stroke: 6 * c.k, cue: cue });
      } else {
        S(c, 'mark', ['c ' + f2(mk / 2) + ' ' + f2(mk / 2) + ' ' + f2(mk * 0.16)], { x: x, y: my, w: mk, h: mk }, { color: c.accent, stroke: 8 * c.k, cue: cue });
      }
      var tx = x + mk + 24 * c.k;
      T(c, 'item', it.text, { x: tx, y: y + rowH * 0.06, w: x + colW - tx, h: rowH * 0.88 }, { max: o.size || 52, min: 20, valign: 'middle', cue: cue });
    });
    return top + rows * rowH;
  }
  function splitHalf(items, sideA, sideB) {
    var a = [], b = [], free = [];
    items.forEach(function (it) {
      var t = it.text.trim();
      if (it.side === 'a' || it.side === 'left' || (sideA && it.side === sideA)) { a.push(it); }
      else if (it.side === 'b' || it.side === 'right' || (sideB && it.side === sideB)) { b.push(it); }
      else if (/^\+\s*/.test(t) && sideA === 'pro') { a.push({ text: t.replace(/^\+\s*/, ''), icon: it.icon, prop: it.prop, character: it.character }); }
      else if (/^[-–]\s*/.test(t) && sideA === 'pro') { b.push({ text: t.replace(/^[-–]\s*/, ''), icon: it.icon, prop: it.prop, character: it.character }); }
      else { free.push(it); }
    });
    if (!a.length && !b.length) { var h = Math.ceil(free.length / 2); return [free.slice(0, h), free.slice(h)]; }
    free.forEach(function (it) { (a.length <= b.length ? a : b).push(it); });
    return [a, b];
  }

  // two panels (comparison, before → after, problem → solution, pros / cons, do / don't, myth / fact)
  function twoPanels(c, opts, cfg) {
    var top = titleBlock(c, opts.title), ar = area(c, top), parts = cfg.split(itemsOf(opts));
    var vertical = c.portrait || (c.square && (!cfg.characters || itemsOf(opts).length > 2)), gap = (vertical ? 110 : 150) * c.k, i;
    // one item only (no labels): a single centred panel instead of an empty second one
    var single = !cfg.labels.length && (!parts[0].length || !parts[1].length);
    if (single) { parts = [parts[0].length ? parts[0] : parts[1], []]; }
    var boxes = single ? [{ x: ar.x + ar.w * (c.landscape ? 0.2 : 0.04), y: ar.y, w: ar.w * (c.landscape ? 0.6 : 0.92), h: ar.h }] : vertical ?
      [{ x: ar.x, y: ar.y, w: ar.w, h: (ar.h - gap) / 2 }, { x: ar.x, y: ar.y + (ar.h + gap) / 2, w: ar.w, h: (ar.h - gap) / 2 }] :
      [{ x: ar.x, y: ar.y, w: (ar.w - gap) / 2, h: ar.h }, { x: ar.x + (ar.w + gap) / 2, y: ar.y, w: (ar.w - gap) / 2, h: ar.h }];
    for (i = 0; i < boxes.length; i++) {
      var b = boxes[i], list = parts[i], label = cfg.labels[i] || (list[0] && list[0].text) || '', rest = cfg.labels[i] ? list : list.slice(1);
      var col = cfg.colors ? cfg.colors[i] : c.accent;
      frameBox(c, 'panel', 'frame-hand', b, { color: c.ink });
      var pad = 26 * c.k, inner = { x: b.x + pad * 1.4, y: b.y + pad * 1.2, w: b.w - pad * 2.8, h: b.h - pad * 2.4 };
      var headH = Math.max(inner.h * (vertical ? 0.24 : 0.16), MIN_TEXT * c.k * 1.5), iconW = cfg.badges ? Math.min(headH, 90 * c.k) : 0;
      if (cfg.badges) { A(c, 'badge', 'prop', cfg.badges[i], { x: inner.x, y: inner.y, w: iconW, h: iconW }, { color: col, cue: firstNoun(label) }); }
      var hx = inner.x + (iconW ? iconW + 16 * c.k : 0);
      T(c, 'head', label, { x: hx, y: inner.y, w: inner.x + inner.w - hx, h: headH }, { max: 60, min: 24, align: cfg.badges ? 'left' : 'center', valign: 'middle', color: col, cue: firstNoun(label) });
      var by = inner.y + headH + 16 * c.k, bodyH = inner.y + inner.h - by;
      // characters get the bigger share; the whole body when the panel has no text
      var charShare = rest.length ? (vertical ? 0.4 : 0.62) : 1;
      var charW = cfg.characters ? (vertical ? inner.w * charShare : inner.w) : 0, charH = cfg.characters ? (vertical ? bodyH : bodyH * charShare) : 0;
      if (cfg.characters) {
        var cb = vertical ? { x: inner.x, y: by, w: charW, h: bodyH } : { x: inner.x, y: by, w: inner.w, h: charH };
        var ch0 = (list[0] && list[0].character && artOf('character', list[0].character)) ? list[0].character : cfg.characters[i];
        A(c, 'char', 'character', ch0, cb, { cue: rest[0] ? cueOf(rest[0]) : firstNoun(label), expression: cfg.expressions ? cfg.expressions[i] : null });
      }
      var tb = cfg.characters ? (vertical ? { x: inner.x + charW + 20 * c.k, y: by, w: inner.w - charW - 20 * c.k, h: bodyH } : { x: inner.x, y: by + charH + 12 * c.k, w: inner.w, h: bodyH - charH - 12 * c.k }) :
        { x: inner.x, y: by, w: inner.w, h: bodyH };
      if (rest.length) {
        if (cfg.characters) {
          T(c, 'body', rest.map(function (r) { return r.text; }).join('\n'), tb, { max: 44, min: 18, align: vertical ? 'left' : 'center', valign: 'top', cue: cueOf(rest[0]) });
        } else {
          listRows(c, rest, tb, cfg.marker ? cfg.marker[i] : 'dot', { size: 42, maxRow: 120 });
        }
      } else if (!cfg.characters) {
        // nothing on this side yet: a question-mark doodle instead of an empty panel
        var q = Math.min(tb.w, tb.h) * 0.6;
        A(c, 'placeholder', 'prop', 'question', { x: tb.x + (tb.w - q) / 2, y: tb.y + (tb.h - q) / 2, w: q, h: q }, { color: col });
      }
    }
    if (single) { return; }
    var a0 = boxes[0], a1 = boxes[1];
    if (cfg.vs) {
      var r = Math.min(gap * 0.42, 70 * c.k), cx = vertical ? c.W / 2 : (a0.x + a0.w + a1.x) / 2, cy = vertical ? (a0.y + a0.h + a1.y) / 2 : a0.y + a0.h / 2;
      numberEl(c, 'vs', 'vs', cx, cy, r, { color: c.accent });
    } else {
      var p0 = vertical ? [c.W / 2, a0.y + a0.h + 14 * c.k] : [a0.x + a0.w + 16 * c.k, a0.y + a0.h / 2];
      var p1 = vertical ? [c.W / 2, a1.y - 14 * c.k] : [a1.x - 16 * c.k, a1.y + a1.h / 2];
      conn(c, 'arrow', 'arrow', [p0, p1], { color: c.accent, stroke: 7 });
    }
  }
  /** split by "Label:" prefixes (do: / don't:, myth: / fact:), else like splitHalf */
  function splitPrefix(reA, reB) {
    return function (items) {
      var a = [], b = [], free = [];
      items.forEach(function (it) {
        var t = it.text.trim(), m;
        if ((m = reB.exec(t))) { b.push({ text: t.slice(m[0].length), icon: it.icon, prop: it.prop, character: it.character }); }
        else if ((m = reA.exec(t))) { a.push({ text: t.slice(m[0].length), icon: it.icon, prop: it.prop, character: it.character }); }
        else { free.push(it); }
      });
      if (!a.length && !b.length) { return splitHalf(free); }
      free.forEach(function (it) { (a.length <= b.length ? a : b).push(it); });
      return [a, b];
    };
  }

  function tpl(id, name, category, description, slots, build, keywords) {
    return { id: id, name: name, category: category, description: description, slots: slots, build: build, keywords: keywords || [] };
  }
  var SLOT = {
    title: { id: 'title', kind: 'title', label: 'Title' },
    items: function (label) { return { id: 'items', kind: 'text', label: label || 'Items' }; },
    character: { id: 'character', kind: 'character', label: 'Character' },
    number: { id: 'items', kind: 'number', label: 'Numbers with labels' }
  };

  var TEMPLATES = [
    tpl('title-card', 'Title card', 'intro', 'A big title with a subtitle line and a character.', [SLOT.title, SLOT.items('Subtitle'), SLOT.character], function (c, o) {
      var items = itemsOf(o), sub = items.map(function (i) { return i.text; }).join('  ·  '), chId = o.character && artOf('character', o.character) ? o.character : 'waving';
      if (c.landscape) {
        var tw = c.W * 0.56;
        var t = T(c, 'title', o.title || 'Untitled', { x: c.mx, y: c.H * 0.2, w: tw, h: c.H * 0.36 }, { max: 120, min: 40, valign: 'bottom', cue: firstNoun(o.title) });
        squiggle(c, c.mx + Math.min(t._width || tw, tw) * 0.5 + tw * 0.04, t.y + t.h + 16 * c.k, Math.min(t._width || tw, tw) * 0.8);
        if (sub) { T(c, 'sub', sub, { x: c.mx, y: t.y + t.h + 56 * c.k, w: tw, h: c.H - c.my - (t.y + t.h + 56 * c.k) }, { max: 56, min: 22, cue: cueOf(items[0]) }); }
        A(c, 'char', 'character', chId, { x: c.W * 0.64, y: c.my + c.H * 0.04, w: c.W * 0.3, h: c.H - 2 * c.my - c.H * 0.04 }, { valign: 'bottom' });
      } else {
        var t2 = T(c, 'title', o.title || 'Untitled', { x: c.mx, y: c.my + c.H * 0.04, w: c.W - 2 * c.mx, h: c.H * 0.26 }, { max: 120, min: 40, align: 'center', valign: 'bottom', cue: firstNoun(o.title) });
        squiggle(c, c.W / 2, t2.y + t2.h + 16 * c.k, Math.min(t2._width || c.W, c.W * 0.6) * 0.8);
        var y = t2.y + t2.h + 50 * c.k;
        if (sub) { var s2 = T(c, 'sub', sub, { x: c.mx, y: y, w: c.W - 2 * c.mx, h: c.H * 0.16 }, { max: 56, min: 22, align: 'center', cue: cueOf(items[0]) }); y = s2.y + s2.h + 30 * c.k; }
        A(c, 'char', 'character', chId, { x: c.mx, y: y, w: c.W - 2 * c.mx, h: c.H - c.my - y }, { valign: 'bottom' });
      }
    }, ['title', 'intro', 'welcome', 'introduction', 'opening']),

    tpl('statement', 'Big statement / quote', 'intro', 'One big sentence in quotes with who said it.', [SLOT.title, SLOT.items('Attribution')], function (c, o) {
      var items = itemsOf(o), quote = o.title || (items[0] && items[0].text) || '', who = (o.title ? items : items.slice(1)).map(function (i) { return i.text; }).join(', ');
      var q = Math.min(c.W, c.H) * 0.12, top = c.my + c.H * (c.portrait ? 0.12 : 0.06);
      S(c, 'quote', ['M' + f2(q * 0.42) + ' ' + f2(q * 0.08) + ' Q' + f2(q * 0.08) + ' ' + f2(q * 0.24) + ' ' + f2(q * 0.1) + ' ' + f2(q * 0.62) + ' Q' + f2(q * 0.12) + ' ' + f2(q * 0.9) + ' ' + f2(q * 0.3) + ' ' + f2(q * 0.9) + ' Q' + f2(q * 0.44) + ' ' + f2(q * 0.9) + ' ' + f2(q * 0.44) + ' ' + f2(q * 0.72) + ' Q' + f2(q * 0.44) + ' ' + f2(q * 0.56) + ' ' + f2(q * 0.18) + ' ' + f2(q * 0.56),
        'M' + f2(q * 0.92) + ' ' + f2(q * 0.08) + ' Q' + f2(q * 0.58) + ' ' + f2(q * 0.24) + ' ' + f2(q * 0.6) + ' ' + f2(q * 0.62) + ' Q' + f2(q * 0.62) + ' ' + f2(q * 0.9) + ' ' + f2(q * 0.8) + ' ' + f2(q * 0.9) + ' Q' + f2(q * 0.94) + ' ' + f2(q * 0.9) + ' ' + f2(q * 0.94) + ' ' + f2(q * 0.72) + ' Q' + f2(q * 0.94) + ' ' + f2(q * 0.56) + ' ' + f2(q * 0.68) + ' ' + f2(q * 0.56)],
      { x: c.mx, y: top, w: q, h: q }, { color: c.accent, stroke: 7 * c.k });
      var showChar = c.landscape, qw = showChar ? c.W * 0.62 : c.W - 2 * c.mx - q * 0.4;
      var t = T(c, 'quote', quote, { x: c.mx + q * 0.4, y: top + q + 12 * c.k, w: qw, h: c.H * (c.portrait ? 0.48 : 0.5) }, { max: 96, min: 30, align: 'center', valign: 'middle', cue: firstNoun(quote) });
      if (who) { T(c, 'who', '— ' + who, { x: c.mx + q * 0.4, y: t.y + t.h + 40 * c.k, w: qw, h: c.H * 0.14 }, { max: 48, min: 20, align: 'right', color: c.accent, cue: firstNoun(who) }); }
      if (showChar) { A(c, 'char', 'character', o.character && artOf('character', o.character) ? o.character : 'thinking', { x: c.W * 0.74, y: c.H * 0.3, w: c.W * 0.2, h: c.H * 0.62 }, { valign: 'bottom' }); }
      else { A(c, 'char', 'character', o.character && artOf('character', o.character) ? o.character : 'thinking', { x: c.W * 0.3, y: c.H * 0.7, w: c.W * 0.4, h: c.H * 0.24 }, { valign: 'bottom' }); }
    }, ['quote', 'statement', 'said', 'motto', 'mission', 'vision', 'principle']),

    tpl('agenda', 'Agenda', 'list', 'A numbered agenda with a manager holding the plan.', [SLOT.title, SLOT.items('Agenda points')], function (c, o) {
      var items = itemsOf(o), top = titleBlock(c, o.title || 'Agenda'), ar = area(c, top), cols = c.landscape && items.length > 4 ? 2 : 1;
      var side = c.landscape && cols === 1;
      var listAr = side ? { x: ar.x, y: ar.y, w: ar.w * 0.68, h: ar.h } : ar;
      if (!side && !c.landscape && items.length <= 4) { listAr = { x: ar.x, y: ar.y, w: ar.w, h: ar.h * 0.68 }; }
      var bottom = listRows(c, items, listAr, 'number', { cols: cols, center: side });
      if (side) { A(c, 'char', 'character', 'manager', { x: ar.x + ar.w * 0.72, y: ar.y, w: ar.w * 0.28, h: ar.h }, { valign: 'bottom' }); }
      else if (!c.landscape && items.length <= 4) { A(c, 'char', 'character', 'manager', { x: ar.x, y: bottom + 30 * c.k, w: ar.w, h: ar.y + ar.h - bottom - 30 * c.k }, { valign: 'bottom' }); }
    }, ['agenda', 'overview', 'today', 'topics', 'outline', 'contents', 'plan']),

    tpl('process', '3-step process', 'flow', 'Numbered steps joined by arrows (any number of steps).', [SLOT.title, SLOT.items('Steps')], function (c, o) {
      var items = itemsOf(o), n = Math.max(1, items.length), top = titleBlock(c, o.title), ar = area(c, top), i;
      var row = (c.landscape && n <= 6) || (c.square && n <= 3), art = items.some(hasArt);
      if (row) {
        var cw = ar.w / n, r = Math.min(cw * 0.2, 64 * c.k * c.s, ar.h * 0.12), artH = art ? ar.h * 0.34 : 0;
        var cy = ar.y + artH + r + 20 * c.k + (art ? 0 : ar.h * 0.12);
        items.forEach(function (it, k) {
          var cx = ar.x + cw * (k + 0.5), cue = cueOf(it);
          if (art) { itemArt(c, 'art', it, { x: cx - cw * 0.4, y: ar.y, w: cw * 0.8, h: artH }, { cue: cue }); }
          numberEl(c, 'num', String(k + 1), cx, cy, r, { cue: cue });
          T(c, 'label', it.text, { x: cx - cw * 0.46, y: cy + r + 24 * c.k, w: cw * 0.92, h: ar.y + ar.h - (cy + r + 24 * c.k) }, { max: 50, min: 20, align: 'center', cue: cue });
          if (k < n - 1) {
            var x0 = cx + r + 18 * c.k, x1 = cx + cw - r - 18 * c.k;
            if (x1 - x0 > 30 * c.k) { conn(c, 'step', 'arrow', [[x0, cy], [x1, cy]], { color: c.accent, stroke: 6, cue: cueOf(items[k + 1]) }); }
          }
        });
      } else {
        var rh = ar.h / n, rr = Math.min(rh * 0.28, 58 * c.k * c.s), cx2 = ar.x + rr + 8 * c.k;
        items.forEach(function (it, k) {
          var cy2 = ar.y + rh * k + rh * 0.4, cue = cueOf(it);
          numberEl(c, 'num', String(k + 1), cx2, cy2, rr, { cue: cue });
          var tx = cx2 + rr + 30 * c.k, aw = art ? Math.min(rh * 0.8, ar.w * 0.22) : 0;
          T(c, 'label', it.text, { x: tx, y: cy2 - rh * 0.4 + 6 * c.k, w: ar.x + ar.w - tx - (aw ? aw + 20 * c.k : 0), h: rh * 0.8 - 12 * c.k }, { max: 50, min: 20, valign: 'middle', cue: cue });
          if (aw) { itemArt(c, 'art', it, { x: ar.x + ar.w - aw, y: cy2 - rh * 0.4, w: aw, h: rh * 0.8 }, { cue: cue }); }
          if (k < n - 1) {
            var y0 = cy2 + rr + 12 * c.k, y1 = cy2 + rh - rr - 12 * c.k;
            if (y1 - y0 > 24 * c.k) { conn(c, 'step', 'arrow', [[cx2, y0], [cx2, y1]], { color: c.accent, stroke: 6, cue: cueOf(items[k + 1]) }); }
          }
        });
      }
    }, ['steps', 'step', 'process', 'first', 'then', 'next', 'finally', 'how to', 'procedure', 'workflow']),

    tpl('timeline', 'Timeline', 'flow', 'Points on a line, with "2024: text" splitting into date + label.', [SLOT.title, SLOT.items('Events (date: text)')], function (c, o) {
      var items = itemsOf(o).map(function (it) {
        var m = /^\s*([^:]{1,24}):\s*(.+)$/.exec(it.text); // cap-ok: a short date label before the colon, the text is kept whole
        return { date: it.number || (m ? m[1] : ''), text: m ? m[2] : it.text };
      });
      var n = Math.max(1, items.length), top = titleBlock(c, o.title), ar = area(c, top);
      if (c.landscape ? n <= 6 : (!c.portrait && n <= 4)) {
        var ay = ar.y + ar.h / 2, cw = ar.w / n, dr = 14 * c.k;
        conn(c, 'axis', 'arrow', [[ar.x, ay], [ar.x + ar.w, ay]], { stroke: 6 });
        items.forEach(function (it, k) {
          var cx = ar.x + cw * (k + 0.5), up = k % 2 === 0, cue = firstNoun(it.text), w = Math.min(cw * 1.9, ar.w * 0.4), x = Math.max(ar.x, Math.min(ar.x + ar.w - w, cx - w / 2));
          add(c, { kind: 'shape', id: nid(c, 'dot'), shape: 'circle', x: r1(cx - dr), y: r1(ay - dr), w: r1(2 * dr), h: r1(2 * dr), color: c.accent, stroke: 6 * c.k, fill: 'none', effect: 'pop', cue: cue });
          var gap = 30 * c.k, hh = ar.h / 2 - gap - dr;
          w = n > 3 ? Math.min(cw * 1.8, 2 * Math.min(cx - ar.x, ar.x + ar.w - cx), ar.w * 0.4) : cw * 0.92;
          x = cx - w / 2;
          var dh = it.date ? Math.min(hh * 0.34, 70 * c.k) : 0;
          if (up) {
            if (it.date) { T(c, 'date', it.date, { x: x, y: ay - dr - gap - dh, w: w, h: dh }, { max: 48, min: 18, align: 'center', valign: 'bottom', color: c.accent, cue: cue }); }
            T(c, 'label', it.text, { x: x, y: ar.y, w: w, h: hh - dh - (dh ? 10 * c.k : 0) }, { max: 44, min: 18, align: 'center', valign: 'bottom', cue: cue });
          } else {
            if (it.date) { T(c, 'date', it.date, { x: x, y: ay + dr + gap, w: w, h: dh }, { max: 48, min: 18, align: 'center', valign: 'top', color: c.accent, cue: cue }); }
            T(c, 'label', it.text, { x: x, y: ay + dr + gap + dh + (dh ? 10 * c.k : 0), w: w, h: hh - dh - (dh ? 10 * c.k : 0) }, { max: 44, min: 18, align: 'center', valign: 'top', cue: cue });
          }
        });
      } else {
        var ax = ar.x + 40 * c.k, rh = ar.h / n, dr2 = 14 * c.k;
        conn(c, 'axis', 'arrow', [[ax, ar.y], [ax, ar.y + ar.h]], { stroke: 6 });
        items.forEach(function (it, k) {
          var cy = ar.y + rh * (k + 0.5), cue = firstNoun(it.text), tx = ax + dr2 + 40 * c.k, tw = ar.x + ar.w - tx;
          add(c, { kind: 'shape', id: nid(c, 'dot'), shape: 'circle', x: r1(ax - dr2), y: r1(cy - dr2), w: r1(2 * dr2), h: r1(2 * dr2), color: c.accent, stroke: 6 * c.k, fill: 'none', effect: 'pop', cue: cue });
          var dh = it.date ? rh * 0.3 : 0;
          if (it.date) { T(c, 'date', it.date, { x: tx, y: cy - rh * 0.45, w: tw, h: dh }, { max: 48, min: 18, color: c.accent, valign: 'bottom', cue: cue }); }
          T(c, 'label', it.text, { x: tx, y: cy - rh * 0.45 + dh + 6 * c.k, w: tw, h: rh * 0.9 - dh - 6 * c.k }, { max: 44, min: 18, valign: it.date ? 'top' : 'middle', cue: cue });
        });
      }
    }, ['timeline', 'history', 'roadmap', 'milestones', 'phases', 'years', 'when', 'schedule']),

    tpl('comparison', 'Comparison (A vs. B)', 'compare', 'Two columns with a "vs" in the middle; the first item of each half is its heading.', [SLOT.title, SLOT.items('Items (first half = left)')], function (c, o) {
      twoPanels(c, o, { split: function (it) { return splitHalf(it); }, labels: [], vs: true, marker: ['dot', 'dot'] });
    }, ['vs', 'versus', 'compare', 'comparison', 'difference', 'or', 'option', 'alternative']),

    tpl('before-after', 'Before → after', 'compare', 'A stressed "before" and a happy "after", joined by an arrow.', [SLOT.title, SLOT.items('Before / after')], function (c, o) {
      twoPanels(c, o, { split: function (it) { return splitHalf(it); }, labels: [o.labels && o.labels[0] || 'Before', o.labels && o.labels[1] || 'After'], characters: ['stressed', 'celebrating'], colors: [c.bad, c.good] });
    }, ['before', 'after', 'change', 'transformation', 'improvement', 'old', 'new']),

    tpl('problem-solution', 'Problem → solution', 'compare', 'A confused person with the problem, an idea with the solution.', [SLOT.title, SLOT.items('Problem / solution')], function (c, o) {
      twoPanels(c, o, { split: function (it) { return splitHalf(it); }, labels: [o.labels && o.labels[0] || 'Problem', o.labels && o.labels[1] || 'Solution'], characters: ['confused', 'idea'], colors: [c.bad, c.good] });
    }, ['problem', 'solution', 'issue', 'challenge', 'fix', 'solve', 'answer', 'pain']),

    tpl('pros-cons', 'Pros and cons', 'compare', 'Two lists with a check and a cross badge (prefix items with + or -).', [SLOT.title, SLOT.items('Pros (+) / cons (-)')], function (c, o) {
      twoPanels(c, o, { split: function (it) { return splitHalf(it, 'pro', 'con'); }, labels: [o.labels && o.labels[0] || 'Pros', o.labels && o.labels[1] || 'Cons'], badges: ['check-badge', 'cross-badge'], colors: [c.good, c.bad], vs: false, marker: ['check', 'cross'] });
    }, ['pros', 'cons', 'advantages', 'disadvantages', 'benefits', 'risks', 'trade-off']),

    tpl('hub-spoke', 'Hub and spoke', 'structure', 'A centre with the items around it, each joined by a line.', [SLOT.title, { id: 'center', kind: 'text', label: 'Centre' }, SLOT.items('Around the centre')], function (c, o) {
      var items = itemsOf(o), n = Math.max(1, items.length), center = o.center || o.title || '', showTitle = !!(o.center && o.title);
      var top = showTitle ? titleBlock(c, o.title) : c.my, ar = area(c, top);
      var bw = (c.landscape ? ar.w * 0.24 : c.square ? ar.w * 0.31 : ar.w * 0.4) * Math.min(1, c.s + 0.1), bh = ar.h * (n > 4 ? 0.2 : 0.24) * Math.min(1, c.s + 0.1);
      var cx = ar.x + ar.w / 2, cy = ar.y + ar.h / 2, rx = ar.w / 2 - bw / 2, ry = ar.h / 2 - bh / 2, cr = Math.min(rx * 0.42, ry * 0.5, 190 * c.k);
      add(c, { kind: 'shape', id: nid(c, 'hub'), shape: 'circle', x: r1(cx - cr), y: r1(cy - cr), w: r1(2 * cr), h: r1(2 * cr), color: c.accent, stroke: 7 * c.k, fill: 'none', effect: 'draw', cue: firstNoun(center) });
      if (center) { T(c, 'center', center, { x: cx - cr * 0.7, y: cy - cr * 0.7, w: cr * 1.4, h: cr * 1.4 }, { max: 54, min: 18, align: 'center', valign: 'middle', color: c.accent, cue: firstNoun(center) }); }
      var start = n === 2 && c.landscape ? Math.PI : -Math.PI / 2;
      items.forEach(function (it, k) {
        var an = start + k * Math.PI * 2 / n, px = cx + Math.cos(an) * rx, py = cy + Math.sin(an) * ry, cue = cueOf(it);
        var hh = Math.max(bh, needH(c, it.text, bw * 0.84)), b = { x: px - bw / 2, y: py - hh / 2, w: bw, h: hh };
        frameBox(c, 'box', 'frame-rounded', b, { color: c.ink, cue: cue });
        T(c, 'label', it.text, { x: b.x + bw * 0.08, y: b.y + hh * 0.12, w: bw * 0.84, h: hh * 0.76 }, { max: 42, min: 16, align: 'center', valign: 'middle', cue: cue });
        var dx = px - cx, dy = py - cy, L = Math.sqrt(dx * dx + dy * dy) || 1, ux = dx / L, uy = dy / L;
        var tEdge = Math.min(Math.abs((bw / 2) / (ux || 1e-9)), Math.abs((hh / 2) / (uy || 1e-9)));
        var p0 = [cx + ux * (cr + 14 * c.k), cy + uy * (cr + 14 * c.k)], p1 = [px - ux * (tEdge + 14 * c.k), py - uy * (tEdge + 14 * c.k)];
        if ((p1[0] - p0[0]) * ux + (p1[1] - p0[1]) * uy > 20 * c.k) { conn(c, 'spoke', 'line', [p0, p1], { stroke: 5, cue: cue }); }
      });
    }, ['hub', 'spoke', 'central', 'around', 'ecosystem', 'integrations', 'connected', 'platform', 'core']),

    tpl('funnel', 'Funnel', 'structure', 'Layers that get narrower downwards (leads → customers).', [SLOT.title, SLOT.items('Layers, widest first')], function (c, o) { layers(c, o, 'funnel'); },
      ['funnel', 'conversion', 'leads', 'pipeline', 'filter', 'narrow', 'sales']),
    tpl('pyramid', 'Pyramid', 'structure', 'Layers that get wider downwards (top = most important).', [SLOT.title, SLOT.items('Layers, top first')], function (c, o) { layers(c, o, 'pyramid'); },
      ['pyramid', 'hierarchy', 'levels', 'foundation', 'layers', 'priority', 'maslow']),

    tpl('cycle', 'Cycle', 'flow', 'Steps around a circle with curved arrows between them.', [SLOT.title, { id: 'center', kind: 'text', label: 'Centre (optional)' }, SLOT.items('Steps')], function (c, o) {
      var items = itemsOf(o), n = Math.max(1, items.length), top = titleBlock(c, o.title), ar = area(c, top);
      var bw = (c.landscape ? ar.w * 0.24 : ar.w * 0.38) * Math.min(1, c.s + 0.1), bh = Math.min(ar.h * 0.2, 200 * c.k) * Math.min(1, c.s + 0.1);
      var cx = ar.x + ar.w / 2, cy = ar.y + ar.h / 2, R = Math.min(ar.w / 2 - bw / 2, ar.h / 2 - bh / 2), Rx = c.landscape ? Math.min(ar.w / 2 - bw / 2, R * 1.6) : R;
      var boxes = items.map(function (it, k) {
        var hh = Math.max(bh, needH(c, it.text, bw * 0.84)), an = -Math.PI / 2 + k * Math.PI * 2 / n, b = { x: cx + Math.cos(an) * Rx - bw / 2, y: cy + Math.sin(an) * R - hh / 2, w: bw, h: hh, an: an };
        var cue = cueOf(it);
        frameBox(c, 'box', 'frame-rounded', b, { color: c.ink, cue: cue });
        T(c, 'label', it.text, { x: b.x + bw * 0.08, y: b.y + hh * 0.12, w: bw * 0.84, h: hh * 0.76 }, { max: 42, min: 16, align: 'center', valign: 'middle', cue: cue });
        return b;
      });
      function at(a) { return [cx + Math.cos(a) * Rx, cy + Math.sin(a) * R]; }
      function out(p, b) { var pad = 16 * c.k; return p[0] < b.x - pad || p[0] > b.x + b.w + pad || p[1] < b.y - pad || p[1] > b.y + b.h + pad; }
      boxes.forEach(function (b, k) {
        var nb = boxes[(k + 1) % n], a0 = b.an, a1 = nb.an + (k + 1 < n ? 0 : Math.PI * 2), s0 = a0, s1 = a1, step = (a1 - a0) / 200;
        while (s0 < a1 && !out(at(s0), b)) { s0 += step; }
        while (s1 > s0 && !out(at(s1), nb)) { s1 -= step; }
        if (s1 - s0 > 0.12) {
          var pts = []; for (var i = 0; i <= 16; i++) { pts.push(at(s0 + (s1 - s0) * i / 16)); }
          conn(c, 'turn', 'arrow', pts, { color: c.accent, stroke: 6, cue: cueOf(items[(k + 1) % n]) });
        }
      });
      if (o.center) { var cw = Math.max(0, Math.min(Rx, R) * 0.9); if (cw > 60 * c.k) { T(c, 'center', o.center, { x: cx - cw / 2, y: cy - cw / 4, w: cw, h: cw / 2 }, { max: 48, min: 16, align: 'center', valign: 'middle', color: c.accent }); } }
    }, ['cycle', 'loop', 'repeat', 'continuous', 'iterate', 'lifecycle', 'circle', 'round']),

    tpl('stats', 'Big numbers', 'data', 'Two to four big numbers that count up, each with a label.', [SLOT.title, SLOT.number], function (c, o) {
      var items = itemsOf(o).map(function (it) {
        if (it.number) { return { n: it.number, text: it.text, src: it }; }
        var m = /^\s*([-+]?[$€£]?\d[\d.,\/]*\s?(?:%|[kKmMbB]n?\b|x\b|×)?)\s*[-–:]?\s*(.*)$/.exec(it.text);
        return m ? { n: m[1].trim(), text: m[2], src: it } : { n: '', text: it.text, src: it };
      });
      var n = Math.max(1, items.length), top = titleBlock(c, o.title), ar = area(c, top);
      var cols = c.landscape ? (n <= 4 ? n : 3) : c.square ? (n <= 2 ? n : 2) : (n <= 3 ? 1 : 2), rows = Math.ceil(n / cols);
      var gap = 34 * c.k, cw = (ar.w - gap * (cols - 1)) / cols, rh = Math.min((ar.h - gap * (rows - 1)) / rows, c.portrait && cols === 1 ? 420 * c.k : 9999);
      var y0 = ar.y + (ar.h - (rh * rows + gap * (rows - 1))) / 2;
      items.forEach(function (it, k) {
        var col = k % cols, row = Math.floor(k / cols), b = { x: ar.x + col * (cw + gap), y: y0 + row * (rh + gap), w: cw, h: rh }, cue = firstNoun(it.text) || it.n;
        frameBox(c, 'cell', 'frame-hand', b, { color: c.ink, cue: cue });
        var pad = 28 * c.k, inner = { x: b.x + pad, y: b.y + pad, w: b.w - 2 * pad, h: b.h - 2 * pad };
        var nh = it.n ? inner.h * (it.text ? 0.55 : 0.9) : 0;
        if (it.n) { T(c, 'num', it.n, { x: inner.x, y: inner.y, w: inner.w, h: nh }, { max: 150, min: 30, align: 'center', valign: 'bottom', color: c.accent, effect: 'count', cue: cue }); }
        if (it.text) { T(c, 'label', it.text, { x: inner.x, y: inner.y + nh + 10 * c.k, w: inner.w, h: inner.h - nh - 10 * c.k }, { max: 44, min: 16, align: 'center', valign: it.n ? 'top' : 'middle', cue: cue }); }
      });
    }, ['stats', 'statistics', 'numbers', 'percent', 'metrics', 'kpi', 'facts', 'figures', 'results']),

    tpl('qa', 'Question and answer', 'conversation', 'A question bubble from one person, the answer from the robot assistant.', [SLOT.title, SLOT.items('Question, answer')], function (c, o) {
      var items = itemsOf(o), q = (items[0] && items[0].text) || o.title || '?', a = items.slice(1).map(function (i) { return i.text; }).join(' ') || '…';
      var top = items.length && o.title ? titleBlock(c, o.title) : c.my, ar = area(c, top), chA = o.character && artOf('character', o.character) ? o.character : 'confused';
      function bubble(role, text, box, tail, color) {
        var def = CALLOUT_DEFS[2], sw = 6 * c.k, inner = calloutInner('speech-rect', box.w, box.h, def);
        var fit = fitSize(text, inner.w * 0.92, inner.h, 50 * c.k * c.s, Math.max(14, 18 * c.k), c.font);
        var bodyH = Math.min(box.h * (1 - def.tail), fit.h / def.fy + sw * 4), hh = bodyH / (1 - def.tail), b = { x: box.x, y: box.y + box.h - hh, w: box.w, h: hh };
        S(c, role, calloutSpecs('speech-rect', b.w, b.h, sw, def, tail), b, { color: color, stroke: sw, cue: firstNoun(text) });
        var inr = calloutInner('speech-rect', b.w, b.h, def);
        T(c, role + 't', text, { x: b.x + inr.x, y: b.y + inr.y, w: inr.w, h: inr.h }, { max: 50, min: 18, align: 'center', valign: 'middle', cue: firstNoun(text) });
      }
      if (c.portrait) {
        var g = 16 * c.k;
        bubble('q', q, { x: ar.x, y: ar.y, w: ar.w * 0.86, h: ar.h * 0.27 }, 'left', c.accent);
        A(c, 'charq', 'character', chA, { x: ar.x, y: ar.y + ar.h * 0.27 + g, w: ar.w * 0.45, h: ar.h * 0.22 - g }, { align: 'left', valign: 'top' });
        bubble('a', a, { x: ar.x + ar.w * 0.14, y: ar.y + ar.h * 0.5, w: ar.w * 0.86, h: ar.h * 0.26 }, 'right', c.second);
        A(c, 'chara', 'character', 'robot', { x: ar.x + ar.w * 0.55, y: ar.y + ar.h * 0.76 + g, w: ar.w * 0.45, h: ar.h * 0.24 - g }, { align: 'right', valign: 'top' });
      } else {
        var bw = ar.w * 0.44, bh2 = ar.h * 0.5, cy = ar.y + bh2 + 10 * c.k;
        bubble('q', q, { x: ar.x, y: ar.y, w: bw, h: bh2 }, 'left', c.accent);
        bubble('a', a, { x: ar.x + ar.w - bw, y: ar.y, w: bw, h: bh2 }, 'right', c.second);
        A(c, 'charq', 'character', chA, { x: ar.x, y: cy, w: bw * 0.6, h: ar.y + ar.h - cy }, { align: 'left', valign: 'bottom' });
        A(c, 'chara', 'character', 'robot', { x: ar.x + ar.w - bw * 0.6, y: cy, w: bw * 0.6, h: ar.y + ar.h - cy }, { align: 'right', valign: 'bottom' });
      }
    }, ['question', 'answer', 'q&a', 'faq', 'ask', 'why', 'how', 'what']),

    tpl('checklist', 'Checklist', 'list', 'Ticked boxes with a clipboard.', [SLOT.title, SLOT.items('Checklist items')], function (c, o) {
      var items = itemsOf(o), top = titleBlock(c, o.title || 'Checklist'), ar = area(c, top), cols = c.landscape && items.length > 4 ? 2 : 1;
      var side = c.landscape && cols === 1, listAr = side ? { x: ar.x + ar.w * 0.3, y: ar.y, w: ar.w * 0.7, h: ar.h } : ar;
      if (!c.landscape && items.length <= 4) { listAr = { x: ar.x, y: ar.y, w: ar.w, h: ar.h * 0.7 }; }
      var bottom = listRows(c, items, listAr, 'check', { cols: cols, center: side });
      if (side) { A(c, 'prop', 'prop', 'clipboard', { x: ar.x, y: ar.y + ar.h * 0.1, w: ar.w * 0.24, h: ar.h * 0.8 }); }
      else if (!c.landscape && items.length <= 4) { A(c, 'prop', 'prop', 'clipboard', { x: ar.x, y: bottom + 30 * c.k, w: ar.w, h: ar.y + ar.h - bottom - 30 * c.k }); }
    }, ['checklist', 'check', 'todo', 'to-do', 'tasks', 'requirements', 'ready', 'done']),

    tpl('team', 'Team intro', 'people', 'Up to six people with their names (use "Name — role").', [SLOT.title, SLOT.items('Names'), SLOT.character], function (c, o) {
      var items = itemsOf(o), n = Math.max(1, items.length), top = titleBlock(c, o.title || 'Meet the team'), ar = area(c, top);
      var cols = c.landscape ? n : c.square ? (n <= 3 ? n : 3) : (n <= 2 ? n : 2), rows = Math.ceil(n / cols);
      var cw = ar.w / cols, rh = ar.h / rows, defaults = ['waving', 'manager', 'developer', 'phone', 'thinking', 'pointing-right'];
      items.forEach(function (it, k) {
        var col = k % cols, row = Math.floor(k / cols), x = ar.x + col * cw, y = ar.y + row * rh, cue = firstNoun(it.text);
        var nameH = Math.min(rh * 0.3, 160 * c.k), chId = it.character && artOf('character', it.character) ? it.character : defaults[k % defaults.length];
        A(c, 'char', 'character', chId, { x: x + cw * 0.08, y: y + 8 * c.k, w: cw * 0.84, h: rh - nameH - 20 * c.k }, { valign: 'bottom', cue: cue });
        T(c, 'name', it.text, { x: x + cw * 0.03, y: y + rh - nameH, w: cw * 0.94, h: nameH - 8 * c.k }, { max: 44, min: 16, align: 'center', valign: 'top', cue: cue });
      });
    }, ['team', 'people', 'members', 'meet', 'who', 'staff', 'roles', 'introduce']),

    tpl('cta', 'Conclusion / call to action', 'outro', 'A closing message, the next steps and a rocket.', [SLOT.title, SLOT.items('Next steps'), SLOT.character], function (c, o) {
      var items = itemsOf(o), top = titleBlock(c, o.title || 'Next steps', { max: 96 }), ar = area(c, top);
      var chId = o.character && artOf('character', o.character) ? o.character : 'pointing-left';
      if (c.landscape) {
        var listAr = { x: ar.x, y: ar.y, w: ar.w * 0.62, h: ar.h };
        if (items.length) { listRows(c, items, listAr, 'arrow', { center: true }); }
        A(c, 'char', 'character', chId, { x: ar.x + ar.w * 0.66, y: ar.y + ar.h * 0.15, w: ar.w * 0.22, h: ar.h * 0.85 }, { valign: 'bottom' });
        A(c, 'prop', 'prop', 'rocket', { x: ar.x + ar.w * 0.88, y: ar.y, w: ar.w * 0.12, h: ar.h * 0.4 }, { valign: 'top' });
      } else {
        var lh = items.length ? ar.h * Math.min(0.62, 0.16 * items.length + 0.1) : 0;
        var bottom = items.length ? listRows(c, items, { x: ar.x, y: ar.y, w: ar.w, h: lh }, 'arrow', {}) : ar.y;
        var y = bottom + 30 * c.k, h = ar.y + ar.h - y;
        A(c, 'char', 'character', chId === 'pointing-left' ? 'celebrating' : chId, { x: ar.x, y: y, w: ar.w * 0.6, h: h }, { valign: 'bottom', align: 'left' });
        A(c, 'prop', 'prop', 'rocket', { x: ar.x + ar.w * 0.64, y: y, w: ar.w * 0.36, h: h * 0.7 }, { valign: 'top' });
      }
    }, ['conclusion', 'summary', 'next steps', 'call to action', 'thank you', 'thanks', 'get started', 'sign up', 'join', 'wrap up']),

    tpl('big-number', 'Big number reveal', 'data', 'One huge number that counts up, what it means and a character pointing at it.', [SLOT.title, SLOT.number, SLOT.character], function (c, o) {
      var items = itemsOf(o), first = items[0] || { text: '' };
      var m = /^\s*([-+]?[$€£]?\d[\d.,\/]*\s?(?:%|[kKmMbB]n?\b|x\b|×)?)\s*[-–:]?\s*(.*)$/.exec(first.text);
      var numTxt = first.number || (m ? m[1].trim() : first.text), label = first.number ? first.text : (m ? m[2] : ''), rest = items.slice(1);
      var top = o.title ? titleBlock(c, o.title) : c.my, ar = area(c, top), cue = firstNoun(label) || firstNoun(numTxt) || numTxt;
      var chId = o.character && artOf('character', o.character) ? o.character : (c.landscape ? 'pointing-left' : 'pointing-up');
      var main = c.landscape ? { x: ar.x, y: ar.y, w: ar.w * 0.64, h: ar.h } : { x: ar.x, y: ar.y, w: ar.w, h: ar.h * (rest.length ? 0.66 : 0.62) };
      var nh = main.h * (label ? 0.5 : 0.7) * (rest.length ? 0.8 : 1);
      var nEl = T(c, 'num', numTxt, { x: main.x, y: main.y, w: main.w, h: nh }, { max: 300, min: 80, align: 'center', valign: 'bottom', color: c.accent, effect: 'count', cue: cue });
      squiggle(c, main.x + main.w / 2, nEl.y + nEl.h + 14 * c.k, Math.min(nEl._width || main.w, main.w) * 0.7);
      var y = nEl.y + nEl.h + 44 * c.k;
      if (label) { var lb = T(c, 'label', label, { x: main.x, y: y, w: main.w, h: Math.max(MIN_TEXT * c.k * 1.6, main.h * 0.2) }, { max: 64, min: 30, align: 'center', cue: cue }); y = lb.y + lb.h + 24 * c.k; }
      if (rest.length) { y = listRows(c, rest, { x: main.x + main.w * 0.1, y: y, w: main.w * 0.8, h: main.y + main.h - y }, 'dot', { size: 44, maxRow: 110 }); }
      if (c.landscape) { A(c, 'char', 'character', chId, { x: ar.x + ar.w * 0.68, y: ar.y + ar.h * 0.08, w: ar.w * 0.32, h: ar.h * 0.92 }, { valign: 'bottom', expression: 'happy' }); }
      else {
        var cy0 = Math.max(y, main.y + main.h) + 20 * c.k;
        if (ar.y + ar.h - cy0 > ar.h * 0.18) { A(c, 'char', 'character', chId, { x: ar.x, y: cy0, w: ar.w, h: ar.y + ar.h - cy0 }, { valign: 'bottom', expression: 'happy' }); }
      }
    }, ['number', 'big number', 'reveal', 'percent', 'kpi', 'result', 'headline figure']),

    tpl('journey', 'Journey / road map', 'flow', 'A winding road with a pin for every milestone.', [SLOT.title, SLOT.items('Milestones')], function (c, o) {
      var items = itemsOf(o), n = Math.max(1, items.length), top = titleBlock(c, o.title), ar = area(c, top), i, k;
      var r = Math.min(46 * c.k * c.s + 12 * c.k, (c.portrait ? ar.h : ar.w) / n * 0.24), half = 18 * c.k;
      if (!c.portrait) {
        var amp = ar.h * 0.1, cy = ar.y + ar.h * 0.52, yAt = function (x) { return cy + amp * Math.sin((x - ar.x) / ar.w * Math.PI * 2 + 0.6); };
        var e1 = [], e2 = [];
        for (i = 0; i <= 48; i++) { var x = ar.x + ar.w * i / 48; e1.push([x, yAt(x) - half]); e2.push([x, yAt(x) + half]); }
        conn(c, 'road', 'line', e1, { color: c.ink, stroke: 6 }); conn(c, 'road', 'line', e2, { color: c.ink, stroke: 6 });
        var cw = ar.w / n, upB = cy - amp - half - 2 * r - 18 * c.k, dnT = cy + amp + half + 18 * c.k;
        items.forEach(function (it, j) {
          var px = ar.x + cw * (j + 0.5), py = yAt(px), cue = cueOf(it), up = j % 2 === 0;
          var w = Math.min(n > 2 ? cw * 1.8 : cw * 0.94, 2 * (px - ar.x), 2 * (ar.x + ar.w - px), ar.w * 0.42), bx = px - w / 2;
          A(c, 'pin', 'prop', 'map-pin', { x: px - r, y: py - 2 * r - 4 * c.k, w: 2 * r, h: 2 * r }, { color: j === n - 1 ? c.accent : c.second, cue: cue });
          if (up) { T(c, 'label', it.text, { x: bx, y: ar.y, w: w, h: upB - ar.y }, { max: 46, min: 20, align: 'center', valign: 'bottom', cue: cue }); }
          else { T(c, 'label', it.text, { x: bx, y: dnT, w: w, h: ar.y + ar.h - dnT }, { max: 46, min: 20, align: 'center', valign: 'top', cue: cue }); }
        });
      } else {
        var ampx = ar.w * 0.05, x0 = ar.x + ar.w * 0.12, xAt = function (y) { return x0 + ampx * Math.sin((y - ar.y) / ar.h * Math.PI * 2 + 0.6); };
        var f1 = [], f2 = [];
        for (k = 0; k <= 48; k++) { var yy = ar.y + ar.h * k / 48; f1.push([xAt(yy) - half, yy]); f2.push([xAt(yy) + half, yy]); }
        conn(c, 'road', 'line', f1, { color: c.ink, stroke: 6 }); conn(c, 'road', 'line', f2, { color: c.ink, stroke: 6 });
        var rh = ar.h / n, tx = x0 + ampx + half + 2 * r + 24 * c.k;
        items.forEach(function (it, j) {
          var py2 = ar.y + rh * (j + 0.5), px2 = xAt(py2), cue = cueOf(it);
          A(c, 'pin', 'prop', 'map-pin', { x: px2 + half + 6 * c.k, y: py2 - 2 * r, w: 2 * r, h: 2 * r }, { color: j === n - 1 ? c.accent : c.second, cue: cue });
          T(c, 'label', it.text, { x: tx, y: py2 - rh * 0.45, w: ar.x + ar.w - tx, h: rh * 0.9 }, { max: 46, min: 20, valign: 'middle', cue: cue });
        });
      }
    }, ['journey', 'road', 'path', 'map', 'milestones', 'route', 'customer journey', 'adoption']),

    tpl('org-chart', 'Org / team chart', 'people', 'A lead on top and the team below, joined by lines (first item = the lead).', [SLOT.title, SLOT.items('Lead, then team')], function (c, o) {
      var items = itemsOf(o), lead = items[0] || { text: 'Lead' }, team = items.slice(1), m = team.length;
      var top = titleBlock(c, o.title || 'Our team'), ar = area(c, top);
      var maxCols = c.landscape ? 4 : c.square ? 3 : 2, cols = Math.max(1, Math.min(m, maxCols)), rows = Math.max(1, Math.ceil(m / cols));
      if (rows > 1 && cols % 2) { cols = Math.max(2, cols - 1); rows = Math.ceil(m / cols); }
      var lw = Math.min(ar.w * (c.landscape ? 0.36 : 0.6), 620 * c.k), lh = Math.min(ar.h * (m ? 0.2 : 0.36), 170 * c.k);
      var lb = { x: ar.x + (ar.w - lw) / 2, y: ar.y, w: lw, h: lh };
      frameBox(c, 'lead', 'frame-rounded', lb, { color: c.accent, cue: firstNoun(lead.text) });
      T(c, 'leadt', lead.text, { x: lb.x + lw * 0.08, y: lb.y + lh * 0.12, w: lw * 0.84, h: lh * 0.76 }, { max: 50, min: 20, align: 'center', valign: 'middle', color: c.accent, cue: firstNoun(lead.text) });
      if (!m) { return; }
      var gapX = 30 * c.k, gapY = 70 * c.k, rowsTop = lb.y + lh + 90 * c.k;
      var bw = (ar.w - gapX * (cols - 1)) / cols, rowH = (ar.y + ar.h - rowsTop - gapY * (rows - 1)) / rows, bh = Math.min(rowH, 200 * c.k);
      var cx = c.W / 2, trunkEnd = rowsTop + (rows - 1) * (rowH + gapY) - 40 * c.k;
      conn(c, 'org', 'line', [[cx, lb.y + lh + 12 * c.k], [cx, trunkEnd]], { stroke: 5 });
      for (var r = 0; r < rows; r++) {
        var rowItems = team.slice(r * cols, r * cols + cols), ry = rowsTop + r * (rowH + gapY), bus = ry - 40 * c.k, n2 = rowItems.length;
        var off = (ar.w - (n2 * bw + (n2 - 1) * gapX)) / 2, xs = rowItems.map(function (_, j) { return ar.x + off + j * (bw + gapX) + bw / 2; });
        var bx0 = Math.min(cx, xs[0]), bx1 = Math.max(cx, xs[xs.length - 1]);
        if (bx1 - bx0 > 4) { conn(c, 'org', 'line', [[bx0, bus], [bx1, bus]], { stroke: 5 }); }
        rowItems.forEach(function (it, j) {
          var b = { x: xs[j] - bw / 2, y: ry, w: bw, h: bh }, cue = cueOf(it);
          conn(c, 'org', 'line', [[xs[j], bus], [xs[j], ry - 12 * c.k]], { stroke: 5, cue: cue });
          frameBox(c, 'box', 'frame-rounded', b, { color: c.ink, cue: cue });
          T(c, 'label', it.text, { x: b.x + bw * 0.08, y: b.y + bh * 0.12, w: bw * 0.84, h: bh * 0.76 }, { max: 42, min: 16, align: 'center', valign: 'middle', cue: cue });
        });
      }
    }, ['org chart', 'organisation', 'organization', 'reports to', 'hierarchy', 'team structure', 'lead', 'roles']),

    tpl('do-dont', "Do and don't", 'compare', "Two lists with a check and a cross (prefix items with do: / don't:).", [SLOT.title, SLOT.items("Do: / don't:")], function (c, o) {
      twoPanels(c, o, { split: splitPrefix(/^do\s*[:\-–]\s*/i, /^(don'?t|do not)\s*[:\-–]\s*/i), labels: [o.labels && o.labels[0] || 'Do', o.labels && o.labels[1] || "Don't"],
        badges: ['check-badge', 'cross-badge'], colors: [c.good, c.bad], vs: false, marker: ['check', 'cross'] });
    }, ['do', "don't", 'dos and donts', 'rules', 'guidelines', 'best practice', 'etiquette']),

    tpl('myth-fact', 'Myth vs. fact', 'compare', 'What people believe and what is true (prefix items with myth: / fact:).', [SLOT.title, SLOT.items('Myth: / fact:')], function (c, o) {
      twoPanels(c, o, { split: splitPrefix(/^myths?\s*[:\-–]\s*/i, /^(facts?|truth|reality)\s*[:\-–]\s*/i), labels: [o.labels && o.labels[0] || 'Myth', o.labels && o.labels[1] || 'Fact'],
        badges: ['cross-badge', 'check-badge'], colors: [c.bad, c.good], vs: true, marker: ['cross', 'check'] });
    }, ['myth', 'fact', 'misconception', 'truth', 'believe', 'reality', 'debunk']),

    tpl('quote-portrait', 'Quote with a portrait', 'intro', 'A quote next to a portrait in a photo frame, with who said it.', [SLOT.title, SLOT.items('Attribution'), SLOT.character], function (c, o) {
      var items = itemsOf(o), quote = o.title || (items[0] && items[0].text) || '', who = (o.title ? items : items.slice(1)).map(function (i) { return i.text; }).join(', ');
      var chId = o.character && artOf('character', o.character) ? o.character : 'portrait', pb, qb;
      if (c.landscape) {
        var pw = c.W * 0.27;
        pb = { x: c.mx + c.W * 0.02, y: c.my + (c.H - 2 * c.my - pw * 1.12) / 2, w: pw, h: pw * 1.12 };
        qb = { x: pb.x + pb.w + c.W * 0.07, y: c.my + c.H * 0.08, w: c.W - c.mx - (pb.x + pb.w + c.W * 0.07), h: c.H - 2 * c.my - c.H * 0.16 };
      } else {
        var pw2 = c.W * (c.square ? 0.42 : 0.5);
        pb = { x: (c.W - pw2) / 2, y: c.my, w: pw2, h: pw2 * 1.12 };
        qb = { x: c.mx, y: pb.y + pb.h + 50 * c.k, w: c.W - 2 * c.mx, h: c.H - c.my - (pb.y + pb.h + 50 * c.k) };
      }
      frameBox(c, 'photo', 'polaroid', pb, { color: c.ink, cue: firstNoun(who) || firstNoun(quote) });
      var mg = Math.min(pb.w, pb.h) * 0.06 + 6 * c.k, ph = { x: pb.x + mg * 1.4, y: pb.y + mg * 1.4, w: pb.w - mg * 2.8, h: pb.h * 0.7 - mg * 2 };
      A(c, 'char', 'character', chId, ph, { valign: 'bottom', expression: 'happy' });
      if (who) { T(c, 'who', who, { x: pb.x + pb.w * 0.06, y: pb.y + pb.h * 0.72, w: pb.w * 0.88, h: pb.h * 0.24 }, { max: 40, min: 18, align: 'center', valign: 'middle', color: c.accent, cue: firstNoun(who) }); }
      var q = Math.min(qb.w, qb.h) * 0.18;
      S(c, 'quote', ['M' + f2(q * 0.42) + ' ' + f2(q * 0.08) + ' Q' + f2(q * 0.08) + ' ' + f2(q * 0.24) + ' ' + f2(q * 0.1) + ' ' + f2(q * 0.62) + ' Q' + f2(q * 0.12) + ' ' + f2(q * 0.9) + ' ' + f2(q * 0.3) + ' ' + f2(q * 0.9) + ' Q' + f2(q * 0.44) + ' ' + f2(q * 0.9) + ' ' + f2(q * 0.44) + ' ' + f2(q * 0.72) + ' Q' + f2(q * 0.44) + ' ' + f2(q * 0.56) + ' ' + f2(q * 0.18) + ' ' + f2(q * 0.56),
        'M' + f2(q * 0.92) + ' ' + f2(q * 0.08) + ' Q' + f2(q * 0.58) + ' ' + f2(q * 0.24) + ' ' + f2(q * 0.6) + ' ' + f2(q * 0.62) + ' Q' + f2(q * 0.62) + ' ' + f2(q * 0.9) + ' ' + f2(q * 0.8) + ' ' + f2(q * 0.9) + ' Q' + f2(q * 0.94) + ' ' + f2(q * 0.9) + ' ' + f2(q * 0.94) + ' ' + f2(q * 0.72) + ' Q' + f2(q * 0.94) + ' ' + f2(q * 0.56) + ' ' + f2(q * 0.68) + ' ' + f2(q * 0.56)],
      { x: qb.x, y: qb.y, w: q, h: q }, { color: c.accent, stroke: 7 * c.k });
      T(c, 'quote', quote, { x: qb.x, y: qb.y + q + 12 * c.k, w: qb.w, h: qb.h - q - 12 * c.k }, { max: 88, min: 30, align: c.landscape ? 'left' : 'center', valign: 'middle', cue: firstNoun(quote) });
    }, ['quote', 'testimonial', 'portrait', 'customer says', 'feedback', 'voice', 'interview'])
  ];

  function layers(c, o, kind) {
    var items = itemsOf(o), n = Math.max(1, items.length), top = titleBlock(c, o.title), ar = area(c, top);
    var showChar = c.landscape, shapeW = showChar ? ar.w * 0.66 : ar.w, gap = 10 * c.k;
    var lh = Math.min((ar.h - gap * (n - 1)) / n, 220 * c.k), totalH = lh * n + gap * (n - 1), y0 = ar.y + (ar.h - totalH) / 2, cx = ar.x + shapeW / 2;
    function widthAt(t) { return kind === 'funnel' ? shapeW * (1 - 0.62 * t) : shapeW * (0.36 + 0.64 * t); }
    items.forEach(function (it, k) {
      var y = y0 + k * (lh + gap), t0 = k / n, t1 = (k + 1) / n, w0 = widthAt(t0), w1 = widthAt(t1), bw = Math.max(w0, w1), cue = cueOf(it);
      var b = { x: cx - bw / 2, y: y, w: bw, h: lh }, sw = 6 * c.k, l0 = (bw - w0) / 2, l1 = (bw - w1) / 2;
      S(c, 'layer', ['M' + f2(l0 + sw) + ' ' + f2(sw) + ' L' + f2(bw - l0 - sw) + ' ' + f2(sw) + ' L' + f2(bw - l1 - sw) + ' ' + f2(lh - sw) + ' L' + f2(l1 + sw) + ' ' + f2(lh - sw) + ' Z'],
        b, { color: k % 2 ? c.second : c.accent, stroke: sw, cue: cue, name: 'Layer' });
      var tw = Math.min(w0, w1) * 0.8;
      T(c, 'label', it.text, { x: cx - tw / 2, y: y + lh * 0.12, w: tw, h: lh * 0.76 }, { max: 46, min: 14, align: 'center', valign: 'middle', cue: cue });
    });
    if (showChar) { A(c, 'char', 'character', o.character && artOf('character', o.character) ? o.character : 'presenting', { x: ar.x + ar.w * 0.7, y: ar.y + ar.h * 0.2, w: ar.w * 0.3, h: ar.h * 0.8 }, { valign: 'bottom' }); }
  }

  /** most items a template takes (the rest is overflow for a next scene) */
  var CAPS = { journey: 7, 'org-chart': 9, 'big-number': 4, 'hub-spoke': 8, cycle: 8, team: 8 };
  function withItems(opts, items) {
    var o = {}, k;
    for (k in opts) { if (Object.prototype.hasOwnProperty.call(opts, k)) { o[k] = opts[k]; } }
    o.items = items;
    return o;
  }
  /**
   * build a template's scene; the boxes shrink until nothing overlaps or leaves the stage, text never below MIN_TEXT
   * px (on a 1080 board). Items that don't fit at that size are left out and returned as overflow (put them on a next
   * scene); only when not even one item fits is the text floor lowered.
   */
  function buildTemplate(id, opts) {
    var t = TEMPLATES.filter(function (x) { return x.id === id; })[0];
    if (!t) { throw new Error('Unknown template: ' + id); }
    opts = isObj(opts) ? opts : {};
    var Sz = sizeOf(opts.size), c = null, s, issues = [], raw = Array.isArray(opts.items) ? opts.items : [];
    var floors = [MIN_TEXT, 26, 20, 14], n = raw.length, used = opts, fi, done = false, cap = CAPS[t.id] || 99;
    for (fi = 0; fi < floors.length && !done; fi++) {
      for (n = Math.min(raw.length, cap); n >= Math.min(1, raw.length) && !done; n--) {
        used = withItems(opts, raw.slice(0, n));
        for (s = 1; s >= 0.3; s = Math.round(s * 0.88 * 1000) / 1000) {
          c = newCtx(used, s); c.floor = floors[fi];
          t.build(c, used);
          issues = checkLayout({ elements: c.els }, Sz);
          if (c.over) { issues.push({ type: 'text-overflow', a: c.over }); }
          if (!issues.length) { done = true; break; }
        }
        if (done) { break; }
      }
    }
    var shown = Array.isArray(used.items) ? used.items.length : 0;
    var overflow = raw.slice(shown);
    var items = itemsOf(used);
    var narration = opts.narration != null ? str(opts.narration) :
      [opts.title].concat(items.map(function (i) { return i.text; })).filter(Boolean).map(function (x) { return /[.!?]$/.test(x.trim()) ? x.trim() : x.trim() + '.'; }).join(' ');
    var els = c.els.map(function (e) { var o = {}; Object.keys(e).forEach(function (k) { if (k.charAt(0) !== '_') { o[k] = e[k]; } }); return o; });
    return { title: str(opts.title) || t.name, narration: narration, transition: opts.transition || 'none', elements: els, template: t.id, layoutIssues: issues.length,
      overflow: overflow, minText: (c.floor == null ? MIN_TEXT : c.floor) * c.k };
  }

  // ── public helpers ──
  function list(kind) {
    switch (kind) {
      case 'characters': case 'character': return CHARACTERS.map(publicArt);
      case 'props': case 'prop': return PROPS.map(publicArt);
      case 'callouts': case 'callout': return CALLOUT_DEFS.map(function (d) { return { id: d.id, name: d.name, tags: d.tags.slice() }; });
      case 'arrows': case 'arrow': return ARROW_DEFS.map(function (d) { return { id: d.id, name: d.name, tags: d.tags.slice() }; });
      case 'templates': case 'template': return TEMPLATES.map(function (t) { return { id: t.id, name: t.name, category: t.category, description: t.description, slots: t.slots.map(function (s) { return { id: s.id, kind: s.kind, label: s.label }; }) }; });
      default: return [];
    }
  }
  function categories(kind) {
    var src = kind === 'props' || kind === 'prop' ? PROPS : kind === 'templates' || kind === 'template' ? TEMPLATES : CHARACTERS, out = [], seen = {};
    src.forEach(function (x) { if (!seen[x.category]) { seen[x.category] = { id: x.category, count: 0 }; out.push(seen[x.category]); } seen[x.category].count++; });
    return out;
  }
  function lucide() {
    var lib = (root && root.SNEPresenterIcons) || (typeof self !== 'undefined' && self.SNEPresenterIcons) || null;
    var data = (root && root.SNELucide) || (typeof self !== 'undefined' && self.SNELucide) || null;
    return lib && data ? { lib: lib, data: data } : null;
  }
  /** search art, callouts, arrows, templates (and Lucide icons when loaded) by name / tags → [{kind, id, name, score}] */
  function search(query, opts) {
    opts = opts || {};
    var kinds = opts.kinds || ['character', 'prop', 'callout', 'arrow', 'template', 'icon'], limit = opts.limit || 40;
    var words = str(query).toLowerCase().split(/[\s,]+/).filter(Boolean), out = [];
    function score(id, name, tags) {
      if (!words.length) { return 1; }
      var hay = (id + ' ' + name + ' ' + tags.join(' ')).toLowerCase(), sc = 0, hits = 0;
      words.forEach(function (w) {
        var s = 0;
        if (id === w) { s = 10; } else if (tags.indexOf(w) >= 0) { s = 7; } else if ((' ' + name.toLowerCase() + ' ').indexOf(' ' + w) >= 0) { s = 6; }
        else if (id.indexOf(w) >= 0) { s = 5; } else if (hay.indexOf(w) >= 0) { s = 2; }
        if (s) { hits++; sc += s; }
      });
      return hits === words.length ? sc : (words.length > 2 && hits ? sc / 2 : 0);
    }
    function scan(kind, arr) {
      if (kinds.indexOf(kind) < 0) { return; }
      arr.forEach(function (x) { var s = score(x.id, x.name, x.tags || x.keywords || []); if (s > 0) { out.push({ kind: kind, id: x.id, name: x.name, score: s }); } });
    }
    scan('character', CHARACTERS); scan('prop', PROPS); scan('callout', CALLOUT_DEFS); scan('arrow', ARROW_DEFS);
    scan('template', TEMPLATES.map(function (t) { return { id: t.id, name: t.name, tags: t.keywords.concat([t.category]) }; }));
    var lu = kinds.indexOf('icon') >= 0 && words.length ? lucide() : null;
    if (lu) { lu.lib.search(lu.data, words.join(' '), 20).forEach(function (n, i) { out.push({ kind: 'icon', id: n, name: lu.lib.label(n), score: 4 - i * 0.05 }); }); }
    out.sort(function (a, b) { return b.score - a.score || a.name.localeCompare(b.name); });
    return out.slice(0, limit);
  }
  /**
   * a ready element for the page: kind character | prop → one 'svg' element; icon → one 'icon' element;
   * callout → [frame, text]; arrow → [element(s)]. opts {x, y, w, h, color, stroke, text, from, to, size}
   */
  function element(kind, id, opts) {
    opts = opts || {};
    var S0 = sizeOf(opts.size), k = Math.min(S0.w, S0.h) / 1080;
    if (kind === 'character' || kind === 'prop' || kind === 'characters' || kind === 'props') {
      var a = artOf(kind, id);
      if (!a) { return null; }
      var h = opts.h || (a.kind === 'character' ? 460 * k : 260 * k), w = opts.w || h * a.vb[0] / a.vb[1];
      if (opts.w && !opts.h) { h = w * a.vb[1] / a.vb[0]; }
      var color = hex(opts.color) || '#1f2937';
      var el = { kind: 'svg', name: a.name, x: opts.x == null ? null : opts.x, y: opts.y == null ? null : opts.y, w: r1(w), h: r1(h), color: color, effect: 'draw',
        svg: svgOf(specsOf(a, opts), a.vb, color, opts.stroke || a.sw) };
      if (opts.expression && EXPRESSIONS[opts.expression]) { el.name += ' (' + opts.expression + ')'; }
      if (opts.colorize) { el.colorize = true; }
      if (opts.shadow) { el.shadow = true; }
      if (opts.fill && hex(opts.fill)) { el.fill = hex(opts.fill); }
      return el;
    }
    if (kind === 'icon') {
      return { kind: 'icon', icon: str(id), x: opts.x == null ? null : opts.x, y: opts.y == null ? null : opts.y, w: opts.w || 220 * k, h: opts.h || opts.w || 220 * k, color: hex(opts.color), stroke: opts.stroke || 2, effect: 'draw' };
    }
    if (kind === 'callout') { return callout(id, opts); }
    if (kind === 'arrow') { return arrow(id, opts.from || [0, 0], opts.to || [300, 0], opts); }
    return null;
  }
  var RULES = [
    ['myth-fact', /\bmyths?\b|\bmisconceptions?\b/i],
    ['do-dont', /\bdo'?s and don'?ts\b|\bdo and don'?t\b/i],
    ['org-chart', /\borg(ani[sz]ation(al)?)?\s*chart\b|\breports? to\b|\breporting lines?\b/i],
    ['problem-solution', /\b(problem|issue|challenge|pain)\b[\s\S]*\b(solution|fix|solve|answer|resolve)/i],
    ['before-after', /\bbefore\b[\s\S]*\bafter\b|\bafter\b[\s\S]*\bbefore\b/i],
    ['pros-cons', /\b(pros?|cons?|advantages?|disadvantages?|benefits and risks)\b/i],
    ['comparison', /\b(vs\.?|versus|compare[ds]?|comparison|differences?)\b/i],
    ['timeline', /\b(timeline|history|roadmap|milestones?)\b/i],
    ['journey', /\b(journey|road to|path to|adoption path)\b/i],
    ['process', /\b(steps?|first|then|next|finally|process|procedure|how to|workflow)\b/i],
    ['cycle', /\b(cycle|loop|repeat|continuous|iterat\w*|lifecycle)\b/i],
    ['funnel', /\b(funnel|conversion|leads?|pipeline)\b/i],
    ['pyramid', /\b(pyramid|hierarchy|levels?|foundation|layers?)\b/i],
    ['hub-spoke', /\b(hub|spokes?|central|ecosystem|integrations?|around the)\b/i],
    ['team', /\b(team|meet the|members|people|who we are|roles?)\b/i],
    ['checklist', /\b(checklist|to-?do|tasks|requirements|ready)\b/i],
    ['agenda', /\b(agenda|today|overview|topics|outline|contents)\b/i],
    ['cta', /\b(thank you|thanks|summary|conclusion|next steps|call to action|get started|sign up|join us|wrap(?:ping)? up)\b/i],
    ['qa', /\?\s*$|\b(faq|q&a|question)\b/i],
    ['statement', /["“”«»]|\b(quote|said|motto|mission|vision)\b/i]
  ];
  /** the best template for content: a string or {title, items, text} (pure heuristic) */
  function templateFor(content) {
    var title = '', items = [];
    if (typeof content === 'string') { title = content; }
    else if (isObj(content)) { title = str(content.title) + ' ' + str(content.text); items = itemsOf(content); }
    var texts = items.map(function (i) { return i.text; }), all = title + '\n' + texts.join('\n');
    if (items.length) {
      var numeric = items.filter(function (i) { return i.number || /^\s*[-+]?[$€£]?\d[\d.,]*\s?(%|[kKmMbB]n?|x|×)?(\s|$)/.test(i.text); }).length;
      if (numeric >= Math.max(1, Math.ceil(items.length * 0.6))) {
        var years = items.filter(function (i) { return /^\s*(19|20)\d{2}\b|^\s*q[1-4]\b/i.test(i.text); }).length;
        if (years >= Math.ceil(items.length * 0.6)) { return 'timeline'; }
        return items.length === 1 ? 'big-number' : 'stats';
      }
      if (items.filter(function (i) { return /^\s*[+-]\s/.test(i.text); }).length >= 2) { return 'pros-cons'; }
      if (items.filter(function (i) { return /^\s*((19|20)\d{2}|q[1-4]|phase \d|week \d|day \d)\b/i.test(i.text); }).length >= 2) { return 'timeline'; }
    }
    for (var r = 0; r < RULES.length; r++) { if (RULES[r][1].test(all)) { return RULES[r][0]; } }
    if (!items.length) { return title.trim().length > 60 ? 'statement' : 'title-card'; }
    if (items.length === 1) { return 'statement'; }
    return items.length >= 5 ? 'agenda' : 'process';
  }

  var callouts = {}, arrows = {}, templates = {};
  CALLOUT_DEFS.forEach(function (d) { callouts[d.id] = { id: d.id, name: d.name, tags: d.tags, build: function (o) { return callout(d.id, o); } }; });
  ARROW_DEFS.forEach(function (d) { arrows[d.id] = { id: d.id, name: d.name, tags: d.tags, build: function (from, to, o) { return arrow(d.id, from, to, o); } }; });
  TEMPLATES.forEach(function (t) {
    templates[t.id] = { id: t.id, name: t.name, category: t.category, description: t.description, slots: t.slots, keywords: t.keywords,
      build: function (o) { return buildTemplate(t.id, o); } };
  });

  return {
    characters: CHARACTERS.map(publicArt), props: PROPS.map(publicArt), callouts: callouts, arrows: arrows, templates: templates,
    list: list, categories: categories, search: search, element: element, templateFor: templateFor,
    markup: markup, recolor: recolor, callout: callout, arrow: arrow, build: buildTemplate, checkLayout: checkLayout,
    firstNoun: firstNoun, fitSize: fitSize, EXPRESSIONS: Object.keys(EXPRESSIONS), POSES: Object.keys(POSES), RIG_PARTS: RIG_PARTS, MIN_TEXT: MIN_TEXT,
    _specs: { xf: xf, svgOf: svgOf, person: person, artOf: artOf, leafCount: leafCount }
  };
}));
