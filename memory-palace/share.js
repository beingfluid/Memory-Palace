/*
 * 🏛 Memory palace — Share view (browser): export one palace, back up the whole library, import files, print a study or recall sheet.
 * Classic script (window.PalaceShare), also module.exports for the pure helpers. Own code; everything stays in this browser.
 *
 * Import never overwrites silently: every palace in a file becomes a NEW palace unless you pick "Replace", and a replaced palace keeps
 * its old state under Build → Versions. Files are read as text in the page (nothing is uploaded and nothing is run).
 */
(function (root) {
  'use strict';

  var D = root.PalaceDom, P = root.SNEPalace, ST = root.SNEPalaceStore;
  var h = D.h, clear = D.clear;

  var MAX_FILE = 120 * 1048576; // bytes: a bigger file is refused before it is read into memory

  var FORMATS = [
    { id: 'json', icon: '📦', title: 'Palace file', blurb: 'Everything: route, items, pictures and your progress. Opens again in this tool.', ext: '.palace.json' },
    { id: 'md', icon: '📝', title: 'Study sheet', blurb: 'A readable page you can edit in any text editor. Words only.', ext: '.md' },
    { id: 'csv', icon: '📊', title: 'Spreadsheet', blurb: 'One row per item, for Excel or Google Sheets. Words only.', ext: '.csv' },
    { id: 'anki', icon: '🃏', title: 'Anki cards', blurb: 'One card per item: where it is on the route, and what you placed there.', ext: '.anki.txt' },
    { id: 'print', icon: '🖨', title: 'Print or PDF', blurb: 'A clean page: a study sheet, or a recall sheet with blank lines to write on.', ext: 'print dialog' }
  ];
  var KIND_LABELS = { json: 'palace file', md: 'study sheet', csv: 'spreadsheet', lines: 'list of places', anki: 'Anki file' };

  /** What the page remembers between redraws: a batch waiting for a decision, the result of the last import, the export controls. */
  var S = { pending: null, report: null, ui: { id: '', kind: '' } };

  // ── pure helpers ────────────────────────────────────────────────────────────────────────────────
  function msgOf(e) { return String((e && e.message) || e || 'Something went wrong.'); }
  function formatBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) { return n + ' B'; }
    if (n < 1048576) { return Math.round(n / 1024) + ' KB'; }
    return (Math.round(n / 104857.6) / 10) + ' MB';
  }
  function byteLength(text) {
    var s = String(text == null ? '' : text);
    if (typeof root.TextEncoder === 'function') { try { return new root.TextEncoder().encode(s).length; } catch (e) { /* use the character count */ } }
    return s.length;
  }
  function liveRecs(app) { return (app.recs() || []).filter(function (r) { return !r.deletedAt; }); }
  /** "Planets.palace.json" → "Planets": the name a pasted or opened file gives its palace. */
  function baseName(name) {
    var n = String(name || '').replace(/^.*[\\/]/, '');
    n = n.replace(/\.(palace\.json|anki\.txt|json|palace|markdown|md|txt|csv|tsv)$/i, '');
    return n.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  /** What kind of file this is: 'json' (a palace or a backup), 'md', 'csv', 'anki' (export only) or 'lines' (a plain list of places). */
  function kindOf(name, text) {
    var n = String(name || '').toLowerCase(), t = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    var ext = (/\.([a-z0-9]+)$/.exec(n) || [])[1] || '';
    if (t.indexOf('#separator:') === 0) { return 'anki'; }
    if (ext === 'json' || ext === 'palace') { return 'json'; }
    if (ext === 'md' || ext === 'markdown') { return 'md'; }
    if (ext === 'csv' || ext === 'tsv') { return 'csv'; }
    if (/^\s*[\[{]/.test(t)) { return 'json'; }
    if (/^#{2,3}\s+\S/m.test(t)) { return 'md'; }
    var first = t.split(/\r?\n/)[0] || '';
    if (/[,;\t]/.test(first) && /(^|[,;\t])\s*"?(station|palace|zone|text)"?\s*([,;\t]|$)/i.test(first)) { return 'csv'; }
    return 'lines';
  }
  /**
   * Read a file's text into palaces without touching the library. Never throws: {kind, palaces, notes, errors}.
   * o.title names a palace that has no title of its own (a study sheet without "# Title", a plain list, a spreadsheet).
   */
  function parseFile(name, text, o) {
    o = o || {};
    var body = String(text == null ? '' : text);
    var kind = kindOf(name, body), title = o.title || baseName(name) || 'Imported palace';
    var out = { kind: kind, palaces: [], notes: [], errors: [] };
    if (!body.trim()) { out.errors.push('The file is empty.'); return out; }
    if (kind === 'anki') { out.errors.push('Anki files are for export only. Import the palace file (.palace.json) or the study sheet (.md) instead.'); return out; }
    try {
      if (kind === 'json') {
        var j = P.parseJSON(body);
        out.palaces = j.palaces; out.notes = j.notes; out.errors = j.errors;
      } else if (kind === 'md') {
        var m = P.fromMarkdown(body, { title: title });
        out.palaces = m.palace ? [m.palace] : []; out.notes = m.notes || [];
      } else if (kind === 'csv') {
        // the "palace" column of a sheet made by this tool names the palace; the file name is only the fallback
        var c = P.fromCsv(body, { title: '' });
        if (c.palace && c.palace.title === 'Untitled palace') { c = P.fromCsv(body, { title: title }); }
        if (c.palace) { out.palaces = [c.palace]; }
        out.notes = c.notes || [];
        if (c.error) { out.errors.push(c.error); }
      } else {
        var zones = P.parseRouteLines(body);
        if (zones.length) { out.palaces = [P.fromSeed({ title: title, method: 'real', zones: zones })]; } else { out.errors.push('No places were found in this text. Put one place per line, and a heading for each room.'); }
      }
    } catch (e) { out.palaces = []; out.errors.push('This file could not be read: ' + msgOf(e)); return out; }
    if (kind !== 'json') {
      out.palaces = out.palaces.filter(function (p) {
        if (P.stats(p).stations > 0) { return true; }
        out.errors.push(kind === 'md' ? 'No stations were found. A study sheet needs a “## Room” heading and “### 1. Station” headings under it.' : 'No stations were found in this file.');
        return false;
      });
    }
    return out;
  }
  /** The palace as it is compared: ids and words and progress, but not when it was last touched. */
  function fingerprint(p) {
    var q = JSON.parse(JSON.stringify(P.exportCopy(P.normalize(p, { notes: [] }), {})));
    q.updatedAt = ''; q.createdAt = '';
    return JSON.stringify(q);
  }
  /** True when two palaces hold exactly the same content (only the save time may differ). */
  function sameContent(a, b) {
    try { return fingerprint(a) === fingerprint(b); } catch (e) { return false; }
  }
  function copyTitle(title) { return String(title || 'Palace').replace(/\s+\(imported(?: \d+)?\)$/, '') + ' (imported)'; }
  function backupName(ms) { return 'memory-palaces-' + D.dayKey(ms) + '.json'; }

  /** {name, mime, text} for one palace in one format ('json' | 'md' | 'csv' | 'anki'); null for anything else. */
  function exportText(p, fmt, o) {
    o = o || {};
    if (fmt === 'json') { return { name: P.fileName(p, 'json'), mime: 'application/json', text: P.toJSON(p, { pictures: o.pictures !== false, progress: o.progress !== false }) }; }
    if (fmt === 'md') { return { name: P.fileName(p, 'md'), mime: 'text/markdown;charset=utf-8', text: P.toMarkdown(p) }; }
    if (fmt === 'csv') { return { name: P.fileName(p, 'csv'), mime: 'text/csv;charset=utf-8', text: P.toCsv(p) }; }
    if (fmt === 'anki') { return { name: P.fileName(p, 'anki.txt'), mime: 'text/plain;charset=utf-8', text: P.toAnki(p) }; }
    return null;
  }

  // ── the printed page ────────────────────────────────────────────────────────────────────────────
  /** What the print sheet shows. 'recall' hides the items and the photos and leaves blank lines to write on: retrieval practice on paper. */
  function printModel(p, kind) {
    var recall = kind === 'recall', s = P.stats(p), m = P.methodOf(p.method), n = 0;
    var model = {
      kind: recall ? 'recall' : 'study', title: p.title,
      sub: m.label + ' · ' + D.plural(s.stations, 'station') + ' · ' + D.plural(s.items, 'item') + (p.topic ? ' · ' + p.topic : ''),
      intro: recall ? 'Walk the route in your mind. At each station write down what you placed there, then check the study sheet.' : '',
      zones: []
    };
    p.zones.forEach(function (z) {
      var zone = { name: z.name, notes: z.notes || '', stations: [] };
      z.stations.forEach(function (st) {
        n++;
        zone.stations.push({
          n: n, name: st.name, description: recall ? '' : (st.description || ''), leadIn: recall ? '' : (st.leadIn || ''),
          photo: recall || !st.photo || !st.photo.data ? '' : st.photo.data,
          items: recall ? [] : st.items.map(function (it) {
            var o = { text: it.text, detail: it.detail || '', image: it.image || '' };
            if (it.art) { o.art = it.art; }
            return o;
          }),
          lines: Math.max(1, st.items.length)
        });
      });
      model.zones.push(zone);
    });
    return model;
  }
  /** The print sheet as a node (text and pictures only; built with textContent). */
  function printNode(model) {
    var kids = [h('h1', { text: model.title }), h('p', { class: 'sub', text: model.sub })];
    if (model.intro) { kids.push(h('p', { class: 'note', text: model.intro })); }
    model.zones.forEach(function (z) {
      kids.push(h('h2', { text: z.name }));
      if (z.notes) { kids.push(h('p', { class: 'note', text: z.notes })); }
      z.stations.forEach(function (st) {
        var box = [h('h3', { text: st.n + '. ' + st.name })];
        if (st.description) { box.push(h('p', { text: st.description })); }
        if (st.leadIn) { box.push(h('p', { class: 'note', text: 'Path: ' + st.leadIn })); }
        if (st.photo) { box.push(h('img', { src: st.photo, alt: 'Photo of ' + st.name })); }
        if (model.kind === 'recall') {
          for (var i = 0; i < st.lines; i++) { box.push(h('div', { class: 'line' })); }
        } else if (st.items.length) {
          box.push(h('ul', {}, st.items.map(function (it) {
            var A = root.PalaceArtUI;
            return h('li', {}, [it.art && A ? A.tile(it.art, { size: 28 }) : null, h('b', { text: it.text }), it.detail ? ' — ' + it.detail : null, it.image ? h('i', { text: ' (Image: ' + it.image + ')' }) : null]);
          })));
        }
        kids.push(h('div', { class: 'st' }, box));
      });
    });
    kids.push(h('p', { class: 'foot', text: 'Made with ServiceNow Copilot · Memory palace' }));
    return h('div', { id: 'pal-print' }, kids);
  }

  // ── import: from files to a batch of decisions ──────────────────────────────────────────────────
  /** Every palace of the parsed files with its status against the library and the action it gets unless you change it. */
  function makeBatch(results, recs, now) {
    var byId = {}, seen = {};
    (recs || []).forEach(function (r) { byId[r.id] = r; });
    var batch = { at: now, items: [], notes: [], errors: [], files: [], busy: false };
    results.forEach(function (res) {
      batch.files.push({ name: res.file, kind: res.kind, palaces: res.palaces.length });
      res.errors.forEach(function (e) { batch.errors.push(res.file + ': ' + e); });
      var single = res.palaces.length === 1;
      if (!single) { res.notes.forEach(function (n) { batch.notes.push(res.file + ': ' + n); }); }
      res.palaces.forEach(function (p) {
        var rec = byId[p.id] || null, status = 'new', rel = '';
        if (seen[p.id]) { status = 'twice'; } else if (rec) { status = rec.deletedAt ? 'trashed' : 'exists'; }
        seen[p.id] = true;
        if (status === 'exists') {
          var a = String(p.updatedAt || ''), b = String(rec.updatedAt || '');
          rel = a > b ? 'newer' : a < b ? 'older' : 'equal';
        }
        batch.items.push({
          n: batch.items.length, file: res.file, kind: res.kind, palace: p, notes: single ? res.notes.slice() : [],
          status: status, rel: rel, existing: status === 'exists' ? rec : null, action: status === 'new' ? 'add' : 'copy'
        });
      });
    });
    return batch;
  }
  /** A palace that is already in the library may be the very same one: then there is nothing to decide. */
  function markSame(app, batch) {
    var store = app.store(), chain = Promise.resolve();
    batch.items.forEach(function (it) {
      if (it.status !== 'exists') { return; }
      chain = chain.then(function () {
        return store.get(it.palace.id).then(function (rec) {
          if (rec && sameContent(rec.palace, it.palace)) { it.status = 'same'; it.action = 'skip'; }
        });
      }).then(null, function () { /* keep "exists": the person decides */ });
    });
    return chain.then(function () { return batch; });
  }
  function needsDecision(batch) { return batch.items.some(function (i) { return i.status !== 'new'; }); }
  function pickedCount(batch) { return batch.items.filter(function (i) { return i.action !== 'skip'; }).length; }
  /** The actions an item may take: [value, label] in the order the menu lists them. */
  function actionsFor(status) {
    if (status === 'new') { return [['add', 'Add to my library'], ['skip', 'Skip']]; }
    if (status === 'exists') { return [['copy', 'Add as a new copy'], ['replace', 'Replace the one in my library'], ['skip', 'Skip']]; }
    if (status === 'same') { return [['skip', 'Skip (identical)'], ['copy', 'Add as a new copy']]; }
    return [['copy', 'Add as a new copy'], ['skip', 'Skip']];
  }
  var STATUS_TEXT = { 'new': 'New', exists: 'Already in your library', same: 'Identical to one in your library', trashed: 'In your trash', twice: 'Twice in these files' };
  /** One sentence that helps to decide. */
  function statusHint(it) {
    if (it.status === 'exists') {
      if (it.rel === 'newer') { return 'This file is newer than the palace in your library.'; }
      if (it.rel === 'older') { return 'The palace in your library is newer than this file.'; }
      return 'It is the same palace, but the content is different.';
    }
    if (it.status === 'same') { return 'It matches the palace in your library exactly, so there is nothing to add.'; }
    if (it.status === 'trashed') { return 'A palace with this id is in your trash. Restore it from the library, or add this one as a new copy.'; }
    if (it.status === 'twice') { return 'Another palace in these files has the same id, so this one is added as a copy.'; }
    return '';
  }

  // ── import: writing the batch ───────────────────────────────────────────────────────────────────
  function asCopy(p) { return P.clone(p, { title: copyTitle(p.title), keepProgress: true, keepStatus: true }); }
  function saveNew(app, store, p, res) {
    return store.save(p, {}).then(function (r) {
      if (!r || !r.ok) { throw new Error('It could not be saved.'); }
      app.updateRec(r.rec);
      res.added.push({ id: p.id, title: p.title });
    });
  }
  /** Replace a palace of the library with the one from the file; the old state is kept as a version first. */
  function replaceOne(app, store, p, res) {
    var open = app.palace();
    if (open && open.id === p.id) {
      return app.saveNow().then(function () {
        app.replace(p, { label: 'Import from a file', source: 'import' });
        return app.saveNow();
      }).then(function () { res.replaced.push({ id: p.id, title: p.title }); });
    }
    return store.get(p.id).then(function (rec) {
      if (!rec) { return saveNew(app, store, p, res); }
      return store.addVersion(p.id, rec.palace, { label: 'Before importing a file', reason: 'import' }).then(function () {
        return store.save(p, { rev: rec.rev });
      }).then(function (r) {
        if (!r || !r.ok) { throw new Error(r && r.conflict ? 'It was changed in another window meanwhile.' : 'It could not be saved.'); }
        app.updateRec(r.rec);
        res.replaced.push({ id: p.id, title: p.title });
      });
    });
  }
  function writeOne(app, store, it, res) {
    var p = it.palace;
    if (it.action === 'replace' && it.status === 'exists') { return replaceOne(app, store, p, res); }
    if (it.action === 'add' && it.status === 'new') {
      // a palace with that id may have appeared since the file was read: then this one becomes a copy
      return store.get(p.id).then(function (old) { return saveNew(app, store, old ? asCopy(p) : p, res); });
    }
    return saveNew(app, store, asCopy(p), res);
  }
  /** Write the batch one palace after the other. Resolves to {added, replaced, skipped, failed}; one failing palace never stops the rest. */
  function commit(app, batch) {
    var res = { added: [], replaced: [], skipped: 0, failed: [] }, store = app.store(), chain = Promise.resolve();
    batch.items.forEach(function (it) {
      chain = chain.then(function () {
        if (it.action === 'skip') { res.skipped++; return null; }
        return writeOne(app, store, it, res);
      }).then(null, function (e) { res.failed.push({ title: it.palace.title, error: msgOf(e) }); });
    });
    return chain.then(function () { return app.refreshList(); }).then(function () { return res; });
  }
  function quoted(list) { return list.map(function (x) { return '\u201C' + x.title + '\u201D'; }).join(', '); }
  /** What the person is told afterwards. */
  function makeReport(res, batch, at) {
    var lines = [], notes = batch.notes.slice();
    if (res.added.length === 1) { lines.push('Imported \u201C' + res.added[0].title + '\u201D.'); }
    else if (res.added.length > 1) { lines.push('Imported ' + D.plural(res.added.length, 'palace') + (res.added.length <= 3 ? ': ' + quoted(res.added) : '') + '.'); }
    if (res.replaced.length) {
      lines.push('Replaced ' + (res.replaced.length <= 3 ? quoted(res.replaced) : D.plural(res.replaced.length, 'palace')) + '. The old ' + (res.replaced.length === 1 ? 'version is' : 'versions are') + ' kept under Build \u2192 Versions.');
    }
    if (res.skipped) { lines.push('Skipped ' + D.plural(res.skipped, 'palace') + '.'); }
    res.failed.forEach(function (f) { lines.push('Could not save \u201C' + f.title + '\u201D: ' + f.error); });
    batch.items.forEach(function (it) {
      if (it.action === 'skip') { return; }
      it.notes.forEach(function (n) { notes.push((batch.items.length > 1 ? '\u201C' + it.palace.title + '\u201D: ' : '') + n); });
    });
    return { at: at, imported: res.added.concat(res.replaced), lines: lines, notes: notes, errors: batch.errors.slice(), failed: res.failed.length };
  }
  function finish(app, batch) {
    return commit(app, batch).then(function (res) {
      var report = makeReport(res, batch, app.now());
      S.pending = null; S.report = report;
      app.toast(report.lines.join(' ') || 'Nothing was imported.', res.failed.length ? 'warning' : 'success');
      app.announce(report.lines.join(' '));
      if (report.notes.length || report.errors.length || res.failed.length || app.view() === 'share') { app.go('share', { keep: true }); }
      return { imported: res.added.length + res.replaced.length, pending: false, report: report };
    });
  }
  /** The parsed files go to the person (when something needs a decision) or straight into the library (when every palace is new). */
  function handle(app, results) {
    var batch = makeBatch(results, app.recs(), app.now());
    if (!batch.items.length) {
      S.pending = null;
      S.report = { at: batch.at, imported: [], lines: [], notes: batch.notes, errors: batch.errors, failed: 0 };
      app.toast('Nothing was imported. ' + (batch.errors.length === 1 ? batch.errors[0] : 'See the Share page for details.'), 'warning');
      app.go('share', { keep: true });
      return Promise.resolve({ imported: 0, pending: false, report: S.report });
    }
    return markSame(app, batch).then(function () {
      if (needsDecision(batch)) {
        S.pending = batch; S.report = null;
        app.go('share', { keep: true });
        app.announce(D.plural(batch.items.length, 'palace') + ' found. Choose what to do with each one.');
        return { imported: 0, pending: true, report: null, batch: batch };
      }
      return finish(app, batch);
    });
  }
  /** Read files (from the file picker or a drop) and import what is in them. Resolves to {imported, pending, report}. */
  function importFiles(app, files) {
    var list = Array.prototype.slice.call(files || []), results = [], chain = Promise.resolve();
    if (!list.length) { return Promise.resolve(null); }
    list.forEach(function (file) {
      chain = chain.then(function () {
        var name = String(file.name || 'file');
        if (file.size > MAX_FILE) { results.push({ file: name, kind: '', palaces: [], notes: [], errors: ['The file is larger than ' + formatBytes(MAX_FILE) + ', so it was not read.'] }); return null; }
        return D.readFile(file).then(function (text) {
          var r = parseFile(name, text);
          r.file = name;
          results.push(r);
        }, function (e) { results.push({ file: name, kind: '', palaces: [], notes: [], errors: ['The file could not be read: ' + msgOf(e)] }); });
      });
    });
    return chain.then(function () { return handle(app, results); });
  }
  /** Import pasted text (a palace file, a study sheet, a table or a plain list of places). */
  function importText(app, text, name, title) {
    var r = parseFile(name || 'Pasted text', text, { title: title || 'Imported palace' });
    r.file = name || 'Pasted text';
    return handle(app, [r]);
  }
  function commitPending(app) {
    var batch = S.pending;
    if (!batch || batch.busy) { return Promise.resolve(null); }
    batch.busy = true;
    return finish(app, batch).then(null, function (e) {
      batch.busy = false;
      app.toast('The import could not be finished: ' + msgOf(e), 'warning');
      return null;
    });
  }
  function cancelPending(app) {
    if (!S.pending) { return; }
    S.pending = null;
    app.go('share', { keep: true });
  }

  // ── export ──────────────────────────────────────────────────────────────────────────────────────
  /** The palace to export: the open one is read from memory (it may hold changes the autosave has not written yet). */
  function loadPalace(app, id) {
    var open = app.palace();
    if (open && open.id === id) { return Promise.resolve(open); }
    return app.store().get(id).then(function (rec) { return rec ? P.normalize(rec.palace, { notes: [] }) : null; });
  }
  function copyText(app, text, what) {
    var nav = root.navigator;
    if (nav && nav.clipboard && nav.clipboard.writeText) {
      return nav.clipboard.writeText(text).then(function () { app.toast(what + ' is on the clipboard.', 'success'); return true; },
        function () { app.toast('This page may not use the clipboard. Save the study sheet as a file instead.', 'warning'); return false; });
    }
    app.toast('The clipboard is not available here. Save the study sheet as a file instead.', 'warning');
    return Promise.resolve(false);
  }
  /** Put the print sheet into the page, open the browser's print dialog, and take it away again afterwards. */
  function printPalace(app, p, kind) {
    if (typeof root.print !== 'function') { app.toast('Printing is not available in this window.', 'warning'); return false; }
    var A = root.PalaceArtUI;
    // icon pictures need their set before the sheet is built; the other pictures print at once
    if (kind !== 'recall' && A && A.anyIcons && A.anyIcons(p) && !A.lib()) {
      A.ensureIcons().then(function () { printNow(app, p, kind); });
      return true;
    }
    return printNow(app, p, kind);
  }
  function printNow(app, p, kind) {
    var doc = root.document, node = printNode(printModel(p, kind)), done = false, timer = null;
    var old = doc.getElementById('pal-print');
    if (old && old.parentNode) { old.parentNode.removeChild(old); }
    doc.body.appendChild(node);
    doc.body.classList.add('pal-printing');
    function cleanup() {
      if (done) { return; }
      done = true;
      if (timer) { root.clearTimeout(timer); }
      try { root.removeEventListener('afterprint', cleanup); doc.removeEventListener('pointerdown', cleanup, true); doc.removeEventListener('keydown', cleanup, true); } catch (e) { /* nothing to remove */ }
      doc.body.classList.remove('pal-printing');
      if (node.parentNode) { node.parentNode.removeChild(node); }
    }
    try { root.addEventListener('afterprint', cleanup); doc.addEventListener('pointerdown', cleanup, true); doc.addEventListener('keydown', cleanup, true); } catch (e) { /* the timer below still cleans up */ }
    timer = root.setTimeout(cleanup, 60000);
    try { root.print(); } catch (e) { cleanup(); app.toast('The print dialog could not be opened.', 'warning'); return false; }
    return true;
  }
  /**
   * Export one palace. fmt: 'json' | 'md' | 'csv' | 'anki' | 'print' | 'copy'.
   * o: {pictures, progress} for the palace file (default: the saved choices, both on), {kind: 'study' | 'recall'} for the printed page.
   */
  function exportOne(app, id, fmt, o) {
    o = o || {};
    return loadPalace(app, id).then(function (p) {
      if (!p) { app.toast('That palace was not found.', 'warning'); return null; }
      if (fmt === 'print') { return printPalace(app, p, o.kind || app.pref('printKind', 'study')) ? { printed: true } : null; }
      if (fmt === 'copy') { return copyText(app, P.toMarkdown(p), 'The study sheet').then(function (ok) { return ok ? { copied: true } : null; }); }
      var f = exportText(p, fmt, {
        pictures: o.pictures === undefined ? app.pref('sharePictures', true) : !!o.pictures,
        progress: o.progress === undefined ? app.pref('shareProgress', true) : !!o.progress
      });
      if (!f) { app.toast('That format is not available.', 'warning'); return null; }
      D.download(f.name, f.text, f.mime);
      var bytes = byteLength(f.text);
      app.toast('Saved \u201C' + f.name + '\u201D (' + formatBytes(bytes) + ').', 'success');
      app.announce('Saved ' + f.name);
      return { name: f.name, bytes: bytes };
    }).then(null, function (e) { app.toast('The palace could not be exported: ' + msgOf(e), 'warning'); return null; });
  }
  /**
   * Back up the library as one file (pictures and progress included). o.ids limits it to some palaces.
   * A backup of everything also sets "last backup", which quiets the reminder in the library.
   */
  function exportAll(app, o) {
    o = o || {};
    return app.saveNow().then(function () { return app.store().palaces(); }).then(function (list) {
      var all = list.length;
      if (o.ids && o.ids.length) { list = list.filter(function (p) { return o.ids.indexOf(p.id) >= 0; }); }
      if (!list.length) { app.toast('There is no palace to back up yet.', 'warning'); return null; }
      var text = P.toBundle(list, { pictures: true, progress: true }), name = backupName(app.now()), bytes = byteLength(text), full = list.length === all;
      D.download(name, text, 'application/json');
      if (full) { app.setPref({ lastBackupAt: app.now() }); }
      app.toast('Backed up ' + D.plural(list.length, 'palace') + ' (' + formatBytes(bytes) + ') in \u201C' + name + '\u201D.', 'success');
      app.announce('Backup saved');
      return { name: name, count: list.length, bytes: bytes, full: full };
    }).then(null, function (e) { app.toast('The backup could not be made: ' + msgOf(e), 'warning'); return null; });
  }

  // ── the view ────────────────────────────────────────────────────────────────────────────────────
  function card(title, kids, id) {
    return h('section', { class: 'pal-card', id: id || null, 'aria-label': title }, [h('h3', { class: 'pal-h2', text: title })].concat(kids || []));
  }
  function note(text, cls) { return h('p', { class: cls || 'pal-muted pal-small', text: text }); }
  function chip(text, kind) { return h('span', { class: 'pal-chip', 'data-kind': kind || null, text: text }); }

  /** Card 1: export one palace as a file, a study sheet, a table, Anki cards or a printed page. */
  function exportCard(app) {
    var recs = liveRecs(app);
    if (!recs.length) {
      return card('Export a palace', [h('div', { class: 'pal-empty' }, [h('p', { text: 'You have no palace to export yet.' }), D.btn('📚 Open the library', { onClick: function () { app.go('library'); } })])], 'pal-share-export');
    }
    var open = app.palace(), ids = recs.map(function (r) { return r.id; }), id = S.ui.id, saved = app.pref('shareId', '');
    if (ids.indexOf(id) < 0) { id = open && ids.indexOf(open.id) >= 0 ? open.id : (ids.indexOf(saved) >= 0 ? saved : ids[0]); }
    S.ui.id = id;
    var kind = (S.ui.kind || app.pref('printKind', 'study')) === 'recall' ? 'recall' : 'study';
    var sel = h('select', { class: 'sne-input', id: 'pal-share-pick', 'aria-label': 'Palace to export' }, recs.map(function (r) {
      return h('option', { value: r.id, text: r.title + (r.status === 'retired' ? ' (retired)' : ''), selected: r.id === id });
    }));
    sel.value = id;
    sel.addEventListener('change', function () { S.ui.id = sel.value; app.setPref({ shareId: sel.value }); });
    var pic = h('input', { type: 'checkbox', id: 'pal-share-pictures', checked: app.pref('sharePictures', true) !== false });
    var prog = h('input', { type: 'checkbox', id: 'pal-share-progress', checked: app.pref('shareProgress', true) !== false });
    pic.addEventListener('change', function () { app.setPref({ sharePictures: !!pic.checked }); });
    prog.addEventListener('change', function () { app.setPref({ shareProgress: !!prog.checked }); });
    var kindSel = h('select', { class: 'sne-input', id: 'pal-share-printkind', 'aria-label': 'Printed page' }, [
      h('option', { value: 'study', text: 'Study sheet (with the items)', selected: kind === 'study' }),
      h('option', { value: 'recall', text: 'Recall sheet (blank lines to write on)', selected: kind === 'recall' })
    ]);
    kindSel.value = kind;
    kindSel.addEventListener('change', function () { S.ui.kind = kindSel.value; app.setPref({ printKind: kindSel.value }); });
    function opts() { return { pictures: !!pic.checked, progress: !!prog.checked, kind: kindSel.value }; }
    var cards = h('div', { class: 'pal-starters' }, FORMATS.map(function (f) {
      var b = h('button', { type: 'button', class: 'pal-start', id: 'pal-share-' + f.id, 'aria-label': f.title + '. ' + f.blurb }, [
        h('span', { class: 'pal-ico', text: f.icon }), h('b', { text: f.title }), h('span', { text: f.blurb }), h('span', { class: 'pal-muted pal-small', text: f.ext })]);
      b.addEventListener('click', function () { exportOne(app, sel.value, f.id, opts()); });
      return b;
    }));
    return card('Export a palace', [
      h('div', { class: 'pal-field' }, [h('label', { for: 'pal-share-pick', text: 'Palace' }), sel]),
      h('label', { class: 'pal-row', for: 'pal-share-pictures' }, [pic, h('span', { text: 'Include the pictures (floor plan, station photos, item photos and drawings)' })]),
      h('label', { class: 'pal-row', for: 'pal-share-progress' }, [prog, h('span', { text: 'Include my progress (the review schedule and practice history)' })]),
      note('Untick progress for a clean copy to hand to someone else: they start with a fresh schedule. These two choices apply to the palace file; the other formats hold words only.'),
      cards,
      h('div', { class: 'pal-field' }, [h('label', { for: 'pal-share-printkind', text: 'Printed page' }), kindSel]),
      h('div', { class: 'pal-row' }, [D.btn('Copy as Markdown', { size: 'sm', id: 'pal-share-copy', onClick: function () { exportOne(app, sel.value, 'copy', opts()); } })]),
      note('Pictures work best when they are your own. A palace file you receive may hold pictures someone else made for their memory, not yours.')
    ], 'pal-share-export');
  }

  /** Card 2: one file with every palace, pictures and progress included. */
  function backupCard(app, redraw) {
    var recs = liveRecs(app), prefs = ST.prefs.get(), last = Number(prefs.lastBackupAt) || 0, now = app.now();
    if (!recs.length) { return card('Back up the library', [note('There is nothing to back up yet.')], 'pal-share-backupcard'); }
    var stations = 0, items = 0;
    recs.forEach(function (r) { stations += r.stations || 0; items += r.items || 0; });
    var kids = [
      h('p', { text: D.plural(recs.length, 'palace') + ' · ' + D.plural(stations, 'station') + ' · ' + D.plural(items, 'item') + '.' }),
      h('p', { class: 'pal-muted', id: 'pal-share-last', text: last ? 'Last full backup: ' + D.rel(last, now) + ' (' + D.fmtDate(last) + ').' : 'No backup yet.' })
    ];
    var Lib = root.PalaceLibrary;
    if (Lib && Lib.backupDue && Lib.backupDue(app.recs(), prefs, now)) {
      kids.push(h('div', { class: 'pal-callout', id: 'pal-share-due', role: 'status', text: 'It is time for a backup. Your palaces live only in this browser, so a file on your disk or in a cloud folder is the safe copy.' }));
    } else { kids.push(note('Your palaces live only in this browser. Clearing the browser data would delete them, so keep a backup file somewhere safe.')); }
    var picks = S.ui.picks = S.ui.picks || {};
    recs.forEach(function (r) { if (picks[r.id] === undefined) { picks[r.id] = true; } });
    function chosen() { return recs.filter(function (r) { return picks[r.id]; }).map(function (r) { return r.id; }); }
    var go = D.btn('Back up everything', { variant: 'primary', id: 'pal-share-backup', onClick: function () {
      var ids = chosen();
      exportAll(app, ids.length === recs.length ? {} : { ids: ids }).then(function (r) { if (r) { redraw(); } });
    } });
    function refreshGo() {
      var n = chosen().length;
      go.textContent = n === recs.length ? 'Back up everything' : 'Back up ' + n + ' selected';
      go.disabled = n === 0;
    }
    var list = h('div', { class: 'pal-pick-list' }, recs.map(function (r) {
      var c = h('input', { type: 'checkbox', checked: !!picks[r.id] });
      c.setAttribute('data-id', r.id);
      c.addEventListener('change', function () { picks[r.id] = !!c.checked; refreshGo(); });
      return h('label', { class: 'pal-row' }, [c, h('span', { text: r.title + (r.status === 'retired' ? ' (retired)' : '') }), h('span', { class: 'pal-muted pal-small', text: D.plural(r.stations || 0, 'station') })]);
    }));
    var more = h('details', { class: 'pal-small', id: 'pal-share-choose-palaces' }, [h('summary', { text: 'Choose palaces' }), list]);
    more.open = !!S.ui.pickOpen;
    more.addEventListener('toggle', function () { S.ui.pickOpen = !!more.open; });
    refreshGo();
    kids.push(more, h('div', { class: 'pal-row' }, [go]), note('A backup always holds the pictures and your progress. Only a backup of everything counts as the last backup.'));
    return card('Back up the library', kids, 'pal-share-backupcard');
  }

  /** Card 3: bring palaces in from a file or pasted text. */
  function importCard(app) {
    var choose = D.btn('📂 Choose files…', { variant: 'primary', id: 'pal-share-choose', onClick: function () { app.pickFile(); } });
    var paste = D.btn('📋 Paste text…', { id: 'pal-share-paste', onClick: function () {
      D.ask({ title: 'Paste a palace', label: 'Text', multiline: true, rows: 14, size: 'lg', okLabel: 'Read it',
        hint: 'A palace file, a study sheet, a table with a header row, or a plain list: one place per line and a heading for each room.' }).then(function (text) {
        if (text && String(text).trim()) { importText(app, text); }
      });
    } });
    return card('Import', [
      h('div', { class: 'pal-row' }, [choose, paste]),
      note('You can also drop a file anywhere on this page.'),
      h('ul', { class: 'pal-small pal-muted' }, [
        h('li', { text: 'Palace files (.palace.json), or a backup of several palaces.' }),
        h('li', { text: 'Study sheets (.md) in the format the export writes.' }),
        h('li', { text: 'Spreadsheets (.csv) with a “station” or a “text” column.' }),
        h('li', { text: 'A plain list (.txt or pasted): one place per line, a heading for each room.' })
      ]),
      note('Imported palaces are added as new ones. Nothing is overwritten unless you choose Replace, and a replaced palace is kept under Build → Versions.'),
      note('Pictures and stories that came from someone else work better when you rewrite them in your own words: your own images are the ones you remember.')
    ], 'pal-share-importcard');
  }

  /** The batch waiting for decisions: one row per palace, with what to do with it. */
  function pendingCard(app, redraw) {
    var batch = S.pending;
    if (!batch) { return null; }
    var go = D.btn('Import', { variant: 'primary', id: 'pal-imp-go', onClick: function () {
      go.disabled = true;
      commitPending(app).then(function () { refreshGo(); });
    } });
    function refreshGo() {
      var n = pickedCount(batch);
      go.textContent = n ? 'Import ' + n : 'Import';
      go.disabled = n === 0 || batch.busy;
    }
    function row(it) {
      var p = it.palace, st = P.stats(p), hint = statusHint(it);
      var sel = h('select', { class: 'sne-input pal-imp-action', 'aria-label': 'What to do with \u201C' + p.title + '\u201D' }, actionsFor(it.status).map(function (a) {
        return h('option', { value: a[0], text: a[1], selected: a[0] === it.action });
      }));
      sel.value = it.action;
      var chips = h('div', { class: 'pal-row' }, [
        chip(D.plural(st.zones, 'room')), chip(D.plural(st.stations, 'station')), chip(D.plural(st.items, 'item')),
        chip(STATUS_TEXT[it.status], it.status === 'new' ? 'good' : it.status === 'same' ? 'info' : 'warn'),
        it.file ? h('span', { class: 'pal-muted pal-small', text: 'from ' + it.file + (KIND_LABELS[it.kind] ? ' (' + KIND_LABELS[it.kind] + ')' : '') }) : null
      ]);
      var el = h('div', { class: 'pal-imp-row', 'data-item': String(it.n), 'data-off': it.action === 'skip' ? 'true' : 'false' }, [
        h('div', {}, [h('b', { text: p.title }), chips, hint ? note(hint) : null,
          it.notes.length ? h('ul', { class: 'pal-imp-notes pal-small pal-muted' }, it.notes.map(function (n) { return h('li', { text: n }); })) : null]),
        h('div', {}, [sel])
      ]);
      sel.addEventListener('change', function () {
        it.action = sel.value;
        el.setAttribute('data-off', it.action === 'skip' ? 'true' : 'false');
        refreshGo();
      });
      return el;
    }
    function setAll(action) {
      batch.items.forEach(function (it) {
        var ok = actionsFor(it.status).some(function (a) { return a[0] === action; });
        if (it.status !== 'new' && ok) { it.action = action; }
      });
      redraw();
    }
    var decide = batch.items.filter(function (i) { return i.status !== 'new'; }).length;
    var kids = [note('Choose what happens with each palace. Nothing is written until you press Import.')];
    batch.errors.forEach(function (e) { kids.push(h('div', { class: 'pal-issue', 'data-sev': 'error' }, [h('span', { text: e })])); });
    batch.notes.forEach(function (n) { kids.push(h('div', { class: 'pal-issue', 'data-sev': 'info' }, [h('span', { text: n })])); });
    if (decide > 1) {
      kids.push(h('div', { class: 'pal-row' }, [h('span', { class: 'pal-muted pal-small', text: 'For all that are already in your library:' }),
        D.btn('Add as copies', { size: 'sm', id: 'pal-imp-allcopy', onClick: function () { setAll('copy'); } }),
        D.btn('Replace', { size: 'sm', id: 'pal-imp-allreplace', onClick: function () { setAll('replace'); } }),
        D.btn('Skip', { size: 'sm', id: 'pal-imp-allskip', onClick: function () { setAll('skip'); } })]));
    }
    batch.items.forEach(function (it) { kids.push(row(it)); });
    kids.push(h('div', { class: 'pal-row' }, [go, D.btn('Cancel', { id: 'pal-imp-cancel', onClick: function () { cancelPending(app); } })]));
    refreshGo();
    return h('section', { class: 'pal-card', id: 'pal-share-pending', role: 'region', 'aria-label': 'Review the import' }, [h('h3', { class: 'pal-h2', text: 'Review the import' })].concat(kids));
  }

  /** What the last import did. */
  function reportCard(app, redraw) {
    var rep = S.report;
    if (!rep) { return null; }
    var kids = [h('h3', { class: 'pal-h2', text: rep.imported.length ? 'Import finished' : 'Nothing was imported' })];
    rep.lines.forEach(function (l) { kids.push(h('p', { text: l })); });
    if (rep.notes.length) { kids.push(note('Notes'), h('ul', {}, rep.notes.map(function (n) { return h('li', { text: n }); }))); }
    rep.errors.forEach(function (e) { kids.push(h('div', { class: 'pal-issue', 'data-sev': 'error' }, [h('span', { text: e })])); });
    if (rep.imported.length) {
      kids.push(h('div', { class: 'pal-row' }, rep.imported.map(function (x) {
        return D.btn('Open \u201C' + x.title + '\u201D', { size: 'sm', onClick: function () { app.open(x.id, { view: 'build' }); } });
      })));
    }
    kids.push(h('div', { class: 'pal-row' }, [D.btn('Dismiss', { size: 'sm', id: 'pal-share-report-close', onClick: function () { S.report = null; redraw(); } })]));
    return h('section', { class: 'pal-report', id: 'pal-share-report', role: 'status' }, kids);
  }

  /** Draw the view into host. Returns {destroy}. opts.keep keeps the import result and the export choices (a redraw after an import). */
  function render(host, app, opts) {
    opts = opts || {};
    if (!opts.keep) { S.report = null; S.ui.id = ''; S.ui.picks = null; S.ui.pickOpen = false; }
    var view = h('div', { class: 'pal-sharev', 'data-view': 'share' });
    host.appendChild(view);
    var alive = true;
    function draw() {
      if (!alive) { return; }
      clear(view);
      view.appendChild(h('div', { class: 'pal-row' }, [h('h2', { class: 'pal-h', text: 'Share, back up and import' })]));
      view.appendChild(note('Everything stays in this browser. Nothing is uploaded.'));
      [pendingCard(app, draw), reportCard(app, draw)].forEach(function (c) { if (c) { view.appendChild(c); } });
      view.appendChild(h('div', { class: 'pal-share' }, [exportCard(app), backupCard(app, draw), importCard(app)]));
      var DG = root.PalaceDiagramUI;
      if (DG && typeof DG.cards === 'function') { view.appendChild(h('div', { class: 'pal-share' }, DG.cards(app, draw))); }
      var VU = root.PalaceVideoUI;
      if (VU && typeof VU.cards === 'function') { view.appendChild(h('div', { class: 'pal-share' }, VU.cards(app, draw))); }
    }
    var redrawSoon = D.debounce(draw, 120);
    draw();
    if (opts.focusVideo && root.PalaceVideoUI && typeof root.PalaceVideoUI.focus === 'function') { root.PalaceVideoUI.focus(); }
    var off = app.onChange(function (ev) { if (ev && (ev.kind === 'list' || ev.kind === 'open')) { redrawSoon(); } });
    if (opts.keep && S.pending) { var g = D.$('pal-imp-go'); if (g && g.focus) { g.focus(); } }
    return { destroy: function () { alive = false; if (off) { off(); } }, redraw: draw };
  }

  var api = {
    render: render, importFiles: importFiles, importText: importText, exportOne: exportOne, exportAll: exportAll,
    FORMATS: FORMATS, MAX_FILE: MAX_FILE, formatBytes: formatBytes, baseName: baseName, kindOf: kindOf, parseFile: parseFile, sameContent: sameContent,
    makeBatch: makeBatch, actionsFor: actionsFor, statusHint: statusHint, exportText: exportText, backupName: backupName, copyTitle: copyTitle,
    printModel: printModel, printNode: printNode, state: function () { return S; }
  };
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.PalaceShare = api;
}(typeof self !== 'undefined' ? self : this));
