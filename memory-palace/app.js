/*
 * 🏛 Memory palace — the page shell (browser). Classic script (window.PalaceApp). Owns the open palace, saving, undo, versions,
 * the views and the small services the view modules share (toast, confirm, banner). All data stays in this browser.
 *
 * Views are separate scripts: PalaceLibrary, PalaceBuild, PalaceWalk, PalaceReview, PalaceProgress, PalaceShare, PalaceGuide.
 * Each has render(host, app, opts) → {destroy()}|undefined. They read the palace with app.palace() and change it ONLY through
 * app.update(next, {label, coalesce, progress}) with a palace from the pure edit functions of SNEPalace (nothing is mutated).
 *
 * URL: ?palace=<id>&view=library|build|walk|review|progress|share|guide  ?topic=<text> (opens "New palace" with the topic)  ?embed=1
 */
(function (root) {
  'use strict';

  var D = root.PalaceDom, P = root.SNEPalace, L = root.SNEPalaceLearn, ST = root.SNEPalaceStore;
  var h = D.h, clear = D.clear;

  var VIEWS = ['library', 'build', 'walk', 'review', 'progress', 'share', 'guide'];
  var MODULES = { library: 'PalaceLibrary', build: 'PalaceBuild', walk: 'PalaceWalk', review: 'PalaceReview', progress: 'PalaceProgress', share: 'PalaceShare', guide: 'PalaceGuide' };
  var NEEDS_PALACE = { build: true, walk: true, review: true, progress: true };
  var UNDO_LIMIT = 100;

  var S = {
    store: null, recs: [], cur: null, palace: null, view: 'library', viewOpts: {}, revs: {}, undo: [], redo: [], listeners: [],
    saveState: '', lastVersionAt: 0, params: {}, embed: false, conflict: null, active: null, autosave: null, clock: null, banners: {}, ready: false, unsubscribe: null
  };

  function now() { return S.clock ? S.clock() : Date.now(); }
  function noop() { /* nothing to do */ }
  function reportError(e) { try { console.error(e); } catch (x) { /* no console */ } }
  function msgOf(e) { return String((e && e.message) || e || 'Something went wrong.'); }

  // ── events ──────────────────────────────────────────────────────────────────────────────────────
  function emit(ev) { S.listeners.slice().forEach(function (f) { try { f(ev); } catch (e) { reportError(e); } }); }
  function onChange(fn) { S.listeners.push(fn); return function () { S.listeners = S.listeners.filter(function (f) { return f !== fn; }); }; }

  // ── small services ──────────────────────────────────────────────────────────────────────────────
  function live() {
    var el = D.$('pal-live');
    if (!el) { el = h('div', { id: 'pal-live', class: 'sne-visually-hidden', role: 'status', 'aria-live': 'polite' }); document.body.appendChild(el); }
    return el;
  }
  function announce(text) { var el = live(); el.textContent = ''; setTimeout(function () { el.textContent = text; }, 30); }
  function toast(text, kind) {
    if (root.SNEUI && root.SNEUI.toast) { root.SNEUI.toast(text, { kind: kind || 'info' }); } else { announce(text); }
  }
  function confirmBox(text, o) {
    o = o || {};
    if (root.SNEUI && root.SNEUI.confirm) { return root.SNEUI.confirm(text, { title: o.title, okLabel: o.okLabel, cancelLabel: o.cancelLabel, danger: !!o.danger }); }
    return Promise.resolve(typeof root.confirm === 'function' ? root.confirm(text) : true);
  }
  function setSaved(state, text) {
    S.saveState = state;
    var el = D.$('pal-saved');
    if (!el) { return; }
    el.setAttribute('data-state', state);
    el.textContent = text || '';
  }
  function pref(key, def) { var p = ST.prefs.get(); return p[key] === undefined ? def : p[key]; }
  function setPref(patch) { return ST.prefs.set(patch); }

  // ── banners (storage warning, conflicts, other windows) ──────────────────────────────────────────
  function renderBanners() {
    var host = D.$('pal-banner');
    if (!host) { return; }
    clear(host);
    var keys = Object.keys(S.banners);
    host.hidden = !keys.length;
    keys.forEach(function (k) {
      var b = S.banners[k];
      var item = h('div', { class: 'pal-banner-item', 'data-kind': b.kind || 'warn', 'data-key': k }, [h('span', { text: b.text })]);
      (b.actions || []).forEach(function (a) { item.appendChild(D.btn(a.label, { size: 'sm', variant: a.variant || 'secondary', onClick: a.onClick })); });
      if (b.dismiss !== false) { item.appendChild(D.btn('✕', { size: 'sm', variant: 'ghost', ariaLabel: 'Dismiss', title: 'Dismiss', onClick: function () { clearBanner(k); } })); }
      host.appendChild(item);
    });
  }
  function banner(key, text, o) { S.banners[key] = Object.assign({ text: text }, o || {}); renderBanners(); }
  function clearBanner(key) { if (S.banners[key]) { delete S.banners[key]; renderBanners(); } }

  // ── library index ───────────────────────────────────────────────────────────────────────────────
  function sortRecs() { S.recs.sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); }); }
  function updateRec(rec) {
    var at = -1;
    S.recs.forEach(function (r, i) { if (r.id === rec.id) { at = i; } });
    if (at >= 0) { S.recs[at] = rec; } else { S.recs.push(rec); }
    if (S.cur && S.cur.id === rec.id) { S.cur = Object.assign({}, S.cur, rec); }
    sortRecs();
    emit({ kind: 'list' });
  }
  function refreshList() {
    return S.store.list().then(function (list) { S.recs = list; emit({ kind: 'list' }); updateHeader(); return list; }, function (e) { reportError(e); return S.recs; });
  }

  // ── header ──────────────────────────────────────────────────────────────────────────────────────
  function updateHeader() {
    var cur = D.$('pal-current');
    if (cur) {
      cur.hidden = !S.palace;
      cur.textContent = S.palace ? S.palace.title : '';
      if (S.palace) { cur.title = 'The open palace: ' + S.palace.title; }
    }
    try { document.title = (S.palace ? S.palace.title + ' — ' : '') + 'Memory palace'; } catch (e) { /* no title */ }
    var due = D.$('pal-due');
    if (due) {
      var n = 0;
      if (S.palace) { try { n = L.counts(S.palace, now()).due; } catch (e) { n = 0; } }
      else { S.recs.forEach(function (r) { if (!r.deletedAt) { n += ST.dueCount(r, now()); } }); }
      due.hidden = !n;
      due.textContent = String(n);
      due.title = n + ' station' + (n === 1 ? '' : 's') + ' due for review';
    }
  }

  // ── saving ──────────────────────────────────────────────────────────────────────────────────────
  function timeText(ms) { var d = new Date(ms); return D.pad(d.getHours()) + ':' + D.pad(d.getMinutes()); }
  function onSaved(res) {
    if (res && res.ok) {
      S.revs[res.rec.id] = res.rec.rev;
      updateRec(res.rec);
      if (!S.autosave.pending()) { setSaved('saved', 'Saved ' + timeText(now())); }
      if (S.conflict && S.palace && S.palace.id === res.rec.id) { S.conflict = null; clearBanner('conflict'); }
    } else if (res && res.conflict) {
      S.conflict = res.current;
      setSaved('error', 'Changed in another window');
      showConflict(res.current);
    }
  }
  function onSaveError(e) {
    setSaved('error', 'Not saved');
    banner('save', 'The palace could not be saved: ' + msgOf(e) + ' Export it (Share) to keep a copy.', { kind: 'warn' });
  }
  function saveNow() {
    return Promise.resolve(S.autosave.flush()).then(function () { return S.autosave.flush(); });
  }
  function showConflict(current) {
    var id = S.palace ? S.palace.id : '';
    banner('conflict', 'This palace was saved in another window or tab, so your newest changes were not written.', {
      kind: 'warn', dismiss: false,
      actions: [
        { label: 'Load the other version', onClick: function () { confirmBox('Load the saved version? Your unsaved changes in this window are lost.', { okLabel: 'Load it', danger: true }).then(function (ok) { if (ok) { S.autosave = makeAutosave(); open(id, { fresh: true, view: false }); } }); } },
        { label: 'Keep mine', variant: 'primary', onClick: function () { S.store.save(S.palace, { rev: current.rev, force: true }).then(function (r) { if (r.ok) { S.conflict = null; clearBanner('conflict'); onSaved(r); toast('Your version was saved.', 'success'); } }, onSaveError); } },
        { label: 'Save mine as a copy', onClick: function () { var copy = P.clone(S.palace, { title: S.palace.title + ' (my copy)', keepProgress: true }); clearBanner('conflict'); create(copy, { view: S.view }).then(function () { toast('Saved as a copy.', 'success'); }, onSaveError); } }
      ]
    });
  }
  function makeAutosave() {
    return ST.autosave({
      delay: 800,
      save: function (p) { return S.store.save(p, { rev: S.revs[p.id] }); },
      onResult: onSaved, onError: onSaveError
    });
  }

  // ── versions ────────────────────────────────────────────────────────────────────────────────────
  function takeVersion(p, o) {
    o = o || {};
    p = p || S.palace;
    if (!p) { return Promise.resolve(null); }
    S.lastVersionAt = now();
    return S.store.addVersion(p.id, p, { label: o.label || '', named: !!o.named, reason: o.reason || '' }).then(function (v) { emit({ kind: 'versions' }); return v; }, function (e) { reportError(e); return null; });
  }

  // ── editing ─────────────────────────────────────────────────────────────────────────────────────
  function pushUndo(prev, o) {
    var last = S.undo[S.undo.length - 1], t = now();
    if (o.coalesce && last && last.key === o.coalesce && t - last.at < 1500) { last.at = t; }
    else { S.undo.push({ palace: prev, label: o.label || 'Edit', key: o.coalesce || '', at: t }); }
    if (S.undo.length > UNDO_LIMIT) { S.undo.shift(); }
    S.redo = [];
  }
  /** Replace the open palace with an edited copy (from the pure functions of SNEPalace). Returns the new palace. */
  function update(next, o) {
    o = o || {};
    var prev = S.palace;
    if (!prev || !next || next === prev) { return prev; }
    if (!o.progress && !o.noUndo) { pushUndo(prev, o); }
    if (!o.noVersion && (o.version || (!o.progress && ST.versionDue(S.lastVersionAt, now())))) { takeVersion(prev, { reason: o.version === true ? (o.label || 'Before a change') : (o.version || 'Automatic') }); }
    S.palace = next;
    S.autosave.touch(next);
    setSaved('saving', 'Saving…');
    updateHeader();
    emit({ kind: 'palace', source: o.source || '', label: o.label || '', progress: !!o.progress, structural: !!o.structural });
    return next;
  }
  /** Replace the palace with something big (AI result, restore, import over it): a version of the old one is kept first. */
  function replace(next, o) {
    o = Object.assign({ version: true, structural: true }, o || {});
    return update(next, o);
  }
  function afterHistory(text) {
    S.autosave.touch(S.palace);
    setSaved('saving', 'Saving…');
    updateHeader();
    emit({ kind: 'palace', source: 'history', structural: true });
    announce(text);
  }
  function undo() {
    var e = S.undo.pop();
    if (!e) { toast('Nothing to undo.'); return false; }
    S.redo.push({ palace: S.palace, label: e.label });
    S.palace = e.palace;
    afterHistory('Undid: ' + e.label);
    return true;
  }
  function redo() {
    var e = S.redo.pop();
    if (!e) { toast('Nothing to redo.'); return false; }
    S.undo.push({ palace: S.palace, label: e.label, key: '', at: now() });
    S.palace = e.palace;
    afterHistory('Redid: ' + e.label);
    return true;
  }

  // ── opening / creating palaces ──────────────────────────────────────────────────────────────────
  function open(id, o) {
    o = o || {};
    return saveNow().then(function () { return S.store.get(id); }).then(function (rec) {
      if (!rec) { toast('That palace was not found.', 'warning'); return null; }
      S.palace = P.normalize(rec.palace, { notes: [] });
      S.cur = rec;
      S.revs[id] = rec.rev;
      S.undo = []; S.redo = []; S.lastVersionAt = 0; S.conflict = null;
      clearBanner('conflict'); clearBanner('external'); clearBanner('save');
      setPref({ lastPalace: id });
      setSaved('', '');
      updateHeader();
      emit({ kind: 'open' });
      if (o.view === false) { render(); } else { go(o.view || (S.view === 'library' ? 'build' : S.view), o); }
      return S.palace;
    });
  }
  function create(palace, o) {
    o = o || {};
    return S.store.save(palace, {}).then(function (res) {
      if (!res.ok) { throw new Error('The palace could not be saved.'); }
      S.revs[palace.id] = res.rec.rev;
      updateRec(res.rec);
      return open(palace.id, o);
    });
  }
  function closePalace() {
    return saveNow().then(function () { S.palace = null; S.cur = null; S.undo = []; S.redo = []; updateHeader(); emit({ kind: 'open' }); go('library'); });
  }

  // ── views ───────────────────────────────────────────────────────────────────────────────────────
  function markTabs() {
    var tabs = document.querySelectorAll('#pal-tabs [data-view]');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-view') === S.view;
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
      tabs[i].tabIndex = on ? 0 : -1;
    }
  }
  function renderNeedPalace(host) {
    var last = pref('lastPalace', '');
    var rec = null;
    S.recs.forEach(function (r) { if (r.id === last && !r.deletedAt) { rec = r; } });
    var actions = [D.btn('📚 Open the library', { variant: 'primary', onClick: function () { go('library'); } })];
    if (rec) { actions.unshift(D.btn('Continue with “' + rec.title + '”', { variant: 'primary', onClick: function () { open(rec.id, { view: S.view }); } })); }
    host.appendChild(h('div', { class: 'pal-empty' }, [h('h2', { class: 'pal-h', text: 'Open a palace first' }),
      h('p', { text: 'This view works on one palace. Pick one in the library, or start a new one.' }), h('div', { class: 'pal-row', style: { justifyContent: 'center' } }, actions)]));
  }
  function render() {
    if (S.active && S.active.destroy) { try { S.active.destroy(); } catch (e) { reportError(e); } }
    S.active = null;
    document.body.classList.remove('pal-focus');
    var host = clear(D.$('pal-main'));
    var mod = root[MODULES[S.view]];
    if (NEEDS_PALACE[S.view] && !S.palace) { renderNeedPalace(host); return; }
    if (!mod || typeof mod.render !== 'function') { host.appendChild(h('div', { class: 'pal-empty', text: 'This view is not available.' })); return; }
    try { S.active = mod.render(host, App, S.viewOpts || {}) || null; } catch (e) { reportError(e); host.appendChild(h('div', { class: 'pal-empty' }, [h('h2', { class: 'pal-h', text: 'This view could not be drawn' }), h('p', { class: 'pal-muted', text: msgOf(e) })])); }
  }
  function go(view, o) {
    if (VIEWS.indexOf(view) < 0) { view = 'library'; }
    S.view = view;
    S.viewOpts = o || {};
    setPref({ lastView: view });
    markTabs();
    render();
    if (S.viewOpts.focus) { var m = D.$('pal-main'); if (m && m.focus) { m.focus(); } }
    emit({ kind: 'view', view: view });
  }

  // ── global keys, drop, buttons ───────────────────────────────────────────────────────────────────
  function inField(t) {
    if (!t || !t.tagName) { return false; }
    var tag = t.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || !!t.isContentEditable;
  }
  function onKey(e) {
    var t = e.target;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); saveNow().then(function () { toast('Saved.', 'success'); }); return; }
    if (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-7]$/.test(e.key)) { e.preventDefault(); go(VIEWS[Number(e.key) - 1], { focus: true }); return; }
    if (inField(t)) { return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'z' || e.key === 'Z') && !e.shiftKey) { if (S.palace) { e.preventDefault(); undo(); } return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && ((e.key === 'y' || e.key === 'Y') || ((e.key === 'z' || e.key === 'Z') && e.shiftKey))) { if (S.palace) { e.preventDefault(); redo(); } return; }
    if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); showShortcuts(); }
  }
  function showShortcuts() {
    var G = root.SNEPalaceGuide;
    if (!G || !root.SNEUI || !root.SNEUI.dialog) { go('guide', { section: 'shortcuts' }); return; }
    var rows = G.SHORTCUTS.map(function (s) { return h('tr', {}, [h('td', {}, [h('span', { class: 'pal-kbd', text: s.keys })]), h('td', { text: s.what }), h('td', { class: 'pal-muted', text: s.where })]); });
    var table = h('table', { class: 'sne-table' }, [h('tbody', {}, rows)]);
    root.SNEUI.dialog({ title: 'Keyboard shortcuts', body: h('div', { class: 'pal-gsec' }, [table]), size: 'lg', actions: [{ label: 'Full guide', onClick: function () { go('guide', { section: 'shortcuts' }); } }, { label: 'Close', variant: 'primary', value: 'close' }] });
  }
  function hasFiles(e) {
    var dt = e.dataTransfer;
    if (!dt) { return false; }
    if (dt.types) { for (var i = 0; i < dt.types.length; i++) { if (dt.types[i] === 'Files') { return true; } } }
    return false;
  }
  function wireDrop() {
    var box = D.$('pal-drop'), depth = 0;
    function hide() { depth = 0; if (box) { box.hidden = true; } }
    document.addEventListener('dragenter', function (e) { if (hasFiles(e)) { depth++; if (box) { box.hidden = false; } } });
    document.addEventListener('dragover', function (e) { if (hasFiles(e)) { e.preventDefault(); } });
    document.addEventListener('dragleave', function () { depth = Math.max(0, depth - 1); if (!depth) { hide(); } });
    document.addEventListener('drop', function (e) {
      if (!hasFiles(e)) { return; }
      e.preventDefault();
      hide();
      var S2 = root.PalaceShare;
      if (S2 && S2.importFiles) { S2.importFiles(App, e.dataTransfer.files); }
    });
    var input = D.$('pal-file');
    if (input) {
      input.addEventListener('change', function () {
        var S2 = root.PalaceShare;
        if (S2 && S2.importFiles && input.files && input.files.length) { S2.importFiles(App, input.files); }
        input.value = '';
      });
    }
  }
  function wireChrome() {
    var tabs = D.$('pal-tabs');
    if (tabs) {
      tabs.addEventListener('click', function (e) { var b = e.target.closest ? e.target.closest('[data-view]') : null; if (b) { go(b.getAttribute('data-view'), { focus: false }); } });
      tabs.addEventListener('keydown', function (e) {
        var list = Array.prototype.slice.call(tabs.querySelectorAll('[data-view]')), i = list.indexOf(document.activeElement);
        if (i < 0) { return; }
        var j = e.key === 'ArrowRight' ? (i + 1) % list.length : e.key === 'ArrowLeft' ? (i - 1 + list.length) % list.length : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : -1;
        if (j >= 0) { e.preventDefault(); list[j].focus(); go(list[j].getAttribute('data-view')); list[j].focus(); }
      });
    }
    var help = D.$('pal-help');
    if (help) { help.addEventListener('click', showShortcuts); }
    var theme = D.$('pal-theme');
    if (theme) {
      theme.addEventListener('click', function () {
        if (root.SNEUI && root.SNEUI.theme) { var t = root.SNEUI.theme.cycle(); announce('Theme: ' + t); toast('Theme: ' + t); }
      });
    }
    document.addEventListener('keydown', onKey);
    var flush = function () { try { S.autosave.flush(); } catch (e) { reportError(e); } };
    root.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') { flush(); } });
    wireDrop();
  }
  function onOtherWindow(m) {
    refreshList();
    if (!S.palace || m.id !== S.palace.id) { return; }
    if (m.type === 'saved' && S.revs[m.id] !== m.rev) {
      banner('external', 'This palace was changed in another window.', { kind: 'info', actions: [{ label: 'Load it', onClick: function () { open(S.palace.id, { fresh: true, view: false }); } }] });
    } else if (m.type === 'trashed' || m.type === 'removed') {
      banner('external', 'This palace was moved to the trash or deleted in another window.', { kind: 'warn' });
    }
  }

  // ── start ───────────────────────────────────────────────────────────────────────────────────────
  function init(o) {
    o = o || {};
    S.params = o.params || D.params(root.location ? root.location.search : '');
    S.embed = S.params.embed === '1';
    if (o.clock) { S.clock = o.clock; }
    if (S.embed) { document.body.classList.add('pal-embed'); }
    S.autosave = makeAutosave();
    live();
    wireChrome();
    S.store = o.store || ST.open(o.idb);
    return S.store.ready().then(function () {
      if (S.store.kind === 'memory') {
        banner('storage', 'This browser does not allow saving palaces here, so they will be lost when you close the tab.' + (S.store.error ? ' (' + S.store.error + ')' : '') + ' Export a palace from Share to keep it.', { kind: 'warn' });
      }
      S.unsubscribe = S.store.onChange(onOtherWindow);
      return refreshList();
    }).then(function () {
      S.ready = true;
      var view = VIEWS.indexOf(S.params.view) >= 0 ? S.params.view : 'library';
      var topic = S.params.topic || '';
      if (S.params.palace) {
        return open(S.params.palace, { view: view }).then(function (p) { if (!p) { go('library'); } });
      }
      go(view, topic ? { newTopic: topic } : {});
      return null;
    }).then(function () { return App; }, function (e) { reportError(e); banner('storage', 'The palace page could not start: ' + msgOf(e), { kind: 'warn' }); return App; });
  }

  var App = {
    init: init, state: function () { return S; },
    now: now, palace: function () { return S.palace; }, rec: function () { return S.cur; }, recs: function () { return S.recs; }, view: function () { return S.view; },
    store: function () { return S.store; }, params: function () { return S.params; }, embed: function () { return S.embed; }, ready: function () { return S.ready; },
    go: go, render: render, open: open, create: create, closePalace: closePalace, refreshList: refreshList, updateRec: updateRec,
    update: update, replace: replace, undo: undo, redo: redo, canUndo: function () { return S.undo.length; }, canRedo: function () { return S.redo.length; },
    undoLabel: function () { var e = S.undo[S.undo.length - 1]; return e ? e.label : ''; }, redoLabel: function () { var e = S.redo[S.redo.length - 1]; return e ? e.label : ''; },
    saveNow: saveNow, takeVersion: takeVersion, versions: function () { return S.palace ? S.store.versions(S.palace.id) : Promise.resolve([]); },
    onChange: onChange, emit: emit, toast: toast, confirm: confirmBox, announce: announce, banner: banner, clearBanner: clearBanner,
    pref: pref, setPref: setPref, setSaved: setSaved, updateHeader: updateHeader,
    pickFile: function () { var i = D.$('pal-file'); if (i) { i.click(); } },
    showShortcuts: showShortcuts, setClock: function (fn) { S.clock = fn; }
  };

  root.PalaceApp = App;
  if (typeof document !== 'undefined' && document.getElementById('pal-main') && !root.__palaceNoAutoStart) { init(); }
}(typeof self !== 'undefined' ? self : this));
