/**
 * Memory palace ⇄ diagrams, the two cards of the Share view (PalaceDiagramUI):
 *   - "Diagrams": show the open palace as a Mermaid, PlantUML, Graphviz DOT or mind map file; save, copy, or open it in the matching tool.
 *   - "Palace from a diagram": paste or choose a diagram; its boxes, in route order, become the places of a new palace
 *     (or are added to the open one).
 * The work is done by SNEPalaceDiagram (pure). This file only draws and wires. Text goes in with textContent only.
 */
(function (root) {
  'use strict';
  var D = root.PalaceDom, P = root.SNEPalace, G = root.SNEPalaceDiagram;
  var h = D.h, clear = D.clear;

  var MAX_FILE = 5 * 1048576; // bytes: a diagram file this big is refused before it is read
  var OPEN_IN = {
    mermaid: { id: 'mermaid-editor', label: '🧜 Open in the Mermaid editor' },
    plantuml: { id: 'plantuml', label: '🌱 Open in the PlantUML editor' },
    dot: { id: 'graphviz', label: '🕸 Open in Diagrams' },
    mindmap: { id: 'mindmap', label: '🧠 Open as a mind map' }
  };
  var S = { id: '', fmt: 'mermaid', items: true, numbers: true, art: true, imp: { text: '', name: '', per: 1, groups: true, title: '', res: null, input: '' } };

  function msgOf(e) { return String((e && e.message) || e || 'Something went wrong.'); }
  function liveRecs(app) { return (app.recs() || []).filter(function (r) { return !r.deletedAt; }); }
  function loadPalace(app, id) {
    var open = app.palace();
    if (open && open.id === id) { return Promise.resolve(open); }
    return app.store().get(id).then(function (rec) { return rec ? P.normalize(rec.palace, { notes: [] }) : null; });
  }
  function copyText(app, text, what) {
    var nav = root.navigator;
    if (nav && nav.clipboard && nav.clipboard.writeText) {
      return nav.clipboard.writeText(text).then(function () { app.toast(what + ' is on the clipboard.', 'success'); },
        function () { app.toast('This page may not use the clipboard. Save the file instead.', 'warning'); });
    }
    app.toast('The clipboard is not available here. Save the file instead.', 'warning');
    return Promise.resolve();
  }
  function card(title, kids, id) {
    return h('section', { class: 'pal-card', id: id || null, 'aria-label': title }, [h('h3', { class: 'pal-h2', text: title })].concat(kids || []));
  }
  function note(text, cls) { return h('p', { class: cls || 'pal-muted pal-small', text: text }); }
  function check(id, label, on, onChange) {
    var box = h('input', { type: 'checkbox', id: id, checked: !!on });
    box.addEventListener('change', function () { onChange(!!box.checked); });
    return h('label', { class: 'pal-row', for: id }, [box, h('span', { text: label })]);
  }
  function sendTo(fmt, out) {
    var t = OPEN_IN[fmt], H = root.SNEHandoff;
    if (!t || !out || !H || typeof H.send !== 'function') { return false; }
    try {
      var r = H.send(t.id, { text: out.text, name: out.name, title: out.name });
      if (r && typeof r.then === 'function') { r.then(null, function () { /* the tool page shows its own message */ }); }
      return true;
    } catch (e) { return false; }
  }

  // ── card 1: the palace as a diagram ─────────────────────────────────────────────────────────────
  function exportCard(app) {
    var recs = liveRecs(app);
    if (!recs.length) {
      return card('Diagrams', [h('div', { class: 'pal-empty' }, [h('p', { text: 'You have no palace to show as a diagram yet.' }), D.btn('📚 Open the library', { onClick: function () { app.go('library'); } })])], 'pal-dg-export');
    }
    var open = app.palace(), ids = recs.map(function (r) { return r.id; });
    var id = ids.indexOf(S.id) >= 0 ? S.id : (open && ids.indexOf(open.id) >= 0 ? open.id : ids[0]);
    S.id = id;
    var sel = h('select', { class: 'sne-input', id: 'pal-dg-pick', 'aria-label': 'Palace to show as a diagram' }, recs.map(function (r) {
      return h('option', { value: r.id, text: r.title + (r.status === 'retired' ? ' (retired)' : ''), selected: r.id === id });
    }));
    sel.value = id;
    var out = null, seq = 0;
    var buttons = h('div', { class: 'pal-row', 'data-role': 'dg-actions' });
    var area = h('textarea', { class: 'sne-input pal-dg-text', id: 'pal-dg-out', readonly: true, rows: 10, spellcheck: false, 'aria-label': 'The diagram as text' });
    var status = h('p', { class: 'pal-muted pal-small', role: 'status', id: 'pal-dg-status', text: 'Making the diagram…' });
    function paintButtons() {
      clear(buttons);
      var t = OPEN_IN[S.fmt];
      buttons.appendChild(D.btn('⬇ Save the file', { id: 'pal-dg-save', disabled: !out, onClick: function () { if (out) { D.download(out.name, out.text, out.mime); app.toast('Saved “' + out.name + '”.', 'success'); } } }));
      buttons.appendChild(D.btn('Copy', { id: 'pal-dg-copy', disabled: !out, onClick: function () { if (out) { copyText(app, out.text, 'The diagram'); } } }));
      buttons.appendChild(D.btn(t.label, { id: 'pal-dg-open', variant: 'primary', disabled: !out || !root.SNEHandoff, title: root.SNEHandoff ? '' : 'The tool pages are not available here.', onClick: function () {
        if (!sendTo(S.fmt, out)) { app.toast('That tool could not be opened here. Save the file and open it there.', 'warning'); }
      } }));
    }
    function refresh() {
      var mine = ++seq;
      out = null;
      area.value = '';
      status.textContent = 'Making the diagram…';
      paintButtons();
      loadPalace(app, sel.value).then(function (p) {
        if (mine !== seq) { return; }
        if (!p) { status.textContent = 'That palace was not found.'; return; }
        out = G.exportAs(p, S.fmt, { items: S.items, numbers: S.numbers, art: S.art });
        area.value = out.text;
        status.textContent = out.label + ' · ' + out.name;
        paintButtons();
      }, function (e) { if (mine === seq) { status.textContent = 'The diagram could not be made: ' + msgOf(e); } });
    }
    sel.addEventListener('change', function () { S.id = sel.value; refresh(); });
    var fmts = h('div', { class: 'pal-row', role: 'radiogroup', 'aria-label': 'Diagram format' }, G.FORMATS.map(function (f) {
      var b = D.btn(f.label, { id: 'pal-dg-fmt-' + f.id, size: 'sm', pressed: f.id === S.fmt, title: f.hint, onClick: function () {
        S.fmt = f.id;
        Array.prototype.forEach.call(fmts.children, function (c) { var on = c === b ? 'true' : 'false'; c.setAttribute('aria-pressed', on); c.setAttribute('aria-checked', on); });
        refresh();
      } });
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', f.id === S.fmt ? 'true' : 'false');
      return b;
    }));
    var kids = [
      note('See the route and the rooms as a picture, or take them into another tool. The file holds words only; nothing is uploaded.'),
      h('div', { class: 'pal-field' }, [h('label', { for: 'pal-dg-pick', text: 'Palace' }), sel]),
      fmts,
      check('pal-dg-items', 'Include the items on each place', S.items, function (v) { S.items = v; refresh(); }),
      check('pal-dg-numbers', 'Number the places', S.numbers, function (v) { S.numbers = v; refresh(); }),
      check('pal-dg-art', 'Include emoji and picture names', S.art, function (v) { S.art = v; refresh(); }),
      area, status, buttons
    ];
    refresh();
    return card('Diagrams', kids, 'pal-dg-export');
  }

  // ── card 2: a palace from a diagram ─────────────────────────────────────────────────────────────
  function readFile(file) {
    if (file.text) { return file.text(); }
    return new Promise(function (resolve, reject) {
      var r = new root.FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('The file could not be read.')); };
      r.readAsText(file);
    });
  }
  function seedOptions(res) {
    var I = S.imp, o = { perStation: Number(I.per) || 1, useGroups: I.groups !== false };
    if (I.title && I.title.trim()) { o.title = I.title.trim(); }
    return o;
  }
  function importCard(app, redraw) {
    var I = S.imp;
    var text = h('textarea', { class: 'sne-input pal-dg-text', id: 'pal-dg-in', rows: 8, spellcheck: false, placeholder: 'Paste a Mermaid, PlantUML or Graphviz DOT diagram, or a mind map file…', 'aria-label': 'Diagram to turn into a palace' });
    text.value = I.text;
    var fileIn = h('input', { type: 'file', id: 'pal-dg-file', accept: '.mmd,.mermaid,.puml,.plantuml,.pu,.wsd,.dot,.gv,.json,.txt,.md', 'aria-label': 'Choose a diagram file' });
    var preview = h('div', { id: 'pal-dg-preview', 'aria-live': 'polite' });
    function paintPreview() {
      clear(preview);
      var r = I.res;
      if (!I.text.trim() && !(r && r.error)) { preview.appendChild(note('Nothing yet. Paste a diagram above, or choose a file.')); return; }
      if (!r) { return; }
      if (r.error) { preview.appendChild(h('div', { class: 'pal-callout', role: 'alert', id: 'pal-dg-error', text: r.error })); return; }
      var s = G.summary(r.graph);
      preview.appendChild(h('p', { class: 'pal-ok', role: 'status', id: 'pal-dg-summary', text: 'Found a ' + s.typeLabel + (s.title ? ' called “' + s.title + '”' : '') + ': ' +
        D.plural(s.nodes, 'box', 'boxes') + ', ' + D.plural(s.edges, 'arrow') + (s.groups ? ', ' + D.plural(s.groups, 'group') : '') + '.' }));
      preview.appendChild(note(s.ordered === 'arrows' ? 'The route follows the arrows.' : 'No arrows decide the order, so the route follows the order it was written in.'));
      preview.appendChild(h('ol', { class: 'pal-dg-route', id: 'pal-dg-route' }, s.route.map(function (name) { return h('li', { text: name }); })));
      (r.notes || []).forEach(function (n) { preview.appendChild(note(n)); });
      var per = h('select', { class: 'sne-input', id: 'pal-dg-per', 'aria-label': 'Boxes per place' }, [
        h('option', { value: '1', text: 'One box per place (every box is a place on the route)' }),
        h('option', { value: '2', text: 'Two boxes per place (the boxes become items to remember)' }),
        h('option', { value: '3', text: 'Three boxes per place (the boxes become items to remember)' })
      ]);
      per.value = String(I.per);
      per.addEventListener('change', function () { I.per = Number(per.value) || 1; });
      var title = h('input', { type: 'text', class: 'sne-input', id: 'pal-dg-title', value: I.title, placeholder: s.title || 'From a diagram', 'aria-label': 'Palace name' });
      title.addEventListener('input', function () { I.title = title.value; });
      preview.appendChild(h('div', { class: 'pal-field' }, [h('label', { for: 'pal-dg-per', text: 'Places' }), per]));
      preview.appendChild(check('pal-dg-groups', 'Use the groups as rooms', I.groups, function (v) { I.groups = v; }));
      preview.appendChild(h('div', { class: 'pal-field' }, [h('label', { for: 'pal-dg-title', text: 'Palace name' }), title]));
      var acts = [D.btn('Make a new palace', { variant: 'primary', id: 'pal-dg-new', onClick: function () { makeNew(app); } })];
      var open = app.palace();
      if (open) { acts.push(D.btn('Add to “' + open.title + '”', { id: 'pal-dg-add', onClick: function () { addToOpen(app); } })); }
      preview.appendChild(h('div', { class: 'pal-row' }, acts));
      preview.appendChild(note('Nothing is saved until you choose. A new palace opens in the Build view, so you can name the places and add the items.'));
    }
    function reparse() {
      I.res = I.text.trim() ? G.parse(I.text, { name: I.name }) : null;
      paintPreview();
    }
    var later = D.debounce(reparse, 250);
    text.addEventListener('input', function () { I.text = text.value; I.name = ''; later(); });
    fileIn.addEventListener('change', function () {
      var f = fileIn.files && fileIn.files[0];
      if (!f) { return; }
      if (f.size > MAX_FILE) { I.text = ''; I.res = { error: 'This file is too big for a diagram (over ' + Math.round(MAX_FILE / 1048576) + ' MB).' }; text.value = ''; paintPreview(); return; }
      readFile(f).then(function (t) {
        I.text = String(t || ''); I.name = f.name || ''; text.value = I.text; reparse();
      }, function (e) { I.res = { error: msgOf(e) }; paintPreview(); });
    });
    paintPreview();
    if (I.text.trim()) { reparse(); }
    return card('Palace from a diagram', [
      note('A flow, class, state, sequence or mind map diagram already has a route. Its boxes, in order, become the places of a palace. Everything stays in this browser.'),
      h('div', { class: 'pal-field' }, [h('label', { for: 'pal-dg-in', text: 'Diagram' }), text]),
      h('div', { class: 'pal-row' }, [h('label', { for: 'pal-dg-file', text: 'or a file:' }), fileIn]),
      preview
    ], 'pal-dg-import');
  }
  function notesToast(app, notes) { if (notes && notes.length) { app.toast(notes.join(' '), 'warning'); } }
  function makeNew(app) {
    var r = S.imp.res;
    if (!r || !r.graph) { return Promise.resolve(null); }
    var made = G.toPalace(G.seed(r.graph, seedOptions(r)));
    return app.create(made.palace, { view: 'build' }).then(function (p) {
      app.toast('Made “' + made.palace.title + '” from the diagram.', 'success');
      app.announce('Palace made from a diagram');
      notesToast(app, made.notes);
      return p;
    }, function (e) { app.toast('The palace could not be made: ' + msgOf(e), 'warning'); return null; });
  }
  function addToOpen(app) {
    var r = S.imp.res, open = app.palace();
    if (!r || !r.graph || !open) { return null; }
    var o = seedOptions(r);
    delete o.title;
    var res = G.appendSeed(open, G.seed(r.graph, o));
    app.replace(res.palace, { label: 'Add places from a diagram', source: 'diagram' });
    app.toast('Added ' + D.plural(res.added.zones, 'room') + ' and ' + D.plural(res.added.stations, 'place') + '. You can undo this.', 'success');
    app.announce('Places added from a diagram');
    notesToast(app, res.notes);
    return res;
  }

  /** The two cards for the Share view. redraw redraws the whole view. */
  function cards(app, redraw) {
    if (!G) { return []; }
    return [exportCard(app), importCard(app, redraw)];
  }

  var api = { cards: cards, exportCard: exportCard, importCard: importCard, makeNew: makeNew, addToOpen: addToOpen, sendTo: sendTo, OPEN_IN: OPEN_IN, state: function () { return S; } };
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.PalaceDiagramUI = api;
}(typeof self !== 'undefined' ? self : this));
