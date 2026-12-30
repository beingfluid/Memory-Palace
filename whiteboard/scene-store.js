/**
 * ✏️ Whiteboard — ⭐ My scenes: scenes saved to reuse in any project. Classic script (window.SNEWhiteboardSceneStore) +
 * module.exports for the tests.
 *
 * IndexedDB `sne-whiteboard` version 2: the store `scenes` ({id, title, tags, scene, size, board, palette, font, style,
 * thumb, createdAt, updatedAt}) next to the page's `projects` (the upgrade only adds what is missing, so projects stay).
 * Inserting a saved scene gives it and its elements new ids. Export / import = JSON `{format: 'sne-whiteboard-scenes'}`.
 * DOM is built with createElement / textContent only; nothing is cut.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEWhiteboardSceneStore = api; }
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  var DB_NAME = 'sne-whiteboard', DB_VERSION = 2, PROJECTS = 'projects', SCENES = 'scenes';

  function str(x) { return x == null ? '' : String(x); }
  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function uid(p) { return (p || 'x') + Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36); }
  function core(o) { return (o && o.core) || (root && root.SNEWhiteboard) || null; }

  /** create every store the page uses that is missing (projects stay as they are) */
  function upgrade(db) {
    if (!db.objectStoreNames.contains(PROJECTS)) { db.createObjectStore(PROJECTS, { keyPath: 'id' }); }
    if (!db.objectStoreNames.contains(SCENES)) { db.createObjectStore(SCENES, { keyPath: 'id' }); }
  }
  var dbps = [];
  function openDb(idb) {
    idb = idb || (root && root.indexedDB);
    for (var i = 0; i < dbps.length; i++) { if (dbps[i].idb === idb) { return dbps[i].p; } }
    var p = new Promise(function (resolve, reject) {
      if (!idb) { reject(new Error('IndexedDB is not available.')); return; }
      var r = idb.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = function () { upgrade(r.result); };
      r.onsuccess = function () { var d = r.result; d.onversionchange = function () { try { d.close(); } catch (e) { /* closed */ } }; resolve(d); };
      r.onerror = function () { reject(r.error); };
    });
    dbps.push({ idb: idb, p: p });
    return p;
  }
  function tx(idb, mode, fn) {
    return openDb(idb).then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction(SCENES, mode), req = fn(t.objectStore(SCENES));
        t.oncomplete = function () { resolve(req && req.result); };
        t.onerror = function () { reject(t.error); };
      });
    });
  }

  function cleanTags(tags) {
    var out = [];
    (Array.isArray(tags) ? tags : str(tags).split(/[,;]+/)).forEach(function (t) { var s = str(t).trim().toLowerCase(); if (s && out.indexOf(s) < 0) { out.push(s); } });
    return out;
  }
  /** the record of a scene saved from a project (the scene normalised through the project's size) */
  function record(scene, project, o) {
    o = o || {};
    var W = core(o), sc = clone(scene || {});
    if (W && W.normalize) { sc = W.normalize({ size: project && project.size, scenes: [sc] }).scenes[0]; }
    var now = Date.now();
    return { id: o.id || uid('ms'), title: str(o.title).trim() || str(sc.title).trim() || 'Scene', tags: cleanTags(o.tags), scene: sc,
      size: (project && project.size) || 'hd', board: (project && project.board) || 'white', palette: project && project.palette ? project.palette.slice() : null,
      font: (project && project.font) || null, style: project && project.style ? clone(project.style) : null, thumb: str(o.thumb), createdAt: o.createdAt || now, updatedAt: now };
  }
  /** a copy of a saved scene with new ids (scene + elements), ready to insert into any project */
  function renewIds(scene) {
    var s = clone(scene || {}), used = {};
    s.id = uid('s');
    s.elements = (s.elements || []).map(function (e) { var n = Object.assign({}, e); var id = uid('e'); while (used[id]) { id = uid('e'); } used[id] = 1; n.id = id; return n; });
    return s;
  }
  function matches(rec, q) {
    var words = str(q).toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) { return true; }
    var hay = (str(rec.title) + ' ' + (rec.tags || []).join(' ') + ' ' + str(rec.scene && rec.scene.narration)).toLowerCase();
    return words.every(function (w) { return hay.indexOf(w) >= 0; });
  }
  function exportJson(recs) { return JSON.stringify({ format: 'sne-whiteboard-scenes', v: 1, scenes: (recs || []).map(function (r) { return r; }) }, null, 2); }
  /** records of an exported file (new ids, scenes normalised) */
  function parseImport(text, o) {
    var d;
    try { d = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { throw new Error('Not a scenes file: ' + e.message); }
    if (!isObj(d) || (d.format && d.format !== 'sne-whiteboard-scenes') || !Array.isArray(d.scenes)) { throw new Error('Not a scenes file.'); }
    return d.scenes.filter(function (r) { return isObj(r) && isObj(r.scene); }).map(function (r) {
      return record(r.scene, { size: r.size, board: r.board, palette: r.palette, font: r.font, style: r.style }, { title: r.title, tags: r.tags, thumb: /^data:image\//.test(str(r.thumb)) ? r.thumb : '', core: o && o.core });
    });
  }

  function put(rec, idb) { return tx(idb, 'readwrite', function (st) { return st.put(rec); }).then(function () { return rec; }); }
  function all(idb) { return tx(idb, 'readonly', function (st) { return st.getAll(); }).then(function (l) { return (l || []).sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); }); }); }
  function get(id, idb) { return tx(idb, 'readonly', function (st) { return st.get(id); }); }
  function del(id, idb) { return tx(idb, 'readwrite', function (st) { return st.delete(id); }); }

  // ── UI (left panel → Templates tab → ⭐ My scenes) ──
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) { return; }
      if (k === 'text') { n.textContent = str(v); } else if (k === 'class') { n.className = v; } else if (k.indexOf('on') === 0 && typeof v === 'function') { n.addEventListener(k.slice(2), v); } else if (k === 'value') { n.value = v; } else { n.setAttribute(k, v === true ? '' : str(v)); }
    });
    (kids || []).forEach(function (c) { if (c != null) { n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); } });
    return n;
  }
  function btn(text, fn, o) { o = o || {}; return el('button', { type: 'button', class: 'sne-btn sne-btn--' + (o.variant || 'ghost') + ' sne-btn--sm', text: text, title: o.title || null, 'aria-label': o.label || null, onclick: fn }); }
  function say(app, t, k) { if (app && app.toast) { app.toast(t, k); } }
  function prompt(o) { return root.SNEDialog && root.SNEDialog.prompt ? root.SNEDialog.prompt(o) : Promise.resolve(root.prompt(o.text || o.title, o.value || '')); }

  /** a thumbnail of a scene (its last frame, without the hand) */
  function thumbOf(scene, project, o) {
    var W = core(o), E = (o && o.engine) || (root && root.SNEWhiteboardEngine);
    if (!W || !E || !E.frameSvg) { return ''; }
    try {
      var p = Object.assign({}, project, { hand: 'none', captions: { on: false, style: 'bar' }, canvas: 'scenes', scenes: [Object.assign({}, scene, { transition: 'none' })] });
      var tl = W.projectTimeline(p), Sz = W.sizeOf(p);
      return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(E.frameSvg(p, tl.scenes[0].end - 1, { width: 320, height: Math.round(320 * Sz.h / Sz.w) }));
    } catch (e) { return ''; }
  }
  /** ⭐ Save the selected scene: asks for a title + tags */
  function saveCurrent(app) {
    var p = app.project(), s = app.curScene ? app.curScene() : p.scenes[0];
    return prompt({ title: '⭐ Save scene to my library', text: 'A name for the scene (tags after a "#", e.g. "Incident steps #itsm #process")', input: 'text', value: s.title || 'Scene' }).then(function (v) {
      if (v === null || v === undefined || v === false) { return null; }
      var parts = str(v).split('#'), title = parts.shift().trim() || s.title || 'Scene';
      var rec = record(s, p, { title: title, tags: parts, thumb: thumbOf(s, p) });
      return put(rec).then(function (r) { say(app, '⭐ "' + r.title + '" saved to My scenes.', 'success'); return r; });
    }).catch(function (e) { say(app, 'The scene could not be saved: ' + (e && e.message || e), 'danger'); return null; });
  }
  /** insert a saved scene after the selected one (new ids; one undo step) */
  function insert(app, rec) {
    var sc = renewIds(rec.scene), after = app.curScene ? app.curScene().id : null;
    app.commit(function (d) {
      var i = after ? d.scenes.map(function (x) { return x.id; }).indexOf(after) : d.scenes.length - 1;
      d.scenes.splice(i + 1, 0, sc);
    });
    if (app.selectScene) { app.selectScene(sc.id, true); }
    say(app, '＋ "' + rec.title + '" inserted.', 'success');
    return sc;
  }
  /** render ⭐ My scenes into a container */
  function render(container, app) {
    if (!container) { return Promise.resolve(); }
    var q = container.__wbwQ || '';
    return all().then(function (recs) {
      while (container.firstChild) { container.removeChild(container.firstChild); }
      var search = el('input', { class: 'sne-input', type: 'search', placeholder: 'Search my scenes (title, #tag, narration)', 'aria-label': 'Search my scenes', value: q });
      search.addEventListener('input', function () { container.__wbwQ = search.value; draw(); });
      var grid = el('div', { class: 'wbw-ms-grid' });
      var imp = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
      imp.addEventListener('change', function () {
        var f = imp.files && imp.files[0]; if (!f) { return; }
        f.text().then(function (t) { var list = parseImport(t); return list.reduce(function (pp, r) { return pp.then(function () { return put(r); }); }, Promise.resolve()).then(function () { say(app, list.length + ' scene' + (list.length === 1 ? '' : 's') + ' imported.', 'success'); render(container, app); }); })
          .catch(function (e) { say(app, e.message, 'danger'); });
      });
      container.appendChild(el('div', { class: 'wbw-ms-head' }, [el('strong', { text: '⭐ My scenes' }), el('span', { class: 'sne-badge', text: String(recs.length) }),
        el('span', { class: 'wbw-grow' }),
        btn('＋ Save', function () { saveCurrent(app).then(function (r) { if (r) { render(container, app); } }); }, { title: 'Save the selected scene to My scenes' }),
        recs.length ? btn('⬇', function () { var b = new Blob([exportJson(recs)], { type: 'application/json' }); if (app.download) { app.download(b, 'whiteboard-my-scenes.json'); } }, { title: 'Export my scenes (JSON)', label: 'Export my scenes' }) : null,
        btn('⬆', function () { imp.value = ''; imp.click(); }, { title: 'Import scenes (JSON)', label: 'Import scenes' }), imp]));
      container.appendChild(search);
      container.appendChild(grid);
      function draw() {
        while (grid.firstChild) { grid.removeChild(grid.firstChild); }
        var shown = recs.filter(function (r) { return matches(r, search.value); });
        if (!shown.length) { grid.appendChild(el('p', { class: 'wb-hint', text: recs.length ? 'No saved scene matches.' : 'Save a scene with ⭐ to reuse it in any project.' })); return; }
        shown.forEach(function (r) {
          grid.appendChild(el('div', { class: 'wbw-ms' }, [
            el('img', { alt: 'Preview of ' + r.title, src: r.thumb || null, title: 'Insert after the selected scene', onclick: function () { insert(app, r); } }),
            el('div', { class: 'wbw-ms-title', text: r.title }),
            r.tags.length ? el('div', { class: 'wbw-ms-tags', text: r.tags.map(function (t) { return '#' + t; }).join(' ') }) : null,
            el('div', { class: 'wb-tpl-actions' }, [btn('＋ Insert', function () { insert(app, r); }, { variant: 'secondary', title: 'Insert after the selected scene' }),
              btn('🗑', function () {
                var ask = root.SNEUI && root.SNEUI.confirm ? root.SNEUI.confirm('Delete "' + r.title + '" from My scenes?', { title: 'Delete scene', danger: true, okLabel: 'Delete' }) : Promise.resolve(root.confirm('Delete?'));
                ask.then(function (ok) { if (ok) { del(r.id).then(function () { render(container, app); }); } });
              }, { title: 'Delete from My scenes', label: 'Delete ' + r.title })])
          ]));
        });
      }
      draw();
    }, function (e) {
      while (container.firstChild) { container.removeChild(container.firstChild); }
      container.appendChild(el('p', { class: 'wb-hint', text: 'My scenes could not be read: ' + (e && e.message || e) }));
    });
  }

  return { DB_NAME: DB_NAME, DB_VERSION: DB_VERSION, PROJECTS: PROJECTS, SCENES: SCENES, upgrade: upgrade, openDb: openDb,
    record: record, renewIds: renewIds, matches: matches, cleanTags: cleanTags, exportJson: exportJson, parseImport: parseImport,
    put: put, all: all, get: get, del: del, thumbOf: thumbOf, saveCurrent: saveCurrent, insert: insert, render: render,
    _reset: function () { dbps = []; } };
});
