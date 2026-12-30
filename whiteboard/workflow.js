/**
 * ✏️ Whiteboard — workflow & sharing glue on the page (window.SNEWhiteboardWorkflow). Loaded before app.js; it starts
 * once window.WhiteboardApp has a project and only uses the app's public API (commit, openProject, player, db …) plus a
 * few hooks app.js calls: viewProject (fast preview), projectMenuItems (📁 Project menu).
 *
 *  - 🏠 Start screen: recent projects with thumbnails (open, ✎ rename, ⧉ duplicate, 🗑 delete), "Start from an example"
 *    (whiteboard/starters.js), a blank project, ✨ Make a video. Shown by itself when the open project is still empty.
 *  - ⭐ My scenes (whiteboard/scene-store.js) in the Templates tab + a ⭐ button next to the scene actions.
 *  - Quick preview: ▶ Scene (only the selected scene, 🔁 loop), ⚡ fast preview (no sketch / texture while editing),
 *    🪟 mini preview (a small second player looping the selected scene), J / K / L = back / play-pause / forward.
 *  - Sharing (Export dialog): 🌐 HTML player, 🎓 LMS package (ZIP), 🖥 Presenter with animation (share-export.js).
 *  - 💾 autosave indicator, ⬇ export all projects (ZIP of JSON files).
 * Prefs in localStorage `sne-whiteboard-workflow` {fast, loop, mini, startScreen}. DOM via createElement / textContent.
 */
(function (root) {
  'use strict';
  var PREF_KEY = 'sne-whiteboard-workflow';

  function str(x) { return x == null ? '' : String(x); }
  function prefs(patch) {
    var p = {};
    try { p = JSON.parse(root.localStorage.getItem(PREF_KEY) || '{}') || {}; } catch (e) { p = {}; }
    if (patch) { Object.assign(p, patch); try { root.localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch (e) { /* full */ } }
    return p;
  }
  /** the project as the editor's player shows it: in ⚡ fast preview without sketchiness / texture filters */
  function viewProject(p) {
    if (!p || !prefs().fast) { return p; }
    return Object.assign({}, p, { style: Object.assign({}, p.style || {}, { sketch: 0, texture: 'clean' }) });
  }
  /** an empty project: one scene, nothing drawn, no narration */
  function isEmpty(p) { return !!p && p.scenes.length === 1 && !p.scenes[0].elements.length && !str(p.scenes[0].narration).trim(); }

  var api = { viewProject: viewProject, isEmpty: isEmpty, PREF_KEY: PREF_KEY, projectMenuItems: function () { return []; } };
  root.SNEWhiteboardWorkflow = api;
  if (typeof document === 'undefined') { return; }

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
  function btn(text, fn, o) { o = o || {}; return el('button', { type: 'button', id: o.id || null, class: 'sne-btn sne-btn--' + (o.variant || 'ghost') + ' sne-btn--sm' + (o.cls ? ' ' + o.cls : ''), text: text, title: o.title || null, 'aria-label': o.label || null, 'aria-pressed': o.pressed == null ? null : (o.pressed ? 'true' : 'false'), disabled: !!o.disabled, onclick: fn }); }
  function App() { return root.WhiteboardApp; }
  function W() { return root.SNEWhiteboard; }
  function Eng() { return root.SNEWhiteboardEngine; }
  function toast(t, k) { var a = App(); if (a && a.toast) { a.toast(t, k); } }
  function download(blob, name) {
    var a = App(); if (a && a.download) { a.download(blob, name); return; }
    var l = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.appendChild(l); l.click(); l.remove();
  }
  function confirmBox(text, o) { return root.SNEUI && root.SNEUI.confirm ? root.SNEUI.confirm(text, o || {}) : Promise.resolve(root.confirm(text)); }
  function promptBox(o) { return root.SNEDialog && root.SNEDialog.prompt ? root.SNEDialog.prompt(o) : Promise.resolve(root.prompt(o.text || o.title, o.value || '')); }
  function uid(p) { return (p || 'wb') + Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36); }
  function safeName(t) { return (str(t).trim() || 'whiteboard').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_'); }
  function fmtAgo(ts) {
    var d = Date.now() - (ts || 0), m = Math.round(d / 60000);
    if (m < 1) { return 'just now'; } if (m < 60) { return m + ' min ago'; }
    var h = Math.round(m / 60); if (h < 24) { return h + ' h ago'; }
    return new Date(ts).toLocaleDateString();
  }

  // ── 🏠 start screen ──
  var startDlg = null;
  function openStart(o) {
    o = o || {};
    var app = App(), St = root.SNEWhiteboardStarters;
    if (startDlg) { try { startDlg.close(); } catch (e) { /* closed */ } startDlg.remove(); }
    var recent = el('div', { class: 'wbw-cards', role: 'list', 'aria-label': 'Recent projects' });
    var examples = el('div', { class: 'wbw-cards', role: 'list', 'aria-label': 'Examples' });
    var show = el('input', { type: 'checkbox', checked: prefs().startScreen !== false });
    show.addEventListener('change', function () { prefs({ startScreen: show.checked }); });
    var dlg = startDlg = el('dialog', { class: 'wb-dialog wb-dialog--wide wbw-start', 'aria-labelledby': 'wbw-start-title' }, [el('div', { class: 'wb-form' }, [
      el('div', { class: 'wb-dialog-head' }, [el('h2', { id: 'wbw-start-title', class: 'wb-dialog-title', text: '✏️ Whiteboard animation' }),
        el('div', { class: 'wb-actions' }, [btn('＋ Blank project', function () { close(); app.saveNow().then(app.newProject); }, { variant: 'secondary' }),
          btn('✨ Make a video…', function () { close(); app.openMake(); }, { variant: 'primary' })])]),
      el('h3', { class: 'wbw-h', text: 'Recent projects' }), recent,
      el('h3', { class: 'wbw-h', id: 'wbw-examples-h', text: '⭐ Start from an example' }),
      el('p', { class: 'wb-hint', text: 'Complete videos with narration, characters, camera moves and transitions — opening one makes your own copy.' }), examples,
      el('div', { class: 'wb-dialog-actions' }, [el('label', { class: 'wb-check wbw-grow' }, [show, ' Show this when the open project is empty']),
        btn('⬇ Export all projects (ZIP)', exportAll, { title: 'Every project as a .whiteboard.json file in one ZIP' }), btn('Close', close, { variant: 'secondary' })])
    ])]);
    function close() { try { dlg.close(); } catch (e) { /* closed */ } }
    dlg.addEventListener('close', function () { dlg.remove(); if (startDlg === dlg) { startDlg = null; } });
    document.body.appendChild(dlg);
    try { dlg.showModal(); } catch (e) { dlg.setAttribute('open', ''); }
    // examples
    if (St) {
      St.list().forEach(function (s) {
        var img = el('img', { alt: '', class: 'wbw-card-img' });
        var card = el('button', { type: 'button', role: 'listitem', class: 'wbw-card', 'data-starter': s.id, title: s.description, onclick: function () { openStarter(s.id); close(); } }, [
          img, el('span', { class: 'wbw-card-body' }, [el('strong', { text: s.emoji + ' ' + s.title }), el('small', { text: s.scenes + ' scenes · ' + s.description })])]);
        examples.appendChild(card);
        setTimeout(function () { try { img.src = St.thumbnail(St.build(s.id)); } catch (e) { /* no thumb */ } }, 0);
      });
    } else { examples.appendChild(el('p', { class: 'wb-hint', text: 'The examples are not loaded.' })); }
    drawRecent(recent, close);
    if (o.examples) { setTimeout(function () { var h = $('wbw-examples-h'); if (h && h.scrollIntoView) { h.scrollIntoView({ block: 'start' }); } }, 50); }
    return dlg;
  }
  function drawRecent(box, close) {
    var app = App();
    app.saveNow().then(app.db.all).then(function (all) {
      clear(box);
      var list = (all || []).slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
      if (!list.length) { box.appendChild(el('p', { class: 'wb-hint', text: 'No projects yet — start blank, from an example or let ✨ make one.' })); return; }
      list.forEach(function (r) {
        var t = (r.project && r.project.title) || 'Untitled', cur = app.project() && r.id === app.project().id;
        var title = el('strong', { text: t });
        var card = el('div', { role: 'listitem', class: 'wbw-card wbw-card--recent' + (cur ? ' is-on' : '') }, [
          el('button', { type: 'button', class: 'wbw-card-open', title: 'Open "' + t + '"', onclick: function () { close(); app.openProject(r.project, { meta: r.meta }); } }, [
            el('img', { alt: '', class: 'wbw-card-img', src: r.thumb || null }),
            el('span', { class: 'wbw-card-body' }, [title, el('small', { text: ((r.project && r.project.scenes) || []).length + ' scenes · ' + fmtAgo(r.updatedAt) + (cur ? ' · open now' : '') })])]),
          el('div', { class: 'wbw-card-actions' }, [
            btn('✎', function () { renameProject(r).then(function (n) { if (n) { title.textContent = n; } }); }, { title: 'Rename', label: 'Rename ' + t }),
            btn('⧉', function () { duplicateProject(r).then(function () { drawRecent(box, close); }); }, { title: 'Duplicate', label: 'Duplicate ' + t }),
            btn('🗑', function () {
              confirmBox('Delete "' + t + '"? This cannot be undone.', { title: 'Delete project', danger: true, okLabel: 'Delete' }).then(function (ok) {
                if (!ok) { return; }
                if (cur) { close(); app.saveNow().then(app.newProject).then(function () { return app.db.del(r.id); }); return; }
                app.db.del(r.id).then(function () { drawRecent(box, close); });
              });
            }, { title: 'Delete', label: 'Delete ' + t })])
        ]);
        box.appendChild(card);
      });
    }, function (e) { clear(box); box.appendChild(el('p', { class: 'wb-hint', text: 'Projects could not be read: ' + (e && e.message || e) })); });
  }
  function renameProject(r) {
    var app = App(), t = (r.project && r.project.title) || '';
    return promptBox({ title: '✎ Rename project', text: 'New title', input: 'text', value: t }).then(function (v) {
      if (v === null || v === undefined || v === false || !str(v).trim()) { return null; }
      var nt = str(v).trim();
      if (app.project() && app.project().id === r.id) { app.commit(function (d) { d.title = nt; }); return app.saveNow().then(function () { return nt; }); }
      r.project.title = nt;
      return app.db.put({ id: r.id, project: r.project, meta: r.meta, updatedAt: Date.now(), thumb: r.thumb }).then(function () { return nt; });
    });
  }
  function duplicateProject(r) {
    var app = App(), c = JSON.parse(JSON.stringify(r.project));
    c.id = uid('wb'); c.title = (c.title || 'Whiteboard') + ' (copy)';
    return app.db.put({ id: c.id, project: c, meta: r.meta, updatedAt: Date.now(), thumb: r.thumb }).then(function () { toast('⧉ "' + c.title + '" made.', 'success'); });
  }
  function openStarter(id) {
    var app = App(), St = root.SNEWhiteboardStarters;
    try {
      var p = St.build(id);
      return app.saveNow().then(function () { app.openProject(p, { save: true }); toast('⭐ "' + p.title + '": ' + p.scenes.length + ' scenes — press ▶ Play.', 'success'); return p; });
    } catch (e) { toast('The example could not be opened: ' + (e && e.message || e), 'danger'); return Promise.resolve(null); }
  }
  function exportAll() {
    var app = App();
    if (!root.JSZip) { toast('The ZIP writer (libs/jszip) is not loaded.', 'danger'); return Promise.resolve(); }
    return app.saveNow().then(app.db.all).then(function (all) {
      var zip = new root.JSZip(), names = {}, index = [];
      (all || []).forEach(function (r) {
        var base = safeName(r.project && r.project.title), n = base, k = 2;
        while (names[n.toLowerCase()]) { n = base + ' (' + k++ + ')'; }
        names[n.toLowerCase()] = 1;
        zip.file(n + '.whiteboard.json', W().toJSON(r.project));
        index.push({ file: n + '.whiteboard.json', id: r.id, title: (r.project && r.project.title) || '', scenes: ((r.project && r.project.scenes) || []).length, updatedAt: r.updatedAt || 0 });
      });
      zip.file('index.json', JSON.stringify({ format: 'sne-whiteboard-projects', v: 1, projects: index }, null, 2));
      return zip.generateAsync({ type: 'blob' }).then(function (b) { download(b, 'whiteboard-projects.zip'); toast('⬇ ' + index.length + ' project' + (index.length === 1 ? '' : 's') + ' exported.', 'success'); });
    }).catch(function (e) { toast('Export failed: ' + (e && e.message || e), 'danger'); });
  }
  api.projectMenuItems = function () {
    return [null,
      ['🏠 Start screen…', function () { openStart(); }],
      ['⭐ Start from an example…', function () { openStart({ examples: true }); }],
      ['✎ Rename…', function () { var a = App(); renameProject({ id: a.project().id, project: a.project() }); }],
      ['⬇ Export all projects (ZIP)', exportAll]];
  };

  // ── quick preview ──
  var scenePrev = null;
  function stopScenePreview() { if (scenePrev) { scenePrev.off(); scenePrev = null; } setBtn('wbw-scene-play', false); }
  function previewScene(loop) {
    var app = App(), pl = app.player(), s = app.curScene ? app.curScene() : app.project().scenes[0];
    if (scenePrev) { var was = pl.isPlaying(); stopScenePreview(); if (was) { app.togglePlay(); } return; }
    var e = app.sceneEntry ? app.sceneEntry(s.id) : null;
    if (!e) { return; }
    loop = loop == null ? !!prefs().loop : loop;
    var offT = pl.on('time', function (t) {
      if (!scenePrev) { return; }
      if (t >= e.end - 30 || t < e.start - 30) {
        if (scenePrev.loop && t >= e.end - 30) { app.playFrom(e.start); return; }
        if (pl.isPlaying()) { app.togglePlay(); }
        stopScenePreview();
      }
    });
    var offE = pl.on('end', function () { if (scenePrev && scenePrev.loop) { app.playFrom(e.start); } else { stopScenePreview(); } });
    scenePrev = { loop: loop, off: function () { offT(); offE(); } };
    setBtn('wbw-scene-play', true);
    app.playFrom(e.start);
  }
  function setBtn(id, on) { var b = $(id); if (b) { b.classList.toggle('is-on', !!on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); } }
  function setFast(on) {
    prefs({ fast: !!on }); setBtn('wbw-fast', on);
    var app = App(); if (app && app.player()) { var t = app.player().time(); app.player().setProject(viewProject(app.project())); app.player().seek(t); }
    toast(on ? '⚡ Fast preview: lines drawn clean while you edit (exports keep the hand-drawn look).' : 'Full hand-drawn preview.', 'info');
  }
  function jkl(ev) {
    var t = ev.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (typing || ev.ctrlKey || ev.metaKey || ev.altKey || document.querySelector('dialog[open]')) { return; }
    var app = App(); if (!app || !app.player || !app.player()) { return; }
    var k = ev.key, pl = app.player();
    if (k !== 'j' && k !== 'J' && k !== 'k' && k !== 'K' && k !== 'l' && k !== 'L') { return; }
    ev.preventDefault();
    if (k === 'k' || k === 'K') { app.togglePlay(); return; }
    var tl = pl.timeline(), now = pl.time(), dir = k === 'l' || k === 'L' ? 1 : -1;
    if (ev.shiftKey) {
      var starts = tl.scenes.map(function (s) { return s.start; }), target = dir > 0 ? starts.filter(function (s) { return s > now + 50; })[0] : starts.filter(function (s) { return s < now - 300; }).pop();
      app.seek(target == null ? (dir > 0 ? pl.duration() : 0) : target); return;
    }
    app.seek(Math.max(0, Math.min(pl.duration(), now + dir * 2000)));
  }
  // 🪟 mini preview: a second player looping the selected scene
  var mini = null;
  function toggleMini(on) {
    on = on == null ? !mini : on; prefs({ mini: on }); setBtn('wbw-mini', on);
    if (!on) { if (mini) { clearInterval(mini.timer); mini.player.destroy(); mini.box.remove(); mini = null; } return; }
    if (mini) { return; }
    var holder = el('div', { class: 'wbw-mini-stage' });
    var box = el('div', { class: 'wbw-mini', role: 'region', 'aria-label': 'Mini preview of the selected scene' }, [
      el('div', { class: 'wbw-mini-bar', title: 'Drag to move' }, [el('span', { text: '🪟 Mini preview' }), btn('✕', function () { toggleMini(false); }, { title: 'Close the mini preview', label: 'Close the mini preview' })]), holder]);
    var center = document.querySelector('.wb-center') || document.body;
    center.appendChild(box);
    var bar = box.querySelector('.wbw-mini-bar');
    bar.addEventListener('pointerdown', function (ev) {
      if (ev.target.closest('button')) { return; }
      ev.preventDefault();
      var r0 = box.getBoundingClientRect(), c0 = center.getBoundingClientRect(), dx = ev.clientX - r0.left, dy = ev.clientY - r0.top;
      function mv(e2) {
        var x = Math.max(0, Math.min(c0.width - r0.width, e2.clientX - c0.left - dx)), y = Math.max(0, Math.min(c0.height - r0.height, e2.clientY - c0.top - dy));
        box.style.left = Math.round(x) + 'px'; box.style.top = Math.round(y) + 'px'; box.style.right = 'auto';
      }
      function up() { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); prefs({ miniPos: { left: box.style.left, top: box.style.top } }); }
      document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up);
    });
    var mp = prefs().miniPos; if (mp && /^\d+px$/.test(mp.left) && /^\d+px$/.test(mp.top)) { box.style.left = mp.left; box.style.top = mp.top; box.style.right = 'auto'; }
    var app = App();
    var pl = Eng().createPlayer(holder, viewProject(app.project()), { interactive: false });
    mini = { box: box, player: pl, ref: app.project(), scene: null, timer: null };
    function sync() {
      if (!mini) { return; }
      var p = app.project(), s = app.curScene ? app.curScene() : p.scenes[0];
      if (p !== mini.ref) { mini.ref = p; pl.setProject(viewProject(p)); mini.scene = null; }
      var e = pl.timeline().scenes.filter(function (x) { return x.id === s.id; })[0];
      if (!e) { return; }
      if (mini.scene !== s.id) { mini.scene = s.id; pl.seek(e.start); if (!pl.isPlaying()) { pl.play(); } }
      if (pl.time() >= e.end - 30 || pl.time() < e.start) { pl.seek(e.start); if (!pl.isPlaying()) { pl.play(); } }
      if (!pl.isPlaying()) { pl.play(); }
    }
    pl.on('end', function () { if (mini) { mini.scene = null; } });
    mini.timer = setInterval(sync, 400);
    sync();
  }

  // ── sharing ──
  function exportHtml() {
    var app = App(), Sh = root.SNEWhiteboardShare;
    var pr = app.progress ? app.progress('🌐 Making the HTML player…') : null;
    if (pr) { pr.set('Packing the project and the player into one file…', 0.3); }
    return Sh.exportHtml(app.project()).then(function (r) {
      if (pr) { pr.close(); }
      download(new Blob([r.html], { type: 'text/html' }), r.name);
      toast('🌐 ' + r.name + ' saved (' + Math.round(r.html.length / 1024) + ' KB) — it plays in any browser, offline.' + (app.project().voice && app.project().voice.on ? ' The voice-over is not inside (captions are).' : ''), 'success');
      return r;
    }, function (e) { if (pr) { pr.close(); } toast('HTML export failed: ' + (e && e.message || e), 'danger'); });
  }
  function exportLms() {
    var app = App(), Sh = root.SNEWhiteboardShare;
    var pr = app.progress ? app.progress('🎓 Making the LMS package…') : null;
    if (pr) { pr.set('index.html + README in a ZIP…', 0.3); }
    return Sh.exportLms(app.project()).then(function (r) {
      if (pr) { pr.close(); }
      download(r.blob, r.name); toast('🎓 ' + r.name + ' saved — upload it as a web package with index.html as the start page.', 'success'); return r;
    }, function (e) { if (pr) { pr.close(); } toast('LMS export failed: ' + (e && e.message || e), 'danger'); });
  }
  function exportPresenter() {
    var app = App(), Sh = root.SNEWhiteboardShare;
    var pr = app.progress ? app.progress('🖥 Making animated slides…') : null;
    if (pr) { pr.set('One picture per element, in the drawing order…', 0.2); }
    return new Promise(function (resolve) { setTimeout(resolve, 30); }).then(function () {
      var r = Sh.presenterDeck(app.project(), { narrationMs: app.state && app.narrationMap ? app.narrationMap(app.state().audio) : null });
      if (pr) { pr.close(); }
      r.notes.forEach(function (n) { toast(n, 'info'); });
      if (!root.SNEHandoff) { download(new Blob([JSON.stringify(r.deck)], { type: 'application/json' }), safeName(app.project().title) + '.presenter.json'); return r; }
      return root.SNEHandoff.openFiles('presenter', [{ name: safeName(app.project().title) + '.json', data: JSON.stringify(r.deck), mime: 'application/json' }]).then(function () { return r; });
    }).catch(function (e) { if (pr) { pr.close(); } toast('Could not make the slides: ' + (e && e.message || e), 'danger'); });
  }
  function closeExportDlg() { var d = $('wb-export-dlg'); if (d && d.open) { try { d.close(); } catch (e) { d.removeAttribute('open'); } } }

  // ── 💾 autosave indicator ──
  function watchSaves() {
    var st = $('wb-status'); if (!st || !root.MutationObserver) { return; }
    var ind = el('span', { id: 'wbw-save', class: 'wbw-save', role: 'status', 'aria-live': 'polite', title: 'Projects are saved in this browser automatically' });
    st.parentNode.insertBefore(ind, st);
    function upd() {
      var t = st.textContent || '';
      st.classList.toggle('wbw-quiet', /^(Saved|Changed…?)$/.test(t.trim()));
      if (/^Saved/.test(t)) { ind.className = 'wbw-save is-saved'; ind.textContent = '✓ Saved ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
      else if (/^Changed/.test(t)) { ind.className = 'wbw-save is-dirty'; ind.textContent = '● Saving…'; }
      else if (/^Not saved/.test(t)) { ind.className = 'wbw-save is-err'; ind.textContent = '⚠ Not saved'; ind.title = t; }
    }
    new MutationObserver(upd).observe(st, { childList: true, characterData: true, subtree: true });
    upd();
  }

  // ── wiring ──
  function wire() {
    var app = App(), p = prefs();
    var tr = document.querySelector('.wb-transport');
    if (tr) {
      tr.appendChild(btn('▶ Scene', function (ev) { previewScene(ev && ev.shiftKey ? !prefs().loop : null); }, { id: 'wbw-scene-play', title: 'Preview only the selected scene (Shift = the other loop setting)', pressed: false }));
      tr.appendChild(btn('🔁', function () { var on = !prefs().loop; prefs({ loop: on }); setBtn('wbw-loop', on); if (scenePrev) { scenePrev.loop = on; } }, { id: 'wbw-loop', cls: 'wb-icon-btn', title: 'Loop the scene preview', label: 'Loop the scene preview', pressed: !!p.loop }));
      tr.appendChild(btn('⚡', function () { setFast(!prefs().fast); }, { id: 'wbw-fast', cls: 'wb-icon-btn', title: 'Fast preview while editing: clean lines, no sketch or texture (the exports keep the look)', label: 'Fast preview', pressed: !!p.fast }));
      tr.appendChild(btn('🪟', function () { toggleMini(); }, { id: 'wbw-mini', cls: 'wb-icon-btn', title: 'Mini preview: loops the selected scene while you edit', label: 'Mini preview', pressed: false }));
      tr.appendChild(el('span', { class: 'wbw-kbd', title: 'J = 2 s back · K = play / pause · L = 2 s forward (Shift = previous / next scene)', text: 'J K L' }));
    }
    var sa = document.querySelector('.wb-scene-actions');
    if (sa) { sa.appendChild(btn('⭐', function () { root.SNEWhiteboardSceneStore.saveCurrent(app).then(function () { renderMyScenes(); }); }, { id: 'wbw-scene-save', title: 'Save the selected scene to My scenes (reuse it in any project)', label: 'Save scene to my library' })); }
    var tp = $('wb-lpane-templates');
    if (tp) { var box = el('section', { id: 'wbw-myscenes', class: 'wbw-myscenes', 'aria-label': 'My scenes' }); tp.insertBefore(box, tp.firstChild); }
    var lt = $('wb-ltab-templates'); if (lt) { lt.addEventListener('click', renderMyScenes); }
    var tb = $('wb-templates-btn'); if (tb) { tb.addEventListener('click', renderMyScenes); }
    if (tp && !tp.hidden) { renderMyScenes(); }
    var send = document.querySelector('#wb-export-dlg .wb-send');
    if (send) {
      send.appendChild(btn('🌐 HTML player', function () { closeExportDlg(); exportHtml(); }, { id: 'wbw-exp-html', title: 'One .html file that plays the video anywhere, offline (play, scrub, captions, scenes, full screen)' }));
      send.appendChild(btn('🎓 LMS package (ZIP)', function () { closeExportDlg(); exportLms(); }, { id: 'wbw-exp-lms', title: 'The HTML player as index.html in a ZIP for a learning platform (no SCORM)' }));
      send.appendChild(btn('🖥 Presenter with animation', function () { closeExportDlg(); exportPresenter(); }, { id: 'wbw-exp-presenter', title: 'One slide per scene; every element its own picture that appears in the drawing order; narration as notes' }));
    }
    var pt = $('wb-tab-project'); if (pt) { /* the 🎨 Brand section is part of the Project panel (app.js hook) */ void pt; }
    document.addEventListener('keydown', jkl);
    watchSaves();
    if (p.mini) { setTimeout(function () { toggleMini(true); }, 300); }
    if (p.fast) { setBtn('wbw-fast', true); }
    if (p.startScreen !== false && isEmpty(app.project())) { setTimeout(function () { if (isEmpty(App().project()) && !document.querySelector('dialog[open]')) { openStart(); } }, 400); }
  }
  function renderMyScenes() {
    var box = $('wbw-myscenes'), Ss = root.SNEWhiteboardSceneStore;
    if (box && Ss) { Ss.render(box, App()); }
  }
  function boot(n) {
    var app = App();
    if (app && app.project && app.project() && app.player && app.player()) { wire(); return; }
    if ((n || 0) > 200) { return; }
    setTimeout(function () { boot((n || 0) + 1); }, 100);
  }
  Object.assign(api, { openStart: openStart, openStarter: openStarter, exportAll: exportAll, renameProject: renameProject, duplicateProject: duplicateProject,
    previewScene: previewScene, stopScenePreview: stopScenePreview, setFast: setFast, toggleMini: toggleMini, exportHtml: exportHtml, exportLms: exportLms,
    exportPresenter: exportPresenter, renderMyScenes: renderMyScenes, prefs: prefs, jkl: jkl });
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', function () { boot(0); }); } else { boot(0); }
})(typeof self !== 'undefined' ? self : this);
