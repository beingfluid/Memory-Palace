/**
 * ✏️ Whiteboard — sharing: a self-contained HTML player, an LMS package (ZIP) and an animated Presenter deck.
 * Classic script (window.SNEWhiteboardShare) + module.exports for the tests.
 *
 * HTML player: ONE .html file — the project JSON (in a <script type="application/json">, `<` written as \u003c) and the
 * scripts it needs INLINED (hand font, the Lucide icons only when the project has icons, core, motion when the page has
 * it, engine, whiteboard/player-standalone.js). A CSP meta allows only those inline scripts (sha256 hashes when
 * crypto.subtle is there), inline styles and data: / blob: pictures and media — nothing is ever loaded from the network.
 * The scripts are copied unchanged except `</script` → `<\/script` and `<!--` → `<\!--` (the same code in JS).
 * LMS package: a ZIP with the same player as index.html + a README (a plain package, no SCORM).
 * Presenter (animated): one slide per scene; every element its own picture (the element drawn alone, the board
 * removed, cropped to its box) at its place, with an entrance animation in the drawing order and timing; the board as
 * the slide background; the narration as speaker notes; transitions mapped (fade → fade, wipe → reveal, pan → push,
 * erase → fade, morph → morph). Presenter's own PowerPoint export keeps the transitions but not element animations.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEWhiteboardShare = api; }
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  function str(x) { return x == null ? '' : String(x); }
  function core(o) { return (o && o.core) || (root && root.SNEWhiteboard) || null; }
  function engine(o) { return (o && o.engine) || (root && root.SNEWhiteboardEngine) || null; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  // ── HTML player ──
  /** the scripts the player needs, in load order (paths relative to whiteboard/index.html) */
  function scriptList(project) {
    var icons = (project.scenes || []).some(function (s) { return (s.elements || []).some(function (e) { return e.kind === 'icon'; }); });
    var out = [{ path: '../shared/whiteboard-hand-font.js', need: true }];
    if (icons) { out.push({ path: '../libs/lucide/icons.js', need: true }, { path: '../presenter/js/icon-library-core.js', need: true }); }
    // motion (moves, emphasis, morphs, sound-effect track) before the core, the sound effects before the engine —
    // both optional: the core and the engine find them lazily
    out.push({ path: '../shared/whiteboard-motion.js', need: false }, { path: '../shared/whiteboard-core.js', need: true },
      { path: 'sfx.js', need: false }, { path: 'engine.js', need: true }, { path: 'player-standalone.js', need: true });
    return out;
  }
  /** script text made safe inside <script>…</script> (same meaning in JavaScript) */
  function safeScript(text) { return str(text).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--'); }
  /** JSON made safe inside <script type="application/json"> (no "<" at all) */
  function safeJson(obj) {
    return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  }
  function escHtml(t) { return str(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  /** base64 sha256 of a text (crypto.subtle; null without it) */
  function sha256(text) {
    var c = root && root.crypto && root.crypto.subtle;
    if (!c || typeof TextEncoder === 'undefined') { return Promise.resolve(null); }
    return c.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
      var b = new Uint8Array(buf), s = '';
      for (var i = 0; i < b.length; i++) { s += String.fromCharCode(b[i]); }
      return btoa(s);
    }, function () { return null; });
  }
  var PLAYER_CSS = [
    ':root{color-scheme:light dark;--a:#e20074;--bg:#f6f7f9;--fg:#1f2937;--mut:#5b6472;--sf:#ffffff;--bd:#d9dde3}',
    '@media (prefers-color-scheme:dark){:root{--bg:#15171b;--fg:#eef0f3;--mut:#a5adba;--sf:#1f2329;--bd:#343a44}}',
    'html,body{height:100%;margin:0}body{display:flex;flex-direction:column;background:var(--bg);color:var(--fg);font:14px/1.4 "Segoe UI",system-ui,sans-serif}',
    '.wp-top{display:flex;align-items:center;gap:10px;padding:8px 14px;border-bottom:1px solid var(--bd);background:var(--sf)}',
    '.wp-top h1{font-size:16px;margin:0;font-weight:600;flex:1 1 auto;min-width:0;overflow-wrap:anywhere}',
    '.wp-main{flex:1 1 auto;display:flex;min-height:0}',
    '.wp-stagewrap{flex:1 1 auto;display:flex;align-items:center;justify-content:center;padding:12px;min-width:0;position:relative}',
    '.wp-stage{background:#fff;box-shadow:0 6px 24px rgba(0,0,0,.18);border-radius:6px;overflow:hidden;line-height:0}',
    '.wp-stage svg{display:block;width:100%;height:100%}',
    '.wp-big{position:absolute;inset:0;margin:auto;width:84px;height:84px;border-radius:50%;border:0;background:var(--a);color:#fff;font-size:34px;cursor:pointer;box-shadow:0 6px 18px rgba(226,0,116,.4)}',
    '.wp-big[hidden]{display:none}',
    '.wp-scenes{flex:0 0 230px;border-left:1px solid var(--bd);background:var(--sf);overflow:auto;padding:8px;display:flex;flex-direction:column;gap:4px}',
    '.wp-scenes h2{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);margin:4px 4px 6px}',
    '.wp-scene{display:flex;gap:8px;align-items:baseline;text-align:left;border:1px solid transparent;background:transparent;color:inherit;padding:6px 8px;border-radius:6px;cursor:pointer;font:inherit}',
    '.wp-scene:hover{border-color:var(--bd)}.wp-scene.is-on{border-color:var(--a);background:rgba(226,0,116,.08)}',
    '.wp-scene b{color:var(--a);min-width:1.4em}',
    '.wp-bar{display:flex;align-items:center;gap:8px;padding:8px 14px;border-top:1px solid var(--bd);background:var(--sf);flex-wrap:wrap}',
    '.wp-btn{border:1px solid var(--bd);background:var(--sf);color:var(--fg);border-radius:6px;height:32px;min-width:36px;padding:0 10px;cursor:pointer;font:inherit}',
    '.wp-btn:hover{border-color:var(--a)}.wp-btn.is-on{background:var(--a);border-color:var(--a);color:#fff}.wp-btn--main{background:var(--a);border-color:var(--a);color:#fff;min-width:92px}',
    '.wp-btn:focus-visible,.wp-scene:focus-visible,.wp-range:focus-visible,.wp-big:focus-visible{outline:2px solid var(--a);outline-offset:2px}',
    '.wp-range{flex:1 1 200px;accent-color:var(--a)}.wp-time{font-variant-numeric:tabular-nums;color:var(--mut);min-width:110px;text-align:center}',
    '.wp-foot{font-size:11px;color:var(--mut);padding:0 14px 6px;background:var(--sf)}',
    '.wp-full .wp-scenes,.wp-full .wp-top{display:none}',
    '@media (max-width:760px){.wp-main{flex-direction:column}.wp-scenes{flex:0 0 auto;border-left:0;border-top:1px solid var(--bd);max-height:30vh}}',
    '@media (forced-colors:active){.wp-btn.is-on,.wp-btn--main{forced-color-adjust:none}}'
  ].join('\n');
  /**
   * the player page as text. o.scripts = [{path, text}] in load order, o.hashes = ['sha256-…'] (else 'unsafe-inline').
   * The project is the normalised project (narration, captions, music all inside).
   */
  function buildHtml(project, o) {
    o = o || {};
    var title = str(project.title).trim() || 'Whiteboard';
    var parts = (o.scripts || []).map(function (s) { return safeScript(s.text); });
    var scriptSrc = o.hashes && o.hashes.length && o.hashes.every(Boolean) ? o.hashes.map(function (h) { return "'" + h + "'"; }).join(' ') : "'unsafe-inline'";
    var csp = "default-src 'none'; script-src " + scriptSrc + "; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
    var out = ['<!DOCTYPE html>', '<html lang="' + escHtml(project.voice && project.voice.lang || 'en') + '">', '<head>', '<meta charset="UTF-8">',
      '<meta http-equiv="Content-Security-Policy" content="' + escHtml(csp) + '">',
      '<meta name="viewport" content="width=device-width, initial-scale=1.0">', '<meta name="generator" content="SN Copilot whiteboard animation">',
      '<title>' + escHtml(title) + '</title>', '<style>' + PLAYER_CSS + '</style>', '</head>', '<body>',
      '<noscript>This whiteboard video needs JavaScript to play.</noscript>',
      '<script type="application/json" id="wb-data">' + safeJson(project) + '</script>'];
    parts.forEach(function (t) { out.push('<script>' + t + '</script>'); });
    out.push('</body>', '</html>');
    return out.join('\n');
  }
  /** the texts the hashes must cover: exactly what is between <script> and </script> */
  function inlineTexts(scripts) { return (scripts || []).map(function (s) { return safeScript(s.text); }); }
  /** read the scripts (o.fetchText(path) → Promise<text>; default fetch of the extension's own files) */
  function collectScripts(project, o) {
    o = o || {};
    var fetchText = o.fetchText || function (p) { return fetch(p).then(function (r) { if (!r.ok) { throw new Error(p + ': ' + r.status); } return r.text(); }); };
    var list = scriptList(project), out = [], notes = [];
    return list.reduce(function (pp, s) {
      return pp.then(function () {
        return fetchText(s.path).then(function (t) { out.push({ path: s.path, text: t }); }, function (e) {
          if (s.need) { throw new Error('The player script ' + s.path + ' could not be read (' + (e && e.message || e) + ').'); }
          notes.push(s.path + ' not included');
        });
      });
    }, Promise.resolve()).then(function () { return { scripts: out, notes: notes }; });
  }
  /** → Promise<{html, name, notes}> */
  function exportHtml(project, o) {
    o = o || {};
    var W = core(o), p = W && W.normalize ? W.normalize(project) : clone(project);
    return collectScripts(p, o).then(function (c) {
      var hasher = o.sha256 || sha256;
      return Promise.all(inlineTexts(c.scripts).map(function (t) { return hasher(t); })).then(function (hs) {
        var hashes = hs.every(Boolean) ? hs.map(function (h) { return 'sha256-' + h; }) : null;
        return { html: buildHtml(p, { scripts: c.scripts, hashes: hashes }), name: safeName(p.title) + '.html', notes: c.notes, hashed: !!hashes };
      });
    });
  }
  function safeName(t) { return (str(t).trim() || 'whiteboard').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_'); }
  /** the LMS package: {zip blob} with index.html (the player) + README.txt */
  function exportLms(project, o) {
    o = o || {};
    var Z = o.JSZip || (root && root.JSZip);
    if (!Z) { return Promise.reject(new Error('The ZIP writer (libs/jszip) is not loaded.')); }
    return exportHtml(project, o).then(function (r) {
      var zip = new Z(), title = str(project.title).trim() || 'Whiteboard';
      zip.file('index.html', r.html);
      zip.file('README.txt', [title, '', 'A whiteboard video as one web page: upload this folder (or the ZIP) to your learning platform as a web package',
        'and set index.html as the start page. It plays offline, loads nothing from the internet and stores nothing.', '',
        'Keys: Space = play / pause, ← / → = 5 s back / forward, Home = start, C = captions, F = full screen.', '',
        'Made with the SN Copilot whiteboard animation tool.'].join('\r\n'));
      return zip.generateAsync({ type: 'blob' }).then(function (b) { return { blob: b, name: safeName(title) + '-lms.zip', notes: r.notes }; });
    });
  }

  // ── Presenter (animated) ──
  var TRANSITION_MAP = { none: 'none', fade: 'fade', wipe: 'reveal', pan: 'push', erase: 'fade', morph: 'morph' };
  var ANIM_MAP = { draw: 'fadeIn', write: 'fadeIn', fade: 'fadeIn', 'highlight-sweep': 'fadeIn', erase: 'fadeIn', pop: 'scaleIn', grow: 'scaleIn', count: 'scaleIn', slide: 'slideLeft' };
  function b64(t) {
    if (typeof btoa === 'function') { return btoa(unescape(encodeURIComponent(t))); }
    return Buffer.from(t, 'utf8').toString('base64'); // eslint-disable-line no-undef
  }
  function svgDataUrl(svg) { return 'data:image/svg+xml;base64,' + b64(svg); }
  /** the element's box on the board (rotation and the sketchy overshoot included) */
  function boxOf(e, S) {
    var x = +e.x || 0, y = +e.y || 0, w = +e.w || 1, h = +e.h || 1;
    if (Array.isArray(e.points) && e.points.length) {
      var xs = e.points.map(function (q) { return q[0]; }), ys = e.points.map(function (q) { return q[1]; });
      x = Math.min.apply(null, xs); y = Math.min.apply(null, ys); w = Math.max.apply(null, xs) - x; h = Math.max.apply(null, ys) - y;
    }
    var r = (+e.rotate || 0) * Math.PI / 180;
    if (r) {
      var cx = x + w / 2, cy = y + h / 2, cs = Math.abs(Math.cos(r)), sn = Math.abs(Math.sin(r)), nw = w * cs + h * sn, nh = w * sn + h * cs;
      x = cx - nw / 2; y = cy - nh / 2; w = nw; h = nh;
    }
    var pad = Math.max(16, (+e.stroke || 6) * 2, Math.min(S.w, S.h) * 0.012);
    var x0 = Math.max(0, x - pad), y0 = Math.max(0, y - pad), x1 = Math.min(S.w, x + w + pad), y1 = Math.min(S.h, y + h + pad);
    return { x: Math.floor(x0), y: Math.floor(y0), w: Math.max(4, Math.ceil(x1 - x0)), h: Math.max(4, Math.ceil(y1 - y0)) };
  }
  /** the board rectangles (background, paper / grid / chalk / glass layers) taken out of a frame SVG */
  function stripBoard(svg, S) {
    return str(svg).replace(/<rect\b[^>]*\/>/g, function (tag) {
      var a = {};
      tag.replace(/([\w-]+)="([^"]*)"/g, function (_, k, v) { a[k] = v; return _; });
      var full = (+a.x || 0) === 0 && (+a.y || 0) === 0 && +a.width === S.w && +a.height === S.h;
      var glassFrame = a.fill === 'none' && a.stroke === '#ffffff' && a['stroke-width'] === '3' && a.opacity === '0.8' && +a.rx > 0;
      return full || glassFrame ? '' : tag;
    });
  }
  /** a frame SVG cropped to a box (viewBox + size) */
  function crop(svg, box, px) {
    return str(svg).replace(/<svg\b([^>]*)>/, function (m, attrs) {
      var a = attrs.replace(/\sviewBox="[^"]*"/, '').replace(/\swidth="[^"]*"/, '').replace(/\sheight="[^"]*"/, '');
      var k = px || 1;
      return '<svg' + a + ' viewBox="' + box.x + ' ' + box.y + ' ' + box.w + ' ' + box.h + '" width="' + Math.round(box.w * k) + '" height="' + Math.round(box.h * k) + '">';
    });
  }
  /** one element drawn alone (fully, no hand, no board), cropped to its box → {url, box} */
  function elementPicture(project, scene, el, o) {
    o = o || {};
    var W = core(o), E = engine(o), S = W.sizeOf(project);
    var e = Object.assign({}, el, { startMs: 0, drawMs: Math.max(60, el.drawMs || 0), exitMs: null, exitEffect: 'none', cue: null, focus: false });
    var p = Object.assign({}, project, { hand: 'none', canvas: 'scenes', captions: { on: false, style: 'bar' }, music: null,
      scenes: [{ id: 'xpic', title: '', narration: '', transition: 'none', camera: 'static', minMs: 600, holdMs: 400, bg: scene.bg, elements: [e] }] });
    var tl = W.projectTimeline(p), end = tl.scenes[0] ? tl.scenes[0].end - 1 : 0;
    var svg = E.frameSvg(p, end, {});
    var box = boxOf(e, S);
    return { url: svgDataUrl(crop(stripBoard(svg, S), box, 1)), box: box };
  }
  /** the board of a scene alone (the slide background) */
  function boardPicture(project, scene, o) {
    var W = core(o), E = engine(o);
    var p = Object.assign({}, project, { hand: 'none', canvas: 'scenes', captions: { on: false, style: 'bar' }, scenes: [{ id: 'xbg', title: '', narration: '', transition: 'none', camera: 'static', bg: scene.bg, elements: [] }] });
    var Sz = W.sizeOf(p);
    return svgDataUrl(E.frameSvg(p, 0, { width: Sz.w, height: Sz.h }));
  }
  function labelOf(e) {
    if (e.kind === 'text') { return str(e.text); }
    if (e.kind === 'icon') { return 'Icon: ' + e.icon; }
    return ({ svg: 'Drawing', shape: 'Shape: ' + (e.shape || ''), image: 'Picture', arrow: 'Arrow', line: 'Line', highlight: 'Highlight' })[e.kind] || e.kind;
  }
  /**
   * the deck: {deck, slides, elements, notes}. o {core, engine, narrationMs, words} (voice-over lengths, else estimated).
   * Each element is its own picture with an entrance animation: `animation` (Presenter names) + `animationDelay` so that
   * delay + index × 100 ms (the slide show's own stagger) = the element's start in the whiteboard plan.
   */
  function presenterDeck(project, o) {
    o = o || {};
    var W = core(o), E = engine(o);
    if (!W || !E) { throw new Error('The whiteboard engine is not loaded.'); }
    var p = W.normalize(project), S = W.sizeOf(p), pl = W.plan(p, { narrationMs: o.narrationMs, narrationWords: o.words });
    var k = 0, total = 0, notes = [], drawnFade = false;
    function id() { k++; return 'wbx' + Date.now().toString(36) + k.toString(36); }
    var slides = pl.scenes.map(function (ent, si) {
      var scene = p.scenes[si], laid = W.layoutSuggest(scene.elements, S), byId = {};
      laid.forEach(function (x) { byId[x.id] = x; });
      var planned = (ent.elements || []).slice().sort(function (a, b) { return (a.startMs || 0) - (b.startMs || 0) || (a.z || 0) - (b.z || 0); });
      var zOf = {}; laid.slice().sort(function (a, b) { return (a.z || 0) - (b.z || 0); }).forEach(function (x, i) { zOf[x.id] = i; });
      var els = planned.map(function (pe, i) {
        var lay = Object.assign({}, byId[pe.id] || pe, { startMs: pe.startMs, drawMs: pe.drawMs });
        var pic = elementPicture(p, scene, lay, o), b = pic.box, start = Math.max(0, Math.round(pe.startMs || 0));
        var anim = start <= 60 && (pe.effect === 'fade' || pe.effect === 'pop') && (pe.drawMs || 0) <= 80 ? 'none' : (ANIM_MAP[pe.effect] || 'fadeIn');
        total++;
        if (anim === 'fadeIn' && /^(draw|write|highlight-sweep)$/.test(String(pe.effect))) { drawnFade = true; }
        return { id: id(), type: 'image', x: +(b.x / S.w * 100).toFixed(3), y: +(b.y / S.h * 100).toFixed(3), width: +(b.w / S.w * 100).toFixed(3), height: +(b.h / S.h * 100).toFixed(3),
          rotation: 0, opacity: 1, locked: false, zIndex: zOf[pe.id] != null ? zOf[pe.id] : i, content: pic.url, objectFit: 'contain', alt: labelOf(lay),
          animation: anim, animationDelay: anim === 'none' ? 0 : Math.max(0, start - i * 100), wbElement: pe.id, wbStartMs: start };
      });
      var tr = TRANSITION_MAP[scene.transition] || 'fade';
      return { id: id(), title: scene.title || ('Scene ' + (si + 1)), notes: scene.narration || '', transition: si ? tr : 'none',
        background: { type: 'image', value: boardPicture(p, scene, o) }, elements: els };
    });
    if (drawnFade) { notes.push('Presenter has no "draw by hand" animation: drawn and written elements fade in at the moment the hand would start them.'); }
    notes.push('Presenter\'s PowerPoint export keeps the slide transitions, not the element animations — play the deck in Presenter for the full effect.');
    var now = Date.now();
    var aspect = S.w === S.h ? '1:1' : '16:9';
    if (S.h > S.w) { notes.push('Presenter decks are 16:9 or 1:1 — the vertical board is shown on 16:9 slides.'); }
    return { deck: { id: id(), title: p.title || 'Whiteboard', theme: 'light', transition: 'fade', aspectRatio: aspect, createdAt: now, updatedAt: now, slides: slides },
      slides: slides.length, elements: total, notes: notes };
  }

  return { scriptList: scriptList, safeScript: safeScript, safeJson: safeJson, buildHtml: buildHtml, inlineTexts: inlineTexts, collectScripts: collectScripts,
    exportHtml: exportHtml, exportLms: exportLms, sha256: sha256, PLAYER_CSS: PLAYER_CSS,
    TRANSITION_MAP: TRANSITION_MAP, ANIM_MAP: ANIM_MAP, boxOf: boxOf, stripBoard: stripBoard, crop: crop, elementPicture: elementPicture, boardPicture: boardPicture,
    presenterDeck: presenterDeck, safeName: safeName };
});
