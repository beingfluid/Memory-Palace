/**
 * ✏️ Whiteboard animation — the page (whiteboard/index.html). window.WhiteboardApp; the pure helpers are also
 * module.exports for the tests.
 *
 * Model + timing: shared/whiteboard-core.js (SNEWhiteboard). Player / exports: whiteboard/engine.js
 * (SNEWhiteboardEngine). Library of characters / props / callouts / arrows / templates: whiteboard/library.js
 * (SNEWhiteboardLibrary, optional — feature-detected). Editor geometry / timeline / captions helpers:
 * whiteboard/editor-core.js (WhiteboardEditorCore). ✨ AI: whiteboard/ai.js (WhiteboardAI).
 *
 * The stage: the engine draws the frame (not interactive); this page puts its own overlay on top for selection
 * (click, Shift+click, marquee), 8 resize handles + rotation, snapping guides, inline text editing, a context menu and
 * library drops. Projects: IndexedDB sne-whiteboard / projects ({id, project, meta, updatedAt, thumb}; meta = editor-only
 * locks and groups), autosaved 800 ms after a change; prefs in localStorage sne-whiteboard-prefs. Voice-over
 * (optional): SNETTS.synthesize per scene → AudioBuffer → its length + word times feed the timeline
 * (player.setNarration); background music is ducked under the voice and mixed (OfflineAudioContext) for preview and
 * export. URL: ?topic= prefills ✨ Make a video; ?tab= binds an instance tab for a ServiceNow source; #handoff=<key>
 * opens whiteboard project JSON files sent with SNEHandoff.openFiles('whiteboard', …).
 * DOM is built with createElement / textContent only; nothing is cut.
 */
(function (root) {
  'use strict';

  var DB_NAME = 'sne-whiteboard', STORE = 'projects', PREFS_KEY = 'sne-whiteboard-prefs', CLIP_KEY = 'sne-whiteboard-clip';
  var UNDO_MAX = 100; // cap-ok: undo step count (entries, not text)
  var GUT = 150;      // timeline label column (px)

  // ═════════════ pure helpers ═════════════
  function str(x) { return x == null ? '' : String(x); }
  function fmtTime(ms) {
    ms = Math.max(0, Math.round(Number(ms) || 0));
    var s = Math.floor(ms / 1000), m = Math.floor(s / 60);
    return m + ':' + ('0' + (s % 60)).slice(-2) + '.' + Math.floor((ms % 1000) / 100);
  }
  function wordCount(text) { var t = str(text).trim(); return t ? t.split(/\s+/).length : 0; }
  function reorder(list, from, to) {
    var a = list.slice();
    if (from < 0 || from >= a.length || to < 0 || to >= a.length || from === to) { return a; }
    var x = a.splice(from, 1)[0];
    a.splice(to, 0, x);
    return a;
  }
  function sortProjects(list) { return (list || []).slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); }); }
  /** timeline (projectTimeline) + {sceneId: {buffer}} → [{startMs, buffer}] (narration starts when the scene's drawing starts) */
  function audioPlan(timeline, audio) {
    var out = [];
    ((timeline && timeline.scenes) || []).forEach(function (s) {
      var a = audio && audio[s.id];
      if (a && a.buffer) { out.push({ startMs: s.drawStart != null ? s.drawStart : s.start, buffer: a.buffer, sceneId: s.id }); }
    });
    return out;
  }
  function narrationMap(audio) {
    var m = {}, any = false;
    Object.keys(audio || {}).forEach(function (k) { if (audio[k] && audio[k].ms > 0) { m[k] = audio[k].ms; any = true; } });
    return any ? m : null;
  }
  /** {sceneId: [{word, startMs, endMs}]} from the prepared voice-over (real lengths) */
  function wordsMapOf(audio) {
    var m = {}, any = false;
    Object.keys(audio || {}).forEach(function (k) { if (audio[k] && audio[k].words && audio[k].words.length) { m[k] = audio[k].words; any = true; } });
    return any ? m : null;
  }
  function voiceKey(scene, project) { return str(project.voice && project.voice.lang) + '|' + str(project.voice && project.voice.rate) + '|' + str(scene.narration); }
  function uid(p) { return (p || 'e') + Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36); }
  function safeName(t) { return (str(t).trim() || 'whiteboard').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_'); }
  /** A Presenter deck: one slide per scene with its last frame (data URL) as a picture and the narration as notes */
  function deckFromScenes(project, pictures) {
    var k = 0;
    function id() { k++; return 'wb' + Date.now().toString(36) + k.toString(36); }
    var slides = (project.scenes || []).map(function (s, i) {
      var els = [];
      if (pictures[i]) {
        els.push({ id: id(), type: 'image', x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, locked: false, zIndex: 0,
          content: pictures[i], objectFit: 'contain', alt: s.title || ('Scene ' + (i + 1)) });
      }
      return { id: id(), elements: els, background: { type: 'theme', value: '' }, notes: s.narration || '', title: s.title || '' };
    });
    var now = Date.now();
    return { id: id(), title: project.title || 'Whiteboard', theme: 'light', transition: 'fade', createdAt: now, updatedAt: now, slides: slides };
  }
  /** a new element of a kind, centred on the board */
  function newElement(kind, project, extra) {
    var Wb = root.SNEWhiteboard || {}, S = (Wb.sizeOf ? Wb.sizeOf(project) : { w: 1920, h: 1080 });
    var def = (Wb.DEFAULT_SIZE && Wb.DEFAULT_SIZE[kind]) || [300, 200];
    var w = def[0], h = def[1], x = Math.round((S.w - w) / 2), y = Math.round((S.h - h) / 2);
    var pal = project.palette || [];
    var e = { id: uid('e'), kind: kind, x: x, y: y, w: w, h: h, color: pal[kind === 'text' ? 0 : kind === 'highlight' ? 4 : 1] || null };
    if (kind === 'text') { e.text = 'Your text'; e.size = 64; e.align = 'center'; }
    if (kind === 'shape') { e.shape = 'rect'; e.stroke = 6; }
    if (kind === 'arrow' || kind === 'line') { e.points = [[x, y + h / 2], [x + w, y + h / 2]]; e.stroke = 6; }
    if (kind === 'icon') { e.icon = 'lightbulb'; e.stroke = 2; }
    e = Object.assign(e, extra || {});
    if (extra && (extra.x != null || extra.y != null) && Array.isArray(e.points) && !(extra.points)) {
      e.points = [[e.x, e.y + e.h / 2], [e.x + e.w, e.y + e.h / 2]];
    }
    return e;
  }
  /** a library / element placed with its centre at (cx, cy), inside the board */
  function centreAt(e, cx, cy, board) {
    var w = Number(e.w) || 200, h = Number(e.h) || 200;
    var x = Math.round(Math.max(0, Math.min(board.w - w, cx - w / 2))), y = Math.round(Math.max(0, Math.min(board.h - h, cy - h / 2)));
    var out = Object.assign({}, e, { x: x, y: y });
    if (Array.isArray(e.points)) {
      var ox = Math.min.apply(null, e.points.map(function (p) { return p[0]; })), oy = Math.min.apply(null, e.points.map(function (p) { return p[1]; }));
      out.points = e.points.map(function (p) { return [Math.round(p[0] - ox + x), Math.round(p[1] - oy + y)]; });
    }
    return out;
  }
  /** a board style choice of the ✨ Make a video wizard → project fields */
  function styleBase(style, has) {
    has = has || {};
    var EC = root.WhiteboardEditorCore;
    if (style === 'chalk') {
      var ch = EC && EC.paletteById('chalk');
      return { board: 'chalk', hand: 'chalk', palette: ch ? ch.colors.slice() : undefined, style: { sketch: 0.6, texture: 'chalk' } };
    }
    if (style === 'clean') { return { board: 'white', hand: 'pen', font: 'sans', style: { sketch: 0, texture: 'clean' } }; }
    return { board: 'white', hand: 'marker', font: has.handStroke ? 'hand-stroke' : 'hand', style: { sketch: 0.5, texture: 'marker' } };
  }
  /** the editor-only metadata of a project (locks, groups) for the ids it still has */
  function cleanMeta(meta, project) {
    var ids = {}, out = { locked: {}, groups: {} };
    (project && project.scenes || []).forEach(function (s) { (s.elements || []).forEach(function (e) { ids[e.id] = 1; }); });
    Object.keys((meta && meta.locked) || {}).forEach(function (k) { if (ids[k] && meta.locked[k]) { out.locked[k] = true; } });
    Object.keys((meta && meta.groups) || {}).forEach(function (k) { if (ids[k] && meta.groups[k]) { out.groups[k] = String(meta.groups[k]); } });
    return out;
  }
  /** the ids that move together with an element (its group, or itself) */
  function groupIds(meta, elements, id) {
    var g = meta && meta.groups && meta.groups[id];
    if (!g) { return [id]; }
    return (elements || []).filter(function (e) { return meta.groups[e.id] === g; }).map(function (e) { return e.id; });
  }
  function fontLabel(k) { return ({ 'hand-stroke': 'Handwriting stroke', hand: 'Hand', sans: 'Sans', serif: 'Serif' })[k] || k; }

  var pure = { fmtTime: fmtTime, wordCount: wordCount, reorder: reorder, sortProjects: sortProjects, audioPlan: audioPlan,
    narrationMap: narrationMap, wordsMapOf: wordsMapOf, voiceKey: voiceKey, deckFromScenes: deckFromScenes, newElement: newElement, safeName: safeName,
    centreAt: centreAt, styleBase: styleBase, cleanMeta: cleanMeta, groupIds: groupIds, fontLabel: fontLabel,
    DB_NAME: DB_NAME, STORE: STORE, PREFS_KEY: PREFS_KEY };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; }
  if (typeof document === 'undefined' || !document.getElementById('wb-stage')) { if (root) { root.WhiteboardApp = pure; } return; }

  // ═════════════ page ═════════════
  var Wb = root.SNEWhiteboard, Eng = root.SNEWhiteboardEngine, AI = root.WhiteboardAI, UI = root.SNEUI, EC = root.WhiteboardEditorCore;
  function Lib() { return root.SNEWhiteboardLibrary || null; }
  function $(id) { return document.getElementById(id); }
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
  function clear(n) { while (n && n.firstChild) { n.removeChild(n.firstChild); } }
  function status(text) { $('wb-status').textContent = str(text); }
  /** toasts live in the board column (bottom left) — they never cover the inspector */
  function toast(text, kind) {
    var box = $('wb-toasts');
    if (!box) { status(text); return; }
    var t = el('div', { class: 'wb-toast wb-toast--' + (kind || 'info'), role: kind === 'danger' ? 'alert' : 'status' }, [el('span', { class: 'wb-toast-text', text: text })]);
    var x = el('button', { type: 'button', 'aria-label': 'Close', title: 'Close', text: '✕', onclick: function () { t.remove(); } });
    t.appendChild(x);
    box.appendChild(t);
    while (box.children.length > 4) { box.removeChild(box.firstChild); } // cap-ok: number of toasts shown at once (entries)
    setTimeout(function () { if (t.parentNode) { t.remove(); } }, kind === 'danger' || kind === 'warning' ? 11000 : 6500);
  }
  function confirmBox(text, o) { return UI && UI.confirm ? UI.confirm(text, o || {}) : Promise.resolve(root.confirm(text)); }
  function promptBox(o) { return root.SNEDialog && root.SNEDialog.prompt ? root.SNEDialog.prompt(o) : Promise.resolve(root.prompt(o.text || o.title, o.value || '')); }
  function showModal(d) { if (d.open) { return; } if (d.showModal) { try { d.showModal(); return; } catch (e) { /* not in the document yet */ } } d.setAttribute('open', ''); }
  function closeModal(d) { if (d.close) { try { d.close(); return; } catch (e) { /* closed */ } } d.removeAttribute('open'); }

  if (!Wb || !Eng || !EC) {
    $('wb-stage-msg').hidden = false;
    $('wb-stage-msg').textContent = 'The whiteboard engine could not be loaded.';
    return;
  }

  var S = { project: null, meta: { locked: {}, groups: {} }, sel: { scene: null, els: [] }, undo: [], redo: [], player: null, tab: 'scene', ltab: 'scenes',
    saveTimer: null, lastKey: null, lastAt: 0, audio: {}, actx: null, sources: [], thumbTimer: null, thumbs: {}, iconTarget: null,
    zoom: 'fit', scale: 1, drag: null, draft: null, hover: null, guides: [], marquee: null, previewing: false,
    tl: { zoom: 1, snap: true }, libKind: 'all', libPage: 1, libThumbs: {}, tplThumbs: {}, tplCat: '', words: {}, mix: null, mixKey: '', music: null,
    has: EC.probe(Wb), mk: null, editing: null };
  root.__sneWhiteboardState = S;

  // ── storage ──
  var dbp = null;
  function db() {
    if (dbp) { return dbp; }
    dbp = new Promise(function (resolve, reject) {
      // version 2 adds the ⭐ My scenes store (whiteboard/scene-store.js); the upgrade only creates what is missing
      var r = indexedDB.open(DB_NAME, 2);
      r.onupgradeneeded = function () { ['projects', 'scenes'].forEach(function (n) { if (!r.result.objectStoreNames.contains(n)) { r.result.createObjectStore(n, { keyPath: 'id' }); } }); };
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
    });
    return dbp;
  }
  function tx(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction(STORE, mode), st = t.objectStore(STORE), req = fn(st);
        t.oncomplete = function () { resolve(req && req.result); };
        t.onerror = function () { reject(t.error); };
      });
    });
  }
  function dbPut(rec) { return tx('readwrite', function (st) { return st.put(rec); }); }
  function dbGet(id) { return tx('readonly', function (st) { return st.get(id); }); }
  function dbAll() { return tx('readonly', function (st) { return st.getAll(); }); }
  function dbDel(id) { return tx('readwrite', function (st) { return st.delete(id); }); }
  function prefs(patch) {
    var p = {};
    try { p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}; } catch (e) { p = {}; }
    if (patch) { Object.assign(p, patch); try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch (e) { /* full */ } }
    return p;
  }
  function svgUrl(svg) { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); }
  function saveNow() {
    if (!S.project) { return Promise.resolve(); }
    clearTimeout(S.saveTimer); S.saveTimer = null;
    var first = S.project.scenes[0], thumb = '';
    try { var tl = S.player.timeline(); if (first && tl.scenes[0]) { thumb = svgUrl(S.player.svgAt(tl.scenes[0].end - 1)); } } catch (e) { /* no thumb */ }
    return dbPut({ id: S.project.id, project: S.project, meta: cleanMeta(S.meta, S.project), updatedAt: Date.now(), thumb: thumb })
      .then(function () { status('Saved'); }, function (e) { status('Not saved: ' + e.message); });
  }
  function scheduleSave() { clearTimeout(S.saveTimer); S.saveTimer = setTimeout(saveNow, 800); status('Changed…'); }

  // ── model access ──
  function board() { return Wb.sizeOf(S.project); }
  function sceneIndex(id) { for (var i = 0; i < S.project.scenes.length; i++) { if (S.project.scenes[i].id === id) { return i; } } return -1; }
  function curScene() { var i = sceneIndex(S.sel.scene); return i >= 0 ? S.project.scenes[i] : S.project.scenes[0]; }
  function elById(id, scene) { var s = scene || curScene(); return s ? s.elements.filter(function (e) { return e.id === id; })[0] || null : null; }
  function selEls() { return S.sel.els.map(function (id) { return elById(id); }).filter(Boolean); }
  function curEl() { return S.sel.els.length === 1 ? elById(S.sel.els[0]) : null; }
  function findIn(draft, sceneId, elId) {
    var s = draft.scenes.filter(function (x) { return x.id === sceneId; })[0];
    return { scene: s, el: s && elId ? s.elements.filter(function (e) { return e.id === elId; })[0] : null };
  }
  /** the scene's elements with the positions they are drawn at (elements without x / y get the core's layout) */
  function laidEls(project, scene) {
    var p = project || S.draft || S.project, s = scene || (p.scenes.filter(function (x) { return x.id === S.sel.scene; })[0] || p.scenes[0]);
    if (!s) { return []; }
    try { return Wb.layoutSuggest(s.elements, Wb.sizeOf(p)); } catch (e) { return s.elements.slice(); }
  }
  function isLocked(id) { return !!S.meta.locked[id]; }

  /** one change = one undo step (same key within 1.2 s = the same step, e.g. typing); fn(projectDraft, metaDraft) */
  function snapshot() { return JSON.stringify({ p: S.project, m: S.meta }); }
  function commit(fn, o) {
    o = o || {};
    var before = snapshot();
    var d = JSON.parse(before);
    var r = fn(d.p, d.m);
    if (r === false) { return; }
    // 🗂 board parts follow their owner (texts in stickies, connectors between their ends, a moved frame takes its content)
    if (root.SNEWhiteboardBoard) { try { root.SNEWhiteboardBoard.reroute(d.p, function () { return S.project; }); } catch (e) { /* board helpers failed: keep the edit */ } }
    var next = Wb.normalize(d.p), meta = cleanMeta(d.m, next), after = JSON.stringify({ p: next, m: meta });
    if (after === before) { return; }
    var same = o.key && S.lastKey === o.key && Date.now() - S.lastAt < 1200;
    if (!same) { S.undo.push(before); if (S.undo.length > UNDO_MAX) { S.undo.shift(); } S.redo = []; }
    S.lastKey = o.key || null; S.lastAt = Date.now();
    S.project = next; S.meta = meta; S.draft = null;
    refresh(o);
    scheduleSave();
  }
  function restore(snap) { var j = JSON.parse(snap); S.project = j.p ? j.p : j; S.meta = cleanMeta(j.m || {}, S.project); }
  function undo() { if (!S.undo.length) { return; } S.redo.push(snapshot()); restore(S.undo.pop()); S.lastKey = null; refresh(); scheduleSave(); }
  function redo() { if (!S.redo.length) { return; } S.undo.push(snapshot()); restore(S.redo.pop()); S.lastKey = null; refresh(); scheduleSave(); }
  /** patches {elId: patch} on the selected scene as one commit */
  function patchEls(patches, o) {
    var sid = S.sel.scene;
    if (!Object.keys(patches || {}).length) { return; }
    commit(function (d) {
      var s = findIn(d, sid).scene;
      if (!s) { return false; }
      var laid = {}; laidEls(d, s).forEach(function (e) { laid[e.id] = e; });
      s.elements.forEach(function (e) {
        var p = patches[e.id];
        if (!p) { return; }
        if (e.x == null && laid[e.id]) { e.x = laid[e.id].x; e.y = laid[e.id].y; e.w = laid[e.id].w; e.h = laid[e.id].h; }
        Object.keys(p).forEach(function (k) { if (p[k] === null || p[k] === undefined) { e[k] = null; } else { e[k] = p[k]; } });
      });
    }, o);
  }

  // ── player ──
  /** what the editor's player draws: the project, or its ⚡ fast-preview copy (whiteboard/workflow.js) */
  function viewOf(p) { var Wf = root.SNEWhiteboardWorkflow; return Wf && Wf.viewProject ? Wf.viewProject(p) : p; }
  function mountPlayer() {
    clear($('wb-stage'));
    S.player = Eng.createPlayer($('wb-stage'), viewOf(S.project), { interactive: false, narrationMs: narrationMap(S.audio) });
    S.player.on('time', onTime);
    S.player.on('end', function () { stopAudio(); playLabel(); renderOverlay(); });
    S.player.on('scene', function (x) {
      if (x && x.id && x.id !== S.sel.scene && !S.drag) { S.sel.scene = x.id; S.sel.els = []; renderScenes(); renderTimeline(); if (S.tab !== 'project') { renderInspector(); } }
    });
  }
  function setNarration() {
    var nm = narrationMap(S.audio), wm = wordsMapOf(S.audio);
    try { S.player.setNarration(nm, wm); } catch (e) { S.player.setNarration(nm); }
  }
  function playLabel() {
    var on = S.player && S.player.isPlaying();
    $('wb-play').textContent = on ? '⏸ Pause' : '▶ Play';
    $('wb-sel-bar').hidden = on || !S.sel.els.length;
  }
  function onTime(t) {
    $('wb-time').textContent = fmtTime(t) + ' / ' + fmtTime(S.player.duration());
    var ph = $('wb-tl-inner').querySelector('.wb-tl-playhead');
    if (ph) {
      var k = tlScale(), x = GUT + t * k;
      ph.style.left = Math.round(x) + 'px';
      if (S.player.isPlaying()) {
        var sc = $('wb-tl-scroll');
        if (x > sc.scrollLeft + sc.clientWidth - 40 || x < sc.scrollLeft + GUT) { sc.scrollLeft = Math.max(0, x - GUT - 40); }
      }
    }
    highlightWord(t);
  }
  function togglePlay() {
    if (!S.player) { return; }
    if (S.player.isPlaying()) { S.player.pause(); stopAudio(); } else {
      finishInline(true);
      if (S.player.time() >= S.player.duration() - 1) { S.player.seek(0); }
      S.player.play(); startAudio(S.player.time());
    }
    playLabel(); renderOverlay();
  }
  function playFrom(ms) { if (S.player.isPlaying()) { S.player.pause(); stopAudio(); } S.player.seek(ms); togglePlay(); }
  function seek(ms) { var was = S.player.isPlaying(); stopAudio(); S.player.seek(ms); if (was) { startAudio(ms); } renderOverlay(); }

  // ── render ──
  function refresh(o) {
    o = o || {};
    var t = S.player ? S.player.time() : 0;
    if (sceneIndex(S.sel.scene) < 0) { S.sel.scene = S.project.scenes[0] && S.project.scenes[0].id; }
    S.sel.els = S.sel.els.filter(function (id) { return !!elById(id); });
    if (!S.player) { mountPlayer(); } else { S.player.setProject(viewOf(S.project)); setNarration(); }
    if (o.keepPlayerTime !== false) { S.player.seek(Math.min(t, S.player.duration())); }
    if (document.activeElement !== $('wb-title')) { $('wb-title').value = S.project.title || ''; }
    $('wb-speed').value = String(S.project.speed);
    layoutStage();
    renderScenes(); renderTimeline(); renderTabs();
    if (!o.keepInspector) { renderInspector(); }
    $('wb-undo').disabled = !S.undo.length; $('wb-redo').disabled = !S.redo.length;
    onTime(S.player.time());
    renderOverlay();
    scheduleThumbs();
    boardUpdate();
  }
  /** the 🗂 Board pane (whiteboard/board.js) follows changes and the selection */
  function boardUpdate() { if (S.ltab === 'board' && root.WhiteboardBoard && root.WhiteboardBoard.update) { try { root.WhiteboardBoard.update(); } catch (e) { /* board pane failed: keep editing */ } } }
  function sceneEntry(id) { var tl = S.player.timeline(); return tl.scenes.filter(function (x) { return x.id === id; })[0] || null; }
  function scheduleThumbs() {
    clearTimeout(S.thumbTimer);
    S.thumbTimer = setTimeout(function () {
      var tl = S.player.timeline();
      tl.scenes.forEach(function (e) { try { S.thumbs[e.id] = svgUrl(S.player.svgAt(e.end - 1)); } catch (x) { /* no thumb */ } });
      Array.prototype.forEach.call(document.querySelectorAll('img[data-thumb]'), function (img) { var u = S.thumbs[img.getAttribute('data-thumb')]; if (u) { img.src = u; } });
    }, 500);
  }

  // ── stage size / zoom ──
  function layoutStage() {
    var B = board(), wrap = $('wb-stage-wrap'), holder = $('wb-stage-holder');
    var aw = Math.max(80, wrap.clientWidth - 32), ah = Math.max(60, wrap.clientHeight - 32);
    if (S.previewing) { aw = wrap.clientWidth; ah = wrap.clientHeight; }
    var fit = Math.max(0.03, Math.min(aw / B.w, ah / B.h));
    S.fitScale = fit;
    S.scale = S.zoom === 'fit' || S.previewing ? fit : S.zoom;
    holder.style.width = Math.round(B.w * S.scale) + 'px'; holder.style.height = Math.round(B.h * S.scale) + 'px';
    $('wb-zoom-val').textContent = (S.zoom === 'fit' ? 'Fit · ' : '') + Math.round(S.scale * 100) + '%';
  }
  function setZoom(z) {
    if (z === 'fit') { S.zoom = 'fit'; } else { S.zoom = EC.clamp(z, 0.05, 4); }
    prefs({ zoom: S.zoom });
    layoutStage(); renderOverlay();
  }
  function zoomStep(dir) { setZoom(EC.nextZoom(S.scale, dir)); }

  // ── coordinates (board ⇄ screen through the scene group's matrix, so camera moves are honoured) ──
  function ctm(id) {
    var svg = S.player && S.player.element(), m = null;
    if (!svg || !svg.getScreenCTM) { return null; }
    if (id) { var n = svg.querySelector('[data-wb-id="' + id + '"]'); if (n && n.parentNode && n.parentNode.getScreenCTM) { m = n.parentNode.getScreenCTM(); } }
    if (!m && S.sel.scene) { var g = svg.querySelector('[data-wb-scene="' + S.sel.scene + '"]'); if (g && g.getScreenCTM) { m = g.getScreenCTM(); } }
    return m || svg.getScreenCTM();
  }
  function fallbackM() { var r = $('wb-stage-holder').getBoundingClientRect(), k = r.width / board().w; return { a: k, b: 0, c: 0, d: k, e: r.left, f: r.top, inverse: function () { return { a: 1 / k, b: 0, c: 0, d: 1 / k, e: -r.left / k, f: -r.top / k }; } }; }
  function toClient(m, x, y) { return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]; }
  function toBoard(cx, cy, id) {
    var m = ctm(id) || fallbackM(), inv = m.inverse();
    return [inv.a * cx + inv.c * cy + inv.e, inv.b * cx + inv.d * cy + inv.f];
  }
  function kOf(m) { return Math.sqrt(m.a * m.a + m.b * m.b) || 1; }

  // ── overlay: selection, handles, guides, marquee ──
  function renderOverlay() {
    var ov = $('wb-overlay'); clear(ov);
    var playing = S.player && S.player.isPlaying();
    $('wb-sel-bar').hidden = playing || S.previewing || !S.sel.els.length;
    var msg = $('wb-stage-msg'), empty = S.project && !curScene().elements.length && !playing && !S.previewing;
    msg.hidden = !empty;
    if (empty) { msg.textContent = 'Empty scene — ＋ Add something, drag a character from the Library, pick a 🧩 Template, or ✨ Make a video'; }
    if (playing || S.previewing || !S.player) { return; }
    var r = ov.getBoundingClientRect(), laid = {}, list = laidEls();
    list.forEach(function (e) { laid[e.id] = e; });
    function box(e, cls) {
      var m = ctm(e.id) || fallbackM(), k = kOf(m), c = toClient(m, e.x + e.w / 2, e.y + e.h / 2);
      var w = e.w * k, h = e.h * k, rot = (e.rotate || 0) + Math.atan2(m.b, m.a) * 180 / Math.PI;
      var d = el('div', { class: cls });
      d.style.left = Math.round(c[0] - r.left - w / 2) + 'px'; d.style.top = Math.round(c[1] - r.top - h / 2) + 'px';
      d.style.width = Math.max(2, Math.round(w)) + 'px'; d.style.height = Math.max(2, Math.round(h)) + 'px';
      if (rot) { d.style.transform = 'rotate(' + rot + 'deg)'; }
      ov.appendChild(d);
      return { d: d, k: k, c: c, w: w, h: h };
    }
    if (S.hover && laid[S.hover] && S.sel.els.indexOf(S.hover) < 0 && !S.drag) { box(laid[S.hover], 'wb-hover'); }
    var sel = S.sel.els.map(function (id) { return laid[id]; }).filter(Boolean);
    var grouped = sel.length > 1 && sel.every(function (e) { return S.meta.groups[e.id] && S.meta.groups[e.id] === S.meta.groups[sel[0].id]; });
    if (sel.length === 1) {
      var e = sel[0], b = box(e, 'wb-selbox' + (isLocked(e.id) ? ' is-locked' : ''));
      if (isLocked(e.id)) { var lm = el('span', { class: 'wb-lockmark', text: '🔒' }); lm.style.left = Math.round(b.c[0] - r.left) + 'px'; lm.style.top = Math.round(b.c[1] - r.top - b.h / 2 - 2) + 'px'; ov.appendChild(lm); }
      else {
        EC.HANDLES.forEach(function (h) {
          var hd = el('span', { class: 'wb-handle', 'data-h': h, title: 'Drag to resize' + (h.length === 2 ? ' (Shift keeps the shape)' : '') });
          hd.style.left = (/w/.test(h) ? 0 : /e/.test(h) ? 100 : 50) + '%'; hd.style.top = (/n/.test(h) ? 0 : /s/.test(h) ? 100 : 50) + '%';
          b.d.appendChild(hd);
        });
        var stem = el('span', { class: 'wb-rot-stem' }); stem.style.left = 'calc(50% - 0.75px)'; stem.style.top = '-22px'; stem.style.height = '22px';
        var rot = el('span', { class: 'wb-handle wb-handle--rot', 'data-h': 'rot', title: 'Drag to rotate (Shift = 15° steps)' }); rot.style.left = '50%'; rot.style.top = '-24px';
        b.d.appendChild(stem); b.d.appendChild(rot);
      }
    } else if (sel.length > 1) {
      sel.forEach(function (e) { box(e, 'wb-hover'); });
      var ub = EC.unionBox(sel.map(EC.boundsOf));
      var gb = box({ id: sel[0].id, x: ub.x, y: ub.y, w: ub.w, h: ub.h, rotate: 0 }, 'wb-selbox' + (grouped ? ' is-group' : ''));
      if (!sel.some(function (e) { return isLocked(e.id); })) {
        ['nw', 'ne', 'se', 'sw'].forEach(function (h) {
          var hd = el('span', { class: 'wb-handle', 'data-h': h, title: 'Drag to resize the selection' });
          hd.style.left = (/w/.test(h) ? 0 : 100) + '%'; hd.style.top = (/n/.test(h) ? 0 : 100) + '%';
          gb.d.appendChild(hd);
        });
      }
    }
    var gm = ctm(null) || fallbackM();
    S.guides.forEach(function (g) {
      var a = g.axis === 'x' ? toClient(gm, g.pos, g.from) : toClient(gm, g.from, g.pos), b2 = g.axis === 'x' ? toClient(gm, g.pos, g.to) : toClient(gm, g.to, g.pos);
      var ln = el('div', { class: 'wb-guide wb-guide--' + g.axis + (g.center ? ' is-center' : '') });
      if (g.axis === 'x') { ln.style.left = Math.round(a[0] - r.left) + 'px'; ln.style.top = Math.round(Math.min(a[1], b2[1]) - r.top) + 'px'; ln.style.height = Math.round(Math.abs(b2[1] - a[1])) + 'px'; }
      else { ln.style.top = Math.round(a[1] - r.top) + 'px'; ln.style.left = Math.round(Math.min(a[0], b2[0]) - r.left) + 'px'; ln.style.width = Math.round(Math.abs(b2[0] - a[0])) + 'px'; }
      ov.appendChild(ln);
    });
    if (S.marquee) {
      var q = S.marquee, mq = el('div', { class: 'wb-marquee' });
      mq.style.left = Math.round(Math.min(q.x0, q.x1) - r.left) + 'px'; mq.style.top = Math.round(Math.min(q.y0, q.y1) - r.top) + 'px';
      mq.style.width = Math.round(Math.abs(q.x1 - q.x0)) + 'px'; mq.style.height = Math.round(Math.abs(q.y1 - q.y0)) + 'px';
      ov.appendChild(mq);
    }
    if (S.drag && S.drag.tip) {
      var tip = el('span', { class: 'wb-size-tip', text: S.drag.tip });
      tip.style.left = Math.round(S.drag.cx - r.left + 14) + 'px'; tip.style.top = Math.round(S.drag.cy - r.top + 14) + 'px';
      ov.appendChild(tip);
    }
    renderSelBar();
  }
  /** a draft project with patches applied to the selected scene (live preview while dragging) */
  function draftWith(patches) {
    var d = JSON.parse(JSON.stringify(S.project)), s = findIn(d, S.sel.scene).scene, laid = {};
    laidEls(d, s).forEach(function (e) { laid[e.id] = e; });
    s.elements.forEach(function (e) { var p = patches[e.id]; if (p) { if (e.x == null && laid[e.id]) { Object.assign(e, { x: laid[e.id].x, y: laid[e.id].y, w: laid[e.id].w, h: laid[e.id].h }); } Object.assign(e, p); } });
    return d;
  }
  var dragFrame = null;
  function previewDraft(patches) {
    S.draft = draftWith(patches);
    if (dragFrame) { return; }
    dragFrame = requestAnimationFrame(function () {
      dragFrame = null;
      if (!S.draft) { return; }
      var t = S.player.time();
      S.player.setProject(S.draft); S.player.seek(t);
      renderOverlay();
    });
  }
  function endDraft(patches, key) {
    var had = !!S.draft;
    S.draft = null; S.guides = []; S.drag = null;
    if (patches && Object.keys(patches).length) { patchEls(patches, { key: key }); }
    else if (had) { var t = S.player.time(); S.player.setProject(S.project); S.player.seek(t); renderOverlay(); }
    else { renderOverlay(); }
  }
  function selectEls(ids, o) {
    o = o || {};
    S.sel.els = (ids || []).filter(function (id, i, a) { return a.indexOf(id) === i; });
    if (S.sel.els.length) { S.tab = 'element'; } else if (S.tab === 'element') { S.tab = 'scene'; }
    renderTabs(); if (!o.keepInspector) { renderInspector(); } renderTimeline(); renderOverlay(); boardUpdate();
  }
  function selectElement(id) { selectEls(id ? groupIds(S.meta, curScene().elements, id) : []); }

  function onOverlayDown(ev) {
    if (ev.button !== 0) { return; }
    if (S.previewing) { togglePlay(); return; }
    if (S.player.isPlaying()) { S.player.pause(); stopAudio(); playLabel(); }
    finishInline(true);
    $('wb-overlay').focus({ preventScroll: true });
    var handle = ev.target && ev.target.closest && ev.target.closest('[data-h]');
    var pt = toBoard(ev.clientX, ev.clientY), list = laidEls(), byId = {};
    list.forEach(function (e) { byId[e.id] = e; });
    var mm = ctm(null) || fallbackM(), k = kOf(mm);
    if (handle) { startHandleDrag(handle.getAttribute('data-h'), ev, pt, byId); return; }
    var hit = EC.hitTest(list, pt[0], pt[1], 4 / k);
    if (hit) {
      var ids = ev.altKey ? [hit.id] : groupIds(S.meta, list, hit.id);
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
        var on = S.sel.els.indexOf(hit.id) >= 0;
        selectEls(on ? S.sel.els.filter(function (x) { return ids.indexOf(x) < 0; }) : S.sel.els.concat(ids));
        return;
      }
      if (S.sel.els.indexOf(hit.id) < 0) { selectEls(ids); }
      startMove(ev, pt, byId);
    } else {
      if (!(ev.shiftKey || ev.ctrlKey || ev.metaKey)) { selectEls([]); }
      S.drag = { kind: 'marquee', add: ev.shiftKey || ev.ctrlKey || ev.metaKey, base: S.sel.els.slice() };
      S.marquee = { x0: ev.clientX, y0: ev.clientY, x1: ev.clientX, y1: ev.clientY };
      capture(ev);
    }
  }
  function capture(ev) { try { $('wb-overlay').setPointerCapture(ev.pointerId); } catch (e) { /* not capturable */ } }
  function startMove(ev, pt, byId) {
    var ids = S.sel.els.filter(function (id) { return byId[id] && !isLocked(id); });
    if (!ids.length) { if (S.sel.els.some(isLocked)) { status('🔒 Locked — unlock it to move it (Ctrl+L).'); } return; }
    var base = {}; ids.forEach(function (id) { base[id] = JSON.parse(JSON.stringify(byId[id])); });
    var others = Object.keys(byId).filter(function (id) { return ids.indexOf(id) < 0; }).map(function (id) { return EC.boundsOf(byId[id]); });
    S.drag = { kind: 'move', x0: pt[0], y0: pt[1], ids: ids, base: base, others: others, box: EC.unionBox(ids.map(function (id) { return EC.boundsOf(base[id]); })), moved: false, patches: null };
    capture(ev);
  }
  function startHandleDrag(h, ev, pt, byId) {
    var ids = S.sel.els.filter(function (id) { return byId[id] && !isLocked(id); });
    if (!ids.length) { return; }
    var base = {}; ids.forEach(function (id) { base[id] = JSON.parse(JSON.stringify(byId[id])); });
    if (h === 'rot') {
      var e = base[ids[0]], c = [e.x + e.w / 2, e.y + e.h / 2];
      S.drag = { kind: 'rotate', ids: ids, base: base, c: c, moved: false };
    } else {
      S.drag = { kind: ids.length === 1 ? 'resize' : 'resize-many', h: h, x0: pt[0], y0: pt[1], ids: ids, base: base,
        box: ids.length === 1 ? EC.boxOf(base[ids[0]]) : EC.unionBox(ids.map(function (id) { return EC.boundsOf(base[id]); })), moved: false };
    }
    capture(ev);
  }
  function onOverlayMove(ev) {
    var d = S.drag;
    if (!d) {
      if (S.player.isPlaying() || S.previewing) { return; }
      var pt0 = toBoard(ev.clientX, ev.clientY), mm = ctm(null) || fallbackM();
      var hit = EC.hitTest(laidEls(), pt0[0], pt0[1], 4 / kOf(mm)), hid = hit ? hit.id : null;
      $('wb-overlay').style.cursor = hit ? (isLocked(hid) ? 'not-allowed' : 'move') : 'default';
      if (hid !== S.hover) { S.hover = hid; renderOverlay(); }
      return;
    }
    d.cx = ev.clientX; d.cy = ev.clientY;
    if (d.kind === 'marquee') {
      S.marquee.x1 = ev.clientX; S.marquee.y1 = ev.clientY;
      var a = toBoard(S.marquee.x0, S.marquee.y0), b = toBoard(ev.clientX, ev.clientY);
      var hits = EC.inMarquee(laidEls(), { x: a[0], y: a[1], w: b[0] - a[0], h: b[1] - a[1] }).map(function (e) { return e.id; });
      var all = []; hits.forEach(function (id) { all = all.concat(groupIds(S.meta, curScene().elements, id)); });
      S.sel.els = (d.add ? d.base.concat(all) : all).filter(function (id, i, arr) { return arr.indexOf(id) === i; });
      renderOverlay();
      return;
    }
    var pt = toBoard(ev.clientX, ev.clientY), B = board(), k = kOf(ctm(null) || fallbackM());
    var patches = {};
    if (d.kind === 'move') {
      var dx = pt[0] - d.x0, dy = pt[1] - d.y0;
      if (!d.moved && Math.abs(dx) * k + Math.abs(dy) * k < 3) { return; }
      d.moved = true;
      var moved = { x: d.box.x + dx, y: d.box.y + dy, w: d.box.w, h: d.box.h };
      S.guides = [];
      if (S.tl.snap && !ev.altKey) { var sn = EC.snapBox(moved, d.others, B, 6 / k); dx += sn.dx; dy += sn.dy; S.guides = sn.guides; }
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) { dy = 0; } else { dx = 0; } }
      d.ids.forEach(function (id) { patches[id] = EC.movePatch(d.base[id], dx, dy); });
      d.tip = 'x ' + Math.round(d.box.x + dx) + ' · y ' + Math.round(d.box.y + dy);
    } else if (d.kind === 'rotate') {
      d.moved = true;
      var ang = EC.angleTo(d.c[0], d.c[1], pt[0], pt[1], ev.shiftKey);
      patches[d.ids[0]] = { rotate: ang };
      d.tip = ang + '°';
    } else {
      d.moved = true;
      var e0 = d.ids.length === 1 ? d.base[d.ids[0]] : null, rotA = e0 ? (e0.rotate || 0) * Math.PI / 180 : 0;
      var ddx = pt[0] - d.x0, ddy = pt[1] - d.y0;
      var lx = ddx * Math.cos(-rotA) - ddy * Math.sin(-rotA), ly = ddx * Math.sin(-rotA) + ddy * Math.cos(-rotA);
      var keep = ev.shiftKey || (d.kind === 'resize-many') || (e0 && (e0.kind === 'icon' || e0.kind === 'image') && d.h.length === 2 && !ev.altKey);
      var nb = EC.resizeBox(d.box, d.h, lx, ly, { ratio: keep, rotate: e0 ? e0.rotate : 0, min: 12 });
      if (d.kind === 'resize') {
        patches[d.ids[0]] = EC.boxPatch(e0, nb, { scaleText: e0.kind === 'text' && d.h.length === 2 });
      } else {
        var sx = nb.w / d.box.w, sy = nb.h / d.box.h;
        d.ids.forEach(function (id) {
          var bb = EC.boxOf(d.base[id]);
          patches[id] = EC.boxPatch(d.base[id], { x: nb.x + (bb.x - d.box.x) * sx, y: nb.y + (bb.y - d.box.y) * sy, w: bb.w * sx, h: bb.h * sy }, { scaleText: true });
        });
      }
      d.tip = Math.round(nb.w) + ' × ' + Math.round(nb.h);
    }
    d.patches = patches;
    previewDraft(patches);
  }
  function onOverlayUp() {
    var d = S.drag;
    if (!d) { return; }
    if (d.kind === 'marquee') { S.drag = null; S.marquee = null; selectEls(S.sel.els); return; }
    endDraft(d.moved ? d.patches : null, null);
  }
  function onOverlayDbl(ev) {
    var pt = toBoard(ev.clientX, ev.clientY), hit = EC.hitTest(laidEls(), pt[0], pt[1], 4);
    if (!hit) { return; }
    if (hit.kind === 'text') { selectEls([hit.id]); editText(hit.id); }
    else if (hit.kind === 'icon') { selectEls([hit.id]); openIconPicker(hit.id); }
    else if (hit.kind === 'svg') { selectEls([hit.id]); aiDrawElement(hit.id); }
  }
  function onOverlayMenu(ev) {
    ev.preventDefault();
    var pt = toBoard(ev.clientX, ev.clientY), hit = EC.hitTest(laidEls(), pt[0], pt[1], 4);
    if (hit && S.sel.els.indexOf(hit.id) < 0) { selectEls(groupIds(S.meta, curScene().elements, hit.id)); }
    if (!hit && S.sel.els.length) { selectEls([]); }
    menu({ x: ev.clientX, y: ev.clientY }, contextItems(pt));
  }

  // ── inline text editing ──
  function editText(id) {
    var e = laidEls().filter(function (x) { return x.id === id; })[0];
    if (!e || e.kind !== 'text') { return; }
    if (isLocked(id)) { toast('🔒 This text is locked — unlock it first (Ctrl+L).', 'warning'); return; }
    var m = ctm(id) || fallbackM(), k = kOf(m), c = toClient(m, e.x + e.w / 2, e.y + e.h / 2);
    var ta = $('wb-inline'), lines = Wb.wrapText(e.text, e.w, e.size, S.project.font).length;
    var w = e.w * k, h = Math.max(e.h, lines * e.size * (Wb.LINE_H || 1.28) + e.size * 0.3) * k;
    ta.value = e.text || '';
    ta.style.width = Math.round(w) + 'px'; ta.style.height = Math.round(h) + 'px';
    ta.style.left = Math.round(c[0] - w / 2) + 'px'; ta.style.top = Math.round(c[1] - e.h * k / 2) + 'px';
    ta.style.transform = e.rotate ? 'rotate(' + e.rotate + 'deg)' : '';
    ta.style.fontSize = Math.max(8, e.size * k) + 'px';
    ta.style.fontFamily = (Wb.FONTS && (Wb.FONTS[S.project.font] || Wb.FONTS.hand)) || 'cursive';
    ta.style.textAlign = e.align || 'left';
    ta.style.color = e.color || (Wb.boardStyle(S.project.board).ink === '#f3f6ef' ? '#1f2937' : Wb.boardStyle(S.project.board).ink);
    ta.hidden = false;
    S.editing = { id: id, scene: S.sel.scene, before: e.text || '' };
    ta.focus(); ta.select();
  }
  function finishInline(commitIt) {
    var ed = S.editing, ta = $('wb-inline');
    if (!ed) { return; }
    S.editing = null; ta.hidden = true;
    var v = ta.value;
    if (commitIt && v !== ed.before) {
      commit(function (d) { var f = findIn(d, ed.scene, ed.id).el; if (!f) { return false; } f.text = v; });
    }
    $('wb-overlay').focus({ preventScroll: true });
  }

  // ── selection toolbar ──
  function renderSelBar() {
    var bar = $('wb-sel-bar'); clear(bar);
    var sel = selEls();
    if (!sel.length || S.player.isPlaying() || S.previewing) { bar.hidden = true; return; }
    bar.hidden = false;
    function b(t, title, fn, dis) { bar.appendChild(el('button', { type: 'button', class: 'sne-btn sne-btn--ghost sne-btn--sm', text: t, title: title, 'aria-label': title, disabled: !!dis, onclick: fn })); }
    function sep() { bar.appendChild(el('span', { class: 'wb-sep', 'aria-hidden': 'true' })); }
    var many = sel.length > 1, grouped = sel.some(function (e) { return S.meta.groups[e.id]; });
    var ref = many ? null : 'board';
    b('⇤', 'Align left' + (ref ? ' (to the board)' : ''), function () { align('left'); });
    b('⇹', 'Align centre' + (ref ? ' (to the board)' : ''), function () { align('center'); });
    b('⇥', 'Align right' + (ref ? ' (to the board)' : ''), function () { align('right'); });
    b('⤒', 'Align top' + (ref ? ' (to the board)' : ''), function () { align('top'); });
    b('⇕', 'Align middle' + (ref ? ' (to the board)' : ''), function () { align('middle'); });
    b('⤓', 'Align bottom' + (ref ? ' (to the board)' : ''), function () { align('bottom'); });
    if (sel.length >= 3) { b('⋯', 'Distribute horizontally', function () { distribute('h'); }); b('⋮', 'Distribute vertically', function () { distribute('v'); }); }
    sep();
    if (many) { b('⛓️', 'Group (Ctrl+G)', groupSel); }
    if (grouped) { b('⛓‍💥', 'Ungroup (Ctrl+Shift+G)', ungroupSel); }
    b('⬆', 'Bring forward (])', function () { zOrderSel(1); });
    b('⬇', 'Send backward ([)', function () { zOrderSel(-1); });
    b(sel.every(function (e) { return isLocked(e.id); }) ? '🔓' : '🔒', 'Lock / unlock (Ctrl+L)', toggleLock);
    sep();
    b('⧉', 'Duplicate (Ctrl+D)', duplicateSel);
    b('🗑️', 'Delete (Del)', deleteSel);
    if (!many && sel[0].kind === 'text') { b('✎', 'Edit the text (Enter)', function () { editText(sel[0].id); }); }
    if (!many && sel[0].kind === 'svg') { b('✨', 'Draw it again with AI', function () { aiDrawElement(sel[0].id); }); }
    if (!many && sel[0].kind === 'icon') { b('✨', 'Suggest an icon with AI', function () { aiSuggestIcon(sel[0].id); }); }
  }

  // ── element operations (selection) ──
  function align(how) {
    var sel = laidEls().filter(function (e) { return S.sel.els.indexOf(e.id) >= 0 && !isLocked(e.id); });
    if (!sel.length) { return; }
    var B = board(), ref = sel.length > 1 ? EC.unionBox(sel.map(EC.boundsOf)) : { x: 0, y: 0, w: B.w, h: B.h };
    patchEls(EC.alignPatches(sel, how, ref));
  }
  function distribute(axis) {
    var sel = laidEls().filter(function (e) { return S.sel.els.indexOf(e.id) >= 0 && !isLocked(e.id); });
    patchEls(EC.distributePatches(sel, axis));
  }
  function groupSel() {
    var ids = S.sel.els.slice(); if (ids.length < 2) { return; }
    var g = uid('g');
    commit(function (d, m) { ids.forEach(function (id) { m.groups[id] = g; }); });
    toast('⛓ Grouped ' + ids.length + ' elements — they move together (Alt+click picks one).', 'success');
  }
  function ungroupSel() { var ids = S.sel.els.slice(); commit(function (d, m) { ids.forEach(function (id) { delete m.groups[id]; }); }); }
  function toggleLock() {
    var ids = S.sel.els.slice(); if (!ids.length) { return; }
    var all = ids.every(isLocked);
    commit(function (d, m) { ids.forEach(function (id) { if (all) { delete m.locked[id]; } else { m.locked[id] = true; } }); });
    status(all ? '🔓 Unlocked' : '🔒 Locked — it can\'t be moved or resized until unlocked');
  }
  function zOrderSel(dir, toEnd) {
    var sid = S.sel.scene, ids = S.sel.els.slice();
    if (!ids.length) { return; }
    commit(function (d) {
      var s = findIn(d, sid).scene, list = s.elements.slice().sort(function (a, b) { return (a.z || 0) - (b.z || 0); });
      var keep = list.filter(function (x) { return ids.indexOf(x.id) < 0; }), mine = list.filter(function (x) { return ids.indexOf(x.id) >= 0; });
      if (toEnd) { list = dir > 0 ? keep.concat(mine) : mine.concat(keep); }
      else {
        var idx = list.map(function (x) { return x.id; });
        var order = dir > 0 ? mine.slice().reverse() : mine.slice();
        order.forEach(function (x) {
          var i = idx.indexOf(x.id), j = i + dir;
          if (j >= 0 && j < list.length && ids.indexOf(list[j].id) < 0) { list = reorder(list, i, j); idx = list.map(function (y) { return y.id; }); }
        });
      }
      list.forEach(function (x, k) { x.z = k + 1; });
    });
  }
  function duplicateSel() {
    var sid = S.sel.scene, ids = S.sel.els.slice(), out = [];
    if (!ids.length) { return; }
    commit(function (d, m) {
      var s = findIn(d, sid).scene, z = s.elements.reduce(function (a, x) { return Math.max(a, x.z || 0); }, 0), gmap = {};
      laidEls(d, s).filter(function (x) { return ids.indexOf(x.id) >= 0; }).forEach(function (src) {
        var c = JSON.parse(JSON.stringify(src)); c.id = uid('e'); c.x = (c.x || 0) + 40; c.y = (c.y || 0) + 40;
        if (c.points) { c.points = c.points.map(function (q) { return [q[0] + 40, q[1] + 40]; }); }
        c.z = ++z; s.elements.push(c); out.push(c.id);
        var g = m.groups[src.id]; if (g) { gmap[g] = gmap[g] || uid('g'); m.groups[c.id] = gmap[g]; }
      });
    });
    selectEls(out);
  }
  function deleteSel() {
    var sid = S.sel.scene, ids = S.sel.els.slice();
    if (!ids.length) { return; }
    var locked = ids.filter(isLocked);
    if (locked.length) { toast('🔒 ' + locked.length + ' locked element' + (locked.length === 1 ? ' was' : 's were') + ' kept — unlock first to delete.', 'warning'); }
    var del = ids.filter(function (id) { return !isLocked(id); });
    commit(function (d) { var s = findIn(d, sid).scene; s.elements = s.elements.filter(function (x) { return del.indexOf(x.id) < 0; }); });
    selectEls(locked);
  }
  function nudge(dx, dy) {
    var patches = {};
    laidEls().forEach(function (e) { if (S.sel.els.indexOf(e.id) >= 0 && !isLocked(e.id)) { patches[e.id] = EC.movePatch(e, dx, dy); } });
    patchEls(patches, { key: 'nudge:' + S.sel.els.join(','), keepInspector: false });
  }
  function selectAll() { selectEls(curScene().elements.map(function (e) { return e.id; })); }
  // clipboard: memory + localStorage (other whiteboard tabs); elements only, no markup from outside
  function copySel(cut) {
    var list = laidEls().filter(function (e) { return S.sel.els.indexOf(e.id) >= 0; });
    if (!list.length) { return; }
    S.clip = JSON.parse(JSON.stringify(list));
    try { localStorage.setItem(CLIP_KEY, JSON.stringify({ at: Date.now(), elements: S.clip })); } catch (e) { /* too big for localStorage — memory only */ }
    status('Copied ' + list.length + ' element' + (list.length === 1 ? '' : 's'));
    if (cut) { deleteSel(); }
  }
  function pasteClip() {
    var list = S.clip;
    try { var j = JSON.parse(localStorage.getItem(CLIP_KEY) || 'null'); if (j && Array.isArray(j.elements) && (!list || j.at > (S.clipAt || 0))) { list = j.elements; } } catch (e) { /* memory clip */ }
    if (!list || !list.length) { status('Nothing to paste'); return; }
    var sid = S.sel.scene, out = [];
    commit(function (d) {
      var s = findIn(d, sid).scene, z = s.elements.reduce(function (a, x) { return Math.max(a, x.z || 0); }, 0);
      list.forEach(function (src) {
        var c = JSON.parse(JSON.stringify(src)); c.id = uid('e'); c.x = (c.x || 0) + 30; c.y = (c.y || 0) + 30;
        if (c.points) { c.points = c.points.map(function (q) { return [q[0] + 30, q[1] + 30]; }); }
        c.z = ++z; s.elements.push(c); out.push(c.id);
      });
    });
    selectEls(out);
  }

  // ── context menu ──
  function contextItems(pt) {
    var sel = selEls(), one = sel.length === 1 ? sel[0] : null, hasClip = !!(S.clip || localStorage.getItem(CLIP_KEY));
    if (!sel.length) {
      return [
        ['＋ Text here', function () { addElement('text', centreAt(newElement('text', S.project), pt[0], pt[1], board())); }],
        ['＋ Icon…', function () { S.dropAt = pt; openIconPicker(null); }],
        ['📚 Library…', function () { setLeftTab('library'); }],
        ['📋 Paste', pasteClip, 'Ctrl+V', !hasClip],
        null,
        ['☐ Select all', selectAll, 'Ctrl+A'],
        ['🧹 Fix layout', fixLayout],
        ['✨ Make it more visual', aiMoreVisual]
      ];
    }
    var items = [];
    if (one && one.kind === 'text') { items.push(['✎ Edit text', function () { editText(one.id); }, 'Enter']); }
    if (one && one.kind === 'icon') { items.push(['◎ Change icon…', function () { openIconPicker(one.id); }], ['✨ Suggest an icon', function () { aiSuggestIcon(one.id); }]); }
    if (one && one.kind === 'svg') { items.push(['✨ Draw it again…', function () { aiDrawElement(one.id); }]); }
    if (one) {
      var w = wordAtPlayhead();
      if (w) { items.push(['🗣 Start at "' + w.word + '"', function () { setCue(one.id, w.word); }]); }
    }
    if (items.length) { items.push(null); }
    items.push(['📋 Copy', function () { copySel(false); }, 'Ctrl+C'], ['✂ Cut', function () { copySel(true); }, 'Ctrl+X'], ['📋 Paste', pasteClip, 'Ctrl+V', !hasClip],
      ['⧉ Duplicate', duplicateSel, 'Ctrl+D'], ['🗑 Delete', deleteSel, 'Del'], null,
      ['⬆ Bring forward', function () { zOrderSel(1); }, ']'], ['⏫ Bring to front', function () { zOrderSel(1, true); }],
      ['⬇ Send backward', function () { zOrderSel(-1); }, '['], ['⏬ Send to back', function () { zOrderSel(-1, true); }], null,
      [sel.every(function (e) { return isLocked(e.id); }) ? '🔓 Unlock' : '🔒 Lock', toggleLock, 'Ctrl+L']);
    if (sel.length > 1) { items.push(['⛓ Group', groupSel, 'Ctrl+G']); }
    if (sel.some(function (e) { return S.meta.groups[e.id]; })) { items.push(['Ungroup', ungroupSel, 'Ctrl+Shift+G']); }
    items.push(null, { head: 'Align' + (sel.length > 1 ? '' : ' to the board') },
      ['⇤ Left', function () { align('left'); }], ['⇹ Centre', function () { align('center'); }], ['⇥ Right', function () { align('right'); }],
      ['⤒ Top', function () { align('top'); }], ['⇕ Middle', function () { align('middle'); }], ['⤓ Bottom', function () { align('bottom'); }]);
    if (sel.length >= 3) { items.push(['⋯ Distribute horizontally', function () { distribute('h'); }], ['⋮ Distribute vertically', function () { distribute('v'); }]); }
    return items;
  }

  // ── library drops onto the stage ──
  function onStageDragOver(ev) {
    var types = ev.dataTransfer && ev.dataTransfer.types;
    if (!types || Array.prototype.indexOf.call(types, 'application/x-sne-wb') < 0) { return; }
    ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy';
    $('wb-stage-wrap').classList.add('is-dragover');
  }
  function onStageDrop(ev) {
    $('wb-stage-wrap').classList.remove('is-dragover');
    var raw = ev.dataTransfer && ev.dataTransfer.getData('application/x-sne-wb');
    if (!raw) { return; }
    ev.preventDefault();
    var j = null; try { j = JSON.parse(raw); } catch (e) { return; }
    var pt = toBoard(ev.clientX, ev.clientY);
    addLibItem(j.kind, j.id, pt);
  }

  // ── scenes (left pane) ──
  var dragFrom = -1;
  function renderScenes() {
    var list = $('wb-scene-list'); clear(list);
    var tl = S.player.timeline();
    $('wb-scene-count').textContent = String(S.project.scenes.length);
    S.project.scenes.forEach(function (s, i) {
      var e = tl.scenes[i] || {}, on = s.id === S.sel.scene;
      var li = el('li', { class: 'wb-scene' + (on ? ' is-on' : ''), draggable: 'true', tabindex: '0', 'aria-current': on ? 'true' : null,
        title: (s.title || 'Scene ' + (i + 1)) + ' — ' + fmtTime((e.end || 0) - (e.start || 0)) + (s.narration ? '\n' + s.narration : '') + '\nDrag or Alt+↑ / ↓ to reorder' }, [
        el('span', { class: 'wb-scene-n', text: String(i + 1) }),
        el('img', { class: 'wb-scene-thumb', alt: '', 'data-thumb': s.id, src: S.thumbs[s.id] || null }),
        el('span', { class: 'wb-scene-meta' }, [el('span', { class: 'wb-scene-title', text: s.title || 'Scene ' + (i + 1) }), el('span', { class: 'wb-scene-dur', text: fmtTime((e.end || 0) - (e.start || 0)) + (S.audio[s.id] ? ' · 🔊' : '') })])
      ]);
      li.addEventListener('click', function () { selectScene(s.id, true); });
      li.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); selectScene(s.id, true); }
        if (ev.altKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) { ev.preventDefault(); moveScene(i, i + (ev.key === 'ArrowUp' ? -1 : 1)); }
      });
      li.addEventListener('dragstart', function (ev) { dragFrom = i; if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', String(i)); } });
      li.addEventListener('dragover', function (ev) { if (dragFrom < 0) { return; } ev.preventDefault(); li.classList.add('is-drop'); });
      li.addEventListener('dragleave', function () { li.classList.remove('is-drop'); });
      li.addEventListener('drop', function (ev) { ev.preventDefault(); li.classList.remove('is-drop'); if (dragFrom >= 0) { moveScene(dragFrom, i); } dragFrom = -1; });
      list.appendChild(li);
    });
  }
  function moveScene(from, to) {
    if (to < 0 || to >= S.project.scenes.length) { return; }
    commit(function (d) { d.scenes = reorder(d.scenes, from, to); });
  }
  function selectScene(id, seekTo) {
    finishInline(true);
    S.sel.scene = id; S.sel.els = [];
    if (S.tab === 'element') { S.tab = 'scene'; }
    if (seekTo) { var e = sceneEntry(id); if (e) { seek(Math.max(e.start, e.end - 1)); } }
    renderScenes(); renderTimeline(); renderTabs(); renderInspector(); renderOverlay();
  }
  function setLeftTab(t) {
    S.ltab = t; prefs({ ltab: t });
    ['scenes', 'library', 'templates', 'board'].forEach(function (x) {
      if (!$('wb-ltab-' + x)) { return; }   // 🗂 Board tab (whiteboard/board.js)
      $('wb-ltab-' + x).setAttribute('aria-selected', x === t ? 'true' : 'false');
      $('wb-ltab-' + x).classList.toggle('is-active', x === t);
      $('wb-lpane-' + x).hidden = x !== t;
    });
    if (t === 'library') { renderLibrary(); }
    if (t === 'templates') { renderTemplates(); }
    if (t === 'board' && root.WhiteboardBoard && root.WhiteboardBoard.render) { root.WhiteboardBoard.render(); }
  }

  // ── library (left pane) ──
  var LIB_KINDS = [['all', 'All'], ['character', 'Characters'], ['prop', 'Props'], ['callout', 'Callouts'], ['arrow', 'Arrows'], ['icon', 'Icons']];
  function iconUrl(name, color) {
    var P = root.SNEPresenterIcons, D = root.SNELucide;
    if (!P || !D) { return ''; }
    return P.dataUrl(P.svg(D, name, { color: color || '#1f2937', stroke: 2, size: 32 }));
  }
  /** a preview picture of one element / a group, drawn fully on a small square board (cached) */
  function elementPreview(els, key) {
    if (key && S.libThumbs[key]) { return S.libThumbs[key]; }
    var u = '';
    try {
      var list = EC.fitGroup(EC.asList(els).map(function (e, i) { return Object.assign(e, { id: 'prev' + i, startMs: 0, drawMs: 50, cue: null, exitMs: null }); }), { x: 90, y: 90, w: 900, h: 900 }, { up: true });
      var p = Wb.normalize({ size: 'square', board: 'white', hand: 'none', font: S.project.font, palette: S.project.palette, style: S.project.style,
        scenes: [{ minMs: 500, holdMs: 0, elements: list }] });
      u = svgUrl(Eng.frameSvg(p, 1e7, { width: 160, height: 160 }));
    } catch (err) { u = ''; }
    if (key) { S.libThumbs[key] = u; }
    return u;
  }
  /** a library item → its element(s) (callouts / some arrows are several), sized for a box on this board */
  function libElementOf(kind, id, box) {
    var L = Lib();
    if (!L || typeof L.element !== 'function') { return []; }
    var pal = S.project.palette, o;
    if (kind === 'callout') { o = { x: box.x, y: box.y, w: box.w, size: Math.round(Math.max(24, box.h * 0.12)), color: pal[1], textColor: pal[0], text: 'Your words here', font: S.project.font }; }
    else if (kind === 'arrow') { o = { from: [box.x, box.y + box.h / 2], to: [box.x + box.w, box.y + box.h / 2], color: pal[1] }; }
    else { o = { x: box.x, y: box.y, h: box.h, color: pal[0], size: S.project.size }; }
    var r = null;
    try { r = L.element(kind, id, o); } catch (err) { r = null; }
    return EC.asList(r);
  }
  function libItems(kind, q) {
    var L = Lib(), out = [];
    q = str(q).trim().toLowerCase();
    if (L && typeof L.search === 'function' && q) {
      var kinds = kind === 'all' ? ['character', 'prop', 'callout', 'arrow'] : kind === 'icon' ? [] : [kind];
      if (kinds.length) {
        var res = null;
        try { res = L.search(q, { kinds: kinds }); } catch (e) { res = null; }
        (Array.isArray(res) ? res : []).forEach(function (r) { if (r && r.id) { out.push({ kind: str(r.kind || r.type || kinds[0]).replace(/s$/, ''), id: str(r.id), name: str(r.name || r.label || r.id) }); } });
      }
    } else if (L) {
      (kind === 'all' ? ['character', 'prop', 'callout', 'arrow'] : kind === 'icon' ? [] : [kind]).forEach(function (k) {
        AI.libList(L, k).forEach(function (it) {
          var hay = (it.id + ' ' + it.name + ' ' + it.category + ' ' + it.tags.join(' ') + ' ' + it.description).toLowerCase();
          if (!q || hay.indexOf(q) >= 0) { out.push({ kind: k, id: it.id, name: it.name }); }
        });
      });
    }
    if (kind === 'icon' || kind === 'all') {
      var P = root.SNEPresenterIcons, D = root.SNELucide;
      if (P && D) {
        var names = q ? P.search(D, q, 240) : (kind === 'icon' ? AI.iconCandidates(D) : AI.iconCandidates(D).slice(0, 24)); // cap-ok: icons shown with no search ("All" tab: a sample; the Icons tab lists all candidates)
        names.forEach(function (n) { out.push({ kind: 'icon', id: n, name: n }); });
      }
    }
    return out;
  }
  function renderLibrary() {
    var kinds = $('wb-lib-kinds'); clear(kinds);
    LIB_KINDS.forEach(function (k) {
      kinds.appendChild(el('button', { type: 'button', class: 'wb-chip' + (S.libKind === k[0] ? ' is-on' : ''), role: 'radio', 'aria-checked': S.libKind === k[0] ? 'true' : 'false', text: k[1],
        onclick: function () { S.libKind = k[0]; S.libPage = 1; renderLibrary(); } }));
    });
    var grid = $('wb-lib-grid'); clear(grid);
    var L = Lib(), items = libItems(S.libKind, $('wb-lib-q').value);
    if (!L && S.libKind !== 'icon') {
      grid.appendChild(el('p', { class: 'wb-empty', text: 'The character / prop / callout library is not available here — icons still work. ✨ Doodle draws anything from a description.' }));
    }
    var per = 40, shown = items.slice(0, per * S.libPage); // cap-ok: page size of the grid (entries; "Show more" adds the next page)
    shown.forEach(function (it) {
      var key = it.kind + ':' + it.id;
      var img = el('img', { alt: '', loading: 'lazy' });
      var btn = el('button', { type: 'button', class: 'wb-lib-item', draggable: 'true', title: it.name + ' — click to add, or drag onto the board', 'aria-label': 'Add ' + it.name }, [
        img, el('span', { text: it.name }), el('span', { class: 'wb-lib-kind', text: it.kind })]);
      btn.addEventListener('click', function () { addLibItem(it.kind, it.id); });
      btn.addEventListener('dragstart', function (ev) { if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'copy'; ev.dataTransfer.setData('application/x-sne-wb', JSON.stringify({ kind: it.kind, id: it.id })); } });
      grid.appendChild(btn);
      if (it.kind === 'icon') { img.src = iconUrl(it.id); }
      else if (S.libThumbs[key]) { img.src = S.libThumbs[key]; }
      else { setTimeout(function () { var list = libElementOf(it.kind, it.id, { x: 0, y: 0, w: 600, h: 600 }); var u = list.length ? elementPreview(list, key) : ''; if (u) { img.src = u; } }, 0); }
    });
    if (!items.length) { grid.appendChild(el('p', { class: 'wb-empty', text: 'Nothing matches "' + $('wb-lib-q').value + '".' })); }
    $('wb-lib-more').hidden = items.length <= shown.length;
    $('wb-lib-more').textContent = 'Show more (' + (items.length - shown.length) + ')';
  }
  function addLibItem(kind, id, at) {
    var B = board(), c = at || [B.w / 2, B.h / 2];
    if (kind === 'icon') { addElement('icon', centreAt(newElement('icon', S.project, { icon: id, w: 220, h: 220 }), c[0], c[1], B)); return; }
    var side = Math.round(Math.min(B.w, B.h) * (kind === 'arrow' ? 0.3 : 0.42));
    var box = { x: c[0] - side / 2, y: c[1] - side / 2, w: side, h: kind === 'arrow' ? Math.round(side / 3) : side };
    var list = libElementOf(kind, id, box);
    if (!list.length) { toast('"' + id + '" could not be made — the library is not available.', 'warning'); return; }
    list = EC.fitGroup(list, box);
    var ub = EC.unionBox(list.map(EC.boxOf)), dx = Math.max(0, -ub.x) - Math.max(0, ub.x + ub.w - B.w), dy = Math.max(0, -ub.y) - Math.max(0, ub.y + ub.h - B.h);
    if (dx || dy) { list = list.map(function (e) { return Object.assign(e, EC.movePatch(e, dx, dy)); }); }
    addElements(list);
  }
  /** several new elements in one undo step; more than one = a group (moves together) */
  function addElements(list) {
    var sid = curScene().id, g = list.length > 1 ? uid('g') : null, ids = [];
    commit(function (d, m) {
      var s = findIn(d, sid).scene, z = s.elements.reduce(function (a, x) { return Math.max(a, x.z || 0); }, 0);
      list.forEach(function (src) {
        var e = Object.assign({}, src, { id: uid('e'), z: ++z });
        s.elements.push(e); ids.push(e.id);
        if (g) { m.groups[e.id] = g; }
      });
    });
    selectEls(ids);
    var en = sceneEntry(sid);
    if (en && S.player.time() < en.end - 2) { seek(en.end - 1); }
  }

  // ── templates (left pane) ──
  function templates() { return AI.libList(Lib(), 'template'); }
  function buildTemplate(t, o) {
    var tpl = AI.template(Lib(), t.id) || t.raw;
    if (!tpl || typeof tpl.build !== 'function') { return null; }
    var pal = S.project.palette, B = board();
    var s = tpl.build(Object.assign({ size: S.project.size, w: B.w, h: B.h, palette: pal, accent: pal[1], font: S.project.font, title: t.name, character: '' }, o || {}));
    if (!s || !Array.isArray(s.elements)) { return null; }
    s = JSON.parse(JSON.stringify(s));
    s.elements.forEach(function (e) { e.id = uid('e'); });
    return s;
  }
  function templatePreview(t) {
    var key = t.id + '|' + S.project.size + '|' + S.project.palette.join(',') + '|' + S.project.board + '|' + S.project.font;
    if (S.tplThumbs[key] !== undefined) { return S.tplThumbs[key]; }
    var u = '';
    try {
      var sc = buildTemplate(t);
      if (sc) {
        var p = Wb.normalize(Object.assign({}, S.project, { hand: 'none', scenes: [Object.assign({}, sc, { transition: 'none', minMs: 500, holdMs: 0 })] }));
        u = svgUrl(Eng.frameSvg(p, 1e7, { width: 320, height: Math.round(320 * board().h / board().w) }));
      }
    } catch (e) { u = ''; }
    S.tplThumbs[key] = u;
    return u;
  }
  function renderTemplates() {
    var grid = $('wb-tpl-grid'), cats = $('wb-tpl-cats'); clear(grid); clear(cats);
    var list = templates();
    if (!list.length) { grid.appendChild(el('p', { class: 'wb-empty', text: Lib() ? 'The library has no templates.' : 'Templates come with the whiteboard library, which is not available here.' })); return; }
    var names = []; list.forEach(function (t) { if (t.category && names.indexOf(t.category) < 0) { names.push(t.category); } });
    if (names.length > 1) {
      [''].concat(names).forEach(function (c) {
        cats.appendChild(el('button', { type: 'button', class: 'wb-chip' + (S.tplCat === c ? ' is-on' : ''), role: 'radio', 'aria-checked': S.tplCat === c ? 'true' : 'false', text: c || 'All',
          onclick: function () { S.tplCat = c; renderTemplates(); } }));
      });
    }
    list.filter(function (t) { return !S.tplCat || t.category === S.tplCat; }).forEach(function (t) {
      var img = el('img', { alt: 'Preview of ' + t.name, title: 'Click: a new scene from this template' });
      img.addEventListener('click', function () { newSceneFromTemplate(t); });
      grid.appendChild(el('div', { class: 'wb-tpl' }, [img, el('span', { class: 'wb-tpl-name', text: t.name }), t.description ? el('span', { class: 'wb-tpl-desc', text: t.description }) : null,
        el('div', { class: 'wb-tpl-actions' }, [
          el('button', { type: 'button', class: 'sne-btn sne-btn--secondary sne-btn--sm', text: '＋ New scene', onclick: function () { newSceneFromTemplate(t); } }),
          el('button', { type: 'button', class: 'sne-btn sne-btn--ghost sne-btn--sm', text: 'Apply to this scene', title: 'Replace this scene\'s layout with the template, keeping its texts', onclick: function () { applyTemplate(t); } })
        ])]));
      setTimeout(function () { var u = templatePreview(t); if (u) { img.src = u; } }, 0);
    });
  }
  function newSceneFromTemplate(t) {
    var sc = buildTemplate(t);
    if (!sc) { toast('The template "' + t.name + '" could not be built.', 'danger'); return; }
    var i = sceneIndex(S.sel.scene), nid = uid('s');
    commit(function (d) { d.scenes.splice(i + 1, 0, Object.assign({ title: t.name, narration: '' }, sc, { id: nid, transition: sc.transition && sc.transition !== 'none' ? sc.transition : 'wipe' })); });
    selectScene(nid, true);
    toast('🧩 New scene from "' + t.name + '" — double-click a text on the board to change it.', 'success');
  }
  function applyTemplate(t) {
    var s = curScene(), texts = laidEls().filter(function (e) { return e.kind === 'text' && str(e.text).trim(); })
      .sort(function (a, b) { return (a.y - b.y) || (a.x - b.x); }).map(function (e) { return e.text; });
    var title = s.title || texts[0] || t.name, items = texts.filter(function (x) { return x !== title; });
    var sc = buildTemplate(t, { title: title, items: items });
    if (!sc) { toast('The template "' + t.name + '" could not be built.', 'danger'); return; }
    var cues = {}; s.elements.forEach(function (e) { if (e.cue && e.kind === 'text') { cues[str(e.text).toLowerCase()] = e.cue; } });
    sc.elements.forEach(function (e) { if (e.kind === 'text' && cues[str(e.text).toLowerCase()]) { e.cue = cues[str(e.text).toLowerCase()]; } });
    var preview = Object.assign({}, s, { elements: sc.elements });
    review('🧩 Apply "' + t.name + '" to "' + (s.title || 'this scene') + '"?', ['Layout replaced by the template · ' + texts.length + ' text' + (texts.length === 1 ? '' : 's') + ' kept · narration unchanged', 'One undo step (Ctrl+Z) brings the old layout back'], preview).then(function (ok) {
      if (!ok) { return; }
      var id = s.id;
      commit(function (d) { findIn(d, id).scene.elements = sc.elements; });
    });
  }

  // ── timeline ──
  function tlScale() {
    var tl = S.player ? S.player.timeline() : { total: 1 }, w = Math.max(200, $('wb-tl-scroll').clientWidth - GUT - 24);
    return w / Math.max(1000, tl.total) * S.tl.zoom;
  }
  function wordsFor(scene, te) {
    var a = S.audio[scene.id];
    if (a && a.words && a.words.length && a.key === voiceKey(scene, S.project)) { return a.words; }
    var key = scene.narration + '|' + (S.project.voice && S.project.voice.rate) + '|' + (te && te.narrationMs);
    if (S.words[scene.id] && S.words[scene.id].key === key) { return S.words[scene.id].list; }
    var o = { rate: S.project.voice && S.project.voice.rate };
    if (te && te.narrationMs > 0) { o.durationMs = te.narrationMs; }
    var list = EC.wordTimes(Wb, scene.narration, o);
    S.words[scene.id] = { key: key, list: list };
    return list;
  }
  function wordAtPlayhead() {
    var tl = S.player.timeline(), t = S.player.time(), e = tl.scenes.filter(function (x) { return x.id === S.sel.scene; })[0];
    if (!e) { return null; }
    var ws = wordsFor(curScene(), e), loc = t - e.drawStart, best = null;
    ws.forEach(function (w) { if (w.startMs <= loc + 1 && (!best || w.startMs > best.startMs)) { best = w; } });
    return best || ws[0] || null;
  }
  var lastHot = null;
  function highlightWord(t) {
    var inner = $('wb-tl-inner'), hot = null;
    if (!S.wordEls) { return; }
    for (var i = 0; i < S.wordEls.length; i++) { var w = S.wordEls[i]; if (t >= w.s && t < w.e) { hot = w.n; break; } }
    if (hot === lastHot) { return; }
    if (lastHot) { lastHot.classList.remove('is-hot'); }
    if (hot) { hot.classList.add('is-hot'); }
    lastHot = hot;
    if (!inner) { return; }
  }
  function row(cls, label, labelTitle) {
    var r = el('div', { class: 'wb-tl-row ' + (cls || '') });
    r.appendChild(el('div', { class: 'wb-tl-label', text: label, title: labelTitle || label }));
    var tr = el('div', { class: 'wb-tl-track' });
    r.appendChild(tr);
    return { row: r, track: tr };
  }
  function renderTimeline() {
    var inner = $('wb-tl-inner'); clear(inner);
    if (!S.player) { return; }
    var tl = S.player.timeline(), total = tl.total || 1, k = tlScale(), W = Math.ceil(total * k) + 40;
    inner.style.width = (GUT + W) + 'px';
    var head = el('div', { class: 'wb-tl-head' });
    inner.appendChild(head);
    // ruler
    var ru = row('wb-tl-row--ruler', 'Time'); ru.track.style.width = W + 'px';
    var step = EC.tickStep(k);
    for (var t = 0; t <= total; t += step) { var m = el('span', { class: 'wb-tick', text: fmtTime(t).replace(/\.0$/, '') }); m.style.left = Math.round(t * k) + 'px'; ru.track.appendChild(m); }
    ru.track.setAttribute('data-scrub', '1');
    head.appendChild(ru.row);
    // narration words
    var wr = row('wb-tl-row--words', '🗣 Narration', 'The words of the narration at the time they are spoken (estimated, or from the voice-over)'); wr.track.style.width = W + 'px'; wr.track.setAttribute('data-scrub', '1');
    S.wordEls = [];
    tl.scenes.forEach(function (te, i) {
      var sc = S.project.scenes[i];
      if (!sc || !str(sc.narration).trim()) { return; }
      var cues = {}; sc.elements.forEach(function (e) { if (e.cue) { cues[EC.foldWord(EC.wordsOf(e.cue)[0] ? EC.wordsOf(e.cue)[0].word : e.cue)] = 1; } });
      wordsFor(sc, te).forEach(function (w) {
        var s0 = te.drawStart + w.startMs, n = el('span', { class: 'wb-word' + (cues[EC.foldWord(w.word)] ? ' is-cue' : ''), text: w.word });
        var room = Math.round(Math.max(w.endMs - w.startMs, 120) * k);
        n.style.left = Math.round(s0 * k) + 'px'; n.style.width = Math.max(6, room - 1) + 'px';
        if (room < w.word.length * 5 + 8) { n.classList.add('is-tight'); }
        wr.track.appendChild(n);
        S.wordEls.push({ s: s0, e: te.drawStart + w.endMs + 80, n: n, scene: sc.id });
      });
    });
    head.appendChild(wr.row);
    // voice waveform
    var plan = audioPlan(tl, S.audio);
    if ((S.project.voice && S.project.voice.on && plan.length) || S.music) {
      var vr = row('wb-tl-row--wave', S.music ? '🔊 Voice + music' : '🔊 Voice'); vr.track.style.width = W + 'px'; vr.track.setAttribute('data-scrub', '1');
      var cw = Math.min(16000, Math.max(1, Math.round(W))); // cap-ok: canvas width limit (pixels, not text)
      var cv = el('canvas', { class: 'wb-wave', width: String(cw), height: '60' }); cv.style.width = W + 'px';
      vr.track.appendChild(cv);
      drawWave(cv, plan, total, W);
      head.appendChild(vr.row);
    }
    // scenes
    var sr = row('wb-tl-row--scenes', '🎬 Scenes'); sr.track.style.width = W + 'px'; sr.track.setAttribute('data-scrub', '1');
    tl.scenes.forEach(function (e, i) {
      var s = S.project.scenes[i];
      if (e.transitionMs) { var tr0 = el('span', { class: 'wb-tl-tr', title: 'Transition' }); tr0.style.left = Math.round(e.start * k) + 'px'; tr0.style.width = Math.max(2, Math.round(e.transitionMs * k)) + 'px'; sr.track.appendChild(tr0); }
      var b = el('button', { type: 'button', class: 'wb-tl-scene' + (e.id === S.sel.scene ? ' is-on' : ''), title: (s.title || 'Scene ' + (i + 1)) + ' · ' + fmtTime(e.end - e.start),
        text: (i + 1) + ' ' + (s.title || '') });
      b.style.left = Math.round(e.drawStart * k) + 'px'; b.style.width = Math.max(4, Math.round((e.end - e.drawStart) * k) - 2) + 'px';
      b.addEventListener('click', function () { selectScene(e.id, true); });
      sr.track.appendChild(b);
    });
    head.appendChild(sr.row);
    // element rows of the selected scene
    var pl = S.player.plan(), idx = sceneIndex(S.sel.scene), ps = pl.scenes[idx];
    if (ps && !ps.elements.length) { inner.appendChild(el('p', { class: 'wb-tl-empty', text: 'This scene has no elements yet — ＋ Add something, or pick a template.' })); }
    if (ps) {
      var words = wordsFor(ps.scene, ps).map(function (w) { return { t: ps.drawStart + w.startMs, w: w }; });
      ps.elements.forEach(function (te) {
        var orig = ps.scene.elements.filter(function (x) { return x.id === te.id; })[0] || te;
        var on = S.sel.els.indexOf(te.id) >= 0, locked = isLocked(te.id);
        var r = row('wb-tl-row--el' + (on ? ' is-on' : ''), (locked ? '🔒 ' : '') + labelOf(te), labelOf(te) + ' — click to select');
        r.row.firstChild.addEventListener('click', function (ev) { if (ev.shiftKey) { selectEls(S.sel.els.concat([te.id])); } else { selectEls([te.id]); } });
        r.track.style.width = W + 'px';
        var auto = orig.startMs == null && !orig.cue;
        var bar = el('div', { class: 'wb-tl-el' + (on ? ' is-on' : '') + (auto ? ' is-auto' : '') + (locked ? ' is-locked' : ''), tabindex: '0', role: 'button',
          title: labelOf(te) + ' — starts ' + fmtTime(te.startMs) + ' into the scene, draws ' + fmtTime(te.drawMs) + (orig.cue ? ' · cue "' + orig.cue + '"' : auto ? ' (automatic)' : '') + '\nDrag = start (snaps to words) · right edge = draw time · double-click = automatic' }, [
          orig.cue ? el('span', { class: 'wb-tl-cue', text: '🗣 ' + orig.cue }) : null,
          el('span', { class: 'wb-tl-el-label', text: labelOf(te) }), el('span', { class: 'wb-tl-grip', 'aria-hidden': 'true' })
        ]);
        if (orig.cue) { bar.classList.add('has-cue'); }
        bar.style.left = Math.round((ps.drawStart + te.startMs) * k) + 'px';
        bar.style.width = Math.max(10, Math.round(te.drawMs * k)) + 'px';
        r.track.appendChild(bar);
        var exitAt = te.exitMs != null ? te.exitMs : orig.exitMs;
        if (exitAt != null && isFinite(exitAt)) {
          var ex = el('div', { class: 'wb-tl-exit', title: 'Leaves at ' + fmtTime(exitAt) + ' (' + (orig.exitEffect || 'fade') + ') — drag to change' });
          ex.style.left = Math.round((ps.drawStart + exitAt) * k) + 'px'; ex.style.width = Math.max(8, Math.round(600 * k)) + 'px';
          r.track.appendChild(ex);
          ex.addEventListener('pointerdown', function (ev) { barDrag(ev, 'exit', te, orig, ps, k, words, ex); });
        }
        bar.addEventListener('dblclick', function () { if (locked) { return; } commit(function (d) { var f = findIn(d, ps.id, te.id).el; if (f) { f.startMs = null; f.drawMs = null; f.cue = null; } }); });
        bar.addEventListener('pointerdown', function (ev) {
          if (locked) { selectEls([te.id]); return; }
          var grip = ev.target && ev.target.classList && ev.target.classList.contains('wb-tl-grip');
          barDrag(ev, grip ? 'draw' : 'start', te, orig, ps, k, words, bar);
        });
        bar.addEventListener('keydown', function (ev) {
          if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
            ev.preventDefault();
            var dms = (ev.key === 'ArrowLeft' ? -1 : 1) * (ev.shiftKey ? 500 : 100);
            commit(function (d) { var f = findIn(d, ps.id, te.id).el; if (f) { f.startMs = Math.max(0, (f.startMs == null ? te.startMs : f.startMs) + dms); f.cue = null; } }, { key: 'nudge-time:' + te.id });
          }
        });
        inner.appendChild(r.row);
      });
    }
    inner.appendChild(el('div', { class: 'wb-tl-playhead', 'aria-hidden': 'true' }));
    onTime(S.player.time());
  }
  function drawWave(cv, plan, total, W) {
    var g = cv.getContext && cv.getContext('2d');
    if (!g) { return; }
    var cw = cv.width, kx = cw / Math.max(1, total), mid = 30;
    var css = getComputedStyle(document.body), accent = css.getPropertyValue('--sne-accent').trim() || '#e20074';
    g.clearRect(0, 0, cw, 60);
    g.fillStyle = accent;
    plan.forEach(function (a) {
      var px = Math.max(1, Math.round(a.buffer.duration * 1000 * kx)), x0 = Math.round(a.startMs * kx);
      var pk = EC.peaks(a.buffer.getChannelData(0), px);
      pk.forEach(function (p, i) { var y0 = mid + p[0] * 28, y1 = mid + p[1] * 28; g.fillRect(x0 + i, Math.min(y0, y1), 1, Math.max(1, Math.abs(y1 - y0))); });
    });
    if (S.music && S.music.buffer) {
      g.fillStyle = 'rgba(100,116,139,0.45)';
      var mb = S.music.buffer, len = mb.duration * 1000, pk2 = EC.peaks(mb.getChannelData(0), Math.max(1, Math.round(Math.min(len, total) * kx)));
      for (var x = 0; x < cw; x++) { var p = pk2[x % Math.max(1, pk2.length)]; if (p) { g.fillRect(x, mid - 2 + p[0] * 8, 1, Math.max(1, (p[1] - p[0]) * 8)); } }
    }
  }
  /** drag a timeline bar: start (snaps to word starts / other bars; a word = cue), draw (right edge) or exit */
  function barDrag(ev, what, te, orig, ps, k, words, node) {
    ev.preventDefault(); ev.stopPropagation();
    if (S.sel.els.indexOf(te.id) < 0 || S.sel.els.length !== 1) { selectEls([te.id], { keepInspector: false }); }
    var x0 = ev.clientX, moved = false, snapped = null, line = null;
    var others = [];
    ps.elements.forEach(function (o) { if (o.id !== te.id) { others.push(ps.drawStart + o.startMs, ps.drawStart + o.startMs + o.drawMs); } });
    var targets = words.map(function (w) { return w.t; }).concat(others).concat([ps.drawStart]);
    var base = what === 'exit' ? ps.drawStart + (te.exitMs != null ? te.exitMs : orig.exitMs) : what === 'draw' ? ps.drawStart + te.startMs + te.drawMs : ps.drawStart + te.startMs;
    var inner = $('wb-tl-inner'), result = base;
    function mv(e2) {
      var dms = (e2.clientX - x0) / k;
      if (Math.abs(e2.clientX - x0) > 2) { moved = true; }
      var at = Math.max(ps.drawStart, base + dms);
      snapped = null;
      if (S.tl.snap && !e2.altKey) { var s2 = EC.snapTime(at, targets, 6 / k); if (s2 !== at) { snapped = s2; at = s2; } }
      result = at;
      if (what === 'draw') { node.style.width = Math.max(10, Math.round(Math.max(50, at - ps.drawStart - te.startMs) * k)) + 'px'; }
      else { node.style.left = Math.round(at * k) + 'px'; }
      if (!line) { line = el('div', { class: 'wb-tl-snapline' }); inner.appendChild(line); }
      line.style.left = Math.round(GUT + at * k) + 'px'; line.hidden = snapped == null;
    }
    function up() {
      document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up);
      if (line) { line.remove(); }
      if (!moved) { return; }
      var rel = Math.round(result - ps.drawStart);
      commit(function (d) {
        var f = findIn(d, ps.id, te.id).el;
        if (!f) { return false; }
        if (what === 'draw') { f.drawMs = Math.max(50, Math.round(result - ps.drawStart - te.startMs)); if (f.startMs == null && !f.cue) { f.startMs = te.startMs; } return; }
        if (what === 'exit') { f.exitMs = Math.max(0, rel); return; }
        var w = snapped != null ? words.filter(function (x) { return Math.abs(x.t - snapped) < 1; })[0] : null;
        if (w && S.has.cue) { f.cue = w.w.word; f.startMs = null; }
        else { f.startMs = Math.max(0, rel); f.cue = null; }
        if (f.drawMs == null) { f.drawMs = te.drawMs; }
      });
      if (what === 'start') {
        var w2 = snapped != null ? words.filter(function (x) { return Math.abs(x.t - snapped) < 1; })[0] : null;
        if (w2) { status('🗣 Starts when "' + w2.w.word + '" is spoken'); }
      }
    }
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
  }
  function setCue(id, word) {
    var sid = S.sel.scene;
    var e = sceneEntry(sid), w = EC.cueTime(wordsFor(curScene(), e), word);
    commit(function (d) {
      var f = findIn(d, sid, id).el; if (!f) { return false; }
      if (S.has.cue) { f.cue = word || null; if (word) { f.startMs = null; } }
      else if (w) { f.startMs = w.startMs; }
    });
  }
  function labelOf(e) {
    if (e.kind === 'text') { return '✎ ' + (str(e.text).split('\n')[0] || 'text'); }
    if (e.kind === 'icon') { return '◎ ' + e.icon; }
    if (e.kind === 'shape') { return '▭ ' + e.shape; }
    return ({ svg: '✏ drawing', image: '🖼 picture', arrow: '➜ arrow', line: '／ line', highlight: '▬ highlight' })[e.kind] || e.kind;
  }
  function scrubAt(clientX) {
    var sc = $('wb-tl-scroll'), r = sc.getBoundingClientRect(), x = clientX - r.left + sc.scrollLeft - GUT;
    seek(Math.max(0, Math.min(S.player.duration(), x / tlScale())));
  }
  var peekTimer = null;
  function peek(ev) {
    var sc = $('wb-tl-scroll'), r = sc.getBoundingClientRect(), x = ev.clientX - r.left + sc.scrollLeft - GUT, img = $('wb-tl-peek');
    var t = x / tlScale();
    if (t < 0 || t > S.player.duration()) { img.hidden = true; return; }
    clearTimeout(peekTimer);
    peekTimer = setTimeout(function () {
      try { img.src = svgUrl(S.player.svgAt(t)); } catch (e) { return; }
      var tr = $('wb-timeline').getBoundingClientRect();
      img.style.left = Math.round(Math.max(4, Math.min(tr.width - 186, ev.clientX - tr.left - 90))) + 'px';
      img.style.top = '-' + Math.round(180 * board().h / board().w + 8) + 'px';
      img.hidden = false;
    }, 60);
  }
  function tlZoom(factor, clientX) {
    var sc = $('wb-tl-scroll'), r = sc.getBoundingClientRect(), px = (clientX != null ? clientX - r.left : sc.clientWidth / 2);
    var t = (px + sc.scrollLeft - GUT) / tlScale();
    S.tl.zoom = EC.clamp(S.tl.zoom * factor, 1, 400);
    renderTimeline();
    sc.scrollLeft = Math.max(0, GUT + t * tlScale() - px);
  }
  function tlZoomScene() {
    var e = sceneEntry(S.sel.scene), tl = S.player.timeline(), sc = $('wb-tl-scroll');
    if (!e) { return; }
    S.tl.zoom = EC.clamp(tl.total / Math.max(500, e.end - e.start) * 0.95, 1, 400);
    renderTimeline();
    sc.scrollLeft = Math.max(0, e.start * tlScale() - 10);
  }

  // ── inspector ──
  function renderTabs() {
    ['scene', 'element', 'project'].forEach(function (t) { var b = $('wb-tab-' + t); b.setAttribute('aria-selected', S.tab === t ? 'true' : 'false'); b.classList.toggle('is-active', S.tab === t); });
    $('wb-tab-element').textContent = S.sel.els.length > 1 ? 'Elements (' + S.sel.els.length + ')' : 'Element';
  }
  function field(label, control, hint) {
    var tag = /^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName) ? 'label' : 'div';
    return el(tag, { class: 'wb-field' }, [el('span', { text: label }), control, hint ? el('small', { class: 'wb-hint', text: hint }) : null]);
  }
  function section(title, kids, open) { return el('details', { class: 'wb-sec', open: open !== false }, [el('summary', { text: title }), el('div', { class: 'wb-form' }, kids)]); }
  function select(values, cur, onChange, labels) {
    var s = el('select', { class: 'sne-input' });
    values.forEach(function (v, i) { var o = el('option', { value: v, text: labels ? labels[i] : v }); if (String(v) === String(cur)) { o.selected = true; } s.appendChild(o); });
    s.addEventListener('change', function () { onChange(s.value); });
    return s;
  }
  function numInput(v, onInput, o) {
    o = o || {};
    var n = el('input', { class: 'sne-input', type: 'number', value: v == null ? '' : String(Math.round(v)), step: o.step || 1, min: o.min, max: o.max, placeholder: o.placeholder || '' });
    n.addEventListener('input', function () { onInput(n.value === '' ? null : Number(n.value)); });
    return n;
  }
  function range(v, min, max, step, onInput, fmt) {
    var r = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(v) });
    var out = el('output', { text: fmt ? fmt(v) : String(v) });
    r.addEventListener('input', function () { out.textContent = fmt ? fmt(Number(r.value)) : r.value; onInput(Number(r.value)); });
    return el('div', { class: 'wb-range' }, [r, out]);
  }
  function colorRow(cur, onPick) {
    var row2 = el('div', { class: 'wb-swatches' });
    (S.project.palette || []).forEach(function (c, i) {
      row2.appendChild(el('button', { type: 'button', class: 'wb-swatch' + (c === cur ? ' is-on' : ''), title: 'Palette colour ' + (i + 1) + ' (' + c + ')', 'aria-label': 'Colour ' + c, style: 'background:' + c, onclick: function () { onPick(c); } }));
    });
    var pick = el('input', { type: 'color', class: 'wb-color', value: /^#[0-9a-f]{6}$/i.test(str(cur)) ? cur : '#1f2937', title: 'Any colour' });
    pick.addEventListener('change', function () { onPick(pick.value); });
    row2.appendChild(pick);
    row2.appendChild(el('button', { type: 'button', class: 'sne-btn sne-btn--ghost sne-btn--sm', text: 'Ink', title: 'Use the board\'s ink colour', onclick: function () { onPick(null); } }));
    return row2;
  }
  function btn(text, onClick, o) { o = o || {}; return el('button', { type: 'button', class: 'sne-btn sne-btn--' + (o.variant || 'secondary') + ' sne-btn--sm', text: text, title: o.title || null, disabled: !!o.disabled, onclick: onClick }); }
  function renderInspector() {
    var p = $('wb-panel'); clear(p);
    if (S.tab === 'element') { p.appendChild(S.sel.els.length > 1 ? multiPanel(selEls()) : curEl() ? elementPanel(curScene(), curEl()) : blankElement()); return; }
    p.appendChild(S.tab === 'project' ? projectPanel() : scenePanel(curScene()));
  }
  function setScene(patch, key) { var id = S.sel.scene; commit(function (d) { var s = findIn(d, id).scene; if (s) { Object.assign(s, patch); } }, { key: key, keepInspector: !!key }); }
  function setEl(patch, key) {
    var sid = S.sel.scene, eid = S.sel.els[0];
    if (!eid) { return; }
    commit(function (d) {
      var e = findIn(d, sid, eid).el; if (!e) { return false; }
      if (e.x == null) { var l = laidEls(d, findIn(d, sid).scene).filter(function (x) { return x.id === eid; })[0]; if (l) { e.x = l.x; e.y = l.y; e.w = l.w; e.h = l.h; } }
      Object.assign(e, patch);
    }, { key: key, keepInspector: !!key });
  }
  function setEls(patch, key) {
    var patches = {}; S.sel.els.forEach(function (id) { patches[id] = patch; });
    patchEls(patches, { key: key, keepInspector: !!key });
  }

  function scenePanel(s) {
    var box = el('div', { class: 'wb-form' });
    if (!s) { return box; }
    var est = el('small', { class: 'wb-hint' });
    function updEst(t) {
      var ms = Wb.estimateNarrationMs(t, S.project.voice && S.project.voice.rate);
      var a = S.audio[s.id];
      est.textContent = wordCount(t) + ' words · about ' + fmtTime(ms) + ' to say' + (a && a.key === voiceKey({ narration: t }, S.project) ? ' · voice-over ' + fmtTime(a.ms) : '');
    }
    var title = el('input', { class: 'sne-input', type: 'text', value: s.title || '' });
    title.addEventListener('input', function () { setScene({ title: title.value }, 'scene-title:' + s.id); });
    var nar = el('textarea', { class: 'sne-input', rows: '5', placeholder: 'What is said while this scene is drawn' });
    nar.value = s.narration || '';
    nar.addEventListener('input', function () { updEst(nar.value); setScene({ narration: nar.value }, 'scene-nar:' + s.id); });
    updEst(s.narration || '');
    var voiceRow = el('div', { class: 'wb-actions' }, [
      btn('🔊 Voice this scene', function () { prepareVoice({ only: s.id, force: true }); }, { variant: 'ghost', title: 'Read this scene\'s narration aloud now (again) — the timeline then uses the real word times' }),
      btn('▶ Play scene', function () { var e = sceneEntry(s.id); if (e) { playFrom(e.start); } }, { variant: 'ghost' })
    ]);
    var kids = [field('Title', title), el('div', { class: 'wb-field' }, [el('span', { text: 'Narration' }), nar, est]), voiceRow];
    var row1 = [field('Transition in', select(Wb.TRANSITIONS, s.transition, function (v) { setScene({ transition: v }); }))];
    if (S.has.camera) {
      var cams = EC.listOr(Wb, 'CAMERAS', ['static', 'follow', 'zoom-in', 'pan']);
      row1.push(field('Camera', select(cams, s.camera || 'static', function (v) { setScene({ camera: v }); }, cams.map(function (c) { return ({ static: 'Static', follow: 'Follow the hand', 'zoom-in': 'Zoom in', pan: 'Pan' })[c] || c; }))));
    }
    kids.push(el('div', { class: 'wb-row' }, row1));
    kids.push(el('div', { class: 'wb-row' }, [
      field('Hold at end (ms)', numInput(s.holdMs, function (v) { setScene({ holdMs: v == null ? 1200 : v }, 'scene-hold:' + s.id); }, { min: 0, step: 100 })),
      field('Shortest (ms)', numInput(s.minMs, function (v) { setScene({ minMs: v == null ? 4000 : v }, 'scene-min:' + s.id); }, { min: 500, step: 500 })),
      field('Board', select([''].concat(Wb.BOARDS), s.bg || '', function (v) { setScene({ bg: v || null }); }, ['Project board'].concat(Wb.BOARDS)))
    ]));
    box.appendChild(section('Scene ' + (sceneIndex(s.id) + 1), kids));
    box.appendChild(section('✨ AI', [el('div', { class: 'wb-actions' }, [
      btn('✨ Sync visuals to narration', aiSyncCues, { title: 'Every element starts when the narration names it' }),
      btn('✨ Make it more visual', aiMoreVisual, { title: 'Adds characters, props, callouts or arrows in the free space' }),
      btn('✨ Improve narration…', function (ev) { improveMenu(ev.currentTarget, 'scene'); }),
      btn('✨ Change this scene…', aiEditScene, { title: 'Describe a change; you see what changes before it is applied' }),
      btn('✨ New visuals', aiVisuals, { variant: 'ghost', title: 'Replace the visuals with new ones from the narration (after you agree)' }),
      btn('🧹 Fix layout', fixLayout, { variant: 'ghost', title: 'Everything inside the board, overlaps pushed apart' }),
      btn('⏱ Auto-time', function () { commit(function (d) { var x = findIn(d, s.id).scene; x.elements.forEach(function (e) { e.startMs = null; e.drawMs = null; e.cue = null; }); }); }, { variant: 'ghost', title: 'Every element of this scene timed automatically (cues removed)' })
    ])]));
    var list = el('ul', { class: 'wb-el-list', 'aria-label': 'Elements of this scene' });
    s.elements.slice().sort(function (a, b) { return (a.z || 0) - (b.z || 0); }).forEach(function (e) {
      list.appendChild(el('li', {}, [el('button', { type: 'button', class: 'wb-el-row' + (S.sel.els.indexOf(e.id) >= 0 ? ' is-on' : ''), text: (isLocked(e.id) ? '🔒 ' : '') + labelOf(e) + (e.cue ? '  · 🗣 ' + e.cue : ''),
        onclick: function (ev) { if (ev.shiftKey) { selectEls(S.sel.els.concat([e.id])); } else { selectEls([e.id]); } } })]));
    });
    if (!s.elements.length) { list.appendChild(el('li', { class: 'wb-hint', text: 'Nothing on the board yet.' })); }
    box.appendChild(section('Elements (' + s.elements.length + ')', [list], true));
    return box;
  }
  function blankElement() {
    return el('div', { class: 'wb-blank' }, [el('span', { class: 'wb-blank-ico', text: '👆' }), el('strong', { text: 'Nothing selected' }),
      el('span', { text: 'Click something on the board (Shift+click or drag a box for several), or add something new.' }),
      el('div', { class: 'wb-actions' }, [btn('＋ Add…', function (ev) { addMenu(ev.currentTarget); }), btn('📚 Library', function () { setLeftTab('library'); }, { variant: 'ghost' }),
        btn('☐ Select all', selectAll, { variant: 'ghost', disabled: !curScene().elements.length })])]);
  }
  function multiPanel(list) {
    var box = el('div', { class: 'wb-form' });
    box.appendChild(el('div', { class: 'wb-panel-head' }, [el('strong', { text: list.length + ' elements selected' }), el('span', { class: 'sne-badge', text: 'multi' })]));
    box.appendChild(section('Arrange', [el('div', { class: 'wb-actions' }, [
      btn('⇤ Left', function () { align('left'); }, { variant: 'ghost' }), btn('⇹ Centre', function () { align('center'); }, { variant: 'ghost' }), btn('⇥ Right', function () { align('right'); }, { variant: 'ghost' }),
      btn('⤒ Top', function () { align('top'); }, { variant: 'ghost' }), btn('⇕ Middle', function () { align('middle'); }, { variant: 'ghost' }), btn('⤓ Bottom', function () { align('bottom'); }, { variant: 'ghost' }),
      btn('⋯ Distribute H', function () { distribute('h'); }, { variant: 'ghost', disabled: list.length < 3 }), btn('⋮ Distribute V', function () { distribute('v'); }, { variant: 'ghost', disabled: list.length < 3 }),
      btn('⛓ Group', groupSel), btn('Ungroup', ungroupSel, { variant: 'ghost' }), btn('🔒 Lock / unlock', toggleLock, { variant: 'ghost' }),
      btn('⧉ Duplicate', duplicateSel, { variant: 'ghost' }), btn('🗑 Delete', deleteSel, { variant: 'ghost' })
    ])]));
    box.appendChild(section('Style (all selected)', [
      field('Colour', colorRow(null, function (c) { setEls({ color: c }); })),
      el('div', { class: 'wb-row' }, [field('Effect', select(Wb.EFFECTS, list[0].effect, function (v) { setEls({ effect: v }); })),
        field('Opacity %', numInput(Math.round((list[0].opacity == null ? 1 : list[0].opacity) * 100), function (v) { setEls({ opacity: v == null ? 1 : v / 100 }, 'multi-op'); }, { min: 0, max: 100, step: 5 }))])
    ]));
    return box;
  }
  function elementPanel(s, e) {
    var box = el('div', { class: 'wb-form' }), locked = isLocked(e.id);
    box.appendChild(el('div', { class: 'wb-panel-head' }, [el('strong', { text: labelOf(e) }), el('span', { class: 'wb-actions' }, [el('span', { class: 'sne-badge', text: e.kind }),
      btn(locked ? '🔓 Unlock' : '🔒 Lock', toggleLock, { variant: 'ghost', title: 'Locked elements can\'t be moved, resized or deleted on the board' })])]));
    var content = [];
    if (e.kind === 'text') {
      var t = el('textarea', { class: 'sne-input', rows: '3' }); t.value = e.text || '';
      t.addEventListener('input', function () { setEl({ text: t.value }, 'el-text:' + e.id); });
      content.push(field('Text', t, 'Or double-click the text on the board'));
      content.push(el('div', { class: 'wb-row' }, [
        field('Size', numInput(e.size, function (v) { setEl({ size: v || 56 }, 'el-size:' + e.id); }, { min: 8, max: 400 })),
        field('Align', select(['left', 'center', 'right'], e.align, function (v) { setEl({ align: v }); }))
      ]));
    }
    if (e.kind === 'icon') {
      content.push(field('Icon', el('div', { class: 'wb-actions' }, [el('code', { text: e.icon || '—' }), btn('Change…', function () { openIconPicker(e.id); }), btn('✨ Suggest', function () { aiSuggestIcon(e.id); }, { variant: 'ghost' })])));
    }
    if (e.kind === 'shape') {
      content.push(field('Shape', select(Wb.SHAPES, e.shape, function (v) { setEl({ shape: v }); })));
      content.push(field('Fill', colorRowFill(e)));
      if (S.has.fillStyle) {
        var fs = EC.listOr(Wb, 'FILL_STYLES', ['solid', 'hatch', 'cross-hatch', 'scribble', 'none']);
        content.push(field('Fill style', select(fs, e.fillStyle || 'solid', function (v) { setEl({ fillStyle: v }); })));
      }
    }
    if (e.kind === 'svg') { content.push(el('div', { class: 'wb-actions' }, [btn('✨ Draw it again…', function () { aiDrawElement(e.id); }, { title: 'Describe the doodle; the AI draws new line art' })])); }
    if (e.kind === 'image') { content.push(el('div', { class: 'wb-actions' }, [btn('🖼 Replace picture…', function () { pickImage(e.id); })])); }
    if (content.length) { box.appendChild(section('Content', content)); }
    var look = [field('Colour', colorRow(e.color, function (c) { setEl({ color: c }); }))];
    if (e.kind !== 'text' && e.kind !== 'image') { look.push(field('Line width', numInput(e.stroke, function (v) { setEl({ stroke: v || 6 }, 'el-stroke:' + e.id); }, { min: 0.5, max: 400, step: 0.5 }))); }
    if (e.kind === 'svg' || e.kind === 'shape') {
      var cz = el('input', { type: 'checkbox', checked: !!e.colorize });
      cz.addEventListener('change', function () { setEl({ colorize: cz.checked }); });
      look.push(el('label', { class: 'wb-check', title: 'After the outline the hand colours it in with marker streaks (the fill colour, else a light accent)' }, [cz, ' 🖍 Colour it in']));
    }
    if (e.kind !== 'image' && e.kind !== 'highlight') {
      var sd = el('input', { type: 'checkbox', checked: !!e.shadow });
      sd.addEventListener('change', function () { setEl({ shadow: sd.checked }); });
      look.push(el('label', { class: 'wb-check', title: 'A soft drop shadow (not shown on dark boards)' }, [sd, ' ▫ Soft shadow']));
    }
    if (S.has.sketch) { look.push(field('Sketchiness (this element)', range(e.sketch == null ? (S.project.style && S.project.style.sketch != null ? S.project.style.sketch : 0.5) : e.sketch, 0, 1, 0.05, function (v) { setEl({ sketch: v }, 'el-sk:' + e.id); }, function (v) { return Math.round(v * 100) + '%'; }))); }
    look.push(el('div', { class: 'wb-row' }, [
      field('Draw effect', select(Wb.EFFECTS, e.effect, function (v) { setEl({ effect: v }); })),
      field('Opacity %', numInput(Math.round((e.opacity == null ? 1 : e.opacity) * 100), function (v) { setEl({ opacity: v == null ? 1 : v / 100 }, 'el-op:' + e.id); }, { min: 0, max: 100, step: 5 }))
    ]));
    box.appendChild(section('Look', look));
    // timing
    var tim = [], words = [], seen = {};
    EC.wordsOf(s.narration).forEach(function (w) { var f = EC.foldWord(w.word); if (!seen[f]) { seen[f] = 1; words.push(w.word); } });
    if (words.length) {
      tim.push(field('Starts on the word', select([''].concat(words), e.cue || '', function (v) { setCue(e.id, v); }, ['— none (timed by order) —'].concat(words.map(function (w) { return '🗣 ' + w; }))),
        'Or drag its bar onto a word in the timeline'));
    } else { tim.push(el('p', { class: 'wb-hint', text: 'Write a narration for this scene to start elements on its words.' })); }
    var auto = el('input', { type: 'checkbox', checked: e.startMs == null });
    auto.addEventListener('change', function () {
      if (auto.checked) { setEl({ startMs: null, drawMs: null }); } else {
        var pl = S.player.plan().scenes[sceneIndex(s.id)], te = pl && pl.elements.filter(function (x) { return x.id === e.id; })[0];
        setEl({ startMs: te ? te.startMs : 0, drawMs: te ? te.drawMs : 1000, cue: null });
      }
    });
    tim.push(el('label', { class: 'wb-check' }, [auto, ' Automatic start / draw time']));
    if (e.startMs != null) {
      tim.push(el('div', { class: 'wb-row' }, [
        field('Starts at (ms)', numInput(e.startMs, function (v) { setEl({ startMs: v == null ? 0 : v, cue: null }, 'el-start:' + e.id); }, { min: 0, step: 100 })),
        field('Draws for (ms)', numInput(e.drawMs, function (v) { setEl({ drawMs: v == null ? 1000 : v }, 'el-draw:' + e.id); }, { min: 50, step: 100 }))
      ]));
    }
    if (S.has.exit) {
      var exits = EC.listOr(Wb, 'EXIT_EFFECTS', ['fade', 'erase', 'pop', 'slide']);
      tim.push(el('div', { class: 'wb-row' }, [
        field('Leaves at (ms)', numInput(e.exitMs, function (v) { setEl({ exitMs: v }, 'el-exit:' + e.id); }, { min: 0, step: 100, placeholder: 'stays' })),
        field('Leave effect', select(exits, e.exitEffect || exits[0], function (v) { setEl({ exitEffect: v }); }))
      ]));
    }
    if (S.has.focus) {
      var fc = el('input', { type: 'checkbox', checked: !!e.focus });
      fc.addEventListener('change', function () { setEl({ focus: fc.checked }); });
      tim.push(el('label', { class: 'wb-check', title: 'With a moving camera, it zooms to this element while it is drawn' }, [fc, ' 🎥 Camera focus']));
    }
    box.appendChild(section('Timing', tim));
    box.appendChild(section('Position', [
      el('div', { class: 'wb-row' }, [field('X', numInput(e.x, function (v) { setEl({ x: v }, 'el-x:' + e.id); })), field('Y', numInput(e.y, function (v) { setEl({ y: v }, 'el-y:' + e.id); })),
        field('Rotate°', numInput(e.rotate, function (v) { setEl({ rotate: v || 0 }, 'el-r:' + e.id); }, { min: -360, max: 360 }))]),
      el('div', { class: 'wb-row' }, [field('Width', numInput(e.w, function (v) { setEl({ w: v }, 'el-w:' + e.id); }, { min: 4 })), field('Height', numInput(e.h, function (v) { setEl({ h: v }, 'el-h:' + e.id); }, { min: 4 }))])
    ], false));
    box.appendChild(el('div', { class: 'wb-actions' }, [
      btn('⧉ Duplicate', duplicateSel, { variant: 'ghost' }),
      btn('⬆ Forward', function () { zOrderSel(1); }, { variant: 'ghost', title: 'Draw later / in front' }),
      btn('⬇ Back', function () { zOrderSel(-1); }, { variant: 'ghost', title: 'Draw earlier / behind' }),
      btn('🗑 Delete', deleteSel, { variant: 'ghost', title: 'Delete (Del)', disabled: locked })
    ]));
    return box;
  }
  function colorRowFill(e) {
    var r = el('div', { class: 'wb-swatches' });
    r.appendChild(el('button', { type: 'button', class: 'sne-btn sne-btn--ghost sne-btn--sm', text: 'None', onclick: function () { setEl({ fill: 'none' }); } }));
    (S.project.palette || []).forEach(function (c) { r.appendChild(el('button', { type: 'button', class: 'wb-swatch' + (e.fill === c ? ' is-on' : ''), 'aria-label': 'Fill ' + c, title: 'Fill ' + c, style: 'background:' + c, onclick: function () { setEl({ fill: c }); } })); });
    return r;
  }
  function handPreview(hand) {
    try {
      var p = Wb.normalize(Object.assign({}, S.project, { size: 'hd', hand: hand, scenes: [{ minMs: 500, holdMs: 0, elements: [
        { id: 'hp1', kind: 'text', text: 'Hello!', x: 300, y: 380, w: 1300, h: 300, size: 220, align: 'center', effect: 'write', startMs: 0, drawMs: 1000 }] }] }));
      return svgUrl(Eng.frameSvg(p, 300 + 520, { width: 320, height: 180 }));
    } catch (e) { return ''; }
  }
  function projectPanel() {
    var p = S.project, box = el('div', { class: 'wb-form' });
    function set(patch, key) { commit(function (d) { Object.assign(d, patch); }, { key: key, keepInspector: !!key }); }
    // look
    var look = [el('div', { class: 'wb-row' }, [
      field('Size', select(Object.keys(Wb.SIZES), p.size, function (v) { set({ size: v }); }, Object.keys(Wb.SIZES).map(function (k) { return k + ' (' + Wb.SIZES[k].w + ' × ' + Wb.SIZES[k].h + ')'; }))),
      field('Board', select(Wb.BOARDS, p.board, function (v) { set({ board: v }); }))
    ])];
    if (S.has.canvas) {
      look.push(field('Canvas', select(['scenes', 'board'], p.canvas || 'scenes', function (v) { set({ canvas: v }); }, ['Scenes (one after another)', 'One continuous board (the camera moves)'])));
    }
    var fonts = EC.listOr(Wb, 'FONT_KEYS', ['hand', 'sans', 'serif']);
    look.push(field('Font', select(fonts, p.font, function (v) { set({ font: v }); }, fonts.map(fontLabel))));
    var presets = el('div', { class: 'wb-presets' }), cur = EC.paletteMatch(p.palette);
    EC.PALETTES.forEach(function (pp) {
      var dots = el('span', { class: 'wb-preset-dots' }); pp.colors.forEach(function (c) { var i = el('i'); i.style.background = c; dots.appendChild(i); });
      presets.appendChild(el('button', { type: 'button', class: 'wb-preset' + (cur === pp.id ? ' is-on' : ''), title: pp.name + (pp.board ? ' (also sets the ' + pp.board + ' board)' : ''), onclick: function () {
        var patch = { palette: pp.colors.slice() }; if (pp.board) { patch.board = pp.board; } if (pp.hand) { patch.hand = pp.hand; }
        set(patch);
      } }, [el('span', { text: pp.name }), dots]));
    });
    look.push(field('Palette presets', presets));
    var pal = el('div', { class: 'wb-swatches' });
    p.palette.forEach(function (c, i) {
      var inp = el('input', { type: 'color', class: 'wb-color', value: c, title: 'Palette colour ' + (i + 1) });
      inp.addEventListener('change', function () { var np = p.palette.slice(); np[i] = inp.value; set({ palette: np }); });
      pal.appendChild(inp);
    });
    look.push(field('Palette', pal));
    box.appendChild(section('Look', look));
    // hand + sketch
    var handImg = el('img', { class: 'wb-hand-prev', alt: 'Preview of the drawing hand', src: handPreview(p.hand) });
    var hands = EC.listOr(Wb, 'HANDS', ['marker', 'pen', 'chalk', 'none']);
    var hk = [field('Hand', select(hands, p.hand, function (v) { handImg.src = handPreview(v); set({ hand: v }); }, hands.map(function (h) { return h.charAt(0).toUpperCase() + h.slice(1); }))), handImg];
    if (S.has.handScaleOn === 'project') { hk.push(field('Hand size', range(p.handScale == null ? 1 : p.handScale, 0.5, 2, 0.05, function (v) { set({ handScale: v }, 'proj-hs'); }, function (v) { return Math.round(v * 100) + '%'; }))); }
    if (S.has.style) {
      var st = p.style || {};
      hk.push(field('Sketchiness', range(st.sketch == null ? 0.5 : st.sketch, 0, 1, 0.05, function (v) { set({ style: Object.assign({}, st, { sketch: v }) }, 'proj-sk'); }, function (v) { return Math.round(v * 100) + '%'; }), 'How wobbly and hand-made the lines look (0 = clean)'));
      var tex = EC.listOr(Wb, 'TEXTURES', ['marker', 'pen', 'chalk', 'clean']);
      hk.push(field('Texture', select(tex, st.texture || 'marker', function (v) { set({ style: Object.assign({}, st, { texture: v }) }); })));
    }
    box.appendChild(section('Hand & drawing style', hk));
    // playback
    box.appendChild(section('Playback', [el('div', { class: 'wb-row' }, [
      field('Speed', select(['0.5', '0.75', '1', '1.25', '1.5', '2'], String(p.speed), function (v) { set({ speed: Number(v) }); }, ['0.5×', '0.75×', '1×', '1.25×', '1.5×', '2×'])),
      field('Frames / s (export)', select(['24', '30', '60'], String(p.fps), function (v) { set({ fps: Number(v) }); }))
    ])], false));
    // captions
    if (S.has.captions) {
      var cap = p.captions || {}, con = el('input', { type: 'checkbox', checked: !!cap.on });
      con.addEventListener('change', function () { set({ captions: Object.assign({}, cap, { on: con.checked }) }); });
      var styles = EC.listOr(Wb, 'CAPTION_STYLES', ['bar', 'subtitle', 'karaoke']);
      box.appendChild(section('Captions', [el('label', { class: 'wb-check' }, [con, ' 💬 Show captions of the narration']),
        field('Style', select(styles, cap.style || styles[0], function (v) { set({ captions: Object.assign({}, cap, { style: v }) }); }, styles.map(function (x) { return ({ bar: 'Bar at the bottom', subtitle: 'Subtitle', karaoke: 'Karaoke (word by word)' })[x] || x; }))),
        el('div', { class: 'wb-actions' }, [btn('⬇ SRT', function () { exportCaptions('srt'); }, { variant: 'ghost' }), btn('⬇ VTT', function () { exportCaptions('vtt'); }, { variant: 'ghost' })])], false));
    } else {
      box.appendChild(section('Captions', [el('p', { class: 'wb-hint', text: 'Caption files of the narration:' }),
        el('div', { class: 'wb-actions' }, [btn('⬇ SRT', function () { exportCaptions('srt'); }, { variant: 'ghost' }), btn('⬇ VTT', function () { exportCaptions('vtt'); }, { variant: 'ghost' })])], false));
    }
    // voice
    var v = p.voice || {};
    var on = el('input', { type: 'checkbox', checked: !!v.on });
    on.addEventListener('change', function () { set({ voice: Object.assign({}, v, { on: on.checked }) }); if (on.checked) { prepareVoice(); } else { S.audio = {}; refresh(); } });
    var lang = el('input', { class: 'sne-input', type: 'text', value: v.lang || 'en', placeholder: 'en, de, mr …' });
    lang.addEventListener('change', function () { set({ voice: Object.assign({}, v, { lang: lang.value.trim() || 'en' }) }); });
    box.appendChild(section('Voice-over', [el('label', { class: 'wb-check' }, [on, ' 🔊 Read the narration aloud']),
      el('div', { class: 'wb-row' }, [field('Language', lang),
        field('Speed', select(['0.75', '0.9', '1', '1.1', '1.25', '1.5'], String(v.rate || 1), function (r) { set({ voice: Object.assign({}, v, { rate: Number(r) }) }); }, ['0.75×', '0.9×', '1×', '1.1×', '1.25×', '1.5×']))]),
      el('p', { id: 'wb-voice-status', class: 'wb-hint', text: voiceStatus() }),
      el('div', { class: 'wb-actions' }, [btn('🔊 Prepare voice-over', function () { prepareVoice(); }, { title: 'Read every scene\'s narration with the voice of Options → Read aloud (your AI provider\'s speech or an on-device voice)' }),
        btn('↻ All again', function () { prepareVoice({ force: true }); }, { variant: 'ghost' })])], !!v.on));
    // music
    var mu = p.music;
    var vol = range(mu && mu.volume != null ? mu.volume : 0.3, 0, 1, 0.05, function (x) { if (p.music) { set({ music: Object.assign({}, p.music, { volume: x }) }, 'music-vol'); } }, function (x) { return Math.round(x * 100) + '%'; });
    box.appendChild(section('Background music', [
      el('p', { class: 'wb-hint', text: mu ? '🎵 ' + (mu.name || 'music') + ' — quieter while the voice speaks; mixed into the video.' : 'An audio file from this computer, quieter while the voice speaks.' }),
      mu ? field('Volume', vol) : null,
      el('div', { class: 'wb-actions' }, [btn(mu ? '🎵 Replace…' : '🎵 Add music…', pickMusic), mu ? btn('Remove', function () { set({ music: null }); S.music = null; }, { variant: 'ghost' }) : null])
    ], !!mu));
    if (root.SNEWhiteboardBrand && root.SNEWhiteboardBrand.panel) { box.appendChild(section('🎨 Brand', [root.SNEWhiteboardBrand.panel(root.WhiteboardApp)], root.SNEWhiteboardBrand.wantOpen === true)); }
    var stt = Wb.stats(p, { narrationMs: narrationMap(S.audio) });
    box.appendChild(section('About', [el('dl', { class: 'wb-kv' }, [el('dt', { text: 'Scenes' }), el('dd', { text: String(stt.scenes) }), el('dt', { text: 'Elements' }), el('dd', { text: String(stt.elements) }),
      el('dt', { text: 'Words' }), el('dd', { text: String(stt.words) }), el('dt', { text: 'Length' }), el('dd', { text: fmtTime(stt.duration) })])], false));
    return box;
  }

  // ── adding elements ──
  function addElement(kind, extra) {
    var sid = curScene().id, e = newElement(kind, S.project, extra);
    commit(function (d) { var s = findIn(d, sid).scene; e.z = s.elements.reduce(function (m, x) { return Math.max(m, x.z || 0); }, 0) + 1; s.elements.push(e); });
    selectEls([e.id]);
    var tl = S.player.timeline(), en = tl.scenes.filter(function (x) { return x.id === sid; })[0];
    if (en && S.player.time() < en.end - 2) { seek(en.end - 1); }
    return e.id;
  }
  function addMenu(anchor) {
    var noLib = !Lib();
    menu(anchor, [
      ['✎ Text', function () { addElement('text', { effect: 'fade', text: 'Your text' }); }],
      ['✍ Handwriting', function () { addElement('text', { effect: 'write', text: 'Written by hand', size: 72 }); }],
      ['◎ Icon…', function () { openIconPicker(null); }],
      ['🧑 Character…', function () { S.libKind = 'character'; setLeftTab('library'); }, null, noLib],
      ['📦 Prop…', function () { S.libKind = 'prop'; setLeftTab('library'); }, null, noLib],
      ['💬 Callout…', function () { if (noLib) { addElement('shape', { shape: 'bubble', w: 420, h: 260 }); } else { S.libKind = 'callout'; setLeftTab('library'); } }],
      ['➜ Arrow', function () { if (noLib) { addElement('arrow'); } else { addElement('arrow'); } }],
      ['▭ Shape', function () { addElement('shape'); }],
      ['／ Line', function () { addElement('line'); }],
      ['▬ Highlight', function () { addElement('highlight'); }],
      ['🖼 Picture…', function () { pickImage(null); }],
      null,
      ['✨ Doodle…', function () { aiDrawElement(null); }],
      ['📚 Library…', function () { setLeftTab('library'); }],
      ['🧩 Template…', function () { setLeftTab('templates'); }]
    ]);
  }
  function addScene(dup) {
    var i = sceneIndex(S.sel.scene), nid = uid('s');
    commit(function (d, m) {
      var src = d.scenes[i];
      var s = dup && src ? JSON.parse(JSON.stringify(src)) : { title: 'Scene ' + (d.scenes.length + 1), narration: '', elements: [], transition: 'wipe' };
      s.id = nid;
      if (dup) { s.elements.forEach(function (e) { var old = e.id; e.id = uid('e'); if (m.locked[old]) { m.locked[e.id] = true; } }); s.title = (s.title || 'Scene') + ' (copy)'; }
      d.scenes.splice(i + 1, 0, s);
    });
    selectScene(nid, true);
  }
  function deleteScene() {
    if (S.project.scenes.length <= 1) { toast('A project needs at least one scene.', 'warning'); return; }
    var i = sceneIndex(S.sel.scene), id = S.sel.scene;
    confirmBox('Delete scene ' + (i + 1) + ' "' + (curScene().title || '') + '"? (Ctrl+Z brings it back)', { title: 'Delete scene', danger: true, okLabel: 'Delete' }).then(function (ok) {
      if (!ok) { return; }
      commit(function (d) { d.scenes = d.scenes.filter(function (s) { return s.id !== id; }); });
      var n = S.project.scenes[Math.min(i, S.project.scenes.length - 1)];
      selectScene(n.id, true);
    });
  }
  function readDataUrl(file) { return new Promise(function (resolve, reject) { var r = new FileReader(); r.onload = function () { resolve(String(r.result)); }; r.onerror = function () { reject(r.error); }; r.readAsDataURL(file); }); }
  function imageSize(src) { return new Promise(function (resolve) { var im = new Image(); im.onload = function () { resolve({ w: im.naturalWidth, h: im.naturalHeight }); }; im.onerror = function () { resolve(null); }; im.src = src; }); }
  function pickImage(replaceId) {
    var inp = $('wb-file-image');
    inp.value = '';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) { return; }
      readDataUrl(f).then(function (src) {
        return imageSize(src).then(function (sz) {
          if (replaceId) { setEl({ src: src }); return; }
          var B = board(), w = 640, h = sz && sz.w ? Math.round(640 * sz.h / sz.w) : 420;
          if (h > B.h * 0.7) { w = Math.round(w * B.h * 0.7 / h); h = Math.round(B.h * 0.7); }
          addElement('image', { src: src, w: w, h: h, x: Math.round((B.w - w) / 2), y: Math.round((B.h - h) / 2), color: null });
        });
      }, function (e) { toast('The picture could not be read: ' + e.message, 'danger'); });
    };
    inp.click();
  }
  function fixLayout() {
    var patches = EC.fixLayout(laidEls().filter(function (e) { return !isLocked(e.id); }), board());
    var n = Object.keys(patches).length;
    if (!n) { toast('🧹 The layout is fine: everything is inside the board and nothing overlaps.', 'success'); return; }
    patchEls(patches);
    toast('🧹 Moved ' + n + ' element' + (n === 1 ? '' : 's') + ' so nothing overlaps and everything is inside the board (Ctrl+Z to undo).', 'success');
  }

  // ── icon picker ──
  function openIconPicker(replaceId, suggested) {
    S.iconTarget = replaceId || null;
    var dlg = $('wb-icon-dlg'), q = $('wb-icon-q');
    q.value = '';
    S.iconSugg = suggested || null;
    renderIcons('');
    showModal(dlg);
    setTimeout(function () { q.focus(); }, 30);
  }
  function renderIcons(query) {
    var grid = $('wb-icon-grid'); clear(grid);
    var P = root.SNEPresenterIcons, D = root.SNELucide;
    if (!P || !D) { grid.appendChild(el('p', { class: 'wb-hint', text: 'The icon set is not loaded.' })); return; }
    var names = query ? P.search(D, query, 240) : (AI ? AI.iconCandidates(D) : P.search(D, '', 240));
    if (!query && S.iconSugg && S.iconSugg.length) { names = S.iconSugg.concat(names.filter(function (n) { return S.iconSugg.indexOf(n) < 0; })); }
    names.forEach(function (n) {
      var sugg = !query && S.iconSugg && S.iconSugg.indexOf(n) >= 0;
      grid.appendChild(el('button', { type: 'button', class: 'wb-icon' + (sugg ? ' is-sugg' : ''), role: 'option', title: n + (sugg ? ' (✨ suggested)' : ''), 'aria-label': n, onclick: function () { pickIcon(n); } }, [el('img', { src: iconUrl(n), alt: '' }), el('span', { text: (sugg ? '✨ ' : '') + n })]));
    });
    if (!names.length) { grid.appendChild(el('p', { class: 'wb-hint', text: 'No icon matches.' })); }
  }
  function pickIcon(name) {
    closeModal($('wb-icon-dlg'));
    if (S.iconTarget) { setEl({ icon: name }); }
    else if (S.dropAt) { var at = S.dropAt; S.dropAt = null; addElement('icon', centreAt(newElement('icon', S.project, { icon: name, w: 220, h: 220 }), at[0], at[1], board())); }
    else { addElement('icon', { icon: name }); }
  }

  // ── voice-over + music ──
  function audioCtx() { if (!S.actx) { var AC = root.AudioContext || root.webkitAudioContext; S.actx = AC ? new AC() : null; } return S.actx; }
  function speedUp(buffer, rate) {
    if (!rate || rate === 1 || typeof OfflineAudioContext === 'undefined') { return Promise.resolve(buffer); }
    var len = Math.ceil(buffer.length / rate), oc = new OfflineAudioContext(buffer.numberOfChannels, len, buffer.sampleRate);
    var s = oc.createBufferSource(); s.buffer = buffer; s.playbackRate.value = rate; s.connect(oc.destination); s.start(0);
    return oc.startRendering();
  }
  function synth(text, lang) {
    var T = root.SNETTS;
    if (!T || !T.synthesize) { return Promise.reject(new Error('Read aloud (shared/tts-core.js) is not loaded.')); }
    return T.synthesize(text, { lang: lang }).catch(function (e) {
      if (e && e.needsConsent) {
        return confirmBox('The narration is sent to your AI provider to be spoken. Allow it?', { title: '🔊 Voice-over', okLabel: 'Allow' }).then(function (ok) {
          if (!ok) { throw new Error('Voice-over needs your OK to send the narration.'); }
          return T.consent(e.needsConsent).then(function () { return T.synthesize(text, { lang: lang }); });
        });
      }
      throw e;
    });
  }
  function voiceStatus() {
    var n = Object.keys(S.audio).length, want = S.project.scenes.filter(function (s) { return str(s.narration).trim(); }).length;
    if (!(S.project.voice && S.project.voice.on)) { return 'Voice-over is off: the timing uses an estimate of the speaking time.'; }
    return n ? n + ' of ' + want + ' scenes have a voice-over · the timeline uses its real word times.' : 'No voice-over prepared yet.';
  }
  /** o {only: sceneId, force} */
  function prepareVoice(o) {
    o = o || {};
    var p = S.project, lang = (p.voice && p.voice.lang) || 'en', rate = (p.voice && p.voice.rate) || 1;
    var ctx = audioCtx();
    if (!ctx) { toast('This browser has no audio support here.', 'danger'); return Promise.resolve(); }
    if (o.only && !(p.voice && p.voice.on)) { commit(function (d) { d.voice = Object.assign({}, d.voice, { on: true }); }, { keepInspector: true }); p = S.project; }
    var todo = p.scenes.filter(function (s) {
      if (o.only && s.id !== o.only) { return false; }
      return str(s.narration).trim() && (o.force || !(S.audio[s.id] && S.audio[s.id].key === voiceKey(s, p)));
    });
    Object.keys(S.audio).forEach(function (k) { if (sceneIndex(k) < 0) { delete S.audio[k]; } });
    if (!todo.length) { refresh(); toast(o.only ? 'This scene has no narration to read.' : 'The voice-over is ready.', o.only ? 'warning' : 'success'); return Promise.resolve(); }
    var stop = progress('🔊 Preparing the voice-over…'), done = 0, failed = null;
    return todo.reduce(function (pr, s) {
      return pr.then(function () {
        if (stop.stopped()) { return; }
        stop.set('Scene ' + (sceneIndex(s.id) + 1) + ' of ' + p.scenes.length, done / todo.length);
        return synth(s.narration, lang).then(function (r) { return r.blob.arrayBuffer(); })
          .then(function (ab) { return ctx.decodeAudioData(ab); })
          .then(function (buf) { return speedUp(buf, rate); })
          .then(function (buf) {
            var ms = Math.round(buf.duration * 1000);
            S.audio[s.id] = { key: voiceKey(s, p), buffer: buf, ms: ms, words: EC.wordTimes(Wb, s.narration, { durationMs: Math.max(200, ms - 150), rate: rate }) };
            done++;
          })
          .catch(function (e) { failed = e; throw e; });
      });
    }, Promise.resolve()).catch(function () { /* reported below */ }).then(function () {
      stop.close();
      S.mix = null;
      refresh();
      if (failed) {
        var T = root.SNETTS, msg = failed.message || String(failed);
        if (/no voice|Saving audio needs/i.test(msg) && T && T.noVoiceMessage) { msg = msg + ' ' + T.noVoiceMessage(lang, {}); }
        toast('Voice-over: ' + msg + ' The video stays silent for the other scenes.', 'warning');
      } else if (!stop.stopped()) { toast('🔊 The voice-over is ready (' + done + ' scene' + (done === 1 ? '' : 's') + ') — the timeline now shows its real word times.', 'success'); }
    });
  }
  function pickMusic() {
    var inp = $('wb-file-music');
    inp.value = '';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) { return; }
      readDataUrl(f).then(function (src) {
        if (!/^data:audio\//i.test(src)) { throw new Error('That is not an audio file.'); }
        commit(function (d) { d.music = { src: src, name: f.name, volume: (d.music && d.music.volume != null) ? d.music.volume : 0.3 }; });
        return loadMusic().then(function () { toast('🎵 "' + f.name + '" added — quieter while the voice speaks.', 'success'); renderTimeline(); });
      }).catch(function (e) { toast('The music could not be read: ' + (e && e.message || e), 'danger'); });
    };
    inp.click();
  }
  function loadMusic() {
    var m = S.project.music;
    if (!m || !m.src) { S.music = null; return Promise.resolve(null); }
    if (S.music && S.music.src === m.src) { return Promise.resolve(S.music.buffer); }
    var ctx = audioCtx();
    if (!ctx) { return Promise.resolve(null); }
    return fetch(m.src).then(function (r) { return r.arrayBuffer(); }).then(function (ab) { return ctx.decodeAudioData(ab); })
      .then(function (buf) { S.music = { src: m.src, buffer: buf }; return buf; }, function () { S.music = null; return null; });
  }
  /** voice-over + ducked music in one AudioBuffer (preview and export); null when there is no sound */
  function buildMix() {
    var voiceOn = S.project.voice && S.project.voice.on, tl = S.player.timeline();
    return loadMusic().then(function (music) {
      var plan = voiceOn ? audioPlan(tl, S.audio) : [];
      if (!plan.length && !music) { return null; }
      if (typeof OfflineAudioContext === 'undefined') { return null; }
      var key = tl.total + '|' + plan.map(function (a) { return a.sceneId + '@' + a.startMs + ':' + (S.audio[a.sceneId] && S.audio[a.sceneId].key); }).join(',') + '|' + (music ? S.project.music.src.length + ':' + S.project.music.volume : '');
      if (S.mix && S.mixKey === key) { return S.mix; }
      var sr = 44100, len = Math.max(1, Math.ceil((tl.total / 1000 + 0.3) * sr)), oc = new OfflineAudioContext(2, len, sr);
      plan.forEach(function (a) { var s = oc.createBufferSource(); s.buffer = a.buffer; s.connect(oc.destination); s.start(a.startMs / 1000); });
      if (music) {
        var src = oc.createBufferSource(), g = oc.createGain(), vol = S.project.music.volume == null ? 0.3 : S.project.music.volume;
        src.buffer = music; src.loop = true; src.connect(g); g.connect(oc.destination);
        var steps = EC.duckSteps(plan.map(function (a) { return { startMs: a.startMs, ms: a.buffer.duration * 1000 }; }), tl.total, vol, vol * 0.3).sort(function (a, b) { return a.t - b.t; });
        g.gain.setValueAtTime(steps[0].g, 0);
        steps.forEach(function (s) { g.gain.linearRampToValueAtTime(s.g, Math.max(0, s.t) / 1000); });
        var endT = tl.total / 1000;
        g.gain.setValueAtTime(vol, Math.max(0, endT - 1)); g.gain.linearRampToValueAtTime(0, endT + 0.2);
        src.start(0);
      }
      return oc.startRendering().then(function (buf) { S.mix = buf; S.mixKey = key; return buf; });
    });
  }
  function startAudio(fromMs) {
    stopAudio();
    var ctx = audioCtx();
    if (!ctx) { return; }
    if (ctx.state === 'suspended' && ctx.resume) { ctx.resume(); }
    var token = S.audioToken = (S.audioToken || 0) + 1;
    buildMix().then(function (buf) {
      if (!buf || token !== S.audioToken || !S.player.isPlaying()) { return; }
      var at = S.player.time();
      var src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
      try { src.start(ctx.currentTime, Math.max(0, at) / 1000); S.sources.push(src); } catch (e) { /* not playable */ }
    }, function () { /* silent */ });
    void fromMs;
  }
  function stopAudio() { S.audioToken = (S.audioToken || 0) + 1; S.sources.forEach(function (s) { try { s.stop(); } catch (e) { /* stopped */ } }); S.sources = []; }

  // ── progress dialog (with an ETA) ──
  function progress(title) {
    var dlg = $('wb-progress-dlg'), stopped = false, ctl = root.AbortController ? new AbortController() : null, t0 = Date.now();
    $('wb-progress-title').textContent = title; $('wb-progress-text').textContent = ''; $('wb-progress-bar').value = 0; $('wb-progress-eta').textContent = '';
    $('wb-progress-stop').onclick = function () { stopped = true; if (ctl) { ctl.abort(); } $('wb-progress-text').textContent = 'Stopping…'; };
    showModal(dlg);
    return {
      set: function (text, frac) {
        if (text != null) { $('wb-progress-text').textContent = text; }
        if (frac != null && isFinite(frac)) { $('wb-progress-bar').value = Math.max(0, Math.min(1, frac)); $('wb-progress-eta').textContent = EC.etaText(frac, Date.now() - t0); }
      },
      stopped: function () { return stopped; }, signal: ctl ? ctl.signal : null,
      close: function () { closeModal(dlg); }
    };
  }

  // ── export ──
  function download(blob, name) {
    var a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 20000);
  }
  function mp4Mime() { var m = Eng.pickMime ? Eng.pickMime('video/mp4;codecs=avc1') : ''; return /^video\/mp4/.test(m) ? m : ''; }
  var FORMATS = [['webm', '🎬', 'WebM video'], ['mp4', '🎞', 'MP4 video'], ['gif', '🌀', 'GIF'], ['png', '🖼', 'PNG of this frame'],
    ['frames', '🗂', 'PNG frames (ZIP)'], ['srt', '💬', 'SRT captions'], ['vtt', '💬', 'VTT captions'], ['json', '⬇', 'Project JSON']];
  function openExport() {
    var box = $('wb-exp-formats'); clear(box);
    var cur = prefs().exportFormat || 'webm', mp4 = !!mp4Mime();
    if (cur === 'mp4' && !mp4) { cur = 'webm'; }
    FORMATS.forEach(function (f) {
      var off = f[0] === 'mp4' && !mp4;
      var inp = el('input', { type: 'radio', name: 'wb-exp-fmt', value: f[0], checked: f[0] === cur, disabled: off });
      box.appendChild(el('label', { class: 'wb-format' + (off ? ' is-off' : ''), title: off ? 'This browser can\'t record MP4 — use WebM' : f[2] }, [inp, el('b', { text: f[1] }), el('span', { text: f[2] })]));
      inp.addEventListener('change', updExportOpts);
    });
    var res = $('wb-exp-res'); clear(res);
    var B = board();
    EC.RESOLUTIONS.forEach(function (r) { var w = EC.widthFor(r.w, B); res.appendChild(el('option', { value: String(w), text: r.label + ' · ' + w + ' × ' + Math.round(w * B.h / B.w) })); });
    res.value = String(EC.widthFor(1080, B));
    $('wb-exp-fps').value = String(S.project.fps);
    $('wb-exp-cap-row').hidden = !S.has.captions;
    $('wb-exp-captions').checked = !!(S.project.captions && S.project.captions.on);
    updExportOpts();
    showModal($('wb-export-dlg'));
  }
  function expFormat() { var r = document.querySelector('input[name="wb-exp-fmt"]:checked'); return r ? r.value : 'webm'; }
  function updExportOpts() {
    var f = expFormat(), video = f === 'webm' || f === 'mp4';
    $('wb-exp-video-opts').hidden = !(video || f === 'frames' || f === 'gif' || f === 'png');
    $('wb-exp-quality').closest('.wb-field').hidden = !video;
    $('wb-exp-fps').closest('.wb-field').hidden = !(video || f === 'frames');
    $('wb-exp-cap-row').hidden = !(video && S.has.captions);
    var voice = S.project.voice && S.project.voice.on, notes = [];
    if (video) { notes.push('The video is drawn frame by frame in real time (' + fmtTime(S.player.duration()) + ') — keep this tab visible.'); if (voice) { notes.push('With the voice-over' + (S.project.music ? ' and the music.' : '.')); } else if (S.project.music) { notes.push('With the background music.'); } }
    if (f === 'gif') { notes.push('GIFs have no sound; long videos get fewer frames per second (max 12) and at most 800 px.'); }
    if (f === 'frames') { notes.push('One PNG per frame in a ZIP — for other video tools.'); }
    if (f === 'srt' || f === 'vtt') { notes.push('The narration as captions, timed like the video' + (Object.keys(S.audio).length ? ' (real voice-over word times).' : ' (estimated speaking times).')); }
    $('wb-exp-note').textContent = notes.join(' ');
  }
  function runExport() {
    var f = expFormat();
    prefs({ exportFormat: f });
    closeModal($('wb-export-dlg'));
    var width = Number($('wb-exp-res').value) || undefined, fps = Number($('wb-exp-fps').value) || S.project.fps;
    if (f === 'webm' || f === 'mp4') { return exportVideo({ mime: f === 'mp4' ? mp4Mime() : 'video/webm', width: width, fps: fps, bitrate: Number($('wb-exp-quality').value), captions: $('wb-exp-captions').checked }); }
    if (f === 'gif') { return exportGif(); }
    if (f === 'png') { return exportPng(width); }
    if (f === 'frames') { return exportFramesZip(width, fps); }
    if (f === 'srt' || f === 'vtt') { return exportCaptions(f); }
    exportJson();
  }
  function captionsOpt(on) { return on ? Object.assign({ on: true, style: 'subtitle' }, S.project.captions || {}, { on: true }) : false; }
  function exportVideo(o) {
    o = o || {};
    var go = S.project.voice && S.project.voice.on && !Object.keys(S.audio).length ? prepareVoice() : Promise.resolve();
    return go.then(buildMix).then(function (mix) {
      var pr = progress('🎬 Recording the video…');
      pr.set('Drawn frame by frame in real time — keep this tab visible.', 0);
      var proj = o.captions && S.has.captions ? Object.assign({}, S.project, { captions: captionsOpt(true) }) : S.project;
      return Eng.exportVideo(proj, { fps: o.fps || S.project.fps, width: o.width, bitrate: o.bitrate, captions: captionsOpt(o.captions), mime: o.mime || 'video/webm',
        audio: mix ? [{ startMs: 0, buffer: mix }] : null, narrationMs: narrationMap(S.audio), words: wordsMapOf(S.audio), signal: pr.signal,
        onProgress: function (fr, info) { pr.set(info && info.frames ? 'Frame ' + info.frame + ' of ' + info.frames : null, fr); } }).then(function (blob) {
        pr.close();
        var ext = /mp4/.test(blob.type) ? '.mp4' : '.webm', name = safeName(S.project.title) + ext;
        if (o.toEditor && root.SNEHandoff) { return root.SNEHandoff.openFiles('video-editor', [{ name: name, data: blob, mime: blob.type || 'video/webm' }]); }
        download(blob, name);
        toast('🎬 ' + name + ' saved (' + Math.round(blob.size / 1024) + ' KB).', 'success');
      }, function (e) { pr.close(); if (!e || e.name !== 'AbortError') { toast('Video export failed: ' + (e && e.message || e), 'danger'); } });
    });
  }
  function exportGif() {
    var pr = progress('🌀 Making the GIF…');
    return Eng.exportGif(S.project, { fps: 10, width: 640, narrationMs: narrationMap(S.audio), signal: pr.signal, onProgress: function (f) { pr.set(null, f); } }).then(function (blob) {
      pr.close(); download(blob, safeName(S.project.title) + '.gif');
      (blob.notes || []).forEach(function (n) { toast(n); });
    }, function (e) { pr.close(); if (!e || e.name !== 'AbortError') { toast('GIF export failed: ' + (e && e.message || e), 'danger'); } });
  }
  function exportPng(width) {
    return Eng.exportPng(S.project, S.player.time(), { width: width, narrationMs: narrationMap(S.audio) }).then(function (blob) { download(blob, safeName(S.project.title) + '-' + Math.round(S.player.time()) + 'ms.png'); },
      function (e) { toast('PNG export failed: ' + (e && e.message || e), 'danger'); });
  }
  function exportFramesZip(width, fps) {
    if (!root.JSZip) { toast('The ZIP writer (libs/jszip) is not loaded.', 'danger'); return Promise.resolve(); }
    var zip = new root.JSZip(), pr = progress('🗂 Drawing the frames…'), n = 0, total = Math.ceil(S.player.duration() / 1000 * fps);
    return Eng.exportFrames(S.project, { fps: fps, width: width, narrationMs: narrationMap(S.audio), signal: pr.signal, onFrame: function (cv, i) {
      return new Promise(function (r) { cv.toBlob(function (b) { if (b) { zip.file('frame-' + ('00000' + (i + 1)).slice(-6) + '.png', b); } n++; pr.set('Frame ' + n + ' of ' + total, n / Math.max(1, total) * 0.9); r(); }, 'image/png'); });
    } }).then(function () {
      pr.set('Packing the ZIP…', 0.95);
      return zip.generateAsync({ type: 'blob' });
    }).then(function (blob) { pr.close(); download(blob, safeName(S.project.title) + '-frames.zip'); },
      function (e) { pr.close(); if (!e || e.name !== 'AbortError') { toast('Frame export failed: ' + (e && e.message || e), 'danger'); } });
  }
  function captionText(kind) {
    var nm = narrationMap(S.audio), wm = wordsMapOf(S.audio);
    var fn = kind === 'vtt' ? Wb.toVtt : Wb.toSrt;
    if (typeof fn === 'function') {
      try { var t = fn(S.project, { narrationMs: nm, words: wm }); if (str(t).trim()) { return str(t); } } catch (e) { /* own captions */ }
    }
    var tl = S.player.timeline(), map = {};
    tl.scenes.forEach(function (te, i) { var sc = S.project.scenes[i]; if (sc) { map[te.id] = wordsFor(sc, te); } });
    var cues = EC.captionCues(S.project, tl, map);
    return kind === 'vtt' ? EC.toVtt(cues) : EC.toSrt(cues);
  }
  function exportCaptions(kind) {
    var t = captionText(kind);
    if (!str(t).replace(/WEBVTT/, '').trim()) { toast('There is no narration to turn into captions.', 'warning'); return; }
    download(new Blob([t], { type: kind === 'vtt' ? 'text/vtt' : 'application/x-subrip' }), safeName(S.project.title) + '.' + kind);
  }
  function exportJson() { download(new Blob([Wb.toJSON(S.project)], { type: 'application/json' }), safeName(S.project.title) + '.whiteboard.json'); }
  function blobToDataUrl(b) { return new Promise(function (r) { var fr = new FileReader(); fr.onload = function () { r(String(fr.result)); }; fr.onerror = function () { r(''); }; fr.readAsDataURL(b); }); }
  function toPresenter() {
    if (!root.SNEHandoff) { toast('Sending to Presenter is not available here.', 'warning'); return Promise.resolve(); }
    var tl = S.player.timeline(), pr = progress('🖥 Making one slide per scene…'), pics = [];
    return tl.scenes.reduce(function (p, e, i) {
      return p.then(function () {
        if (pr.stopped()) { return; }
        pr.set('Scene ' + (i + 1) + ' of ' + tl.scenes.length, i / tl.scenes.length);
        return Eng.exportPng(S.project, e.end - 1, { width: 1600, narrationMs: narrationMap(S.audio) }).then(blobToDataUrl).then(function (u) { pics[i] = u; });
      });
    }, Promise.resolve()).then(function () {
      pr.close();
      if (pr.stopped()) { return; }
      var deck = deckFromScenes(S.project, pics);
      return root.SNEHandoff.openFiles('presenter', [{ name: safeName(S.project.title) + '.json', data: JSON.stringify(deck), mime: 'application/json' }]);
    }, function (e) { pr.close(); toast('Could not make the slides: ' + (e && e.message || e), 'danger'); });
  }

  // ── small menu (anchor element or {x, y}) ──
  function menu(anchor, items) {
    var old = document.querySelector('.wb-menu'); if (old) { old.remove(); }
    var m = el('div', { class: 'wb-menu sne-menu', role: 'menu' });
    items.forEach(function (it) {
      if (!it) { m.appendChild(el('hr')); return; }
      if (it.head) { m.appendChild(el('div', { class: 'wb-menu-head', text: it.head })); return; }
      m.appendChild(el('button', { type: 'button', role: 'menuitem', class: 'wb-menu-item', disabled: !!it[3], onclick: function () { m.remove(); it[1](); } }, [el('span', { text: it[0] }), it[2] ? el('kbd', { text: it[2] }) : null]));
    });
    document.body.appendChild(m);
    var x, y;
    if (anchor && anchor.getBoundingClientRect) { var r = anchor.getBoundingClientRect(); x = r.left; y = r.bottom + 4; } else { x = anchor.x; y = anchor.y; }
    var mw = m.offsetWidth || 240, mh = m.offsetHeight || 300;
    m.style.left = Math.round(Math.max(4, Math.min(x, innerWidth - mw - 6))) + 'px';
    m.style.top = Math.round(Math.max(4, Math.min(y, innerHeight - mh - 6))) + 'px';
    var first = m.querySelector('button:not([disabled])'); if (first) { first.focus(); }
    m.addEventListener('keydown', function (ev) {
      var bs = Array.prototype.slice.call(m.querySelectorAll('button:not([disabled])')), i = bs.indexOf(document.activeElement);
      if (ev.key === 'Escape') { m.remove(); if (anchor && anchor.focus) { anchor.focus(); } }
      if (ev.key === 'ArrowDown') { ev.preventDefault(); bs[(i + 1) % bs.length].focus(); }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
    });
    setTimeout(function () { document.addEventListener('pointerdown', function off(ev) { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('pointerdown', off); } }); }, 0);
  }

  // ── projects ──
  function openProject(p, o) {
    o = o || {};
    stopAudio(); if (S.player) { S.player.pause(); }
    finishInline(false);
    S.project = Wb.normalize(p); S.meta = cleanMeta(o.meta, S.project); S.undo = []; S.redo = []; S.audio = {}; S.thumbs = {}; S.lastKey = null; S.words = {}; S.mix = null; S.music = null;
    S.sel = { scene: S.project.scenes[0].id, els: [] }; S.tab = 'scene';
    prefs({ lastId: S.project.id });
    refresh();
    var first = sceneEntry(S.project.scenes[0].id);
    S.player.seek(first ? Math.max(0, first.end - 1) : 0); playLabel(); renderOverlay();
    loadMusic().then(function (b) { if (b) { renderTimeline(); } });
    if (o.save) { saveNow(); }
  }
  function newProject() { openProject(Wb.newProject({ title: 'Untitled whiteboard', font: S.has.handStroke ? 'hand-stroke' : 'hand', scenes: [{ title: 'Scene 1', narration: '', transition: 'none', elements: [] }] }), { save: true }); }
  function projectMenu(anchor) {
    menu(anchor, [
      ['＋ New project', function () { saveNow().then(newProject); }],
      ['📂 Open…', openDialog],
      ['⧉ Duplicate', function () { var c = JSON.parse(JSON.stringify(S.project)); c.id = uid('wb'); c.title = (c.title || 'Whiteboard') + ' (copy)'; var mt = S.meta; saveNow().then(function () { openProject(c, { save: true, meta: mt }); }); }],
      ['🗑 Delete…', deleteProject],
      null,
      ['⬇ Download JSON', exportJson],
      ['⬆ Import JSON…', function () { var inp = $('wb-file-json'); inp.value = ''; inp.onchange = function () { if (inp.files && inp.files[0]) { inp.files[0].text().then(importJsonText, function (e) { toast(e.message, 'danger'); }); } }; inp.click(); }]
    ].concat(root.SNEWhiteboardWorkflow && root.SNEWhiteboardWorkflow.projectMenuItems ? root.SNEWhiteboardWorkflow.projectMenuItems() : []));
  }
  function importJsonText(text) {
    try { var p = Wb.fromJSON(text); p.id = uid('wb'); openProject(p, { save: true }); toast('Imported "' + (p.title || 'whiteboard') + '".', 'success'); } catch (e) { toast(e.message, 'danger'); }
  }
  function deleteProject() {
    confirmBox('Delete "' + (S.project.title || 'this project') + '"? This cannot be undone.', { title: 'Delete project', danger: true, okLabel: 'Delete' }).then(function (ok) {
      if (!ok) { return; }
      var id = S.project.id;
      clearTimeout(S.saveTimer);
      dbDel(id).then(dbAll).then(function (all) { var n = sortProjects(all)[0]; if (n) { openProject(n.project, { meta: n.meta }); } else { newProject(); } });
    });
  }
  function openDialog() {
    var dlg = $('wb-open-dlg'), list = $('wb-open-list'), f = $('wb-open-filter');
    saveNow().then(dbAll).then(function (all) {
      function draw() {
        clear(list);
        var q = f.value.trim().toLowerCase();
        sortProjects(all).filter(function (r) { return !q || str(r.project && r.project.title).toLowerCase().indexOf(q) >= 0; }).forEach(function (r) {
          list.appendChild(el('li', {}, [el('button', { type: 'button', class: 'wb-open-item' + (r.id === S.project.id ? ' is-on' : ''), onclick: function () { closeModal(dlg); openProject(r.project, { meta: r.meta }); } }, [
            el('img', { class: 'wb-open-thumb', alt: '', src: r.thumb || null }),
            el('span', { class: 'wb-open-meta' }, [el('strong', { text: (r.project && r.project.title) || 'Untitled' }), el('small', { text: ((r.project && r.project.scenes) || []).length + ' scenes · ' + new Date(r.updatedAt || 0).toLocaleString() })])
          ])]));
        });
        if (!list.firstChild) { list.appendChild(el('li', { class: 'wb-hint', text: 'No projects.' })); }
      }
      f.value = ''; f.oninput = draw; draw();
      showModal(dlg);
    });
  }

  // ── ✨ AI: Make a video (wizard) ──
  function aiError(e) { if (e && e.cancelled) { return; } toast((e && e.message) || String(e), 'danger'); }
  function readFileText(file) {
    if (/\.(txt|md|markdown|csv|json|html?)$/i.test(file.name) || /^text\//.test(file.type)) { return file.text(); }
    var AT = root.SNEAttachText;
    if (!AT) { return Promise.reject(new Error('Only .txt / .md files can be read here.')); }
    var inflate = function (data) { return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer().then(function (b) { return new Uint8Array(b); }); };
    return file.arrayBuffer().then(function (ab) { return AT.extract({ name: file.name, bytes: new Uint8Array(ab), contentType: file.type }, { JSZip: root.JSZip, inflate: inflate }); })
      .then(function (r) { if (!r || !str(r.text).trim()) { throw new Error((r && r.note) || 'No text found in the file.'); } return r.text; });
  }
  function sourceKind() { var r = document.querySelector('input[name="wb-src"]:checked'); return r ? r.value : 'topic'; }
  function onSourceChange() {
    var k = sourceKind();
    $('wb-make-file-row').hidden = k !== 'file';
    $('wb-make-text-row').hidden = k === 'file' || k === 'record' || k === 'kb';
    $('wb-make-sn-row').hidden = !(k === 'record' || k === 'kb');
    $('wb-make-table-row').hidden = k === 'kb';
    $('wb-make-rec-label').textContent = k === 'kb' ? 'Article number or sys_id' : 'Number or sys_id';
    $('wb-make-record').placeholder = k === 'kb' ? 'KB0010001' : 'INC0010001';
    $('wb-make-text-label').textContent = k === 'text' ? 'Paste the text the video explains' : 'What is the video about?';
    if (k === 'record' || k === 'kb') { fillTabs(); }
    if (k === 'kb' && !$('wb-make-goal').dataset.touched) { $('wb-make-goal').value = 'train'; }
    if (k === 'record' && !$('wb-make-goal').dataset.touched && /incident|problem/.test($('wb-make-table').value)) { $('wb-make-goal').value = 'postmortem'; }
  }
  function fillTabs() {
    var sel = $('wb-make-tab'), P = root.SNETabProxy;
    if (!P || !root.chrome || !chrome.tabs) { clear(sel); sel.appendChild(el('option', { value: '', text: 'Instance tabs can only be read inside the extension' })); return; }
    var want = Number(new URLSearchParams(location.search).get('tab')) || null;
    P.listTabs(want).then(function (tabs) { S.snTabs = tabs; P.fillTabSelect(sel, tabs, want); });
  }
  function snConn() {
    var P = root.SNETabProxy, id = Number($('wb-make-tab').value);
    var tab = (S.snTabs || []).filter(function (t) { return t.id === id; })[0];
    if (!P || !tab) { throw new Error('Open the ServiceNow instance in a tab and pick it.'); }
    return P.connect(tab);
  }
  var SECRET_FIELD = /pass(word)?|secret|token|api_?key|credential|private_?key|client_?secret/i;
  /** a record through the bound tab: dictionary of the table chain first (password / encrypted / secret-looking fields never requested), then the record + journal */
  function readRecord(conn, table, key) {
    if (!/^[a-z][a-z0-9_]*$/.test(table)) { return Promise.reject(new Error('Not a table name: ' + table)); }
    if (!/^[A-Za-z0-9_.\-]+$/.test(key)) { return Promise.reject(new Error('Give a record number or sys_id.')); }
    var chain = [table];
    function up(t, n) {
      if (n > 6) { return Promise.resolve(); }
      return conn.rows('sys_db_object', 'name=' + t, 'super_class.name', 1).then(function (rows) {
        var sup = rows[0] && rows[0]['super_class.name'];
        if (sup && chain.indexOf(sup) < 0) { chain.push(sup); return up(sup, n + 1); }
      }).catch(function () { /* the table itself is enough */ });
    }
    return up(table, 0).then(function () {
      return conn.get('table/sys_dictionary', { sysparm_query: 'nameIN' + chain.join(',') + '^elementISNOTEMPTY', sysparm_fields: 'element,internal_type', sysparm_limit: 5000 });
    }).then(function (r) {
      var fields = [], seen = {};
      ((r && r.result) || []).forEach(function (d) {
        var f = str(d.element), t = str(d.internal_type && d.internal_type.value != null ? d.internal_type.value : d.internal_type);
        if (!f || seen[f] || /password|encrypt/i.test(t) || SECRET_FIELD.test(f)) { return; }
        seen[f] = 1; fields.push(f);
      });
      if (!fields.length) { throw new Error('The fields of ' + table + ' could not be read (no access to the dictionary).'); }
      var q = /^[0-9a-f]{32}$/.test(key) ? 'sys_id=' + key : 'number=' + key;
      return conn.get('table/' + table, { sysparm_query: q, sysparm_fields: fields.concat(['sys_id']).join(','), sysparm_display_value: 'true', sysparm_exclude_reference_link: 'true', sysparm_limit: 1 });
    }).then(function (r) {
      var rec = r && r.result && r.result[0];
      if (!rec) { throw new Error('No ' + table + ' record "' + key + '" (or no read access).'); }
      var sid = typeof rec.sys_id === 'object' ? rec.sys_id.value : rec.sys_id;
      return conn.get('table/sys_journal_field', { sysparm_query: 'element_id=' + sid + '^ORDERBYsys_created_on', sysparm_fields: 'element,value,sys_created_on', sysparm_limit: 500 })
        .then(function (j) { return AI.recordText(table, rec, (j && j.result) || []); }, function () { return AI.recordText(table, rec, []); });
    });
  }
  function readKb(conn, key) {
    if (!/^[A-Za-z0-9_.\-]+$/.test(key)) { return Promise.reject(new Error('Give an article number or sys_id.')); }
    var q = /^[0-9a-f]{32}$/.test(key) ? 'sys_id=' + key : 'number=' + key;
    return conn.get('table/kb_knowledge', { sysparm_query: q, sysparm_fields: 'number,short_description,text,kb_category,kb_knowledge_base', sysparm_display_value: 'true', sysparm_exclude_reference_link: 'true', sysparm_limit: 1 }).then(function (r) {
      var a = r && r.result && r.result[0];
      if (!a) { throw new Error('No knowledge article "' + key + '" (or no read access).'); }
      return 'KNOWLEDGE ARTICLE ' + str(a.number) + ': ' + str(a.short_description) + '\nCategory: ' + str(a.kb_category) + '\n\n' + AI.htmlToText(a.text);
    });
  }
  function makeSource() {
    var k = sourceKind();
    if (k === 'file') { var f = $('wb-make-file').files && $('wb-make-file').files[0]; return f ? readFileText(f).then(function (t) { return { text: t, kind: 'document ' + f.name }; }) : Promise.reject(new Error('Pick a file first.')); }
    if (k === 'record' || k === 'kb') {
      var conn;
      try { conn = snConn(); } catch (e) { return Promise.reject(e); }
      var key = $('wb-make-record').value.trim();
      if (!key) { return Promise.reject(new Error('Give the ' + (k === 'kb' ? 'article' : 'record') + ' number.')); }
      return (k === 'kb' ? readKb(conn, key) : readRecord(conn, $('wb-make-table').value.trim(), key)).then(function (t) { return { text: t, kind: k === 'kb' ? 'ServiceNow knowledge article' : 'ServiceNow record' }; });
    }
    var t = $('wb-make-text').value;
    if (!str(t).trim()) { return Promise.reject(new Error('Tell the AI what the video is about.')); }
    return Promise.resolve({ text: t, kind: k === 'text' ? 'pasted text' : 'topic' });
  }
  function openMake(prefill) {
    var dlg = $('wb-make-dlg');
    if (prefill != null) { $('wb-make-text').value = prefill; }
    S.mk = { step: 1, script: null };
    makeStep(1);
    showModal(dlg);
  }
  function makeStep(n) {
    S.mk.step = n;
    $('wb-make-step1').hidden = n !== 1; $('wb-make-step2').hidden = n !== 2;
    $('wb-make-back').hidden = n !== 2;
    $('wb-make-go').textContent = n === 1 ? '✨ Write the storyboard' : '✨ Create the video';
    $('wb-make-err').hidden = true;
    ['1', '2', '3'].forEach(function (i) { var li = $('wb-step-' + i); li.classList.toggle('is-on', Number(i) === n); li.classList.toggle('is-done', Number(i) < n); });
  }
  function makeErr(e) { if (e && e.cancelled) { return; } $('wb-make-err').textContent = (e && e.message) || String(e); $('wb-make-err').hidden = false; }
  function makeOpts() {
    var style = $('wb-make-style').value, voice = $('wb-make-voice').checked;
    var base = { size: S.project.size, board: S.project.board, hand: S.project.hand, font: S.project.font, palette: S.project.palette, voice: Object.assign({}, S.project.voice, voice ? { on: true } : {}),
      speed: S.project.speed, fps: S.project.fps };
    Object.assign(base, styleBase(style, S.has));
    if (!base.palette) { base.palette = style === 'chalk' ? undefined : S.project.palette; }
    if (style !== 'chalk' && S.project.board === 'chalk') { base.palette = (EC.paletteById('classic') || {}).colors; }
    return { goal: $('wb-make-goal').value, audience: $('wb-make-audience').value, length: $('wb-make-length').value, tone: $('wb-make-tone').value,
      language: $('wb-make-lang').value, style: ({ hand: 'hand-drawn marker', chalk: 'chalk on a chalkboard', clean: 'clean, minimal lines' })[style] || style, voice: voice, base: base, lib: Lib() };
  }
  function makeGo() {
    if (S.mk.step === 1) {
      var go = $('wb-make-go'); go.disabled = true; $('wb-make-err').hidden = true;
      var opts = makeOpts();
      makeSource().then(function (src) {
        var pr = progress('✨ Writing the storyboard…'); pr.set('Asking your AI provider…', 0.1);
        return AI.storyboard(Object.assign({ text: src.text, sourceKind: src.kind }, opts)).then(function (script) {
          pr.close();
          S.mk.script = script; S.mk.opts = opts;
          renderStoryboard(); makeStep(2);
        }, function (e) { pr.close(); throw e; });
      }).catch(makeErr).then(function () { go.disabled = false; });
      return;
    }
    // step 2 → create
    var script = S.mk.script, o = S.mk.opts, replace = $('wb-make-replace').checked;
    if (!script || !script.scenes.length) { makeErr(new Error('The storyboard has no scenes.')); return; }
    closeModal($('wb-make-dlg'));
    var pr2 = progress('✨ Creating the video…');
    AI.buildFromStoryboard(script, { base: o.base, lib: o.lib, onProgress: function (t, f) { pr2.set(t, f); }, stopped: pr2.stopped }).then(function (r) {
      pr2.close();
      if (AI.rememberStory && r.story) { AI.rememberStory(replace ? S.project.id : r.project.id, r.story); }
      if (replace) {
        var keepId = S.project.id;
        commit(function (d) { Object.keys(d).forEach(function (key) { delete d[key]; }); Object.assign(d, r.project, { id: keepId }); });
        S.sel = { scene: S.project.scenes[0].id, els: [] }; refresh(); selectScene(S.project.scenes[0].id, true);
      } else { saveNow().then(function () { openProject(r.project, { save: true }); }); }
      toast('✨ "' + (r.project.title || 'Video') + '": ' + r.project.scenes.length + ' scenes — press ▶ Play.' + (r.notes.length ? '\n' + r.notes.join('\n') : ''), r.notes.length ? 'warning' : 'success');
      if (o.voice) { setTimeout(function () { prepareVoice(); }, 300); }
    }, function (e) { pr2.close(); aiError(e); });
  }
  function renderStoryboard() {
    var list = $('wb-sb-list'), sc = S.mk.script; clear(list);
    var tpls = {}; AI.libList(Lib(), 'template').forEach(function (t) { tpls[t.id] = t.name; });
    $('wb-sb-head').textContent = '"' + sc.title + '" · ' + sc.scenes.length + ' scenes · about ' + fmtTime(sc.scenes.reduce(function (s, x) { return s + Wb.estimateNarrationMs(x.narration, 1) + 1200; }, 0)) +
      ' — edit the words, reorder, regenerate or delete scenes; nothing is drawn until you create the video.';
    sc.scenes.forEach(function (s, i) {
      var img = el('img', { alt: 'Preview of scene ' + (i + 1) });
      var title = el('input', { class: 'sne-input', type: 'text', value: s.title, 'aria-label': 'Title of scene ' + (i + 1) });
      title.addEventListener('input', function () { s.title = title.value; });
      var nar = el('textarea', { class: 'sne-input', rows: '3', 'aria-label': 'Narration of scene ' + (i + 1) }); nar.value = s.narration;
      nar.addEventListener('input', function () { s.narration = nar.value; });
      nar.addEventListener('change', function () { refreshThumb(); });
      var meta = s.template && s.template !== 'free'
        ? '🧩 ' + (tpls[s.template] || s.template) + (s.items.length ? ' · ' + s.items.map(function (x) { return typeof x === 'string' ? x : Object.keys(x).map(function (k) { return x[k]; }).join(' / '); }).join(' · ') : '')
        : '✏️ ' + (s.visual.length ? s.visual.map(function (v) { return v.kind + (v.id ? ' ' + v.id : v.icon ? ' ' + v.icon : '') + (v.text ? ' "' + v.text + '"' : v.describe ? ' (' + v.describe + ')' : ''); }).join(' · ') : 'no visuals');
      var card = el('li', { class: 'wb-sb' }, [img, el('div', { class: 'wb-sb-body' }, [
        el('div', { class: 'wb-sb-top' }, [el('span', { class: 'wb-sb-n', text: String(i + 1) }), title]),
        nar,
        el('span', { class: 'wb-sb-meta', text: meta + (s.cues.length ? ' · 🗣 ' + s.cues.length + ' cue' + (s.cues.length === 1 ? '' : 's') : '') + (s.camera ? ' · 🎥 ' + s.camera : '') }),
        el('div', { class: 'wb-sb-actions' }, [
          btn('✨ Regenerate…', function () { regenScene(i, card); }, { variant: 'ghost', title: 'Write this scene again (optionally with an instruction)' }),
          btn('↑', function () { if (i > 0) { sc.scenes = reorder(sc.scenes, i, i - 1); renderStoryboard(); } }, { variant: 'ghost', title: 'Move up', disabled: i === 0 }),
          btn('↓', function () { if (i < sc.scenes.length - 1) { sc.scenes = reorder(sc.scenes, i, i + 1); renderStoryboard(); } }, { variant: 'ghost', title: 'Move down', disabled: i === sc.scenes.length - 1 }),
          btn('🗑', function () { if (sc.scenes.length > 1) { sc.scenes.splice(i, 1); renderStoryboard(); } }, { variant: 'ghost', title: 'Delete this scene', disabled: sc.scenes.length <= 1 })
        ])
      ])]);
      list.appendChild(card);
      function refreshThumb() { setTimeout(function () { try { var p = AI.previewScene(sc, sc.scenes.indexOf(s), S.mk.opts.base); img.src = svgUrl(Eng.frameSvg(Object.assign(p, { hand: 'none' }), 1e7, { width: 440, height: Math.round(440 * Wb.sizeOf(p).h / Wb.sizeOf(p).w) })); } catch (e) { /* no preview */ } }, 0); }
      refreshThumb();
    });
    if (root.WhiteboardScriptView && root.WhiteboardScriptView.decorateStoryboard) { root.WhiteboardScriptView.decorateStoryboard({ head: $('wb-sb-head'), list: list, script: sc, rerender: renderStoryboard, opts: S.mk.opts, onError: makeErr }); }
  }
  function regenScene(i, card) {
    var sc = S.mk.script;
    promptBox({ title: '✨ Regenerate scene ' + (i + 1), text: 'Anything to change? (optional — e.g. "show it as three steps", "add the customer", "shorter")', input: 'text', value: '' }).then(function (ins) {
      if (ins === null || ins === undefined || ins === false) { return; }
      card.classList.add('is-busy');
      return AI.regenerateScene(sc, i, ins, { language: $('wb-make-lang').value, lib: Lib() }).then(function (s) { sc.scenes[i] = s; renderStoryboard(); }, function (e) { card.classList.remove('is-busy'); makeErr(e); });
    });
  }

  // ── ✨ AI: actions on the open project ──
  function review(title, lines, scene) {
    var dlg = $('wb-review-dlg'), list = $('wb-review-list'), img = $('wb-review-img');
    $('wb-review-title').textContent = title; clear(list);
    lines.forEach(function (l) { list.appendChild(el('li', { text: l })); });
    img.hidden = true;
    if (scene) {
      try {
        var tmp = JSON.parse(JSON.stringify(S.project)); tmp.scenes = [scene]; tmp.hand = 'none';
        img.src = svgUrl(Eng.frameSvg(tmp, 1e7, { width: 640, height: Math.round(640 * board().h / board().w) })); img.hidden = false;
      } catch (e) { img.hidden = true; }
    }
    return new Promise(function (resolve) {
      dlg.onclose = function () { resolve(dlg.returnValue === 'apply'); };
      dlg.returnValue = '';
      showModal(dlg);
    });
  }
  function aiEditScene() {
    var s = curScene();
    promptBox({ title: '✨ Change this scene', text: 'What should change? (e.g. "add an arrow from the user to the cloud", "make the title bigger", "use a cloud icon instead")', input: 'textarea' }).then(function (req) {
      if (!req || !str(req).trim()) { return; }
      var pr = progress('✨ Changing the scene…'); pr.set('Asking the AI…', null);
      return AI.editScene(s, S.project, req).then(function (r) {
        pr.close();
        var lines = (r.summary ? [r.summary] : []).concat(r.changes, r.notes);
        return review('✨ ' + (s.title || 'Scene'), lines, r.scene).then(function (ok) {
          if (!ok) { return; }
          var id = s.id;
          commit(function (d) { var i = d.scenes.map(function (x) { return x.id; }).indexOf(id); if (i < 0) { return false; } d.scenes[i] = Object.assign({}, r.scene, { id: id }); });
        });
      }, function (e) { pr.close(); throw e; });
    }).catch(aiError);
  }
  var IMPROVE = [['clearer', 'Clearer', 'clearer and easier to follow'], ['shorter', 'Shorter', 'shorter, keep the meaning'], ['warmer', 'Warmer', 'warmer and friendlier'],
    ['voice', 'Better for a voice-over', 'easy to say aloud: short sentences, natural rhythm, no lists or symbols']];
  function improveMenu(anchor, scope) {
    menu(anchor, IMPROVE.map(function (x) { return ['✨ ' + x[1] + (scope === 'all' ? ' (all scenes)' : ''), function () { aiNarration(x[2], scope); }]; })
      .concat([['✨ Custom…', function () { aiNarration(null, scope); }], null,
        [scope === 'all' ? '… only this scene' : '… all scenes', function () { improveMenu(anchor, scope === 'all' ? 'scene' : 'all'); }]]));
  }
  function aiNarration(how, scope) {
    var ask = how ? Promise.resolve(how) : promptBox({ title: '✨ Rewrite narration', text: 'How? e.g. shorter · simpler · warmer · translate to German', input: 'text', value: 'clearer' });
    ask.then(function (req) {
      if (!req || !str(req).trim()) { return; }
      var scenes = scope === 'all' ? S.project.scenes.filter(function (s) { return str(s.narration).trim(); }) : [curScene()];
      if (!scenes.length || !str(scenes[0].narration).trim()) { toast('Write a narration first.', 'warning'); return; }
      var pr = progress('✨ Rewriting the narration…'), out = {};
      return scenes.reduce(function (p, s, i) {
        return p.then(function () {
          if (pr.stopped()) { return; }
          pr.set('Scene ' + (i + 1) + ' of ' + scenes.length, i / scenes.length);
          return AI.rewriteNarration(s, req).then(function (t) { if (t) { out[s.id] = t; } });
        });
      }, Promise.resolve()).then(function () {
        pr.close();
        var ids = Object.keys(out);
        if (!ids.length) { return; }
        var lines = [];
        ids.forEach(function (id) { var s = S.project.scenes[sceneIndex(id)]; lines.push('Scene ' + (sceneIndex(id) + 1) + ' — before: ' + (s.narration || '—')); lines.push('after: ' + out[id]); });
        return review('✨ New narration' + (ids.length > 1 ? ' (' + ids.length + ' scenes)' : ''), lines).then(function (ok) {
          if (!ok) { return; }
          commit(function (d) { ids.forEach(function (id) { var x = findIn(d, id).scene; if (x) { x.narration = out[id]; } }); });
          toast('✨ Narration updated' + (Object.keys(S.audio).length ? ' — press 🔊 Prepare voice-over to read it again.' : '.'), 'success');
        });
      }, function (e) { pr.close(); throw e; });
    }).catch(aiError);
  }
  function aiVisuals() {
    var s = curScene();
    if (!str(s.narration).trim()) { toast('Write the narration first — the visuals are suggested from it.', 'warning'); return; }
    var pr = progress('✨ Suggesting visuals…'); pr.set('Asking the AI…', null);
    AI.suggestVisuals(s, S.project).then(function (r) {
      pr.close();
      var preview = Object.assign({}, s, { elements: r.elements });
      var lines = r.visual.map(function (v) { return v.kind + (v.text ? ' "' + v.text + '"' : '') + (v.icon ? ' ' + v.icon : '') + (v.describe ? ' (' + v.describe + ')' : '') + ' · ' + v.region; }).concat(r.notes);
      return review('✨ Replace the visuals of "' + (s.title || 'this scene') + '"?', lines, preview).then(function (ok) {
        if (!ok) { return; }
        var id = s.id; commit(function (d) { findIn(d, id).scene.elements = r.elements; });
      });
    }, function (e) { pr.close(); throw e; }).catch(aiError);
  }
  function aiMoreVisual() {
    var s = curScene();
    if (!str(s.narration).trim() && !s.elements.length) { toast('Write a narration (or add something) first — the AI adds visuals for it.', 'warning'); return; }
    var pr = progress('✨ Making it more visual…'); pr.set('Asking the AI…', null);
    AI.moreVisual(s, S.project, { lib: Lib() }).then(function (r) {
      pr.close();
      if (!r.elements.length) { toast('Nothing could be added. ' + r.notes.join(' '), 'warning'); return; }
      var all = laidEls().concat(r.elements), fixed = EC.fixLayout(all, board()), add = r.elements.map(function (e) { return fixed[e.id] ? Object.assign({}, e, fixed[e.id]) : e; });
      var preview = Object.assign({}, s, { elements: s.elements.concat(add) });
      var lines = r.visual.map(function (v) { return '＋ ' + v.kind + (v.id ? ' ' + v.id : v.icon ? ' ' + v.icon : '') + (v.text ? ' "' + v.text + '"' : '') + (v.describe ? ' (' + v.describe + ')' : '') + ' · ' + v.region; }).concat(r.notes);
      return review('✨ Add to "' + (s.title || 'this scene') + '"?', lines, preview).then(function (ok) {
        if (!ok) { return; }
        var id = s.id; commit(function (d) { var x = findIn(d, id).scene; x.elements = x.elements.concat(add); });
        selectEls(add.map(function (e) { return e.id; }));
      });
    }, function (e) { pr.close(); throw e; }).catch(aiError);
  }
  function aiSyncCues() {
    var s = curScene();
    if (!str(s.narration).trim()) { toast('This scene has no narration to sync to.', 'warning'); return; }
    if (!s.elements.length) { toast('This scene has nothing to sync yet.', 'warning'); return; }
    var pr = progress('✨ Syncing the visuals to the narration…'); pr.set('Asking the AI…', null);
    AI.syncCues(s).then(function (cues) {
      pr.close();
      if (!cues.length) { toast('The AI found no fitting words — nothing changed.', 'warning'); return; }
      var e = sceneEntry(s.id), words = wordsFor(s, e), byId = {};
      s.elements.forEach(function (x) { byId[x.id] = x; });
      var lines = cues.map(function (c) { return labelOf(byId[c.id]) + '  →  starts at "' + c.word + '"'; });
      return review('✨ Start ' + cues.length + ' element' + (cues.length === 1 ? '' : 's') + ' on their words?', lines).then(function (ok) {
        if (!ok) { return; }
        var id = s.id;
        commit(function (d) {
          var x = findIn(d, id).scene;
          cues.forEach(function (c) {
            var f = x.elements.filter(function (y) { return y.id === c.id; })[0];
            if (!f) { return; }
            if (S.has.cue) { f.cue = c.word; f.startMs = null; } else { var w = EC.cueTime(words, c.word); if (w) { f.startMs = w.startMs; } }
          });
        });
        toast('🗣 ' + cues.length + ' element' + (cues.length === 1 ? ' now starts' : 's now start') + ' when the narration names them.', 'success');
      });
    }, function (e) { pr.close(); throw e; }).catch(aiError);
  }
  var LANG_CODES = { english: 'en', german: 'de', deutsch: 'de', french: 'fr', spanish: 'es', italian: 'it', dutch: 'nl', portuguese: 'pt', polish: 'pl', marathi: 'mr', hindi: 'hi', japanese: 'ja', chinese: 'zh', czech: 'cs', danish: 'da', swedish: 'sv', finnish: 'fi', norwegian: 'nb', turkish: 'tr', greek: 'el', hungarian: 'hu', romanian: 'ro', croatian: 'hr', slovak: 'sk' };
  function aiTranslate() {
    promptBox({ title: '✨ Translate the video', text: 'Into which language? Every narration and board text is translated; the cues are moved to the matching words.', input: 'text', value: 'German' }).then(function (lang) {
      if (!lang || !str(lang).trim()) { return; }
      var pr = progress('✨ Translating into ' + lang + '…'); pr.set('Asking the AI…', null);
      return AI.translate(S.project, lang).then(function (r) {
        pr.close();
        var ids = Object.keys(r.scenes), texts = 0, cues = 0;
        ids.forEach(function (id) { texts += Object.keys(r.scenes[id].texts).length; cues += Object.keys(r.scenes[id].cues).length; });
        if (!ids.length) { toast('The answer had no usable scenes.', 'warning'); return; }
        var lines = ['Title: ' + r.title, ids.length + ' scene' + (ids.length === 1 ? '' : 's') + ' · ' + texts + ' board text' + (texts === 1 ? '' : 's') + ' · ' + cues + ' cue' + (cues === 1 ? '' : 's') + ' moved'];
        ids.slice(0, 3).forEach(function (id) { lines.push('“' + r.scenes[id].narration + '”'); }); // cap-ok: a sample of 3 scenes in the review list (entries, not text)
        var code = LANG_CODES[str(lang).trim().toLowerCase()];
        return review('✨ Translate into ' + lang + '?', lines).then(function (ok) {
          if (!ok) { return; }
          commit(function (d) {
            d.title = r.title || d.title;
            if (code) { d.voice = Object.assign({}, d.voice, { lang: code }); }
            d.scenes.forEach(function (s) {
              var t = r.scenes[s.id]; if (!t) { return; }
              s.title = t.title; s.narration = t.narration;
              s.elements.forEach(function (e) { if (t.texts[e.id] != null) { e.text = t.texts[e.id]; } if (e.cue) { e.cue = t.cues[e.id] || null; } });
            });
          });
          S.audio = {};
          toast('🌐 Translated into ' + lang + (S.project.voice && S.project.voice.on ? ' — press 🔊 Prepare voice-over.' : '.'), 'success');
        });
      }, function (e) { pr.close(); throw e; });
    }).catch(aiError);
  }
  function aiDrawElement(replaceId) {
    promptBox({ title: '✨ Draw a doodle', text: 'What should be drawn? (e.g. a person at a laptop, a server rack, a rocket)', input: 'text' }).then(function (desc) {
      if (!desc || !str(desc).trim()) { return; }
      status('✨ Drawing…');
      var color = (replaceId && curEl() && curEl().color) || S.project.palette[0];
      return AI.drawSvg(desc, color).then(function (svg) {
        status('');
        if (!svg) { throw new Error('The AI answer was not a usable drawing. Try again with a simpler description.'); }
        if (replaceId) { setEl({ svg: svg, text: desc }); } else { addElement('svg', { svg: svg, w: 480, h: 360, color: color }); }
      });
    }).catch(aiError);
  }
  function aiSuggestIcon(id) {
    var e = elById(id);
    if (!e) { return; }
    status('✨ Finding icons…');
    AI.suggestIcons(e, curScene()).then(function (names) {
      status('');
      if (!names.length) { toast('No icon suggestion — pick one yourself.', 'warning'); }
      openIconPicker(id, names);
    }).catch(function (err) { status(''); aiError(err); });
  }
  function aiMenu(anchor) {
    menu(anchor, [
      ['✨ Make a video…', function () { openMake(); }],
      ['📝 Script view (edit the whole narration)…', function () { if (root.WhiteboardScriptView) { root.WhiteboardScriptView.open(); } }],
      null, { head: 'This scene' },
      ['✨ Sync visuals to narration', aiSyncCues],
      ['✨ Make it more visual', aiMoreVisual],
      ['✨ Improve the narration…', function () { improveMenu(anchor, 'scene'); }],
      ['✨ Change this scene…', aiEditScene],
      ['✨ New visuals from the narration', aiVisuals],
      ['🧹 Fix layout (no AI)', fixLayout],
      null, { head: 'Whole video' },
      ['✨ Improve all narration…', function () { improveMenu(anchor, 'all'); }],
      ['✨ Translate the video…', aiTranslate]
    ]);
  }

  // ── full-screen preview ──
  function preview() {
    var wrap = $('wb-stage-wrap');
    finishInline(true);
    S.previewing = true; document.body.classList.add('wb-previewing');
    selectEls([]);
    var go = function () { layoutStage(); renderOverlay(); playFrom(0); };
    if (wrap.requestFullscreen) { wrap.requestFullscreen().then(go, function () { go(); }); } else { go(); }
  }
  function endPreview() {
    if (!S.previewing) { return; }
    S.previewing = false; document.body.classList.remove('wb-previewing');
    if (S.player.isPlaying()) { S.player.pause(); stopAudio(); }
    playLabel(); layoutStage(); renderOverlay();
  }

  // ── keys ──
  function onKey(ev) {
    var t = ev.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (t === $('wb-inline')) {
      if (ev.key === 'Escape') { ev.preventDefault(); finishInline(false); }
      else if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); finishInline(true); }
      return;
    }
    var ctrl = ev.ctrlKey || ev.metaKey, key = ev.key;
    if (ctrl && !ev.altKey && (key === 'z' || key === 'Z') && !typing) { ev.preventDefault(); if (ev.shiftKey) { redo(); } else { undo(); } return; }
    if (ctrl && (key === 'y' || key === 'Y') && !typing) { ev.preventDefault(); redo(); return; }
    if (typing || document.querySelector('dialog[open]')) { return; }
    if (S.previewing && key === 'Escape') { endPreview(); return; }
    if (ctrl && (key === '=' || key === '+')) { ev.preventDefault(); zoomStep(1); return; }
    if (ctrl && key === '-') { ev.preventDefault(); zoomStep(-1); return; }
    if (ctrl && key === '0') { ev.preventDefault(); setZoom('fit'); return; }
    if (key === ' ') { ev.preventDefault(); togglePlay(); return; }
    if (key === 'Home') { ev.preventDefault(); seek(0); return; }
    if (ctrl && (key === 'a' || key === 'A')) { ev.preventDefault(); selectAll(); return; }
    if (ctrl && (key === 'v' || key === 'V')) { ev.preventDefault(); pasteClip(); return; }
    if (!S.sel.els.length) { return; }
    if (ctrl && (key === 'c' || key === 'C')) { ev.preventDefault(); copySel(false); return; }
    if (ctrl && (key === 'x' || key === 'X')) { ev.preventDefault(); copySel(true); return; }
    if (ctrl && (key === 'd' || key === 'D')) { ev.preventDefault(); duplicateSel(); return; }
    if (ctrl && (key === 'g' || key === 'G')) { ev.preventDefault(); if (ev.shiftKey) { ungroupSel(); } else { groupSel(); } return; }
    if (ctrl && (key === 'l' || key === 'L')) { ev.preventDefault(); toggleLock(); return; }
    if (key === 'Escape') { selectEls([]); return; }
    if (key === 'Delete' || key === 'Backspace') { ev.preventDefault(); deleteSel(); return; }
    if (key === ']') { zOrderSel(1, ev.shiftKey); return; }
    if (key === '[') { zOrderSel(-1, ev.shiftKey); return; }
    if ((key === 'Enter' || key === 'F2') && curEl() && curEl().kind === 'text') { ev.preventDefault(); editText(curEl().id); return; }
    var d = ev.shiftKey ? 10 : 1, dx = key === 'ArrowLeft' ? -d : key === 'ArrowRight' ? d : 0, dy = key === 'ArrowUp' ? -d : key === 'ArrowDown' ? d : 0;
    if (dx || dy) { ev.preventDefault(); nudge(dx, dy); }
  }

  // ── wiring ──
  function wire() {
    $('wb-title').addEventListener('input', function () { var v = $('wb-title').value; commit(function (d) { d.title = v; }, { key: 'title', keepInspector: true }); document.title = (v || 'Whiteboard') + ' — Whiteboard animation'; });
    $('wb-proj-btn').addEventListener('click', function () { projectMenu($('wb-proj-btn')); });
    $('wb-add-btn').addEventListener('click', function () { addMenu($('wb-add-btn')); });
    $('wb-templates-btn').addEventListener('click', function () { setLeftTab('templates'); });
    $('wb-ai-btn').addEventListener('click', function () { aiMenu($('wb-ai-btn')); });
    $('wb-export-btn').addEventListener('click', openExport);
    $('wb-exp-go').addEventListener('click', runExport);
    $('wb-exp-cancel').addEventListener('click', function () { closeModal($('wb-export-dlg')); });
    $('wb-exp-editor').addEventListener('click', function () { closeModal($('wb-export-dlg')); exportVideo({ toEditor: true, width: Number($('wb-exp-res').value) || undefined, fps: Number($('wb-exp-fps').value) }); });
    $('wb-exp-presenter').addEventListener('click', function () { closeModal($('wb-export-dlg')); toPresenter(); });
    $('wb-undo').addEventListener('click', undo); $('wb-redo').addEventListener('click', redo);
    $('wb-play').addEventListener('click', togglePlay);
    $('wb-play-start').addEventListener('click', function () { playFrom(0); });
    var sp = $('wb-speed');
    [0.5, 0.75, 1, 1.25, 1.5, 2].forEach(function (v) { sp.appendChild(el('option', { value: String(v), text: v + '×' })); });
    sp.addEventListener('change', function () { var v = Number(sp.value); commit(function (d) { d.speed = v; }, { keepInspector: S.tab !== 'project' }); });
    $('wb-zoom-in').addEventListener('click', function () { zoomStep(1); });
    $('wb-zoom-out').addEventListener('click', function () { zoomStep(-1); });
    $('wb-zoom-val').addEventListener('click', function () { setZoom(S.zoom === 'fit' ? 1 : 'fit'); });
    $('wb-preview').addEventListener('click', preview);
    document.addEventListener('fullscreenchange', function () { if (!document.fullscreenElement) { endPreview(); } else { layoutStage(); } });
    $('wb-make-btn').addEventListener('click', function () { openMake(); });
    $('wb-make-go').addEventListener('click', makeGo);
    $('wb-make-back').addEventListener('click', function () { makeStep(1); });
    $('wb-make-cancel').addEventListener('click', function () { closeModal($('wb-make-dlg')); });
    $('wb-make-goal').addEventListener('change', function () { $('wb-make-goal').dataset.touched = '1'; });
    $('wb-theme').addEventListener('click', function () { if (UI && UI.theme) { UI.theme.cycle(); } });
    $('wb-scene-add').addEventListener('click', function () { addScene(false); });
    $('wb-scene-dup').addEventListener('click', function () { addScene(true); });
    $('wb-scene-del').addEventListener('click', deleteScene);
    ['scenes', 'library', 'templates', 'board'].filter(function (t) { return $('wb-ltab-' + t); }).forEach(function (t) { $('wb-ltab-' + t).addEventListener('click', function () { setLeftTab(t); }); });
    $('wb-lib-q').addEventListener('input', function () { S.libPage = 1; renderLibrary(); });
    $('wb-lib-more').addEventListener('click', function () { S.libPage++; renderLibrary(); });
    ['scene', 'element', 'project'].forEach(function (t) { $('wb-tab-' + t).addEventListener('click', function () { S.tab = t; renderTabs(); renderInspector(); }); });
    var tabs = ['scene', 'element', 'project'];
    document.querySelector('.wb-inspector .wb-tabs').addEventListener('keydown', function (ev) {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') { return; }
      var i = tabs.indexOf(S.tab), n = tabs.length;
      S.tab = tabs[(i + (ev.key === 'ArrowRight' ? 1 : -1) + n) % n]; renderTabs(); renderInspector(); $('wb-tab-' + S.tab).focus();
    });
    // stage
    var ov = $('wb-overlay');
    ov.addEventListener('pointerdown', onOverlayDown);
    ov.addEventListener('pointermove', onOverlayMove);
    ov.addEventListener('pointerup', onOverlayUp);
    ov.addEventListener('pointercancel', onOverlayUp);
    ov.addEventListener('pointerleave', function () { if (!S.drag && S.hover) { S.hover = null; renderOverlay(); } });
    ov.addEventListener('dblclick', onOverlayDbl);
    ov.addEventListener('contextmenu', onOverlayMenu);
    $('wb-stage-wrap').addEventListener('wheel', function (ev) { if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); zoomStep(ev.deltaY < 0 ? 1 : -1); } }, { passive: false });
    $('wb-stage-wrap').addEventListener('dragover', onStageDragOver);
    $('wb-stage-wrap').addEventListener('dragleave', function () { $('wb-stage-wrap').classList.remove('is-dragover'); });
    $('wb-stage-wrap').addEventListener('drop', onStageDrop);
    $('wb-stage-wrap').addEventListener('scroll', function () { renderOverlay(); });
    $('wb-inline').addEventListener('blur', function () { finishInline(true); });
    $('wb-inline').addEventListener('input', function () { var ta = $('wb-inline'); ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; });
    // timeline
    var scroll = $('wb-tl-scroll'), scrubbing = false;
    scroll.addEventListener('pointerdown', function (ev) { var tr = ev.target && ev.target.closest && ev.target.closest('[data-scrub]'); if (tr && ev.button === 0) { scrubbing = true; scrubAt(ev.clientX); } });
    document.addEventListener('pointermove', function (ev) { if (scrubbing) { scrubAt(ev.clientX); } });
    document.addEventListener('pointerup', function () { scrubbing = false; });
    scroll.addEventListener('pointermove', function (ev) { var tr = ev.target && ev.target.closest && ev.target.closest('.wb-tl-row--ruler'); if (tr) { peek(ev); } else { $('wb-tl-peek').hidden = true; } });
    scroll.addEventListener('pointerleave', function () { $('wb-tl-peek').hidden = true; });
    scroll.addEventListener('wheel', function (ev) { if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); tlZoom(ev.deltaY < 0 ? 1.25 : 0.8, ev.clientX); } }, { passive: false });
    $('wb-tl-zoom-in').addEventListener('click', function () { tlZoom(1.5); });
    $('wb-tl-zoom-out').addEventListener('click', function () { tlZoom(1 / 1.5); });
    $('wb-tl-fit').addEventListener('click', function () { S.tl.zoom = 1; renderTimeline(); });
    $('wb-tl-scene').addEventListener('click', tlZoomScene);
    $('wb-tl-snap').addEventListener('change', function () { S.tl.snap = $('wb-tl-snap').checked; prefs({ snap: S.tl.snap }); });
    // splitter
    var split = $('wb-split');
    split.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      var y0 = ev.clientY, h0 = $('wb-timeline').offsetHeight;
      function mv(e2) { setTlHeight(h0 - (e2.clientY - y0)); }
      function up() { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); prefs({ tlHeight: $('wb-timeline').offsetHeight }); }
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
    });
    split.addEventListener('keydown', function (ev) { if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') { ev.preventDefault(); setTlHeight($('wb-timeline').offsetHeight + (ev.key === 'ArrowUp' ? 20 : -20)); prefs({ tlHeight: $('wb-timeline').offsetHeight }); } });
    document.addEventListener('keydown', onKey);
    $('wb-icon-q').addEventListener('input', function () { renderIcons($('wb-icon-q').value.trim()); });
    Array.prototype.forEach.call(document.querySelectorAll('input[name="wb-src"]'), function (r) { r.addEventListener('change', onSourceChange); });
    var ro = root.ResizeObserver ? new ResizeObserver(function () { layoutStage(); renderOverlay(); }) : null;
    if (ro) { ro.observe($('wb-stage-wrap')); }
    var rtl = root.ResizeObserver ? new ResizeObserver(function () { renderTimeline(); }) : null;
    if (rtl) { rtl.observe($('wb-tl-scroll')); }
    root.addEventListener('resize', function () { layoutStage(); renderTimeline(); renderOverlay(); });
    root.addEventListener('pagehide', function () { if (S.saveTimer) { saveNow(); } });
    document.addEventListener('visibilitychange', function () { if (document.hidden && S.saveTimer) { saveNow(); } });
  }
  function setTlHeight(h) {
    var max = Math.max(140, root.innerHeight * 0.6);
    $('wb-timeline').style.height = Math.round(Math.max(120, Math.min(max, h))) + 'px';
    placeToasts(); layoutStage(); renderOverlay();
  }
  /** toasts sit at the bottom left of the board area, just above the timeline */
  function placeToasts() { $('wb-toasts').style.bottom = ($('wb-timeline').offsetHeight + $('wb-split').offsetHeight + 12) + 'px'; }
  function takeHandoff() {
    if (!root.SNEHandoff || !/handoff=/.test(location.hash)) { return Promise.resolve(false); }
    return root.SNEHandoff.take().then(function (files) {
      var json = (files || []).filter(function (f) { return /\.json$/i.test(f.name || '') || /json/i.test(f.mime || ''); });
      if (!json.length) { return false; }
      var opened = false;
      json.forEach(function (f) {
        try { var p = Wb.fromJSON(new TextDecoder().decode(f.bytes)); p.id = uid('wb'); openProject(p, { save: true }); opened = true; } catch (e) { toast('"' + f.name + '": ' + e.message, 'danger'); }
      });
      return opened;
    }, function () { return false; });
  }
  function start() {
    var pf = prefs();
    if (pf.zoom != null) { S.zoom = pf.zoom === 'fit' ? 'fit' : Number(pf.zoom) || 'fit'; }
    if (pf.snap === false) { S.tl.snap = false; $('wb-tl-snap').checked = false; }
    if (pf.tlHeight) { $('wb-timeline').style.height = Math.round(Math.max(120, Math.min(innerHeight * 0.6, pf.tlHeight))) + 'px'; }
    wire();
    placeToasts();
    onSourceChange();
    setLeftTab(pf.ltab || 'scenes');
    var q = new URLSearchParams(location.search), topic = q.get('topic');
    var last = pf.lastId;
    takeHandoff().then(function (opened) {
      if (opened) { return; }
      return (last ? dbGet(last) : Promise.resolve(null)).then(function (rec) {
        if (rec && rec.project) { openProject(rec.project, { meta: rec.meta }); } else {
          return dbAll().then(function (all) { var n = sortProjects(all)[0]; if (n) { openProject(n.project, { meta: n.meta }); } else { newProject(); } });
        }
      });
    }).catch(function (e) { toast('Projects could not be read: ' + e.message, 'danger'); if (!S.project) { newProject(); } }).then(function () {
      if (topic) { openMake(topic); }
      if (S.ltab !== 'scenes') { setLeftTab(S.ltab); }
    });
  }

  var api = Object.assign({}, pure, {
    state: function () { return S; }, project: function () { return S.project; }, player: function () { return S.player; },
    addElement: addElement, addScene: addScene, selectScene: selectScene, selectElement: selectElement, selectEls: selectEls, commit: commit, undo: undo, redo: redo,
    openProject: openProject, newProject: newProject, saveNow: saveNow, togglePlay: togglePlay, playFrom: playFrom, seek: seek, openMake: openMake, makeGo: makeGo,
    prepareVoice: prepareVoice, exportPng: exportPng, deckFromScenes: deckFromScenes, db: { put: dbPut, get: dbGet, all: dbAll, del: dbDel },
    editText: editText, finishInline: finishInline, addLibItem: addLibItem, newSceneFromTemplate: newSceneFromTemplate, applyTemplate: applyTemplate,
    setLeftTab: setLeftTab, setZoom: setZoom, align: align, distribute: distribute, groupSel: groupSel, toggleLock: toggleLock, copySel: copySel, pasteClip: pasteClip,
    duplicateSel: duplicateSel, deleteSel: deleteSel, fixLayout: fixLayout, captionText: captionText, openExport: openExport, laidEls: laidEls, toBoard: toBoard,
    renderOverlay: renderOverlay, renderTimeline: renderTimeline, setCue: setCue, wordsFor: wordsFor,
    // used by the workflow / sharing modules (workflow.js, brand-kit.js, scene-store.js)
    toast: toast, progress: progress, download: download, curScene: curScene, sceneEntry: sceneEntry,
    // used by the 🗂 board mode (board.js)
    menu: menu, selEls: selEls, confirmBox: confirmBox, promptBox: promptBox, narrationMs: function () { return narrationMap(S.audio); }
  });
  root.WhiteboardApp = api;
  start();
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
